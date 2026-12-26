import {
  deleteUser,
  GoogleAuthProvider,
  reauthenticateWithPopup,
  User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  QueryConstraint,
  QueryDocumentSnapshot,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, formatFirestoreErrorLog, handleFirestoreError, OperationType } from '../firebase';
import {
  AssistSettings,
  CareerRaceRecord,
  CareerState,
  CircuitId,
  CloudAccountMeta,
  DriverStandingEntry,
  PublicDriverProfile,
} from '../types/game';
import {
  CircuitLeaderboardEntry,
  FriendSnapshot,
  FriendshipDoc,
  MultiplayerStandingEntry,
  RoomInviteDoc,
} from '../types/multiplayer';
import { CIRCUIT_ORDER, CIRCUITS, TEAMS } from '../data/teamsAndCircuits';
import { sanitizeTeamAdminConfig } from '../data/teamAdminPresets';
import {
  buildInitialStandings,
  computeConstructorStandings,
  createNewCareer,
  DEFAULT_ASSISTS,
  DEFAULT_GAMEPAD_MAPPING,
  sanitizeAchievements,
  sanitizeCareerTotals,
  sanitizeContract,
  sanitizeDriverCode,
  sanitizeDriverNumber,
  sanitizeRival,
} from './careerStore';
import { MAX_RND_LEVEL, sanitizeStoryState } from '../engine/careerStory';

export function generateFriendCode(uid: string): string {
  const alnum = uid.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  let hash = 0;
  for (let i = 0; i < uid.length; i++) {
    hash = (hash * 31 + uid.charCodeAt(i)) >>> 0;
  }
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  let suffix = '';
  let val = hash;
  for (let i = 0; i < 6; i++) {
    const fallbackChar = alnum[i % Math.max(1, alnum.length)] || 'X';
    suffix += val > 0 ? alphabet[val % alphabet.length] : fallbackChar;
    val = Math.floor(val / alphabet.length);
  }
  return `APEX-${suffix}`;
}

export function normalizeFriendCodeInput(raw: string): string {
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('APEX-')) return cleaned;
  return `APEX-${cleaned.replace(/-/g, '')}`;
}

function clampString(val: string, maxLen: number, fallback: string): string {
  const trimmed = (val || '').trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

function sanitizeFriendCode(raw: unknown, uid: string): string {
  if (typeof raw === 'string') {
    const normalized = normalizeFriendCodeInput(raw);
    if (/^APEX-[A-Z0-9]{4,8}$/.test(normalized)) {
      return normalized;
    }
  }
  return generateFriendCode(uid);
}

function sanitizeWeather(raw: unknown): CareerRaceRecord['weather'] {
  if (
    raw === 'clear' ||
    raw === 'overcast' ||
    raw === 'light_rain' ||
    raw === 'heavy_rain'
  ) {
    return raw;
  }
  return 'clear';
}

function sanitizeRecordId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  return cleaned || `rec_${Date.now().toString(36)}`;
}

function buildRaceHistoryDocPayload(
  uid: string,
  recordId: string,
  rec: CareerRaceRecord,
  recordedAtMs: number
) {
  const validFastest =
    typeof rec.fastestLapSec === 'number' &&
    Number.isFinite(rec.fastestLapSec) &&
    rec.fastestLapSec >= 10 &&
    rec.fastestLapSec <= 3600
      ? Number(rec.fastestLapSec.toFixed(3))
      : null;
  const circuitId = clampString(String(rec.circuitId ?? 'monza'), 40, 'monza');
  return {
    recordId,
    uid,
    season: Math.max(1, Math.min(999, Math.round(Number(rec.season) || 1))),
    round: Math.max(1, Math.min(25, Math.round(Number(rec.round) || 1))),
    circuitId,
    circuitName: clampString(
      rec.circuitName || CIRCUITS[rec.circuitId]?.name || circuitId,
      64,
      circuitId
    ),
    finishPosition: Math.max(1, Math.min(20, Math.round(Number(rec.finishPosition) || 10))),
    gridStart: Math.max(1, Math.min(20, Math.round(Number(rec.gridStart ?? 10) || 10))),
    fastestLapSec: validFastest,
    fastestLapBonus: Boolean(rec.fastestLapBonus),
    creditsEarned: Math.max(0, Math.min(1000000, Math.round(Number(rec.creditsEarned) || 0))),
    pointsEarned: Math.max(0, Math.min(100, Math.round(Number(rec.pointsEarned) || 0))),
    weather: sanitizeWeather(rec.weather),
    beatRival: Boolean(rec.beatRival),
    recordedAtMs: Math.max(0, Math.round(recordedAtMs)),
    createdAt: serverTimestamp(),
  };
}

export const PROFILE_STALENESS_MS = 105_000;

export function getEffectiveOnlineStatus(
  profile?: PublicDriverProfile | null,
  nowMs: number = Date.now()
): 'idle' | 'in_paddock' | 'in_race' {
  if (!profile || profile.onlineStatus === 'idle') return 'idle';
  if (
    typeof profile.updatedAtMs !== 'number' ||
    !Number.isFinite(profile.updatedAtMs)
  ) {
    return 'idle';
  }
  const ageMs = nowMs - profile.updatedAtMs;
  if (ageMs > PROFILE_STALENESS_MS || ageMs < -5 * 60 * 1000) {
    return 'idle';
  }
  return profile.onlineStatus;
}

function hydratePublicProfile(rawData: Record<string, unknown>): PublicDriverProfile {
  const updatedAtField = rawData.updatedAt as { toMillis?: () => number } | undefined;
  const updatedAtMs =
    typeof updatedAtField?.toMillis === 'function' ? updatedAtField.toMillis() : undefined;
  return {
    ...(rawData as unknown as PublicDriverProfile),
    updatedAtMs,
  };
}

function sanitizeAssists(raw?: Partial<AssistSettings> | null): AssistSettings {
  const savedCamBtn = raw?.gamepadMapping?.cameraButton;
  const validQuality =
    raw?.graphicsQuality === 'auto' ||
    raw?.graphicsQuality === 'high' ||
    raw?.graphicsQuality === 'medium' ||
    raw?.graphicsQuality === 'low'
      ? raw.graphicsQuality
      : DEFAULT_ASSISTS.graphicsQuality;
  return {
    ...DEFAULT_ASSISTS,
    ...(raw ?? {}),
    keyboardAssist:
      typeof raw?.keyboardAssist === 'boolean'
        ? raw.keyboardAssist
        : DEFAULT_ASSISTS.keyboardAssist,
    showTutorialOnLogin:
      typeof raw?.showTutorialOnLogin === 'boolean'
        ? raw.showTutorialOnLogin
        : DEFAULT_ASSISTS.showTutorialOnLogin,
    graphicsQuality: validQuality,
    gamepadMapping: {
      ...DEFAULT_GAMEPAD_MAPPING,
      ...(raw?.gamepadMapping ?? {}),
      cameraButton: savedCamBtn === undefined || savedCamBtn === 8 ? 0 : savedCamBtn,
    },
  };
}

function hydrateCareerDoc(
  parsed: Partial<CareerState> | undefined,
  fallbackName: string
): CareerState {
  if (!parsed || !parsed.driverStandings || parsed.driverStandings.length === 0) {
    const cleanName = clampString(fallbackName, 32, 'Alex Mercer');
    const code = sanitizeDriverCode(cleanName.slice(0, 3) || 'MER');
    return createNewCareer(cleanName, code, 27);
  }

  const cleanName = clampString(parsed.driverName || fallbackName, 32, 'Alex Mercer');
  const cleanCode = sanitizeDriverCode(parsed.driverCode || cleanName.slice(0, 3) || 'MER');
  const cleanNumber = sanitizeDriverNumber(parsed.driverNumber ?? 27);
  const migratedStandings: DriverStandingEntry[] = parsed.driverStandings
    .slice(0, 10)
    .map((d) => ({
      ...d,
      fastestLaps: d.fastestLaps ?? 0,
      driverName: d.isPlayer ? cleanName : d.driverName,
      driverCode: d.isPlayer ? cleanCode : d.driverCode,
    }));

  const constructorStandings =
    parsed.constructorStandings && parsed.constructorStandings.length > 0
      ? parsed.constructorStandings.slice(0, 5)
      : computeConstructorStandings(migratedStandings);

  const migratedHistory = (parsed.raceHistory ?? []).slice(0, 8).map((r) => ({
    ...r,
    fastestLapBonus: r.fastestLapBonus ?? false,
  }));

  const fallbackStandings =
    migratedStandings.length > 0
      ? migratedStandings
      : buildInitialStandings(cleanName, cleanCode, parsed.teamId || 'emerald_aston');

  const teamId = TEAMS.some((t) => t.id === parsed.teamId)
    ? (parsed.teamId as string)
    : 'emerald_aston';
  const reputation = Math.max(0, Math.min(100, Number(parsed.reputation ?? 25)));

  return {
    driverName: cleanName,
    driverCode: cleanCode,
    driverNumber: cleanNumber,
    teamId,
    season: Math.max(1, Math.round(parsed.season ?? 1)),
    roundIndex: Math.max(0, Math.round(parsed.roundIndex ?? 0) % CIRCUIT_ORDER.length),
    credits: Math.max(0, Number(parsed.credits ?? 4200)),
    reputation,
    rnd: {
      aero: Math.max(1, Math.min(MAX_RND_LEVEL, Math.round(parsed.rnd?.aero ?? 1))),
      powertrain: Math.max(1, Math.min(MAX_RND_LEVEL, Math.round(parsed.rnd?.powertrain ?? 1))),
      chassis: Math.max(1, Math.min(MAX_RND_LEVEL, Math.round(parsed.rnd?.chassis ?? 1))),
      tirePreservation: Math.max(1, Math.min(MAX_RND_LEVEL, Math.round(parsed.rnd?.tirePreservation ?? 1))),
    },
    driverStandings: fallbackStandings,
    constructorStandings,
    raceHistory: migratedHistory,
    bestLapsByCircuit: parsed.bestLapsByCircuit ?? {},
    lastSeasonSummary: parsed.lastSeasonSummary ?? null,
    achievements: sanitizeAchievements(parsed.achievements),
    teamAdminConfig: sanitizeTeamAdminConfig(parsed.teamAdminConfig),
    contract: sanitizeContract(parsed.contract, teamId, reputation),
    rival: sanitizeRival(parsed.rival, teamId, fallbackStandings),
    seasonHistory: Array.isArray(parsed.seasonHistory) ? parsed.seasonHistory.slice(0, 6) : [],
    careerTotals: sanitizeCareerTotals(parsed.careerTotals, parsed),
    story: sanitizeStoryState(
      parsed.story,
      cleanName,
      teamId,
      sanitizeRival(parsed.rival, teamId, fallbackStandings).driverName,
      Math.max(1, Math.round(parsed.season ?? 1))
    ),
  };
}

const INVITE_TTL_MS = 30 * 60 * 1000;

function compactBestLaps(
  raw?: Partial<Record<CircuitId, number>> | null
): Partial<Record<CircuitId, number>> {
  const out: Partial<Record<CircuitId, number>> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 3600) {
      out[k as CircuitId] = Number(v.toFixed(3));
    }
  }
  return out;
}

function buildCareerSaveDocPayload(
  uid: string,
  career: CareerState,
  assists: AssistSettings
) {
  const cleanName = clampString(career.driverName, 32, 'Alex Mercer');
  const cleanCode = sanitizeDriverCode(career.driverCode);
  const cleanNum = Math.max(1, Math.min(99, Math.round(career.driverNumber || 27)));
  return {
    uid,
    driverName: cleanName,
    driverCode: cleanCode,
    driverNumber: cleanNum,
    teamId: clampString(career.teamId, 40, 'emerald_aston'),
    season: Math.max(1, Math.min(999, Math.round(career.season || 1))),
    roundIndex: Math.max(0, Math.min(20, Math.round(career.roundIndex || 0))),
    credits: Math.max(0, Math.min(100000000, Number(career.credits) || 0)),
    reputation: Math.max(0, Math.min(100, Number(career.reputation) || 0)),
    rnd: {
      aero: Math.max(1, Math.min(MAX_RND_LEVEL, Math.round(career.rnd?.aero ?? 1))),
      powertrain: Math.max(1, Math.min(MAX_RND_LEVEL, Math.round(career.rnd?.powertrain ?? 1))),
      chassis: Math.max(1, Math.min(MAX_RND_LEVEL, Math.round(career.rnd?.chassis ?? 1))),
      tirePreservation: Math.max(1, Math.min(MAX_RND_LEVEL, Math.round(career.rnd?.tirePreservation ?? 1))),
    },
    driverStandings: (career.driverStandings ?? []).slice(0, 10),
    constructorStandings: (career.constructorStandings ?? []).slice(0, 5),
    // Keep inline history compact (latest 8) — full history lives in /users/{uid}/raceHistory subcollection
    raceHistory: (career.raceHistory ?? []).slice(0, 8),
    bestLapsByCircuit: compactBestLaps(career.bestLapsByCircuit),
    lastSeasonSummary: career.lastSeasonSummary ?? null,
    achievements: sanitizeAchievements(career.achievements),
    teamAdminConfig: sanitizeTeamAdminConfig(career.teamAdminConfig),
    contract: sanitizeContract(
      career.contract,
      clampString(career.teamId, 40, 'emerald_aston'),
      Number(career.reputation) || 25
    ),
    rival: sanitizeRival(
      career.rival,
      clampString(career.teamId, 40, 'emerald_aston'),
      career.driverStandings
    ),
    seasonHistory: (career.seasonHistory ?? []).slice(0, 6),
    careerTotals: sanitizeCareerTotals(career.careerTotals, career),
    story: sanitizeStoryState(
      career.story,
      cleanName,
      clampString(career.teamId, 40, 'emerald_aston'),
      career.rival?.driverName,
      Math.max(1, Math.min(999, Math.round(career.season || 1)))
    ),
    assists: sanitizeAssists(assists),
    updatedAt: serverTimestamp(),
  };
}

function buildDriverProfileDocPayload(
  uid: string,
  friendCode: string,
  career: CareerState,
  onlineStatus: 'idle' | 'in_paddock' | 'in_race'
) {
  const playerRow = career.driverStandings.find((d) => d.isPlayer);
  const totals = sanitizeCareerTotals(career.careerTotals, career);
  const wins = Math.max(
    0,
    Math.round(
      Math.max(
        totals.wins,
        playerRow?.wins ?? 0,
        career.raceHistory.filter((r) => r.finishPosition === 1).length
      )
    )
  );
  const podiums = Math.max(
    0,
    Math.round(
      Math.max(
        totals.podiums,
        playerRow?.podiums ?? 0,
        career.raceHistory.filter((r) => r.finishPosition <= 3).length
      )
    )
  );
  const fastestLaps = Math.max(
    0,
    Math.round(
      Math.max(
        playerRow?.fastestLaps ?? 0,
        career.raceHistory.filter((r) => r.fastestLapBonus).length
      )
    )
  );

  return {
    uid,
    driverName: clampString(career.driverName, 32, 'Alex Mercer'),
    driverCode: sanitizeDriverCode(career.driverCode),
    driverNumber: Math.max(1, Math.min(99, Math.round(career.driverNumber || 27))),
    friendCode,
    teamId: clampString(career.teamId, 40, 'emerald_aston'),
    season: Math.max(1, Math.min(999, Math.round(career.season || 1))),
    careerPoints: Math.max(0, Math.round(Math.max(totals.points, playerRow?.points ?? 0))),
    wins,
    podiums,
    fastestLaps,
    racesCompleted: Math.max(0, Math.round(Math.max(totals.races, career.raceHistory.length))),
    bestLapsByCircuit: compactBestLaps(career.bestLapsByCircuit),
    isPublicProfile: true,
    onlineStatus,
    updatedAt: serverTimestamp(),
  };
}

function buildFriendCodeMutableFields(career: CareerState) {
  return {
    driverName: clampString(career.driverName, 32, 'Alex Mercer'),
    driverCode: sanitizeDriverCode(career.driverCode),
    driverNumber: Math.max(1, Math.min(99, Math.round(career.driverNumber || 27))),
    teamId: clampString(career.teamId, 40, 'emerald_aston'),
    updatedAt: serverTimestamp(),
  };
}

function buildFriendCodeCardPayload(uid: string, friendCode: string, career: CareerState) {
  return {
    uid,
    friendCode,
    ...buildFriendCodeMutableFields(career),
  };
}

export async function hydrateUserAccountAndCareer(
  user: User,
  preferredDriverName?: string
): Promise<{
  accountMeta: CloudAccountMeta;
  career: CareerState;
  assists: AssistSettings;
}> {
  const uid = user.uid;
  const userPath = `users/${uid}`;
  const careerPath = `users/${uid}/saveData/career`;
  const profilePath = `driverProfiles/${uid}`;

  // Parallelized single-roundtrip hydration
  const [userSnap, careerSnap, profileSnap] = await Promise.all([
    getDoc(doc(db, 'users', uid)).catch((err) =>
      handleFirestoreError(err, OperationType.GET, userPath)
    ),
    getDoc(doc(db, 'users', uid, 'saveData', 'career')).catch((err) =>
      handleFirestoreError(err, OperationType.GET, careerPath)
    ),
    getDoc(doc(db, 'driverProfiles', uid)).catch((err) =>
      handleFirestoreError(err, OperationType.GET, profilePath)
    ),
  ]);

  const defaultDisplay = clampString(
    preferredDriverName || user.displayName || user.email?.split('@')[0] || 'Alex Mercer',
    60,
    'Alex Mercer'
  );
  const cleanEmail = clampString(
    user.email || 'driver@apexgrid.local',
    254,
    'driver@apexgrid.local'
  );
  const providerId = user.providerData?.[0]?.providerId ?? 'password';

  // Prefer an existing valid friendCode from driverProfiles (immutable in rules) before users
  const rawProfileCode = profileSnap.exists() ? profileSnap.data()?.friendCode : undefined;
  const rawUserCode = userSnap.exists() ? userSnap.data()?.friendCode : undefined;
  const friendCode =
    typeof rawProfileCode === 'string' && /^APEX-[A-Z0-9]{4,8}$/.test(rawProfileCode)
      ? rawProfileCode
      : sanitizeFriendCode(rawUserCode, uid);

  const seedDigests = (
    targetCareer: CareerState,
    targetAssists: AssistSettings,
    includeCareer: boolean,
    includeProfile: boolean
  ) => {
    if (includeCareer) {
      const cp = buildCareerSaveDocPayload(uid, targetCareer, targetAssists);
      const { updatedAt: _omitC, ...cFields } = cp;
      lastCareerDigestMap.set(uid, JSON.stringify(cFields));
    }
    if (includeProfile) {
      const pp = buildDriverProfileDocPayload(uid, friendCode, targetCareer, 'in_paddock');
      const { updatedAt: _omitP, ...pFields } = pp;
      lastPublicDigestMap.set(uid, JSON.stringify(pFields));
    }
    const fc = buildFriendCodeCardPayload(uid, friendCode, targetCareer);
    const { updatedAt: _omitFc, ...fcFields } = fc;
    lastFriendCardDigestMap.set(uid, JSON.stringify(fcFields));
  };

  if (userSnap.exists() && careerSnap.exists()) {
    const uData = userSnap.data();
    const cData = careerSnap.data() as Partial<CareerState> & {
      assists?: Partial<AssistSettings>;
    };
    const hydratedCareer = hydrateCareerDoc(cData, defaultDisplay);
    const hydratedAssists = sanitizeAssists(cData.assists);

    if (!profileSnap.exists()) {
      try {
        const fcRef = doc(db, 'friendCodes', friendCode);
        const fcSnap = await getDoc(fcRef);
        const batch = writeBatch(db);
        batch.set(
          doc(db, 'driverProfiles', uid),
          buildDriverProfileDocPayload(uid, friendCode, hydratedCareer, 'in_paddock')
        );
        if (!fcSnap.exists()) {
          batch.set(fcRef, {
            ...buildFriendCodeCardPayload(uid, friendCode, hydratedCareer),
            createdAt: serverTimestamp(),
          });
        } else if (fcSnap.data()?.uid === uid) {
          batch.update(fcRef, buildFriendCodeMutableFields(hydratedCareer));
        }
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, profilePath);
      }
    }

    seedDigests(hydratedCareer, hydratedAssists, true, true);

    return {
      accountMeta: {
        uid,
        email: typeof uData.email === 'string' ? uData.email : cleanEmail,
        displayName: typeof uData.displayName === 'string' ? uData.displayName : defaultDisplay,
        friendCode,
        providerId,
      },
      career: hydratedCareer,
      assists: hydratedAssists,
    };
  }

  const freshCareer = hydrateCareerDoc(
    careerSnap.exists() ? (careerSnap.data() as Partial<CareerState>) : undefined,
    defaultDisplay
  );
  const freshAssists = sanitizeAssists(
    careerSnap.exists() ? (careerSnap.data() as { assists?: Partial<AssistSettings> }).assists : null
  );

  try {
    const batch = writeBatch(db);
    if (!userSnap.exists()) {
      batch.set(doc(db, 'users', uid), {
        uid,
        email: cleanEmail,
        displayName: defaultDisplay,
        friendCode,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    if (!careerSnap.exists()) {
      batch.set(
        doc(db, 'users', uid, 'saveData', 'career'),
        buildCareerSaveDocPayload(uid, freshCareer, freshAssists)
      );
    }
    if (!profileSnap.exists()) {
      const fcRef = doc(db, 'friendCodes', friendCode);
      const fcSnap = await getDoc(fcRef);
      batch.set(
        doc(db, 'driverProfiles', uid),
        buildDriverProfileDocPayload(uid, friendCode, freshCareer, 'in_paddock')
      );
      if (!fcSnap.exists()) {
        batch.set(fcRef, {
          ...buildFriendCodeCardPayload(uid, friendCode, freshCareer),
          createdAt: serverTimestamp(),
        });
      } else if (fcSnap.data()?.uid === uid) {
        batch.update(fcRef, buildFriendCodeMutableFields(freshCareer));
      }
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, careerPath);
  }

  seedDigests(freshCareer, freshAssists, true, true);

  return {
    accountMeta: {
      uid,
      email: cleanEmail,
      displayName: defaultDisplay,
      friendCode,
      providerId,
    },
    career: freshCareer,
    assists: freshAssists,
  };
}

const lastPresenceMap = new Map<
  string,
  { status: 'idle' | 'in_paddock' | 'in_race'; atMs: number }
>();
const lastPublicDigestMap = new Map<string, string>();
const lastCareerDigestMap = new Map<string, string>();
const lastFriendCardDigestMap = new Map<string, string>();

export async function updateDriverPresence(
  uid: string,
  onlineStatus: 'idle' | 'in_paddock' | 'in_race',
  force = false
): Promise<void> {
  if (!uid || auth.currentUser?.uid !== uid) return;
  const now = Date.now();
  const prev = lastPresenceMap.get(uid);
  if (
    !force &&
    prev &&
    prev.status === onlineStatus &&
    (onlineStatus === 'idle' || now - prev.atMs < 50_000)
  ) {
    return;
  }
  lastPresenceMap.set(uid, { status: onlineStatus, atMs: now });
  try {
    await updateDoc(doc(db, 'driverProfiles', uid), {
      onlineStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Presence update skipped:', err);
  }
}

export async function syncCareerToCloud(
  uid: string,
  friendCode: string,
  career: CareerState,
  assists: AssistSettings,
  onlineStatus: 'idle' | 'in_paddock' | 'in_race' = 'in_paddock',
  options?: {
    newRaceRecord?: CareerRaceRecord;
    leaderboardBest?: { circuitId: CircuitId; bestLapSec: number };
  }
): Promise<void> {
  if (!uid || auth.currentUser?.uid !== uid) return;
  const safeFriendCode = sanitizeFriendCode(friendCode, uid);
  const careerRef = doc(db, 'users', uid, 'saveData', 'career');
  const profileRef = doc(db, 'driverProfiles', uid);
  const careerPayload = buildCareerSaveDocPayload(uid, career, assists);
  const { updatedAt: _omitC, ...careerDigestFields } = careerPayload;
  const nextCareerDigest = JSON.stringify(careerDigestFields);
  const prevCareerDigest = lastCareerDigestMap.get(uid);

  const profilePayload = buildDriverProfileDocPayload(uid, safeFriendCode, career, onlineStatus);
  const { updatedAt: _omitP, ...digestFields } = profilePayload;
  const nextDigest = JSON.stringify(digestFields);
  const prevDigest = lastPublicDigestMap.get(uid);

  const cardPayload = buildFriendCodeCardPayload(uid, safeFriendCode, career);
  const { updatedAt: _omitFc, ...cardDigestFields } = cardPayload;
  const nextCardDigest = JSON.stringify(cardDigestFields);
  const prevCardDigest = lastFriendCardDigestMap.get(uid);

  const careerChanged = prevCareerDigest !== nextCareerDigest;
  const profileChanged = prevDigest !== nextDigest;
  const cardChanged = prevCardDigest !== nextCardDigest;
  const hasRaceRecord = Boolean(options?.newRaceRecord);
  const hasLeaderboardBest = Boolean(options?.leaderboardBest);

  if (!careerChanged && !profileChanged && !cardChanged && !hasRaceRecord && !hasLeaderboardBest) {
    return;
  }

  if (careerChanged) {
    try {
      await setDoc(careerRef, careerPayload);
      lastCareerDigestMap.set(uid, nextCareerDigest);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${uid}/saveData/career`);
    }
  }

  if (profileChanged) {
    try {
      await setDoc(profileRef, profilePayload);
      lastPublicDigestMap.set(uid, nextDigest);
      lastPresenceMap.set(uid, { status: onlineStatus, atMs: Date.now() });
    } catch (err) {
      console.warn(`Driver profile sync skipped (driverProfiles/${uid}):`, err);
    }
  }

  if (options?.newRaceRecord) {
    const rec = options.newRaceRecord;
    const recordedAtMs = Date.now();
    const recordId = sanitizeRecordId(
      `s${Math.max(1, Math.round(rec.season || 1))}_r${String(Math.max(1, Math.round(rec.round || 1))).padStart(2, '0')}_${recordedAtMs.toString(36)}`
    );
    try {
      await setDoc(
        doc(db, 'users', uid, 'raceHistory', recordId),
        buildRaceHistoryDocPayload(uid, recordId, rec, recordedAtMs)
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${uid}/raceHistory/${recordId}`);
    }
  }

  if (options?.leaderboardBest) {
    const { circuitId, bestLapSec } = options.leaderboardBest;
    if (Number.isFinite(bestLapSec) && bestLapSec >= 20 && bestLapSec <= 3600) {
      const safeCircuitId = clampString(String(circuitId), 40, 'monza');
      const entryId = `${safeCircuitId}_${uid}`;
      try {
        await setDoc(doc(db, 'circuitLeaderboards', entryId), {
          entryId,
          circuitId: safeCircuitId,
          uid,
          driverName: clampString(career.driverName, 32, 'Alex Mercer'),
          driverCode: sanitizeDriverCode(career.driverCode),
          driverNumber: Math.max(1, Math.min(99, Math.round(career.driverNumber || 27))),
          teamId: clampString(career.teamId, 40, 'emerald_aston'),
          bestLapSec: Number(bestLapSec.toFixed(3)),
          updatedAtMs: Date.now(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        console.warn(`Circuit leaderboard sync skipped (circuitLeaderboards/${entryId}):`, err);
      }
    }
  }

  if (cardChanged) {
    const fcRef = doc(db, 'friendCodes', safeFriendCode);
    try {
      await updateDoc(fcRef, buildFriendCodeMutableFields(career));
      lastFriendCardDigestMap.set(uid, nextCardDigest);
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'not-found') {
        try {
          await setDoc(fcRef, { ...cardPayload, createdAt: serverTimestamp() });
          lastFriendCardDigestMap.set(uid, nextCardDigest);
        } catch (createErr) {
          console.warn(`Friend code sync skipped (friendCodes/${safeFriendCode}):`, createErr);
        }
      } else {
        console.warn(`Friend code sync skipped (friendCodes/${safeFriendCode}):`, err);
      }
    }
  }
}

export interface FriendLookupProfile {
  uid: string;
  friendCode: string;
  driverName: string;
  driverCode: string;
  driverNumber: number;
  teamId: string;
  statsVisible: boolean;
  season?: number;
  careerPoints?: number;
  wins?: number;
  podiums?: number;
  racesCompleted?: number;
}

export async function lookupDriverByFriendCode(
  rawCode: string,
  options?: { isAcceptedFriendOrSelf?: boolean }
): Promise<
  | { status: 'found'; profile: FriendLookupProfile }
  | { status: 'not_found' }
> {
  const normalized = normalizeFriendCodeInput(rawCode);
  if (!/^APEX-[A-Z0-9]{4,8}$/.test(normalized)) {
    return { status: 'not_found' };
  }

  let codeSnap;
  try {
    codeSnap = await getDoc(doc(db, 'friendCodes', normalized));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `friendCodes/${normalized}`);
  }

  if (!codeSnap.exists()) {
    return { status: 'not_found' };
  }

  const codeData = codeSnap.data() as Record<string, unknown>;
  const targetUid = typeof codeData.uid === 'string' ? codeData.uid : '';
  if (!targetUid) {
    return { status: 'not_found' };
  }

  // Only read full driverProfiles document when caller already knows target is self/accepted friend
  if (options?.isAcceptedFriendOrSelf) {
    try {
      const profileSnap = await getDoc(doc(db, 'driverProfiles', targetUid));
      if (profileSnap.exists()) {
        const full = hydratePublicProfile(profileSnap.data() as Record<string, unknown>);
        return {
          status: 'found',
          profile: {
            uid: full.uid,
            friendCode: full.friendCode,
            driverName: full.driverName,
            driverCode: full.driverCode,
            driverNumber: full.driverNumber,
            teamId: full.teamId,
            statsVisible: true,
            season: full.season,
            careerPoints: full.careerPoints,
            wins: full.wins,
            podiums: full.podiums,
            racesCompleted: full.racesCompleted,
          },
        };
      }
    } catch {
      // Fall through to safe invite card below
    }
  }

  return {
    status: 'found',
    profile: {
      uid: targetUid,
      friendCode: normalized,
      driverName:
        typeof codeData.driverName === 'string' && codeData.driverName.trim()
          ? codeData.driverName
          : 'Apex Driver',
      driverCode:
        typeof codeData.driverCode === 'string' && codeData.driverCode.trim()
          ? codeData.driverCode
          : 'DRV',
      driverNumber:
        typeof codeData.driverNumber === 'number' && Number.isFinite(codeData.driverNumber)
          ? codeData.driverNumber
          : 27,
      teamId:
        typeof codeData.teamId === 'string' && codeData.teamId.trim()
          ? codeData.teamId
          : 'emerald_aston',
      statsVisible: false,
    },
  };
}

export async function sendRoomInviteToUid(params: {
  fromUid: string;
  fromDriverName: string;
  fromDriverCode: string;
  fromFriendCode: string;
  targetUid: string;
  targetName: string;
  targetCode: string;
  roomCode: string;
  circuitId: CircuitId;
  laps: number;
  fillWithAi: boolean;
}): Promise<
  | { ok: true; targetName: string; targetCode: string }
  | { ok: false; message: string }
> {
  if (params.targetUid === params.fromUid) {
    return { ok: false, message: 'Cannot invite your own account.' };
  }

  const cleanRoomCode = params.roomCode
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
  if (cleanRoomCode.length !== 6) {
    return { ok: false, message: 'Invalid Room Code.' };
  }

  if (!params.fromUid || auth.currentUser?.uid !== params.fromUid) {
    return { ok: false, message: 'Please sign in again before sending invites.' };
  }
  const inviteId = sanitizeRecordId(`inv_${cleanRoomCode}_${Date.now().toString(36)}`);
  const path = `driverProfiles/${params.targetUid}/invites/${inviteId}`;
  try {
    await setDoc(doc(db, 'driverProfiles', params.targetUid, 'invites', inviteId), {
      inviteId,
      toUid: params.targetUid,
      fromUid: params.fromUid,
      fromDriverName: clampString(params.fromDriverName, 32, 'Driver'),
      fromDriverCode: sanitizeDriverCode(params.fromDriverCode),
      fromFriendCode: sanitizeFriendCode(params.fromFriendCode, params.fromUid),
      roomCode: cleanRoomCode,
      circuitId: clampString(String(params.circuitId), 40, 'monza'),
      laps: Math.max(1, Math.min(10, Math.round(params.laps))),
      fillWithAi: Boolean(params.fillWithAi),
      status: 'pending',
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }

  return {
    ok: true,
    targetName: params.targetName,
    targetCode: params.targetCode,
  };
}

export async function sendRoomInviteToFriendCode(params: {
  fromUid: string;
  fromDriverName: string;
  fromDriverCode: string;
  fromFriendCode: string;
  targetFriendCode: string;
  roomCode: string;
  circuitId: CircuitId;
  laps: number;
  fillWithAi: boolean;
}): Promise<
  | { ok: true; targetName: string; targetCode: string }
  | { ok: false; message: string }
> {
  const lookup = await lookupDriverByFriendCode(params.targetFriendCode);
  if (lookup.status !== 'found') {
    return { ok: false, message: 'No driver found with that Friend ID.' };
  }
  return sendRoomInviteToUid({
    fromUid: params.fromUid,
    fromDriverName: params.fromDriverName,
    fromDriverCode: params.fromDriverCode,
    fromFriendCode: params.fromFriendCode,
    targetUid: lookup.profile.uid,
    targetName: lookup.profile.driverName,
    targetCode: lookup.profile.driverCode,
    roomCode: params.roomCode,
    circuitId: params.circuitId,
    laps: params.laps,
    fillWithAi: params.fillWithAi,
  });
}

export function subscribeToPendingInvites(
  uid: string,
  onInvites: (invites: RoomInviteDoc[]) => void
): () => void {
  if (!uid || auth.currentUser?.uid !== uid) {
    onInvites([]);
    return () => {};
  }
  const invitesPath = `driverProfiles/${uid}/invites`;
  const q = query(
    collection(db, 'driverProfiles', uid, 'invites'),
    where('toUid', '==', uid),
    where('status', '==', 'pending'),
    orderBy('createdAt', 'desc'),
    limit(10)
  );
  return onSnapshot(
    q,
    (snap) => {
      const now = Date.now();
      const list: RoomInviteDoc[] = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data() as RoomInviteDoc & { createdAt?: { toMillis?: () => number } };
        const createdMs = typeof d.createdAt?.toMillis === 'function' ? d.createdAt.toMillis() : now;
        if (d.status === 'pending' && now - createdMs <= INVITE_TTL_MS) {
          list.push(d);
        } else {
          void deleteDoc(docSnap.ref).catch(() => {});
        }
      });
      onInvites(list);
    },
    (err) => {
      console.warn(
        'Invite listener warning:',
        JSON.stringify(formatFirestoreErrorLog(err, OperationType.LIST, invitesPath))
      );
    }
  );
}

export async function respondToRoomInvite(
  uid: string,
  inviteId: string,
  _status: 'accepted' | 'declined'
): Promise<void> {
  const path = `driverProfiles/${uid}/invites/${inviteId}`;
  try {
    await deleteDoc(doc(db, 'driverProfiles', uid, 'invites', inviteId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function getFriendshipPairId(uidA: string, uidB: string): string {
  const [u0, u1] = uidA < uidB ? [uidA, uidB] : [uidB, uidA];
  return `${u0}__${u1}`;
}

function sanitizeFriendSnapshot(snap: FriendSnapshot): FriendSnapshot {
  const cleanFriendCode = /^APEX-[A-Z0-9]{4,8}$/.test(snap.friendCode)
    ? snap.friendCode
    : generateFriendCode(snap.uid);
  return {
    uid: snap.uid,
    driverName: clampString(snap.driverName, 32, 'Driver'),
    driverCode: sanitizeDriverCode(snap.driverCode || 'DRV'),
    driverNumber: Math.max(1, Math.min(99, Math.round(snap.driverNumber || 27))),
    friendCode: cleanFriendCode,
    teamId: clampString(snap.teamId, 40, 'emerald_aston'),
  };
}

export async function sendFriendRequest(
  mySnap: FriendSnapshot,
  targetSnap: FriendSnapshot
): Promise<{
  ok: boolean;
  status?: 'pending' | 'accepted';
  message: string;
}> {
  if (!mySnap.uid || !targetSnap.uid) {
    return { ok: false, message: 'Invalid driver identity.' };
  }
  if (mySnap.uid === targetSnap.uid) {
    return { ok: false, message: 'You cannot add yourself as a friend.' };
  }

  const pairId = getFriendshipPairId(mySnap.uid, targetSnap.uid);
  const path = `friendships/${pairId}`;
  const docRef = doc(db, 'friendships', pairId);

  let existingSnap;
  try {
    existingSnap = await getDoc(docRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  if (existingSnap.exists()) {
    const existing = existingSnap.data() as FriendshipDoc;
    if (existing.status === 'accepted') {
      return {
        ok: false,
        status: 'accepted',
        message: `${targetSnap.driverName} is already in your Friends List.`,
      };
    }
    if (existing.toUid === mySnap.uid && existing.status === 'pending') {
      try {
        await updateDoc(docRef, {
          status: 'accepted',
          updatedAt: serverTimestamp(),
        });
        return {
          ok: true,
          status: 'accepted',
          message: `Accepted ${targetSnap.driverName}'s friend request!`,
        };
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    }
    return {
      ok: false,
      status: 'pending',
      message: `Friend request already pending with ${targetSnap.driverName}.`,
    };
  }

  const cleanMe = sanitizeFriendSnapshot(mySnap);
  const cleanTarget = sanitizeFriendSnapshot(targetSnap);
  const [u0, u1] =
    cleanMe.uid < cleanTarget.uid ? [cleanMe.uid, cleanTarget.uid] : [cleanTarget.uid, cleanMe.uid];
  const [s0, s1] =
    cleanMe.uid < cleanTarget.uid ? [cleanMe, cleanTarget] : [cleanTarget, cleanMe];

  try {
    await setDoc(docRef, {
      pairId,
      memberUids: [u0, u1],
      fromUid: cleanMe.uid,
      toUid: cleanTarget.uid,
      status: 'pending',
      profiles: {
        [u0]: s0,
        [u1]: s1,
      },
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }

  return {
    ok: true,
    status: 'pending',
    message: `Friend request sent to ${cleanTarget.driverName}.`,
  };
}

export async function acceptFriendRequest(pairId: string): Promise<void> {
  const path = `friendships/${pairId}`;
  try {
    await updateDoc(doc(db, 'friendships', pairId), {
      status: 'accepted',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function removeFriendship(pairId: string): Promise<void> {
  const path = `friendships/${pairId}`;
  try {
    await deleteDoc(doc(db, 'friendships', pairId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function subscribeToFriendships(
  uid: string,
  onChange: (friendships: FriendshipDoc[]) => void
): () => void {
  if (!uid || auth.currentUser?.uid !== uid) {
    onChange([]);
    return () => {};
  }
  const q = query(
    collection(db, 'friendships'),
    where('memberUids', 'array-contains', uid),
    orderBy('updatedAt', 'desc'),
    limit(50)
  );
  return onSnapshot(
    q,
    (snap) => {
      const docs: FriendshipDoc[] = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data() as FriendshipDoc;
        if (d.status === 'pending' || d.status === 'accepted') {
          docs.push(d);
        }
      });
      onChange(docs);
    },
    (err) => {
      console.warn(
        'Friendships listener warning:',
        JSON.stringify(formatFirestoreErrorLog(err, OperationType.LIST, 'friendships'))
      );
    }
  );
}

export async function fetchFriendDriverProfiles(
  acceptedFriendUids: string[]
): Promise<Record<string, PublicDriverProfile>> {
  const uniqueUids = Array.from(new Set(acceptedFriendUids.filter(Boolean))).slice(0, 30);
  const result: Record<string, PublicDriverProfile> = {};
  if (uniqueUids.length === 0) return result;

  // Individual document get() enforces owner + accepted-friend security rule cleanly per friend
  await Promise.all(
    uniqueUids.map(async (uid) => {
      try {
        const snap = await getDoc(doc(db, 'driverProfiles', uid));
        if (snap.exists()) {
          result[uid] = hydratePublicProfile(snap.data() as Record<string, unknown>);
        }
      } catch (err) {
        console.warn(`Friend profile fetch skipped for ${uid}:`, err);
      }
    })
  );
  return result;
}

export async function migrateLegacyRaceHistoryIfNeeded(
  uid: string,
  legacyHistory: CareerRaceRecord[]
): Promise<void> {
  if (!uid || auth.currentUser?.uid !== uid || !Array.isArray(legacyHistory) || legacyHistory.length === 0) {
    return;
  }
  try {
    const baseMs = Date.now();
    const candidates = legacyHistory.slice(0, 24).map((rec, idx) => ({
      rec,
      idx,
      recordId: sanitizeRecordId(
        `s${Math.max(1, Math.round(Number(rec.season) || 1))}_r${String(Math.max(1, Math.round(Number(rec.round) || 1))).padStart(2, '0')}_m${idx}`
      ),
    }));
    const existingSnaps = await Promise.all(
      candidates.map(({ recordId }) => getDoc(doc(db, 'users', uid, 'raceHistory', recordId)))
    );
    const batch = writeBatch(db);
    let pendingWrites = 0;
    candidates.forEach(({ rec, idx, recordId }, i) => {
      if (existingSnaps[i]?.exists()) return;
      batch.set(
        doc(db, 'users', uid, 'raceHistory', recordId),
        buildRaceHistoryDocPayload(uid, recordId, rec, baseMs - idx * 1000)
      );
      pendingWrites++;
    });
    if (pendingWrites > 0) {
      await batch.commit();
    }
  } catch (err) {
    console.warn('Legacy raceHistory migration skipped:', err);
  }
}

export async function fetchRaceHistoryPage(
  uid: string,
  pageSize = 8,
  cursorDoc?: QueryDocumentSnapshot | null
): Promise<{
  items: CareerRaceRecord[];
  lastDoc: QueryDocumentSnapshot | null;
  hasMore: boolean;
}> {
  if (!uid || auth.currentUser?.uid !== uid) {
    return { items: [], lastDoc: null, hasMore: false };
  }
  const path = `users/${uid}/raceHistory`;
  try {
    const constraints: QueryConstraint[] = [
      orderBy('recordedAtMs', 'desc'),
      orderBy(documentId(), 'desc'),
    ];
    if (cursorDoc) {
      constraints.push(startAfter(cursorDoc));
    }
    constraints.push(limit(pageSize + 1));

    const snap = await getDocs(query(collection(db, 'users', uid, 'raceHistory'), ...constraints));
    const docs = snap.docs;
    const hasMore = docs.length > pageSize;
    const pageDocs = hasMore ? docs.slice(0, pageSize) : docs;

    const items: CareerRaceRecord[] = pageDocs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        season: Number(data.season ?? 1),
        round: Number(data.round ?? 1),
        circuitId: data.circuitId as CircuitId,
        circuitName: String(data.circuitName ?? data.circuitId ?? ''),
        finishPosition: Number(data.finishPosition ?? 1),
        fastestLapSec: typeof data.fastestLapSec === 'number' ? data.fastestLapSec : null,
        fastestLapBonus: Boolean(data.fastestLapBonus),
        creditsEarned: Number(data.creditsEarned ?? 0),
        pointsEarned: Number(data.pointsEarned ?? 0),
        weather: (data.weather as CareerRaceRecord['weather']) ?? 'clear',
        gridStart: typeof data.gridStart === 'number' ? data.gridStart : undefined,
        beatRival: typeof data.beatRival === 'boolean' ? data.beatRival : undefined,
      };
    });

    return {
      items,
      lastDoc: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
      hasMore,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function recordCircuitPersonalBest(params: {
  uid: string;
  driverName: string;
  driverCode: string;
  driverNumber: number;
  teamId: string;
  circuitId: CircuitId;
  bestLapSec: number;
}): Promise<void> {
  if (!params.uid || auth.currentUser?.uid !== params.uid || !Number.isFinite(params.bestLapSec)) return;
  if (params.bestLapSec < 20 || params.bestLapSec > 3600) return;

  const safeCircuitId = clampString(String(params.circuitId), 40, 'monza');
  const entryId = `${safeCircuitId}_${params.uid}`;
  const path = `circuitLeaderboards/${entryId}`;
  try {
    await setDoc(doc(db, 'circuitLeaderboards', entryId), {
      entryId,
      circuitId: safeCircuitId,
      uid: params.uid,
      driverName: clampString(params.driverName, 32, 'Alex Mercer'),
      driverCode: sanitizeDriverCode(params.driverCode),
      driverNumber: Math.max(1, Math.min(99, Math.round(params.driverNumber || 27))),
      teamId: clampString(params.teamId, 40, 'emerald_aston'),
      bestLapSec: Number(params.bestLapSec.toFixed(3)),
      updatedAtMs: Date.now(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn(`Circuit leaderboard write skipped (${path}):`, err);
  }
}

export async function fetchCircuitLeaderboard(
  circuitId: CircuitId,
  pageSize = 10,
  cursorDoc?: QueryDocumentSnapshot | null
): Promise<{
  entries: CircuitLeaderboardEntry[];
  lastDoc: QueryDocumentSnapshot | null;
  hasMore: boolean;
}> {
  const path = `circuitLeaderboards`;
  try {
    const constraints: QueryConstraint[] = [
      where('circuitId', '==', circuitId),
      where('bestLapSec', '>=', 20),
      where('bestLapSec', '<=', 3600),
      orderBy('bestLapSec', 'asc'),
      orderBy(documentId(), 'asc'),
    ];
    if (cursorDoc) {
      constraints.push(startAfter(cursorDoc));
    }
    constraints.push(limit(pageSize + 1));

    const snap = await getDocs(query(collection(db, 'circuitLeaderboards'), ...constraints));
    const docs = snap.docs;
    const hasMore = docs.length > pageSize;
    const pageDocs = hasMore ? docs.slice(0, pageSize) : docs;

    const entries: CircuitLeaderboardEntry[] = pageDocs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        entryId: String(data.entryId ?? d.id),
        circuitId: (data.circuitId as CircuitId) ?? circuitId,
        uid: String(data.uid ?? ''),
        driverName: String(data.driverName ?? 'Driver'),
        driverCode: String(data.driverCode ?? 'DRV'),
        driverNumber: Number(data.driverNumber ?? 27),
        teamId: String(data.teamId ?? 'emerald_aston'),
        bestLapSec: Number(data.bestLapSec ?? 0),
        updatedAtMs: typeof data.updatedAtMs === 'number' ? data.updatedAtMs : undefined,
      };
    });

    return {
      entries,
      lastDoc: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
      hasMore,
    };
  } catch (err) {
    console.warn(`Leaderboard fetch warning (${path}):`, err);
    return { entries: [], lastDoc: null, hasMore: false };
  }
}

export async function saveFinalMultiplayerResult(params: {
  roomCode: string;
  hostUid: string;
  circuitId: CircuitId;
  laps: number;
  participantUids: string[];
  fastestLapDriverId: string | null;
  fastestLapDriverCode: string | null;
  fastestLapTime: number | null;
  standings: MultiplayerStandingEntry[];
}): Promise<void> {
  if (!params.hostUid || auth.currentUser?.uid !== params.hostUid || !params.roomCode || params.standings.length === 0) return;
  const cleanRoomCode = params.roomCode
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
  if (cleanRoomCode.length !== 6) return;

  const participantUids = Array.from(
    new Set([params.hostUid, ...params.participantUids].filter(Boolean))
  ).slice(0, 10);

  const resultId = sanitizeRecordId(`${cleanRoomCode}_${Date.now().toString(36)}`);
  const path = `multiplayerResults/${resultId}`;
  const safeFastestLapTime =
    typeof params.fastestLapTime === 'number' &&
    Number.isFinite(params.fastestLapTime) &&
    params.fastestLapTime >= 0 &&
    params.fastestLapTime <= 3600
      ? Number(params.fastestLapTime.toFixed(3))
      : null;
  const finishedAtMs = Date.now();
  try {
    await setDoc(doc(db, 'multiplayerResults', resultId), {
      resultId,
      roomCode: cleanRoomCode,
      hostUid: params.hostUid,
      circuitId: clampString(String(params.circuitId), 40, 'monza'),
      laps: Math.max(1, Math.min(10, Math.round(params.laps))),
      participantUids,
      fastestLapDriverId: params.fastestLapDriverId ? String(params.fastestLapDriverId).slice(0, 128) : null,
      fastestLapDriverCode: params.fastestLapDriverCode ? String(params.fastestLapDriverCode).slice(0, 16) : null,
      fastestLapTime: safeFastestLapTime,
      standings: params.standings.slice(0, 10).map((s) => ({
        id: String(s.id ?? ''),
        name: clampString(s.name ?? 'Driver', 32, 'Driver'),
        code: sanitizeDriverCode(s.code ?? 'DRV'),
        teamColor: String(s.teamColor ?? '#38BDF8').slice(0, 16),
        position: Math.max(1, Math.min(20, Math.round(s.position ?? 1))),
        lap: Math.max(1, Math.min(99, Math.round(s.lap ?? 1))),
        progress: Number((s.progress ?? 0).toFixed(3)),
        gapSec: Number((s.gapSec ?? 0).toFixed(3)),
        bestLap: typeof s.bestLap === 'number' ? Number(s.bestLap.toFixed(3)) : null,
        isHuman: Boolean(s.isHuman),
        uid: s.uid ?? null,
        pitting: Boolean(s.pitting),
        pitStops: Math.max(0, Math.round(s.pitStops ?? 0)),
        retired: Boolean(s.retired),
        dnfReason: s.dnfReason ? String(s.dnfReason).slice(0, 64) : null,
        finished: Boolean(s.finished),
        finishTime: typeof s.finishTime === 'number' ? Number(s.finishTime.toFixed(3)) : null,
      })),
      finishedAtMs,
      expiresAtMs: finishedAtMs + MULTIPLAYER_RESULT_TTL_MS,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn(`Multiplayer final result archive skipped (${path}):`, err);
  }
}

export const MULTIPLAYER_RESULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Deletes expired temporary multiplayerResults documents (older than 7 days)
 * belonging to the signed-in participant. Strictly bounded to protect quotas.
 */
export async function cleanupExpiredMultiplayerResults(uid: string): Promise<number> {
  if (!uid || auth.currentUser?.uid !== uid) return 0;
  try {
    const now = Date.now();
    const snap = await getDocs(
      query(
        collection(db, 'multiplayerResults'),
        where('participantUids', 'array-contains', uid),
        limit(25)
      )
    );
    const expiredDocs = snap.docs.filter((d) => {
      const data = d.data() as { expiresAtMs?: unknown; finishedAtMs?: unknown };
      const exp =
        typeof data.expiresAtMs === 'number' && Number.isFinite(data.expiresAtMs)
          ? data.expiresAtMs
          : typeof data.finishedAtMs === 'number' && Number.isFinite(data.finishedAtMs)
            ? data.finishedAtMs + MULTIPLAYER_RESULT_TTL_MS
            : null;
      return exp !== null && exp <= now;
    });
    if (expiredDocs.length === 0) return 0;
    const batch = writeBatch(db);
    expiredDocs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    return expiredDocs.length;
  } catch (err) {
    console.warn('Expired multiplayer result cleanup skipped:', err);
    return 0;
  }
}

/**
 * Checks if a newly set lap breaks the current #1 permanent record on circuitLeaderboards.
 */
export async function isCircuitRecordBroken(
  circuitId: CircuitId,
  lapSec: number
): Promise<boolean> {
  if (!Number.isFinite(lapSec) || lapSec < 12 || lapSec > 3600) return false;
  try {
    const safeCircuitId = clampString(String(circuitId), 40, 'monza');
    const snap = await getDocs(
      query(
        collection(db, 'circuitLeaderboards'),
        where('circuitId', '==', safeCircuitId),
        orderBy('bestLapSec', 'asc'),
        limit(1)
      )
    );
    if (snap.empty) return true;
    const top = snap.docs[0].data() as { bestLapSec?: unknown };
    return typeof top.bestLapSec === 'number' ? lapSec < top.bestLapSec - 0.0005 : true;
  } catch {
    return false;
  }
}

const RECENT_LOGIN_MAX_AGE_MS = 4 * 60 * 1000;

/**
 * Permanently deletes a signed-in driver's Firestore data (career, race history,
 * invites, friendships, friend code, driver profile, private user record, and
 * circuit leaderboard best laps) followed by their Firebase Auth account.
 * Runs Firestore cleanup before deleting the Auth user so owner rules remain satisfied.
 */
export async function deleteDriverAccountAndData(
  user: User,
  friendCode?: string | null,
  onBeforeWipe?: () => void
): Promise<void> {
  const uid = user.uid;
  if (!uid) {
    throw new Error('No active driver account found.');
  }

  // Ensure a fresh auth session BEFORE wiping Firestore so we never leave an orphaned Auth account
  const lastSignInMs = user.metadata.lastSignInTime
    ? Date.parse(user.metadata.lastSignInTime)
    : 0;
  const isGoogle = user.providerData.some((p) => p.providerId === 'google.com');
  const isSessionStale = !lastSignInMs || Date.now() - lastSignInMs > RECENT_LOGIN_MAX_AGE_MS;

  if (isSessionStale && isGoogle) {
    try {
      await reauthenticateWithPopup(user, new GoogleAuthProvider());
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        throw new Error('Deletion cancelled. Please re-verify your Google account to delete it.');
      }
      throw new Error('Could not re-verify your Google sign-in. Please sign out, sign back in, and try again.');
    }
  }

  onBeforeWipe?.();

  // 1. Delete paginated race history subcollection (scoped owner query)
  const raceHistoryPath = `users/${uid}/raceHistory`;
  try {
    while (true) {
      const snap = await getDocs(
        query(collection(db, 'users', uid, 'raceHistory'), where('uid', '==', uid), limit(200))
      );
      if (snap.empty) break;
      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      if (snap.size < 200) break;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, raceHistoryPath);
  }

  // 2. Delete pending/stored room invites addressed to this driver
  const invitesPath = `driverProfiles/${uid}/invites`;
  try {
    while (true) {
      const snap = await getDocs(
        query(
          collection(db, 'driverProfiles', uid, 'invites'),
          where('toUid', '==', uid),
          limit(100)
        )
      );
      if (snap.empty) break;
      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      if (snap.size < 100) break;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, invitesPath);
  }

  // 3. Delete all mutual friendships and pending friend requests containing this UID
  const friendshipsPath = 'friendships';
  try {
    while (true) {
      const snap = await getDocs(
        query(
          collection(db, 'friendships'),
          where('memberUids', 'array-contains', uid),
          limit(100)
        )
      );
      if (snap.empty) break;
      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      if (snap.size < 100) break;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, friendshipsPath);
  }

  // 4. Delete personal circuit leaderboard entries deterministically (only those that exist & match uid)
  const finalBatch = writeBatch(db);
  for (const circuitId of CIRCUIT_ORDER) {
    const entryId = `${circuitId}_${uid}`;
    const entryRef = doc(db, 'circuitLeaderboards', entryId);
    try {
      const snap = await getDoc(entryRef);
      if (snap.exists() && snap.data()?.uid === uid) {
        finalBatch.delete(entryRef);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `circuitLeaderboards/${entryId}`);
    }
  }

  // 5. Delete friendCode lookup card if it exists and belongs to this driver
  const code = (friendCode || generateFriendCode(uid)).trim().toUpperCase();
  if (/^APEX-[A-Z0-9]{4,8}$/.test(code)) {
    const codeRef = doc(db, 'friendCodes', code);
    try {
      const codeSnap = await getDoc(codeRef);
      if (codeSnap.exists() && codeSnap.data()?.uid === uid) {
        finalBatch.delete(codeRef);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `friendCodes/${code}`);
    }
  }

  // 6. Delete career save, driver profile, and private user account record atomically
  finalBatch.delete(doc(db, 'users', uid, 'saveData', 'career'));
  finalBatch.delete(doc(db, 'driverProfiles', uid));
  finalBatch.delete(doc(db, 'users', uid));

  try {
    await finalBatch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `users/${uid}`);
  }

  // 7. Finally delete the Firebase Authentication user account
  try {
    await deleteUser(user);
  } catch (err) {
    const code = (err as { code?: string })?.code ?? '';
    if (code === 'auth/requires-recent-login') {
      throw new Error(
        'Your driver data was cleared, but please sign out, sign back in, and click Delete Account once more to remove your login.'
      );
    }
    throw new Error('Could not complete Firebase login deletion. Please sign in again and retry.');
  }
}

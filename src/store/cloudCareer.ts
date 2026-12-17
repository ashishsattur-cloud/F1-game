import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  AssistSettings,
  CareerState,
  CircuitId,
  CloudAccountMeta,
  DriverStandingEntry,
  PublicDriverProfile,
} from '../types/game';
import { FriendSnapshot, FriendshipDoc, RoomInviteDoc } from '../types/multiplayer';
import { CIRCUIT_ORDER, TEAMS } from '../data/teamsAndCircuits';
import { sanitizeTeamAdminConfig } from '../data/teamAdminPresets';
import {
  buildInitialStandings,
  computeConstructorStandings,
  createNewCareer,
  DEFAULT_ASSISTS,
  DEFAULT_GAMEPAD_MAPPING,
  sanitizeAchievements,
  sanitizeDriverCode,
  sanitizeDriverNumber,
} from './careerStore';

export function generateFriendCode(uid: string): string {
  const alnum = uid.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  // Deterministic 6-char code from UID so it stays consistent across re-hydrations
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

export const PROFILE_STALENESS_MS = 5 * 60 * 1000;

export function getEffectiveOnlineStatus(
  profile?: PublicDriverProfile | null
): 'idle' | 'in_paddock' | 'in_race' {
  if (!profile || profile.onlineStatus === 'idle') return 'idle';
  if (
    typeof profile.updatedAtMs === 'number' &&
    Date.now() - profile.updatedAtMs > PROFILE_STALENESS_MS
  ) {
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
    return createNewCareer(cleanName, code, 27, 'emerald_aston');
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

  const migratedHistory = (parsed.raceHistory ?? []).slice(0, 24).map((r) => ({
    ...r,
    fastestLapBonus: r.fastestLapBonus ?? false,
  }));

  const fallbackStandings =
    migratedStandings.length > 0
      ? migratedStandings
      : buildInitialStandings(cleanName, cleanCode, parsed.teamId || 'emerald_aston');

  return {
    driverName: cleanName,
    driverCode: cleanCode,
    driverNumber: cleanNumber,
    teamId: TEAMS.some((t) => t.id === parsed.teamId) ? (parsed.teamId as string) : 'emerald_aston',
    season: Math.max(1, Math.round(parsed.season ?? 1)),
    roundIndex: Math.max(0, Math.round(parsed.roundIndex ?? 0) % CIRCUIT_ORDER.length),
    credits: Math.max(0, Number(parsed.credits ?? 4200)),
    reputation: Math.max(0, Math.min(100, Number(parsed.reputation ?? 25))),
    rnd: {
      aero: Math.max(1, Math.min(5, Math.round(parsed.rnd?.aero ?? 1))),
      powertrain: Math.max(1, Math.min(5, Math.round(parsed.rnd?.powertrain ?? 1))),
      chassis: Math.max(1, Math.min(5, Math.round(parsed.rnd?.chassis ?? 1))),
      tirePreservation: Math.max(1, Math.min(5, Math.round(parsed.rnd?.tirePreservation ?? 1))),
    },
    driverStandings: fallbackStandings,
    constructorStandings,
    raceHistory: migratedHistory,
    bestLapsByCircuit: parsed.bestLapsByCircuit ?? {},
    lastSeasonSummary: parsed.lastSeasonSummary ?? null,
    achievements: sanitizeAchievements(parsed.achievements),
    teamAdminConfig: sanitizeTeamAdminConfig(parsed.teamAdminConfig),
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
      aero: Math.max(1, Math.min(5, Math.round(career.rnd?.aero ?? 1))),
      powertrain: Math.max(1, Math.min(5, Math.round(career.rnd?.powertrain ?? 1))),
      chassis: Math.max(1, Math.min(5, Math.round(career.rnd?.chassis ?? 1))),
      tirePreservation: Math.max(1, Math.min(5, Math.round(career.rnd?.tirePreservation ?? 1))),
    },
    driverStandings: (career.driverStandings ?? []).slice(0, 10),
    constructorStandings: (career.constructorStandings ?? []).slice(0, 5),
    raceHistory: (career.raceHistory ?? []).slice(0, 11),
    bestLapsByCircuit: compactBestLaps(career.bestLapsByCircuit),
    lastSeasonSummary: career.lastSeasonSummary ?? null,
    achievements: sanitizeAchievements(career.achievements),
    teamAdminConfig: sanitizeTeamAdminConfig(career.teamAdminConfig),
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
  const wins = Math.max(
    0,
    Math.round(
      Math.max(
        playerRow?.wins ?? 0,
        career.raceHistory.filter((r) => r.finishPosition === 1).length
      )
    )
  );
  const podiums = Math.max(
    0,
    Math.round(
      Math.max(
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
    careerPoints: Math.max(0, Math.round(playerRow?.points ?? 0)),
    wins,
    podiums,
    fastestLaps,
    racesCompleted: Math.max(0, Math.round(career.raceHistory.length)),
    bestLapsByCircuit: compactBestLaps(career.bestLapsByCircuit),
    isPublicProfile: true,
    onlineStatus,
    updatedAt: serverTimestamp(),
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

  let userSnap;
  try {
    userSnap = await getDoc(doc(db, 'users', uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userPath);
  }

  let careerSnap;
  try {
    careerSnap = await getDoc(doc(db, 'users', uid, 'saveData', 'career'));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, careerPath);
  }

  let profileSnap;
  try {
    profileSnap = await getDoc(doc(db, 'driverProfiles', uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, profilePath);
  }

  const defaultDisplay = clampString(
    preferredDriverName || user.displayName || user.email?.split('@')[0] || 'Alex Mercer',
    60,
    'Alex Mercer'
  );
  const cleanEmail = clampString(user.email || 'driver@apexgrid.local', 254, 'driver@apexgrid.local');
  const providerId = user.providerData?.[0]?.providerId ?? 'password';

  if (userSnap.exists() && careerSnap.exists()) {
    const uData = userSnap.data();
    const cData = careerSnap.data() as Partial<CareerState> & { assists?: Partial<AssistSettings> };
    const friendCode =
      typeof uData.friendCode === 'string' && /^APEX-[A-Z0-9]{4,8}$/.test(uData.friendCode)
        ? uData.friendCode
        : generateFriendCode(uid);
    const hydratedCareer = hydrateCareerDoc(cData, defaultDisplay);
    const hydratedAssists = sanitizeAssists(cData.assists);

    // Ensure multiplayer public profile & friend code map exist
    if (!profileSnap.exists()) {
      try {
        const batch = writeBatch(db);
        batch.set(
          doc(db, 'driverProfiles', uid),
          buildDriverProfileDocPayload(uid, friendCode, hydratedCareer, 'in_paddock')
        );
        batch.set(doc(db, 'friendCodes', friendCode), {
          uid,
          friendCode,
          createdAt: serverTimestamp(),
        });
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, profilePath);
      }
    }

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

  // First-time cloud initialization for this user account
  const friendCode =
    userSnap.exists() && typeof userSnap.data().friendCode === 'string'
      ? userSnap.data().friendCode
      : generateFriendCode(uid);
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
      batch.set(
        doc(db, 'driverProfiles', uid),
        buildDriverProfileDocPayload(uid, friendCode, freshCareer, 'in_paddock')
      );
      batch.set(doc(db, 'friendCodes', friendCode), {
        uid,
        friendCode,
        createdAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, careerPath);
  }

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

const lastPresenceMap = new Map<string, { status: 'idle' | 'in_paddock' | 'in_race'; atMs: number }>();
const lastPublicDigestMap = new Map<string, string>();
const lastCareerDigestMap = new Map<string, string>();

export async function updateDriverPresence(
  uid: string,
  onlineStatus: 'idle' | 'in_paddock' | 'in_race',
  force = false
): Promise<void> {
  if (!uid) return;
  const now = Date.now();
  const prev = lastPresenceMap.get(uid);
  if (
    !force &&
    prev &&
    prev.status === onlineStatus &&
    (onlineStatus === 'idle' || now - prev.atMs < 120_000)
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
    // Presence updates on unload/background can fail transiently; don't crash app
    console.warn('Presence update skipped:', err);
  }
}

export async function syncCareerToCloud(
  uid: string,
  friendCode: string,
  career: CareerState,
  assists: AssistSettings,
  onlineStatus: 'idle' | 'in_paddock' | 'in_race' = 'in_paddock'
): Promise<void> {
  const careerRef = doc(db, 'users', uid, 'saveData', 'career');
  const profileRef = doc(db, 'driverProfiles', uid);
  const careerPayload = buildCareerSaveDocPayload(uid, career, assists);
  const { updatedAt: _omitC, ...careerDigestFields } = careerPayload;
  const nextCareerDigest = JSON.stringify(careerDigestFields);
  const prevCareerDigest = lastCareerDigestMap.get(uid);

  const profilePayload = buildDriverProfileDocPayload(uid, friendCode, career, onlineStatus);
  const { updatedAt: _omitP, ...digestFields } = profilePayload;
  const nextDigest = JSON.stringify(digestFields);
  const prevDigest = lastPublicDigestMap.get(uid);

  const careerChanged = prevCareerDigest !== nextCareerDigest;
  const profileChanged = prevDigest !== nextDigest;
  if (!careerChanged && !profileChanged) {
    return;
  }

  try {
    if (careerChanged && !profileChanged) {
      await setDoc(careerRef, careerPayload);
      lastCareerDigestMap.set(uid, nextCareerDigest);
    } else if (!careerChanged && profileChanged) {
      await setDoc(profileRef, profilePayload);
      lastPublicDigestMap.set(uid, nextDigest);
      lastPresenceMap.set(uid, { status: onlineStatus, atMs: Date.now() });
    } else {
      const batch = writeBatch(db);
      batch.set(careerRef, careerPayload);
      batch.set(profileRef, profilePayload);
      await batch.commit();
      lastCareerDigestMap.set(uid, nextCareerDigest);
      lastPublicDigestMap.set(uid, nextDigest);
      lastPresenceMap.set(uid, { status: onlineStatus, atMs: Date.now() });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/saveData/career`);
  }
}

export async function lookupDriverByFriendCode(
  rawCode: string
): Promise<
  | { status: 'found'; profile: PublicDriverProfile }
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

  const targetUid = codeSnap.data().uid;
  if (typeof targetUid !== 'string' || !targetUid) {
    return { status: 'not_found' };
  }

  let profileSnap;
  try {
    profileSnap = await getDoc(doc(db, 'driverProfiles', targetUid));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `driverProfiles/${targetUid}`);
  }

  if (!profileSnap.exists()) {
    return { status: 'not_found' };
  }

  return {
    status: 'found',
    profile: hydratePublicProfile(profileSnap.data() as Record<string, unknown>),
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

  const cleanRoomCode = params.roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  if (cleanRoomCode.length !== 6) {
    return { ok: false, message: 'Invalid Room Code.' };
  }

  const inviteId = `inv_${cleanRoomCode}_${Date.now().toString(36)}`;
  const path = `driverProfiles/${params.targetUid}/invites/${inviteId}`;
  try {
    await setDoc(doc(db, 'driverProfiles', params.targetUid, 'invites', inviteId), {
      inviteId,
      toUid: params.targetUid,
      fromUid: params.fromUid,
      fromDriverName: clampString(params.fromDriverName, 32, 'Driver'),
      fromDriverCode: sanitizeDriverCode(params.fromDriverCode),
      fromFriendCode: params.fromFriendCode,
      roomCode: cleanRoomCode,
      circuitId: params.circuitId,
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

export async function pruneStaleInvites(uid: string): Promise<void> {
  if (!uid) return;
  try {
    const snap = await getDocs(
      query(
        collection(db, 'driverProfiles', uid, 'invites'),
        where('toUid', '==', uid),
        limit(25)
      )
    );
    if (snap.empty) return;
    const now = Date.now();
    const batch = writeBatch(db);
    let count = 0;
    snap.forEach((docSnap) => {
      const d = docSnap.data() as RoomInviteDoc & { createdAt?: { toMillis?: () => number } };
      const createdMs = typeof d.createdAt?.toMillis === 'function' ? d.createdAt.toMillis() : now;
      if (d.status !== 'pending' || now - createdMs > INVITE_TTL_MS) {
        batch.delete(docSnap.ref);
        count++;
      }
    });
    if (count > 0) {
      await batch.commit();
    }
  } catch {
    // Non-critical housekeeping
  }
}

export function subscribeToPendingInvites(
  uid: string,
  onInvites: (invites: RoomInviteDoc[]) => void
): () => void {
  void pruneStaleInvites(uid);
  const q = query(
    collection(db, 'driverProfiles', uid, 'invites'),
    where('toUid', '==', uid),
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
          // Delete resolved or expired invites immediately to keep collection lean
          void deleteDoc(docSnap.ref).catch(() => {});
        }
      });
      onInvites(list);
    },
    (err) => {
      console.warn('Invite listener warning:', err);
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
  const [u0, u1] = cleanMe.uid < cleanTarget.uid ? [cleanMe.uid, cleanTarget.uid] : [cleanTarget.uid, cleanMe.uid];
  const [s0, s1] = cleanMe.uid < cleanTarget.uid ? [cleanMe, cleanTarget] : [cleanTarget, cleanMe];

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
  const q = query(
    collection(db, 'friendships'),
    where('memberUids', 'array-contains', uid),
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
      console.warn('Friendships listener warning:', err);
    }
  );
}

export async function fetchFriendDriverProfiles(
  uids: string[]
): Promise<Record<string, PublicDriverProfile>> {
  const uniqueUids = Array.from(new Set(uids.filter(Boolean))).slice(0, 25);
  const result: Record<string, PublicDriverProfile> = {};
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

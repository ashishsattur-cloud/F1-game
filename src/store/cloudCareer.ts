import { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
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
import { RoomInviteDoc } from '../types/multiplayer';
import { CIRCUIT_ORDER, TEAMS } from '../data/teamsAndCircuits';
import {
  buildInitialStandings,
  computeConstructorStandings,
  createNewCareer,
  DEFAULT_ASSISTS,
  DEFAULT_GAMEPAD_MAPPING,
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

function sanitizeAssists(raw?: Partial<AssistSettings> | null): AssistSettings {
  const savedCamBtn = raw?.gamepadMapping?.cameraButton;
  return {
    ...DEFAULT_ASSISTS,
    ...(raw ?? {}),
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
  };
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
    raceHistory: (career.raceHistory ?? []).slice(0, 24),
    bestLapsByCircuit: career.bestLapsByCircuit ?? {},
    lastSeasonSummary: career.lastSeasonSummary ?? null,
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
    bestLapsByCircuit: career.bestLapsByCircuit ?? {},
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

export async function syncCareerToCloud(
  uid: string,
  friendCode: string,
  career: CareerState,
  assists: AssistSettings,
  onlineStatus: 'idle' | 'in_paddock' | 'in_race' = 'in_paddock'
): Promise<void> {
  const careerRef = doc(db, 'users', uid, 'saveData', 'career');
  const profileRef = doc(db, 'driverProfiles', uid);
  try {
    const batch = writeBatch(db);
    batch.set(careerRef, buildCareerSaveDocPayload(uid, career, assists));
    batch.set(profileRef, buildDriverProfileDocPayload(uid, friendCode, career, onlineStatus));
    await batch.commit();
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
    profile: profileSnap.data() as PublicDriverProfile,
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
  if (lookup.profile.uid === params.fromUid) {
    return { ok: false, message: 'Cannot invite your own account.' };
  }

  const cleanRoomCode = params.roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  if (cleanRoomCode.length !== 6) {
    return { ok: false, message: 'Invalid Room Code.' };
  }

  const inviteId = `inv_${cleanRoomCode}_${Date.now().toString(36)}`;
  const path = `driverProfiles/${lookup.profile.uid}/invites/${inviteId}`;
  try {
    await setDoc(doc(db, 'driverProfiles', lookup.profile.uid, 'invites', inviteId), {
      inviteId,
      toUid: lookup.profile.uid,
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
    targetName: lookup.profile.driverName,
    targetCode: lookup.profile.driverCode,
  };
}

export function subscribeToPendingInvites(
  uid: string,
  onInvites: (invites: RoomInviteDoc[]) => void
): () => void {
  const q = query(
    collection(db, 'driverProfiles', uid, 'invites'),
    where('toUid', '==', uid),
    limit(10)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: RoomInviteDoc[] = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data() as RoomInviteDoc;
        if (d.status === 'pending') {
          list.push(d);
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
  status: 'accepted' | 'declined'
): Promise<void> {
  const path = `driverProfiles/${uid}/invites/${inviteId}`;
  try {
    await updateDoc(doc(db, 'driverProfiles', uid, 'invites', inviteId), { status });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

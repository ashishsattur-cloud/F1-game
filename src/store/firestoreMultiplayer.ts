import * as THREE from 'three';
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
import { db } from '../firebase';
import { CIRCUITS, TEAMS, TIRE_COMPOUND_SPECS } from '../data/teamsAndCircuits';
import {
  applyCollisionDamage,
  computeTireWeatherGripMetrics,
  createInitialCarState,
  stepVehiclePhysics,
  type CarDynamicState,
  type PhysicsInputs,
  type UpgradeMultipliers,
} from '../engine/physics';
import { DEFAULT_ASSISTS } from './careerStore';
import { buildTrackSpline, type TrackSplineData } from '../engine/trackSpline';
import type {
  CircuitId,
  DamageState,
  TeamSpecs,
  TireCompound,
  WeatherPhase,
  WeatherPreset,
} from '../types/game';
import type {
  ClientTelemetryFrame,
  MultiplayerCarNetState,
  MultiplayerGridEntry,
  MultiplayerImpulseEvent,
  MultiplayerLobbyPlayer,
  MultiplayerRaceLaunchPayload,
  MultiplayerRoomSettings,
  MultiplayerRoomState,
  MultiplayerServerMessage,
  MultiplayerStandingEntry,
  VoiceSignalPayload,
} from '../types/multiplayer';

const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const WEATHER_CYCLE: WeatherPhase[] = [
  'clear',
  'overcast',
  'light_rain',
  'heavy_rain',
  'overcast',
  'clear',
];
const NEUTRAL_UPGRADES: UpgradeMultipliers = { aero: 1, power: 1, chassis: 1, tireWear: 1 };
const HOSTED_ROOM_STORAGE_PREFIX = 'apex_hosted_room_';
const STALE_ROOM_MS = 15 * 60 * 1000;

const round2 = (n: number): number => Math.round(n * 100) / 100;
const round3 = (n: number): number => Math.round(n * 1000) / 1000;

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();

interface FirestoreRoomDoc {
  roomCode: string;
  hostUid: string;
  status: 'lobby' | 'countdown' | 'racing' | 'finished';
  settings: MultiplayerRoomSettings;
  gridOrder: MultiplayerGridEntry[];
  countdownLights: number;
  raceElapsed: number;
  weatherPhase: WeatherPhase;
  wetness: number;
  results: MultiplayerStandingEntry[];
  fastestLapDriverId?: string | null;
  fastestLapDriverCode?: string | null;
  fastestLapTime?: number | null;
}

interface FirestorePlayerDoc {
  uid: string;
  roomCode: string;
  driverName: string;
  driverCode: string;
  driverNumber: number;
  friendCode: string;
  teamId: string;
  startingCompound: TireCompound;
  ready: boolean;
  joinedAtMs: number;
}

interface FirestoreCarDoc extends ClientTelemetryFrame {
  uid: string;
  roomCode: string;
}

interface HostAiAgent {
  id: string;
  name: string;
  code: string;
  number: number;
  team: TeamSpecs;
  skill: number;
  car: CarDynamicState;
  lap: number;
  startedRaceLine: boolean;
  totalProgress: number;
  lastT: number;
  currentLapStartTime: number;
  lastLapTime: number | null;
  bestLapTime: number | null;
  finished: boolean;
  finishTime: number | null;
  aiLaneOffset: number;
  aiSteer: number;
  pitting: boolean;
  pitStops: number;
}

export interface FirestoreMultiplayerCallbacks {
  onRoomState: (room: MultiplayerRoomState | null) => void;
  onRaceStart: (payload: MultiplayerRaceLaunchPayload) => void;
  onRaceSnapshot: (snap: Extract<MultiplayerServerMessage, { type: 'race:snapshot' }>) => void;
  onRaceCollision: (event: MultiplayerImpulseEvent) => void;
  onRaceFinished: (data: {
    results: MultiplayerStandingEntry[];
    fastestLapDriverId: string | null;
    fastestLapDriverCode: string | null;
    fastestLapTime: number | null;
  }) => void;
  onVoiceSignal: (fromUid: string, payload: VoiceSignalPayload) => void;
  onError: (message: string) => void;
}

function generateRoomCode(): string {
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)];
  }
  return code;
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

function sanitizeDamage(d?: Partial<DamageState> | null): DamageState {
  return {
    frontWingLeft: Math.round(clampNum(d?.frontWingLeft, 0, 100, 100)),
    frontWingRight: Math.round(clampNum(d?.frontWingRight, 0, 100, 100)),
    rearWing: Math.round(clampNum(d?.rearWing, 0, 100, 100)),
    floor: Math.round(clampNum(d?.floor, 0, 100, 100)),
    suspension: Math.round(clampNum(d?.suspension, 0, 100, 100)),
    powerUnit: Math.round(clampNum(d?.powerUnit, 0, 100, 100)),
  };
}

function sanitizeCompound(c: unknown): TireCompound {
  return c === 'soft' || c === 'medium' || c === 'hard' || c === 'inter' || c === 'wet'
    ? c
    : 'medium';
}

function sanitizeCircuit(c: unknown): CircuitId {
  return typeof c === 'string' && c in CIRCUITS ? (c as CircuitId) : 'spa';
}

function sanitizeWeatherPreset(w: unknown): WeatherPreset {
  return w === 'dynamic' ||
    w === 'clear' ||
    w === 'overcast' ||
    w === 'light_rain' ||
    w === 'heavy_rain'
    ? w
    : 'dynamic';
}

export class FirestoreMultiplayerTransport {
  private uid: string | null = null;
  private profile: {
    driverName: string;
    driverCode: string;
    driverNumber: number;
    friendCode: string;
    teamId: string;
  } | null = null;

  private roomCode: string | null = null;
  private roomDoc: FirestoreRoomDoc | null = null;
  private players: FirestorePlayerDoc[] = [];
  private humanCars = new Map<string, FirestoreCarDoc>();
  private remoteAiCars: MultiplayerCarNetState[] = [];
  private seenEventIds = new Set<string>();

  private lastRoomStatus: 'lobby' | 'countdown' | 'racing' | 'finished' | null = null;
  private lastRoomSyncMs = 0;

  private unsubRoom: (() => void) | null = null;
  private unsubPlayers: (() => void) | null = null;
  private unsubVoiceSignals: (() => void) | null = null;
  private unsubCars: (() => void) | null = null;
  private unsubAi: (() => void) | null = null;
  private unsubEvents: (() => void) | null = null;
  private seenVoiceSignalIds = new Set<string>();
  private voiceSignalSeq = 0;

  private snapshotPumpTimer: number | null = null;
  private telemetryFlushTimer: number | null = null;
  private pendingFrame: ClientTelemetryFrame | null = null;
  private lastTelemetryUploadMs = 0;
  private telemetryWriting = false;
  private lastSentTelemetryDigest = '';
  private orphanCheckedUid: string | null = null;
  private unloadHandlerBound = false;

  // Host simulation state
  private hostSimTimer: number | null = null;
  private hostSpline: TrackSplineData | null = null;
  private hostAiAgents: HostAiAgent[] = [];
  private hostLastTickMs = 0;
  private hostCountdownTimer = 0;
  private hostLastCountdownLights = 0;
  private hostRaceElapsed = 0;
  private hostWeatherPhase: WeatherPhase = 'clear';
  private hostWeatherCycleIdx = 0;
  private hostWeatherCycleTimer = 0;
  private hostWetness = 0;
  private hostRainIntensity = 0;
  private hostLastRoomMetaSyncMs = 0;
  private hostLastSyncedWetness = 0;
  private hostLastSyncedWeather: WeatherPhase = 'clear';
  private hostLastAiWriteMs = 0;
  private hostAiWriting = false;
  private hostCollisionCooldowns = new Map<string, number>();
  private hostEventSeq = 0;
  private publishedEventIds: string[] = [];
  private hostFinishingLock = false;
  private hostFastestLapDriverId: string | null = null;
  private hostFastestLapDriverCode: string | null = null;
  private hostFastestLapTime: number | null = null;

  constructor(private callbacks: FirestoreMultiplayerCallbacks) {}

  private handlePageHide = () => {
    if (!this.roomCode || !this.uid) return;
    if (this.roomDoc && this.roomDoc.hostUid === this.uid) {
      void this.leaveRoom(true);
    } else {
      const code = this.roomCode;
      const uid = this.uid;
      void deleteDoc(doc(db, 'multiplayerRooms', code, 'cars', uid)).catch(() => {});
      void deleteDoc(doc(db, 'multiplayerRooms', code, 'players', uid)).catch(() => {});
    }
  };

  private ensureUnloadHook() {
    if (this.unloadHandlerBound || typeof window === 'undefined') return;
    this.unloadHandlerBound = true;
    window.addEventListener('pagehide', this.handlePageHide);
  }

  public setIdentity(
    uid: string | null,
    profile: {
      driverName: string;
      driverCode: string;
      driverNumber: number;
      friendCode: string;
      teamId: string;
    } | null
  ) {
    if (this.uid !== uid) {
      this.cleanupSession();
      this.orphanCheckedUid = null;
    }
    this.uid = uid;
    this.profile = profile;
    if (uid && this.orphanCheckedUid !== uid) {
      this.orphanCheckedUid = uid;
      void this.purgeAbandonedHostedRoom(uid);
    }
  }

  public getRoomState(): MultiplayerRoomState | null {
    return this.buildRoomState();
  }

  public async createRoom(
    settings?: Partial<MultiplayerRoomSettings>,
    startingCompound: TireCompound = 'medium'
  ) {
    if (!this.uid || !this.profile) {
      this.callbacks.onError('Sign in required to host a multiplayer room.');
      return;
    }

    await this.leaveRoom(true);

    let code = '';
    for (let attempt = 0; attempt < 8; attempt++) {
      const candidate = generateRoomCode();
      const existingSnap = await getDoc(doc(db, 'multiplayerRooms', candidate));
      if (!existingSnap.exists()) {
        code = candidate;
        break;
      }
    }
    if (!code) {
      this.callbacks.onError('Could not allocate a fresh room code. Please try again.');
      return;
    }

    const cleanSettings: MultiplayerRoomSettings = {
      circuitId: sanitizeCircuit(settings?.circuitId),
      laps: Math.max(1, Math.min(10, Math.round(clampNum(settings?.laps, 1, 10, 3)))),
      weatherPreset: sanitizeWeatherPreset(settings?.weatherPreset),
      fillWithAi: settings?.fillWithAi !== undefined ? Boolean(settings.fillWithAi) : true,
    };

    const initialWeather: WeatherPhase =
      cleanSettings.weatherPreset === 'dynamic' ? 'clear' : cleanSettings.weatherPreset;

    const cleanCode = (this.profile.driverCode || 'DRV')
      .replace(/[^A-Z0-9]/gi, '')
      .toUpperCase()
      .slice(0, 3) || 'DRV';
    const cleanNum = Math.max(1, Math.min(99, Math.round(this.profile.driverNumber || 27)));
    const cleanTeam = TEAMS.some((t) => t.id === this.profile?.teamId)
      ? this.profile.teamId
      : TEAMS[0].id;
    const cleanCompound = sanitizeCompound(startingCompound);

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'multiplayerRooms', code), {
        roomCode: code,
        hostUid: this.uid,
        status: 'lobby',
        settings: cleanSettings,
        gridOrder: [],
        countdownLights: 0,
        raceElapsed: 0,
        weatherPhase: initialWeather,
        wetness: initialWeather === 'heavy_rain' ? 0.92 : initialWeather === 'light_rain' ? 0.45 : 0,
        results: [],
        fastestLapDriverId: null,
        fastestLapDriverCode: null,
        fastestLapTime: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'multiplayerRooms', code, 'players', this.uid), {
        uid: this.uid,
        roomCode: code,
        driverName: (this.profile.driverName || 'Driver').trim().slice(0, 32) || 'Driver',
        driverCode: cleanCode,
        driverNumber: cleanNum,
        friendCode: this.profile.friendCode || 'APEX-000000',
        teamId: cleanTeam,
        startingCompound: cleanCompound,
        ready: true,
        joinedAtMs: Date.now(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();

      this.roomCode = code;
      try {
        localStorage.setItem(`${HOSTED_ROOM_STORAGE_PREFIX}${this.uid}`, code);
      } catch {
        // Ignore storage quota errors
      }
      this.ensureUnloadHook();
      this.attachRoomListeners(code);
    } catch (err) {
      this.callbacks.onError(
        err instanceof Error ? err.message : 'Unable to create cloud multiplayer room.'
      );
    }
  }

  public async joinRoom(roomCodeInput: string, startingCompound: TireCompound = 'medium') {
    if (!this.uid || !this.profile) {
      this.callbacks.onError('Sign in required to join a multiplayer room.');
      return;
    }

    const cleanCode = roomCodeInput.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleanCode.length !== 6) {
      this.callbacks.onError('Enter a valid 6-character Room Code.');
      return;
    }

    try {
      const roomRef = doc(db, 'multiplayerRooms', cleanCode);
      const roomSnap = await getDoc(roomRef);
      if (!roomSnap.exists()) {
        this.callbacks.onError(`Room ${cleanCode} was not found.`);
        return;
      }

      const data = roomSnap.data() as FirestoreRoomDoc;
      const myPlayerRef = doc(db, 'multiplayerRooms', cleanCode, 'players', this.uid);
      const existingPlayerSnap = await getDoc(myPlayerRef);

      if (data.status !== 'lobby' && !existingPlayerSnap.exists()) {
        this.callbacks.onError('That room is currently racing. Wait for the host to finish.');
        return;
      }

      const playersSnap = await getDocs(
        query(
          collection(db, 'multiplayerRooms', cleanCode, 'players'),
          where('roomCode', '==', cleanCode),
          limit(10)
        )
      );
      if (!existingPlayerSnap.exists() && playersSnap.size >= 10) {
        this.callbacks.onError('That room is already full (10/10 drivers).');
        return;
      }

      if (this.roomCode && this.roomCode !== cleanCode) {
        await this.leaveRoom(true);
      }

      const cleanDriverCode =
        (this.profile.driverCode || 'DRV').replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 3) ||
        'DRV';
      const cleanNum = Math.max(1, Math.min(99, Math.round(this.profile.driverNumber || 27)));
      const cleanTeam = TEAMS.some((t) => t.id === this.profile?.teamId)
        ? this.profile.teamId
        : TEAMS[0].id;
      const cleanCompound = sanitizeCompound(startingCompound);

      if (existingPlayerSnap.exists()) {
        await updateDoc(myPlayerRef, {
          driverName: (this.profile.driverName || 'Driver').trim().slice(0, 32) || 'Driver',
          driverCode: cleanDriverCode,
          driverNumber: cleanNum,
          friendCode: this.profile.friendCode || 'APEX-000000',
          teamId: cleanTeam,
          startingCompound: cleanCompound,
          ready: data.hostUid === this.uid ? true : existingPlayerSnap.data().ready ?? false,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(myPlayerRef, {
          uid: this.uid,
          roomCode: cleanCode,
          driverName: (this.profile.driverName || 'Driver').trim().slice(0, 32) || 'Driver',
          driverCode: cleanDriverCode,
          driverNumber: cleanNum,
          friendCode: this.profile.friendCode || 'APEX-000000',
          teamId: cleanTeam,
          startingCompound: cleanCompound,
          ready: data.hostUid === this.uid,
          joinedAtMs: Date.now(),
          updatedAt: serverTimestamp(),
        });
      }

      this.roomCode = cleanCode;
      this.attachRoomListeners(cleanCode);
    } catch (err) {
      this.callbacks.onError(
        err instanceof Error ? err.message : 'Unable to join multiplayer room.'
      );
    }
  }

  private async clearRoomSubcollection(roomCode: string, subName: 'players' | 'cars' | 'events' | 'voiceSignals') {
    const snap = await getDocs(
      query(
        collection(db, 'multiplayerRooms', roomCode, subName),
        where('roomCode', '==', roomCode),
        limit(50)
      )
    );
    if (snap.empty) return;
    const batch = writeBatch(db);
    snap.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }

  private async purgeRoomResources(roomCode: string) {
    await Promise.allSettled([
      this.clearRoomSubcollection(roomCode, 'events'),
      this.clearRoomSubcollection(roomCode, 'voiceSignals'),
      this.clearRoomSubcollection(roomCode, 'cars'),
      this.clearRoomSubcollection(roomCode, 'players'),
      deleteDoc(doc(db, 'multiplayerRooms', roomCode, 'aiState', 'pack')),
    ]);
    await deleteDoc(doc(db, 'multiplayerRooms', roomCode)).catch(() => {});
  }

  private async purgeAbandonedHostedRoom(uid: string) {
    let staleCode: string | null = null;
    try {
      staleCode = localStorage.getItem(`${HOSTED_ROOM_STORAGE_PREFIX}${uid}`);
    } catch {
      return;
    }
    if (!staleCode || staleCode === this.roomCode) return;

    try {
      const roomSnap = await getDoc(doc(db, 'multiplayerRooms', staleCode));
      if (!roomSnap.exists()) {
        localStorage.removeItem(`${HOSTED_ROOM_STORAGE_PREFIX}${uid}`);
        return;
      }
      const data = roomSnap.data() as FirestoreRoomDoc & { updatedAt?: { toMillis?: () => number } };
      if (data.hostUid !== uid) {
        localStorage.removeItem(`${HOSTED_ROOM_STORAGE_PREFIX}${uid}`);
        return;
      }
      const updatedMs =
        typeof data.updatedAt?.toMillis === 'function' ? data.updatedAt.toMillis() : 0;
      const isOld = Date.now() - updatedMs > STALE_ROOM_MS;
      const playersSnap = await getDocs(
        query(
          collection(db, 'multiplayerRooms', staleCode, 'players'),
          where('roomCode', '==', staleCode),
          limit(10)
        )
      );
      const onlyHostOrEmpty =
        playersSnap.empty || (playersSnap.size === 1 && playersSnap.docs[0].id === uid);
      if (data.status === 'finished' || isOld || onlyHostOrEmpty) {
        await this.purgeRoomResources(staleCode);
        localStorage.removeItem(`${HOSTED_ROOM_STORAGE_PREFIX}${uid}`);
      }
    } catch {
      // Best-effort orphan recovery
    }
  }

  public async leaveRoom(silent = false) {
    const prevCode = this.roomCode;
    const prevRoom = this.roomDoc;
    const uid = this.uid;

    this.cleanupSession();

    if (prevCode && uid) {
      try {
        if (prevRoom && prevRoom.hostUid === uid) {
          await this.purgeRoomResources(prevCode);
          try {
            localStorage.removeItem(`${HOSTED_ROOM_STORAGE_PREFIX}${uid}`);
          } catch {
            // Ignore
          }
        } else {
          await deleteDoc(doc(db, 'multiplayerRooms', prevCode, 'cars', uid)).catch(() => {});
          await deleteDoc(doc(db, 'multiplayerRooms', prevCode, 'players', uid)).catch(() => {});
        }
      } catch {
        // Ignore cleanup failures
      }
    }

    if (!silent) {
      this.callbacks.onRoomState(null);
    }
  }

  public async updateSettings(settings: Partial<MultiplayerRoomSettings>) {
    if (!this.roomCode || !this.roomDoc || !this.uid || this.roomDoc.hostUid !== this.uid) return;
    if (this.roomDoc.status !== 'lobby') return;

    const merged: MultiplayerRoomSettings = {
      circuitId:
        settings.circuitId !== undefined
          ? sanitizeCircuit(settings.circuitId)
          : this.roomDoc.settings.circuitId,
      laps:
        settings.laps !== undefined
          ? Math.max(1, Math.min(10, Math.round(clampNum(settings.laps, 1, 10, 3))))
          : this.roomDoc.settings.laps,
      weatherPreset:
        settings.weatherPreset !== undefined
          ? sanitizeWeatherPreset(settings.weatherPreset)
          : this.roomDoc.settings.weatherPreset,
      fillWithAi:
        settings.fillWithAi !== undefined
          ? Boolean(settings.fillWithAi)
          : this.roomDoc.settings.fillWithAi,
    };

    try {
      await updateDoc(doc(db, 'multiplayerRooms', this.roomCode), {
        settings: merged,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      this.callbacks.onError(
        err instanceof Error ? err.message : 'Unable to update room settings.'
      );
    }
  }

  public async updatePlayer(patch: {
    teamId?: string;
    startingCompound?: TireCompound;
    ready?: boolean;
    driverName?: string;
    driverCode?: string;
    driverNumber?: number;
  }) {
    if (!this.roomCode || !this.uid) return;
    const me = this.players.find((p) => p.uid === this.uid);
    if (!me) return;

    const cleanCode =
      patch.driverCode !== undefined
        ? patch.driverCode.replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 3) || me.driverCode
        : me.driverCode;

    try {
      await updateDoc(doc(db, 'multiplayerRooms', this.roomCode, 'players', this.uid), {
        teamId:
          patch.teamId && TEAMS.some((t) => t.id === patch.teamId) ? patch.teamId : me.teamId,
        startingCompound:
          patch.startingCompound !== undefined
            ? sanitizeCompound(patch.startingCompound)
            : me.startingCompound,
        ready: patch.ready !== undefined ? Boolean(patch.ready) : me.ready,
        driverName:
          patch.driverName !== undefined
            ? patch.driverName.trim().slice(0, 32) || me.driverName
            : me.driverName,
        driverCode: cleanCode,
        driverNumber:
          patch.driverNumber !== undefined
            ? Math.max(1, Math.min(99, Math.round(clampNum(patch.driverNumber, 1, 99, me.driverNumber))))
            : me.driverNumber,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      this.callbacks.onError(
        err instanceof Error ? err.message : 'Unable to update driver slot.'
      );
    }
  }

  public async startRace() {
    if (!this.roomCode || !this.roomDoc || !this.uid) return;
    if (this.roomDoc.hostUid !== this.uid || this.roomDoc.status !== 'lobby') return;

    const nonHost = this.players.filter((p) => p.uid !== this.roomDoc!.hostUid);
    if (nonHost.some((p) => !p.ready)) {
      this.callbacks.onError('All friends in the room must mark Ready before starting.');
      return;
    }

    const sortedPlayers = [...this.players].sort((a, b) => a.joinedAtMs - b.joinedAtMs);
    const gridOrder: MultiplayerGridEntry[] = [];
    const usedCodes = new Set<string>();

    sortedPlayers.forEach((p, idx) => {
      usedCodes.add(p.driverCode);
      gridOrder.push({
        id: p.uid,
        uid: p.uid,
        name: p.driverName,
        code: p.driverCode,
        number: p.driverNumber,
        teamId: p.teamId,
        isHuman: true,
        startingCompound: p.startingCompound,
        gridSlot: idx + 1,
      });
    });

    const initialPhase: WeatherPhase =
      this.roomDoc.settings.weatherPreset === 'dynamic'
        ? 'clear'
        : this.roomDoc.settings.weatherPreset;
    const initialWetness =
      initialPhase === 'heavy_rain' ? 0.92 : initialPhase === 'light_rain' ? 0.45 : 0;

    if (this.roomDoc.settings.fillWithAi) {
      const aiPool: Array<{
        id: string;
        name: string;
        code: string;
        number: number;
        team: TeamSpecs;
        skill: number;
      }> = [];

      TEAMS.forEach((team) => {
        team.drivers.forEach((drv) => {
          const candidateId = `ai_${team.id}_${drv.code}`;
          if (!usedCodes.has(drv.code) && !aiPool.some((a) => a.id === candidateId)) {
            aiPool.push({
              id: candidateId,
              name: drv.name,
              code: drv.code,
              number: drv.number,
              team,
              skill: drv.skill,
            });
          }
        });
      });

      while (gridOrder.length < 10 && aiPool.length > 0) {
        const ai = aiPool.shift()!;
        const slotNum = gridOrder.length + 1;
        const compound: TireCompound =
          initialPhase === 'heavy_rain'
            ? 'wet'
            : initialPhase === 'light_rain'
              ? 'inter'
              : slotNum % 3 === 0
                ? 'soft'
                : 'medium';
        gridOrder.push({
          id: ai.id,
          name: ai.name,
          code: ai.code,
          number: ai.number,
          teamId: ai.team.id,
          isHuman: false,
          startingCompound: compound,
          gridSlot: slotNum,
        });
      }
    }

    try {
      // Remove stale collision events from any prior race in this room
      const oldEvents = await getDocs(
        query(
          collection(db, 'multiplayerRooms', this.roomCode, 'events'),
          where('roomCode', '==', this.roomCode),
          limit(40)
        )
      );
      if (!oldEvents.empty) {
        const delBatch = writeBatch(db);
        oldEvents.forEach((d) => delBatch.delete(d.ref));
        await delBatch.commit();
      }

      await updateDoc(doc(db, 'multiplayerRooms', this.roomCode), {
        status: 'countdown',
        gridOrder,
        countdownLights: 1,
        raceElapsed: 0,
        weatherPhase: initialPhase,
        wetness: initialWetness,
        results: [],
        fastestLapDriverId: null,
        fastestLapDriverCode: null,
        fastestLapTime: null,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      this.callbacks.onError(
        err instanceof Error ? err.message : 'Unable to launch multiplayer race.'
      );
    }
  }

  public async returnToLobby() {
    if (!this.roomCode || !this.roomDoc || !this.uid) return;
    if (this.roomDoc.hostUid !== this.uid) return;

    this.stopHostSimulation();
    try {
      await Promise.allSettled([
        deleteDoc(doc(db, 'multiplayerRooms', this.roomCode, 'aiState', 'pack')),
        this.clearRoomSubcollection(this.roomCode, 'events'),
        this.clearRoomSubcollection(this.roomCode, 'cars'),
      ]);
      await updateDoc(doc(db, 'multiplayerRooms', this.roomCode), {
        status: 'lobby',
        gridOrder: [],
        countdownLights: 0,
        raceElapsed: 0,
        results: [],
        fastestLapDriverId: null,
        fastestLapDriverCode: null,
        fastestLapTime: null,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      this.callbacks.onError(
        err instanceof Error ? err.message : 'Unable to return room to lobby.'
      );
    }
  }

  public sendTelemetry(frame: ClientTelemetryFrame) {
    if (!this.roomCode || !this.uid || !this.roomDoc) return;
    if (this.roomDoc.status !== 'countdown' && this.roomDoc.status !== 'racing') return;

    this.pendingFrame = frame;
    const now = performance.now();
    const minIntervalMs =
      frame.finished || frame.retired
        ? 2500
        : this.roomDoc.status === 'countdown'
          ? 650
          : 150;

    if (frame.finished || frame.retired || now - this.lastTelemetryUploadMs >= minIntervalMs) {
      void this.flushTelemetry();
    } else if (this.telemetryFlushTimer === null) {
      const wait = Math.max(20, minIntervalMs - (now - this.lastTelemetryUploadMs));
      this.telemetryFlushTimer = window.setTimeout(() => {
        this.telemetryFlushTimer = null;
        void this.flushTelemetry();
      }, wait);
    }
  }

  public async sendVoiceSignal(targetUid: string, payload: VoiceSignalPayload) {
    if (!this.roomCode || !this.uid || !targetUid || targetUid === this.uid) return;
    if (!this.players.some((p) => p.uid === targetUid)) return;

    let body = '';
    try {
      if (payload.kind === 'offer' || payload.kind === 'answer') {
        if (typeof payload.sdp !== 'string' || !payload.sdp || payload.sdp.length > 24000) return;
        body = payload.sdp;
      } else if (payload.kind === 'ice') {
        body = JSON.stringify(payload.candidate);
        if (body.length > 4096) return;
      } else if (payload.kind === 'mic_state') {
        body = payload.micActive ? '1' : '0';
      } else {
        return;
      }
    } catch {
      return;
    }

    const seq = ++this.voiceSignalSeq;
    const rand = Math.random().toString(36).slice(2, 8);
    const signalId = `vs_${Date.now()}_${seq}_${rand}`.slice(0, 64);

    try {
      await setDoc(doc(db, 'multiplayerRooms', this.roomCode, 'voiceSignals', signalId), {
        signalId,
        roomCode: this.roomCode,
        fromUid: this.uid,
        toUid: targetUid,
        kind: payload.kind,
        body,
        createdAt: serverTimestamp(),
      });
    } catch {
      // Transient drop if peer left room simultaneously
    }
  }

  private async flushTelemetry() {
    if (this.telemetryWriting || !this.pendingFrame || !this.roomCode || !this.uid) return;
    const frame = this.pendingFrame;
    this.pendingFrame = null;
    this.telemetryWriting = true;
    this.lastTelemetryUploadMs = performance.now();

    let normHeading = clampNum(frame.heading, -1000, 1000, 0);
    while (normHeading > Math.PI) normHeading -= Math.PI * 2;
    while (normHeading < -Math.PI) normHeading += Math.PI * 2;

    const payload: FirestoreCarDoc = {
      uid: this.uid,
      roomCode: this.roomCode,
      x: round2(clampNum(frame.x, -5000, 5000, 0)),
      y: round2(clampNum(frame.y, -500, 500, 0)),
      z: round2(clampNum(frame.z, -5000, 5000, 0)),
      vx: round2(clampNum(frame.vx, -180, 180, 0)),
      vz: round2(clampNum(frame.vz, -180, 180, 0)),
      heading: round3(normHeading),
      steerAngle: round3(clampNum(frame.steerAngle, -2, 2, 0)),
      rpm: Math.round(clampNum(frame.rpm, 0, 18000, 4200)),
      gear: Math.round(clampNum(frame.gear, -1, 8, 1)),
      drsActive: Boolean(frame.drsActive),
      ersActive: Boolean(frame.ersActive),
      compound: sanitizeCompound(frame.compound),
      lap: Math.max(1, Math.min(99, Math.round(clampNum(frame.lap, 1, 99, 1)))),
      totalProgress: round3(clampNum(frame.totalProgress, -5, 120, 0)),
      bestLapTime:
        typeof frame.bestLapTime === 'number' && Number.isFinite(frame.bestLapTime)
          ? round3(clampNum(frame.bestLapTime, 0, 3600, 0))
          : null,
      lastLapTime:
        typeof frame.lastLapTime === 'number' && Number.isFinite(frame.lastLapTime)
          ? round3(clampNum(frame.lastLapTime, 0, 3600, 0))
          : null,
      pitting: Boolean(frame.pitting),
      pitStops: Math.max(0, Math.min(30, Math.round(clampNum(frame.pitStops, 0, 30, 0)))),
      retired: Boolean(frame.retired),
      dnfReason:
        typeof frame.dnfReason === 'string' && frame.dnfReason.trim()
          ? frame.dnfReason.trim().slice(0, 64)
          : null,
      finished: Boolean(frame.finished),
      finishTime:
        typeof frame.finishTime === 'number' && Number.isFinite(frame.finishTime)
          ? round3(clampNum(frame.finishTime, 0, 14400, 0))
          : null,
      damage: sanitizeDamage(frame.damage),
    };

    const digest = `${payload.x},${payload.z},${payload.vx},${payload.vz},${payload.heading},${payload.gear},${payload.lap},${payload.pitting ? 1 : 0},${payload.finished ? 1 : 0},${payload.retired ? 1 : 0},${payload.compound}`;
    if (digest === this.lastSentTelemetryDigest) {
      this.telemetryWriting = false;
      return;
    }

    try {
      await setDoc(doc(db, 'multiplayerRooms', this.roomCode, 'cars', this.uid), {
        ...payload,
        updatedAt: serverTimestamp(),
      });
      this.lastSentTelemetryDigest = digest;
    } catch {
      // Transient network drops recover on next tick
    } finally {
      this.telemetryWriting = false;
    }
  }

  private attachRoomListeners(code: string) {
    this.detachRoomListeners();
    this.roomCode = code;
    this.seenEventIds.clear();
    this.humanCars.clear();
    this.remoteAiCars = [];
    this.lastRoomStatus = null;

    this.unsubRoom = onSnapshot(
      doc(db, 'multiplayerRooms', code),
      (snap) => {
        if (!snap.exists()) {
          this.cleanupSession();
          this.callbacks.onError('Host closed the multiplayer room.');
          this.callbacks.onRoomState(null);
          return;
        }

        const prevStatus = this.lastRoomStatus;
        const data = snap.data() as FirestoreRoomDoc;
        this.roomDoc = data;
        this.lastRoomStatus = data.status;
        this.lastRoomSyncMs = performance.now();

        this.emitRoomState();

        if (
          (data.status === 'countdown' || data.status === 'racing') &&
          prevStatus !== 'countdown' &&
          prevStatus !== 'racing'
        ) {
          this.onEnterRacePhase(data);
        }

        if (data.status === 'finished' && prevStatus !== 'finished') {
          this.stopRaceStreams();
          this.callbacks.onRaceFinished({
            results: data.results ?? [],
            fastestLapDriverId: data.fastestLapDriverId ?? null,
            fastestLapDriverCode: data.fastestLapDriverCode ?? null,
            fastestLapTime: data.fastestLapTime ?? null,
          });
        }

        if (
          data.status === 'lobby' &&
          (prevStatus === 'racing' || prevStatus === 'finished' || prevStatus === 'countdown')
        ) {
          this.stopRaceStreams();
          if (this.uid && data.hostUid !== this.uid) {
            void this.updatePlayer({ ready: false });
          }
        }
      },
      (err) => {
        this.callbacks.onError(err.message || 'Room connection lost.');
      }
    );

    const playersQ = query(
      collection(db, 'multiplayerRooms', code, 'players'),
      where('roomCode', '==', code),
      limit(10)
    );
    this.unsubPlayers = onSnapshot(
      playersQ,
      (snap) => {
        const list: FirestorePlayerDoc[] = [];
        snap.forEach((d) => list.push(d.data() as FirestorePlayerDoc));
        list.sort((a, b) => a.joinedAtMs - b.joinedAtMs);
        this.players = list;
        this.emitRoomState();
      },
      (err) => {
        console.warn('Firestore players listener warning:', err);
      }
    );

    if (this.uid) {
      const voiceQ = query(
        collection(db, 'multiplayerRooms', code, 'voiceSignals'),
        where('roomCode', '==', code),
        where('toUid', '==', this.uid),
        limit(50)
      );
      this.unsubVoiceSignals = onSnapshot(
        voiceQ,
        (snap) => {
          snap.docChanges().forEach((change) => {
            if (change.type !== 'added') return;
            const id = change.doc.id;
            if (this.seenVoiceSignalIds.has(id)) return;
            this.seenVoiceSignalIds.add(id);

            const data = change.doc.data() as {
              fromUid?: string;
              kind?: string;
              body?: string;
            };
            void deleteDoc(change.doc.ref).catch(() => {});

            if (!data.fromUid || !data.kind || typeof data.body !== 'string') return;
            if (data.kind === 'offer' || data.kind === 'answer') {
              this.callbacks.onVoiceSignal(data.fromUid, {
                kind: data.kind,
                sdp: data.body,
              });
            } else if (data.kind === 'ice') {
              try {
                const candidate = JSON.parse(data.body) as RTCIceCandidateInit;
                if (candidate && typeof candidate === 'object') {
                  this.callbacks.onVoiceSignal(data.fromUid, {
                    kind: 'ice',
                    candidate,
                  });
                }
              } catch {
                // Ignore malformed ICE candidate
              }
            } else if (data.kind === 'mic_state') {
              this.callbacks.onVoiceSignal(data.fromUid, {
                kind: 'mic_state',
                micActive: data.body === '1',
              });
            }
          });
        },
        (err) => {
          console.warn('Firestore voice signaling warning:', err);
        }
      );
    }
  }

  private onEnterRacePhase(room: FirestoreRoomDoc) {
    if (!this.roomCode) return;
    const roomState = this.buildRoomState();
    if (!roomState) return;

    this.attachRaceStreams(this.roomCode, room);

    // Seed our own initial grid car telemetry immediately so host & friends see us on the grid
    if (this.uid && room.gridOrder) {
      const myEntry = room.gridOrder.find((g) => g.uid === this.uid);
      if (myEntry) {
        const spline = buildTrackSpline(CIRCUITS[room.settings.circuitId]);
        const idx = myEntry.gridSlot - 1;
        const totalSamples = spline.samples.length;
        const rowOffsetSamples = -(idx * 3 + 4);
        const sampleIdx = (rowOffsetSamples + totalSamples * 4) % totalSamples;
        const sample = spline.samples[sampleIdx];
        const sideOffset = idx % 2 === 0 ? -2.6 : 2.6;
        const startPos = sample.point.clone().addScaledVector(sample.right, sideOffset);
        const heading = Math.atan2(-sample.tangent.x, -sample.tangent.z);
        const initialProg = sample.t > 0.5 ? sample.t - 1 : sample.t;
        this.pendingFrame = {
          x: startPos.x,
          y: startPos.y,
          z: startPos.z,
          vx: 0,
          vz: 0,
          heading,
          steerAngle: 0,
          rpm: 4200,
          gear: 1,
          drsActive: false,
          ersActive: false,
          compound: myEntry.startingCompound,
          lap: 1,
          totalProgress: initialProg,
          bestLapTime: null,
          lastLapTime: null,
          pitting: false,
          pitStops: 0,
          retired: false,
          dnfReason: null,
          finished: false,
          finishTime: null,
          damage: {
            frontWingLeft: 100,
            frontWingRight: 100,
            rearWing: 100,
            floor: 100,
            suspension: 100,
            powerUnit: 100,
          },
        };
        void this.flushTelemetry();
      }
    }

    if (this.uid && room.hostUid === this.uid) {
      this.startHostSimulation(room);
    }

    this.callbacks.onRaceStart({
      room: roomState,
      gridOrder: room.gridOrder ?? [],
    });
  }

  private attachRaceStreams(code: string, room: FirestoreRoomDoc) {
    this.stopRaceStreams();

    const carsQ = query(
      collection(db, 'multiplayerRooms', code, 'cars'),
      where('roomCode', '==', code),
      limit(10)
    );
    this.unsubCars = onSnapshot(carsQ, (snap) => {
      const next = new Map<string, FirestoreCarDoc>();
      snap.forEach((d) => {
        const c = d.data() as FirestoreCarDoc;
        next.set(c.uid, c);
      });
      this.humanCars = next;
      this.pumpSnapshot();
    });

    if (room.settings.fillWithAi && this.uid !== room.hostUid) {
      this.unsubAi = onSnapshot(doc(db, 'multiplayerRooms', code, 'aiState', 'pack'), (snap) => {
        if (snap.exists()) {
          const pack = snap.data() as { cars?: MultiplayerCarNetState[] };
          this.remoteAiCars = Array.isArray(pack.cars) ? pack.cars : [];
          this.pumpSnapshot();
        }
      });
    }

    const eventsQ = query(
      collection(db, 'multiplayerRooms', code, 'events'),
      where('roomCode', '==', code),
      limit(25)
    );
    this.unsubEvents = onSnapshot(eventsQ, (snap) => {
      snap.docChanges().forEach((change) => {
        if (change.type !== 'added') return;
        const id = change.doc.id;
        if (this.seenEventIds.has(id)) return;
        this.seenEventIds.add(id);
        const data = change.doc.data() as { event?: MultiplayerImpulseEvent };
        if (data.event && data.event.targetUid === this.uid) {
          this.callbacks.onRaceCollision(data.event);
        }
      });
    });

    this.snapshotPumpTimer = window.setInterval(() => {
      this.pumpSnapshot();
    }, 50);
  }

  private pumpSnapshot() {
    if (!this.roomDoc) return;
    const room = this.roomDoc;
    if (room.status !== 'countdown' && room.status !== 'racing') return;

    const isHost = this.uid === room.hostUid;
    const cars: MultiplayerCarNetState[] = [];

    for (const entry of room.gridOrder ?? []) {
      if (entry.isHuman && entry.uid) {
        const telemetry = this.humanCars.get(entry.uid);
        if (telemetry) {
          const { uid: _u, roomCode: _rc, ...frameOnly } = telemetry;
          cars.push({
            id: entry.uid,
            uid: entry.uid,
            name: entry.name,
            code: entry.code,
            number: entry.number,
            teamId: entry.teamId,
            isHuman: true,
            ...frameOnly,
          });
        }
      }
    }

    if (room.settings.fillWithAi) {
      if (isHost) {
        for (const ai of this.hostAiAgents) {
          cars.push(this.aiToNetState(ai));
        }
      } else {
        for (const ai of this.remoteAiCars) {
          cars.push(ai);
        }
      }
    }

    const raceElapsed = isHost
      ? this.hostRaceElapsed
      : room.status === 'racing'
        ? room.raceElapsed + Math.min(2.5, (performance.now() - this.lastRoomSyncMs) / 1000)
        : 0;
    const weatherPhase = isHost ? this.hostWeatherPhase : room.weatherPhase;
    const wetness = isHost ? this.hostWetness : room.wetness;
    const rainIntensity = isHost
      ? this.hostRainIntensity
      : weatherPhase === 'heavy_rain'
        ? 0.95
        : weatherPhase === 'light_rain'
          ? 0.45
          : 0;

    const standings = this.computeStandings(room, cars);

    let fastestId = isHost ? this.hostFastestLapDriverId : room.fastestLapDriverId ?? null;
    let fastestCode = isHost ? this.hostFastestLapDriverCode : room.fastestLapDriverCode ?? null;
    let fastestTime = isHost ? this.hostFastestLapTime : room.fastestLapTime ?? null;

    for (const c of cars) {
      if (c.bestLapTime !== null && (fastestTime === null || c.bestLapTime < fastestTime)) {
        fastestTime = c.bestLapTime;
        fastestId = c.id;
        fastestCode = c.code;
      }
    }

    this.callbacks.onRaceSnapshot({
      type: 'race:snapshot',
      raceElapsed,
      countdownLights: isHost ? this.hostLastCountdownLights : room.countdownLights,
      phase: room.status === 'countdown' ? 'countdown' : 'racing',
      weatherPhase,
      nextWeatherPhase:
        room.settings.weatherPreset === 'dynamic' && isHost
          ? WEATHER_CYCLE[(this.hostWeatherCycleIdx + 1) % WEATHER_CYCLE.length]
          : null,
      weatherCountdownSec:
        room.settings.weatherPreset === 'dynamic' && isHost
          ? Math.max(0, 38 - this.hostWeatherCycleTimer)
          : 0,
      trackWetness: wetness,
      rainIntensity,
      cars,
      standings,
      fastestLapDriverId: fastestId,
      fastestLapDriverCode: fastestCode,
      fastestLapTime: fastestTime,
    });
  }

  private startHostSimulation(room: FirestoreRoomDoc) {
    this.stopHostSimulation();
    const circuit = CIRCUITS[room.settings.circuitId];
    const spline = buildTrackSpline(circuit);
    this.hostSpline = spline;
    this.hostLastTickMs = performance.now();
    this.hostCountdownTimer = 0;
    this.hostLastCountdownLights = 1;
    this.hostRaceElapsed = 0;
    this.hostWeatherCycleIdx = 0;
    this.hostWeatherCycleTimer = 0;
    this.hostWeatherPhase =
      room.settings.weatherPreset === 'dynamic' ? 'clear' : room.settings.weatherPreset;
    this.hostWetness =
      this.hostWeatherPhase === 'heavy_rain'
        ? 0.92
        : this.hostWeatherPhase === 'light_rain'
          ? 0.45
          : 0;
    this.hostRainIntensity =
      this.hostWeatherPhase === 'heavy_rain'
        ? 0.95
        : this.hostWeatherPhase === 'light_rain'
          ? 0.42
          : 0;
    this.hostLastSyncedWeather = this.hostWeatherPhase;
    this.hostLastSyncedWetness = this.hostWetness;
    this.hostLastRoomMetaSyncMs = performance.now();
    this.hostLastAiWriteMs = 0;
    this.hostCollisionCooldowns.clear();
    this.hostEventSeq = 0;
    this.publishedEventIds = [];
    this.hostFinishingLock = false;
    this.hostFastestLapDriverId = null;
    this.hostFastestLapDriverCode = null;
    this.hostFastestLapTime = null;

    const totalSamples = spline.samples.length;
    const agents: HostAiAgent[] = [];

    (room.gridOrder ?? []).forEach((entry, idx) => {
      if (entry.isHuman) return;
      const rowOffsetSamples = -(idx * 3 + 4);
      const sampleIdx = (rowOffsetSamples + totalSamples * 4) % totalSamples;
      const sample = spline.samples[sampleIdx];
      const sideOffset = idx % 2 === 0 ? -2.6 : 2.6;
      const startPos = sample.point.clone().addScaledVector(sample.right, sideOffset);
      const heading = Math.atan2(-sample.tangent.x, -sample.tangent.z);
      const initialProg = sample.t > 0.5 ? sample.t - 1 : sample.t;
      const team = TEAMS.find((t) => t.id === entry.teamId) ?? TEAMS[0];
      const drvSkill =
        team.drivers.find((d) => `ai_${team.id}_${d.code}` === entry.id)?.skill ?? 0.94;
      const car = createInitialCarState(
        entry.id,
        startPos,
        heading,
        entry.startingCompound,
        sampleIdx
      );
      agents.push({
        id: entry.id,
        name: entry.name,
        code: entry.code,
        number: entry.number,
        team,
        skill: drvSkill,
        car,
        lap: 1,
        startedRaceLine: false,
        totalProgress: initialProg,
        lastT: sample.t,
        currentLapStartTime: 0,
        lastLapTime: null,
        bestLapTime: null,
        finished: false,
        finishTime: null,
        aiLaneOffset: sideOffset,
        aiSteer: 0,
        pitting: false,
        pitStops: 0,
      });
    });

    this.hostAiAgents = agents;
    this.hostSimTimer = window.setInterval(() => {
      this.stepHostSimulation();
    }, 40);
  }

  private stopHostSimulation() {
    if (this.hostSimTimer !== null) {
      window.clearInterval(this.hostSimTimer);
      this.hostSimTimer = null;
    }
    this.hostSpline = null;
    this.hostAiAgents = [];
  }

  private stepHostSimulation() {
    if (!this.roomCode || !this.roomDoc || !this.hostSpline) return;
    const room = this.roomDoc;
    if (room.status !== 'countdown' && room.status !== 'racing') return;

    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.008, (now - this.hostLastTickMs) / 1000));
    this.hostLastTickMs = now;

    if (room.status === 'countdown') {
      this.hostCountdownTimer += dt;
      let nextLights = 1;
      let nextStatus: 'countdown' | 'racing' = 'countdown';
      if (this.hostCountdownTimer < 1.0) nextLights = 1;
      else if (this.hostCountdownTimer < 1.9) nextLights = 2;
      else if (this.hostCountdownTimer < 2.8) nextLights = 3;
      else if (this.hostCountdownTimer < 3.7) nextLights = 4;
      else if (this.hostCountdownTimer < 4.7) nextLights = 5;
      else {
        nextLights = -1;
        nextStatus = 'racing';
      }

      if (nextLights !== this.hostLastCountdownLights || nextStatus !== room.status) {
        this.hostLastCountdownLights = nextLights;
        void updateDoc(doc(db, 'multiplayerRooms', this.roomCode), {
          countdownLights: nextLights,
          status: nextStatus,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
      return;
    }

    // Racing phase
    this.hostRaceElapsed += dt;
    this.updateHostWeather(room, dt);

    const subSteps = 2;
    const subDt = dt / subSteps;
    for (let s = 0; s < subSteps; s++) {
      for (const agent of this.hostAiAgents) {
        const pInputs = this.computeHostAiInputs(agent, subDt);
        stepVehiclePhysics(
          agent.car,
          pInputs,
          this.hostSpline,
          agent.team,
          NEUTRAL_UPGRADES,
          DEFAULT_ASSISTS,
          this.hostWetness,
          false,
          false,
          subDt
        );
      }
      this.resolveHostCollisions(now);
    }

    for (const agent of this.hostAiAgents) {
      this.updateHostAiLapProgress(room, agent);
    }

    // Track fastest human laps too
    for (const c of this.humanCars.values()) {
      if (
        c.bestLapTime !== null &&
        (this.hostFastestLapTime === null || c.bestLapTime < this.hostFastestLapTime)
      ) {
        const entry = room.gridOrder.find((g) => g.uid === c.uid);
        this.hostFastestLapTime = c.bestLapTime;
        this.hostFastestLapDriverId = c.uid;
        this.hostFastestLapDriverCode = entry?.code ?? 'DRV';
      }
    }

    // Sync AI pack at ~4.5 Hz with quantized telemetry (smoothly interpolated client-side)
    if (
      room.settings.fillWithAi &&
      !this.hostAiWriting &&
      now - this.hostLastAiWriteMs >= 220
    ) {
      this.hostLastAiWriteMs = now;
      this.hostAiWriting = true;
      const aiPayload = this.hostAiAgents.map((a) => this.aiToNetState(a));
      void setDoc(doc(db, 'multiplayerRooms', this.roomCode, 'aiState', 'pack'), {
        roomCode: this.roomCode,
        hostUid: this.uid,
        cars: aiPayload,
        updatedAt: serverTimestamp(),
      })
        .catch(() => {})
        .finally(() => {
          this.hostAiWriting = false;
        });
    }

    // Check if all human players in the room have finished or retired
    const humanEntries = (room.gridOrder ?? []).filter((g) => g.isHuman && g.uid);
    const allHumansDone =
      humanEntries.length > 0 &&
      humanEntries.every((g) => {
        const c = this.humanCars.get(g.uid!);
        return Boolean(c && (c.finished || c.retired));
      });

    if (allHumansDone && !this.hostFinishingLock) {
      this.hostFinishingLock = true;
      const allCars: MultiplayerCarNetState[] = [];
      for (const g of humanEntries) {
        const c = this.humanCars.get(g.uid!);
        if (c) {
          const { uid: _u, roomCode: _rc, ...frameOnly } = c;
          allCars.push({
            id: g.uid!,
            uid: g.uid!,
            name: g.name,
            code: g.code,
            number: g.number,
            teamId: g.teamId,
            isHuman: true,
            ...frameOnly,
          });
        }
      }
      for (const ai of this.hostAiAgents) {
        allCars.push(this.aiToNetState(ai));
      }
      const results = this.computeStandings(room, allCars);
      void updateDoc(doc(db, 'multiplayerRooms', this.roomCode), {
        status: 'finished',
        raceElapsed: round2(this.hostRaceElapsed),
        weatherPhase: this.hostWeatherPhase,
        wetness: round2(this.hostWetness),
        results,
        fastestLapDriverId: this.hostFastestLapDriverId,
        fastestLapDriverCode: this.hostFastestLapDriverCode,
        fastestLapTime: this.hostFastestLapTime,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
      this.stopHostSimulation();
      return;
    }

    // Throttled room clock & weather sync (~every 4s or on weather shift)
    const weatherChanged =
      this.hostWeatherPhase !== this.hostLastSyncedWeather ||
      Math.abs(this.hostWetness - this.hostLastSyncedWetness) >= 0.06;
    if (weatherChanged || now - this.hostLastRoomMetaSyncMs >= 4000) {
      this.hostLastRoomMetaSyncMs = now;
      this.hostLastSyncedWeather = this.hostWeatherPhase;
      this.hostLastSyncedWetness = this.hostWetness;
      void updateDoc(doc(db, 'multiplayerRooms', this.roomCode), {
        raceElapsed: round2(this.hostRaceElapsed),
        weatherPhase: this.hostWeatherPhase,
        wetness: round2(this.hostWetness),
        fastestLapDriverId: this.hostFastestLapDriverId,
        fastestLapDriverCode: this.hostFastestLapDriverCode,
        fastestLapTime: this.hostFastestLapTime,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  }

  private updateHostWeather(room: FirestoreRoomDoc, dt: number) {
    if (room.settings.weatherPreset === 'dynamic') {
      this.hostWeatherCycleTimer += dt;
      if (this.hostWeatherCycleTimer > 38) {
        this.hostWeatherCycleTimer = 0;
        this.hostWeatherCycleIdx = (this.hostWeatherCycleIdx + 1) % WEATHER_CYCLE.length;
        this.hostWeatherPhase = WEATHER_CYCLE[this.hostWeatherCycleIdx];
      }
    } else {
      this.hostWeatherPhase = room.settings.weatherPreset;
    }

    const targetWet =
      this.hostWeatherPhase === 'heavy_rain'
        ? 0.94
        : this.hostWeatherPhase === 'light_rain'
          ? 0.48
          : 0;
    const targetRain =
      this.hostWeatherPhase === 'heavy_rain'
        ? 0.95
        : this.hostWeatherPhase === 'light_rain'
          ? 0.45
          : 0;

    this.hostWetness = THREE.MathUtils.damp(
      this.hostWetness,
      targetWet,
      targetWet > this.hostWetness ? 0.14 : 0.07,
      dt
    );
    this.hostRainIntensity = THREE.MathUtils.damp(this.hostRainIntensity, targetRain, 0.35, dt);
  }

  private updateHostAiLapProgress(room: FirestoreRoomDoc, agent: HostAiAgent) {
    const spline = this.hostSpline;
    if (!spline || agent.car.retired) return;

    const sample = spline.samples[agent.car.lastSampleIdx];
    const t = sample.t;
    const prevT = agent.lastT;

    if (!agent.startedRaceLine) {
      if (prevT > 0.78 && t < 0.22) {
        agent.startedRaceLine = true;
        agent.lap = 1;
        agent.currentLapStartTime = this.hostRaceElapsed;
        agent.totalProgress = 1 + t;
      } else {
        agent.totalProgress = t > 0.5 ? t - 1 : t;
      }
      agent.lastT = t;
      return;
    }

    if (prevT > 0.78 && t < 0.22) {
      const lapTime = this.hostRaceElapsed - agent.currentLapStartTime;
      if (lapTime > 12) {
        agent.lastLapTime = lapTime;
        if (agent.bestLapTime === null || lapTime < agent.bestLapTime) {
          agent.bestLapTime = lapTime;
          if (this.hostFastestLapTime === null || lapTime < this.hostFastestLapTime) {
            this.hostFastestLapTime = lapTime;
            this.hostFastestLapDriverId = agent.id;
            this.hostFastestLapDriverCode = agent.code;
          }
        }
      }
      agent.currentLapStartTime = this.hostRaceElapsed;
      agent.lap += 1;

      if (!agent.finished && agent.lap > room.settings.laps) {
        agent.finished = true;
        agent.finishTime = this.hostRaceElapsed;
        agent.lap = room.settings.laps;
        agent.totalProgress = room.settings.laps + 1 + t;
        agent.lastT = t;
        return;
      }
    }

    agent.lastT = t;
    if (!agent.finished) {
      agent.totalProgress = agent.lap + t;
    }
  }

  private computeAiCornerLimitMs(
    agent: HostAiAgent,
    sampleCurvature: number,
    sampleDist: number,
    bankAngle = 0
  ): number {
    const dmg = agent.car.damage;
    const fwAvg = (dmg.frontWingLeft + dmg.frontWingRight) * 0.5;
    const frontAeroDmg = 0.45 + 0.55 * (fwAvg / 100);
    const rearAeroDmg = 0.42 + 0.58 * (dmg.rearWing / 100);
    const floorAeroDmg = 0.65 + 0.35 * (dmg.floor / 100);
    const suspDmg = 0.72 + 0.28 * (dmg.suspension / 100);
    const puDmg = 0.68 + 0.32 * (dmg.powerUnit / 100);
    const straightCapMs = 96 * puDmg * (0.85 + 0.15 * floorAeroDmg);

    if (sampleCurvature < 0.022) return straightCapMs;

    const speedKmh = agent.car.velocity.length() * 3.6;
    const tireMetrics = computeTireWeatherGripMetrics(
      agent.car.tires.compound,
      agent.car.tires.wear,
      agent.car.tires.temp,
      this.hostWetness,
      speedKmh
    );
    const aeroFactor =
      agent.team.baseAero * agent.team.baseChassis * frontAeroDmg * rearAeroDmg * floorAeroDmg;
    const wetCaution = 1 - this.hostWetness * 0.16;
    const bankGripBoost = 1 + Math.abs(Math.sin(bankAngle)) * 0.62;

    const turnRadius = (5 * sampleDist) / Math.max(0.022, sampleCurvature);
    const baseLatAccel =
      18.6 *
      tireMetrics.effectiveCompoundGrip *
      tireMetrics.wearPenalty *
      tireMetrics.tempPenalty *
      aeroFactor *
      wetCaution *
      bankGripBoost *
      suspDmg *
      (0.78 + 0.22 * frontAeroDmg);
    const denom = Math.max(
      0.00285,
      1 / turnRadius - 0.0027 * aeroFactor * tireMetrics.effectiveCompoundGrip
    );
    const paceSkill = 0.91 + (agent.skill - 0.94) * 0.75;
    const vCorner = Math.sqrt(baseLatAccel / denom) * paceSkill;
    return THREE.MathUtils.clamp(vCorner, 13.2, straightCapMs);
  }

  private computeHostAiInputs(agent: HostAiAgent, dt: number): PhysicsInputs {
    const spline = this.hostSpline!;
    const car = agent.car;
    if (car.retired || agent.finished) {
      return {
        throttle: agent.finished ? 0.28 : 0,
        brake: 0,
        steer: 0,
        shiftUp: false,
        shiftDown: false,
        drsToggle: false,
        ersHold: false,
        slipstream: 0,
      };
    }

    const samples = spline.samples;
    const total = samples.length;
    const curIdx = car.lastSampleIdx;
    const curSample = samples[curIdx];
    const speedMs = car.velocity.length();
    const myTrackLat = _v1.subVectors(car.position, curSample.point).dot(curSample.right);

    const fwAvg = (car.damage.frontWingLeft + car.damage.frontWingRight) * 0.5;
    const frontAeroDmg = 0.45 + 0.55 * (fwAvg / 100);
    const suspDmg = 0.72 + 0.28 * (car.damage.suspension / 100);
    const puDmg = 0.68 + 0.32 * (car.damage.powerUnit / 100);
    const isLimpMode =
      car.severeImpactCount >= 1 ||
      car.damage.powerUnit < 45 ||
      car.damage.suspension < 45 ||
      car.damage.floor < 45;

    const rivals: Array<{
      x: number;
      z: number;
      vx: number;
      vz: number;
      retired: boolean;
    }> = [];
    for (const h of this.humanCars.values()) {
      if (!h.pitting) {
        rivals.push({ x: h.x, z: h.z, vx: h.vx, vz: h.vz, retired: h.retired });
      }
    }
    for (const other of this.hostAiAgents) {
      if (other !== agent && !other.car.inPitLane) {
        rivals.push({
          x: other.car.position.x,
          z: other.car.position.z,
          vx: other.car.velocity.x,
          vz: other.car.velocity.z,
          retired: other.car.retired,
        });
      }
    }

    const sampleDist = spline.totalLength / total;
    const lookDistMeters = THREE.MathUtils.lerp(
      11.5,
      34.0,
      THREE.MathUtils.clamp(speedMs / 82, 0, 1)
    );
    const lookSamples = THREE.MathUtils.clamp(lookDistMeters / sampleDist, 2, 16);
    const lookBase = Math.floor(lookSamples);
    const lookFrac = lookSamples - lookBase;
    const steerSampleA = samples[(curIdx + lookBase) % total];
    const steerSampleB = samples[(curIdx + lookBase + 1) % total];
    const blendedRacingLine = THREE.MathUtils.lerp(
      steerSampleA.racingLineOffset,
      steerSampleB.racingLineOffset,
      lookFrac
    );
    const maxSafeEdge = Math.max(
      2.6,
      Math.min(curSample.halfWidth, steerSampleA.halfWidth) - 1.5
    );
    let desiredLane = THREE.MathUtils.clamp(blendedRacingLine, -maxSafeEdge, maxSafeEdge);

    if (isLimpMode) {
      const yieldSide = myTrackLat >= 0 ? 1 : -1;
      desiredLane = THREE.MathUtils.clamp(
        yieldSide * (maxSafeEdge - 0.6),
        -maxSafeEdge,
        maxSafeEdge
      );
    }

    let sideBySide = false;
    let closestAheadDist = 34;
    let aheadRival: (typeof rivals)[number] | null = null;
    let aheadLat = 0;
    let closestBlockDist = 36;
    let blockingRival: (typeof rivals)[number] | null = null;
    let blockingLat = 0;

    for (const r of rivals) {
      const dx = r.x - car.position.x;
      const dz = r.z - car.position.z;
      const fwdDist = dx * curSample.tangent.x + dz * curSample.tangent.z;
      const relLat = dx * curSample.right.x + dz * curSample.right.z;
      const otherTrackLat = myTrackLat + relLat;

      if (fwdDist > 0.4 && fwdDist < closestAheadDist && Math.abs(relLat) < 3.8) {
        closestAheadDist = fwdDist;
        aheadRival = r;
        aheadLat = otherTrackLat;
      }

      const inCurrentPath = Math.abs(relLat) < 2.55;
      const inTargetPath = Math.abs(otherTrackLat - agent.aiLaneOffset) < 2.35;
      if (fwdDist > 0.2 && fwdDist < closestBlockDist && (inCurrentPath || inTargetPath)) {
        closestBlockDist = fwdDist;
        blockingRival = r;
        blockingLat = otherTrackLat;
      }

      if (Math.abs(fwdDist) < 5.0 && Math.abs(relLat) < 3.2) {
        const pushAway = relLat >= 0 ? -1 : 1;
        desiredLane = THREE.MathUtils.clamp(
          otherTrackLat + pushAway * 2.95,
          -maxSafeEdge,
          maxSafeEdge
        );
        sideBySide = true;
      }
    }

    if (aheadRival && !sideBySide && !isLimpMode) {
      const otherSpeed = Math.max(
        0,
        aheadRival.vx * curSample.tangent.x + aheadRival.vz * curSample.tangent.z
      );
      const closingSpeed = speedMs - otherSpeed;
      if (
        (aheadRival.retired ||
          (curSample.curvature < 0.095 &&
            curSample.halfWidth >= 5.6 &&
            steerSampleA.halfWidth >= 5.6)) &&
        (aheadRival.retired || (closestAheadDist < 22 && closingSpeed > -1.5))
      ) {
        const rightCand = THREE.MathUtils.clamp(aheadLat + 3.15, -maxSafeEdge, maxSafeEdge);
        const leftCand = THREE.MathUtils.clamp(aheadLat - 3.15, -maxSafeEdge, maxSafeEdge);
        desiredLane = maxSafeEdge - aheadLat >= aheadLat + maxSafeEdge ? rightCand : leftCand;
      }
    }

    agent.aiLaneOffset = THREE.MathUtils.damp(agent.aiLaneOffset, desiredLane, 4.8, dt);

    _v2.lerpVectors(steerSampleA.point, steerSampleB.point, lookFrac);
    _v3.lerpVectors(steerSampleA.right, steerSampleB.right, lookFrac).normalize();
    _v2.addScaledVector(_v3, agent.aiLaneOffset);
    _v1.subVectors(_v2, car.position);
    const targetHeading = Math.atan2(-_v1.x, -_v1.z);

    let angleDiff = targetHeading - car.heading;
    while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
    while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;

    const rawSteer = THREE.MathUtils.clamp(-angleDiff * 1.9, -1, 1);
    agent.aiSteer = THREE.MathUtils.damp(agent.aiSteer, rawSteer, 11, dt);

    const tireMetrics = computeTireWeatherGripMetrics(
      car.tires.compound,
      car.tires.wear,
      car.tires.temp,
      this.hostWetness,
      speedMs * 3.6
    );
    const onSlicks =
      car.tires.compound === 'soft' ||
      car.tires.compound === 'medium' ||
      car.tires.compound === 'hard';
    const slickStandingWater = onSlicks
      ? THREE.MathUtils.clamp((this.hostWetness - 0.22) / 0.78, 0, 1)
      : 0;
    const brakeDecelCap =
      21.8 *
      tireMetrics.effectiveCompoundGrip *
      tireMetrics.wearPenalty *
      tireMetrics.tempPenalty *
      (1 - this.hostWetness * 0.18) *
      (1 - slickStandingWater * 0.3) *
      Math.min(frontAeroDmg, suspDmg);

    let targetSpeedMs = this.computeAiCornerLimitMs(
      agent,
      curSample.curvature,
      sampleDist,
      curSample.bankAngle
    );
    for (let k = 1; k <= 36; k++) {
      const sAhead = samples[(curIdx + k) % total];
      const vLimitK = this.computeAiCornerLimitMs(
        agent,
        sAhead.curvature,
        sampleDist,
        sAhead.bankAngle
      );
      const distAhead = k * sampleDist;
      const vSafeEntry = Math.sqrt(vLimitK * vLimitK + 2 * brakeDecelCap * distAhead);
      if (vSafeEntry < targetSpeedMs) targetSpeedMs = vSafeEntry;
    }

    let trafficBlocked = false;
    if (blockingRival) {
      const lateralClear = Math.abs(blockingLat - myTrackLat) >= 2.25;
      if (!lateralClear || curSample.curvature >= 0.085) {
        const otherSpeed = Math.max(
          0,
          blockingRival.vx * curSample.tangent.x + blockingRival.vz * curSample.tangent.z
        );
        const safeGap = 4.6 + THREE.MathUtils.clamp(speedMs / 75, 0, 1) * 4.2;
        const effectiveDist = Math.max(0, closestBlockDist - safeGap);
        const followBrakeDecel = Math.max(10.5, brakeDecelCap * 0.86);
        const safeFollowSpeed =
          closestBlockDist < safeGap
            ? Math.max(0, otherSpeed - (safeGap - closestBlockDist) * 2.4)
            : Math.sqrt(otherSpeed * otherSpeed + 2 * followBrakeDecel * effectiveDist);
        if (safeFollowSpeed < targetSpeedMs) targetSpeedMs = safeFollowSpeed;
        if (closestBlockDist < safeGap + 6.5 && speedMs > otherSpeed - 0.5) {
          trafficBlocked = true;
        }
      }
    }

    if (isLimpMode) targetSpeedMs = Math.min(targetSpeedMs, 64 * puDmg);

    let throttle = 0;
    let brake = 0;
    if (speedMs < targetSpeedMs - 0.8) {
      throttle = THREE.MathUtils.clamp((targetSpeedMs - speedMs) * 0.22 + 0.72, 0.5, 1.0);
    } else if (speedMs > targetSpeedMs + 1.4) {
      brake = THREE.MathUtils.clamp(
        (speedMs - targetSpeedMs) * (trafficBlocked ? 0.26 : 0.16),
        0.15,
        1.0
      );
    } else {
      throttle = trafficBlocked ? 0.25 : 0.72;
    }

    if (isLimpMode) throttle = Math.min(throttle, 0.72);

    const steerDemand = Math.abs(agent.aiSteer);
    if (steerDemand > 0.35 && speedMs < 46) {
      const tractionScale =
        1 -
        (steerDemand - 0.35) *
          (0.28 + this.hostWetness * 0.25 + (1 - car.damage.rearWing / 100) * 0.2);
      throttle *= THREE.MathUtils.clamp(tractionScale, 0.58, 1.0);
    }

    return {
      throttle,
      brake,
      steer: agent.aiSteer,
      shiftUp: false,
      shiftDown: false,
      drsToggle: !trafficBlocked && car.drsAvailable && !car.drsActive && throttle > 0.85,
      ersHold: !trafficBlocked && !isLimpMode && throttle > 0.88 && speedMs > 30 && car.ersBattery > 40,
      slipstream: 0,
    };
  }

  private resolveHostCollisions(nowMs: number) {
    if (!this.roomCode || !this.uid) return;
    type SimBody = {
      id: string;
      humanUid?: string;
      ai?: HostAiAgent;
      x: number;
      z: number;
      vx: number;
      vz: number;
      heading: number;
      massKg: number;
      inPit: boolean;
      finished: boolean;
    };

    const bodies: SimBody[] = [];
    for (const h of this.humanCars.values()) {
      bodies.push({
        id: h.uid,
        humanUid: h.uid,
        x: h.x,
        z: h.z,
        vx: h.vx,
        vz: h.vz,
        heading: h.heading,
        massKg: 798,
        inPit: h.pitting,
        finished: h.finished,
      });
    }
    for (const ai of this.hostAiAgents) {
      bodies.push({
        id: ai.id,
        ai,
        x: ai.car.position.x,
        z: ai.car.position.z,
        vx: ai.car.velocity.x,
        vz: ai.car.velocity.z,
        heading: ai.car.heading,
        massKg: ai.car.massKg,
        inPit: ai.car.inPitLane,
        finished: ai.finished,
      });
    }

    const minDist = 2.55;
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        const a = bodies[i];
        const b = bodies[j];
        if (a.inPit || b.inPit || a.finished || b.finished) continue;

        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const distSq = dx * dx + dz * dz;
        if (distSq <= 0.0001 || distSq >= minDist * minDist) continue;

        const dist = Math.sqrt(distSq);
        const nx = dx / dist;
        const nz = dz / dist;
        const relVx = b.vx - a.vx;
        const relVz = b.vz - a.vz;
        const relVn = relVx * nx + relVz * nz;

        if (relVn >= -0.4) continue;

        const pairKey = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
        const lastHit = this.hostCollisionCooldowns.get(pairKey) ?? 0;
        if (nowMs - lastHit < 380) continue;
        this.hostCollisionCooldowns.set(pairKey, nowMs);

        const invMassSum = 1 / a.massKg + 1 / b.massKg;
        const restitution = 0.32;
        const jNormal = (-(1 + restitution) * relVn) / invMassSum;

        const tx = -nz;
        const tz = nx;
        const relVt = relVx * tx + relVz * tz;
        const jTang = THREE.MathUtils.clamp(-relVt / invMassSum, -jNormal * 0.24, jNormal * 0.24);

        const jVecX = nx * jNormal + tx * jTang;
        const jVecZ = nz * jNormal + tz * jTang;

        const fwdAx = -Math.sin(a.heading);
        const fwdAz = -Math.cos(a.heading);
        const rightAx = Math.cos(a.heading);
        const rightAz = -Math.sin(a.heading);
        const localFrontA = -nx * fwdAx - nz * fwdAz;
        const localSideA = -nx * rightAx - nz * rightAz;

        const fwdBx = -Math.sin(b.heading);
        const fwdBz = -Math.cos(b.heading);
        const rightBx = Math.cos(b.heading);
        const rightBz = -Math.sin(b.heading);
        const localFrontB = nx * fwdBx + nz * fwdBz;
        const localSideB = nx * rightBx + nz * rightBz;

        const rAx = -localFrontA * 2.05 * fwdAx - localSideA * 0.9 * rightAx;
        const rAz = -localFrontA * 2.05 * fwdAz - localSideA * 0.9 * rightAz;
        const dAngA = THREE.MathUtils.clamp(
          (rAz * -jVecX - rAx * -jVecZ) / (a.massKg * 1.45),
          -1.8,
          1.8
        );
        const dRollA = localSideA * (jNormal / a.massKg) * 0.004;

        const rBx = -localFrontB * 2.05 * fwdBx - localSideB * 0.9 * rightBx;
        const rBz = -localFrontB * 2.05 * fwdBz - localSideB * 0.9 * rightBz;
        const dAngB = THREE.MathUtils.clamp(
          (rBz * jVecX - rBx * jVecZ) / (b.massKg * 1.45),
          -1.8,
          1.8
        );
        const dRollB = localSideB * (jNormal / b.massKg) * 0.004;

        const impactMag = Math.abs(relVn);
        const midX = (a.x + b.x) * 0.5;
        const midZ = (a.z + b.z) * 0.5;

        if (a.ai) {
          const overlap = minDist - dist;
          a.ai.car.position.x -= nx * overlap * 0.5;
          a.ai.car.position.z -= nz * overlap * 0.5;
          a.ai.car.velocity.x -= jVecX / a.massKg;
          a.ai.car.velocity.z -= jVecZ / a.massKg;
          a.ai.car.angularVel = THREE.MathUtils.clamp(a.ai.car.angularVel + dAngA, -2.2, 2.2);
          a.ai.car.suspensionRoll = THREE.MathUtils.clamp(
            a.ai.car.suspensionRoll + dRollA,
            -0.08,
            0.08
          );
          if (impactMag > 5.4) {
            applyCollisionDamage(a.ai.car, impactMag, localFrontA, localSideA);
          }
        } else if (a.humanUid) {
          this.publishCollisionEvent({
            targetUid: a.humanUid,
            dvx: round2(-jVecX / a.massKg),
            dvz: round2(-jVecZ / a.massKg),
            dAngVel: round3(dAngA),
            dRoll: round3(dRollA),
            impactMag: round2(impactMag),
            localFront: round2(localFrontA),
            localSide: round2(localSideA),
            posX: round2(midX),
            posZ: round2(midZ),
          });
        }

        if (b.ai) {
          const overlap = minDist - dist;
          b.ai.car.position.x += nx * overlap * 0.5;
          b.ai.car.position.z += nz * overlap * 0.5;
          b.ai.car.velocity.x += jVecX / b.massKg;
          b.ai.car.velocity.z += jVecZ / b.massKg;
          b.ai.car.angularVel = THREE.MathUtils.clamp(b.ai.car.angularVel + dAngB, -2.2, 2.2);
          b.ai.car.suspensionRoll = THREE.MathUtils.clamp(
            b.ai.car.suspensionRoll + dRollB,
            -0.08,
            0.08
          );
          if (impactMag > 5.4) {
            applyCollisionDamage(b.ai.car, impactMag, localFrontB, localSideB);
          }
        } else if (b.humanUid) {
          this.publishCollisionEvent({
            targetUid: b.humanUid,
            dvx: round2(jVecX / b.massKg),
            dvz: round2(jVecZ / b.massKg),
            dAngVel: round3(dAngB),
            dRoll: round3(dRollB),
            impactMag: round2(impactMag),
            localFront: round2(localFrontB),
            localSide: round2(localSideB),
            posX: round2(midX),
            posZ: round2(midZ),
          });
        }
      }
    }
  }

  private publishCollisionEvent(ev: MultiplayerImpulseEvent) {
    if (!this.roomCode || !this.uid) return;
    if (ev.targetUid === this.uid) {
      this.callbacks.onRaceCollision(ev);
    }
    const seq = ++this.hostEventSeq;
    const eventId = `ev_${seq}_${Math.floor(Math.random() * 9999)}`;
    this.publishedEventIds.push(eventId);
    if (this.publishedEventIds.length > 12) {
      const oldId = this.publishedEventIds.shift();
      if (oldId) {
        void deleteDoc(doc(db, 'multiplayerRooms', this.roomCode, 'events', oldId)).catch(() => {});
      }
    }
    void setDoc(doc(db, 'multiplayerRooms', this.roomCode, 'events', eventId), {
      eventId,
      roomCode: this.roomCode,
      hostUid: this.uid,
      seq,
      event: ev,
      createdAt: serverTimestamp(),
    }).catch(() => {});
  }

  private aiToNetState(ai: HostAiAgent): MultiplayerCarNetState {
    return {
      id: ai.id,
      name: ai.name,
      code: ai.code,
      number: ai.number,
      teamId: ai.team.id,
      isHuman: false,
      x: round2(ai.car.position.x),
      y: round2(ai.car.position.y),
      z: round2(ai.car.position.z),
      vx: round2(ai.car.velocity.x),
      vz: round2(ai.car.velocity.z),
      heading: round3(ai.car.heading),
      steerAngle: round3(ai.car.steerAngle),
      rpm: Math.round(ai.car.rpm),
      gear: ai.car.gear,
      drsActive: ai.car.drsActive,
      ersActive: ai.car.ersActive,
      compound: ai.car.tires.compound,
      lap: ai.lap,
      totalProgress: round3(ai.totalProgress),
      bestLapTime: ai.bestLapTime !== null ? round3(ai.bestLapTime) : null,
      lastLapTime: ai.lastLapTime !== null ? round3(ai.lastLapTime) : null,
      pitting: ai.pitting,
      pitStops: ai.pitStops,
      retired: ai.car.retired,
      dnfReason: ai.car.dnfReason,
      finished: ai.finished,
      finishTime: ai.finishTime !== null ? round3(ai.finishTime) : null,
      damage: {
        frontWingLeft: Math.round(ai.car.damage.frontWingLeft),
        frontWingRight: Math.round(ai.car.damage.frontWingRight),
        rearWing: Math.round(ai.car.damage.rearWing),
        floor: Math.round(ai.car.damage.floor),
        suspension: Math.round(ai.car.damage.suspension),
        powerUnit: Math.round(ai.car.damage.powerUnit),
      },
    };
  }

  private computeStandings(
    room: FirestoreRoomDoc,
    cars: MultiplayerCarNetState[]
  ): MultiplayerStandingEntry[] {
    const entries: Omit<MultiplayerStandingEntry, 'position' | 'gapSec'>[] = cars.map((c) => {
      const team = TEAMS.find((t) => t.id === c.teamId) ?? TEAMS[0];
      return {
        id: c.id,
        uid: c.uid,
        name: c.name,
        code: c.code,
        teamColor: team.primaryColor,
        lap: c.lap,
        progress: c.totalProgress,
        bestLap: c.bestLapTime,
        isHuman: c.isHuman,
        pitting: c.pitting,
        pitStops: c.pitStops,
        retired: c.retired,
        dnfReason: c.dnfReason,
        finished: c.finished,
        finishTime: c.finishTime,
      };
    });

    entries.sort((a, b) => {
      if (a.finished && b.finished) return (a.finishTime ?? 9999) - (b.finishTime ?? 9999);
      if (a.finished) return -1;
      if (b.finished) return 1;
      if (a.retired && !b.retired) return 1;
      if (!a.retired && b.retired) return -1;
      return b.progress - a.progress;
    });

    const leader = entries[0];
    const lapRef = CIRCUITS[room.settings.circuitId].targetLapTimeSec;

    return entries.map((e, idx) => {
      let gapSec = 0;
      if (idx > 0 && leader) {
        if (e.finished && leader.finishTime !== null && e.finishTime !== null) {
          gapSec = Math.max(0, e.finishTime - leader.finishTime);
        } else {
          gapSec = Math.max(0, (leader.progress - e.progress) * lapRef);
        }
      }
      return {
        ...e,
        position: idx + 1,
        gapSec,
      };
    });
  }

  private buildRoomState(): MultiplayerRoomState | null {
    if (!this.roomDoc) return null;
    const players: MultiplayerLobbyPlayer[] = this.players.map((p, idx) => ({
      uid: p.uid,
      driverName: p.driverName,
      driverCode: p.driverCode,
      driverNumber: p.driverNumber,
      friendCode: p.friendCode,
      teamId: p.teamId,
      startingCompound: p.startingCompound,
      ready: p.ready,
      connected: true,
      gridSlot: idx + 1,
      isHost: p.uid === this.roomDoc!.hostUid,
    }));

    return {
      roomCode: this.roomDoc.roomCode,
      hostUid: this.roomDoc.hostUid,
      status: this.roomDoc.status,
      settings: this.roomDoc.settings,
      players,
      countdownLights: this.roomDoc.countdownLights ?? 0,
      weatherPhase: this.roomDoc.weatherPhase ?? 'clear',
      raceElapsed: this.roomDoc.raceElapsed ?? 0,
      fastestLapDriverId: this.roomDoc.fastestLapDriverId ?? null,
      fastestLapDriverCode: this.roomDoc.fastestLapDriverCode ?? null,
      fastestLapTime: this.roomDoc.fastestLapTime ?? null,
      results: this.roomDoc.results ?? [],
    };
  }

  private emitRoomState() {
    this.callbacks.onRoomState(this.buildRoomState());
  }

  private stopRaceStreams() {
    if (this.snapshotPumpTimer !== null) {
      window.clearInterval(this.snapshotPumpTimer);
      this.snapshotPumpTimer = null;
    }
    if (this.telemetryFlushTimer !== null) {
      window.clearTimeout(this.telemetryFlushTimer);
      this.telemetryFlushTimer = null;
    }
    this.pendingFrame = null;
    this.unsubCars?.();
    this.unsubCars = null;
    this.unsubAi?.();
    this.unsubAi = null;
    this.unsubEvents?.();
    this.unsubEvents = null;
    this.stopHostSimulation();
  }

  private detachRoomListeners() {
    this.unsubRoom?.();
    this.unsubRoom = null;
    this.unsubPlayers?.();
    this.unsubPlayers = null;
    this.unsubVoiceSignals?.();
    this.unsubVoiceSignals = null;
    this.stopRaceStreams();
  }

  public cleanupSession() {
    this.detachRoomListeners();
    this.roomCode = null;
    this.roomDoc = null;
    this.players = [];
    this.humanCars.clear();
    this.remoteAiCars = [];
    this.seenEventIds.clear();
    this.seenVoiceSignalIds.clear();
    this.lastRoomStatus = null;
    this.lastSentTelemetryDigest = '';
    this.publishedEventIds = [];
  }
}

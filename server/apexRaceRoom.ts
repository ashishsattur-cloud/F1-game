import * as THREE from 'three';
import { type AuthContext, type Client, matchMaker, Room, ServerError } from 'colyseus';
import { getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import type {
  CircuitId,
  DamageState,
  TeamSpecs,
  TireCompound,
  WeatherPhase,
  WeatherPreset,
} from '../src/types/game.ts';
import { CIRCUIT_ORDER, CIRCUITS, TEAMS, TIRE_COMPOUND_SPECS } from '../src/data/teamsAndCircuits.ts';
import {
  applyCollisionDamage,
  computeTireWeatherGripMetrics,
  createInitialCarState,
  stepVehiclePhysics,
  type CarDynamicState,
  type PhysicsInputs,
  type UpgradeMultipliers,
} from '../src/engine/physics.ts';
import { buildTrackSpline, type TrackSplineData } from '../src/engine/trackSpline.ts';
import {
  ApexRoomSchema,
  PlayerSchema,
  type ApexRoomSchemaType,
} from '../src/shared/raceSchema.ts';
import type {
  ClientTelemetryFrame,
  MultiplayerCarNetState,
  MultiplayerGridEntry,
  MultiplayerRoomSettings,
  MultiplayerRoomState,
  MultiplayerSeriesStandingEntry,
  MultiplayerStandingEntry,
  RoomChatMessage,
  VoiceSignalPayload,
} from '../src/types/multiplayer.ts';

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
const DEFAULT_ASSISTS = {
  abs: true,
  tractionControl: true,
  autoGearbox: true,
  racingLine: false,
  keyboardAssist: false,
  graphicsQuality: 'auto' as const,
  steeringSensitivity: 1.0,
  gamepadDeadzone: 0.08,
  audioVolume: 0.7,
  muted: true,
  gamepadMapping: {
    preferredPadIndex: null,
    steerAxis: 0,
    steerInvert: false,
    throttleSource: { type: 'button' as const, index: 7, restValue: 0, activeSign: 1 as const },
    brakeSource: { type: 'button' as const, index: 6, restValue: 0, activeSign: 1 as const },
    shiftUpButton: 5,
    shiftDownButton: 4,
    drsButton: 3,
    ersButton: 1,
    cameraButton: 0,
    pitButton: 9,
    pauseButton: 9,
  },
};

export interface VerifiedDriverAuth {
  uid: string;
  driverName: string;
  driverCode: string;
  driverNumber: number;
  friendCode: string;
  teamId: string;
}

interface ServerPlayerRuntime {
  uid: string;
  sessionId: string;
  telemetry: ClientTelemetryFrame;
  lastTelemetryAtMs: number;
  lastTelemetryAcceptedAtMs: number;
  lastSeq: number;
  gapExtrapolatedSec: number;
  maxProgress: number;
  finishOrder: number | null;
  lapStartElapsedSec: number;
  completedLaps: number;
  minObservedServerLapSec: number | null;
  lapCrossedHalfway: boolean;
  reconnectedThisLap: boolean;
}

interface ServerAiAgent {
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
  finishOrder: number | null;
  aiLaneOffset: number;
  aiSteer: number;
  gridSlotOffset: number;
  pitting: boolean;
  pitStops: number;
  pitStage: 'none' | 'entry' | 'box' | 'exit';
  pitBoxTimer: number;
  aiPitTargetLap: number;
}

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();

// Global roomCode -> Colyseus roomId lookup for instant 6-character code joins
const activeRoomsByCode = new Map<string, string>();

export async function resolveRoomIdByCode(rawCode: string): Promise<string | null> {
  const code = (rawCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== 6) return null;
  const roomId = activeRoomsByCode.get(code) ?? null;
  if (roomId) {
    if (matchMaker.getLocalRoomById(roomId)) {
      return roomId;
    }
    activeRoomsByCode.delete(code);
  }
  try {
    const matched = await matchMaker.getRoomById(code);
    if (matched?.roomId) {
      return matched.roomId;
    }
  } catch {
    return null;
  }
  return null;
}

export function getActiveRoomCount(): number {
  return activeRoomsByCode.size;
}

function allocateRoomCode(): string {
  for (let attempt = 0; attempt < 50; attempt++) {
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)];
    }
    if (!activeRoomsByCode.has(code)) return code;
  }
  return `GP${Math.floor(1000 + Math.random() * 8999)}`;
}

function clampString(val: unknown, maxLen: number, fallback: string): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  return trimmed ? trimmed.slice(0, maxLen) : fallback;
}

function sanitizeCode(val: unknown, fallback = 'DRV'): string {
  if (typeof val !== 'string') return fallback;
  const cleaned = val.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 3);
  return cleaned || fallback;
}

function sanitizeNum(val: unknown, fallback = 27): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(99, Math.round(n)));
}

function sanitizeTeamId(val: unknown): string {
  if (typeof val === 'string' && TEAMS.some((t) => t.id === val)) return val;
  return TEAMS[0].id;
}

function sanitizeCircuitId(val: unknown): CircuitId {
  if (typeof val === 'string' && val in CIRCUITS) return val as CircuitId;
  return 'spa';
}

function sanitizeCompound(val: unknown): TireCompound {
  if (val === 'soft' || val === 'medium' || val === 'hard' || val === 'inter' || val === 'wet') {
    return val;
  }
  return 'medium';
}

function sanitizeWeatherPreset(val: unknown): WeatherPreset {
  if (
    val === 'dynamic' ||
    val === 'clear' ||
    val === 'overcast' ||
    val === 'light_rain' ||
    val === 'heavy_rain'
  ) {
    return val;
  }
  return 'dynamic';
}

function makeDefaultDamage(): DamageState {
  return {
    frontWingLeft: 100,
    frontWingRight: 100,
    rearWing: 100,
    floor: 100,
    suspension: 100,
    powerUnit: 100,
  };
}

function makeInitialTelemetryFrame(
  x: number,
  y: number,
  z: number,
  heading: number,
  compound: TireCompound,
  totalProgress: number
): ClientTelemetryFrame {
  return {
    x,
    y,
    z,
    vx: 0,
    vz: 0,
    heading,
    steerAngle: 0,
    rpm: 4000,
    gear: 1,
    drsActive: false,
    ersActive: false,
    compound,
    lap: 1,
    totalProgress,
    bestLapTime: null,
    lastLapTime: null,
    pitting: false,
    pitStops: 0,
    retired: false,
    dnfReason: null,
    finished: false,
    finishTime: null,
    finishOrder: null,
    damage: makeDefaultDamage(),
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const round3 = (n: number) => Math.round(n * 1000) / 1000;

export class ApexRaceRoom extends Room<{
  state: ApexRoomSchemaType;
  metadata: { roomCode: string };
}> {
  maxClients = 10;
  patchRate = 50;
  seatReservationTimeout = 60;

  private runtimePlayers = new Map<string, ServerPlayerRuntime>();
  private sessionToUid = new Map<string, string>();
  private aiAgents: ServerAiAgent[] = [];
  private spline: TrackSplineData | null = null;
  private collisionCooldowns = new Map<string, number>();

  private static readonly FIXED_PHYSICS_DT = 1 / 120;
  private lastTickMs = 0;
  private physicsAccumSec = 0;
  private serverAiRivalsPool: Array<{
    id: string;
    x: number;
    z: number;
    vx: number;
    vz: number;
    retired: boolean;
  }> = [];
  private serverAiRivalsCount = 0;
  private snapshotAccum = 0;
  private countdownTimer = 0;
  private weatherCycleIdx = 0;
  private weatherCycleTimer = 0;
  private trackWetness = 0;
  private rainIntensity = 0;
  private results: MultiplayerStandingEntry[] = [];
  private nextFinishOrder = 1;
  private chatHistory: RoomChatMessage[] = [];
  private chatRateBuckets = new Map<string, number[]>();
  private chatSeq = 1;
  private seriesCircuits: CircuitId[] = [];
  private seriesStandingsMap = new Map<string, MultiplayerSeriesStandingEntry>();
  private seriesScoredRound = 0;

  async onAuth(
    _client: Client,
    options: Record<string, unknown>,
    context: AuthContext
  ): Promise<VerifiedDriverAuth> {
    const rawToken =
      typeof options?.token === 'string' && options.token.trim()
        ? options.token.trim()
        : typeof context?.token === 'string' && context.token.trim()
          ? context.token.trim()
          : '';

    if (!rawToken) {
      throw new ServerError(401, 'Firebase authentication token is required.');
    }

    let decoded;
    try {
      const adminAuth = getAuth(getApp());
      decoded = await adminAuth.verifyIdToken(rawToken);
    } catch {
      throw new ServerError(401, 'Invalid or expired Firebase session token.');
    }

    const rawProfile = (options?.profile as Record<string, unknown>) ?? {};
    const driverName = clampString(rawProfile.driverName, 32, 'Driver');
    const driverCode = sanitizeCode(rawProfile.driverCode, 'DRV');
    const driverNumber = sanitizeNum(rawProfile.driverNumber, 27);
    const friendCode =
      typeof rawProfile.friendCode === 'string' &&
      /^APEX-[A-Z0-9]{4,8}$/.test(rawProfile.friendCode)
        ? rawProfile.friendCode
        : 'APEX-000000';
    const teamId = sanitizeTeamId(rawProfile.teamId);

    return {
      uid: decoded.uid,
      driverName,
      driverCode,
      driverNumber,
      friendCode,
      teamId,
    };
  }

  onCreate(options: Record<string, unknown>) {
    const requestedCode =
      typeof options?.roomCode === 'string'
        ? options.roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
        : '';
    const roomCode =
      requestedCode.length === 6 && !activeRoomsByCode.has(requestedCode)
        ? requestedCode
        : allocateRoomCode();

    // Use the human-friendly 6-char roomCode directly as the Colyseus roomId
    this.roomId = roomCode;
    activeRoomsByCode.set(roomCode, this.roomId);
    void this.setMetadata({ roomCode });

    const settingsPatch = (options?.settings as Partial<MultiplayerRoomSettings>) ?? {};
    const circuitId = sanitizeCircuitId(settingsPatch.circuitId ?? 'spa');
    const defaultLaps = CIRCUITS[circuitId].defaultLaps;
    const rawLaps = settingsPatch.laps ?? defaultLaps;
    const laps = Math.max(1, Math.min(10, Math.round(Number(rawLaps) || defaultLaps)));

    const state = new ApexRoomSchema();
    state.roomCode = roomCode;
    state.hostUid = '';
    state.status = 'lobby';
    state.settings.circuitId = circuitId;
    state.settings.laps = laps;
    state.settings.weatherPreset = sanitizeWeatherPreset(settingsPatch.weatherPreset ?? 'dynamic');
    state.settings.fillWithAi =
      settingsPatch.fillWithAi !== undefined ? Boolean(settingsPatch.fillWithAi) : true;
    state.settings.disablePlayerDnf =
      settingsPatch.disablePlayerDnf !== undefined
        ? Boolean(settingsPatch.disablePlayerDnf)
        : false;
    const rawTotal = Number(settingsPatch.seriesTotalRounds);
    const seriesTotal = rawTotal === 3 || rawTotal === 5 ? rawTotal : 1;
    state.settings.seriesTotalRounds = seriesTotal;
    state.seriesRound = 1;
    state.seriesComplete = false;
    this.seriesCircuits = this.buildSeriesCalendar(circuitId, seriesTotal);
    state.seriesCircuitsJson = JSON.stringify(this.seriesCircuits);
    state.seriesStandingsJson = '[]';
    this.seriesStandingsMap.clear();
    this.seriesScoredRound = 0;
    state.countdownLights = 0;
    state.weatherPhase =
      state.settings.weatherPreset === 'dynamic' ? 'clear' : state.settings.weatherPreset;
    state.raceElapsed = 0;
    state.fastestLapDriverId = '';
    state.fastestLapDriverCode = '';
    state.fastestLapTime = 0;
    state.resultsJson = '[]';
    this.setState(state);

    this.onMessage('ping', (client, msg: { ts?: number }) => {
      client.send('pong', { ts: Number(msg?.ts) || Date.now(), serverTime: Date.now() });
    });

    this.onMessage('room:leave', (client) => {
      this.handleExplicitLeave(client);
    });

    this.onMessage('room:kick', (client, msg: { targetUid?: string }) => {
      this.handleHostKick(client, msg?.targetUid);
    });

    this.onMessage(
      'room:update_settings',
      (client, msg: { settings?: Partial<MultiplayerRoomSettings> }) => {
        this.updateRoomSettings(client, msg?.settings ?? {});
      }
    );

    this.onMessage(
      'room:update_player',
      (
        client,
        msg: {
          teamId?: string;
          startingCompound?: TireCompound;
          ready?: boolean;
          driverName?: string;
          driverCode?: string;
          driverNumber?: number;
        }
      ) => {
        this.updatePlayerOptions(client, msg ?? {});
      }
    );

    this.onMessage('room:start', (client) => {
      this.startRoomRace(client);
    });

    this.onMessage('room:return_lobby', (client) => {
      this.returnRoomToLobby(client);
    });

    this.onMessage('series:reset', (client) => {
      this.resetSeriesState(client);
    });

    this.onMessage('watch:request', (client) => {
      this.handleWatchRequest(client);
    });

    this.onMessage('race:telemetry', (client, msg: { frame?: ClientTelemetryFrame }) => {
      if (msg?.frame) {
        this.ingestTelemetry(client, msg.frame);
      }
    });

    this.onMessage(
      'voice:signal',
      (client, msg: { targetUid?: string; payload?: VoiceSignalPayload }) => {
        this.relayVoiceSignal(client, msg?.targetUid, msg?.payload);
      }
    );

    this.onMessage('voice:mic_state', (client, msg: { micActive?: unknown }) => {
      this.handleMicStateUpdate(client, Boolean(msg?.micActive));
    });

    this.onMessage('chat:send', (client, msg: { text?: unknown }) => {
      this.handleChatSend(client, msg?.text);
    });
  }

  onJoin(client: Client, options: Record<string, unknown>) {
    const auth = client.auth as VerifiedDriverAuth;
    if (!auth?.uid) {
      throw new ServerError(401, 'Unauthorized player.');
    }

    const compound = sanitizeCompound(options?.startingCompound);
    const existing = this.state.players.get(auth.uid);

    if (existing) {
      const runtime = this.runtimePlayers.get(auth.uid);
      if (runtime) {
        if (runtime.sessionId !== client.sessionId) {
          this.sessionToUid.delete(runtime.sessionId);
        }
        runtime.sessionId = client.sessionId;
      }
      this.sessionToUid.set(client.sessionId, auth.uid);
      existing.connected = true;
      existing.driverName = auth.driverName;
      existing.driverCode = auth.driverCode;
      existing.driverNumber = auth.driverNumber;
      existing.teamId = auth.teamId;
      if (options?.startingCompound) {
        existing.startingCompound = compound;
      }
      this.broadcastRoomState();
      if (this.chatHistory.length > 0) {
        client.send('chat:history', { messages: this.chatHistory });
      }

      if (this.state.status === 'countdown' || this.state.status === 'racing') {
        client.send('race:start', {
          room: this.buildRoomStateSnapshot(),
          gridOrder: this.buildGridOrder(),
        });
      }
      return;
    }

    if (this.state.status !== 'lobby') {
      throw new ServerError(
        409,
        'Race is already underway. Wait for the host to return to lobby.'
      );
    }

    if (this.state.players.size >= 10) {
      throw new ServerError(403, 'This room is full (10/10 drivers).');
    }

    const isFirst = this.state.players.size === 0 || !this.state.hostUid;
    if (isFirst) {
      this.state.hostUid = auth.uid;
    }

    const slot = this.state.players.size + 1;
    const p = new PlayerSchema();
    p.uid = auth.uid;
    p.driverName = auth.driverName;
    p.driverCode = auth.driverCode;
    p.driverNumber = auth.driverNumber;
    p.friendCode = auth.friendCode;
    p.teamId = auth.teamId;
    p.startingCompound = compound;
    p.ready = isFirst;
    p.connected = true;
    p.gridSlot = slot;
    p.isHost = isFirst;
    p.micActive = false;
    this.state.players.set(auth.uid, p);

    this.runtimePlayers.set(auth.uid, {
      uid: auth.uid,
      sessionId: client.sessionId,
      telemetry: makeInitialTelemetryFrame(0, 0, 0, 0, compound, -0.05),
      lastTelemetryAtMs: 0,
      lastTelemetryAcceptedAtMs: 0,
      lastSeq: 0,
      gapExtrapolatedSec: 0,
      maxProgress: -0.05,
      finishOrder: null,
      lapStartElapsedSec: 0,
      completedLaps: 0,
      minObservedServerLapSec: null,
      lapCrossedHalfway: false,
      reconnectedThisLap: false,
    });
    this.sessionToUid.set(client.sessionId, auth.uid);

    this.broadcastRoomState();
    if (this.chatHistory.length > 0) {
      client.send('chat:history', { messages: this.chatHistory });
    }
  }

  async onDrop(client: Client) {
    const uid = this.sessionToUid.get(client.sessionId);
    const p = uid ? this.state.players.get(uid) : undefined;
    if (p) {
      p.connected = false;
      p.micActive = false;
      p.inRace = false;
      this.broadcastRoomState();
    }

    const graceSec = this.state.status === 'lobby' ? 12 : 20;
    try {
      await this.allowReconnection(client, graceSec);
    } catch {
      // Reconnection window expired -> onLeave will clean up player
    }
  }

  onReconnect(client: Client) {
    const uid = this.sessionToUid.get(client.sessionId);
    if (!uid) return;
    const p = this.state.players.get(uid);
    const runtime = this.runtimePlayers.get(uid);
    if (runtime) {
      runtime.sessionId = client.sessionId;
      if (this.state.status === 'racing') {
        runtime.reconnectedThisLap = true;
      }
    }
    if (p) {
      p.connected = true;
      this.syncPlayersInRaceFlags();
      this.broadcastRoomState();
      if (this.chatHistory.length > 0) {
        client.send('chat:history', { messages: this.chatHistory });
      }
      const stillActiveInRace =
        Boolean(runtime) && !runtime!.telemetry.finished && !runtime!.telemetry.retired;
      if (
        stillActiveInRace &&
        (this.state.status === 'countdown' || this.state.status === 'racing')
      ) {
        client.send('race:start', {
          room: this.buildRoomStateSnapshot(),
          gridOrder: this.buildGridOrder(),
        });
      }
    }
  }

  onLeave(client: Client, _code?: number) {
    const uid = this.sessionToUid.get(client.sessionId);
    if (!uid) return;
    const runtime = this.runtimePlayers.get(uid);
    if (runtime && runtime.sessionId !== client.sessionId) {
      this.sessionToUid.delete(client.sessionId);
      return;
    }
    this.removePlayerByUid(uid);
    this.sessionToUid.delete(client.sessionId);
  }

  onDispose() {
    this.setSimulationInterval(undefined);
    // Explicitly wipe ephemeral room chat buffer when room ends
    this.chatHistory = [];
    this.chatRateBuckets.clear();
    if (this.state?.roomCode && activeRoomsByCode.get(this.state.roomCode) === this.roomId) {
      activeRoomsByCode.delete(this.state.roomCode);
    }
  }

  private handleExplicitLeave(client: Client) {
    const uid = this.sessionToUid.get(client.sessionId);
    if (uid) {
      this.removePlayerByUid(uid);
      this.sessionToUid.delete(client.sessionId);
    }
    client.send('room:left');
    void client.leave(4000);
  }

  private handleHostKick(client: Client, targetUid: unknown) {
    const hostUid = this.sessionToUid.get(client.sessionId);
    if (!hostUid || hostUid !== this.state.hostUid) return;
    if (typeof targetUid !== 'string' || !targetUid || targetUid === hostUid) return;
    const targetPlayer = this.state.players.get(targetUid);
    if (!targetPlayer) return;

    const targetRuntime = this.runtimePlayers.get(targetUid);
    const targetClient = targetRuntime
      ? this.clients.find((c) => c.sessionId === targetRuntime.sessionId)
      : undefined;
    if (targetRuntime) {
      this.sessionToUid.delete(targetRuntime.sessionId);
    }
    this.removePlayerByUid(targetUid);

    if (targetClient) {
      targetClient.send('room:left', { reason: 'You were removed from the room by the host.' });
      void targetClient.leave(4000);
    }
  }

  private removePlayerByUid(uid: string) {
    this.state.players.delete(uid);
    this.runtimePlayers.delete(uid);
    this.chatRateBuckets.delete(uid);

    if (this.state.players.size === 0) {
      this.setSimulationInterval(undefined);
      this.chatHistory = [];
      this.chatRateBuckets.clear();
      return;
    }

    const ordered = Array.from(this.state.players.values()).sort(
      (a, b) => a.gridSlot - b.gridSlot
    );
    ordered.forEach((p, idx) => {
      p.gridSlot = idx + 1;
    });

    if (this.state.hostUid === uid) {
      const nextHost = ordered.find((p) => p.connected) ?? ordered[0];
      if (nextHost) {
        this.state.hostUid = nextHost.uid;
        nextHost.ready = true;
        ordered.forEach((p) => {
          p.isHost = p.uid === nextHost.uid;
        });
      }
    }

    this.broadcastRoomState();
  }

  private updateRoomSettings(client: Client, patch: Partial<MultiplayerRoomSettings>) {
    const uid = this.sessionToUid.get(client.sessionId);
    if (!uid || uid !== this.state.hostUid || this.state.status !== 'lobby') return;

    if (patch.circuitId !== undefined) {
      this.state.settings.circuitId = sanitizeCircuitId(patch.circuitId);
      if (patch.laps === undefined) {
        this.state.settings.laps = CIRCUITS[this.state.settings.circuitId as CircuitId].defaultLaps;
      }
    }
    if (patch.laps !== undefined) {
      const n = Number(patch.laps);
      if (Number.isFinite(n)) {
        this.state.settings.laps = Math.max(1, Math.min(10, Math.round(n)));
      }
    }
    if (patch.weatherPreset !== undefined) {
      this.state.settings.weatherPreset = sanitizeWeatherPreset(patch.weatherPreset);
    }
    if (patch.fillWithAi !== undefined) {
      this.state.settings.fillWithAi = Boolean(patch.fillWithAi);
    }
    if (patch.disablePlayerDnf !== undefined) {
      this.state.settings.disablePlayerDnf = Boolean(patch.disablePlayerDnf);
    }
    if (patch.seriesTotalRounds !== undefined) {
      const r = Number(patch.seriesTotalRounds);
      const nextTotal = r === 3 || r === 5 ? r : 1;
      if (nextTotal !== this.state.settings.seriesTotalRounds) {
        this.state.settings.seriesTotalRounds = nextTotal;
        this.state.seriesRound = 1;
        this.state.seriesComplete = false;
        this.seriesScoredRound = 0;
        this.seriesStandingsMap.clear();
        this.state.seriesStandingsJson = '[]';
      }
      this.seriesCircuits = this.buildSeriesCalendar(
        this.state.settings.circuitId as CircuitId,
        this.state.settings.seriesTotalRounds
      );
      this.state.seriesCircuitsJson = JSON.stringify(this.seriesCircuits);
    } else if (patch.circuitId !== undefined && this.state.seriesRound === 1 && this.seriesScoredRound === 0) {
      this.seriesCircuits = this.buildSeriesCalendar(
        this.state.settings.circuitId as CircuitId,
        this.state.settings.seriesTotalRounds
      );
      this.state.seriesCircuitsJson = JSON.stringify(this.seriesCircuits);
    }

    this.broadcastRoomState();
  }

  private buildSeriesCalendar(startCircuitId: CircuitId, totalRounds: number): CircuitId[] {
    if (totalRounds <= 1) return [startCircuitId];
    const startIdx = Math.max(0, CIRCUIT_ORDER.indexOf(startCircuitId));
    const list: CircuitId[] = [];
    for (let i = 0; i < totalRounds; i++) {
      list.push(CIRCUIT_ORDER[(startIdx + i) % CIRCUIT_ORDER.length]);
    }
    return list;
  }

  private getSortedSeriesStandings(): MultiplayerSeriesStandingEntry[] {
    return Array.from(this.seriesStandingsMap.values()).sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      if (b.wins !== a.wins) return b.wins - a.wins;
      if (b.podiums !== a.podiums) return b.podiums - a.podiums;
      return a.name.localeCompare(b.name);
    });
  }

  private awardSeriesPointsForFinish(standings: MultiplayerStandingEntry[]) {
    const total = this.state.settings.seriesTotalRounds;
    if (total <= 1 || this.seriesScoredRound === this.state.seriesRound) return;
    this.seriesScoredRound = this.state.seriesRound;

    const F1_POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
    // Reset lastPoints for clean per-round delta display
    for (const entry of this.seriesStandingsMap.values()) {
      entry.lastPoints = 0;
    }
    const flId = this.state.fastestLapDriverId || null;

    standings.forEach((row, idx) => {
      const pos = idx + 1;
      const basePts = !row.retired && pos <= F1_POINTS.length ? F1_POINTS[pos - 1] : 0;
      const gotFl = Boolean(flId && row.id === flId && !row.retired && pos <= 10);
      const earned = basePts + (gotFl ? 1 : 0);

      const existing = this.seriesStandingsMap.get(row.id) ?? {
        id: row.id,
        uid: row.uid,
        name: row.name,
        code: row.code,
        teamColor: row.teamColor,
        isHuman: row.isHuman,
        points: 0,
        wins: 0,
        podiums: 0,
        fastestLaps: 0,
        lastPoints: 0,
      };
      existing.name = row.name;
      existing.code = row.code;
      existing.teamColor = row.teamColor;
      existing.points += earned;
      existing.lastPoints = earned;
      if (!row.retired && pos === 1) existing.wins += 1;
      if (!row.retired && pos <= 3) existing.podiums += 1;
      if (gotFl) existing.fastestLaps += 1;
      this.seriesStandingsMap.set(row.id, existing);
    });

    const sorted = this.getSortedSeriesStandings();
    this.state.seriesStandingsJson = JSON.stringify(sorted);
    if (this.state.seriesRound >= total) {
      this.state.seriesComplete = true;
    }
  }

  private resetSeriesState(client: Client) {
    const uid = this.sessionToUid.get(client.sessionId);
    if (!uid || uid !== this.state.hostUid) return;
    this.state.seriesRound = 1;
    this.state.seriesComplete = false;
    this.seriesScoredRound = 0;
    this.seriesStandingsMap.clear();
    this.state.seriesStandingsJson = '[]';
    this.seriesCircuits = this.buildSeriesCalendar(
      this.state.settings.circuitId as CircuitId,
      this.state.settings.seriesTotalRounds
    );
    this.state.seriesCircuitsJson = JSON.stringify(this.seriesCircuits);
    this.broadcastRoomState();
  }

  private updatePlayerOptions(
    client: Client,
    msg: {
      teamId?: string;
      startingCompound?: TireCompound;
      ready?: boolean;
      driverName?: string;
      driverCode?: string;
      driverNumber?: number;
    }
  ) {
    const uid = this.sessionToUid.get(client.sessionId);
    if (!uid || this.state.status !== 'lobby') return;
    const p = this.state.players.get(uid);
    if (!p) return;

    if (msg.teamId !== undefined) p.teamId = sanitizeTeamId(msg.teamId);
    if (msg.startingCompound !== undefined) {
      p.startingCompound = sanitizeCompound(msg.startingCompound);
    }
    if (msg.driverName !== undefined) {
      p.driverName = clampString(msg.driverName, 32, p.driverName);
    }
    if (msg.driverCode !== undefined) {
      p.driverCode = sanitizeCode(msg.driverCode, p.driverCode);
    }
    if (msg.driverNumber !== undefined) {
      p.driverNumber = sanitizeNum(msg.driverNumber, p.driverNumber);
    }
    if (msg.ready !== undefined) {
      p.ready = p.uid === this.state.hostUid ? true : Boolean(msg.ready);
    }

    this.broadcastRoomState();
  }

  private relayVoiceSignal(client: Client, targetUid: unknown, rawPayload: unknown) {
    const fromUid = this.sessionToUid.get(client.sessionId);
    if (!fromUid || typeof targetUid !== 'string' || !targetUid || targetUid === fromUid) return;
    const targetRuntime = this.runtimePlayers.get(targetUid);
    if (!targetRuntime) return;
    const targetClient = this.clients.find((c) => c.sessionId === targetRuntime.sessionId);
    if (!targetClient || !rawPayload || typeof rawPayload !== 'object') return;

    const p = rawPayload as Record<string, unknown>;
    let sanitized: VoiceSignalPayload | null = null;
    if ((p.kind === 'offer' || p.kind === 'answer') && typeof p.sdp === 'string') {
      if (p.sdp.length > 0 && p.sdp.length <= 24000) {
        sanitized = { kind: p.kind, sdp: p.sdp };
      }
    } else if (p.kind === 'ice' && p.candidate && typeof p.candidate === 'object') {
      const c = p.candidate as Record<string, unknown>;
      if (typeof c.candidate === 'string' && c.candidate.length <= 2048) {
        const cleanCand: RTCIceCandidateInit = {
          candidate: c.candidate,
          ...(typeof c.sdpMid === 'string' && c.sdpMid.length <= 64 ? { sdpMid: c.sdpMid } : {}),
          ...(typeof c.sdpMLineIndex === 'number' &&
          Number.isFinite(c.sdpMLineIndex) &&
          c.sdpMLineIndex >= 0 &&
          c.sdpMLineIndex <= 16
            ? { sdpMLineIndex: Math.round(c.sdpMLineIndex) }
            : {}),
          ...(typeof c.usernameFragment === 'string' && c.usernameFragment.length <= 128
            ? { usernameFragment: c.usernameFragment }
            : {}),
        };
        sanitized = { kind: 'ice', candidate: cleanCand };
      }
    } else if (p.kind === 'reset') {
      sanitized = { kind: 'reset' };
    } else if (p.kind === 'mic_state') {
      const micActive = Boolean(p.micActive);
      sanitized = { kind: 'mic_state', micActive };
      const sender = this.state.players.get(fromUid);
      if (sender && sender.micActive !== micActive) {
        sender.micActive = micActive;
        this.broadcastRoomState();
      }
    }

    if (!sanitized) return;
    targetClient.send('voice:signal', { fromUid, payload: sanitized });
  }

  private handleMicStateUpdate(client: Client, micActive: boolean) {
    const fromUid = this.sessionToUid.get(client.sessionId);
    if (!fromUid) return;
    const player = this.state.players.get(fromUid);
    if (!player) return;
    if (player.micActive !== micActive) {
      player.micActive = micActive;
      this.broadcastRoomState();
    }
    // Also fan out mic_state directly to every other connected client in the room
    for (const c of this.clients) {
      if (c.sessionId !== client.sessionId) {
        c.send('voice:signal', {
          fromUid,
          payload: { kind: 'mic_state', micActive } satisfies VoiceSignalPayload,
        });
      }
    }
  }

  private handleChatSend(client: Client, rawText: unknown) {
    const uid = this.sessionToUid.get(client.sessionId);
    if (!uid || typeof rawText !== 'string') return;
    const player = this.state.players.get(uid);
    if (!player) return;

    // Strip ASCII control characters, collapse newlines, enforce max length
    let cleaned = '';
    for (let i = 0; i < rawText.length; i++) {
      const code = rawText.charCodeAt(i);
      if (code >= 32 && code !== 127) {
        cleaned += rawText[i];
      } else if (code === 10 || code === 13 || code === 9) {
        cleaned += ' ';
      }
    }
    cleaned = cleaned.trim().slice(0, 240);
    if (!cleaned) return;

    // Simple sliding-window rate limit: max 5 messages per 5 seconds per player
    const now = Date.now();
    const prevTimes = (this.chatRateBuckets.get(uid) ?? []).filter((ts) => now - ts < 5000);
    if (prevTimes.length >= 5) {
      return;
    }
    prevTimes.push(now);
    this.chatRateBuckets.set(uid, prevTimes);

    const team = TEAMS.find((t) => t.id === player.teamId) ?? TEAMS[0];
    const message: RoomChatMessage = {
      id: `m_${now}_${this.chatSeq++}`,
      uid: player.uid,
      driverName: player.driverName,
      driverCode: player.driverCode,
      teamColor: team.primaryColor,
      text: cleaned,
      sentAtMs: now,
    };

    this.chatHistory.push(message);
    if (this.chatHistory.length > 100) {
      this.chatHistory.splice(0, this.chatHistory.length - 100);
    }

    this.broadcast('chat:message', { message });
  }

  private buildRoomStateSnapshot(): MultiplayerRoomState {
    const players = Array.from(this.state.players.values())
      .sort((a, b) => a.gridSlot - b.gridSlot)
      .map((p) => ({
        uid: p.uid,
        driverName: p.driverName,
        driverCode: p.driverCode,
        driverNumber: p.driverNumber,
        friendCode: p.friendCode,
        teamId: p.teamId,
        startingCompound: p.startingCompound as TireCompound,
        ready: p.ready,
        connected: p.connected,
        gridSlot: p.gridSlot,
        isHost: p.uid === this.state.hostUid,
        micActive: p.micActive,
        inRace: Boolean(p.inRace),
      }));

    return {
      roomCode: this.state.roomCode,
      hostUid: this.state.hostUid,
      status: this.state.status as MultiplayerRoomState['status'],
      settings: {
        circuitId: this.state.settings.circuitId as CircuitId,
        laps: this.state.settings.laps,
        weatherPreset: this.state.settings.weatherPreset as WeatherPreset,
        fillWithAi: this.state.settings.fillWithAi,
        disablePlayerDnf: this.state.settings.disablePlayerDnf,
        seriesTotalRounds: this.state.settings.seriesTotalRounds,
      },
      players,
      countdownLights: this.state.countdownLights,
      weatherPhase: this.state.weatherPhase as WeatherPhase,
      raceElapsed: this.state.raceElapsed,
      fastestLapDriverId: this.state.fastestLapDriverId || null,
      fastestLapDriverCode: this.state.fastestLapDriverCode || null,
      fastestLapTime: this.state.fastestLapTime > 0 ? this.state.fastestLapTime : null,
      results: this.results,
      seriesRound: this.state.seriesRound,
      seriesTotalRounds: this.state.settings.seriesTotalRounds,
      seriesCircuits: [...this.seriesCircuits],
      seriesStandings: this.getSortedSeriesStandings(),
      seriesComplete: this.state.seriesComplete,
    };
  }

  private syncPlayersInRaceFlags(): boolean {
    const activePhase = this.state.status === 'countdown' || this.state.status === 'racing';
    let changed = false;
    for (const p of this.state.players.values()) {
      const rt = this.runtimePlayers.get(p.uid);
      const nextInRace = Boolean(
        activePhase &&
          p.connected &&
          rt &&
          !rt.telemetry.finished &&
          !rt.telemetry.retired
      );
      if (p.inRace !== nextInRace) {
        p.inRace = nextInRace;
        changed = true;
      }
    }
    return changed;
  }

  private handleWatchRequest(client: Client) {
    if (this.state.status !== 'countdown' && this.state.status !== 'racing') {
      client.send('room:error', { message: 'No active race is currently running in this room.' });
      return;
    }
    client.send('race:watch', {
      room: this.buildRoomStateSnapshot(),
      gridOrder: this.buildGridOrder(),
    });
  }

  private broadcastRoomState() {
    this.broadcast('room:state', { room: this.buildRoomStateSnapshot() });
  }

  private buildGridOrder(): MultiplayerGridEntry[] {
    const orderedPlayers = Array.from(this.state.players.values()).sort(
      (a, b) => a.gridSlot - b.gridSlot
    );
    const grid: MultiplayerGridEntry[] = [];

    orderedPlayers.forEach((p, idx) => {
      grid.push({
        id: p.uid,
        uid: p.uid,
        name: p.driverName,
        code: p.driverCode,
        number: p.driverNumber,
        teamId: p.teamId,
        isHuman: true,
        startingCompound: p.startingCompound as TireCompound,
        gridSlot: idx + 1,
      });
    });

    if (this.state.settings.fillWithAi) {
      const takenHumanTeams = new Set(orderedPlayers.map((p) => p.teamId));
      const aiPool: Array<{
        id: string;
        name: string;
        code: string;
        number: number;
        team: TeamSpecs;
        skill: number;
      }> = [];

      TEAMS.forEach((team) => {
        team.drivers.forEach((drv, idx) => {
          if (takenHumanTeams.has(team.id) && idx === 1) return;
          aiPool.push({
            id: `ai_${team.id}_${drv.code}`,
            name: drv.name,
            code: drv.code,
            number: drv.number,
            team,
            skill: drv.skill,
          });
        });
      });

      TEAMS.forEach((team) => {
        team.drivers.forEach((drv) => {
          const id = `ai_${team.id}_${drv.code}`;
          if (!aiPool.some((a) => a.id === id)) {
            aiPool.push({
              id,
              name: drv.name,
              code: drv.code,
              number: drv.number,
              team,
              skill: drv.skill,
            });
          }
        });
      });

      while (grid.length < 10 && aiPool.length > 0) {
        const ai = aiPool.shift()!;
        const slotNum = grid.length + 1;
        const compound: TireCompound =
          this.state.weatherPhase === 'heavy_rain'
            ? 'wet'
            : this.state.weatherPhase === 'light_rain'
              ? 'inter'
              : slotNum % 3 === 0
                ? 'soft'
                : 'medium';
        grid.push({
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

    return grid;
  }

  private startRoomRace(client: Client) {
    const uid = this.sessionToUid.get(client.sessionId);
    if (!uid || uid !== this.state.hostUid || this.state.status !== 'lobby') return;

    const connectedNonHost = Array.from(this.state.players.values()).filter(
      (p) => p.connected && p.uid !== this.state.hostUid
    );
    if (connectedNonHost.some((p) => !p.ready)) {
      client.send('room:error', {
        message: 'All connected friends must mark Ready before starting the race.',
      });
      return;
    }

    const circuit = CIRCUITS[this.state.settings.circuitId as CircuitId];
    const spline = buildTrackSpline(circuit);
    this.spline = spline;

    const preset = this.state.settings.weatherPreset as WeatherPreset;
    const initialPhase: WeatherPhase = preset === 'dynamic' ? 'clear' : preset;
    this.state.weatherPhase = initialPhase;
    this.weatherCycleIdx = 0;
    this.weatherCycleTimer = 0;
    this.trackWetness =
      initialPhase === 'heavy_rain' ? 0.92 : initialPhase === 'light_rain' ? 0.45 : 0;
    this.rainIntensity =
      initialPhase === 'heavy_rain' ? 0.95 : initialPhase === 'light_rain' ? 0.42 : 0;

    this.state.status = 'countdown';
    this.countdownTimer = 0;
    this.state.countdownLights = 0;
    this.state.raceElapsed = 0;
    this.physicsAccumSec = 0;
    this.state.fastestLapDriverId = '';
    this.state.fastestLapDriverCode = '';
    this.state.fastestLapTime = 0;
    this.state.resultsJson = '[]';
    this.results = [];
    this.nextFinishOrder = 1;
    this.collisionCooldowns.clear();

    const gridOrder = this.buildGridOrder();
    const totalSamples = spline.samples.length;
    const aiAgents: ServerAiAgent[] = [];

    gridOrder.forEach((entry, idx) => {
      const rowOffsetSamples = -(idx * 3 + 4);
      const sampleIdx = (rowOffsetSamples + totalSamples * 4) % totalSamples;
      const sample = spline.samples[sampleIdx];
      const sideOffset = idx % 2 === 0 ? -2.6 : 2.6;
      const startPos = sample.point.clone().addScaledVector(sample.right, sideOffset);
      const heading = Math.atan2(-sample.tangent.x, -sample.tangent.z);
      const initialProg = sample.t > 0.5 ? sample.t - 1 : sample.t;

      if (entry.isHuman && entry.uid) {
        const p = this.state.players.get(entry.uid);
        const runtime = this.runtimePlayers.get(entry.uid);
        if (p) p.gridSlot = entry.gridSlot;
        if (runtime) {
          runtime.telemetry = makeInitialTelemetryFrame(
            startPos.x,
            startPos.y,
            startPos.z,
            heading,
            entry.startingCompound,
            initialProg
          );
          runtime.lastTelemetryAtMs = Date.now();
          runtime.lastTelemetryAcceptedAtMs = Date.now();
          runtime.lastSeq = 0;
          runtime.gapExtrapolatedSec = 0;
          runtime.maxProgress = initialProg;
          runtime.finishOrder = null;
          runtime.lapStartElapsedSec = 0;
          runtime.completedLaps = 0;
          runtime.minObservedServerLapSec = null;
          runtime.lapCrossedHalfway = false;
          runtime.reconnectedThisLap = false;
        }
      } else {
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
        const pitWindowSpan = Math.max(1, this.state.settings.laps - 2);
        const targetPitLap =
          this.state.settings.laps >= 3
            ? Math.min(Math.max(2, this.state.settings.laps - 1), 2 + (idx % pitWindowSpan))
            : 999;

        aiAgents.push({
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
          finishOrder: null,
          aiLaneOffset: sideOffset,
          aiSteer: 0,
          gridSlotOffset: sideOffset,
          pitting: false,
          pitStops: 0,
          pitStage: 'none',
          pitBoxTimer: 0,
          aiPitTargetLap: targetPitLap,
        });
      }
    });

    this.aiAgents = aiAgents;
    this.syncPlayersInRaceFlags();
    this.broadcast('race:start', {
      room: this.buildRoomStateSnapshot(),
      gridOrder,
    });
    this.broadcastRoomState();

    this.lastTickMs = Date.now();
    this.snapshotAccum = 0;
    this.setSimulationInterval(() => this.stepSimulation(), 20);
  }

  private returnRoomToLobby(client: Client) {
    const uid = this.sessionToUid.get(client.sessionId);
    if (!uid || uid !== this.state.hostUid) return;

    this.setSimulationInterval(undefined);
    this.state.status = 'lobby';
    this.aiAgents = [];
    this.spline = null;
    this.countdownTimer = 0;
    this.state.countdownLights = 0;
    this.state.raceElapsed = 0;
    this.physicsAccumSec = 0;
    this.state.resultsJson = '[]';
    this.results = [];
    this.nextFinishOrder = 1;
    this.collisionCooldowns.clear();

    // Advance multi-race series to the next circuit automatically once a round finishes
    const totalRounds = this.state.settings.seriesTotalRounds;
    if (totalRounds > 1) {
      if (this.state.seriesComplete) {
        this.state.seriesRound = 1;
        this.state.seriesComplete = false;
        this.seriesScoredRound = 0;
        this.seriesStandingsMap.clear();
        this.state.seriesStandingsJson = '[]';
      } else if (this.seriesScoredRound === this.state.seriesRound && this.state.seriesRound < totalRounds) {
        this.state.seriesRound += 1;
        const nextCircuit = this.seriesCircuits[this.state.seriesRound - 1];
        if (nextCircuit && nextCircuit in CIRCUITS) {
          this.state.settings.circuitId = nextCircuit;
          this.state.settings.laps = CIRCUITS[nextCircuit].defaultLaps;
        }
      }
    }

    for (const p of this.state.players.values()) {
      p.ready = p.uid === this.state.hostUid;
      p.inRace = false;
    }

    this.broadcastRoomState();
  }

  private ingestTelemetry(client: Client, frame: ClientTelemetryFrame) {
    if (this.state.status !== 'countdown' && this.state.status !== 'racing') return;
    const uid = this.sessionToUid.get(client.sessionId);
    if (!uid || !frame || typeof frame !== 'object') return;
    const player = this.state.players.get(uid);
    const runtime = this.runtimePlayers.get(uid);
    if (!player || !runtime) return;

    const nowMs = Date.now();
    // Drop out-of-order stale telemetry packets so cars never jump backward on reordered frames
    if (typeof frame.seq === 'number' && Number.isFinite(frame.seq) && frame.seq > 0) {
      if (frame.seq <= runtime.lastSeq) return;
      runtime.lastSeq = Math.round(frame.seq);
    }

    const prev = runtime.telemetry;
    const dtSec = Math.max(0.016, Math.min(2.5, (nowMs - runtime.lastTelemetryAcceptedAtMs) / 1000));

    const cleanNum = (v: unknown, min: number, max: number, fallback: number) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
    };
    const cleanDmg = (v: unknown, fallback = 100) => Math.round(cleanNum(v, 0, 100, fallback));

    // Validate velocity envelope (F1 max speed ~105 m/s; reject impossible rockets)
    let vx = cleanNum(frame.vx, -120, 120, prev.vx);
    let vz = cleanNum(frame.vz, -120, 120, prev.vz);
    const spd = Math.hypot(vx, vz);
    if (spd > 115) {
      const scale = 115 / spd;
      vx *= scale;
      vz *= scale;
    }

    // Validate displacement vs elapsed time (anti-teleportation guard)
    let nextX = cleanNum(frame.x, -5000, 5000, prev.x);
    let nextY = cleanNum(frame.y, -500, 500, prev.y);
    let nextZ = cleanNum(frame.z, -5000, 5000, prev.z);
    if (runtime.lastTelemetryAcceptedAtMs > 0) {
      const dx = nextX - prev.x;
      const dz = nextZ - prev.z;
      const moved = Math.hypot(dx, dz);
      const maxReachable = Math.max(28, 122 * dtSec + 20);
      if (moved > maxReachable) {
        const clampRatio = maxReachable / moved;
        nextX = prev.x + dx * clampRatio;
        nextZ = prev.z + dz * clampRatio;
      }
    }

    // Validate monotonic lap progression (unified 0-indexed scale: (lap - 1) + t)
    const maxLaps = Math.max(1, this.state.settings.laps);
    const rawLap = Math.round(cleanNum(frame.lap, 1, maxLaps, prev.lap));
    const validatedLap = prev.finished
      ? maxLaps
      : rawLap >= prev.lap && rawLap <= prev.lap + 1
        ? Math.min(maxLaps, rawLap)
        : prev.lap;

    const rawProg = cleanNum(frame.totalProgress, -2, maxLaps + 2, prev.totalProgress);
    let validatedProg = prev.finished
      ? Math.max(prev.totalProgress, maxLaps + 0.001)
      : rawProg <= prev.totalProgress + 0.55
        ? rawProg
        : prev.totalProgress + 0.55;

    // Server-enforced finish validation on 0-indexed progress scale:
    // On a 3-lap race, final lap runs from 2.0 to ~2.999 and wraps to ~2.002 on crossing.
    const reachedFinalSector =
      validatedLap >= maxLaps &&
      (runtime.maxProgress >= maxLaps - 0.14 ||
        prev.totalProgress >= maxLaps - 0.14 ||
        rawProg >= maxLaps - 0.08);
    const minPossibleLapSec = this.spline
      ? Math.max(12, Math.floor(this.spline.totalLength / 115))
      : 12;
    const minRaceDurationSec = maxLaps * minPossibleLapSec;
    const canFinish =
      this.state.status === 'racing' &&
      this.state.raceElapsed >= minRaceDurationSec &&
      reachedFinalSector;

    const newlyFinished = !prev.finished && Boolean(frame.finished) && canFinish;
    const isFinished = prev.finished || newlyFinished;
    if (newlyFinished) {
      runtime.finishOrder = this.nextFinishOrder++;
      validatedProg = maxLaps + 0.001;
    } else if (!isFinished) {
      runtime.maxProgress = Math.max(runtime.maxProgress, validatedProg);
    }

    // Track server-side lap transitions & halfway checkpoint so spoofed lap times are rejected
    const currentLapStartProg = validatedLap - 1;
    if (
      validatedProg >= currentLapStartProg + 0.45 &&
      validatedProg <= currentLapStartProg + 0.99
    ) {
      runtime.lapCrossedHalfway = true;
    }
    const crossedNewLap = !prev.finished && (validatedLap > prev.lap || newlyFinished);
    if (crossedNewLap && this.state.status === 'racing') {
      const serverLapElapsed = Math.max(0, this.state.raceElapsed - runtime.lapStartElapsedSec);
      const plausibleLapCrossing =
        serverLapElapsed >= minPossibleLapSec &&
        (runtime.lapCrossedHalfway || reachedFinalSector || newlyFinished);
      if (plausibleLapCrossing) {
        runtime.completedLaps += 1;
        if (!runtime.reconnectedThisLap) {
          runtime.minObservedServerLapSec =
            runtime.minObservedServerLapSec === null
              ? serverLapElapsed
              : Math.min(runtime.minObservedServerLapSec, serverLapElapsed);
        }
      }
      runtime.lapStartElapsedSec = this.state.raceElapsed;
      runtime.lapCrossedHalfway = false;
      runtime.reconnectedThisLap = false;
    }

    const lapTimeFloorSec =
      runtime.minObservedServerLapSec !== null
        ? Math.max(minPossibleLapSec, runtime.minObservedServerLapSec - 8.0)
        : minPossibleLapSec;
    const isPlausibleLapTime = (t: unknown): t is number =>
      typeof t === 'number' &&
      Number.isFinite(t) &&
      runtime.completedLaps >= 1 &&
      t >= lapTimeFloorSec &&
      t <= 3600 &&
      t <= this.state.raceElapsed + 2.0;

    const nextBestLap =
      typeof frame.bestLapTime === 'number' && frame.bestLapTime === prev.bestLapTime
        ? prev.bestLapTime
        : isPlausibleLapTime(frame.bestLapTime)
          ? prev.bestLapTime === null
            ? frame.bestLapTime
            : Math.min(prev.bestLapTime, frame.bestLapTime)
          : prev.bestLapTime;
    const nextLastLap =
      typeof frame.lastLapTime === 'number' && frame.lastLapTime === prev.lastLapTime
        ? prev.lastLapTime
        : isPlausibleLapTime(frame.lastLapTime)
          ? frame.lastLapTime
          : prev.lastLapTime;

    const finishTime = isFinished
      ? prev.finishTime ?? round3(this.state.raceElapsed)
      : null;

    runtime.telemetry = {
      x: round2(nextX),
      y: round2(nextY),
      z: round2(nextZ),
      vx: round2(vx),
      vz: round2(vz),
      heading: round3(cleanNum(frame.heading, -Math.PI * 4, Math.PI * 4, prev.heading)),
      steerAngle: round3(cleanNum(frame.steerAngle, -1, 1, prev.steerAngle)),
      rpm: Math.round(cleanNum(frame.rpm, 0, 16000, prev.rpm)),
      gear: Math.round(cleanNum(frame.gear, -1, 8, prev.gear)),
      drsActive: Boolean(frame.drsActive),
      ersActive: Boolean(frame.ersActive),
      compound: sanitizeCompound(frame.compound),
      lap: validatedLap,
      totalProgress: round3(validatedProg),
      bestLapTime: nextBestLap,
      lastLapTime: nextLastLap,
      pitting: Boolean(frame.pitting),
      pitStops: Math.max(
        prev.pitStops,
        Math.min(20, Math.round(cleanNum(frame.pitStops, 0, 20, prev.pitStops)))
      ),
      retired: this.state.settings.disablePlayerDnf
        ? false
        : prev.retired || Boolean(frame.retired),
      dnfReason: this.state.settings.disablePlayerDnf
        ? null
        : typeof frame.dnfReason === 'string'
          ? frame.dnfReason.slice(0, 60)
          : prev.dnfReason,
      finished: isFinished,
      finishTime,
      finishOrder: runtime.finishOrder,
      damage: {
        frontWingLeft: cleanDmg(frame.damage?.frontWingLeft, prev.damage.frontWingLeft),
        frontWingRight: cleanDmg(frame.damage?.frontWingRight, prev.damage.frontWingRight),
        rearWing: cleanDmg(frame.damage?.rearWing, prev.damage.rearWing),
        floor: cleanDmg(frame.damage?.floor, prev.damage.floor),
        suspension: cleanDmg(frame.damage?.suspension, prev.damage.suspension),
        powerUnit: cleanDmg(frame.damage?.powerUnit, prev.damage.powerUnit),
      },
    };
    runtime.lastTelemetryAtMs = nowMs;
    runtime.lastTelemetryAcceptedAtMs = nowMs;
    runtime.gapExtrapolatedSec = 0;

    if (this.syncPlayersInRaceFlags()) {
      this.broadcastRoomState();
    }

    if (
      nextBestLap !== null &&
      (this.state.fastestLapTime === 0 || nextBestLap < this.state.fastestLapTime)
    ) {
      this.state.fastestLapTime = round3(nextBestLap);
      this.state.fastestLapDriverId = player.uid;
      this.state.fastestLapDriverCode = player.driverCode;
    }
  }

  private stepSimulation() {
    if (this.state.status !== 'countdown' && this.state.status !== 'racing') return;
    const spline = this.spline;
    if (!spline) return;

    const now = Date.now();
    const dt = Math.min(0.05, Math.max(0.005, (now - this.lastTickMs) / 1000));
    this.lastTickMs = now;

    if (this.state.status === 'countdown') {
      this.countdownTimer += dt;
      if (this.countdownTimer < 1.0) this.state.countdownLights = 1;
      else if (this.countdownTimer < 1.9) this.state.countdownLights = 2;
      else if (this.countdownTimer < 2.8) this.state.countdownLights = 3;
      else if (this.countdownTimer < 3.7) this.state.countdownLights = 4;
      else if (this.countdownTimer < 4.7) this.state.countdownLights = 5;
      else {
        this.state.countdownLights = -1;
        this.state.status = 'racing';
      }
    } else if (this.state.status === 'racing') {
      this.state.raceElapsed = round2(this.state.raceElapsed + dt);
      this.updateRoomWeather(dt);

      const subDt = ApexRaceRoom.FIXED_PHYSICS_DT;
      this.physicsAccumSec = Math.min(0.05, this.physicsAccumSec + dt);
      const subSteps = Math.min(6, Math.floor(this.physicsAccumSec / subDt));
      this.physicsAccumSec -= subSteps * subDt;

      for (let s = 0; s < subSteps; s++) {
        // Rebuild reusable rivals list once per substep (zero per-car array allocations)
        let rIdx = 0;
        const pushRival = (
          id: string,
          x: number,
          z: number,
          vx: number,
          vz: number,
          retired: boolean
        ) => {
          const slot = this.serverAiRivalsPool[rIdx];
          if (slot) {
            slot.id = id;
            slot.x = x;
            slot.z = z;
            slot.vx = vx;
            slot.vz = vz;
            slot.retired = retired;
          } else {
            this.serverAiRivalsPool.push({ id, x, z, vx, vz, retired });
          }
          rIdx += 1;
        };
        for (const p of this.state.players.values()) {
          if (!p.connected) continue;
          const rt = this.runtimePlayers.get(p.uid);
          if (rt && !rt.telemetry.pitting) {
            pushRival(
              p.uid,
              rt.telemetry.x,
              rt.telemetry.z,
              rt.telemetry.vx,
              rt.telemetry.vz,
              rt.telemetry.retired
            );
          }
        }
        for (const other of this.aiAgents) {
          if (!other.car.inPitLane) {
            pushRival(
              other.id,
              other.car.position.x,
              other.car.position.z,
              other.car.velocity.x,
              other.car.velocity.z,
              other.car.retired
            );
          }
        }
        this.serverAiRivalsCount = rIdx;

        for (const agent of this.aiAgents) {
          const pInputs = this.computeServerAiInputs(agent, subDt);
          stepVehiclePhysics(
            agent.car,
            pInputs,
            spline,
            agent.team,
            NEUTRAL_UPGRADES,
            DEFAULT_ASSISTS,
            this.trackWetness,
            false,
            agent.pitStage !== 'none',
            subDt
          );
        }
      }

      // Gently advance human telemetry during brief gaps (<140ms) so snapshots stay monotonic
      // instead of broadcasting frozen duplicate positions with non-zero velocity
      for (const p of this.state.players.values()) {
        if (!p.connected) continue;
        const rt = this.runtimePlayers.get(p.uid);
        if (!rt) continue;
        const t = rt.telemetry;
        if (t.finished || t.retired || t.pitting) continue;
        const gapMs = now - rt.lastTelemetryAcceptedAtMs;
        if (gapMs > 32 && rt.gapExtrapolatedSec < 0.14) {
          const stepSec = Math.min(dt, 0.14 - rt.gapExtrapolatedSec);
          const spd = Math.hypot(t.vx, t.vz);
          if (spd > 0.5 && stepSec > 0) {
            const damp = gapMs > 90 ? 0.94 : 1.0;
            t.x = round2(t.x + t.vx * stepSec * damp);
            t.z = round2(t.z + t.vz * stepSec * damp);
            rt.gapExtrapolatedSec += stepSec;
          }
        }
      }

      // Resolve room collisions once per server tick (prevents double-counted impulse bounces)
      this.resolveRoomCollisions(now);

      for (const agent of this.aiAgents) {
        this.updateAiLapProgress(agent);
      }

      const connectedPlayers = Array.from(this.state.players.values()).filter((p) => p.connected);
      if (
        connectedPlayers.length > 0 &&
        connectedPlayers.every((p) => {
          const rt = this.runtimePlayers.get(p.uid);
          return Boolean(rt && (rt.telemetry.finished || rt.telemetry.retired));
        })
      ) {
        this.state.status = 'finished';
        this.syncPlayersInRaceFlags();
        const standings = this.computeRoomStandings();
        this.results = standings;
        this.state.resultsJson = JSON.stringify(standings);
        this.awardSeriesPointsForFinish(standings);
        this.broadcast('race:finished', {
          results: standings,
          fastestLapDriverId: this.state.fastestLapDriverId || null,
          fastestLapDriverCode: this.state.fastestLapDriverCode || null,
          fastestLapTime: this.state.fastestLapTime > 0 ? this.state.fastestLapTime : null,
        });
        this.broadcastRoomState();
        this.setSimulationInterval(undefined);
        return;
      }
    }

    this.snapshotAccum += dt;
    if (this.snapshotAccum >= 0.04) {
      this.snapshotAccum = Math.min(this.snapshotAccum - 0.04, 0.04);
      this.broadcastRaceSnapshot(now);
    }
  }

  private updateRoomWeather(dt: number) {
    if (this.state.settings.weatherPreset === 'dynamic') {
      this.weatherCycleTimer += dt;
      if (this.weatherCycleTimer > 38) {
        this.weatherCycleTimer = 0;
        this.weatherCycleIdx = (this.weatherCycleIdx + 1) % WEATHER_CYCLE.length;
        this.state.weatherPhase = WEATHER_CYCLE[this.weatherCycleIdx];
      }
    } else {
      this.state.weatherPhase = this.state.settings.weatherPreset;
    }

    const phase = this.state.weatherPhase as WeatherPhase;
    const targetWet = phase === 'heavy_rain' ? 0.94 : phase === 'light_rain' ? 0.48 : 0;
    const targetRain = phase === 'heavy_rain' ? 0.95 : phase === 'light_rain' ? 0.45 : 0;

    this.trackWetness = THREE.MathUtils.damp(
      this.trackWetness,
      targetWet,
      targetWet > this.trackWetness ? 0.14 : 0.07,
      dt
    );
    this.rainIntensity = THREE.MathUtils.damp(this.rainIntensity, targetRain, 0.35, dt);
  }

  private updateAiLapProgress(agent: ServerAiAgent) {
    const spline = this.spline;
    if (!spline || agent.car.retired) return;

    const sample = spline.samples[agent.car.lastSampleIdx];
    const t = sample.t;
    const prevT = agent.lastT;

    if (!agent.startedRaceLine) {
      if (prevT > 0.78 && t < 0.22) {
        agent.startedRaceLine = true;
        agent.lap = 1;
        agent.currentLapStartTime = this.state.raceElapsed;
        // Unified 0-indexed progress scale: (lap - 1) + t
        agent.totalProgress = t;
      } else {
        agent.totalProgress = t > 0.5 ? t - 1 : t;
      }
      agent.lastT = t;
      return;
    }

    if (prevT > 0.78 && t < 0.22) {
      const lapTime = this.state.raceElapsed - agent.currentLapStartTime;
      if (lapTime > 12) {
        agent.lastLapTime = lapTime;
        if (agent.bestLapTime === null || lapTime < agent.bestLapTime) {
          agent.bestLapTime = lapTime;
          if (this.state.fastestLapTime === 0 || lapTime < this.state.fastestLapTime) {
            this.state.fastestLapTime = round3(lapTime);
            this.state.fastestLapDriverId = agent.id;
            this.state.fastestLapDriverCode = agent.code;
          }
        }
      }
      agent.currentLapStartTime = this.state.raceElapsed;
      agent.lap += 1;

      if (!agent.finished && agent.lap > this.state.settings.laps) {
        agent.finished = true;
        agent.finishTime = round3(this.state.raceElapsed);
        agent.finishOrder = this.nextFinishOrder++;
        agent.lap = this.state.settings.laps;
        agent.totalProgress = this.state.settings.laps + 0.001 + Math.min(0.9, t);
        agent.lastT = t;
        return;
      }
    }

    agent.lastT = t;
    if (!agent.finished) {
      // Unified 0-indexed progress scale: (lap - 1) + t
      agent.totalProgress = agent.lap - 1 + t;
    }
  }

  private computeAiCornerLimitMs(
    agent: ServerAiAgent,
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

    const tireMetrics = computeTireWeatherGripMetrics(
      agent.car.tires.compound,
      agent.car.tires.wear,
      agent.car.tires.temp,
      this.trackWetness,
      agent.car.velocity.length() * 3.6
    );
    const aeroFactor =
      agent.team.baseAero * agent.team.baseChassis * frontAeroDmg * rearAeroDmg * floorAeroDmg;
    const wetCaution = 1 - this.trackWetness * 0.16;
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

  private computeServerAiInputs(agent: ServerAiAgent, dt: number): PhysicsInputs {
    const spline = this.spline!;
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

    const rivals = this.serverAiRivalsPool;
    const rivalsCount = this.serverAiRivalsCount;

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

    for (let rIdx = 0; rIdx < rivalsCount; rIdx++) {
      const r = rivals[rIdx];
      if (r.id === agent.id) continue;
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

    const spec = TIRE_COMPOUND_SPECS[car.tires.compound];
    const compGrip = THREE.MathUtils.lerp(spec.dryGrip, spec.wetGrip, this.trackWetness);
    const wearGrip = car.tires.wear < 72 ? 1 - (car.tires.wear / 100) * 0.14 : 0.74;
    const brakeDecelCap =
      26.8 *
      compGrip *
      wearGrip *
      (1 - this.trackWetness * 0.18) *
      Math.min(frontAeroDmg, suspDmg);

    let targetSpeedMs = this.computeAiCornerLimitMs(
      agent,
      curSample.curvature,
      sampleDist,
      curSample.bankAngle
    );
    for (let k = 1; k <= 44; k++) {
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
          (0.28 + this.trackWetness * 0.25 + (1 - car.damage.rearWing / 100) * 0.2);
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

  private resolveRoomCollisions(nowMs: number) {
    type SimBody = {
      id: string;
      humanSessionId?: string;
      ai?: ServerAiAgent;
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
    for (const p of this.state.players.values()) {
      if (!p.connected) continue;
      const rt = this.runtimePlayers.get(p.uid);
      if (!rt) continue;
      bodies.push({
        id: p.uid,
        humanSessionId: rt.sessionId,
        x: rt.telemetry.x,
        z: rt.telemetry.z,
        vx: rt.telemetry.vx,
        vz: rt.telemetry.vz,
        heading: rt.telemetry.heading,
        massKg: 798,
        inPit: rt.telemetry.pitting,
        finished: rt.telemetry.finished,
      });
    }
    for (const ai of this.aiAgents) {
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

    const minDist = 2.42;
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        const a = bodies[i];
        const b = bodies[j];
        if (a.inPit || b.inPit || a.finished || b.finished) continue;

        // Skip collisions involving human cars whose telemetry stream is temporarily stale (>450ms)
        if (a.humanSessionId) {
          const rtA = this.runtimePlayers.get(a.id);
          if (!rtA || nowMs - rtA.lastTelemetryAcceptedAtMs > 450) continue;
        }
        if (b.humanSessionId) {
          const rtB = this.runtimePlayers.get(b.id);
          if (!rtB || nowMs - rtB.lastTelemetryAcceptedAtMs > 450) continue;
        }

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
        // Higher closing-speed deadzone avoids ghost-bouncing during close side-by-side racing
        if (relVn >= -1.1) continue;

        const pairKey = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
        const lastHit = this.collisionCooldowns.get(pairKey) ?? 0;
        if (nowMs - lastHit < 380) continue;
        this.collisionCooldowns.set(pairKey, nowMs);

        const invMassSum = 1 / a.massKg + 1 / b.massKg;
        const restitution = 0.22;
        const jNormal = (-(1 + restitution) * relVn) / invMassSum;

        const tx = -nz;
        const tz = nx;
        const relVt = relVx * tx + relVz * tz;
        const jTang = THREE.MathUtils.clamp(-relVt / invMassSum, -jNormal * 0.18, jNormal * 0.18);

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
          (rAz * -jVecX - rAx * -jVecZ) / (a.massKg * 1.65),
          -0.85,
          0.85
        );
        const dRollA = THREE.MathUtils.clamp(localSideA * (jNormal / a.massKg) * 0.003, -0.04, 0.04);

        const rBx = -localFrontB * 2.05 * fwdBx - localSideB * 0.9 * rightBx;
        const rBz = -localFrontB * 2.05 * fwdBz - localSideB * 0.9 * rightBz;
        const dAngB = THREE.MathUtils.clamp(
          (rBz * jVecX - rBx * jVecZ) / (b.massKg * 1.65),
          -0.85,
          0.85
        );
        const dRollB = THREE.MathUtils.clamp(localSideB * (jNormal / b.massKg) * 0.003, -0.04, 0.04);

        const impactMag = Math.abs(relVn);
        const midX = (a.x + b.x) * 0.5;
        const midZ = (a.z + b.z) * 0.5;

        const maxDv = 9.0;
        const clampDv = (val: number) => THREE.MathUtils.clamp(val, -maxDv, maxDv);

        if (a.ai) {
          const overlap = Math.min(0.6, minDist - dist);
          a.ai.car.position.x -= nx * overlap * 0.5;
          a.ai.car.position.z -= nz * overlap * 0.5;
          a.ai.car.velocity.x += clampDv(-jVecX / a.massKg);
          a.ai.car.velocity.z += clampDv(-jVecZ / a.massKg);
          a.ai.car.angularVel = THREE.MathUtils.clamp(a.ai.car.angularVel + dAngA, -1.6, 1.6);
          a.ai.car.suspensionRoll = THREE.MathUtils.clamp(
            a.ai.car.suspensionRoll + dRollA,
            -0.08,
            0.08
          );
          if (impactMag > 5.8) {
            applyCollisionDamage(a.ai.car, impactMag, localFrontA, localSideA);
          }
        } else if (a.humanSessionId) {
          const client = this.clients.find((c) => c.sessionId === a.humanSessionId);
          client?.send('race:collision', {
            event: {
              targetUid: a.id,
              dvx: round2(clampDv(-jVecX / a.massKg)),
              dvz: round2(clampDv(-jVecZ / a.massKg)),
              dAngVel: round3(dAngA),
              dRoll: round3(dRollA),
              impactMag: round2(impactMag),
              localFront: round2(localFrontA),
              localSide: round2(localSideA),
              posX: round2(midX),
              posZ: round2(midZ),
            },
          });
        }

        if (b.ai) {
          const overlap = Math.min(0.6, minDist - dist);
          b.ai.car.position.x += nx * overlap * 0.5;
          b.ai.car.position.z += nz * overlap * 0.5;
          b.ai.car.velocity.x += clampDv(jVecX / b.massKg);
          b.ai.car.velocity.z += clampDv(jVecZ / b.massKg);
          b.ai.car.angularVel = THREE.MathUtils.clamp(b.ai.car.angularVel + dAngB, -1.6, 1.6);
          b.ai.car.suspensionRoll = THREE.MathUtils.clamp(
            b.ai.car.suspensionRoll + dRollB,
            -0.08,
            0.08
          );
          if (impactMag > 5.8) {
            applyCollisionDamage(b.ai.car, impactMag, localFrontB, localSideB);
          }
        } else if (b.humanSessionId) {
          const client = this.clients.find((c) => c.sessionId === b.humanSessionId);
          client?.send('race:collision', {
            event: {
              targetUid: b.id,
              dvx: round2(clampDv(jVecX / b.massKg)),
              dvz: round2(clampDv(jVecZ / b.massKg)),
              dAngVel: round3(dAngB),
              dRoll: round3(dRollB),
              impactMag: round2(impactMag),
              localFront: round2(localFrontB),
              localSide: round2(localSideB),
              posX: round2(midX),
              posZ: round2(midZ),
            },
          });
        }
      }
    }
  }

  private computeRoomStandings(): MultiplayerStandingEntry[] {
    const entries: Omit<MultiplayerStandingEntry, 'position' | 'gapSec'>[] = [];

    for (const p of this.state.players.values()) {
      const rt = this.runtimePlayers.get(p.uid);
      if (!rt) continue;
      const team = TEAMS.find((t) => t.id === p.teamId) ?? TEAMS[0];
      entries.push({
        id: p.uid,
        uid: p.uid,
        name: p.driverName,
        code: p.driverCode,
        teamColor: team.primaryColor,
        lap: rt.telemetry.lap,
        progress: rt.telemetry.totalProgress,
        bestLap: rt.telemetry.bestLapTime,
        isHuman: true,
        pitting: rt.telemetry.pitting,
        pitStops: rt.telemetry.pitStops,
        retired: rt.telemetry.retired,
        dnfReason: rt.telemetry.dnfReason,
        finished: rt.telemetry.finished,
        finishTime: rt.telemetry.finishTime,
        finishOrder: rt.finishOrder,
      });
    }

    for (const ai of this.aiAgents) {
      entries.push({
        id: ai.id,
        name: ai.name,
        code: ai.code,
        teamColor: ai.team.primaryColor,
        lap: ai.lap,
        progress: ai.totalProgress,
        bestLap: ai.bestLapTime,
        isHuman: false,
        pitting: ai.pitting,
        pitStops: ai.pitStops,
        retired: ai.car.retired,
        dnfReason: ai.car.dnfReason,
        finished: ai.finished,
        finishTime: ai.finishTime,
        finishOrder: ai.finishOrder,
      });
    }

    entries.sort((a, b) => {
      if (a.finished && b.finished) {
        const oa = a.finishOrder ?? Number.MAX_SAFE_INTEGER;
        const ob = b.finishOrder ?? Number.MAX_SAFE_INTEGER;
        if (oa !== ob) return oa - ob;
        return (a.finishTime ?? 9999) - (b.finishTime ?? 9999);
      }
      if (a.finished) return -1;
      if (b.finished) return 1;
      if (a.retired && !b.retired) return 1;
      if (!a.retired && b.retired) return -1;
      return b.progress - a.progress;
    });

    const leader = entries[0];
    const lapRef = CIRCUITS[this.state.settings.circuitId as CircuitId].targetLapTimeSec;
    const maxLaps = Math.max(1, this.state.settings.laps);

    return entries.map((e, idx) => {
      let gapSec = 0;
      if (idx > 0 && leader) {
        if (e.finished && leader.finishTime !== null && e.finishTime !== null) {
          gapSec = Math.max(0, e.finishTime - leader.finishTime);
        } else {
          const refProg = leader.finished ? Math.min(leader.progress, maxLaps) : leader.progress;
          gapSec = Math.max(0, (refProg - Math.min(e.progress, maxLaps)) * lapRef);
        }
      }
      return {
        ...e,
        position: idx + 1,
        gapSec: round2(gapSec),
      };
    });
  }

  private broadcastRaceSnapshot(serverTimeMs: number) {
    const cars: MultiplayerCarNetState[] = [];

    for (const p of this.state.players.values()) {
      const rt = this.runtimePlayers.get(p.uid);
      if (!rt) continue;
      cars.push({
        id: p.uid,
        uid: p.uid,
        name: p.driverName,
        code: p.driverCode,
        number: p.driverNumber,
        teamId: p.teamId,
        isHuman: true,
        ...rt.telemetry,
        sampleTimeMs: serverTimeMs,
      });
    }

    for (const ai of this.aiAgents) {
      cars.push({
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
        finishOrder: ai.finishOrder,
        sampleTimeMs: serverTimeMs,
        damage: {
          frontWingLeft: Math.round(ai.car.damage.frontWingLeft),
          frontWingRight: Math.round(ai.car.damage.frontWingRight),
          rearWing: Math.round(ai.car.damage.rearWing),
          floor: Math.round(ai.car.damage.floor),
          suspension: Math.round(ai.car.damage.suspension),
          powerUnit: Math.round(ai.car.damage.powerUnit),
        },
      });
    }

    const standings = this.computeRoomStandings();
    const nextPhase =
      this.state.settings.weatherPreset === 'dynamic'
        ? WEATHER_CYCLE[(this.weatherCycleIdx + 1) % WEATHER_CYCLE.length]
        : null;
    const weatherCountdownSec =
      this.state.settings.weatherPreset === 'dynamic'
        ? Math.max(0, 38 - this.weatherCycleTimer)
        : 0;

    this.broadcast('race:snapshot', {
      type: 'race:snapshot',
      serverTimeMs,
      raceElapsed: this.state.raceElapsed,
      countdownLights: this.state.countdownLights,
      phase:
        this.state.status === 'finished'
          ? 'finished'
          : this.state.status === 'countdown'
            ? 'countdown'
            : 'racing',
      weatherPhase: this.state.weatherPhase as WeatherPhase,
      nextWeatherPhase: nextPhase,
      weatherCountdownSec: round2(weatherCountdownSec),
      trackWetness: round3(this.trackWetness),
      rainIntensity: round3(this.rainIntensity),
      cars,
      standings,
      fastestLapDriverId: this.state.fastestLapDriverId || null,
      fastestLapDriverCode: this.state.fastestLapDriverCode || null,
      fastestLapTime: this.state.fastestLapTime > 0 ? this.state.fastestLapTime : null,
    });
  }
}

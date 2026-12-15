import * as THREE from 'three';
import type { WebSocket } from 'ws';
import type {
  CircuitId,
  DamageState,
  TeamSpecs,
  TireCompound,
  WeatherPhase,
  WeatherPreset,
} from '../src/types/game.ts';
import { CIRCUITS, TEAMS, TIRE_COMPOUND_SPECS } from '../src/data/teamsAndCircuits.ts';
import {
  applyCollisionDamage,
  createInitialCarState,
  stepVehiclePhysics,
  type CarDynamicState,
  type PhysicsInputs,
  type UpgradeMultipliers,
} from '../src/engine/physics.ts';
import { buildTrackSpline, type TrackSplineData } from '../src/engine/trackSpline.ts';
import type {
  ClientTelemetryFrame,
  MultiplayerCarNetState,
  MultiplayerClientMessage,
  MultiplayerGridEntry,
  MultiplayerLobbyPlayer,
  MultiplayerRoomSettings,
  MultiplayerRoomState,
  MultiplayerServerMessage,
  MultiplayerStandingEntry,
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

export interface AuthedClient {
  ws: WebSocket;
  uid: string;
  driverName: string;
  driverCode: string;
  driverNumber: number;
  friendCode: string;
  teamId: string;
  roomCode: string | null;
}

interface ServerPlayer {
  uid: string;
  driverName: string;
  driverCode: string;
  driverNumber: number;
  friendCode: string;
  teamId: string;
  startingCompound: TireCompound;
  ready: boolean;
  connected: boolean;
  gridSlot: number;
  ws: WebSocket | null;
  disconnectTimer: ReturnType<typeof setTimeout> | null;
  telemetry: ClientTelemetryFrame;
  lastTelemetryAt: number;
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
  aiLaneOffset: number;
  aiSteer: number;
  gridSlotOffset: number;
  pitting: boolean;
  pitStops: number;
  pitStage: 'none' | 'entry' | 'box' | 'exit';
  pitBoxTimer: number;
  aiPitTargetLap: number;
}

interface ServerRoom {
  roomCode: string;
  hostUid: string;
  status: 'lobby' | 'countdown' | 'racing' | 'finished';
  settings: MultiplayerRoomSettings;
  players: Map<string, ServerPlayer>;
  aiAgents: ServerAiAgent[];
  spline: TrackSplineData | null;
  simTimer: ReturnType<typeof setInterval> | null;
  lastTickMs: number;
  snapshotAccum: number;
  countdownTimer: number;
  countdownLights: number;
  raceElapsed: number;
  weatherPhase: WeatherPhase;
  weatherCycleIdx: number;
  weatherCycleTimer: number;
  trackWetness: number;
  rainIntensity: number;
  fastestLapDriverId: string | null;
  fastestLapDriverCode: string | null;
  fastestLapTime: number | null;
  results: MultiplayerStandingEntry[];
  collisionCooldowns: Map<string, number>;
}

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();

function clampString(val: unknown, maxLen: number, fallback: string): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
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
    damage: makeDefaultDamage(),
  };
}

function sendMsg(ws: WebSocket | null, msg: MultiplayerServerMessage) {
  if (!ws || ws.readyState !== 1) return;
  try {
    ws.send(JSON.stringify(msg));
  } catch {
    // Ignore closed socket writes
  }
}

export class MultiplayerRoomManager {
  private rooms = new Map<string, ServerRoom>();
  private clients = new Map<WebSocket, AuthedClient>();

  public registerClient(client: AuthedClient) {
    this.clients.set(client.ws, client);
  }

  public getClient(ws: WebSocket): AuthedClient | undefined {
    return this.clients.get(ws);
  }

  public handleDisconnect(ws: WebSocket) {
    const client = this.clients.get(ws);
    if (!client) return;
    this.clients.delete(ws);

    if (!client.roomCode) return;
    const room = this.rooms.get(client.roomCode);
    if (!room) return;

    const player = room.players.get(client.uid);
    if (!player || player.ws !== ws) return;

    player.connected = false;
    player.ws = null;
    this.broadcastRoomState(room);

    // Give disconnected friends 20s to reconnect before removing them from the room
    player.disconnectTimer = setTimeout(() => {
      const activeRoom = this.rooms.get(room.roomCode);
      if (!activeRoom) return;
      const p = activeRoom.players.get(client.uid);
      if (!p || p.connected) return;
      this.removePlayerFromRoom(activeRoom, client.uid);
    }, 20000);
  }

  public handleMessage(ws: WebSocket, msg: MultiplayerClientMessage) {
    const client = this.clients.get(ws);
    if (!client) {
      sendMsg(ws, { type: 'auth:error', message: 'Authenticate before sending room messages.' });
      return;
    }

    switch (msg.type) {
      case 'ping':
        sendMsg(ws, { type: 'pong', ts: msg.ts, serverTime: Date.now() });
        return;

      case 'room:create':
        this.createRoom(client, msg.settings, msg.startingCompound);
        return;

      case 'room:join':
        this.joinRoom(client, msg.roomCode, msg.startingCompound);
        return;

      case 'room:leave':
        this.leaveCurrentRoom(client);
        sendMsg(ws, { type: 'room:left' });
        return;

      case 'room:update_settings':
        this.updateRoomSettings(client, msg.settings);
        return;

      case 'room:update_player':
        this.updatePlayerOptions(client, msg);
        return;

      case 'room:start':
        this.startRoomRace(client);
        return;

      case 'room:return_lobby':
        this.returnRoomToLobby(client);
        return;

      case 'race:telemetry':
        this.ingestTelemetry(client, msg.frame);
        return;

      case 'voice:signal':
        this.relayVoiceSignal(client, msg.targetUid, msg.payload);
        return;
    }
  }

  private relayVoiceSignal(
    client: AuthedClient,
    targetUid: unknown,
    rawPayload: unknown
  ) {
    if (!client.roomCode || typeof targetUid !== 'string' || !targetUid || targetUid === client.uid) {
      return;
    }
    const room = this.rooms.get(client.roomCode);
    if (!room || !room.players.has(client.uid)) return;
    const targetPlayer = room.players.get(targetUid);
    if (!targetPlayer || !targetPlayer.connected || !targetPlayer.ws) return;
    if (!rawPayload || typeof rawPayload !== 'object') return;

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
    } else if (p.kind === 'mic_state') {
      sanitized = { kind: 'mic_state', micActive: Boolean(p.micActive) };
    }

    if (!sanitized) return;
    sendMsg(targetPlayer.ws, {
      type: 'voice:signal',
      fromUid: client.uid,
      payload: sanitized,
    });
  }

  private generateRoomCode(): string {
    for (let attempt = 0; attempt < 40; attempt++) {
      let code = '';
      for (let i = 0; i < 6; i++) {
        code += ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return `GP${Math.floor(1000 + Math.random() * 8999)}`;
  }

  private createRoom(
    client: AuthedClient,
    settingsPatch?: Partial<MultiplayerRoomSettings>,
    startingCompound?: TireCompound
  ) {
    this.leaveCurrentRoom(client);

    const roomCode = this.generateRoomCode();
    const circuitId = sanitizeCircuitId(settingsPatch?.circuitId ?? 'spa');
    const defaultLaps = CIRCUITS[circuitId].defaultLaps;
    const rawLaps = settingsPatch?.laps ?? defaultLaps;
    const laps = Math.max(1, Math.min(10, Math.round(Number(rawLaps) || defaultLaps)));

    const room: ServerRoom = {
      roomCode,
      hostUid: client.uid,
      status: 'lobby',
      settings: {
        circuitId,
        laps,
        weatherPreset: sanitizeWeatherPreset(settingsPatch?.weatherPreset ?? 'dynamic'),
        fillWithAi: settingsPatch?.fillWithAi !== undefined ? Boolean(settingsPatch.fillWithAi) : true,
      },
      players: new Map(),
      aiAgents: [],
      spline: null,
      simTimer: null,
      lastTickMs: 0,
      snapshotAccum: 0,
      countdownTimer: 0,
      countdownLights: 0,
      raceElapsed: 0,
      weatherPhase: 'clear',
      weatherCycleIdx: 0,
      weatherCycleTimer: 0,
      trackWetness: 0,
      rainIntensity: 0,
      fastestLapDriverId: null,
      fastestLapDriverCode: null,
      fastestLapTime: null,
      results: [],
      collisionCooldowns: new Map(),
    };

    const player: ServerPlayer = {
      uid: client.uid,
      driverName: client.driverName,
      driverCode: client.driverCode,
      driverNumber: client.driverNumber,
      friendCode: client.friendCode,
      teamId: client.teamId,
      startingCompound: sanitizeCompound(startingCompound),
      ready: true,
      connected: true,
      gridSlot: 1,
      ws: client.ws,
      disconnectTimer: null,
      telemetry: makeInitialTelemetryFrame(0, 0, 0, 0, sanitizeCompound(startingCompound), -0.05),
      lastTelemetryAt: 0,
    };

    room.players.set(client.uid, player);
    this.rooms.set(roomCode, room);
    client.roomCode = roomCode;
    this.broadcastRoomState(room);
  }

  private joinRoom(client: AuthedClient, rawRoomCode: string, startingCompound?: TireCompound) {
    const code = (rawRoomCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 6) {
      sendMsg(client.ws, { type: 'room:error', message: 'Enter a valid 6-character Room Code.' });
      return;
    }

    const room = this.rooms.get(code);
    if (!room) {
      sendMsg(client.ws, { type: 'room:error', message: `Room ${code} was not found or has ended.` });
      return;
    }

    // Reconnect existing player in room (lobby or mid-race)
    const existingPlayer = room.players.get(client.uid);
    if (existingPlayer) {
      if (existingPlayer.disconnectTimer) {
        clearTimeout(existingPlayer.disconnectTimer);
        existingPlayer.disconnectTimer = null;
      }
      if (client.roomCode && client.roomCode !== code) {
        this.leaveCurrentRoom(client);
      }
      existingPlayer.connected = true;
      existingPlayer.ws = client.ws;
      client.roomCode = code;
      this.broadcastRoomState(room);

      if (room.status === 'countdown' || room.status === 'racing') {
        sendMsg(client.ws, {
          type: 'race:start',
          payload: this.buildRaceLaunchPayload(room),
        });
      }
      return;
    }

    if (room.status !== 'lobby') {
      sendMsg(client.ws, {
        type: 'room:error',
        message: 'Race is already underway. Ask the host to return to the lobby for the next race.',
      });
      return;
    }

    if (room.players.size >= 10) {
      sendMsg(client.ws, { type: 'room:error', message: 'This room is full (10/10 drivers).' });
      return;
    }

    this.leaveCurrentRoom(client);

    const assignedSlot = room.players.size + 1;
    const player: ServerPlayer = {
      uid: client.uid,
      driverName: client.driverName,
      driverCode: client.driverCode,
      driverNumber: client.driverNumber,
      friendCode: client.friendCode,
      teamId: client.teamId,
      startingCompound: sanitizeCompound(startingCompound),
      ready: false,
      connected: true,
      gridSlot: assignedSlot,
      ws: client.ws,
      disconnectTimer: null,
      telemetry: makeInitialTelemetryFrame(0, 0, 0, 0, sanitizeCompound(startingCompound), -0.05),
      lastTelemetryAt: 0,
    };

    room.players.set(client.uid, player);
    client.roomCode = code;
    this.broadcastRoomState(room);
  }

  private leaveCurrentRoom(client: AuthedClient) {
    if (!client.roomCode) return;
    const room = this.rooms.get(client.roomCode);
    client.roomCode = null;
    if (!room) return;
    this.removePlayerFromRoom(room, client.uid);
  }

  private removePlayerFromRoom(room: ServerRoom, uid: string) {
    const player = room.players.get(uid);
    if (!player) return;
    if (player.disconnectTimer) {
      clearTimeout(player.disconnectTimer);
      player.disconnectTimer = null;
    }
    room.players.delete(uid);

    if (room.players.size === 0) {
      if (room.simTimer) {
        clearInterval(room.simTimer);
        room.simTimer = null;
      }
      this.rooms.delete(room.roomCode);
      return;
    }

    // Reassign grid slots sequentially and promote host if needed
    let slot = 1;
    for (const p of room.players.values()) {
      p.gridSlot = slot++;
    }
    if (room.hostUid === uid) {
      const nextHost =
        Array.from(room.players.values()).find((p) => p.connected) ??
        Array.from(room.players.values())[0];
      if (nextHost) {
        room.hostUid = nextHost.uid;
        nextHost.ready = true;
      }
    }

    this.broadcastRoomState(room);
  }

  private updateRoomSettings(client: AuthedClient, patch: Partial<MultiplayerRoomSettings>) {
    if (!client.roomCode) return;
    const room = this.rooms.get(client.roomCode);
    if (!room || room.hostUid !== client.uid || room.status !== 'lobby') return;

    if (patch.circuitId !== undefined) {
      room.settings.circuitId = sanitizeCircuitId(patch.circuitId);
      if (patch.laps === undefined) {
        room.settings.laps = CIRCUITS[room.settings.circuitId].defaultLaps;
      }
    }
    if (patch.laps !== undefined) {
      const n = Number(patch.laps);
      if (Number.isFinite(n)) {
        room.settings.laps = Math.max(1, Math.min(10, Math.round(n)));
      }
    }
    if (patch.weatherPreset !== undefined) {
      room.settings.weatherPreset = sanitizeWeatherPreset(patch.weatherPreset);
    }
    if (patch.fillWithAi !== undefined) {
      room.settings.fillWithAi = Boolean(patch.fillWithAi);
    }

    this.broadcastRoomState(room);
  }

  private updatePlayerOptions(
    client: AuthedClient,
    msg: Extract<MultiplayerClientMessage, { type: 'room:update_player' }>
  ) {
    if (!client.roomCode) return;
    const room = this.rooms.get(client.roomCode);
    if (!room || room.status !== 'lobby') return;
    const player = room.players.get(client.uid);
    if (!player) return;

    if (msg.teamId !== undefined) {
      player.teamId = sanitizeTeamId(msg.teamId);
      client.teamId = player.teamId;
    }
    if (msg.startingCompound !== undefined) {
      player.startingCompound = sanitizeCompound(msg.startingCompound);
    }
    if (msg.driverName !== undefined) {
      player.driverName = clampString(msg.driverName, 32, player.driverName);
      client.driverName = player.driverName;
    }
    if (msg.driverCode !== undefined) {
      player.driverCode = sanitizeCode(msg.driverCode, player.driverCode);
      client.driverCode = player.driverCode;
    }
    if (msg.driverNumber !== undefined) {
      player.driverNumber = sanitizeNum(msg.driverNumber, player.driverNumber);
      client.driverNumber = player.driverNumber;
    }
    if (msg.ready !== undefined) {
      player.ready = Boolean(msg.ready);
    }

    this.broadcastRoomState(room);
  }

  private buildRoomStateSnapshot(room: ServerRoom): MultiplayerRoomState {
    const players: MultiplayerLobbyPlayer[] = Array.from(room.players.values())
      .sort((a, b) => a.gridSlot - b.gridSlot)
      .map((p) => ({
        uid: p.uid,
        driverName: p.driverName,
        driverCode: p.driverCode,
        driverNumber: p.driverNumber,
        friendCode: p.friendCode,
        teamId: p.teamId,
        startingCompound: p.startingCompound,
        ready: p.ready,
        connected: p.connected,
        gridSlot: p.gridSlot,
        isHost: p.uid === room.hostUid,
      }));

    return {
      roomCode: room.roomCode,
      hostUid: room.hostUid,
      status: room.status,
      settings: { ...room.settings },
      players,
      countdownLights: room.countdownLights,
      weatherPhase: room.weatherPhase,
      raceElapsed: room.raceElapsed,
      fastestLapDriverId: room.fastestLapDriverId,
      fastestLapDriverCode: room.fastestLapDriverCode,
      fastestLapTime: room.fastestLapTime,
      results: room.results,
    };
  }

  private broadcastRoomState(room: ServerRoom) {
    const msg: MultiplayerServerMessage = {
      type: 'room:state',
      room: this.buildRoomStateSnapshot(room),
    };
    for (const p of room.players.values()) {
      sendMsg(p.ws, msg);
    }
  }

  private broadcastToRoom(room: ServerRoom, msg: MultiplayerServerMessage) {
    for (const p of room.players.values()) {
      sendMsg(p.ws, msg);
    }
  }

  private buildGridOrder(room: ServerRoom): MultiplayerGridEntry[] {
    const orderedPlayers = Array.from(room.players.values()).sort(
      (a, b) => a.gridSlot - b.gridSlot
    );
    const grid: MultiplayerGridEntry[] = [];

    // Human players occupy front grid rows cleanly; optional AI drivers fill remaining slots up to 10
    orderedPlayers.forEach((p, idx) => {
      grid.push({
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

    if (room.settings.fillWithAi) {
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
          // Keep full field variety while prioritizing non-player-occupied seats first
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
      // Add extra reserve drivers if fewer than 10 total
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
          room.weatherPhase === 'heavy_rain'
            ? 'wet'
            : room.weatherPhase === 'light_rain'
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

  private buildRaceLaunchPayload(room: ServerRoom) {
    const gridOrder = this.buildGridOrder(room);
    return {
      room: this.buildRoomStateSnapshot(room),
      gridOrder,
    };
  }

  private startRoomRace(client: AuthedClient) {
    if (!client.roomCode) return;
    const room = this.rooms.get(client.roomCode);
    if (!room || room.hostUid !== client.uid || room.status !== 'lobby') return;

    const connectedNonHost = Array.from(room.players.values()).filter(
      (p) => p.connected && p.uid !== room.hostUid
    );
    if (connectedNonHost.some((p) => !p.ready)) {
      sendMsg(client.ws, {
        type: 'room:error',
        message: 'All connected friends must mark Ready before starting the race.',
      });
      return;
    }

    if (room.simTimer) {
      clearInterval(room.simTimer);
      room.simTimer = null;
    }

    const circuit = CIRCUITS[room.settings.circuitId];
    const spline = buildTrackSpline(circuit);
    room.spline = spline;

    // Initialize weather matching RaceEngine
    const initialPhase: WeatherPhase =
      room.settings.weatherPreset === 'dynamic' ? 'clear' : room.settings.weatherPreset;
    room.weatherPhase = initialPhase;
    room.weatherCycleIdx = 0;
    room.weatherCycleTimer = 0;
    room.trackWetness =
      initialPhase === 'heavy_rain' ? 0.92 : initialPhase === 'light_rain' ? 0.45 : 0;
    room.rainIntensity =
      initialPhase === 'heavy_rain' ? 0.95 : initialPhase === 'light_rain' ? 0.42 : 0;

    room.status = 'countdown';
    room.countdownTimer = 0;
    room.countdownLights = 0;
    room.raceElapsed = 0;
    room.fastestLapDriverId = null;
    room.fastestLapDriverCode = null;
    room.fastestLapTime = null;
    room.results = [];
    room.collisionCooldowns.clear();

    const gridOrder = this.buildGridOrder(room);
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
        const p = room.players.get(entry.uid);
        if (p) {
          p.gridSlot = entry.gridSlot;
          p.telemetry = makeInitialTelemetryFrame(
            startPos.x,
            startPos.y,
            startPos.z,
            heading,
            entry.startingCompound,
            initialProg
          );
          p.lastTelemetryAt = Date.now();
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
        const pitWindowSpan = Math.max(1, room.settings.laps - 2);
        const targetPitLap =
          room.settings.laps >= 3
            ? Math.min(Math.max(2, room.settings.laps - 1), 2 + (idx % pitWindowSpan))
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

    room.aiAgents = aiAgents;
    const launchPayload = {
      room: this.buildRoomStateSnapshot(room),
      gridOrder,
    };
    this.broadcastToRoom(room, { type: 'race:start', payload: launchPayload });
    this.broadcastRoomState(room);

    room.lastTickMs = Date.now();
    room.snapshotAccum = 0;
    room.simTimer = setInterval(() => {
      this.stepRoomSimulation(room);
    }, 25);
  }

  private returnRoomToLobby(client: AuthedClient) {
    if (!client.roomCode) return;
    const room = this.rooms.get(client.roomCode);
    if (!room || room.hostUid !== client.uid) return;

    if (room.simTimer) {
      clearInterval(room.simTimer);
      room.simTimer = null;
    }

    room.status = 'lobby';
    room.aiAgents = [];
    room.spline = null;
    room.countdownTimer = 0;
    room.countdownLights = 0;
    room.raceElapsed = 0;
    room.results = [];
    room.collisionCooldowns.clear();

    for (const p of room.players.values()) {
      p.ready = p.uid === room.hostUid;
    }

    this.broadcastRoomState(room);
  }

  private ingestTelemetry(client: AuthedClient, frame: ClientTelemetryFrame) {
    if (!client.roomCode) return;
    const room = this.rooms.get(client.roomCode);
    if (!room || (room.status !== 'countdown' && room.status !== 'racing')) return;
    const player = room.players.get(client.uid);
    if (!player || !frame || typeof frame !== 'object') return;

    const cleanNum = (v: unknown, min: number, max: number, fallback: number) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
    };
    const cleanDmg = (v: unknown, fallback = 100) => Math.round(cleanNum(v, 0, 100, fallback));

    const prev = player.telemetry;
    const nextBestLap =
      typeof frame.bestLapTime === 'number' &&
      Number.isFinite(frame.bestLapTime) &&
      frame.bestLapTime > 5
        ? frame.bestLapTime
        : prev.bestLapTime;
    const nextLastLap =
      typeof frame.lastLapTime === 'number' &&
      Number.isFinite(frame.lastLapTime) &&
      frame.lastLapTime > 5
        ? frame.lastLapTime
        : prev.lastLapTime;

    const isFinished = prev.finished || Boolean(frame.finished);
    const finishTime = isFinished
      ? prev.finishTime ?? (typeof frame.finishTime === 'number' ? frame.finishTime : room.raceElapsed)
      : null;

    player.telemetry = {
      x: cleanNum(frame.x, -5000, 5000, prev.x),
      y: cleanNum(frame.y, -500, 500, prev.y),
      z: cleanNum(frame.z, -5000, 5000, prev.z),
      vx: cleanNum(frame.vx, -160, 160, prev.vx),
      vz: cleanNum(frame.vz, -160, 160, prev.vz),
      heading: cleanNum(frame.heading, -Math.PI * 4, Math.PI * 4, prev.heading),
      steerAngle: cleanNum(frame.steerAngle, -1, 1, prev.steerAngle),
      rpm: cleanNum(frame.rpm, 0, 16000, prev.rpm),
      gear: Math.round(cleanNum(frame.gear, -1, 8, prev.gear)),
      drsActive: Boolean(frame.drsActive),
      ersActive: Boolean(frame.ersActive),
      compound: sanitizeCompound(frame.compound),
      lap: Math.max(1, Math.min(room.settings.laps, Math.round(cleanNum(frame.lap, 1, 99, prev.lap)))),
      totalProgress: cleanNum(frame.totalProgress, -2, 100, prev.totalProgress),
      bestLapTime: nextBestLap,
      lastLapTime: nextLastLap,
      pitting: Boolean(frame.pitting),
      pitStops: Math.max(0, Math.min(20, Math.round(cleanNum(frame.pitStops, 0, 20, prev.pitStops)))),
      retired: prev.retired || Boolean(frame.retired),
      dnfReason:
        typeof frame.dnfReason === 'string' ? frame.dnfReason.slice(0, 60) : prev.dnfReason,
      finished: isFinished,
      finishTime,
      damage: {
        frontWingLeft: cleanDmg(frame.damage?.frontWingLeft, prev.damage.frontWingLeft),
        frontWingRight: cleanDmg(frame.damage?.frontWingRight, prev.damage.frontWingRight),
        rearWing: cleanDmg(frame.damage?.rearWing, prev.damage.rearWing),
        floor: cleanDmg(frame.damage?.floor, prev.damage.floor),
        suspension: cleanDmg(frame.damage?.suspension, prev.damage.suspension),
        powerUnit: cleanDmg(frame.damage?.powerUnit, prev.damage.powerUnit),
      },
    };
    player.lastTelemetryAt = Date.now();

    if (
      nextBestLap !== null &&
      (room.fastestLapTime === null || nextBestLap < room.fastestLapTime)
    ) {
      room.fastestLapTime = nextBestLap;
      room.fastestLapDriverId = player.uid;
      room.fastestLapDriverCode = player.driverCode;
    }
  }

  private stepRoomSimulation(room: ServerRoom) {
    if (room.status !== 'countdown' && room.status !== 'racing') return;
    const spline = room.spline;
    if (!spline) return;

    const now = Date.now();
    const dt = Math.min(0.05, Math.max(0.005, (now - room.lastTickMs) / 1000));
    room.lastTickMs = now;

    if (room.status === 'countdown') {
      room.countdownTimer += dt;
      if (room.countdownTimer < 1.0) room.countdownLights = 1;
      else if (room.countdownTimer < 1.9) room.countdownLights = 2;
      else if (room.countdownTimer < 2.8) room.countdownLights = 3;
      else if (room.countdownTimer < 3.7) room.countdownLights = 4;
      else if (room.countdownTimer < 4.7) room.countdownLights = 5;
      else {
        room.countdownLights = -1;
        room.status = 'racing';
      }
    } else if (room.status === 'racing') {
      room.raceElapsed += dt;
      this.updateRoomWeather(room, dt);

      const subSteps = 2;
      const subDt = dt / subSteps;
      for (let s = 0; s < subSteps; s++) {
        for (const agent of room.aiAgents) {
          const pInputs = this.computeServerAiInputs(room, agent, subDt);
          stepVehiclePhysics(
            agent.car,
            pInputs,
            spline,
            agent.team,
            NEUTRAL_UPGRADES,
            DEFAULT_ASSISTS,
            room.trackWetness,
            false,
            agent.pitStage !== 'none',
            subDt
          );
        }
        this.resolveRoomCollisions(room, now);
      }

      for (const agent of room.aiAgents) {
        this.updateAiLapProgress(room, agent);
      }

      // Transition room to finished once all connected human players have finished or retired
      const connectedPlayers = Array.from(room.players.values()).filter((p) => p.connected);
      if (
        connectedPlayers.length > 0 &&
        connectedPlayers.every((p) => p.telemetry.finished || p.telemetry.retired)
      ) {
        room.status = 'finished';
        const standings = this.computeRoomStandings(room);
        room.results = standings;
        this.broadcastToRoom(room, {
          type: 'race:finished',
          results: standings,
          fastestLapDriverId: room.fastestLapDriverId,
          fastestLapDriverCode: room.fastestLapDriverCode,
          fastestLapTime: room.fastestLapTime,
        });
        this.broadcastRoomState(room);
        if (room.simTimer) {
          clearInterval(room.simTimer);
          room.simTimer = null;
        }
        return;
      }
    }

    room.snapshotAccum += dt;
    if (room.snapshotAccum >= 0.032) {
      room.snapshotAccum = 0;
      this.broadcastRaceSnapshot(room);
    }
  }

  private updateRoomWeather(room: ServerRoom, dt: number) {
    if (room.settings.weatherPreset === 'dynamic') {
      room.weatherCycleTimer += dt;
      if (room.weatherCycleTimer > 38) {
        room.weatherCycleTimer = 0;
        room.weatherCycleIdx = (room.weatherCycleIdx + 1) % WEATHER_CYCLE.length;
        room.weatherPhase = WEATHER_CYCLE[room.weatherCycleIdx];
      }
    } else {
      room.weatherPhase = room.settings.weatherPreset;
    }

    const targetWet =
      room.weatherPhase === 'heavy_rain' ? 0.94 : room.weatherPhase === 'light_rain' ? 0.48 : 0.0;
    const targetRain =
      room.weatherPhase === 'heavy_rain' ? 0.95 : room.weatherPhase === 'light_rain' ? 0.45 : 0.0;

    room.trackWetness = THREE.MathUtils.damp(
      room.trackWetness,
      targetWet,
      targetWet > room.trackWetness ? 0.14 : 0.07,
      dt
    );
    room.rainIntensity = THREE.MathUtils.damp(room.rainIntensity, targetRain, 0.35, dt);
  }

  private updateAiLapProgress(room: ServerRoom, agent: ServerAiAgent) {
    const spline = room.spline;
    if (!spline || agent.car.retired) return;

    const sample = spline.samples[agent.car.lastSampleIdx];
    const t = sample.t;
    const prevT = agent.lastT;

    if (!agent.startedRaceLine) {
      if (prevT > 0.78 && t < 0.22) {
        agent.startedRaceLine = true;
        agent.lap = 1;
        agent.currentLapStartTime = room.raceElapsed;
        agent.totalProgress = 1 + t;
      } else {
        agent.totalProgress = t > 0.5 ? t - 1 : t;
      }
      agent.lastT = t;
      return;
    }

    if (prevT > 0.78 && t < 0.22) {
      const lapTime = room.raceElapsed - agent.currentLapStartTime;
      if (lapTime > 12) {
        agent.lastLapTime = lapTime;
        if (agent.bestLapTime === null || lapTime < agent.bestLapTime) {
          agent.bestLapTime = lapTime;
          if (room.fastestLapTime === null || lapTime < room.fastestLapTime) {
            room.fastestLapTime = lapTime;
            room.fastestLapDriverId = agent.id;
            room.fastestLapDriverCode = agent.code;
          }
        }
      }
      agent.currentLapStartTime = room.raceElapsed;
      agent.lap += 1;

      if (!agent.finished && agent.lap > room.settings.laps) {
        agent.finished = true;
        agent.finishTime = room.raceElapsed;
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
    room: ServerRoom,
    agent: ServerAiAgent,
    sampleCurvature: number,
    sampleDist: number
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

    const spec = TIRE_COMPOUND_SPECS[agent.car.tires.compound];
    const compGrip = THREE.MathUtils.lerp(spec.dryGrip, spec.wetGrip, room.trackWetness);
    const wearFactor =
      agent.car.tires.wear < 72 ? 1 - (agent.car.tires.wear / 100) * 0.14 : 0.74;
    const aeroFactor =
      agent.team.baseAero * agent.team.baseChassis * frontAeroDmg * rearAeroDmg * floorAeroDmg;
    const wetCaution = 1 - room.trackWetness * 0.16;

    const turnRadius = (5 * sampleDist) / Math.max(0.022, sampleCurvature);
    const baseLatAccel =
      18.6 * compGrip * wearFactor * aeroFactor * wetCaution * suspDmg * (0.78 + 0.22 * frontAeroDmg);
    const denom = Math.max(0.00285, 1 / turnRadius - 0.0027 * aeroFactor * compGrip);
    const paceSkill = 0.91 + (agent.skill - 0.94) * 0.75;
    const vCorner = Math.sqrt(baseLatAccel / denom) * paceSkill;
    return THREE.MathUtils.clamp(vCorner, 19, straightCapMs);
  }

  private computeServerAiInputs(
    room: ServerRoom,
    agent: ServerAiAgent,
    dt: number
  ): PhysicsInputs {
    const spline = room.spline!;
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

    // Collect positions of ALL active rivals (human players + other AI cars) for avoidance
    const rivals: Array<{
      id: string;
      x: number;
      z: number;
      vx: number;
      vz: number;
      retired: boolean;
      inPit: boolean;
    }> = [];
    for (const p of room.players.values()) {
      if (!p.telemetry.pitting) {
        rivals.push({
          id: p.uid,
          x: p.telemetry.x,
          z: p.telemetry.z,
          vx: p.telemetry.vx,
          vz: p.telemetry.vz,
          retired: p.telemetry.retired,
          inPit: p.telemetry.pitting,
        });
      }
    }
    for (const other of room.aiAgents) {
      if (other !== agent && !other.car.inPitLane) {
        rivals.push({
          id: other.id,
          x: other.car.position.x,
          z: other.car.position.z,
          vx: other.car.velocity.x,
          vz: other.car.velocity.z,
          retired: other.car.retired,
          inPit: other.car.inPitLane,
        });
      }
    }

    // Meter-based smooth lookahead matching client AI turning parity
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
    const maxSafeEdge = spline.halfWidth - 1.5;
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
        (aheadRival.retired || curSample.curvature < 0.095) &&
        (aheadRival.retired || (closestAheadDist < 22 && closingSpeed > -1.5))
      ) {
        const rightCand = THREE.MathUtils.clamp(aheadLat + 3.15, -maxSafeEdge, maxSafeEdge);
        const leftCand = THREE.MathUtils.clamp(aheadLat - 3.15, -maxSafeEdge, maxSafeEdge);
        desiredLane =
          maxSafeEdge - aheadLat >= aheadLat + maxSafeEdge ? rightCand : leftCand;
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
    const compGrip = THREE.MathUtils.lerp(spec.dryGrip, spec.wetGrip, room.trackWetness);
    const wearGrip = car.tires.wear < 72 ? 1 - (car.tires.wear / 100) * 0.14 : 0.74;
    const brakeDecelCap =
      21.8 * compGrip * wearGrip * (1 - room.trackWetness * 0.18) * Math.min(frontAeroDmg, suspDmg);

    let targetSpeedMs = this.computeAiCornerLimitMs(room, agent, curSample.curvature, sampleDist);
    for (let k = 1; k <= 36; k++) {
      const sAhead = samples[(curIdx + k) % total];
      const vLimitK = this.computeAiCornerLimitMs(room, agent, sAhead.curvature, sampleDist);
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

    if (isLimpMode) {
      targetSpeedMs = Math.min(targetSpeedMs, 64 * puDmg);
    }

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
        1 - (steerDemand - 0.35) * (0.28 + room.trackWetness * 0.25 + (1 - car.damage.rearWing / 100) * 0.2);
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

  private resolveRoomCollisions(room: ServerRoom, nowMs: number) {
    type SimBody = {
      id: string;
      isHuman: boolean;
      player?: ServerPlayer;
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
    for (const p of room.players.values()) {
      if (!p.connected) continue;
      bodies.push({
        id: p.uid,
        isHuman: true,
        player: p,
        x: p.telemetry.x,
        z: p.telemetry.z,
        vx: p.telemetry.vx,
        vz: p.telemetry.vz,
        heading: p.telemetry.heading,
        massKg: 798,
        inPit: p.telemetry.pitting,
        finished: p.telemetry.finished,
      });
    }
    for (const ai of room.aiAgents) {
      bodies.push({
        id: ai.id,
        isHuman: false,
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
        const lastHit = room.collisionCooldowns.get(pairKey) ?? 0;
        if (nowMs - lastHit < 240) continue;
        room.collisionCooldowns.set(pairKey, nowMs);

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
          if (impactMag > 4.5) {
            applyCollisionDamage(a.ai.car, impactMag, localFrontA, localSideA);
          }
        } else if (a.player) {
          sendMsg(a.player.ws, {
            type: 'race:collision',
            event: {
              targetUid: a.player.uid,
              dvx: -jVecX / a.massKg,
              dvz: -jVecZ / a.massKg,
              dAngVel: dAngA,
              dRoll: dRollA,
              impactMag,
              localFront: localFrontA,
              localSide: localSideA,
              posX: midX,
              posZ: midZ,
            },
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
          if (impactMag > 4.5) {
            applyCollisionDamage(b.ai.car, impactMag, localFrontB, localSideB);
          }
        } else if (b.player) {
          sendMsg(b.player.ws, {
            type: 'race:collision',
            event: {
              targetUid: b.player.uid,
              dvx: jVecX / b.massKg,
              dvz: jVecZ / b.massKg,
              dAngVel: dAngB,
              dRoll: dRollB,
              impactMag,
              localFront: localFrontB,
              localSide: localSideB,
              posX: midX,
              posZ: midZ,
            },
          });
        }
      }
    }
  }

  private computeRoomStandings(room: ServerRoom): MultiplayerStandingEntry[] {
    const entries: Omit<MultiplayerStandingEntry, 'position' | 'gapSec'>[] = [];

    for (const p of room.players.values()) {
      const team = TEAMS.find((t) => t.id === p.teamId) ?? TEAMS[0];
      entries.push({
        id: p.uid,
        uid: p.uid,
        name: p.driverName,
        code: p.driverCode,
        teamColor: team.primaryColor,
        lap: p.telemetry.lap,
        progress: p.telemetry.totalProgress,
        bestLap: p.telemetry.bestLapTime,
        isHuman: true,
        pitting: p.telemetry.pitting,
        pitStops: p.telemetry.pitStops,
        retired: p.telemetry.retired,
        dnfReason: p.telemetry.dnfReason,
        finished: p.telemetry.finished,
        finishTime: p.telemetry.finishTime,
      });
    }

    for (const ai of room.aiAgents) {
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
      });
    }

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

  private broadcastRaceSnapshot(room: ServerRoom) {
    const cars: MultiplayerCarNetState[] = [];

    for (const p of room.players.values()) {
      cars.push({
        id: p.uid,
        uid: p.uid,
        name: p.driverName,
        code: p.driverCode,
        number: p.driverNumber,
        teamId: p.teamId,
        isHuman: true,
        ...p.telemetry,
      });
    }

    for (const ai of room.aiAgents) {
      cars.push({
        id: ai.id,
        name: ai.name,
        code: ai.code,
        number: ai.number,
        teamId: ai.team.id,
        isHuman: false,
        x: ai.car.position.x,
        y: ai.car.position.y,
        z: ai.car.position.z,
        vx: ai.car.velocity.x,
        vz: ai.car.velocity.z,
        heading: ai.car.heading,
        steerAngle: ai.car.steerAngle,
        rpm: ai.car.rpm,
        gear: ai.car.gear,
        drsActive: ai.car.drsActive,
        ersActive: ai.car.ersActive,
        compound: ai.car.tires.compound,
        lap: ai.lap,
        totalProgress: ai.totalProgress,
        bestLapTime: ai.bestLapTime,
        lastLapTime: ai.lastLapTime,
        pitting: ai.pitting,
        pitStops: ai.pitStops,
        retired: ai.car.retired,
        dnfReason: ai.car.dnfReason,
        finished: ai.finished,
        finishTime: ai.finishTime,
        damage: { ...ai.car.damage },
      });
    }

    const standings = this.computeRoomStandings(room);
    const nextPhase =
      room.settings.weatherPreset === 'dynamic'
        ? WEATHER_CYCLE[(room.weatherCycleIdx + 1) % WEATHER_CYCLE.length]
        : null;
    const weatherCountdownSec =
      room.settings.weatherPreset === 'dynamic'
        ? Math.max(0, 38 - room.weatherCycleTimer)
        : 0;

    this.broadcastToRoom(room, {
      type: 'race:snapshot',
      raceElapsed: room.raceElapsed,
      countdownLights: room.countdownLights,
      phase: room.status === 'finished' ? 'finished' : room.status === 'countdown' ? 'countdown' : 'racing',
      weatherPhase: room.weatherPhase,
      nextWeatherPhase: nextPhase,
      weatherCountdownSec,
      trackWetness: room.trackWetness,
      rainIntensity: room.rainIntensity,
      cars,
      standings,
      fastestLapDriverId: room.fastestLapDriverId,
      fastestLapDriverCode: room.fastestLapDriverCode,
      fastestLapTime: room.fastestLapTime,
    });
  }
}

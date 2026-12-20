import type {
  CircuitId,
  DamageState,
  TireCompound,
  WeatherPhase,
  WeatherPreset,
} from './game.ts';

export interface MultiplayerRoomSettings {
  circuitId: CircuitId;
  laps: number;
  weatherPreset: WeatherPreset;
  fillWithAi: boolean;
  disablePlayerDnf: boolean;
  seriesTotalRounds?: number;
}

export interface MultiplayerLobbyPlayer {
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
  isHost: boolean;
  micActive?: boolean;
  inRace?: boolean;
}

export interface MultiplayerStandingEntry {
  id: string;
  name: string;
  code: string;
  teamColor: string;
  position: number;
  lap: number;
  progress: number;
  gapSec: number;
  bestLap: number | null;
  isHuman: boolean;
  uid?: string;
  pitting: boolean;
  pitStops: number;
  retired: boolean;
  dnfReason?: string | null;
  finished: boolean;
  finishTime: number | null;
  finishOrder?: number | null;
}

export interface MultiplayerSeriesStandingEntry {
  id: string;
  uid?: string;
  name: string;
  code: string;
  teamColor: string;
  isHuman: boolean;
  points: number;
  wins: number;
  podiums: number;
  fastestLaps: number;
  lastPoints: number;
}

export interface MultiplayerRoomState {
  roomCode: string;
  hostUid: string;
  status: 'lobby' | 'countdown' | 'racing' | 'finished';
  settings: MultiplayerRoomSettings;
  players: MultiplayerLobbyPlayer[];
  countdownLights: number;
  weatherPhase: WeatherPhase;
  raceElapsed: number;
  fastestLapDriverId: string | null;
  fastestLapDriverCode: string | null;
  fastestLapTime: number | null;
  results: MultiplayerStandingEntry[];
  seriesRound?: number;
  seriesTotalRounds?: number;
  seriesCircuits?: CircuitId[];
  seriesStandings?: MultiplayerSeriesStandingEntry[];
  seriesComplete?: boolean;
}

export interface MultiplayerCarNetState {
  id: string;
  uid?: string;
  name: string;
  code: string;
  number: number;
  teamId: string;
  isHuman: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  heading: number;
  steerAngle: number;
  rpm: number;
  gear: number;
  drsActive: boolean;
  ersActive: boolean;
  compound: TireCompound;
  lap: number;
  totalProgress: number;
  bestLapTime: number | null;
  lastLapTime: number | null;
  pitting: boolean;
  pitStops: number;
  retired: boolean;
  dnfReason: string | null;
  finished: boolean;
  finishTime: number | null;
  finishOrder?: number | null;
  damage: DamageState;
  sampleTimeMs?: number;
}

export interface ClientTelemetryFrame {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  heading: number;
  steerAngle: number;
  rpm: number;
  gear: number;
  drsActive: boolean;
  ersActive: boolean;
  compound: TireCompound;
  lap: number;
  totalProgress: number;
  bestLapTime: number | null;
  lastLapTime: number | null;
  pitting: boolean;
  pitStops: number;
  retired: boolean;
  dnfReason: string | null;
  finished: boolean;
  finishTime: number | null;
  finishOrder?: number | null;
  damage: DamageState;
  seq?: number;
  clientTimeMs?: number;
}

export interface MultiplayerImpulseEvent {
  targetUid: string;
  dvx: number;
  dvz: number;
  dAngVel: number;
  dRoll: number;
  impactMag: number;
  localFront: number;
  localSide: number;
  posX: number;
  posZ: number;
}

export interface MultiplayerGridEntry {
  id: string;
  uid?: string;
  name: string;
  code: string;
  number: number;
  teamId: string;
  isHuman: boolean;
  startingCompound: TireCompound;
  gridSlot: number;
}

export interface MultiplayerRaceLaunchPayload {
  room: MultiplayerRoomState;
  gridOrder: MultiplayerGridEntry[];
}

export interface RoomInviteDoc {
  inviteId: string;
  toUid: string;
  fromUid: string;
  fromDriverName: string;
  fromDriverCode: string;
  fromFriendCode: string;
  roomCode: string;
  circuitId: CircuitId;
  laps: number;
  fillWithAi: boolean;
  status: 'pending' | 'accepted' | 'declined';
}

export interface FriendSnapshot {
  uid: string;
  driverName: string;
  driverCode: string;
  driverNumber: number;
  friendCode: string;
  teamId: string;
}

export interface FriendshipDoc {
  pairId: string;
  memberUids: [string, string];
  fromUid: string;
  toUid: string;
  status: 'pending' | 'accepted';
  profiles: Record<string, FriendSnapshot>;
}

export type VoiceSignalPayload =
  | { kind: 'offer'; sdp: string }
  | { kind: 'answer'; sdp: string }
  | { kind: 'ice'; candidate: RTCIceCandidateInit }
  | { kind: 'mic_state'; micActive: boolean }
  | { kind: 'reset' };

export interface RoomChatMessage {
  id: string;
  uid: string;
  driverName: string;
  driverCode: string;
  teamColor: string;
  text: string;
  sentAtMs: number;
}

export type MultiplayerClientMessage =
  | {
      type: 'auth';
      token: string;
      profile: {
        driverName: string;
        driverCode: string;
        driverNumber: number;
        friendCode: string;
        teamId: string;
      };
    }
  | {
      type: 'room:create';
      settings?: Partial<MultiplayerRoomSettings>;
      startingCompound?: TireCompound;
    }
  | {
      type: 'room:join';
      roomCode: string;
      startingCompound?: TireCompound;
    }
  | { type: 'room:leave' }
  | { type: 'room:kick'; targetUid: string }
  | { type: 'room:update_settings'; settings: Partial<MultiplayerRoomSettings> }
  | {
      type: 'room:update_player';
      teamId?: string;
      startingCompound?: TireCompound;
      ready?: boolean;
      driverName?: string;
      driverCode?: string;
      driverNumber?: number;
    }
  | { type: 'room:start' }
  | { type: 'room:return_lobby' }
  | { type: 'series:reset' }
  | { type: 'race:telemetry'; frame: ClientTelemetryFrame }
  | { type: 'voice:signal'; targetUid: string; payload: VoiceSignalPayload }
  | { type: 'voice:mic_state'; micActive: boolean }
  | { type: 'chat:send'; text: string }
  | { type: 'ping'; ts: number };

export type MultiplayerServerMessage =
  | { type: 'auth:ok'; uid: string }
  | { type: 'auth:error'; message: string }
  | { type: 'room:state'; room: MultiplayerRoomState }
  | { type: 'room:error'; message: string }
  | { type: 'room:left' }
  | { type: 'race:start'; payload: MultiplayerRaceLaunchPayload }
  | {
      type: 'race:snapshot';
      serverTimeMs?: number;
      raceElapsed: number;
      countdownLights: number;
      phase: 'countdown' | 'racing' | 'finished';
      weatherPhase: WeatherPhase;
      nextWeatherPhase: WeatherPhase | null;
      weatherCountdownSec: number;
      trackWetness: number;
      rainIntensity: number;
      cars: MultiplayerCarNetState[];
      standings: MultiplayerStandingEntry[];
      fastestLapDriverId: string | null;
      fastestLapDriverCode: string | null;
      fastestLapTime: number | null;
    }
  | { type: 'race:collision'; event: MultiplayerImpulseEvent }
  | {
      type: 'race:finished';
      results: MultiplayerStandingEntry[];
      fastestLapDriverId: string | null;
      fastestLapDriverCode: string | null;
      fastestLapTime: number | null;
    }
  | { type: 'voice:signal'; fromUid: string; payload: VoiceSignalPayload }
  | { type: 'chat:history'; messages: RoomChatMessage[] }
  | { type: 'chat:message'; message: RoomChatMessage }
  | { type: 'pong'; ts: number; serverTime: number };

export interface MultiplayerResultDoc {
  resultId: string;
  roomCode: string;
  hostUid: string;
  circuitId: CircuitId;
  laps: number;
  participantUids: string[];
  fastestLapDriverId: string | null;
  fastestLapDriverCode: string | null;
  fastestLapTime: number | null;
  standings: MultiplayerStandingEntry[];
  finishedAtMs: number;
}

export interface CircuitLeaderboardEntry {
  entryId: string;
  circuitId: CircuitId;
  uid: string;
  driverName: string;
  driverCode: string;
  driverNumber: number;
  teamId: string;
  bestLapSec: number;
  updatedAtMs?: number;
}

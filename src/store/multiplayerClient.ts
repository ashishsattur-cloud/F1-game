import { Client, type Room } from '@colyseus/sdk';
import type { User } from 'firebase/auth';
import type { ApexRoomSchemaType } from '../shared/raceSchema';
import type {
  ClientTelemetryFrame,
  MultiplayerImpulseEvent,
  MultiplayerLobbyPlayer,
  MultiplayerRaceLaunchPayload,
  MultiplayerRoomSettings,
  MultiplayerRoomState,
  MultiplayerSeriesStandingEntry,
  MultiplayerServerMessage,
  MultiplayerStandingEntry,
  RoomChatMessage,
  VoiceSignalPayload,
} from '../types/multiplayer';
import type { CircuitId, TireCompound, WeatherPhase, WeatherPreset } from '../types/game';
import { saveFinalMultiplayerResult } from './cloudCareer';

export interface MultiplayerClientListener {
  onRoomState?: (room: MultiplayerRoomState | null) => void;
  onConnectionChange?: (
    status: 'disconnected' | 'connecting' | 'connected',
    pingMs: number
  ) => void;
  onRaceStart?: (payload: MultiplayerRaceLaunchPayload) => void;
  onRaceWatch?: (payload: MultiplayerRaceLaunchPayload) => void;
  onRaceSnapshot?: (
    snap: Extract<MultiplayerServerMessage, { type: 'race:snapshot' }>
  ) => void;
  onRaceCollision?: (event: MultiplayerImpulseEvent) => void;
  onRaceFinished?: (data: {
    results: MultiplayerStandingEntry[];
    fastestLapDriverId: string | null;
    fastestLapDriverCode: string | null;
    fastestLapTime: number | null;
  }) => void;
  onVoiceSignal?: (fromUid: string, payload: VoiceSignalPayload) => void;
  onChatMessages?: (messages: RoomChatMessage[]) => void;
  onError?: (message: string) => void;
}

const RECONNECT_STORAGE_KEY = 'apex_colyseus_reconnect_v1';

export function getMultiplayerServerHttpUrl(): string {
  const envUrl = (import.meta.env.VITE_MULTIPLAYER_SERVER_URL || '')
    .trim()
    .replace(/\/+$/, '');
  if (envUrl) {
    if (envUrl.startsWith('ws://')) return `http://${envUrl.slice(5)}`;
    if (envUrl.startsWith('wss://')) return `https://${envUrl.slice(6)}`;
    return envUrl;
  }
  if (typeof window !== 'undefined') {
    return window.location.origin;
  }
  return 'http://localhost:3000';
}

function getColyseusEndpoint(): string {
  const httpBase = getMultiplayerServerHttpUrl();
  if (httpBase.startsWith('https://')) return `wss://${httpBase.slice(8)}`;
  if (httpBase.startsWith('http://')) return `ws://${httpBase.slice(7)}`;
  return httpBase;
}

function mapSchemaToRoomState(state: ApexRoomSchemaType): MultiplayerRoomState {
  const players: MultiplayerLobbyPlayer[] = [];
  state.players?.forEach((p) => {
    players.push({
      uid: p.uid,
      driverName: p.driverName,
      driverCode: p.driverCode,
      driverNumber: p.driverNumber,
      friendCode: p.friendCode,
      teamId: p.teamId,
      startingCompound: (p.startingCompound as TireCompound) || 'medium',
      ready: Boolean(p.ready),
      connected: Boolean(p.connected),
      gridSlot: Number(p.gridSlot) || 1,
      isHost: p.uid === state.hostUid,
      micActive: Boolean(p.micActive),
      inRace: Boolean(p.inRace),
    });
  });
  players.sort((a, b) => a.gridSlot - b.gridSlot);

  let results: MultiplayerStandingEntry[] = [];
  if (state.resultsJson && state.resultsJson !== '[]') {
    try {
      const parsed = JSON.parse(state.resultsJson);
      if (Array.isArray(parsed)) results = parsed;
    } catch {
      results = [];
    }
  }

  let seriesCircuits: CircuitId[] = [];
  if (state.seriesCircuitsJson && state.seriesCircuitsJson !== '[]') {
    try {
      const parsed = JSON.parse(state.seriesCircuitsJson);
      if (Array.isArray(parsed)) seriesCircuits = parsed as CircuitId[];
    } catch {
      seriesCircuits = [];
    }
  }

  let seriesStandings: MultiplayerSeriesStandingEntry[] = [];
  if (state.seriesStandingsJson && state.seriesStandingsJson !== '[]') {
    try {
      const parsed = JSON.parse(state.seriesStandingsJson);
      if (Array.isArray(parsed)) seriesStandings = parsed as MultiplayerSeriesStandingEntry[];
    } catch {
      seriesStandings = [];
    }
  }

  const seriesTotalRounds = Math.max(1, Number(state.settings?.seriesTotalRounds) || 1);

  return {
    roomCode: state.roomCode,
    hostUid: state.hostUid,
    status: (state.status as MultiplayerRoomState['status']) || 'lobby',
    settings: {
      circuitId: (state.settings?.circuitId as CircuitId) || 'spa',
      laps: Number(state.settings?.laps) || 3,
      weatherPreset: (state.settings?.weatherPreset as WeatherPreset) || 'dynamic',
      fillWithAi: Boolean(state.settings?.fillWithAi ?? true),
      disablePlayerDnf: Boolean(state.settings?.disablePlayerDnf ?? false),
      seriesTotalRounds,
    },
    players,
    countdownLights: Number(state.countdownLights) || 0,
    weatherPhase: (state.weatherPhase as WeatherPhase) || 'clear',
    raceElapsed: Number(state.raceElapsed) || 0,
    fastestLapDriverId: state.fastestLapDriverId || null,
    fastestLapDriverCode: state.fastestLapDriverCode || null,
    fastestLapTime: state.fastestLapTime > 0 ? state.fastestLapTime : null,
    results,
    seriesRound: Math.max(1, Number(state.seriesRound) || 1),
    seriesTotalRounds,
    seriesCircuits,
    seriesStandings,
    seriesComplete: Boolean(state.seriesComplete),
  };
}

class ColyseusMultiplayerClient {
  private client: Client | null = null;
  private room: Room<any, ApexRoomSchemaType> | null = null;
  private status: 'disconnected' | 'connecting' | 'connected' = 'disconnected';
  private pingMs = 0;
  private pingTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private intentionalLeave = false;
  private lastTelemetrySentMs = 0;
  private telemetrySeq = 0;
  private archivedResultKeys = new Set<string>();

  private user: User | null = null;
  private profile: {
    driverName: string;
    driverCode: string;
    driverNumber: number;
    friendCode: string;
    teamId: string;
  } | null = null;
  private currentRoom: MultiplayerRoomState | null = null;
  private chatMessages: RoomChatMessage[] = [];
  private listeners = new Set<MultiplayerClientListener>();
  private healthChecking = false;
  private connectAttemptId = 0;
  private unloadBound = false;

  constructor() {
    this.bindUnloadHandler();
  }

  private bindUnloadHandler() {
    if (this.unloadBound || typeof window === 'undefined') return;
    this.unloadBound = true;
    window.addEventListener('pagehide', () => {
      if (!this.room || !this.currentRoom) return;
      // Leave immediately when closing/reloading from lobby or post-race results so no ghost lingers.
      // Mid-race players keep the 20s reconnection grace window.
      if (this.currentRoom.status === 'lobby' || this.currentRoom.status === 'finished') {
        this.intentionalLeave = true;
        sessionStorage.removeItem(RECONNECT_STORAGE_KEY);
        try {
          this.room.send('room:leave');
        } catch {
          // Socket may already be closing
        }
      }
    });
  }

  private isSeatExpiredError(err: unknown): boolean {
    if (!err || typeof err !== 'object') return false;
    const rec = err as { code?: unknown; message?: unknown };
    if (rec.code === 524) return true;
    return typeof rec.message === 'string' && /seat reservation expired/i.test(rec.message);
  }

  private isRoomGoneError(err: unknown): boolean {
    if (!err || typeof err !== 'object') return false;
    const rec = err as { code?: unknown; message?: unknown };
    if (rec.code === 4004 || rec.code === 522) return true;
    return (
      typeof rec.message === 'string' &&
      /has been disposed|not found|invalid room/i.test(rec.message)
    );
  }

  private formatConnectionError(err: unknown, fallback: string): string {
    if (this.isSeatExpiredError(err)) {
      return 'Connection timed out while reserving your seat. Please try again.';
    }
    if (err instanceof Error && err.message) {
      return err.message;
    }
    return fallback;
  }

  private getClient(): Client {
    if (!this.client) {
      this.client = new Client(getColyseusEndpoint());
    }
    return this.client;
  }

  public getStatus() {
    return this.status;
  }

  public getTransport(): 'colyseus' {
    return 'colyseus';
  }

  public getPingMs() {
    return this.pingMs;
  }

  public getRoom() {
    return this.currentRoom;
  }

  public getUid(): string | null {
    return this.user?.uid ?? null;
  }

  public async getAuthToken(): Promise<string | null> {
    if (!this.user) return null;
    try {
      return await this.user.getIdToken();
    } catch {
      return null;
    }
  }

  public getChatMessages(): RoomChatMessage[] {
    return this.chatMessages;
  }

  public subscribe(listener: MultiplayerClientListener): () => void {
    this.listeners.add(listener);
    listener.onConnectionChange?.(this.status, this.pingMs);
    if (this.currentRoom) {
      listener.onRoomState?.(this.currentRoom);
    }
    listener.onChatMessages?.(this.chatMessages);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public updateIdentity(
    user: User | null,
    profile: {
      driverName: string;
      driverCode: string;
      driverNumber: number;
      friendCode: string;
      teamId: string;
    } | null
  ) {
    const uidChanged = this.user?.uid !== user?.uid;
    this.user = user;
    this.profile = profile;

    if (!user || !profile) {
      this.disconnect();
      return;
    }

    if (uidChanged) {
      void this.probeHealthAndRestore();
    }
  }

  private async probeHealthAndRestore() {
    if (this.healthChecking || !this.user) return;
    this.healthChecking = true;
    this.setStatus('connecting', this.pingMs);

    try {
      const resp = await fetch(`${getMultiplayerServerHttpUrl()}/api/health`);
      if (!resp.ok) {
        this.setStatus('disconnected', 0);
        return;
      }

      // Attempt automatic Colyseus session recovery if user refreshed within 30s window
      const rawSaved = sessionStorage.getItem(RECONNECT_STORAGE_KEY);
      if (rawSaved && !this.room) {
        try {
          const saved = JSON.parse(rawSaved) as {
            uid?: string;
            roomCode?: string;
            token?: string;
            savedAtMs?: number;
          };
          const attemptId = ++this.connectAttemptId;
          if (
            saved.uid === this.user.uid &&
            typeof saved.token === 'string' &&
            typeof saved.savedAtMs === 'number' &&
            Date.now() - saved.savedAtMs < 19_000
          ) {
            const roomCodeFromToken =
              saved.roomCode || saved.token.split(':')[0] || '';
            let roomStillAlive = false;
            if (roomCodeFromToken.length === 6) {
              const checkResp = await fetch(
                `${getMultiplayerServerHttpUrl()}/api/rooms/resolve/${encodeURIComponent(roomCodeFromToken)}`,
                { cache: 'no-store' }
              );
              roomStillAlive = checkResp.ok;
            }
            if (!roomStillAlive) {
              sessionStorage.removeItem(RECONNECT_STORAGE_KEY);
            } else if (attemptId === this.connectAttemptId && !this.room && !this.intentionalLeave) {
              const reconnected = await this.getClient().reconnect<ApexRoomSchemaType>(saved.token);
              if (attemptId === this.connectAttemptId && !this.intentionalLeave) {
                this.bindRoom(reconnected);
                return;
              }
              void reconnected.leave(true).catch(() => {});
            }
          } else {
            sessionStorage.removeItem(RECONNECT_STORAGE_KEY);
          }
        } catch {
          sessionStorage.removeItem(RECONNECT_STORAGE_KEY);
        }
      }

      this.setStatus('connected', this.pingMs);
    } catch {
      this.setStatus('disconnected', 0);
    } finally {
      this.healthChecking = false;
    }
  }

  public async createRoom(
    settings?: Partial<MultiplayerRoomSettings>,
    startingCompound: TireCompound = 'medium'
  ) {
    if (!this.user || !this.profile) {
      this.emitError('Sign in required to create a multiplayer room.');
      return;
    }

    const attemptId = ++this.connectAttemptId;
    await this.cleanupCurrentRoom(true);
    if (attemptId !== this.connectAttemptId) return;

    sessionStorage.removeItem(RECONNECT_STORAGE_KEY);
    this.setStatus('connecting', 0);
    this.intentionalLeave = false;

    const tryCreate = async () => {
      const token = await this.user!.getIdToken();
      if (attemptId !== this.connectAttemptId || !this.profile) return null;
      return this.getClient().create<ApexRoomSchemaType>('apex_race', {
        token,
        profile: this.profile,
        settings,
        startingCompound,
      });
    };

    try {
      let room: Room<any, ApexRoomSchemaType> | null = null;
      try {
        room = await tryCreate();
      } catch (err) {
        if (attemptId === this.connectAttemptId && this.isSeatExpiredError(err)) {
          room = await tryCreate();
        } else {
          throw err;
        }
      }
      if (!room) return;
      if (attemptId !== this.connectAttemptId || this.intentionalLeave) {
        void room.leave(true).catch(() => {});
        return;
      }
      this.bindRoom(room);
    } catch (err) {
      if (attemptId !== this.connectAttemptId) return;
      sessionStorage.removeItem(RECONNECT_STORAGE_KEY);
      this.setStatus(this.isSeatExpiredError(err) ? 'connected' : 'disconnected', 0);
      this.emitError(
        this.formatConnectionError(
          err,
          'Unable to reach Colyseus multiplayer server. Check server connection and retry.'
        )
      );
    }
  }

  public async joinRoom(roomCode: string, startingCompound: TireCompound = 'medium') {
    if (!this.user || !this.profile) {
      this.emitError('Sign in required to join a multiplayer room.');
      return;
    }

    const cleanCode = roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleanCode.length !== 6) {
      this.emitError('Enter a valid 6-character Room Code.');
      return;
    }

    const attemptId = ++this.connectAttemptId;
    await this.cleanupCurrentRoom(true);
    if (attemptId !== this.connectAttemptId) return;

    sessionStorage.removeItem(RECONNECT_STORAGE_KEY);
    this.setStatus('connecting', 0);
    this.intentionalLeave = false;

    type JoinAttemptResult = {
      errorMessage: string | null;
      keepConnected: boolean;
      room: Room<any, ApexRoomSchemaType> | null;
    };

    const tryJoin = async (): Promise<JoinAttemptResult> => {
      const resolveResp = await fetch(
        `${getMultiplayerServerHttpUrl()}/api/rooms/resolve/${encodeURIComponent(cleanCode)}`,
        { cache: 'no-store' }
      );
      if (attemptId !== this.connectAttemptId) {
        return { errorMessage: null, keepConnected: false, room: null };
      }
      let targetRoomId = cleanCode;
      if (!resolveResp.ok) {
        if (resolveResp.status === 404) {
          // Fall back directly to Colyseus matchMaker using the 6-char roomCode as roomId
          // in case an intermediate proxy/cache returned a stale 404 on /api/rooms/resolve.
          targetRoomId = cleanCode;
        } else if (resolveResp.status === 429) {
          return {
            errorMessage: 'Too many room lookup attempts. Please wait a moment and try again.',
            keepConnected: true,
            room: null,
          };
        } else {
          let serverError: string | null = null;
          try {
            const ct = resolveResp.headers.get('content-type') || '';
            if (ct.includes('application/json')) {
              const payload = (await resolveResp.json()) as { error?: unknown };
              if (typeof payload?.error === 'string' && payload.error.trim()) {
                serverError = payload.error.trim();
              }
            }
          } catch {
            // Fall through to generic lookup error message
          }
          return {
            errorMessage: serverError ?? `Unable to look up room ${cleanCode}. Please try again.`,
            keepConnected: true,
            room: null,
          };
        }
      } else {
        const contentType = resolveResp.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) {
          return {
            errorMessage: `Unable to reach the multiplayer server for room ${cleanCode}. Please refresh and try again.`,
            keepConnected: false,
            room: null,
          };
        }
        const resolved = (await resolveResp.json()) as { roomId?: string };
        if (resolved?.roomId) {
          targetRoomId = resolved.roomId;
        }
      }
      const token = await this.user!.getIdToken();
      if (attemptId !== this.connectAttemptId || !this.profile) {
        return { errorMessage: null, keepConnected: false, room: null };
      }
      const room = await this.getClient().joinById<ApexRoomSchemaType>(targetRoomId, {
        token,
        profile: this.profile,
        startingCompound,
      });
      return { errorMessage: null, keepConnected: true, room };
    };

    try {
      let result: JoinAttemptResult;
      try {
        result = await tryJoin();
      } catch (err) {
        if (attemptId === this.connectAttemptId && this.isSeatExpiredError(err)) {
          result = await tryJoin();
        } else {
          throw err;
        }
      }
      if (attemptId !== this.connectAttemptId) {
        if (result.room) void result.room.leave(true).catch(() => {});
        return;
      }
      if (result.errorMessage) {
        this.setStatus(result.keepConnected ? 'connected' : 'disconnected', result.keepConnected ? this.pingMs : 0);
        this.emitError(result.errorMessage);
        return;
      }
      if (!result.room) return;
      if (this.intentionalLeave) {
        void result.room.leave(true).catch(() => {});
        return;
      }
      this.bindRoom(result.room);
    } catch (err) {
      if (attemptId !== this.connectAttemptId) return;
      sessionStorage.removeItem(RECONNECT_STORAGE_KEY);
      this.setStatus(
        this.isSeatExpiredError(err) || this.isRoomGoneError(err) ? 'connected' : 'disconnected',
        0
      );
      this.emitError(
        this.isRoomGoneError(err)
          ? `Room ${cleanCode} was not found or has ended. Make sure both players are using the same app link.`
          : this.formatConnectionError(err, `Unable to join room ${cleanCode}.`)
      );
    }
  }

  public leaveRoom() {
    this.connectAttemptId += 1;
    this.intentionalLeave = true;
    sessionStorage.removeItem(RECONNECT_STORAGE_KEY);
    if (this.room) {
      try {
        this.room.send('room:leave');
      } catch {
        // Ignore send errors on closing socket
      }
      void this.cleanupCurrentRoom(true);
    } else {
      this.currentRoom = null;
      this.clearChatMessages();
      this.emitRoomState(null);
    }
  }

  public kickPlayer(targetUid: string) {
    if (!this.room || !targetUid) return;
    try {
      this.room.send('room:kick', { targetUid });
    } catch {
      // Ignore send errors on closing socket
    }
  }

  public updateSettings(settings: Partial<MultiplayerRoomSettings>) {
    this.room?.send('room:update_settings', { settings });
  }

  public updatePlayer(patch: {
    teamId?: string;
    startingCompound?: TireCompound;
    ready?: boolean;
    driverName?: string;
    driverCode?: string;
    driverNumber?: number;
  }) {
    this.room?.send('room:update_player', patch);
  }

  public startRace() {
    this.room?.send('room:start');
  }

  public returnToLobby() {
    this.room?.send('room:return_lobby');
  }

  public resetSeries() {
    this.room?.send('series:reset');
  }

  public requestWatchRace() {
    this.room?.send('watch:request');
  }

  public sendTelemetry(frame: ClientTelemetryFrame) {
    if (!this.room) return;
    const now = performance.now();
    // Match/exceed 25 Hz server broadcast cadence so server snapshots never emit frozen duplicate frames
    if (!frame.finished && !frame.retired && now - this.lastTelemetrySentMs < 36) {
      return;
    }
    this.lastTelemetrySentMs = now;
    this.telemetrySeq += 1;
    try {
      this.room.send('race:telemetry', {
        frame: {
          ...frame,
          seq: this.telemetrySeq,
          clientTimeMs: Math.round(Date.now()),
        },
      });
    } catch {
      // Transient drop handled by reconnection loop
    }
  }

  public sendVoiceSignal(targetUid: string, payload: VoiceSignalPayload) {
    if (!this.room || !targetUid) return;
    try {
      this.room.send('voice:signal', { targetUid, payload });
    } catch {
      // Ignore closed socket
    }
  }

  public sendMicState(micActive: boolean) {
    if (!this.room) return;
    try {
      this.room.send('voice:mic_state', { micActive });
    } catch {
      // Ignore closed socket
    }
  }

  public sendChatMessage(text: string): boolean {
    if (!this.room) return false;
    const cleaned = text.trim().slice(0, 240);
    if (!cleaned) return false;
    try {
      this.room.send('chat:send', { text: cleaned });
      return true;
    } catch {
      return false;
    }
  }

  public disconnect() {
    this.connectAttemptId += 1;
    this.intentionalLeave = true;
    sessionStorage.removeItem(RECONNECT_STORAGE_KEY);
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    void this.cleanupCurrentRoom(false);
    this.setStatus('disconnected', 0);
  }

  private saveReconnectToken(room: Room<any, ApexRoomSchemaType>) {
    if (!this.user || !room.reconnectionToken) return;
    try {
      sessionStorage.setItem(
        RECONNECT_STORAGE_KEY,
        JSON.stringify({
          uid: this.user.uid,
          roomCode: room.roomId || this.currentRoom?.roomCode || '',
          token: room.reconnectionToken,
          savedAtMs: Date.now(),
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }

  private bindRoom(room: Room<any, ApexRoomSchemaType>) {
    this.room = room;
    this.intentionalLeave = false;
    this.setStatus('connected', this.pingMs);
    this.saveReconnectToken(room);

    if (room.state?.roomCode) {
      this.currentRoom = mapSchemaToRoomState(room.state);
      this.emitRoomState(this.currentRoom);
    }

    room.onStateChange((state) => {
      if (this.room !== room) return;
      if (state?.roomCode) {
        this.currentRoom = mapSchemaToRoomState(state);
        this.emitRoomState(this.currentRoom);
      }
    });

    room.onMessage('room:state', (msg: { room: MultiplayerRoomState }) => {
      if (this.room !== room) return;
      this.currentRoom = msg.room;
      this.emitRoomState(msg.room);
    });

    room.onMessage('room:error', (msg: { message?: string }) => {
      if (msg?.message) this.emitError(msg.message);
    });

    room.onMessage('room:left', (msg?: { reason?: string }) => {
      if (this.room !== room) return;
      this.intentionalLeave = true;
      sessionStorage.removeItem(RECONNECT_STORAGE_KEY);
      this.stopPingTimer();
      this.room = null;
      this.currentRoom = null;
      this.clearChatMessages();
      this.emitRoomState(null);
      if (msg?.reason) {
        this.emitError(msg.reason);
      }
    });

    room.onMessage('race:start', (payload: MultiplayerRaceLaunchPayload) => {
      this.currentRoom = payload.room;
      this.emitRoomState(payload.room);
      for (const l of this.listeners) {
        l.onRaceStart?.(payload);
      }
    });

    room.onMessage('race:watch', (payload: MultiplayerRaceLaunchPayload) => {
      this.currentRoom = payload.room;
      this.emitRoomState(payload.room);
      for (const l of this.listeners) {
        l.onRaceWatch?.(payload);
      }
    });

    room.onMessage(
      'race:snapshot',
      (snap: Extract<MultiplayerServerMessage, { type: 'race:snapshot' }>) => {
        for (const l of this.listeners) {
          l.onRaceSnapshot?.(snap);
        }
      }
    );

    room.onMessage('race:collision', (msg: { event: MultiplayerImpulseEvent }) => {
      if (!msg?.event) return;
      for (const l of this.listeners) {
        l.onRaceCollision?.(msg.event);
      }
    });

    room.onMessage(
      'race:finished',
      (data: {
        results: MultiplayerStandingEntry[];
        fastestLapDriverId: string | null;
        fastestLapDriverCode: string | null;
        fastestLapTime: number | null;
      }) => {
        for (const l of this.listeners) {
          l.onRaceFinished?.(data);
        }
        // Host persists final multiplayer standings ONCE to Firestore (zero live race writes)
        const activeRoom = this.currentRoom;
        const myUid = this.user?.uid;
        if (activeRoom && myUid && activeRoom.hostUid === myUid) {
          const archiveKey = `${activeRoom.roomCode}_${activeRoom.settings.circuitId}_${Math.round(activeRoom.raceElapsed)}`;
          if (!this.archivedResultKeys.has(archiveKey)) {
            this.archivedResultKeys.add(archiveKey);
            void saveFinalMultiplayerResult({
              roomCode: activeRoom.roomCode,
              hostUid: myUid,
              circuitId: activeRoom.settings.circuitId,
              laps: activeRoom.settings.laps,
              participantUids: activeRoom.players.map((p) => p.uid),
              fastestLapDriverId: data.fastestLapDriverId,
              fastestLapDriverCode: data.fastestLapDriverCode,
              fastestLapTime: data.fastestLapTime,
              standings: data.results,
            });
          }
        }
      }
    );

    room.onMessage(
      'voice:signal',
      (msg: { fromUid: string; payload: VoiceSignalPayload }) => {
        if (!msg?.fromUid || !msg?.payload) return;
        for (const l of this.listeners) {
          l.onVoiceSignal?.(msg.fromUid, msg.payload);
        }
      }
    );

    room.onMessage('chat:history', (msg: { messages?: RoomChatMessage[] }) => {
      if (!Array.isArray(msg?.messages)) return;
      this.chatMessages = msg.messages.slice(-100);
      this.emitChatMessages();
    });

    room.onMessage('chat:message', (msg: { message?: RoomChatMessage }) => {
      const m = msg?.message;
      if (!m || !m.id) return;
      if (this.chatMessages.some((existing) => existing.id === m.id)) return;
      const next = [...this.chatMessages, m];
      this.chatMessages = next.length > 100 ? next.slice(next.length - 100) : next;
      this.emitChatMessages();
    });

    room.onMessage('pong', (msg: { ts?: number }) => {
      if (typeof msg?.ts === 'number') {
        this.pingMs = Math.max(1, Math.round(performance.now() - msg.ts));
        this.setStatus('connected', this.pingMs);
      }
    });

    room.onError((code, message) => {
      if (this.room !== room) return;
      this.emitError(message || `Multiplayer connection error (${code}).`);
    });

    room.onLeave((code) => {
      if (this.room !== room) return;
      this.stopPingTimer();
      this.room = null;

      if (this.intentionalLeave || code === 4000 || !this.user) {
        sessionStorage.removeItem(RECONNECT_STORAGE_KEY);
        this.currentRoom = null;
        this.clearChatMessages();
        this.emitRoomState(null);
        this.setStatus(this.user ? 'connected' : 'disconnected', 0);
        return;
      }

      // Unexpected drop: attempt exponential-backoff Colyseus reconnection inside the 20s race grace window
      this.setStatus('connecting', this.pingMs);
      void this.attemptReconnectWithBackoff(room.reconnectionToken);
    });

    this.startPingTimer();
  }

  private async attemptReconnectWithBackoff(token?: string) {
    if (!token || this.intentionalLeave || !this.user) {
      this.currentRoom = null;
      this.emitRoomState(null);
      this.setStatus('disconnected', 0);
      return;
    }

    const attemptId = ++this.connectAttemptId;
    // Totals ~18.15s (+ RTT) so transient drops stay inside the 20s server grace window
    const delays = [350, 800, 1500, 2500, 3500, 4500, 5000];
    let lastError: unknown = null;
    for (const delay of delays) {
      await new Promise((r) => {
        this.reconnectTimer = window.setTimeout(r, delay);
      });
      this.reconnectTimer = null;
      if (attemptId !== this.connectAttemptId || this.intentionalLeave || !this.user) return;
      try {
        const reconnected = await this.getClient().reconnect<ApexRoomSchemaType>(token);
        if (attemptId !== this.connectAttemptId || this.intentionalLeave) {
          void reconnected.leave(true).catch(() => {});
          return;
        }
        this.bindRoom(reconnected);
        return;
      } catch (err) {
        lastError = err;
        // Stop immediately if room was disposed or the seat/reconnection token expired
        if (this.isRoomGoneError(err) || this.isSeatExpiredError(err)) {
          break;
        }
      }
    }

    if (attemptId !== this.connectAttemptId) return;
    sessionStorage.removeItem(RECONNECT_STORAGE_KEY);
    this.currentRoom = null;
    this.clearChatMessages();
    this.emitRoomState(null);
    this.setStatus(
      this.isRoomGoneError(lastError) || this.isSeatExpiredError(lastError)
        ? 'connected'
        : 'disconnected',
      0
    );
    this.emitError(
      this.isRoomGoneError(lastError) || this.isSeatExpiredError(lastError)
        ? 'Your room session expired. Please create or rejoin a room.'
        : 'Lost connection to the multiplayer room for over 20s.'
    );
  }

  private startPingTimer() {
    this.stopPingTimer();
    this.pingTimer = window.setInterval(() => {
      if (this.room) {
        try {
          this.room.send('ping', { ts: performance.now() });
        } catch {
          // Ignore closed socket
        }
      }
    }, 3000);
  }

  private stopPingTimer() {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private async cleanupCurrentRoom(keepServerConnected: boolean) {
    this.stopPingTimer();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const existing = this.room;
    this.room = null;
    this.currentRoom = null;
    this.clearChatMessages();
    if (existing) {
      try {
        await existing.leave(true);
      } catch {
        // Ignore already-closed room
      }
    }
    this.emitRoomState(null);
    if (keepServerConnected) {
      this.setStatus('connected', this.pingMs);
    }
  }

  private clearChatMessages() {
    if (this.chatMessages.length === 0) return;
    this.chatMessages = [];
    this.emitChatMessages();
  }

  private emitChatMessages() {
    for (const l of this.listeners) {
      l.onChatMessages?.(this.chatMessages);
    }
  }

  private setStatus(status: 'disconnected' | 'connecting' | 'connected', pingMs: number) {
    this.status = status;
    this.pingMs = pingMs;
    for (const l of this.listeners) {
      l.onConnectionChange?.(status, pingMs);
    }
  }

  private emitRoomState(room: MultiplayerRoomState | null) {
    for (const l of this.listeners) {
      l.onRoomState?.(room);
    }
  }

  private emitError(message: string) {
    for (const l of this.listeners) {
      l.onError?.(message);
    }
  }
}

export const multiplayerClient = new ColyseusMultiplayerClient();

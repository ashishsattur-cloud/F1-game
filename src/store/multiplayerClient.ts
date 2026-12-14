import type { User } from 'firebase/auth';
import type { TireCompound } from '../types/game';
import type {
  ClientTelemetryFrame,
  MultiplayerClientMessage,
  MultiplayerImpulseEvent,
  MultiplayerRaceLaunchPayload,
  MultiplayerRoomSettings,
  MultiplayerRoomState,
  MultiplayerServerMessage,
  MultiplayerStandingEntry,
  VoiceSignalPayload,
} from '../types/multiplayer';
import { FirestoreMultiplayerTransport } from './firestoreMultiplayer';

type ConnectionStatus = 'disconnected' | 'connecting' | 'connected';
export type MultiplayerTransportKind = 'ws' | 'firestore';

export interface MultiplayerSessionCallbacks {
  onConnectionChange?: (status: ConnectionStatus, pingMs: number) => void;
  onRoomState?: (room: MultiplayerRoomState | null) => void;
  onRaceStart?: (payload: MultiplayerRaceLaunchPayload) => void;
  onRaceSnapshot?: (snap: Extract<MultiplayerServerMessage, { type: 'race:snapshot' }>) => void;
  onRaceCollision?: (event: MultiplayerImpulseEvent) => void;
  onRaceFinished?: (data: {
    results: MultiplayerStandingEntry[];
    fastestLapDriverId: string | null;
    fastestLapDriverCode: string | null;
    fastestLapTime: number | null;
  }) => void;
  onVoiceSignal?: (fromUid: string, payload: VoiceSignalPayload) => void;
  onError?: (message: string) => void;
}

class MultiplayerSocketService {
  private ws: WebSocket | null = null;
  private status: ConnectionStatus = 'disconnected';
  private transport: MultiplayerTransportKind = 'ws';
  private wsHasEverAuthed = false;
  private authed = false;
  private pingMs = 0;
  private pingTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private handshakeTimer: number | null = null;
  private user: User | null = null;
  private profile: {
    driverName: string;
    driverCode: string;
    driverNumber: number;
    friendCode: string;
    teamId: string;
  } | null = null;
  private activeRoom: MultiplayerRoomState | null = null;
  private pendingJoinCode: string | null = null;
  private listeners = new Set<MultiplayerSessionCallbacks>();
  private queuedMessages: MultiplayerClientMessage[] = [];

  private firestoreTransport = new FirestoreMultiplayerTransport({
    onRoomState: (room) => {
      if (this.transport !== 'firestore') return;
      this.activeRoom = room;
      for (const l of this.listeners) {
        l.onRoomState?.(room);
      }
    },
    onRaceStart: (payload) => {
      if (this.transport !== 'firestore') return;
      this.activeRoom = payload.room;
      for (const l of this.listeners) {
        l.onRoomState?.(payload.room);
        l.onRaceStart?.(payload);
      }
    },
    onRaceSnapshot: (snap) => {
      if (this.transport !== 'firestore') return;
      for (const l of this.listeners) {
        l.onRaceSnapshot?.(snap);
      }
    },
    onRaceCollision: (event) => {
      if (this.transport !== 'firestore') return;
      for (const l of this.listeners) {
        l.onRaceCollision?.(event);
      }
    },
    onRaceFinished: (data) => {
      if (this.transport !== 'firestore') return;
      for (const l of this.listeners) {
        l.onRaceFinished?.(data);
      }
    },
    onVoiceSignal: (fromUid, payload) => {
      if (this.transport !== 'firestore') return;
      for (const l of this.listeners) {
        l.onVoiceSignal?.(fromUid, payload);
      }
    },
    onError: (msg) => {
      if (this.transport !== 'firestore') return;
      this.emitError(msg);
    },
  });

  public subscribe(cb: MultiplayerSessionCallbacks): () => void {
    this.listeners.add(cb);
    cb.onConnectionChange?.(this.status, this.pingMs);
    cb.onRoomState?.(this.activeRoom);
    return () => {
      this.listeners.delete(cb);
    };
  }

  public getRoom(): MultiplayerRoomState | null {
    return this.activeRoom;
  }

  public getPingMs(): number {
    return this.pingMs;
  }

  public getStatus(): ConnectionStatus {
    return this.status;
  }

  public getTransport(): MultiplayerTransportKind {
    return this.transport;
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
    const userChanged = this.user?.uid !== user?.uid;
    this.user = user;
    this.profile = profile;
    this.firestoreTransport.setIdentity(user?.uid ?? null, profile);

    if (!user) {
      this.disconnect();
      return;
    }

    if (this.transport === 'firestore') {
      if (this.status !== 'connected') {
        this.status = 'connected';
        this.emitConnection();
      }
      return;
    }

    if (userChanged || !this.ws || this.ws.readyState === WebSocket.CLOSED) {
      this.connect();
    }
  }

  private emitConnection() {
    for (const l of this.listeners) {
      l.onConnectionChange?.(this.status, this.pingMs);
    }
  }

  private emitError(message: string) {
    for (const l of this.listeners) {
      l.onError?.(message);
    }
  }

  private clearTimers() {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.handshakeTimer !== null) {
      window.clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
  }

  private activateFirestoreFallback() {
    if (this.transport === 'firestore') return;
    this.clearTimers();
    this.stopPing();
    if (this.ws) {
      const deadWs = this.ws;
      this.ws = null;
      try {
        deadWs.close();
      } catch {
        // Ignore
      }
    }

    this.transport = 'firestore';
    this.authed = false;
    this.pingMs = 0;
    this.status = this.user ? 'connected' : 'disconnected';
    this.emitConnection();

    if (!this.user) return;

    const pending = [...this.queuedMessages];
    this.queuedMessages = [];
    const pendingJoin = this.pendingJoinCode;
    this.pendingJoinCode = null;

    if (pendingJoin && pending.length === 0) {
      void this.firestoreTransport.joinRoom(pendingJoin);
    }
    for (const msg of pending) {
      this.dispatchToFirestore(msg);
    }
  }

  private dispatchToFirestore(msg: MultiplayerClientMessage) {
    switch (msg.type) {
      case 'room:create':
        void this.firestoreTransport.createRoom(msg.settings, msg.startingCompound);
        return;
      case 'room:join':
        void this.firestoreTransport.joinRoom(msg.roomCode, msg.startingCompound);
        return;
      case 'room:leave':
        void this.firestoreTransport.leaveRoom();
        return;
      case 'room:update_settings':
        void this.firestoreTransport.updateSettings(msg.settings);
        return;
      case 'room:update_player':
        void this.firestoreTransport.updatePlayer({
          teamId: msg.teamId,
          startingCompound: msg.startingCompound,
          ready: msg.ready,
          driverName: msg.driverName,
          driverCode: msg.driverCode,
          driverNumber: msg.driverNumber,
        });
        return;
      case 'room:start':
        void this.firestoreTransport.startRace();
        return;
      case 'room:return_lobby':
        void this.firestoreTransport.returnToLobby();
        return;
      case 'race:telemetry':
        this.firestoreTransport.sendTelemetry(msg.frame);
        return;
      case 'voice:signal':
        void this.firestoreTransport.sendVoiceSignal(msg.targetUid, msg.payload);
        return;
    }
  }

  private async connect() {
    if (!this.user || !this.profile) return;
    if (this.transport === 'firestore') {
      this.status = 'connected';
      this.emitConnection();
      return;
    }
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.CONNECTING || this.ws.readyState === WebSocket.OPEN)
    ) {
      return;
    }

    this.clearTimers();

    this.status = 'connecting';
    this.authed = false;
    this.emitConnection();

    const customWsUrl = (import.meta.env.VITE_MULTIPLAYER_WS_URL as string | undefined)?.trim();
    const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = customWsUrl || `${wsProtocol}//${window.location.host}/ws`;

    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      this.activateFirestoreFallback();
      return;
    }
    this.ws = ws;

    // On static/serverless hosts like Vercel, /ws has no WebSocket upgrade handler;
    // fail over cleanly to Firestore Realtime Multiplayer if handshake does not complete.
    if (!this.wsHasEverAuthed) {
      this.handshakeTimer = window.setTimeout(() => {
        if (this.ws === ws && !this.authed) {
          this.activateFirestoreFallback();
        }
      }, 1800);
    }

    ws.onopen = async () => {
      if (this.ws !== ws || !this.user || !this.profile) return;
      try {
        const token = await this.user.getIdToken();
        if (ws.readyState !== WebSocket.OPEN || this.ws !== ws) return;
        ws.send(
          JSON.stringify({
            type: 'auth',
            token,
            profile: this.profile,
          })
        );
      } catch {
        if (!this.wsHasEverAuthed) {
          this.activateFirestoreFallback();
        } else {
          this.emitError('Failed to verify account session for multiplayer.');
          ws.close();
        }
      }
    };

    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      let msg: MultiplayerServerMessage;
      try {
        msg = JSON.parse(String(ev.data)) as MultiplayerServerMessage;
      } catch {
        return;
      }
      this.handleServerMessage(msg);
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.authed = false;
      this.stopPing();

      if (!this.wsHasEverAuthed) {
        this.activateFirestoreFallback();
        return;
      }

      this.status = 'disconnected';
      this.emitConnection();

      if (this.user && this.reconnectTimer === null) {
        this.reconnectTimer = window.setTimeout(() => {
          this.reconnectTimer = null;
          void this.connect();
        }, 2000);
      }
    };

    ws.onerror = () => {
      // onclose / handshakeTimer handles fallback cleanly
    };
  }

  public disconnect() {
    this.clearTimers();
    this.stopPing();
    void this.firestoreTransport.leaveRoom(true);
    this.firestoreTransport.cleanupSession();
    this.queuedMessages = [];
    this.pendingJoinCode = null;
    this.activeRoom = null;
    this.authed = false;
    this.wsHasEverAuthed = false;
    this.transport = 'ws';
    this.status = 'disconnected';
    if (this.ws) {
      const deadWs = this.ws;
      this.ws = null;
      try {
        deadWs.close();
      } catch {
        // Ignore
      }
    }
    this.emitConnection();
    for (const l of this.listeners) {
      l.onRoomState?.(null);
    }
  }

  private startPing() {
    this.stopPing();
    const sendPing = () => {
      this.sendRaw({ type: 'ping', ts: performance.now() });
    };
    sendPing();
    this.pingTimer = window.setInterval(sendPing, 3000);
  }

  private stopPing() {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private handleServerMessage(msg: MultiplayerServerMessage) {
    switch (msg.type) {
      case 'auth:ok': {
        this.clearTimers();
        this.wsHasEverAuthed = true;
        this.transport = 'ws';
        this.authed = true;
        this.status = 'connected';
        this.emitConnection();
        this.startPing();

        const rejoinCode = this.pendingJoinCode || this.activeRoom?.roomCode;
        if (rejoinCode && this.queuedMessages.length === 0) {
          this.sendRaw({ type: 'room:join', roomCode: rejoinCode });
        }
        this.pendingJoinCode = null;

        while (this.queuedMessages.length > 0) {
          const queued = this.queuedMessages.shift()!;
          this.sendRaw(queued);
        }
        return;
      }

      case 'auth:error':
        this.emitError(msg.message);
        return;

      case 'pong':
        this.pingMs = Math.max(1, Math.round(performance.now() - msg.ts));
        this.emitConnection();
        return;

      case 'room:state':
        this.activeRoom = msg.room;
        for (const l of this.listeners) {
          l.onRoomState?.(msg.room);
        }
        return;

      case 'room:left':
        this.activeRoom = null;
        for (const l of this.listeners) {
          l.onRoomState?.(null);
        }
        return;

      case 'room:error':
        this.emitError(msg.message);
        return;

      case 'race:start':
        this.activeRoom = msg.payload.room;
        for (const l of this.listeners) {
          l.onRoomState?.(msg.payload.room);
          l.onRaceStart?.(msg.payload);
        }
        return;

      case 'race:snapshot':
        for (const l of this.listeners) {
          l.onRaceSnapshot?.(msg);
        }
        return;

      case 'race:collision':
        for (const l of this.listeners) {
          l.onRaceCollision?.(msg.event);
        }
        return;

      case 'race:finished':
        for (const l of this.listeners) {
          l.onRaceFinished?.({
            results: msg.results,
            fastestLapDriverId: msg.fastestLapDriverId,
            fastestLapDriverCode: msg.fastestLapDriverCode,
            fastestLapTime: msg.fastestLapTime,
          });
        }
        return;

      case 'voice:signal':
        for (const l of this.listeners) {
          l.onVoiceSignal?.(msg.fromUid, msg.payload);
        }
        return;
    }
  }

  private sendRaw(msg: MultiplayerClientMessage) {
    if (this.transport === 'firestore') {
      this.dispatchToFirestore(msg);
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.authed) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private sendOrQueue(msg: MultiplayerClientMessage) {
    if (this.transport === 'firestore') {
      this.dispatchToFirestore(msg);
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.authed) {
      this.ws.send(JSON.stringify(msg));
    } else {
      this.queuedMessages.push(msg);
      void this.connect();
    }
  }

  public createRoom(settings?: Partial<MultiplayerRoomSettings>, startingCompound?: TireCompound) {
    this.sendOrQueue({ type: 'room:create', settings, startingCompound });
  }

  public joinRoom(roomCode: string, startingCompound?: TireCompound) {
    const clean = roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (this.transport === 'ws' && !this.authed) {
      this.pendingJoinCode = clean;
    }
    this.sendOrQueue({ type: 'room:join', roomCode: clean, startingCompound });
  }

  public leaveRoom() {
    this.activeRoom = null;
    this.pendingJoinCode = null;
    this.sendRaw({ type: 'room:leave' });
    for (const l of this.listeners) {
      l.onRoomState?.(null);
    }
  }

  public updateSettings(settings: Partial<MultiplayerRoomSettings>) {
    this.sendRaw({ type: 'room:update_settings', settings });
  }

  public updatePlayer(patch: {
    teamId?: string;
    startingCompound?: TireCompound;
    ready?: boolean;
    driverName?: string;
    driverCode?: string;
    driverNumber?: number;
  }) {
    this.sendRaw({ type: 'room:update_player', ...patch });
  }

  public startRace() {
    this.sendRaw({ type: 'room:start' });
  }

  public returnToLobby() {
    this.sendRaw({ type: 'room:return_lobby' });
  }

  public sendTelemetry(frame: ClientTelemetryFrame) {
    this.sendRaw({ type: 'race:telemetry', frame });
  }

  public sendVoiceSignal(targetUid: string, payload: VoiceSignalPayload) {
    this.sendRaw({ type: 'voice:signal', targetUid, payload });
  }
}

export const multiplayerClient = new MultiplayerSocketService();

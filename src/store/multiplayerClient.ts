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
} from '../types/multiplayer';

type ConnectionStatus = 'disconnected' | 'connecting' | 'connected';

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
  onError?: (message: string) => void;
}

class MultiplayerSocketService {
  private ws: WebSocket | null = null;
  private status: ConnectionStatus = 'disconnected';
  private authed = false;
  private pingMs = 0;
  private pingTimer: number | null = null;
  private reconnectTimer: number | null = null;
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

    if (!user) {
      this.disconnect();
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

  private async connect() {
    if (!this.user || !this.profile) return;
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.CONNECTING || this.ws.readyState === WebSocket.OPEN)
    ) {
      return;
    }

    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.status = 'connecting';
    this.authed = false;
    this.emitConnection();

    const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${wsProtocol}//${window.location.host}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = async () => {
      if (this.ws !== ws || !this.user || !this.profile) return;
      try {
        const token = await this.user.getIdToken();
        if (ws.readyState !== WebSocket.OPEN) return;
        ws.send(
          JSON.stringify({
            type: 'auth',
            token,
            profile: this.profile,
          })
        );
      } catch {
        this.emitError('Failed to verify account session for multiplayer.');
        ws.close();
      }
    };

    ws.onmessage = (ev) => {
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
      this.status = 'disconnected';
      this.emitConnection();
      this.stopPing();

      if (this.user && this.reconnectTimer === null) {
        this.reconnectTimer = window.setTimeout(() => {
          this.reconnectTimer = null;
          void this.connect();
        }, 2000);
      }
    };

    ws.onerror = () => {
      // onclose handles reconnect cleanly
    };
  }

  public disconnect() {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopPing();
    this.queuedMessages = [];
    this.pendingJoinCode = null;
    this.activeRoom = null;
    this.authed = false;
    this.status = 'disconnected';
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore
      }
      this.ws = null;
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
        this.authed = true;
        this.status = 'connected';
        this.emitConnection();
        this.startPing();

        // Rejoin active room automatically after transient disconnect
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
    }
  }

  private sendRaw(msg: MultiplayerClientMessage) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.authed) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private sendOrQueue(msg: MultiplayerClientMessage) {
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
    if (!this.authed) {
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
}

export const multiplayerClient = new MultiplayerSocketService();

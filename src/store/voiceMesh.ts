import type { MultiplayerRoomState, VoiceSignalPayload } from '../types/multiplayer';
import { getMultiplayerServerHttpUrl, multiplayerClient } from './multiplayerClient';

export interface VoicePeerView {
  uid: string;
  connectionState: RTCPeerConnectionState | 'new';
  micActive: boolean;
  isSpeaking: boolean;
  locallyMuted: boolean;
}

export interface VoiceMeshSnapshot {
  inRoom: boolean;
  roomCode: string | null;
  localMicActive: boolean;
  localMicPending: boolean;
  localSpeaking: boolean;
  reconnecting: boolean;
  lastRefreshAtMs: number | null;
  activeMicLabel: string | null;
  micError: string | null;
  audioBlocked: boolean;
  anyoneRemoteSpeaking: boolean;
  anyoneSpeaking: boolean;
  peers: Record<string, VoicePeerView>;
}

interface InternalPeer {
  uid: string;
  pc: RTCPeerConnection;
  sender: RTCRtpSender | null;
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  pendingIce: RTCIceCandidateInit[];
  remoteStream: MediaStream | null;
  audioEl: HTMLAudioElement | null;
  analyser: AnalyserNode | null;
  analyserSource: MediaStreamAudioSourceNode | null;
  analyserBuf: Uint8Array<ArrayBuffer> | null;
  connectionState: RTCPeerConnectionState | 'new';
  disconnectRetryTimer: number | null;
  micActive: boolean;
  isSpeaking: boolean;
  lastSpokeMs: number;
}

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  {
    urls: [
      'stun:stun.l.google.com:19302',
      'stun:stun1.l.google.com:19302',
      'stun:stun.cloudflare.com:3478',
    ],
  },
];

class VoiceMeshService {
  private roomCode: string | null = null;
  private localStream: MediaStream | null = null;
  private localAudioTrack: MediaStreamTrack | null = null;
  private localMicActive = false;
  private localMicPending = false;
  private localSpeaking = false;
  private localLastSpokeMs = 0;
  private reconnecting = false;
  private lastRefreshAtMs: number | null = null;
  private activeMicLabel: string | null = null;
  private activeMicDeviceId: string | null = null;
  private micDirtyFromDeviceChange = false;
  private micAcquireSeq = 0;
  private deviceChangeTimer: number | null = null;
  private micError: string | null = null;
  private audioBlocked = false;

  private audioCtx: AudioContext | null = null;
  private localAnalyser: AnalyserNode | null = null;
  private localAnalyserSource: MediaStreamAudioSourceNode | null = null;
  private localAnalyserBuf: Uint8Array<ArrayBuffer> | null = null;

  private iceServers: RTCIceServer[] = DEFAULT_ICE_SERVERS;
  private iceFetched = false;
  private iceFetchPromise: Promise<void> | null = null;

  private peers = new Map<string, InternalPeer>();
  private creatingPeers = new Set<string>();
  private locallyMutedUids = new Set<string>();
  private remoteMicKnown = new Map<string, boolean>();
  private pendingSignals = new Map<string, VoiceSignalPayload[]>();

  private listeners = new Set<(snap: VoiceMeshSnapshot) => void>();
  private vadTimer: number | null = null;
  private initialized = false;
  private domListenersBound = false;
  private deviceChangeBound = false;
  private unsubscribeMultiplayer: (() => void) | null = null;
  private currentRoom: MultiplayerRoomState | null = null;
  private audioHostEl: HTMLDivElement | null = null;

  private ensureAudioHost(): HTMLDivElement | null {
    if (typeof document === 'undefined' || !document.body) return null;
    if (!this.audioHostEl || !this.audioHostEl.isConnected) {
      const host = document.createElement('div');
      host.setAttribute('aria-hidden', 'true');
      host.style.position = 'fixed';
      host.style.width = '0';
      host.style.height = '0';
      host.style.overflow = 'hidden';
      host.style.pointerEvents = 'none';
      host.style.opacity = '0';
      document.body.appendChild(host);
      this.audioHostEl = host;
    }
    return this.audioHostEl;
  }

  private handleResumeAudio = () => {
    this.resumeAudioPlayback();
  };

  private bindGlobalListeners() {
    if (typeof window !== 'undefined' && !this.domListenersBound) {
      window.addEventListener('pointerdown', this.handleResumeAudio, { passive: true });
      window.addEventListener('keydown', this.handleResumeAudio, { passive: true });
      this.domListenersBound = true;
    }

    if (
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices?.addEventListener &&
      !this.deviceChangeBound
    ) {
      navigator.mediaDevices.addEventListener('devicechange', this.handleDeviceChange);
      this.deviceChangeBound = true;
    }
  }

  private detachGlobalListeners() {
    if (typeof window !== 'undefined' && this.domListenersBound) {
      window.removeEventListener('pointerdown', this.handleResumeAudio);
      window.removeEventListener('keydown', this.handleResumeAudio);
      this.domListenersBound = false;
    }

    if (
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices?.removeEventListener &&
      this.deviceChangeBound
    ) {
      navigator.mediaDevices.removeEventListener('devicechange', this.handleDeviceChange);
      this.deviceChangeBound = false;
    }
  }

  private ensureInitialized() {
    if (!this.initialized) {
      this.initialized = true;
      this.unsubscribeMultiplayer = multiplayerClient.subscribe({
        onRoomState: (room) => {
          this.syncWithRoom(room);
        },
        onVoiceSignal: (fromUid, payload) => {
          void this.handleIncomingSignal(fromUid, payload);
        },
      });
    }
    this.bindGlobalListeners();
  }

  private handleDeviceChange = () => {
    if (!this.roomCode) return;
    if (!this.localMicActive) {
      this.micDirtyFromDeviceChange = true;
      return;
    }
    if (this.deviceChangeTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.deviceChangeTimer);
    }
    this.deviceChangeTimer = window.setTimeout(() => {
      this.deviceChangeTimer = null;
      void this.syncMicWithDefaultDevice();
    }, 350);
  };

  private async syncMicWithDefaultDevice(): Promise<void> {
    if (!this.roomCode || !this.localMicActive) return;
    try {
      let shouldReacquire =
        !this.localAudioTrack || this.localAudioTrack.readyState !== 'live';
      if (!shouldReacquire && navigator.mediaDevices?.enumerateDevices) {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const inputs = devices.filter((d) => d.kind === 'audioinput');
        const defaultInput = inputs.find((d) => d.deviceId === 'default') ?? inputs[0] ?? null;
        if (defaultInput) {
          const currentLabel = this.activeMicLabel || '';
          if (
            defaultInput.deviceId !== 'default' &&
            this.activeMicDeviceId &&
            defaultInput.deviceId !== this.activeMicDeviceId
          ) {
            shouldReacquire = true;
          } else if (
            defaultInput.label &&
            currentLabel &&
            defaultInput.label !== currentLabel &&
            !currentLabel.includes(defaultInput.label) &&
            !defaultInput.label.includes(currentLabel)
          ) {
            shouldReacquire = true;
          }
        }
      }
      if (shouldReacquire) {
        await this.acquireFreshLocalTrack(true);
      }
    } catch {
      // Ignore enumeration errors on restricted browsers
    }
  }

  private releaseLocalStream() {
    if (this.localAudioTrack) {
      this.localAudioTrack.onended = null;
      this.localAudioTrack = null;
    }
    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => t.stop());
      this.localStream = null;
    }
    try {
      this.localAnalyserSource?.disconnect();
    } catch {
      // Ignore
    }
    this.localAnalyserSource = null;
    this.localAnalyser = null;
    this.localAnalyserBuf = null;
    this.activeMicLabel = null;
    this.activeMicDeviceId = null;
  }

  private async acquireFreshLocalTrack(enableImmediately: boolean): Promise<MediaStreamTrack | null> {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      this.micError = 'Microphone capture requires a secure HTTPS browser context.';
      this.emitSnapshot();
      return null;
    }

    const seq = ++this.micAcquireSeq;
    this.localMicPending = true;
    this.emitSnapshot();

    // Release old track first so OS headsets/USB mics unlock cleanly before opening the new default
    this.releaseLocalStream();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });

      const track = stream.getAudioTracks()[0] ?? null;
      if (!track || !this.roomCode || seq !== this.micAcquireSeq) {
        stream.getTracks().forEach((t) => t.stop());
        return null;
      }

      track.enabled = enableImmediately;
      track.onended = () => {
        if (this.localAudioTrack !== track) return;
        this.micDirtyFromDeviceChange = true;
        if (this.roomCode && this.localMicActive) {
          void this.acquireFreshLocalTrack(true);
        }
      };

      this.localStream = stream;
      this.localAudioTrack = track;
      this.activeMicLabel = track.label || 'Default Microphone';
      this.activeMicDeviceId = track.getSettings?.().deviceId ?? null;
      this.micDirtyFromDeviceChange = false;
      this.micError = null;
      this.attachLocalAnalyser(stream);

      for (const p of this.peers.values()) {
        if (p.sender) {
          void p.sender.replaceTrack(track).catch(() => {});
        }
      }
      return track;
    } catch (err) {
      if (seq !== this.micAcquireSeq) return null;
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        this.micError =
          'Microphone access blocked. Allow microphone in your browser site settings and tap the mic button again.';
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        this.micError = 'No microphone device found.';
      } else if (name === 'NotReadableError' || name === 'TrackStartError') {
        this.micError = 'Selected microphone is busy or unavailable. Try Refresh Voice.';
      } else {
        this.micError = 'Unable to access microphone.';
      }
      return null;
    } finally {
      if (seq === this.micAcquireSeq) {
        this.localMicPending = false;
      }
      this.emitSnapshot();
    }
  }

  public resumeAudioPlayback() {
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => {});
    }
    let clearedBlock = false;
    for (const [uid, p] of this.peers.entries()) {
      if (p.audioEl && p.remoteStream) {
        const muted = this.locallyMutedUids.has(uid);
        p.audioEl.muted = muted;
        p.audioEl.volume = muted ? 0 : 1;
        if (p.audioEl.paused) {
          void p.audioEl
            .play()
            .then(() => {
              if (this.audioBlocked) {
                this.audioBlocked = false;
                this.emitSnapshot();
              }
            })
            .catch(() => {});
        } else {
          clearedBlock = true;
        }
      }
    }
    if (clearedBlock && this.audioBlocked) {
      this.audioBlocked = false;
      this.emitSnapshot();
    }
  }

  public subscribe(cb: (snap: VoiceMeshSnapshot) => void): () => void {
    this.ensureInitialized();
    this.listeners.add(cb);
    cb(this.getSnapshot());
    return () => {
      this.listeners.delete(cb);
    };
  }

  public getSnapshot(): VoiceMeshSnapshot {
    const peerViews: Record<string, VoicePeerView> = {};
    let anyoneRemoteSpeaking = false;

    for (const [uid, p] of this.peers.entries()) {
      const locallyMuted = this.locallyMutedUids.has(uid);
      const speaking = !locallyMuted && p.isSpeaking;
      if (speaking) anyoneRemoteSpeaking = true;
      peerViews[uid] = {
        uid,
        connectionState: p.connectionState,
        micActive: p.micActive,
        isSpeaking: speaking,
        locallyMuted,
      };
    }

    const localSpk = this.localMicActive && this.localSpeaking;
    return {
      inRoom: Boolean(this.roomCode),
      roomCode: this.roomCode,
      localMicActive: this.localMicActive,
      localMicPending: this.localMicPending,
      localSpeaking: localSpk,
      reconnecting: this.reconnecting,
      lastRefreshAtMs: this.lastRefreshAtMs,
      activeMicLabel: this.activeMicLabel,
      micError: this.micError,
      audioBlocked: this.audioBlocked,
      anyoneRemoteSpeaking,
      anyoneSpeaking: anyoneRemoteSpeaking || localSpk,
      peers: peerViews,
    };
  }

  public isAnyoneSpeakingForDucking(): boolean {
    if (!this.roomCode) return false;
    for (const [uid, p] of this.peers.entries()) {
      if (!this.locallyMutedUids.has(uid) && p.isSpeaking) {
        return true;
      }
    }
    return false;
  }

  public clearError() {
    this.micError = null;
    this.emitSnapshot();
  }

  public async toggleMic(): Promise<void> {
    this.ensureInitialized();
    if (!this.roomCode) return;

    if (this.localMicActive) {
      this.localMicActive = false;
      this.localSpeaking = false;
      if (this.localAudioTrack) {
        this.localAudioTrack.enabled = false;
      }
      this.broadcastMicState(false);
      this.emitSnapshot();
      return;
    }

    this.micError = null;
    const needsFreshTrack =
      !this.localAudioTrack ||
      this.localAudioTrack.readyState !== 'live' ||
      this.micDirtyFromDeviceChange;
    if (needsFreshTrack) {
      const acquired = await this.acquireFreshLocalTrack(true);
      if (!acquired) {
        return;
      }
    }

    if (this.localAudioTrack) {
      this.localAudioTrack.enabled = true;
      this.localMicActive = true;
      await this.ensureIceServers();
      const myUid = multiplayerClient.getUid();
      if (myUid && this.currentRoom && this.currentRoom.roomCode === this.roomCode) {
        for (const p of this.currentRoom.players) {
          if (p.uid !== myUid && p.connected) {
            if (!this.peers.has(p.uid)) {
              this.createPeer(myUid, p.uid);
            } else {
              const existing = this.peers.get(p.uid);
              if (existing?.sender) {
                void existing.sender.replaceTrack(this.localAudioTrack).catch(() => {});
              }
            }
          }
        }
      }
      this.broadcastMicState(true);
    }
    this.emitSnapshot();
  }

  public togglePeerMute(peerUid: string) {
    this.ensureInitialized();
    if (this.locallyMutedUids.has(peerUid)) {
      this.locallyMutedUids.delete(peerUid);
    } else {
      this.locallyMutedUids.add(peerUid);
    }
    const peer = this.peers.get(peerUid);
    if (peer) {
      const muted = this.locallyMutedUids.has(peerUid);
      if (peer.audioEl) {
        peer.audioEl.muted = muted;
        peer.audioEl.volume = muted ? 0 : 1;
        if (!muted && peer.audioEl.paused && peer.remoteStream) {
          void peer.audioEl.play().catch(() => {});
        }
      }
    }
    this.emitSnapshot();
  }

  public async reconnectVoice(): Promise<void> {
    this.ensureInitialized();
    if (!this.roomCode || !this.currentRoom || this.reconnecting) return;

    this.reconnecting = true;
    this.micError = null;
    this.audioBlocked = false;
    this.emitSnapshot();

    try {
      this.ensureAudioContext();
      this.iceFetched = false;
      await this.ensureIceServers();

      // Re-acquire the active default microphone whenever voice is live or the previous track died
      if (
        this.localMicActive ||
        (this.localAudioTrack && this.localAudioTrack.readyState !== 'live') ||
        this.micDirtyFromDeviceChange
      ) {
        const refreshed = await this.acquireFreshLocalTrack(this.localMicActive);
        if (!refreshed && this.localMicActive) {
          this.localMicActive = false;
          this.localSpeaking = false;
          this.broadcastMicState(false);
        }
      }

      const myUid = multiplayerClient.getUid();
      if (!myUid || !this.currentRoom || !this.roomCode) return;

      const targets = this.currentRoom.players.filter(
        (p) =>
          p.uid !== myUid &&
          p.connected &&
          (this.localMicActive ||
            p.micActive === true ||
            this.remoteMicKnown.get(p.uid) === true ||
            this.peers.has(p.uid))
      );

      // Tell remote peers to tear down their stale connection too, so both sides start clean
      for (const p of targets) {
        multiplayerClient.sendVoiceSignal(p.uid, { kind: 'reset' });
      }
      for (const uid of Array.from(this.peers.keys())) {
        this.closePeer(uid);
      }

      await new Promise((r) => window.setTimeout(r, 90));
      if (!this.roomCode || !this.currentRoom) return;

      for (const p of targets) {
        if (this.currentRoom.players.some((cur) => cur.uid === p.uid && cur.connected)) {
          this.createPeer(myUid, p.uid);
        }
      }

      this.broadcastMicState(this.localMicActive);
      this.resumeAudioPlayback();
      this.lastRefreshAtMs = Date.now();
    } finally {
      this.reconnecting = false;
      this.emitSnapshot();
    }
  }

  private emitSnapshot() {
    const snap = this.getSnapshot();
    for (const cb of this.listeners) {
      cb(snap);
    }
  }

  private broadcastMicState(micActive: boolean) {
    // Always inform the room server so ALL current & newly joined peers receive mic status
    multiplayerClient.sendMicState(micActive);
    for (const uid of this.peers.keys()) {
      multiplayerClient.sendVoiceSignal(uid, { kind: 'mic_state', micActive });
    }
  }

  private async ensureIceServers(): Promise<void> {
    if (this.iceFetched) return;
    if (this.iceFetchPromise) return this.iceFetchPromise;

    this.iceFetchPromise = (async () => {
      try {
        const token = await multiplayerClient.getAuthToken();
        if (!token) return;
        const resp = await fetch(`${getMultiplayerServerHttpUrl()}/api/voice-ice`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (resp.ok) {
          const data = (await resp.json()) as { iceServers?: RTCIceServer[] };
          if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
            this.iceServers = data.iceServers;
          }
        }
      } catch {
        // Public STUN fallback works out-of-the-box on static/Vercel hosts
      } finally {
        this.iceFetched = true;
        this.iceFetchPromise = null;
      }
    })();

    return this.iceFetchPromise;
  }

  private syncWithRoom(room: MultiplayerRoomState | null) {
    this.currentRoom = room;
    const myUid = multiplayerClient.getUid();

    if (!room || !myUid) {
      this.teardownAll();
      return;
    }

    if (this.roomCode !== room.roomCode) {
      this.teardownAll();
      this.roomCode = room.roomCode;
      this.bindGlobalListeners();
      this.startVadLoop();
    }

    const activeRemoteUids = new Set(
      room.players.filter((p) => p.uid !== myUid && p.connected).map((p) => p.uid)
    );

    // Seed known remote mic states from server room state so late joiners never miss active mics
    for (const p of room.players) {
      if (p.uid !== myUid && typeof p.micActive === 'boolean') {
        this.remoteMicKnown.set(p.uid, p.micActive);
        const existingPeer = this.peers.get(p.uid);
        if (existingPeer) {
          existingPeer.micActive = p.micActive;
          if (!p.micActive) {
            existingPeer.isSpeaking = false;
          }
        }
      }
    }

    // Close dropped or disconnected peers
    for (const uid of Array.from(this.peers.keys())) {
      if (!activeRemoteUids.has(uid)) {
        this.closePeer(uid);
      }
    }

    // On-demand voice signaling: establish WebRTC peers if our mic is ON
    // or a remote teammate is transmitting voice.
    const needsOnDemandPeers = room.players.some(
      (p) =>
        p.uid !== myUid &&
        p.connected &&
        !this.peers.has(p.uid) &&
        !this.creatingPeers.has(p.uid) &&
        (this.localMicActive || p.micActive === true || this.remoteMicKnown.get(p.uid) === true)
    );

    if (needsOnDemandPeers) {
      void this.ensureIceServers().then(() => {
        if (!this.currentRoom || this.currentRoom.roomCode !== room.roomCode) return;
        const latestUid = multiplayerClient.getUid();
        if (!latestUid) return;

        for (const p of this.currentRoom.players) {
          if (
            p.uid !== latestUid &&
            p.connected &&
            !this.peers.has(p.uid) &&
            !this.creatingPeers.has(p.uid) &&
            (this.localMicActive || p.micActive === true || this.remoteMicKnown.get(p.uid) === true)
          ) {
            this.createPeer(latestUid, p.uid);
          }
        }
        this.emitSnapshot();
      });
    }

    this.emitSnapshot();
  }

  private createPeer(myUid: string, peerUid: string) {
    if (
      this.peers.has(peerUid) ||
      this.creatingPeers.has(peerUid) ||
      typeof RTCPeerConnection === 'undefined'
    ) {
      return;
    }
    this.creatingPeers.add(peerUid);

    try {
      const pc = new RTCPeerConnection({ iceServers: this.iceServers });
      const transceiver = pc.addTransceiver('audio', { direction: 'sendrecv' });
      const sender = transceiver.sender;
      if (this.localAudioTrack) {
        void sender.replaceTrack(this.localAudioTrack).catch(() => {});
      }

      const peer: InternalPeer = {
        uid: peerUid,
        pc,
        sender,
        polite: myUid < peerUid,
        makingOffer: false,
        ignoreOffer: false,
        pendingIce: [],
        remoteStream: null,
        audioEl: null,
        analyser: null,
        analyserSource: null,
        analyserBuf: null,
        connectionState: 'new',
        disconnectRetryTimer: null,
        micActive: this.remoteMicKnown.get(peerUid) ?? false,
        isSpeaking: false,
        lastSpokeMs: 0,
      };

      this.peers.set(peerUid, peer);
      this.bindPeerHandlers(peer, peerUid);
    } finally {
      this.creatingPeers.delete(peerUid);
    }
  }

  private bindPeerHandlers(peer: InternalPeer, peerUid: string) {
    const { pc } = peer;

    pc.onnegotiationneeded = async () => {
      if (this.peers.get(peerUid) !== peer) return;
      try {
        peer.makingOffer = true;
        await pc.setLocalDescription();
        if (pc.localDescription?.sdp) {
          multiplayerClient.sendVoiceSignal(peerUid, {
            kind: 'offer',
            sdp: pc.localDescription.sdp,
          });
        }
      } catch {
        // Ignore transient negotiation race
      } finally {
        peer.makingOffer = false;
      }
    };

    pc.onicecandidate = ({ candidate }) => {
      if (!candidate || this.peers.get(peerUid) !== peer) return;
      multiplayerClient.sendVoiceSignal(peerUid, {
        kind: 'ice',
        candidate: candidate.toJSON(),
      });
    };

    pc.onconnectionstatechange = () => {
      if (this.peers.get(peerUid) !== peer) return;
      peer.connectionState = pc.connectionState;
      if (pc.connectionState === 'connected') {
        if (peer.disconnectRetryTimer !== null) {
          window.clearTimeout(peer.disconnectRetryTimer);
          peer.disconnectRetryTimer = null;
        }
        multiplayerClient.sendVoiceSignal(peerUid, {
          kind: 'mic_state',
          micActive: this.localMicActive,
        });
        if (peer.audioEl && peer.remoteStream && peer.audioEl.paused) {
          this.tryPlayPeerAudio(peer, peerUid);
        }
      } else if (pc.connectionState === 'disconnected') {
        if (peer.disconnectRetryTimer === null && typeof window !== 'undefined') {
          peer.disconnectRetryTimer = window.setTimeout(() => {
            peer.disconnectRetryTimer = null;
            if (
              this.peers.get(peerUid) === peer &&
              (peer.pc.connectionState === 'disconnected' || peer.pc.connectionState === 'failed')
            ) {
              try {
                peer.pc.restartIce();
              } catch {
                // Ignore closed peer
              }
            }
          }, 3200);
        }
      } else if (pc.connectionState === 'failed') {
        if (peer.disconnectRetryTimer !== null) {
          window.clearTimeout(peer.disconnectRetryTimer);
          peer.disconnectRetryTimer = null;
        }
        try {
          pc.restartIce();
        } catch {
          // Ignore closed peer
        }
      }
      this.emitSnapshot();
    };

    pc.ontrack = (ev) => {
      if (this.peers.get(peerUid) !== peer) return;
      const stream = ev.streams[0] ?? new MediaStream([ev.track]);
      peer.remoteStream = stream;

      if (!peer.audioEl && typeof document !== 'undefined') {
        const audio = document.createElement('audio');
        audio.autoplay = true;
        audio.setAttribute('playsinline', 'true');
        const host = this.ensureAudioHost();
        if (host) {
          host.appendChild(audio);
        }
        peer.audioEl = audio;
      }

      // Passive speaking-level analyser ONLY — audio output always goes through native <audio>
      this.attachRemoteAnalyser(peer, stream);

      if (peer.audioEl) {
        peer.audioEl.srcObject = stream;
        this.tryPlayPeerAudio(peer, peerUid);
      }

      ev.track.onunmute = () => {
        if (this.peers.get(peerUid) !== peer) return;
        this.ensureAudioContext();
        if (peer.audioEl && peer.remoteStream) {
          this.tryPlayPeerAudio(peer, peerUid);
        }
        this.emitSnapshot();
      };

      stream.onaddtrack = () => {
        if (this.peers.get(peerUid) !== peer) return;
        this.attachRemoteAnalyser(peer, stream);
        if (peer.audioEl) {
          this.tryPlayPeerAudio(peer, peerUid);
        }
      };

      this.emitSnapshot();
    };

    // Share current local mic status with the peer
    multiplayerClient.sendVoiceSignal(peerUid, {
      kind: 'mic_state',
      micActive: this.localMicActive,
    });

    const queued = this.pendingSignals.get(peerUid);
    if (queued && queued.length > 0) {
      this.pendingSignals.delete(peerUid);
      for (const sig of queued) {
        void this.handleIncomingSignal(peerUid, sig);
      }
    }
  }

  private tryPlayPeerAudio(peer: InternalPeer, peerUid: string) {
    if (!peer.audioEl) return;
    const muted = this.locallyMutedUids.has(peerUid);
    peer.audioEl.muted = muted;
    peer.audioEl.volume = muted ? 0 : 1;
    void peer.audioEl
      .play()
      .then(() => {
        if (this.audioBlocked) {
          this.audioBlocked = false;
          this.emitSnapshot();
        }
      })
      .catch((err) => {
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' && !this.audioBlocked) {
          this.audioBlocked = true;
          this.emitSnapshot();
        }
      });
  }

  private async handleIncomingSignal(fromUid: string, payload: VoiceSignalPayload) {
    if (!this.roomCode) return;

    if (payload.kind === 'reset') {
      const myUid = multiplayerClient.getUid();
      this.closePeer(fromUid);
      this.pendingSignals.delete(fromUid);
      const inRoom = this.currentRoom?.players.some((p) => p.uid === fromUid && p.connected);
      if (
        myUid &&
        inRoom &&
        (this.localMicActive || this.remoteMicKnown.get(fromUid) === true)
      ) {
        await this.ensureIceServers();
        if (this.roomCode && !this.peers.has(fromUid) && !this.creatingPeers.has(fromUid)) {
          this.createPeer(myUid, fromUid);
        }
      }
      this.emitSnapshot();
      return;
    }

    if (payload.kind === 'mic_state') {
      this.remoteMicKnown.set(fromUid, payload.micActive);
      const existing = this.peers.get(fromUid);
      if (existing) {
        existing.micActive = payload.micActive;
        if (!payload.micActive) {
          existing.isSpeaking = false;
        }
        this.emitSnapshot();
      } else if (payload.micActive) {
        const myUid = multiplayerClient.getUid();
        const inRoom = this.currentRoom?.players.some((p) => p.uid === fromUid && p.connected);
        if (myUid && inRoom) {
          await this.ensureIceServers();
          if (!this.peers.has(fromUid) && !this.creatingPeers.has(fromUid)) {
            this.createPeer(myUid, fromUid);
          }
          this.emitSnapshot();
        }
      }
      return;
    }

    let peer = this.peers.get(fromUid);
    if (!peer) {
      const myUid = multiplayerClient.getUid();
      const inRoom = this.currentRoom?.players.some((p) => p.uid === fromUid);
      if (!myUid || !inRoom) {
        const q = this.pendingSignals.get(fromUid) ?? [];
        if (q.length < 24) {
          q.push(payload);
          this.pendingSignals.set(fromUid, q);
        }
        return;
      }
      await this.ensureIceServers();
      if (!this.peers.has(fromUid) && !this.creatingPeers.has(fromUid)) {
        this.createPeer(myUid, fromUid);
      }
      peer = this.peers.get(fromUid);
      if (!peer) {
        const q = this.pendingSignals.get(fromUid) ?? [];
        if (q.length < 24) {
          q.push(payload);
          this.pendingSignals.set(fromUid, q);
        }
        return;
      }
    }

    const { pc } = peer;
    try {
      if (payload.kind === 'offer') {
        const offerCollision = peer.makingOffer || pc.signalingState !== 'stable';
        peer.ignoreOffer = !peer.polite && offerCollision;
        if (peer.ignoreOffer) return;

        await pc.setRemoteDescription({ type: 'offer', sdp: payload.sdp });
        await this.flushPendingIce(peer);
        await pc.setLocalDescription();
        if (pc.localDescription?.sdp) {
          multiplayerClient.sendVoiceSignal(fromUid, {
            kind: 'answer',
            sdp: pc.localDescription.sdp,
          });
        }
      } else if (payload.kind === 'answer') {
        if (pc.signalingState === 'have-local-offer') {
          await pc.setRemoteDescription({ type: 'answer', sdp: payload.sdp });
          await this.flushPendingIce(peer);
        }
      } else if (payload.kind === 'ice') {
        if (!pc.remoteDescription) {
          if (peer.pendingIce.length < 40) {
            peer.pendingIce.push(payload.candidate);
          }
          return;
        }
        try {
          await pc.addIceCandidate(payload.candidate);
        } catch (err) {
          if (!peer.ignoreOffer) {
            console.warn('WebRTC ICE candidate warning:', err);
          }
        }
      }
    } catch {
      // Recover gracefully on transient signaling collision
    }
  }

  private async flushPendingIce(peer: InternalPeer) {
    while (peer.pendingIce.length > 0) {
      const cand = peer.pendingIce.shift()!;
      try {
        await peer.pc.addIceCandidate(cand);
      } catch {
        // Ignore stale candidate
      }
    }
  }

  private ensureAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.audioCtx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      this.audioCtx = new Ctx();
    }
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  private attachLocalAnalyser(stream: MediaStream) {
    const ctx = this.ensureAudioContext();
    if (!ctx) return;
    try {
      this.localAnalyserSource?.disconnect();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      this.localAnalyserSource = source;
      this.localAnalyser = analyser;
      this.localAnalyserBuf = new Uint8Array(new ArrayBuffer(analyser.fftSize));
    } catch {
      // Ignore Web Audio analyser errors
    }
  }

  private attachRemoteAnalyser(peer: InternalPeer, stream: MediaStream) {
    // Passive tap ONLY: never connect remote WebRTC audio to ctx.destination,
    // because suspended AudioContext or Chromium graph glitches silently mute playback.
    const ctx = this.ensureAudioContext();
    if (!ctx) return;
    try {
      peer.analyserSource?.disconnect();
      peer.analyser?.disconnect();

      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);

      peer.analyserSource = source;
      peer.analyser = analyser;
      peer.analyserBuf = new Uint8Array(new ArrayBuffer(analyser.fftSize));
    } catch {
      // Ignore analyser failures; native <audio> playback remains unaffected
    }
  }

  private computeRms(analyser: AnalyserNode, buf: Uint8Array<ArrayBuffer>): number {
    analyser.getByteTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) {
      const v = (buf[i] - 128) / 128;
      sum += v * v;
    }
    return Math.sqrt(sum / buf.length);
  }

  private startVadLoop() {
    if (this.vadTimer !== null || typeof window === 'undefined') return;
    this.vadTimer = window.setInterval(() => {
      const now = performance.now();
      let changed = false;

      if (this.localMicActive && this.localAnalyser && this.localAnalyserBuf) {
        const rms = this.computeRms(this.localAnalyser, this.localAnalyserBuf);
        if (rms > 0.022) {
          this.localLastSpokeMs = now;
        }
        const nextLocal = now - this.localLastSpokeMs < 360;
        if (nextLocal !== this.localSpeaking) {
          this.localSpeaking = nextLocal;
          changed = true;
        }
      } else if (this.localSpeaking) {
        this.localSpeaking = false;
        changed = true;
      }

      for (const [uid, peer] of this.peers.entries()) {
        if (this.locallyMutedUids.has(uid) || !peer.micActive) {
          if (peer.isSpeaking) {
            peer.isSpeaking = false;
            changed = true;
          }
          continue;
        }
        if (peer.analyser && peer.analyserBuf) {
          const rms = this.computeRms(peer.analyser, peer.analyserBuf);
          if (rms > 0.018) {
            peer.lastSpokeMs = now;
          }
          const nextRemote = now - peer.lastSpokeMs < 460;
          if (nextRemote !== peer.isSpeaking) {
            peer.isSpeaking = nextRemote;
            changed = true;
          }
        }
      }

      if (changed) {
        this.emitSnapshot();
      }
    }, 65);
  }

  private stopVadLoop() {
    if (this.vadTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.vadTimer);
      this.vadTimer = null;
    }
  }

  private closePeer(uid: string) {
    const peer = this.peers.get(uid);
    if (!peer) return;
    this.peers.delete(uid);

    if (peer.disconnectRetryTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(peer.disconnectRetryTimer);
      peer.disconnectRetryTimer = null;
    }

    try {
      peer.analyserSource?.disconnect();
      peer.analyser?.disconnect();
    } catch {
      // Ignore
    }
    if (peer.audioEl) {
      try {
        peer.audioEl.pause();
        peer.audioEl.srcObject = null;
        peer.audioEl.remove();
      } catch {
        // Ignore
      }
      peer.audioEl = null;
    }
    try {
      peer.pc.close();
    } catch {
      // Ignore
    }
  }

  private teardownAll() {
    this.stopVadLoop();
    this.detachGlobalListeners();
    for (const uid of Array.from(this.peers.keys())) {
      this.closePeer(uid);
    }

    if (this.audioHostEl) {
      try {
        this.audioHostEl.remove();
      } catch {
        // Ignore
      }
      this.audioHostEl = null;
    }

    if (this.deviceChangeTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.deviceChangeTimer);
      this.deviceChangeTimer = null;
    }
    this.micAcquireSeq += 1;
    this.releaseLocalStream();

    this.localMicActive = false;
    this.localMicPending = false;
    this.localSpeaking = false;
    this.reconnecting = false;
    this.micDirtyFromDeviceChange = false;
    this.micError = null;
    this.audioBlocked = false;
    this.roomCode = null;
    this.creatingPeers.clear();
    this.remoteMicKnown.clear();
    this.pendingSignals.clear();
    this.locallyMutedUids.clear();

    if (this.audioCtx) {
      const ctx = this.audioCtx;
      this.audioCtx = null;
      void ctx.close().catch(() => {});
    }

    this.emitSnapshot();
  }

  public dispose() {
    this.teardownAll();
    if (this.unsubscribeMultiplayer) {
      this.unsubscribeMultiplayer();
      this.unsubscribeMultiplayer = null;
    }
    this.initialized = false;
  }
}

export const voiceMesh = new VoiceMeshService();

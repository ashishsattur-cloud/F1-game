import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  Flag,
  LogOut,
  Mic,
  MicOff,
  RefreshCw,
  Send,
  Shield,
  Trophy,
  UserCheck,
  UserPlus,
  UserX,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  CareerState,
  CircuitId,
  CloudAccountMeta,
  PublicDriverProfile,
  TireCompound,
  WeatherPreset,
} from '../types/game';
import {
  FriendSnapshot,
  FriendshipDoc,
  MultiplayerRoomState,
  RoomInviteDoc,
} from '../types/multiplayer';
import {
  CIRCUIT_ORDER,
  CIRCUITS,
  TEAMS,
  TIRE_COMPOUND_SPECS,
} from '../data/teamsAndCircuits';
import {
  getEffectiveOnlineStatus,
  getFriendshipPairId,
  sendRoomInviteToFriendCode,
  sendRoomInviteToUid,
} from '../store/cloudCareer';
import { multiplayerClient } from '../store/multiplayerClient';
import { voiceMesh, type VoiceMeshSnapshot } from '../store/voiceMesh';
import { sampleSmoothCircuit2D } from '../engine/trackSpline';
import RoomChatDrawer from './RoomChatDrawer';

interface MultiplayerLobbyPanelProps {
  career: CareerState;
  accountMeta: CloudAccountMeta;
  pendingInvites: RoomInviteDoc[];
  friendships: FriendshipDoc[];
  friendProfiles: Record<string, PublicDriverProfile>;
  onAcceptInvite: (invite: RoomInviteDoc, startingCompound: TireCompound) => void;
  onDeclineInvite: (invite: RoomInviteDoc) => void;
  onSendFriendRequest: (
    target: FriendSnapshot
  ) => Promise<{ ok: boolean; status?: 'pending' | 'accepted'; message: string }>;
  onAcceptFriendRequest: (pairId: string) => Promise<void>;
  onRemoveFriendship: (pairId: string) => Promise<void>;
  onPreviewSetup?: (teamId: string, compound: TireCompound) => void;
}

function buildMiniPath(circuitId: CircuitId): string {
  const pts = sampleSmoothCircuit2D(CIRCUITS[circuitId].points, 200);
  let minX = Infinity,
    maxX = -Infinity,
    minZ = Infinity,
    maxZ = -Infinity;
  pts.forEach((p) => {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  });
  const w = Math.max(1, maxX - minX);
  const h = Math.max(1, maxZ - minZ);
  const pad = 12;
  const scale = Math.min((120 - pad * 2) / w, (80 - pad * 2) / h);
  const offsetX = (120 - w * scale) / 2 - minX * scale;
  const offsetY = (80 - h * scale) / 2 - minZ * scale;

  return (
    pts
      .map((p, idx) => {
        const x = (p.x * scale + offsetX).toFixed(1);
        const y = (p.z * scale + offsetY).toFixed(1);
        return `${idx === 0 ? 'M' : 'L'}${x},${y}`;
      })
      .join(' ') + ' Z'
  );
}

export default function MultiplayerLobbyPanel({
  career,
  accountMeta,
  pendingInvites,
  friendships,
  friendProfiles,
  onAcceptInvite,
  onDeclineInvite,
  onSendFriendRequest,
  onAcceptFriendRequest,
  onRemoveFriendship,
  onPreviewSetup,
}: MultiplayerLobbyPanelProps) {
  const [room, setRoom] = useState<MultiplayerRoomState | null>(() => multiplayerClient.getRoom());
  const [connStatus, setConnStatus] = useState(multiplayerClient.getStatus());
  const [pingMs, setPingMs] = useState(multiplayerClient.getPingMs());
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Host creation draft settings
  const [draftCircuit, setDraftCircuit] = useState<CircuitId>('spa');
  const [draftLaps, setDraftLaps] = useState<number>(3);
  const [draftWeather, setDraftWeather] = useState<WeatherPreset>('dynamic');
  const [draftFillWithAi, setDraftFillWithAi] = useState<boolean>(true);
  const [draftDisablePlayerDnf, setDraftDisablePlayerDnf] = useState<boolean>(false);
  const [myTeamId, setMyTeamId] = useState<string>(career.teamId);
  const [myCompound, setMyCompound] = useState<TireCompound>('medium');

  // Join & Invite inputs
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [copiedRoomCode, setCopiedRoomCode] = useState(false);
  const [copiedFriendId, setCopiedFriendId] = useState(false);
  const [inviteFriendInput, setInviteFriendInput] = useState('');
  const [inviteSending, setInviteSending] = useState(false);
  const [invitingUid, setInvitingUid] = useState<string | null>(null);
  const [inviteFeedback, setInviteFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [friendBusyPairId, setFriendBusyPairId] = useState<string | null>(null);
  const [voice, setVoice] = useState<VoiceMeshSnapshot>(() => voiceMesh.getSnapshot());
  const [lobbyChatOpen, setLobbyChatOpen] = useState(false);
  const [presenceNowMs, setPresenceNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setPresenceNowMs(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const [voiceRefreshedFlash, setVoiceRefreshedFlash] = useState(false);

  useEffect(() => {
    return voiceMesh.subscribe(setVoice);
  }, []);

  useEffect(() => {
    if (!voice.lastRefreshAtMs) return;
    setVoiceRefreshedFlash(true);
    const t = window.setTimeout(() => setVoiceRefreshedFlash(false), 1800);
    return () => window.clearTimeout(t);
  }, [voice.lastRefreshAtMs]);

  useEffect(() => {
    return multiplayerClient.subscribe({
      onRoomState: (nextRoom) => {
        setRoom(nextRoom);
        if (nextRoom) {
          setErrorMsg(null);
          const me = nextRoom.players.find((p) => p.uid === accountMeta.uid);
          if (me) {
            setMyTeamId(me.teamId);
            setMyCompound(me.startingCompound);
          }
        }
      },
      onConnectionChange: (status, ping) => {
        setConnStatus(status);
        setPingMs(ping);
      },
      onError: (msg) => {
        setErrorMsg(msg);
      },
    });
  }, [accountMeta.uid]);

  useEffect(() => {
    onPreviewSetup?.(myTeamId, myCompound);
  }, [myTeamId, myCompound, onPreviewSetup]);

  const circuitPaths = useMemo(() => {
    const map = {} as Record<CircuitId, string>;
    CIRCUIT_ORDER.forEach((cid) => {
      map[cid] = buildMiniPath(cid);
    });
    return map;
  }, []);

  const meInRoom = room?.players.find((p) => p.uid === accountMeta.uid) ?? null;
  const isHost = room ? room.hostUid === accountMeta.uid : false;
  const allFriendsReady = room
    ? room.players
        .filter((p) => p.connected && p.uid !== room.hostUid)
        .every((p) => p.ready)
    : false;

  const handleCreateRoom = () => {
    setErrorMsg(null);
    multiplayerClient.updatePlayer({
      teamId: myTeamId,
      driverName: career.driverName,
      driverCode: career.driverCode,
      driverNumber: career.driverNumber,
    });
    multiplayerClient.createRoom(
      {
        circuitId: draftCircuit,
        laps: draftLaps,
        weatherPreset: draftWeather,
        fillWithAi: draftFillWithAi,
        disablePlayerDnf: draftDisablePlayerDnf,
      },
      myCompound
    );
  };

  const handleJoinRoom = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = joinCodeInput.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (clean.length !== 6) {
      setErrorMsg('Enter a valid 6-character Room Code.');
      return;
    }
    setErrorMsg(null);
    multiplayerClient.joinRoom(clean, myCompound);
  };

  const friendshipByOtherUid = useMemo(() => {
    const map = new Map<string, FriendshipDoc>();
    friendships.forEach((f) => {
      const otherUid = f.memberUids.find((u) => u !== accountMeta.uid);
      if (otherUid) map.set(otherUid, f);
    });
    return map;
  }, [friendships, accountMeta.uid]);

  const acceptedFriends = useMemo(() => {
    return friendships
      .filter((f) => f.status === 'accepted')
      .map((f) => {
        const otherUid = f.memberUids.find((u) => u !== accountMeta.uid) ?? '';
        const snap = f.profiles[otherUid];
        const live = friendProfiles[otherUid];
        return {
          pairId: f.pairId,
          uid: otherUid,
          driverName: live?.driverName ?? snap?.driverName ?? 'Driver',
          driverCode: live?.driverCode ?? snap?.driverCode ?? 'DRV',
          driverNumber: live?.driverNumber ?? snap?.driverNumber ?? 27,
          friendCode: live?.friendCode ?? snap?.friendCode ?? '',
          teamId: live?.teamId ?? snap?.teamId ?? 'emerald_aston',
          onlineStatus: getEffectiveOnlineStatus(live, presenceNowMs),
        };
      })
      .filter((item) => Boolean(item.uid))
      .sort((a, b) => a.driverName.localeCompare(b.driverName));
  }, [friendships, friendProfiles, accountMeta.uid, presenceNowMs]);

  const incomingFriendRequests = useMemo(() => {
    return friendships
      .filter((f) => f.status === 'pending' && f.toUid === accountMeta.uid)
      .map((f) => ({
        pairId: f.pairId,
        from: f.profiles[f.fromUid],
      }))
      .filter((item) => Boolean(item.from));
  }, [friendships, accountMeta.uid]);

  const handleSendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!room || !inviteFriendInput.trim()) return;
    setInviteSending(true);
    setInviteFeedback(null);
    try {
      const res = await sendRoomInviteToFriendCode({
        fromUid: accountMeta.uid,
        fromDriverName: career.driverName,
        fromDriverCode: career.driverCode,
        fromFriendCode: accountMeta.friendCode,
        targetFriendCode: inviteFriendInput,
        roomCode: room.roomCode,
        circuitId: room.settings.circuitId,
        laps: room.settings.laps,
        fillWithAi: room.settings.fillWithAi,
      });
      if (res.ok) {
        setInviteFeedback({
          ok: true,
          text: `Invite sent to ${res.targetName} (${res.targetCode}).`,
        });
        setInviteFriendInput('');
      } else {
        setInviteFeedback({ ok: false, text: res.message });
      }
    } catch (err) {
      setInviteFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to send room invite.',
      });
    } finally {
      setInviteSending(false);
    }
  };

  const handleInviteSavedFriend = async (friend: {
    uid: string;
    driverName: string;
    driverCode: string;
  }) => {
    if (!room) return;
    setInvitingUid(friend.uid);
    setInviteFeedback(null);
    try {
      const res = await sendRoomInviteToUid({
        fromUid: accountMeta.uid,
        fromDriverName: career.driverName,
        fromDriverCode: career.driverCode,
        fromFriendCode: accountMeta.friendCode,
        targetUid: friend.uid,
        targetName: friend.driverName,
        targetCode: friend.driverCode,
        roomCode: room.roomCode,
        circuitId: room.settings.circuitId,
        laps: room.settings.laps,
        fillWithAi: room.settings.fillWithAi,
      });
      if (res.ok) {
        setInviteFeedback({
          ok: true,
          text: `Room invite sent to ${res.targetName}.`,
        });
      } else {
        setInviteFeedback({ ok: false, text: res.message });
      }
    } catch (err) {
      setInviteFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to invite friend.',
      });
    } finally {
      setInvitingUid(null);
    }
  };

  const handleAddRosterFriend = async (target: FriendSnapshot) => {
    const pairId = getFriendshipPairId(accountMeta.uid, target.uid);
    setFriendBusyPairId(pairId);
    setInviteFeedback(null);
    try {
      const res = await onSendFriendRequest(target);
      setInviteFeedback({ ok: res.ok, text: res.message });
    } catch (err) {
      setInviteFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to send friend request.',
      });
    } finally {
      setFriendBusyPairId(null);
    }
  };

  if (room) {
    const activeCircuit = CIRCUITS[room.settings.circuitId];
    return (
      <div className="space-y-4">
        {/* Room Header Strip */}
        <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-white/10">
          <div className="flex items-center gap-4">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-slate-400">
                Private Multiplayer Room
              </div>
              <div className="flex items-center gap-2.5 mt-0.5">
                <span className="font-mono text-2xl font-bold tracking-widest text-white">
                  {room.roomCode}
                </span>
                <button
                  onClick={() => {
                    void navigator.clipboard?.writeText(room.roomCode);
                    setCopiedRoomCode(true);
                    window.setTimeout(() => setCopiedRoomCode(false), 1800);
                  }}
                  className="px-2.5 py-1 rounded bg-[#1B202C] hover:bg-[#252c3b] border border-white/15 text-xs text-slate-200 flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedRoomCode ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {copiedRoomCode ? 'Copied' : 'Copy Code'}
                </button>
              </div>
            </div>

            <div className="h-8 w-px bg-white/10 hidden sm:block" />

            <div className="text-xs space-y-0.5">
              <div className="flex items-center gap-1.5 text-slate-200 font-medium">
                {connStatus === 'connected' ? (
                  <Wifi className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <WifiOff className="w-3.5 h-3.5 text-amber-400" />
                )}
                <span>
                  {connStatus === 'connected'
                    ? `Live · ${pingMs > 0 ? `${pingMs} ms` : 'Connected'}`
                    : 'Reconnecting...'}
                </span>
              </div>
              <div className="text-[11px] text-slate-400">
                {isHost ? 'You are Room Host (Rematch & Track Pick)' : 'Waiting for Host launch'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={voice.localMicPending}
              onClick={() => void voiceMesh.toggleMic()}
              title={
                voice.localMicActive
                  ? `Voice Mic Live (${voice.activeMicLabel || 'Default Mic'}) — Click to Mute`
                  : 'Voice Mic Muted — Click to Talk (uses active default mic)'
              }
              aria-label={voice.localMicActive ? 'Mute Microphone' : 'Unmute Microphone'}
              className={`p-2 rounded-md border transition-colors cursor-pointer flex items-center justify-center ${
                voice.localMicPending
                  ? 'bg-[#1B202C] border-amber-400/60 text-amber-300'
                  : voice.localMicActive
                    ? voice.localSpeaking
                      ? 'bg-emerald-500/25 border-emerald-400 text-emerald-300 shadow-[0_0_12px_rgba(16,185,129,0.35)]'
                      : 'bg-emerald-600/20 border-emerald-400/80 text-emerald-300 hover:bg-emerald-600/30'
                    : 'bg-[#1B202C] border-red-500/45 text-red-400 hover:border-red-400 hover:text-red-300'
              }`}
            >
              {voice.localMicActive ? (
                <Mic className="w-4 h-4" />
              ) : (
                <MicOff className="w-4 h-4" />
              )}
            </button>

            <button
              type="button"
              disabled={voice.reconnecting}
              onClick={() => void voiceMesh.reconnectVoice()}
              title={
                voice.reconnecting
                  ? 'Resetting mic & voice links...'
                  : voiceRefreshedFlash
                    ? 'Voice & mic refreshed'
                    : 'Refresh mic & reset voice audio with players in this room'
              }
              aria-label="Reconnect Voice"
              className={`p-2 rounded-md border transition-colors cursor-pointer flex items-center justify-center disabled:opacity-70 ${
                voiceRefreshedFlash
                  ? 'border-emerald-400/70 bg-emerald-600/20 text-emerald-300'
                  : 'border-white/15 bg-[#1B202C] hover:bg-[#252c3b] text-slate-300 hover:text-cyan-300'
              }`}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${voice.reconnecting ? 'animate-spin text-cyan-300' : ''}`} />
            </button>

            <button
              onClick={() => multiplayerClient.leaveRoom()}
              className="px-3.5 py-2 rounded-md bg-[#1B202C] hover:bg-[#252c3b] border border-white/15 text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Leave Room
            </button>
          </div>
        </div>

        {voice.audioBlocked && (
          <button
            type="button"
            onClick={() => voiceMesh.resumeAudioPlayback()}
            className="w-full px-3.5 py-2 rounded-lg bg-amber-500/15 border border-amber-400/45 text-xs text-amber-200 flex items-center justify-between gap-2 cursor-pointer"
          >
            <span>Browser blocked voice playback — tap here to enable player audio.</span>
            <Volume2 className="w-4 h-4 shrink-0" />
          </button>
        )}

        {(errorMsg || voice.micError) && (
          <div className="px-3.5 py-2 rounded-lg bg-red-500/12 border border-red-500/35 text-xs text-red-200 flex items-center justify-between gap-2">
            <span>{voice.micError || errorMsg}</span>
            <button
              onClick={() => {
                setErrorMsg(null);
                voiceMesh.clearError();
              }}
              className="text-red-300 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Track Settings & Driver Grid */}
          <div className="lg:col-span-7 space-y-4">
            {/* Host Settings or Read-Only Circuit Banner */}
            <div className="bg-[#0B0D11]/75 border border-white/10 rounded-lg p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <svg viewBox="0 0 120 80" className="w-16 h-11 shrink-0" aria-hidden="true">
                    <path
                      d={circuitPaths[room.settings.circuitId]}
                      fill="none"
                      stroke="#E10600"
                      strokeWidth="5"
                      strokeLinejoin="round"
                    />
                  </svg>
                  <div>
                    <div className="font-display text-base font-bold text-white">
                      {activeCircuit.name}
                    </div>
                    <div className="text-xs text-slate-400 font-mono tabular-nums">
                      {room.settings.laps} Laps · {room.settings.weatherPreset.replace('_', ' ')} ·{' '}
                      {room.settings.fillWithAi ? 'Friends + AI Grid (10 Cars)' : 'Friends Only'} ·{' '}
                      {room.settings.disablePlayerDnf ? 'Friends Non-DNF' : 'DNF ON'}
                    </div>
                  </div>
                </div>
                {isHost && (
                  <span className="text-[11px] font-mono text-cyan-300 uppercase">Host Controls</span>
                )}
              </div>

              {isHost && (
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 pt-2 border-t border-white/10">
                  <div className="sm:col-span-5">
                    <label className="block text-[11px] text-slate-400 mb-1">Circuit</label>
                    <select
                      value={room.settings.circuitId}
                      onChange={(e) =>
                        multiplayerClient.updateSettings({
                          circuitId: e.target.value as CircuitId,
                        })
                      }
                      className="w-full bg-[#131720] border border-white/15 rounded px-2.5 py-1.5 text-xs text-white"
                    >
                      {CIRCUIT_ORDER.map((cid) => (
                        <option key={cid} value={cid}>
                          {CIRCUITS[cid].name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] text-slate-400 mb-1">Laps</label>
                    <select
                      value={room.settings.laps}
                      onChange={(e) =>
                        multiplayerClient.updateSettings({ laps: Number(e.target.value) })
                      }
                      className="w-full bg-[#131720] border border-white/15 rounded px-2 py-1.5 text-xs font-mono text-white"
                    >
                      {[1, 2, 3, 4, 5, 6, 8, 10].map((n) => (
                        <option key={n} value={n}>
                          {n} L
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-5">
                    <label className="block text-[11px] text-slate-400 mb-1">Weather</label>
                    <select
                      value={room.settings.weatherPreset}
                      onChange={(e) =>
                        multiplayerClient.updateSettings({
                          weatherPreset: e.target.value as WeatherPreset,
                        })
                      }
                      className="w-full bg-[#131720] border border-white/15 rounded px-2.5 py-1.5 text-xs text-white"
                    >
                      <option value="dynamic">Dynamic Shifting</option>
                      <option value="clear">Clear & Dry</option>
                      <option value="overcast">Overcast</option>
                      <option value="light_rain">Light Rain</option>
                      <option value="heavy_rain">Heavy Storm</option>
                    </select>
                  </div>

                  <div className="sm:col-span-12 flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => multiplayerClient.updateSettings({ fillWithAi: true })}
                      className={`flex-1 py-1.5 px-3 rounded border text-xs font-medium cursor-pointer transition-colors ${
                        room.settings.fillWithAi
                          ? 'bg-[#1B202C] border-[#E10600] text-white'
                          : 'bg-[#131720] border-white/10 text-slate-400 hover:text-white'
                      }`}
                    >
                      Friends + AI Grid (10 Cars)
                    </button>
                    <button
                      type="button"
                      onClick={() => multiplayerClient.updateSettings({ fillWithAi: false })}
                      className={`flex-1 py-1.5 px-3 rounded border text-xs font-medium cursor-pointer transition-colors ${
                        !room.settings.fillWithAi
                          ? 'bg-[#1B202C] border-[#E10600] text-white'
                          : 'bg-[#131720] border-white/10 text-slate-400 hover:text-white'
                      }`}
                    >
                      Friends Only (Human Grid)
                    </button>
                  </div>

                  <div className="sm:col-span-12 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        multiplayerClient.updateSettings({ disablePlayerDnf: false })
                      }
                      className={`flex-1 py-1.5 px-3 rounded border text-xs font-medium cursor-pointer transition-colors ${
                        !room.settings.disablePlayerDnf
                          ? 'bg-[#1B202C] border-[#E10600] text-white'
                          : 'bg-[#131720] border-white/10 text-slate-400 hover:text-white'
                      }`}
                    >
                      DNF Enabled (Standard)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        multiplayerClient.updateSettings({ disablePlayerDnf: true })
                      }
                      className={`flex-1 py-1.5 px-3 rounded border text-xs font-medium cursor-pointer transition-colors ${
                        room.settings.disablePlayerDnf
                          ? 'bg-[#1B202C] border-[#E10600] text-white'
                          : 'bg-[#131720] border-white/10 text-slate-400 hover:text-white'
                      }`}
                    >
                      Friends Non-DNF (AI Can DNF)
                    </button>
                  </div>

                  <div className="sm:col-span-12 space-y-1 pt-1">
                    <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                      Championship Format
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {([1, 3, 5] as const).map((rounds) => {
                        const active = (room.settings.seriesTotalRounds ?? 1) === rounds;
                        return (
                          <button
                            key={rounds}
                            type="button"
                            onClick={() =>
                              multiplayerClient.updateSettings({ seriesTotalRounds: rounds })
                            }
                            className={`py-1.5 px-2.5 rounded border text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                              active
                                ? 'bg-[#1B202C] border-amber-400 text-amber-200'
                                : 'bg-[#131720] border-white/10 text-slate-400 hover:text-white'
                            }`}
                          >
                            {rounds === 1 ? 'Single Race' : `${rounds}-Race Series`}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {(room.seriesTotalRounds ?? 1) > 1 && (
              <div className="bg-[#0B0D11]/85 border border-amber-500/30 rounded-lg overflow-hidden">
                <div className="px-3.5 py-2 bg-[#1A1610] border-b border-amber-500/20 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-amber-200">
                    <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span>
                      {room.seriesComplete
                        ? `Series Complete (${room.seriesTotalRounds} Rounds)`
                        : `Series · Round ${room.seriesRound ?? 1} of ${room.seriesTotalRounds}`}
                    </span>
                  </div>
                  {isHost && room.status === 'lobby' && (
                    <button
                      type="button"
                      onClick={() => multiplayerClient.resetSeries()}
                      className="text-[10px] font-mono uppercase tracking-wider text-slate-300 hover:text-white cursor-pointer"
                    >
                      Reset Series
                    </button>
                  )}
                </div>

                {/* Circuit Calendar Strip */}
                {(room.seriesCircuits?.length ?? 0) > 0 && (
                  <div className="px-3 py-2 flex items-center gap-1.5 overflow-x-auto border-b border-white/8">
                    {room.seriesCircuits!.map((cid, idx) => {
                      const roundNum = idx + 1;
                      const currentRound = room.seriesRound ?? 1;
                      const isDone = room.seriesComplete || roundNum < currentRound;
                      const isActive = !room.seriesComplete && roundNum === currentRound;
                      const cName = CIRCUITS[cid]?.name ?? cid;
                      return (
                        <div
                          key={`${cid}-${idx}`}
                          className={`px-2 py-1 rounded text-[10px] font-mono whitespace-nowrap border shrink-0 ${
                            isActive
                              ? 'bg-amber-500/20 border-amber-400/60 text-amber-200 font-bold'
                              : isDone
                                ? 'bg-emerald-950/50 border-emerald-500/35 text-emerald-300'
                                : 'bg-[#131720] border-white/10 text-slate-400'
                          }`}
                        >
                          R{roundNum} {cName}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Series Champion Banner */}
                {room.seriesComplete && (room.seriesStandings?.length ?? 0) > 0 && (
                  <div className="px-3.5 py-2.5 bg-amber-500/15 border-b border-amber-500/25 flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-amber-200">
                      Series Champion: {room.seriesStandings![0].name}
                    </span>
                    <span className="font-mono font-bold text-amber-300 tabular-nums">
                      {room.seriesStandings![0].points} PTS
                    </span>
                  </div>
                )}

                {/* Live Series Points Table */}
                {(room.seriesStandings?.length ?? 0) > 0 ? (
                  <div className="max-h-40 overflow-y-auto">
                    <table className="w-full text-[11px] font-mono tabular-nums">
                      <thead className="bg-[#131720] text-slate-400 text-[9.5px] uppercase">
                        <tr>
                          <th className="py-1.5 px-2.5 text-left">Pos</th>
                          <th className="py-1.5 px-2 text-left">Driver</th>
                          <th className="py-1.5 px-2 text-right">Pts</th>
                          <th className="py-1.5 px-2 text-right">W</th>
                          <th className="py-1.5 px-2 text-right">Pod</th>
                          <th className="py-1.5 px-2.5 text-right">FL</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5">
                        {room.seriesStandings!.slice(0, 10).map((s, idx) => (
                          <tr
                            key={s.id}
                            className={
                              s.uid === accountMeta.uid
                                ? 'bg-[#E10600]/20 text-white font-semibold'
                                : 'text-slate-300'
                            }
                          >
                            <td className="py-1.5 px-2.5 text-slate-400">{idx + 1}</td>
                            <td className="py-1.5 px-2 flex items-center gap-1.5">
                              <span
                                className="w-1.5 h-3 rounded-xs shrink-0"
                                style={{ backgroundColor: s.teamColor }}
                              />
                              <span className="font-bold">{s.code}</span>
                              <span className="text-slate-400 truncate max-w-[110px]">
                                {s.name}
                              </span>
                            </td>
                            <td className="py-1.5 px-2 text-right font-bold text-white">
                              {s.points}
                              {s.lastPoints > 0 && (
                                <span className="text-emerald-400 text-[9.5px] ml-1">
                                  +{s.lastPoints}
                                </span>
                              )}
                            </td>
                            <td className="py-1.5 px-2 text-right text-slate-400">{s.wins}</td>
                            <td className="py-1.5 px-2 text-right text-slate-400">{s.podiums}</td>
                            <td className="py-1.5 px-2.5 text-right text-purple-300">
                              {s.fastestLaps}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="px-3.5 py-2.5 text-[11px] text-slate-400">
                    F1 points scoring active (25-18-15-12-10-8-6-4-2-1 + 1pt Fastest Lap). Finish Round 1 to populate standings.
                  </div>
                )}
              </div>
            )}

            {/* Grid Roster */}
            <div className="bg-[#0B0D11]/75 border border-white/10 rounded-lg overflow-hidden">
              <div className="px-3.5 py-2 bg-[#1B202C] flex items-center justify-between text-xs">
                <span className="font-semibold text-white flex items-center gap-2">
                  <Users className="w-3.5 h-3.5 text-cyan-400" />
                  {(() => {
                    const onlineCount = room.players.filter((pl) => pl.connected).length;
                    const offlineCount = room.players.length - onlineCount;
                    return (
                      <>
                        Starting Grid ({onlineCount} Online
                        {offlineCount > 0 ? ` · ${offlineCount} Offline` : ''}
                        {room.settings.fillWithAi ? ` + ${Math.max(0, 10 - room.players.length)} AI` : ''})
                      </>
                    );
                  })()}
                </span>
                <span
                  className={`font-mono text-[11px] ${
                    room.settings.disablePlayerDnf ? 'text-emerald-400' : 'text-slate-400'
                  }`}
                >
                  {room.settings.disablePlayerDnf
                    ? 'Damage ON · Friends Non-DNF'
                    : 'Full Contact & Damage ON'}
                </span>
              </div>
              <div className="divide-y divide-white/5 max-h-48 overflow-y-auto">
                {room.players.map((p) => {
                  const team = TEAMS.find((t) => t.id === p.teamId) ?? TEAMS[0];
                  const isMe = p.uid === accountMeta.uid;
                  const relation = !isMe ? friendshipByOtherUid.get(p.uid) : undefined;
                  const busy =
                    !isMe && friendBusyPairId === getFriendshipPairId(accountMeta.uid, p.uid);
                  const peerVoice = !isMe ? voice.peers[p.uid] : undefined;
                  const isSpeakingNow = isMe
                    ? voice.localSpeaking
                    : Boolean(peerVoice?.isSpeaking);
                  return (
                    <div
                      key={p.uid}
                      className={`px-3.5 py-2 flex items-center justify-between gap-2 text-xs transition-colors ${
                        !p.connected
                          ? 'opacity-60 bg-amber-950/15'
                          : isSpeakingNow
                            ? 'bg-emerald-500/12'
                            : isMe
                              ? 'bg-[#E10600]/12'
                              : ''
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="font-mono text-slate-400 w-6 tabular-nums">
                          P{p.gridSlot}
                        </span>
                        <span
                          className="w-1.5 h-4 rounded-sm shrink-0"
                          style={{ backgroundColor: team.primaryColor }}
                        />
                        <span className="font-mono text-slate-300">{p.driverCode}</span>
                        <span className="text-white font-medium truncate">{p.driverName}</span>
                        <span className="font-mono text-[11px] text-slate-400">
                          #{p.driverNumber}
                        </span>
                        {p.isHost && (
                          <span className="text-[10px] font-mono uppercase text-amber-300">
                            Host
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2.5 font-mono text-[11px] shrink-0">
                        {isMe ? (
                          <span
                            className={`flex items-center gap-1 ${
                              voice.localSpeaking
                                ? 'text-emerald-300'
                                : voice.localMicActive
                                  ? 'text-emerald-400/80'
                                  : 'text-slate-500'
                            }`}
                            title={voice.localMicActive ? 'Your Mic is Live' : 'Your Mic is Muted'}
                          >
                            {voice.localMicActive ? (
                              <Mic className="w-3.5 h-3.5" />
                            ) : (
                              <MicOff className="w-3.5 h-3.5" />
                            )}
                          </span>
                        ) : (
                          p.connected && (
                            <div className="flex items-center gap-1.5">
                              {peerVoice &&
                                (peerVoice.connectionState === 'failed' ||
                                  peerVoice.connectionState === 'disconnected') && (
                                  <span
                                    className="text-[10px] font-mono text-amber-300"
                                    title="Voice connection dropped — click Reconnect Voice above"
                                  >
                                    {peerVoice.connectionState === 'failed' ? 'NO AUDIO' : 'RETRY'}
                                  </span>
                                )}
                              {peerVoice && peerVoice.connectionState === 'connecting' && (
                                <span className="text-[10px] font-mono text-slate-400">
                                  JOINING
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => voiceMesh.togglePeerMute(p.uid)}
                                title={
                                  peerVoice?.locallyMuted
                                    ? `Unmute ${p.driverName}`
                                    : `Mute ${p.driverName}`
                                }
                                className={`p-1 rounded border transition-colors cursor-pointer ${
                                  peerVoice?.locallyMuted
                                    ? 'bg-red-500/15 border-red-500/45 text-red-400 hover:border-red-400'
                                    : peerVoice?.isSpeaking
                                      ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                                      : 'bg-[#1B202C] border-white/10 text-slate-300 hover:border-white/30'
                                }`}
                              >
                                {peerVoice?.locallyMuted ? (
                                  <VolumeX className="w-3.5 h-3.5" />
                                ) : (
                                  <Volume2 className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          )
                        )}
                        {!isMe && (
                          relation?.status === 'accepted' ? (
                            <span className="text-[10px] text-cyan-300 flex items-center gap-1">
                              <UserCheck className="w-3 h-3" />
                              Friend
                            </span>
                          ) : relation?.status === 'pending' && relation.toUid === accountMeta.uid ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void onAcceptFriendRequest(relation.pairId)}
                              className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-sans font-semibold cursor-pointer"
                            >
                              Accept
                            </button>
                          ) : relation?.status === 'pending' ? (
                            <span className="text-[10px] text-slate-400">Sent</span>
                          ) : (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void handleAddRosterFriend({
                                  uid: p.uid,
                                  driverName: p.driverName,
                                  driverCode: p.driverCode,
                                  driverNumber: p.driverNumber,
                                  friendCode: p.friendCode,
                                  teamId: p.teamId,
                                })
                              }
                              className="px-2 py-0.5 rounded bg-[#1B202C] hover:bg-[#252c3b] border border-white/15 text-slate-200 text-[10px] font-sans font-medium flex items-center gap-1 cursor-pointer"
                              title="Send Friend Request"
                            >
                              <UserPlus className="w-3 h-3 text-cyan-300" />
                              Add
                            </button>
                          )
                        )}
                        <span style={{ color: TIRE_COMPOUND_SPECS[p.startingCompound].color }}>
                          {TIRE_COMPOUND_SPECS[p.startingCompound].short}
                        </span>
                        {!p.connected ? (
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/40 text-amber-300 font-semibold">
                            OFFLINE
                          </span>
                        ) : p.inRace ? (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-400 font-semibold">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                            IN RACE
                          </span>
                        ) : p.ready ? (
                          <span className="text-emerald-400 font-semibold">READY</span>
                        ) : (
                          <span className="text-slate-400">WAITING</span>
                        )}
                        {isHost && !isMe && (
                          <button
                            type="button"
                            onClick={() => multiplayerClient.kickPlayer(p.uid)}
                            title={
                              !p.connected
                                ? `Remove offline player ${p.driverName}`
                                : `Remove ${p.driverName} from room`
                            }
                            aria-label={`Remove ${p.driverName}`}
                            className={`p-1 rounded border transition-colors cursor-pointer ${
                              !p.connected
                                ? 'bg-red-500/20 border-red-400/60 text-red-300 hover:bg-red-500/35'
                                : 'bg-[#1B202C] border-white/10 text-slate-400 hover:border-red-400/50 hover:text-red-300'
                            }`}
                          >
                            <UserX className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right: Car Livery, Invite by Friend ID & Launch */}
          <div className="lg:col-span-5 space-y-3.5 border-t lg:border-t-0 lg:border-l border-white/10 pt-4 lg:pt-0 lg:pl-6">
            <div>
              <div className="text-xs font-medium text-slate-400 mb-1.5">Your Constructor Car</div>
              <div className="grid grid-cols-5 gap-1.5">
                {TEAMS.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => {
                      setMyTeamId(t.id);
                      multiplayerClient.updatePlayer({ teamId: t.id });
                    }}
                    className={`p-2 rounded border text-center cursor-pointer transition-colors ${
                      myTeamId === t.id
                        ? 'border-white bg-[#1B202C]'
                        : 'border-white/10 bg-[#0B0D11]/70 hover:border-white/30'
                    }`}
                  >
                    <div
                      className="w-full h-2 rounded-sm mb-1"
                      style={{ backgroundColor: t.primaryColor }}
                    />
                    <div className="font-mono text-[10px] font-semibold text-slate-200">
                      {t.shortName}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">
                Starting Tire Compound
              </label>
              <select
                value={myCompound}
                onChange={(e) => {
                  const comp = e.target.value as TireCompound;
                  setMyCompound(comp);
                  multiplayerClient.updatePlayer({ startingCompound: comp });
                }}
                className="w-full bg-[#0B0D11] border border-white/15 rounded-md px-3 py-1.5 text-xs text-white"
              >
                {(Object.keys(TIRE_COMPOUND_SPECS) as TireCompound[]).map((c) => (
                  <option key={c} value={c}>
                    {TIRE_COMPOUND_SPECS[c].label}
                  </option>
                ))}
              </select>
            </div>

            {/* Saved Friends 1-Click Invite + Invite by Friend ID */}
            <div className="p-3 rounded-lg bg-[#0B0D11]/75 border border-white/10 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-300">
                  Saved Friends ({acceptedFriends.length})
                </span>
                <span className="text-[10px] font-mono text-slate-400">1-Click Invite</span>
              </div>

              {incomingFriendRequests.length > 0 && (
                <div className="space-y-1.5">
                  {incomingFriendRequests.map((req) => (
                    <div
                      key={req.pairId}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[#131720] border border-emerald-500/40 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="text-white font-semibold truncate">
                          {req.from.driverName} ({req.from.driverCode})
                        </div>
                        <div className="text-[10px] font-mono text-emerald-300">
                          Friend Request
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => void onAcceptFriendRequest(req.pairId)}
                          className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Accept
                        </button>
                        <button
                          type="button"
                          onClick={() => void onRemoveFriendship(req.pairId)}
                          className="p-1 rounded bg-[#1B202C] hover:bg-[#252c3b] text-slate-300 cursor-pointer"
                          title="Decline"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {acceptedFriends.length === 0 && incomingFriendRequests.length === 0 ? (
                <div className="text-[11px] text-slate-400 py-1">
                  No saved friends yet. Add friends via Driver Profile or from any room roster.
                </div>
              ) : acceptedFriends.length > 0 ? (
                <div className="space-y-1.5 max-h-28 overflow-y-auto pr-1">
                  {acceptedFriends.map((friend) => {
                    const alreadyInRoom = room.players.some((p) => p.uid === friend.uid);
                    const friendTeam = TEAMS.find((t) => t.id === friend.teamId);
                    return (
                      <div
                        key={friend.uid}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[#131720] border border-white/10 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-1 h-3.5 rounded-sm shrink-0"
                            style={{ backgroundColor: friendTeam?.primaryColor ?? '#38BDF8' }}
                          />
                          <span className="font-mono text-[11px] text-slate-400">
                            {friend.driverCode}
                          </span>
                          <span className="text-white font-medium truncate">
                            {friend.driverName}
                          </span>
                          <span
                            className={`text-[10px] font-mono ${
                              friend.onlineStatus === 'in_race'
                                ? 'text-amber-300'
                                : friend.onlineStatus === 'in_paddock'
                                  ? 'text-emerald-400'
                                  : 'text-slate-500'
                            }`}
                          >
                            {friend.onlineStatus === 'in_race'
                              ? 'RACING'
                              : friend.onlineStatus === 'in_paddock'
                                ? 'ONLINE'
                                : 'OFFLINE'}
                          </span>
                        </div>
                        {alreadyInRoom ? (
                          <span className="text-[10px] font-mono text-cyan-300 shrink-0">
                            IN ROOM
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={invitingUid === friend.uid}
                            onClick={() => void handleInviteSavedFriend(friend)}
                            className="px-2.5 py-1 rounded bg-[#E10600] hover:bg-[#c50500] disabled:opacity-50 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
                          >
                            <Send className="w-3 h-3" />
                            {invitingUid === friend.uid ? '...' : 'Invite'}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : null}

              <div className="pt-2 border-t border-white/10 space-y-1.5">
                <div className="text-[11px] text-slate-400">Or Invite via Friend ID</div>
                <form onSubmit={handleSendInvite} className="flex items-center gap-2">
                  <input
                    type="text"
                    maxLength={16}
                    value={inviteFriendInput}
                    onChange={(e) => setInviteFriendInput(e.target.value.toUpperCase())}
                    placeholder="APEX-XXXXXX"
                    className="flex-1 bg-[#131720] border border-white/15 rounded px-2.5 py-1.5 text-xs font-mono uppercase text-white placeholder:text-slate-500 focus:outline-none focus:border-[#E10600]"
                  />
                  <button
                    type="submit"
                    disabled={inviteSending || !inviteFriendInput.trim()}
                    className="px-3 py-1.5 rounded bg-[#1B202C] hover:bg-[#252c3b] border border-white/15 disabled:opacity-50 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Send className="w-3 h-3" />
                    {inviteSending ? 'Sending...' : 'Invite'}
                  </button>
                </form>
              </div>

              {inviteFeedback && (
                <div
                  className={`text-[11px] ${
                    inviteFeedback.ok ? 'text-emerald-400' : 'text-red-300'
                  }`}
                >
                  {inviteFeedback.text}
                </div>
              )}
            </div>

            <RoomChatDrawer
              variant="lobby"
              localUid={accountMeta.uid}
              open={lobbyChatOpen}
              onToggle={() => setLobbyChatOpen((v) => !v)}
            />

            <div className="pt-1 space-y-2">
              {room.status !== 'lobby' ? (
                <>
                  {(room.status === 'countdown' || room.status === 'racing') &&
                    room.players.some((p) => p.inRace) && (
                      <button
                        type="button"
                        onClick={() => multiplayerClient.requestWatchRace()}
                        className="w-full py-2.5 px-4 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold uppercase tracking-wide flex items-center justify-center gap-2 cursor-pointer transition-colors"
                      >
                        <Eye className="w-4 h-4" />
                        Watch Live
                      </button>
                    )}
                  {isHost ? (
                    <button
                      type="button"
                      onClick={() => multiplayerClient.returnToLobby()}
                      className="w-full py-2.5 px-4 rounded-md bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold uppercase tracking-wide flex items-center justify-center gap-2 cursor-pointer transition-colors"
                    >
                      <Flag className="w-4 h-4" />
                      {room.players.some((p) => p.inRace)
                        ? 'End Race & Unlock Lobby'
                        : (room.seriesTotalRounds ?? 1) > 1
                          ? room.seriesComplete
                            ? 'Finish Series & Start Fresh'
                            : `Advance to Round ${(room.seriesRound ?? 1) + 1}`
                          : 'Unlock Lobby for Rematch'}
                    </button>
                  ) : (
                    <div className="w-full py-2.5 px-4 rounded-md bg-slate-800/90 border border-white/10 text-slate-300 text-xs font-semibold uppercase tracking-wide text-center">
                      {room.players.some((p) => p.inRace)
                        ? 'Race In Progress · Waiting for Finishers'
                        : 'Session Finished · Waiting for Host'}
                    </div>
                  )}
                </>
              ) : isHost ? (
                <button
                  onClick={() => multiplayerClient.startRace()}
                  disabled={!allFriendsReady}
                  className="w-full py-2.5 px-4 rounded-md bg-[#E10600] hover:bg-[#c50500] disabled:bg-slate-800 disabled:text-slate-400 text-white text-xs font-semibold uppercase tracking-wide flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <Flag className="w-4 h-4" />
                  {allFriendsReady
                    ? (room.seriesTotalRounds ?? 1) > 1
                      ? `Start Series Round ${room.seriesRound ?? 1} of ${room.seriesTotalRounds}`
                      : 'Start Online Grand Prix'
                    : 'Waiting for All Friends to Ready'}
                </button>
              ) : (
                <button
                  onClick={() =>
                    multiplayerClient.updatePlayer({ ready: !(meInRoom?.ready ?? false) })
                  }
                  className={`w-full py-2.5 px-4 rounded-md text-xs font-semibold uppercase tracking-wide flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                    meInRoom?.ready
                      ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      : 'bg-[#E10600] hover:bg-[#c50500] text-white'
                  }`}
                >
                  <Shield className="w-4 h-4" />
                  {meInRoom?.ready ? 'Ready · Waiting for Host' : 'Mark Ready'}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Left: Host a Private Multiplayer Room */}
      <div className="lg:col-span-7 space-y-3.5">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
            <Users className="w-4 h-4 text-[#E10600]" />
            Host Private Grand Prix Room
          </h2>
          <span className="text-xs font-mono text-slate-400">
            {connStatus === 'connected'
              ? `Colyseus · ${pingMs > 0 ? `${pingMs} ms` : 'Ready'}`
              : connStatus === 'connecting'
                ? 'Connecting...'
                : 'Server Offline'}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 max-h-40 overflow-y-auto pr-1">
          {CIRCUIT_ORDER.map((cid) => {
            const c = CIRCUITS[cid];
            const active = draftCircuit === cid;
            return (
              <button
                key={cid}
                onClick={() => {
                  setDraftCircuit(cid);
                  setDraftLaps(c.defaultLaps);
                }}
                className={`p-2 rounded-lg border text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#1B202C] border-[#E10600]'
                    : 'bg-[#0B0D11]/70 border-white/10 hover:border-white/25'
                }`}
              >
                <svg viewBox="0 0 120 80" className="w-full h-10 mb-1" aria-hidden="true">
                  <path
                    d={circuitPaths[cid]}
                    fill="none"
                    stroke={active ? '#E10600' : '#64748B'}
                    strokeWidth="5"
                    strokeLinejoin="round"
                  />
                </svg>
                <div className="font-display text-xs font-bold text-white truncate">{c.name}</div>
                <div className="text-[10px] text-slate-400 truncate">{c.country}</div>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Race Laps ({draftLaps})</label>
            <input
              type="range"
              min={1}
              max={10}
              value={draftLaps}
              onChange={(e) => setDraftLaps(Number(e.target.value))}
              className="w-full accent-[#E10600]"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Weather Mode</label>
            <select
              value={draftWeather}
              onChange={(e) => setDraftWeather(e.target.value as WeatherPreset)}
              className="w-full bg-[#0B0D11] border border-white/15 rounded-md px-2.5 py-1.5 text-xs text-white"
            >
              <option value="dynamic">Dynamic Shifting</option>
              <option value="clear">Clear & Dry</option>
              <option value="overcast">Overcast</option>
              <option value="light_rain">Light Rain</option>
              <option value="heavy_rain">Heavy Storm</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Starting Tire</label>
            <select
              value={myCompound}
              onChange={(e) => setMyCompound(e.target.value as TireCompound)}
              className="w-full bg-[#0B0D11] border border-white/15 rounded-md px-2.5 py-1.5 text-xs text-white"
            >
              {(Object.keys(TIRE_COMPOUND_SPECS) as TireCompound[]).map((c) => (
                <option key={c} value={c}>
                  {TIRE_COMPOUND_SPECS[c].label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setDraftFillWithAi(true)}
            className={`py-2 px-3 rounded-lg border text-xs font-medium text-left cursor-pointer transition-colors ${
              draftFillWithAi
                ? 'bg-[#1B202C] border-[#E10600] text-white'
                : 'bg-[#0B0D11]/70 border-white/10 text-slate-400 hover:text-white'
            }`}
          >
            <div className="font-semibold">Friends + AI Grid</div>
            <div className="text-[11px] text-slate-400">Fill remaining seats to 10 cars</div>
          </button>
          <button
            type="button"
            onClick={() => setDraftFillWithAi(false)}
            className={`py-2 px-3 rounded-lg border text-xs font-medium text-left cursor-pointer transition-colors ${
              !draftFillWithAi
                ? 'bg-[#1B202C] border-[#E10600] text-white'
                : 'bg-[#0B0D11]/70 border-white/10 text-slate-400 hover:text-white'
            }`}
          >
            <div className="font-semibold">Friends Only</div>
            <div className="text-[11px] text-slate-400">Pure human-player grid</div>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setDraftDisablePlayerDnf(false)}
            className={`py-2 px-3 rounded-lg border text-xs font-medium text-left cursor-pointer transition-colors ${
              !draftDisablePlayerDnf
                ? 'bg-[#1B202C] border-[#E10600] text-white'
                : 'bg-[#0B0D11]/70 border-white/10 text-slate-400 hover:text-white'
            }`}
          >
            <div className="font-semibold">DNF Enabled</div>
            <div className="text-[11px] text-slate-400">Heavy crashes can retire cars</div>
          </button>
          <button
            type="button"
            onClick={() => setDraftDisablePlayerDnf(true)}
            className={`py-2 px-3 rounded-lg border text-xs font-medium text-left cursor-pointer transition-colors ${
              draftDisablePlayerDnf
                ? 'bg-[#1B202C] border-[#E10600] text-white'
                : 'bg-[#0B0D11]/70 border-white/10 text-slate-400 hover:text-white'
            }`}
          >
            <div className="font-semibold">Friends Non-DNF</div>
            <div className="text-[11px] text-slate-400">Damage &amp; wear on, friends never retire</div>
          </button>
        </div>

        <button
          onClick={handleCreateRoom}
          className="w-full py-2.5 px-4 bg-[#E10600] hover:bg-[#c50500] text-white text-xs font-semibold uppercase tracking-wide rounded-md transition-colors cursor-pointer flex items-center justify-center gap-2"
        >
          <Flag className="w-4 h-4" />
          Create Private Room
        </button>
      </div>

      {/* Right: Join by Code + Live Friend Invites */}
      <div className="lg:col-span-5 space-y-3.5 border-t lg:border-t-0 lg:border-l border-white/10 pt-4 lg:pt-0 lg:pl-6">
        <div className="flex items-center justify-between bg-[#0B0D11]/75 border border-white/10 rounded-lg px-3.5 py-2.5">
          <div>
            <div className="text-[11px] text-slate-400">Your Friend ID</div>
            <div className="font-mono text-sm font-semibold text-cyan-300">
              {accountMeta.friendCode}
            </div>
          </div>
          <button
            onClick={() => {
              void navigator.clipboard?.writeText(accountMeta.friendCode);
              setCopiedFriendId(true);
              window.setTimeout(() => setCopiedFriendId(false), 1800);
            }}
            className="px-2.5 py-1.5 rounded bg-[#1B202C] hover:bg-[#252c3b] border border-white/15 text-xs text-slate-200 flex items-center gap-1.5 cursor-pointer"
          >
            {copiedFriendId ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            {copiedFriendId ? 'Copied' : 'Copy'}
          </button>
        </div>

        {errorMsg && (
          <div className="px-3 py-2 rounded-lg bg-red-500/12 border border-red-500/35 text-xs text-red-200">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleJoinRoom} className="space-y-2">
          <label className="block text-xs font-medium text-slate-300">
            Join with 6-Character Room Code
          </label>
          <div className="flex items-center gap-2">
            <input
              type="text"
              maxLength={6}
              value={joinCodeInput}
              onChange={(e) =>
                setJoinCodeInput(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))
              }
              placeholder="GP4X9K"
              className="flex-1 h-10 bg-[#0B0D11] border border-white/15 rounded-md px-3 text-sm font-mono uppercase tracking-widest text-white placeholder:text-slate-500 focus:outline-none focus:border-[#E10600]"
            />
            <button
              type="submit"
              className="h-10 px-4 bg-[#1B202C] hover:bg-[#252c3b] border border-white/15 text-white text-xs font-semibold uppercase tracking-wide rounded-md cursor-pointer whitespace-nowrap"
            >
              Join Room
            </button>
          </div>
        </form>

        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-300">Incoming Room Invites</span>
            <span className="font-mono text-slate-400 tabular-nums">{pendingInvites.length}</span>
          </div>

          {pendingInvites.length === 0 ? (
            <div className="p-3 rounded-lg border border-white/10 bg-[#0B0D11]/60 text-xs text-slate-400 text-center">
              No pending room invites. Share your Friend ID or ask a host for their 6-character code.
            </div>
          ) : (
            <div className="space-y-2 max-h-32 overflow-y-auto pr-1">
              {pendingInvites.map((inv) => {
                const c = CIRCUITS[inv.circuitId];
                return (
                  <div
                    key={inv.inviteId}
                    className="p-3 rounded-lg bg-[#0B0D11]/85 border border-cyan-500/40 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-white truncate">
                        {inv.fromDriverName} ({inv.fromDriverCode})
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono truncate">
                        {c?.name ?? inv.circuitId} · {inv.laps}L · Room {inv.roomCode}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() => onAcceptInvite(inv, myCompound)}
                        className="px-2.5 py-1.5 rounded bg-[#E10600] hover:bg-[#c50500] text-white font-semibold cursor-pointer"
                      >
                        Join
                      </button>
                      <button
                        onClick={() => onDeclineInvite(inv)}
                        className="p-1.5 rounded bg-[#1B202C] hover:bg-[#252c3b] text-slate-300 cursor-pointer"
                        title="Decline"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Saved Friends & Pending Friend Requests */}
        <div className="space-y-2 pt-2 border-t border-white/10">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-300">Saved Friends</span>
            <span className="font-mono text-slate-400 tabular-nums">
              {acceptedFriends.length}
              {incomingFriendRequests.length > 0
                ? ` · ${incomingFriendRequests.length} req`
                : ''}
            </span>
          </div>

          {incomingFriendRequests.map((req) => (
            <div
              key={req.pairId}
              className="px-3 py-2 rounded-lg bg-[#131720] border border-emerald-500/35 flex items-center justify-between gap-2 text-xs"
            >
              <div className="min-w-0">
                <div className="text-white font-semibold truncate">
                  {req.from.driverName} ({req.from.driverCode})
                </div>
                <div className="text-[10px] font-mono text-emerald-300">
                  Wants to add you as a friend
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void onAcceptFriendRequest(req.pairId)}
                  className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer"
                >
                  Accept
                </button>
                <button
                  type="button"
                  onClick={() => void onRemoveFriendship(req.pairId)}
                  className="p-1 rounded bg-[#1B202C] hover:bg-[#252c3b] text-slate-300 cursor-pointer"
                  title="Decline"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}

          {acceptedFriends.length === 0 ? (
            <div className="p-2.5 rounded-lg border border-white/10 bg-[#0B0D11]/55 text-[11px] text-slate-400 text-center">
              Add friends in Driver Profile or inside any Multiplayer room to invite them in one click.
            </div>
          ) : (
            <div className="space-y-1.5 max-h-28 overflow-y-auto pr-1">
              {acceptedFriends.map((friend) => {
                const friendTeam = TEAMS.find((t) => t.id === friend.teamId);
                return (
                  <div
                    key={friend.uid}
                    className="px-2.5 py-1.5 rounded bg-[#0B0D11]/75 border border-white/10 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-1 h-3.5 rounded-sm shrink-0"
                        style={{ backgroundColor: friendTeam?.primaryColor ?? '#38BDF8' }}
                      />
                      <span className="font-mono text-[11px] text-slate-400">
                        {friend.driverCode}
                      </span>
                      <span className="text-white truncate">{friend.driverName}</span>
                    </div>
                    <span
                      className={`text-[10px] font-mono shrink-0 ${
                        friend.onlineStatus === 'in_race'
                          ? 'text-amber-300'
                          : friend.onlineStatus === 'in_paddock'
                            ? 'text-emerald-400'
                            : 'text-slate-500'
                      }`}
                    >
                      {friend.onlineStatus === 'in_race'
                        ? 'RACING'
                        : friend.onlineStatus === 'in_paddock'
                          ? 'ONLINE'
                          : 'OFFLINE'}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

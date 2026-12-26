import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Cloud,
  Copy,
  Eye,
  Flag,
  Gamepad2,
  Gauge,
  LogOut,
  Mail,
  Maximize2,
  Mic,
  Minimize2,
  Newspaper,
  Search,
  Send,
  Settings,
  Sparkles,
  Trash2,
  Trophy,
  UserCheck,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from 'lucide-react';
import type { QueryDocumentSnapshot } from 'firebase/firestore';
import {
  AssistSettings,
  CareerRaceRecord,
  CareerState,
  CircuitId,
  CloudAccountMeta,
  ContractOffer,
  GamepadInputSource,
  GraphicsQualityPreset,
  PendingQualiGrid,
  PublicDriverProfile,
  RaceLaunchConfig,
  TireCompound,
  WeatherPreset,
} from '../types/game';
import {
  CircuitLeaderboardEntry,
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
  applyRnDUpgrade,
  DEFAULT_GAMEPAD_MAPPING,
  generateContractOffers,
  getRnDUpgradeBreakdown,
  getTeamSpecScore,
  getUpgradeMultipliers,
  sanitizeDriverCode,
  sanitizeDriverNumber,
  signContractOffer,
  TEAM_RND_FLOORS,
  updateDriverProfile,
} from '../store/careerStore';
import {
  getBreakthroughSpecInfo,
  getCareerChapter,
  getMoraleLabel,
  getTitleBattleInfo,
  getUnreadStoryCount,
  MAX_RND_LEVEL,
  sanitizeStoryState,
} from '../engine/careerStory';
import {
  getActiveRacePerkForRound,
  hasCompletedPressForRound,
  skipPressConferenceForRound,
} from '../engine/pressConference';
import {
  fetchCircuitLeaderboard,
  fetchRaceHistoryPage,
  FriendLookupProfile,
  getEffectiveOnlineStatus,
  getFriendshipPairId,
  lookupDriverByFriendCode,
  migrateLegacyRaceHistoryIfNeeded,
  sendRoomInviteToUid,
} from '../store/cloudCareer';
import { multiplayerClient } from '../store/multiplayerClient';
import {
  listPhysicalGamepads,
  readGamepadSource,
  selectActiveGamepad,
} from '../engine/input';
import { sampleSmoothCircuit2D } from '../engine/trackSpline';
import GarageViewport from './GarageViewport';
import CareerStoryPanel from './CareerStoryPanel';
import PressConferenceModal from './PressConferenceModal';
import MultiplayerLobbyPanel from './MultiplayerLobbyPanel';
import TrophyCabinetPanel from './TrophyCabinetPanel';
import DriverTutorialModal from './DriverTutorialModal';
import SettingsModal from './SettingsModal';
import { useFullscreen } from '../utils/fullscreen';
import { useDeviceMode } from '../utils/deviceMode';

export type HubTab =
  | 'quick_gp'
  | 'career'
  | 'multiplayer'
  | 'standings'
  | 'profile';

interface PaddockHubProps {
  career: CareerState;
  assists: AssistSettings;
  accountMeta: CloudAccountMeta | null;
  isGuest?: boolean;
  cloudSyncStatus: 'synced' | 'saving' | 'error';
  initialTab?: HubTab;
  pendingQualiGrid?: PendingQualiGrid | null;
  pendingInvites: RoomInviteDoc[];
  friendships: FriendshipDoc[];
  friendProfiles: Record<string, PublicDriverProfile>;
  onActiveTabChange?: (tab: HubTab) => void;
  onRequestSignIn?: () => void;
  onAcceptInvite: (invite: RoomInviteDoc, startingCompound?: TireCompound) => void;
  onDeclineInvite: (invite: RoomInviteDoc) => void;
  onSendFriendRequest: (
    target: FriendSnapshot
  ) => Promise<{ ok: boolean; status?: 'pending' | 'accepted'; message: string }>;
  onAcceptFriendRequest: (pairId: string) => Promise<void>;
  onRemoveFriendship: (pairId: string) => Promise<void>;
  onUpdateAssists: (next: AssistSettings) => void;
  onUpdateCareer: (next: CareerState) => void;
  onResetCareer: () => void;
  onSignOut: () => void;
  onDeleteAccount: () => Promise<void>;
  onSyncNow: () => void;
  onLaunchRace: (config: RaceLaunchConfig) => void;
}

function formatLapTime(sec: number | null | undefined): string {
  if (sec === null || sec === undefined) return '--:--.---';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(3)}`;
}

function buildCircuitSvgPath(circuitId: CircuitId): string {
  const pts = sampleSmoothCircuit2D(CIRCUITS[circuitId].points, 220);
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
  const pad = 16;
  const scale = Math.min((180 - pad * 2) / w, (120 - pad * 2) / h);
  const offsetX = (180 - w * scale) / 2 - minX * scale;
  const offsetY = (120 - h * scale) / 2 - minZ * scale;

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

export default function PaddockHub({
  career,
  assists,
  accountMeta,
  isGuest = false,
  cloudSyncStatus,
  initialTab,
  pendingQualiGrid,
  pendingInvites,
  friendships,
  friendProfiles,
  onActiveTabChange,
  onRequestSignIn,
  onAcceptInvite,
  onDeclineInvite,
  onSendFriendRequest,
  onAcceptFriendRequest,
  onRemoveFriendship,
  onUpdateAssists,
  onUpdateCareer,
  onResetCareer,
  onSignOut,
  onDeleteAccount,
  onSyncNow,
  onLaunchRace,
}: PaddockHubProps) {
  const [activeTab, setActiveTab] = useState<HubTab>(initialTab ?? 'quick_gp');
  const [careerSubView, setCareerSubView] = useState<'prep' | 'story'>('prep');
  const [pressModalMode, setPressModalMode] = useState<'none' | 'prompt' | 'conference'>('none');
  const [pressWillLaunchRace, setPressWillLaunchRace] = useState(false);
  const [profileSubTab, setProfileSubTab] = useState<'trophies' | 'account' | 'controls'>('trophies');
  const [showDeleteAccountModal, setShowDeleteAccountModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showTutorialModal, setShowTutorialModal] = useState(false);
  const autoTutorialCheckedRef = useRef<string | null>(null);
  const mainScrollRef = useRef<HTMLElement | null>(null);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteAccountError, setDeleteAccountError] = useState<string | null>(null);
  const [inspectCarOnly, setInspectCarOnly] = useState(false);
  const deviceMode = useDeviceMode();
  const isMobileHome = deviceMode.isTouchDevice;
  const [mpRoom, setMpRoom] = useState<MultiplayerRoomState | null>(() => multiplayerClient.getRoom());
  const { isFullscreen, supported: fullscreenSupported, toggleFullscreen } = useFullscreen(false);
  const [mpPreview, setMpPreview] = useState<{ teamId: string; compound: TireCompound }>({
    teamId: career.teamId,
    compound: 'medium',
  });

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  useEffect(() => {
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTop = 0;
    }
  }, [activeTab, careerSubView]);

  useEffect(() => {
    onActiveTabChange?.(activeTab);
  }, [activeTab, onActiveTabChange]);

  const tutorialSessionKey = accountMeta?.uid ?? (isGuest ? 'guest' : 'pending');
  useEffect(() => {
    if (tutorialSessionKey === 'pending') return;
    if (autoTutorialCheckedRef.current === tutorialSessionKey) return;
    autoTutorialCheckedRef.current = tutorialSessionKey;
    if (assists.showTutorialOnLogin !== false) {
      setShowTutorialModal(true);
      onUpdateAssists({
        ...assists,
        showTutorialOnLogin: false,
      });
    }
  }, [tutorialSessionKey, assists, onUpdateAssists]);

  useEffect(() => {
    return multiplayerClient.subscribe({
      onRoomState: (room) => setMpRoom(room),
    });
  }, []);

  const [presenceNowMs, setPresenceNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    if (activeTab !== 'multiplayer' && activeTab !== 'profile') return;
    setPresenceNowMs(Date.now());
    const timer = window.setInterval(() => setPresenceNowMs(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [activeTab]);

  // Friend ID Copy, Lookup & Mutual Friends List
  const [copiedFriendCode, setCopiedFriendCode] = useState(false);
  const [friendSearchInput, setFriendSearchInput] = useState('');
  const [friendSearchLoading, setFriendSearchLoading] = useState(false);
  const [friendSearchResult, setFriendSearchResult] = useState<
    | { status: 'idle' }
    | { status: 'not_found' }
    | { status: 'error'; message: string }
    | { status: 'found'; profile: FriendLookupProfile }
  >({ status: 'idle' });
  const [friendActionFeedback, setFriendActionFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [friendActionBusy, setFriendActionBusy] = useState<string | null>(null);

  const myUid = accountMeta?.uid ?? '';

  const friendshipByOtherUid = useMemo(() => {
    const map = new Map<string, FriendshipDoc>();
    if (!myUid) return map;
    friendships.forEach((f) => {
      const otherUid = f.memberUids.find((u) => u !== myUid);
      if (otherUid) map.set(otherUid, f);
    });
    return map;
  }, [friendships, myUid]);

  const incomingFriendRequests = useMemo(
    () =>
      myUid
        ? friendships
            .filter((f) => f.status === 'pending' && f.toUid === myUid)
            .map((f) => ({ pairId: f.pairId, from: f.profiles[f.fromUid] }))
            .filter((item) => Boolean(item.from))
        : [],
    [friendships, myUid]
  );

  const outgoingFriendRequests = useMemo(
    () =>
      myUid
        ? friendships
            .filter((f) => f.status === 'pending' && f.fromUid === myUid)
            .map((f) => ({ pairId: f.pairId, to: f.profiles[f.toUid] }))
            .filter((item) => Boolean(item.to))
        : [],
    [friendships, myUid]
  );

  const savedFriends = useMemo(
    () =>
      myUid
        ? friendships
            .filter((f) => f.status === 'accepted')
            .map((f) => {
              const otherUid = f.memberUids.find((u) => u !== myUid) ?? '';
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
            .sort((a, b) => a.driverName.localeCompare(b.driverName))
        : [],
    [friendships, friendProfiles, myUid, presenceNowMs]
  );

  // Quick GP state
  const [quickCircuit, setQuickCircuit] = useState<CircuitId>('spa');
  const [quickTeamId, setQuickTeamId] = useState<string>(career.teamId);
  const [quickLaps, setQuickLaps] = useState<number>(3);
  const [quickWeather, setQuickWeather] = useState<WeatherPreset>('dynamic');
  const [quickCompound, setQuickCompound] = useState<TireCompound>('medium');
  const [circuitLeaderboard, setCircuitLeaderboard] = useState<CircuitLeaderboardEntry[]>([]);
  const leaderboardCacheRef = useRef<
    Map<CircuitId, { entries: CircuitLeaderboardEntry[]; fetchedAtMs: number }>
  >(new Map());

  useEffect(() => {
    if (activeTab !== 'quick_gp' || !accountMeta?.uid) {
      return;
    }
    const cached = leaderboardCacheRef.current.get(quickCircuit);
    if (cached && Date.now() - cached.fetchedAtMs < 120_000) {
      setCircuitLeaderboard(cached.entries);
      return;
    }
    let cancelled = false;
    void fetchCircuitLeaderboard(quickCircuit, 5).then((res) => {
      if (cancelled) return;
      leaderboardCacheRef.current.set(quickCircuit, {
        entries: res.entries,
        fetchedAtMs: Date.now(),
      });
      setCircuitLeaderboard(res.entries);
    });
    return () => {
      cancelled = true;
    };
  }, [activeTab, quickCircuit, accountMeta?.uid]);

  // Career race prep & paginated race history state (8 races per page)
  const [careerCompound, setCareerCompound] = useState<TireCompound>('medium');
  const [careerWeather, setCareerWeather] = useState<WeatherPreset>('dynamic');
  const [standingsView, setStandingsView] = useState<'drivers' | 'constructors'>('drivers');
  const [historyPageIndex, setHistoryPageIndex] = useState(0);
  const [historyCursors, setHistoryCursors] = useState<Array<QueryDocumentSnapshot | null>>([null]);
  const [historyItems, setHistoryItems] = useState<CareerRaceRecord[]>([]);
  const [historyNextCursor, setHistoryNextCursor] = useState<QueryDocumentSnapshot | null>(null);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const migratedHistoryUidRef = useRef<string | null>(null);

  useEffect(() => {
    if (activeTab !== 'standings') return;
    if (!accountMeta?.uid) {
      const start = historyPageIndex * 8;
      setHistoryItems(career.raceHistory.slice(start, start + 8));
      setHistoryHasMore(start + 8 < career.raceHistory.length);
      return;
    }

    let cancelled = false;
    const uid = accountMeta.uid;
    const cursor = historyCursors[historyPageIndex] ?? null;

    const loadPage = async () => {
      setHistoryLoading(true);
      try {
        let res = await fetchRaceHistoryPage(uid, 8, cursor);
        if (
          !cancelled &&
          historyPageIndex === 0 &&
          res.items.length === 0 &&
          career.raceHistory.length > 0 &&
          migratedHistoryUidRef.current !== uid
        ) {
          migratedHistoryUidRef.current = uid;
          await migrateLegacyRaceHistoryIfNeeded(uid, career.raceHistory);
          res = await fetchRaceHistoryPage(uid, 8, null);
        }
        if (cancelled) return;
        setHistoryItems(res.items);
        setHistoryNextCursor(res.lastDoc);
        setHistoryHasMore(res.hasMore);
      } catch {
        if (!cancelled) {
          const start = historyPageIndex * 8;
          setHistoryItems(career.raceHistory.slice(start, start + 8));
          setHistoryHasMore(start + 8 < career.raceHistory.length);
        }
      } finally {
        if (!cancelled) setHistoryLoading(false);
      }
    };

    void loadPage();
    return () => {
      cancelled = true;
    };
  }, [activeTab, accountMeta?.uid, historyPageIndex, historyCursors, career.raceHistory]);

  useEffect(() => {
    setHistoryPageIndex(0);
    setHistoryCursors([null]);
  }, [accountMeta?.uid, career.raceHistory.length]);

  // Editable driver identity drafts synced with career
  const [nameDraft, setNameDraft] = useState(career.driverName);
  const [codeDraft, setCodeDraft] = useState(career.driverCode);
  const [numDraft, setNumDraft] = useState(String(career.driverNumber));

  useEffect(() => {
    setNameDraft(career.driverName);
    setCodeDraft(career.driverCode);
    setNumDraft(String(career.driverNumber));
  }, [career.driverName, career.driverCode, career.driverNumber]);

  const commitDriverIdentity = (nextName: string, nextCode: string, nextNumRaw: string) => {
    const parsedNum = Number.parseInt(nextNumRaw, 10);
    const cleanNum = Number.isFinite(parsedNum) ? sanitizeDriverNumber(parsedNum) : career.driverNumber;
    const cleanCode = sanitizeDriverCode(nextCode);
    const cleanName = nextName.trim() || 'Alex Mercer';
    if (
      cleanName === career.driverName &&
      cleanCode === career.driverCode &&
      cleanNum === career.driverNumber
    ) {
      return;
    }
    onUpdateCareer(updateDriverProfile(career, cleanName, cleanCode, cleanNum));
  };

  // Live Gamepad Monitor & Calibration Wizard in Controls Tab
  const [detectedPads, setDetectedPads] = useState<Array<{ index: number; id: string }>>([]);
  const [padLive, setPadLive] = useState<{
    connected: boolean;
    index: number | null;
    name: string;
    steer: number;
    throttle: number;
    brake: number;
  }>({
    connected: false,
    index: null,
    name: '',
    steer: 0,
    throttle: 0,
    brake: 0,
  });

  type CalibTarget = 'steer' | 'throttle' | 'brake' | 'shiftUp' | 'shiftDown' | null;
  const [calibratingTarget, setCalibratingTarget] = useState<CalibTarget>(null);
  const calibTargetRef = useRef<CalibTarget>(null);
  calibTargetRef.current = calibratingTarget;
  const calibBaselineRef = useRef<{ axes: number[]; buttons: number[] } | null>(null);
  const assistsRef = useRef(assists);
  assistsRef.current = assists;
  const onUpdateAssistsRef = useRef(onUpdateAssists);
  onUpdateAssistsRef.current = onUpdateAssists;

  const startCalibration = (target: Exclude<CalibTarget, null>) => {
    const pad = selectActiveGamepad(assistsRef.current.gamepadMapping);
    if (!pad) return;
    calibBaselineRef.current = {
      axes: [...pad.axes],
      buttons: pad.buttons.map((b) => b.value || (b.pressed ? 1 : 0)),
    };
    setCalibratingTarget(target);
  };

  useEffect(() => {
    const pollPads = () => {
      const pads = listPhysicalGamepads();
      setDetectedPads((prev) => {
        if (
          prev.length === pads.length &&
          prev.every((p, i) => p.index === pads[i].index && p.id === pads[i].id)
        ) {
          return prev;
        }
        return pads.map((p) => ({ index: p.index, id: p.id }));
      });

      const curAssists = assistsRef.current;
      const map = curAssists.gamepadMapping;
      const pad = selectActiveGamepad(map);

      if (pad) {
        const steer = (pad.axes[map.steerAxis] ?? 0) * (map.steerInvert ? -1 : 1);
        const throttle = readGamepadSource(pad, map.throttleSource);
        const brake = readGamepadSource(pad, map.brakeSource);

        setPadLive({
          connected: true,
          index: pad.index,
          name: pad.id,
          steer,
          throttle,
          brake,
        });

        const target = calibTargetRef.current;
        if (target) {
          if (!calibBaselineRef.current) {
            calibBaselineRef.current = {
              axes: [...pad.axes],
              buttons: pad.buttons.map((b) => b.value || (b.pressed ? 1 : 0)),
            };
          }
          const base = calibBaselineRef.current;

          if (target === 'steer') {
            for (let i = 0; i < pad.axes.length; i++) {
              if (Math.abs((pad.axes[i] ?? 0) - (base.axes[i] ?? 0)) > 0.35) {
                onUpdateAssistsRef.current({
                  ...curAssists,
                  gamepadMapping: { ...map, steerAxis: i },
                });
                setCalibratingTarget(null);
                calibBaselineRef.current = null;
                break;
              }
            }
          } else if (target === 'throttle' || target === 'brake') {
            let detected: GamepadInputSource | null = null;
            for (let i = 0; i < pad.buttons.length; i++) {
              const val = pad.buttons[i]?.value || (pad.buttons[i]?.pressed ? 1 : 0);
              if (val > 0.55 && (base.buttons[i] ?? 0) < 0.3) {
                detected = { type: 'button', index: i, restValue: 0, activeSign: 1 };
                break;
              }
            }
            if (!detected) {
              for (let i = 0; i < pad.axes.length; i++) {
                const baseVal = base.axes[i] ?? 0;
                const delta = (pad.axes[i] ?? 0) - baseVal;
                if (Math.abs(delta) > 0.45) {
                  const restValue = Math.abs(baseVal) > 0.5 ? (baseVal < 0 ? -1 : 1) : 0;
                  detected = {
                    type: 'axis',
                    index: i,
                    restValue,
                    activeSign: delta > 0 ? 1 : -1,
                  };
                  break;
                }
              }
            }
            if (detected) {
              onUpdateAssistsRef.current({
                ...curAssists,
                gamepadMapping: {
                  ...map,
                  [target === 'throttle' ? 'throttleSource' : 'brakeSource']: detected,
                },
              });
              setCalibratingTarget(null);
              calibBaselineRef.current = null;
            }
          } else if (target === 'shiftUp' || target === 'shiftDown') {
            for (let i = 0; i < pad.buttons.length; i++) {
              const pressed = Boolean(pad.buttons[i]?.pressed);
              if (pressed && (base.buttons[i] ?? 0) < 0.3) {
                onUpdateAssistsRef.current({
                  ...curAssists,
                  gamepadMapping: {
                    ...map,
                    [target === 'shiftUp' ? 'shiftUpButton' : 'shiftDownButton']: i,
                  },
                });
                setCalibratingTarget(null);
                calibBaselineRef.current = null;
                break;
              }
            }
          }
        }
      } else {
        setPadLive((prev) =>
          prev.connected
            ? { connected: false, index: null, name: '', steer: 0, throttle: 0, brake: 0 }
            : prev
        );
      }
    };

    pollPads();
    const id = window.setInterval(pollPads, 60);
    window.addEventListener('gamepadconnected', pollPads);
    window.addEventListener('gamepaddisconnected', pollPads);
    return () => {
      clearInterval(id);
      window.removeEventListener('gamepadconnected', pollPads);
      window.removeEventListener('gamepaddisconnected', pollPads);
    };
  }, []);

  const showcaseTeamId =
    activeTab === 'quick_gp'
      ? quickTeamId
      : activeTab === 'multiplayer'
        ? mpPreview.teamId
        : career.teamId;
  const showcaseCompound =
    activeTab === 'quick_gp'
      ? quickCompound
      : activeTab === 'multiplayer'
        ? mpPreview.compound
        : careerCompound;

  const careerCircuitId = CIRCUIT_ORDER[career.roundIndex % CIRCUIT_ORDER.length];
  const careerCircuit = CIRCUITS[careerCircuitId];
  const careerTeam = TEAMS.find((t) => t.id === career.teamId) ?? TEAMS[0];
  const upgrades = getUpgradeMultipliers(career, true);

  const quickQualiGrid =
    pendingQualiGrid?.mode === 'quick_race' && pendingQualiGrid.circuitId === quickCircuit
      ? pendingQualiGrid
      : null;
  const careerQualiGrid =
    pendingQualiGrid?.mode === 'career_race' &&
    pendingQualiGrid.circuitId === careerCircuitId &&
    pendingQualiGrid.roundIndex === career.roundIndex &&
    pendingQualiGrid.season === career.season
      ? pendingQualiGrid
      : null;

  const contractOffers = useMemo(() => generateContractOffers(career), [career]);
  const activeContract = career.contract;
  const activeRival = career.rival;
  const playerStandingRow = career.driverStandings.find((d) => d.isPlayer);
  const rivalStandingRow = activeRival
    ? career.driverStandings.find((d) => !d.isPlayer && d.driverCode === activeRival.driverCode)
    : undefined;

  const storyState = useMemo(
    () =>
      sanitizeStoryState(
        career.story,
        career.driverName,
        career.teamId,
        activeRival?.driverName,
        career.season
      ),
    [career.story, career.driverName, career.teamId, activeRival?.driverName, career.season]
  );
  const unreadStoryCount = useMemo(() => getUnreadStoryCount(storyState), [storyState]);
  const titleBattle = useMemo(() => getTitleBattleInfo(career), [career]);
  const careerChapter = useMemo(
    () => getCareerChapter(career.reputation, career.careerTotals),
    [career.reputation, career.careerTotals]
  );
  const moraleMeta = useMemo(() => getMoraleLabel(storyState.morale), [storyState.morale]);
  const pressCompletedThisRound = useMemo(() => hasCompletedPressForRound(career), [career]);
  const activeRacePerk = useMemo(() => getActiveRacePerkForRound(career), [career]);

  const circuitPaths = useMemo(() => {
    const map = {} as Record<CircuitId, string>;
    CIRCUIT_ORDER.forEach((cid) => {
      map[cid] = buildCircuitSvgPath(cid);
    });
    return map;
  }, []);

  const mpIsHost = mpRoom && accountMeta ? mpRoom.hostUid === accountMeta.uid : false;
  const mpMe = accountMeta ? mpRoom?.players.find((p) => p.uid === accountMeta.uid) ?? null : null;

  const launchCareerRaceNow = () => {
    onLaunchRace({
      mode: 'career_race',
      circuitId: careerCircuitId,
      teamId: career.teamId,
      laps: careerCircuit.defaultLaps,
      weatherPreset: careerWeather,
      startingCompound: careerCompound,
      gridStartPosition: careerQualiGrid?.gridPosition ?? 5,
      driverName: career.driverName,
      driverCode: career.driverCode,
      driverNumber: career.driverNumber,
      rivalDriverCode: activeRival?.driverCode ?? null,
    });
  };

  const handlePrimaryLaunch = () => {
    if (activeTab === 'multiplayer') {
      if (isGuest || !accountMeta) {
        onRequestSignIn?.();
        return;
      }
      if (mpRoom) {
        if (mpIsHost) {
          multiplayerClient.startRace();
        } else {
          multiplayerClient.updatePlayer({ ready: !(mpMe?.ready ?? false) });
        }
      } else {
        multiplayerClient.createRoom(
          { circuitId: quickCircuit, laps: quickLaps, weatherPreset: quickWeather, fillWithAi: true },
          quickCompound
        );
      }
      return;
    }
    if (activeTab === 'career' || activeTab === 'standings') {
      if (!pressCompletedThisRound) {
        setPressWillLaunchRace(true);
        setPressModalMode('prompt');
        return;
      }
      launchCareerRaceNow();
    } else {
      onLaunchRace({
        mode: 'quick_race',
        circuitId: quickCircuit,
        teamId: quickTeamId,
        laps: quickLaps,
        weatherPreset: quickWeather,
        startingCompound: quickCompound,
        gridStartPosition: quickQualiGrid?.gridPosition ?? 6,
        driverName: career.driverName,
        driverCode: career.driverCode,
        driverNumber: career.driverNumber,
      });
    }
  };

  const handleUpgradeRnD = (key: keyof CareerState['rnd']) => {
    const { updated } = applyRnDUpgrade(career, key);
    if (updated !== career) {
      onUpdateCareer(updated);
    }
  };

  const handleSignOffer = (offer: ContractOffer) => {
    if (!offer.unlocked) return;
    onUpdateCareer(signContractOffer(career, offer));
  };

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#0B0D11]">
      {/* Live 3D Showroom Background */}
      <div className="absolute inset-0 z-0">
        <GarageViewport
          teamId={showcaseTeamId}
          compound={showcaseCompound}
          driverNumber={career.driverNumber}
        />
      </div>

      {/* Subtle Bottom Gradient Scrim for Legibility */}
      {!inspectCarOnly && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-[#0B0D11] via-[#0B0D11]/70 to-transparent z-[1]" />
      )}

      {/* Top Navigation Bar: Dedicated compact bar on mobile, exact existing 3-zone bar on PC */}
      {isMobileHome ? (
        <header
          className="relative z-20 flex items-center justify-between gap-2 px-3 py-2.5 bg-[#0B0D11]/95 border-b border-white/10"
          style={{
            paddingLeft: 'max(0.75rem, env(safe-area-inset-left))',
            paddingRight: 'max(0.75rem, env(safe-area-inset-right))',
            paddingTop: 'max(0.6rem, env(safe-area-inset-top))',
          }}
        >
          <div className="font-display text-base font-bold tracking-wider uppercase text-white whitespace-nowrap shrink-0">
            Apex Grid GP
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowSettingsModal(true)}
              aria-label="Settings"
              className="w-9 h-9 rounded-md bg-[#131720] border border-white/15 text-slate-200 flex items-center justify-center"
            >
              <Settings className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setInspectCarOnly(false);
                setActiveTab('profile');
                setProfileSubTab('controls');
              }}
              aria-label="Controls and Assists"
              className="w-9 h-9 rounded-md bg-[#131720] border border-white/15 text-cyan-300 flex items-center justify-center"
            >
              <Gamepad2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setInspectCarOnly((v) => !v)}
              aria-label={inspectCarOnly ? 'Show Paddock Menu' : 'Inspect Car'}
              className={`w-9 h-9 rounded-md border flex items-center justify-center ${
                inspectCarOnly
                  ? 'bg-[#E10600] border-[#E10600] text-white'
                  : 'bg-[#131720] border-white/15 text-slate-200'
              }`}
            >
              <Eye className="w-4 h-4" />
            </button>
            {fullscreenSupported && (
              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
                className="w-9 h-9 rounded-md bg-[#131720] border border-white/15 text-slate-200 flex items-center justify-center"
              >
                {isFullscreen ? (
                  <Minimize2 className="w-4 h-4 text-cyan-400" />
                ) : (
                  <Maximize2 className="w-4 h-4" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={handlePrimaryLaunch}
              className="h-9 px-3 text-[11px] font-semibold tracking-wide uppercase bg-[#E10600] text-white rounded-md whitespace-nowrap shrink-0"
            >
              {activeTab === 'multiplayer'
                ? isGuest || !accountMeta
                  ? 'Sign In'
                  : mpRoom
                    ? mpIsHost
                      ? 'Start'
                      : mpMe?.ready
                        ? 'Unready'
                        : 'Ready'
                    : 'Host'
                : activeTab === 'career' || activeTab === 'standings'
                  ? `R${career.roundIndex + 1}`
                  : 'Race'}
            </button>
          </div>
        </header>
      ) : (
        <header className="relative z-20 flex items-center justify-between gap-6 px-6 py-4 bg-[#0B0D11]/90 border-b border-white/10">
          {/* Zone 1: Single text brand wordmark */}
          <div className="font-display text-xl font-bold tracking-wider uppercase text-white whitespace-nowrap shrink-0">
            Apex Grid GP
          </div>

          {/* Zone 2: Clean single-line navigation links */}
          <nav data-gamepad-tabs="primary" className="flex items-center gap-6 text-sm font-medium">
            {[
              { id: 'quick_gp', label: 'Quick GP', isActive: activeTab === 'quick_gp' },
              {
                id: 'career',
                label: 'Championship',
                isActive: activeTab === 'career' || activeTab === 'standings',
              },
              {
                id: 'multiplayer',
                label:
                  pendingInvites.length > 0
                    ? `Multiplayer (${pendingInvites.length})`
                    : mpRoom
                      ? `Multiplayer · ${mpRoom.roomCode}`
                      : 'Multiplayer',
                isActive: activeTab === 'multiplayer',
              },
              {
                id: 'profile',
                label:
                  incomingFriendRequests.length > 0
                    ? `Trophies & Profile (${incomingFriendRequests.length})`
                    : 'Trophies & Profile',
                isActive: activeTab === 'profile',
              },
            ].map((tab) => (
              <button
                key={tab.id}
                data-active={tab.isActive && !inspectCarOnly ? 'true' : 'false'}
                onClick={() => {
                  setInspectCarOnly(false);
                  setActiveTab(tab.id as HubTab);
                }}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 cursor-pointer ${
                  tab.isActive && !inspectCarOnly
                    ? 'text-white border-[#E10600]'
                    : 'text-slate-400 border-transparent hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: Settings, Fullscreen & Primary Action */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowSettingsModal(true)}
              className="px-3 py-2 text-xs font-medium bg-[#131720] hover:bg-[#1B202C] border border-white/15 text-slate-200 hover:text-white rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              title="Settings, Tutorial & Account"
            >
              <Settings className="w-3.5 h-3.5 text-slate-300" />
              <span>Settings</span>
            </button>
            {fullscreenSupported && (
              <button
                onClick={toggleFullscreen}
                className="px-3 py-2 text-xs font-medium bg-[#131720] hover:bg-[#1B202C] border border-white/15 text-slate-200 hover:text-white rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                title={isFullscreen ? 'Restore Window Size (F)' : 'Enter Fullscreen (F)'}
              >
                {isFullscreen ? (
                  <Minimize2 className="w-3.5 h-3.5 text-cyan-400" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5 text-slate-300" />
                )}
                <span>{isFullscreen ? 'Restore' : 'Fullscreen'}</span>
                <span className="font-mono text-[10px] text-slate-400">F</span>
              </button>
            )}
            <button
              onClick={handlePrimaryLaunch}
              className="px-5 py-2 text-xs font-semibold tracking-wide uppercase bg-[#E10600] hover:bg-[#c50500] text-white rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {activeTab === 'multiplayer'
                ? isGuest || !accountMeta
                  ? 'Sign In to Race Online'
                  : mpRoom
                    ? mpIsHost
                      ? 'Start Online Race'
                      : mpMe?.ready
                        ? 'Cancel Ready'
                        : 'Mark Ready'
                    : 'Host Private Room'
                : activeTab === 'career' || activeTab === 'standings'
                  ? `Start Round ${career.roundIndex + 1}`
                  : 'Launch Grand Prix'}
            </button>
          </div>
        </header>
      )}

      {/* Showroom Toggle & Controls Shortcut (Desktop Only — integrated into mobile header above) */}
      {!isMobileHome && (
        <div className="absolute top-20 right-6 z-20 flex items-center gap-2">
          <button
            onClick={() => {
              setInspectCarOnly(false);
              setActiveTab('profile');
              setProfileSubTab('controls');
            }}
            className="px-3 py-1.5 text-xs font-medium bg-[#131720]/95 border border-white/15 rounded-md text-slate-200 hover:text-white hover:border-white/30 transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5"
          >
            <Gamepad2 className="w-3.5 h-3.5 text-cyan-400" />
            Controls &amp; Assists
          </button>
          <button
            onClick={() => setInspectCarOnly((v) => !v)}
            className="px-3 py-1.5 text-xs font-medium bg-[#131720]/95 border border-white/15 rounded-md text-slate-200 hover:text-white hover:border-white/30 transition-colors cursor-pointer whitespace-nowrap"
          >
            {inspectCarOnly ? 'Show Paddock Menu' : 'Hide Menu · Inspect Car'}
          </button>
        </div>
      )}

      {/* Live Incoming Friend Invite Toast when browsing other tabs */}
      {!inspectCarOnly && pendingInvites.length > 0 && activeTab !== 'multiplayer' && (
        <div
          className={`absolute z-20 bg-[#131720]/95 border border-cyan-500/45 rounded-lg px-4 py-2.5 shadow-xl flex items-center justify-between gap-4 text-xs ${
            isMobileHome ? 'top-15 left-3 right-3' : 'top-20 left-6 max-w-md'
          }`}
        >
          <div className="min-w-0">
            <div className="font-semibold text-white truncate flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              Invite from {pendingInvites[0].fromDriverName} ({pendingInvites[0].fromDriverCode})
            </div>
            <div className="text-[11px] text-slate-300 font-mono truncate mt-0.5">
              {CIRCUITS[pendingInvites[0].circuitId]?.name ?? pendingInvites[0].circuitId} ·{' '}
              {pendingInvites[0].laps}L · Room {pendingInvites[0].roomCode}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => {
                onAcceptInvite(pendingInvites[0], quickCompound);
                setActiveTab('multiplayer');
              }}
              className="px-3 py-1.5 rounded bg-[#E10600] hover:bg-[#c50500] text-white font-semibold cursor-pointer"
            >
              Join
            </button>
            <button
              onClick={() => onDeclineInvite(pendingInvites[0])}
              className="p-1.5 rounded bg-[#1B202C] hover:bg-[#252c3b] text-slate-300 cursor-pointer"
              title="Decline Invite"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content Dock (justify-start + mt-auto keeps short panels bottom-anchored while tall panels stay fully scrollable to the top) */}
      {!inspectCarOnly && (
        <main
          ref={mainScrollRef}
          className={
            isMobileHome
              ? 'relative z-10 h-[calc(100%-56px)] flex flex-col justify-start px-3 pt-28 pb-24 overflow-y-auto'
              : 'relative z-10 h-[calc(100%-65px)] flex flex-col justify-start px-6 pb-6 pt-0 overflow-y-auto'
          }
        >
          <div
            className={
              isMobileHome
                ? 'w-full max-w-6xl mx-auto bg-[#131720]/95 border border-white/10 rounded-xl p-3.5 shadow-2xl'
                : 'mt-auto w-full max-w-6xl mx-auto bg-[#131720]/95 border border-white/10 rounded-xl p-6 shadow-2xl'
            }
          >
            {/* TAB 1: QUICK GRAND PRIX */}
            {activeTab === 'quick_gp' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Circuit Selection */}
                <div className="lg:col-span-7 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <h2 className="font-display text-lg font-bold text-white tracking-wide">
                      Select Circuit ({CIRCUIT_ORDER.length} Maps)
                    </h2>
                    <span className="text-xs text-slate-400">
                      {isMobileHome
                        ? 'Independent Quick Race'
                        : 'Independent Quick Race · Does Not Affect Championship Points'}
                    </span>
                  </div>

                  <div
                    className={
                      isMobileHome
                        ? 'grid grid-cols-1 sm:grid-cols-2 gap-2'
                        : 'grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[268px] overflow-y-auto pr-1'
                    }
                  >
                    {CIRCUIT_ORDER.map((cid) => {
                      const c = CIRCUITS[cid];
                      const active = quickCircuit === cid;
                      const best = career.bestLapsByCircuit[cid];
                      return (
                        <button
                          key={cid}
                          onClick={() => {
                            setQuickCircuit(cid);
                            setQuickLaps(c.defaultLaps);
                          }}
                          className={`text-left p-3 rounded-lg border transition-colors cursor-pointer flex items-center gap-3 ${
                            active
                              ? 'bg-[#1B202C] border-[#E10600]'
                              : 'bg-[#0B0D11]/70 border-white/10 hover:border-white/25'
                          }`}
                        >
                          <svg
                            viewBox="0 0 180 120"
                            className="w-16 h-12 shrink-0"
                            aria-hidden="true"
                          >
                            <path
                              d={circuitPaths[cid]}
                              fill="none"
                              stroke={active ? '#E10600' : '#64748B'}
                              strokeWidth="5"
                              strokeLinejoin="round"
                            />
                          </svg>
                          <div className="min-w-0 flex-1">
                            <div className="font-display font-bold text-sm text-white truncate">
                              {c.name}
                            </div>
                            <div className="text-xs text-slate-400 mt-0.5 truncate">
                              {c.country} · {c.lengthKm.toFixed(2)} km{c.isNightRace ? ' · Night' : ''}
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
                              Best: {formatLapTime(best)}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  <p className="text-xs text-slate-400 leading-relaxed pt-1">
                    {CIRCUITS[quickCircuit].description}
                  </p>
                  {CIRCUITS[quickCircuit].signatureFeatures?.signatureTrait && (
                    <div className="text-[11px] font-medium text-amber-300/90">
                      Signature: {CIRCUITS[quickCircuit].signatureFeatures.signatureTrait}
                    </div>
                  )}
                  {accountMeta && (
                    <div className="pt-1 border-t border-white/10 flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="text-slate-400 font-semibold uppercase tracking-wider">
                        Track Records:
                      </span>
                      {circuitLeaderboard.length === 0 ? (
                        <span className="text-slate-500 font-mono">
                          Set a valid lap to claim P1 on {CIRCUITS[quickCircuit].country}
                        </span>
                      ) : (
                        circuitLeaderboard.map((entry, idx) => (
                          <span
                            key={entry.entryId}
                            className={`px-2 py-0.5 rounded border font-mono tabular-nums ${
                              entry.uid === accountMeta.uid
                                ? 'bg-[#E10600]/20 border-[#E10600]/50 text-white'
                                : 'bg-[#0B0D11]/70 border-white/10 text-slate-300'
                            }`}
                          >
                            P{idx + 1} {entry.driverCode} {formatLapTime(entry.bestLapSec)}
                          </span>
                        ))
                      )}
                    </div>
                  )}
                </div>

                {/* Driver Identity, Race Setup & Livery */}
                <div className="lg:col-span-5 space-y-3.5 border-t lg:border-t-0 lg:border-l border-white/10 pt-4 lg:pt-0 lg:pl-6">
                  {/* Custom Driver Identity */}
                  <div className="grid grid-cols-12 gap-2">
                    <div className="col-span-6">
                      <label className="block text-[11px] font-medium text-slate-400 mb-1">
                        Driver Name
                      </label>
                      <input
                        type="text"
                        maxLength={22}
                        value={nameDraft}
                        onChange={(e) => setNameDraft(e.target.value)}
                        onBlur={() => commitDriverIdentity(nameDraft, codeDraft, numDraft)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.currentTarget.blur();
                          }
                        }}
                        placeholder="Alex Mercer"
                        className="w-full bg-[#0B0D11] border border-white/15 rounded-md px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-[#E10600]"
                      />
                    </div>
                    <div className="col-span-3">
                      <label className="block text-[11px] font-medium text-slate-400 mb-1">
                        Code
                      </label>
                      <input
                        type="text"
                        maxLength={3}
                        value={codeDraft}
                        onChange={(e) => {
                          const v = e.target.value.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 3);
                          setCodeDraft(v);
                        }}
                        onBlur={() => commitDriverIdentity(nameDraft, codeDraft, numDraft)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.currentTarget.blur();
                          }
                        }}
                        placeholder="MER"
                        className="w-full bg-[#0B0D11] border border-white/15 rounded-md px-2 py-1.5 text-xs font-mono uppercase text-white text-center focus:outline-none focus:border-[#E10600]"
                      />
                    </div>
                    <div className="col-span-3">
                      <label className="block text-[11px] font-medium text-slate-400 mb-1">
                        Car #
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={99}
                        value={numDraft}
                        onChange={(e) => setNumDraft(e.target.value)}
                        onBlur={() => commitDriverIdentity(nameDraft, codeDraft, numDraft)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.currentTarget.blur();
                          }
                        }}
                        className="w-full bg-[#0B0D11] border border-white/15 rounded-md px-2 py-1.5 text-xs font-mono tabular-nums text-white text-center focus:outline-none focus:border-[#E10600]"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="text-xs font-medium text-slate-400 mb-1.5">
                      Constructor Livery
                    </div>
                    <div className="grid grid-cols-5 gap-2">
                      {TEAMS.map((t) => (
                        <button
                          key={t.id}
                          onClick={() => setQuickTeamId(t.id)}
                          title={t.name}
                          className={`p-2 rounded-md border text-center transition-colors cursor-pointer ${
                            quickTeamId === t.id
                              ? 'border-white bg-[#1B202C]'
                              : 'border-white/10 bg-[#0B0D11]/60 hover:border-white/30'
                          }`}
                        >
                          <div
                            className="w-full h-2.5 rounded-sm mb-1"
                            style={{ backgroundColor: t.primaryColor }}
                          />
                          <div className="font-mono text-[11px] font-semibold text-slate-200">
                            {t.shortName}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-400 mb-1">
                        Weather Mode
                      </label>
                      <select
                        value={quickWeather}
                        onChange={(e) => setQuickWeather(e.target.value as WeatherPreset)}
                        className="w-full bg-[#0B0D11] border border-white/15 rounded-md px-3 py-1.5 text-xs text-white focus:outline-none focus:border-[#E10600]"
                      >
                        <option value="dynamic">Dynamic Shifting</option>
                        <option value="clear">Clear & Dry</option>
                        <option value="overcast">Overcast Clouds</option>
                        <option value="light_rain">Light Rain</option>
                        <option value="heavy_rain">Heavy Storm</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-400 mb-1">
                        Starting Tire
                      </label>
                      <select
                        value={quickCompound}
                        onChange={(e) => setQuickCompound(e.target.value as TireCompound)}
                        className="w-full bg-[#0B0D11] border border-white/15 rounded-md px-3 py-1.5 text-xs text-white focus:outline-none focus:border-[#E10600]"
                      >
                        {(Object.keys(TIRE_COMPOUND_SPECS) as TireCompound[]).map((comp) => (
                          <option key={comp} value={comp}>
                            {TIRE_COMPOUND_SPECS[comp].label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs mb-1">
                      <span className="text-slate-400">Race Distance</span>
                      <span className="font-mono tabular-nums text-white font-semibold">
                        {quickLaps} Laps{quickLaps >= 3 ? ' · Mandatory Pit' : ''}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={10}
                      value={quickLaps}
                      onChange={(e) => setQuickLaps(Number(e.target.value))}
                      className="w-full accent-[#E10600]"
                    />
                  </div>

                  {quickQualiGrid && (
                    <div className="px-3 py-1.5 rounded-md bg-emerald-950/50 border border-emerald-500/40 flex items-center justify-between text-[11px] font-mono">
                      <span className="text-emerald-300 font-semibold">
                        Qualified P{quickQualiGrid.gridPosition} · Grid Locked
                      </span>
                      <span className="text-slate-300">{formatLapTime(quickQualiGrid.bestLapSec)}</span>
                    </div>
                  )}

                  <div className="flex items-center gap-3 pt-1">
                    <button
                      onClick={() =>
                        onLaunchRace({
                          mode: 'quick_race',
                          circuitId: quickCircuit,
                          teamId: quickTeamId,
                          laps: quickLaps,
                          weatherPreset: quickWeather,
                          startingCompound: quickCompound,
                          gridStartPosition: quickQualiGrid?.gridPosition ?? 6,
                          driverName: career.driverName,
                          driverCode: career.driverCode,
                          driverNumber: career.driverNumber,
                        })
                      }
                      className="flex-1 py-2.5 px-4 bg-[#E10600] hover:bg-[#c50500] text-white text-xs font-semibold uppercase tracking-wide rounded-md transition-colors cursor-pointer flex items-center justify-center gap-2"
                    >
                      <Flag className="w-3.5 h-3.5" />
                      {quickQualiGrid
                        ? `Grid Race (Start P${quickQualiGrid.gridPosition})`
                        : 'Grid Race (Start P6)'}
                    </button>
                    <button
                      onClick={() =>
                        onLaunchRace({
                          mode: 'qualifying',
                          circuitId: quickCircuit,
                          teamId: quickTeamId,
                          laps: 3,
                          weatherPreset: quickWeather,
                          startingCompound: quickCompound,
                          gridStartPosition: 1,
                          driverName: career.driverName,
                          driverCode: career.driverCode,
                          driverNumber: career.driverNumber,
                          weekendTarget: 'quick_race',
                          weekendLaps: quickLaps,
                        })
                      }
                      className="py-2.5 px-4 bg-[#1B202C] hover:bg-[#252c3b] border border-cyan-500/40 text-cyan-200 text-xs font-semibold uppercase tracking-wide rounded-md transition-colors cursor-pointer whitespace-nowrap"
                    >
                      Qualify (Q1–Q3)
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: CHAMPIONSHIP MODE (with sticky sub-tabs for Race & R&D, Story & Inbox, Standings) */}
            {(activeTab === 'career' || activeTab === 'standings') && (
              <div
                className={
                  isMobileHome
                    ? 'sticky top-0 z-20 -mx-3.5 -mt-3.5 px-3.5 pt-3 pb-3 mb-4 rounded-t-xl bg-[#131720]/95 backdrop-blur-md border-b border-white/10 flex flex-wrap items-center justify-between gap-2'
                    : 'sticky top-0 z-20 -mx-6 -mt-6 px-6 pt-4 pb-3 mb-4 rounded-t-xl bg-[#131720]/95 backdrop-blur-md border-b border-white/10 flex flex-wrap items-center justify-between gap-2'
                }
              >
                <div className="flex flex-wrap items-center gap-2">
                  {activeTab === 'career' && careerSubView === 'story' && (
                    <button
                      type="button"
                      data-gamepad-back="true"
                      onClick={() => setCareerSubView('prep')}
                      className="px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 bg-[#1B202C] hover:bg-[#252c3b] text-slate-100 border border-white/15"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      Back to Race Prep
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('career');
                      setCareerSubView('prep');
                    }}
                    className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                      activeTab === 'career' && careerSubView === 'prep'
                        ? 'bg-[#E10600] text-white'
                        : 'bg-[#090B10] text-slate-400 hover:text-white border border-white/10'
                    }`}
                  >
                    Race Prep &amp; R&amp;D
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('career');
                      setCareerSubView('story');
                    }}
                    className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
                      activeTab === 'career' && careerSubView === 'story'
                        ? 'bg-[#D4AF37] text-[#090B10]'
                        : 'bg-[#090B10] text-slate-300 hover:text-white border border-white/10'
                    }`}
                  >
                    <Mail className="w-3.5 h-3.5" />
                    Story &amp; Inbox
                    {unreadStoryCount > 0 && (
                      <span
                        className={`font-mono text-[10px] font-bold tabular-nums ${
                          activeTab === 'career' && careerSubView === 'story'
                            ? 'text-[#090B10]/80'
                            : 'text-[#D4AF37]'
                        }`}
                      >
                        ({unreadStoryCount})
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('standings')}
                    className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
                      activeTab === 'standings'
                        ? 'bg-[#E10600] text-white'
                        : 'bg-[#090B10] text-slate-400 hover:text-white border border-white/10'
                    }`}
                  >
                    <Trophy className="w-3.5 h-3.5" />
                    Standings &amp; History
                  </button>
                </div>
                <span className="text-xs font-mono text-slate-400 hidden sm:inline tabular-nums">
                  S{career.season} · R{career.roundIndex + 1}/{CIRCUIT_ORDER.length} · {careerChapter.title}
                </span>
              </div>
            )}

            {activeTab === 'career' && (
              <div className="space-y-4">
                {storyState.pendingBreakthrough && (
                  <div className="p-4 rounded-lg bg-[#090B10] border border-[#D4AF37]/60 shadow-[0_0_24px_rgba(212,175,55,0.16)] flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <Sparkles className="w-5 h-5 text-[#D4AF37] shrink-0 mt-0.5" />
                      <div>
                        <div className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-[#D4AF37]">
                          Breakthrough Spec Unlocked · Level {storyState.pendingBreakthrough.level}
                        </div>
                        <div className="font-display font-bold text-white text-base mt-0.5">
                          {storyState.pendingBreakthrough.specName}
                        </div>
                        <div className="text-xs text-slate-300 mt-0.5">
                          {storyState.pendingBreakthrough.bonusText} · +10 Team Morale · +8 Fan Hype
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateCareer({
                          ...career,
                          story: {
                            ...storyState,
                            pendingBreakthrough: null,
                          },
                        })
                      }
                      className="px-3 py-1.5 rounded-md border border-[#D4AF37]/40 text-xs font-semibold text-[#D4AF37] hover:bg-[#D4AF37] hover:text-[#090B10] transition-colors cursor-pointer"
                    >
                      Acknowledge
                    </button>
                  </div>
                )}

                {career.lastSeasonSummary && (
                  <div className="p-4 rounded-lg bg-[#090B10]/95 border border-[#D4AF37]/55 shadow-[0_0_28px_rgba(212,175,55,0.14)] flex flex-wrap items-center justify-between gap-4 text-xs">
                    <div className="flex items-start gap-3">
                      <Trophy className="w-5 h-5 text-[#D4AF37] shrink-0 mt-0.5" />
                      <div>
                        <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#D4AF37] font-bold">
                          Season {career.lastSeasonSummary.season} Finale
                        </div>
                        <div className="font-display font-bold text-white text-base mt-0.5">
                          {career.lastSeasonSummary.driverChampionIsPlayer
                            ? `${career.lastSeasonSummary.driverChampionName} — World Champion!`
                            : `${career.lastSeasonSummary.driverChampionName} (${career.lastSeasonSummary.driverChampionPoints} PTS)`}
                        </div>
                        {career.lastSeasonSummary.definingHeadline && (
                          <div className="text-slate-200 italic mt-0.5">
                            &ldquo;{career.lastSeasonSummary.definingHeadline}&rdquo;
                          </div>
                        )}
                        <div className="text-slate-400 font-mono tabular-nums mt-1">
                          Constructors: {career.lastSeasonSummary.constructorChampionName} ({career.lastSeasonSummary.constructorChampionPoints} PTS) · Finish: P{career.lastSeasonSummary.playerFinalRank} ({career.lastSeasonSummary.playerFinalPoints} PTS) · 50% R&amp;D Carryover
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onUpdateCareer({ ...career, lastSeasonSummary: null })}
                      className="text-slate-400 hover:text-white underline cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                )}

                {titleBattle && (
                  <div className="px-3.5 py-2.5 rounded-lg bg-[#090B10]/90 border border-[#E10600]/45 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2.5">
                      <Trophy className="w-4 h-4 text-[#E10600] shrink-0" />
                      <span className="font-mono text-[10px] uppercase tracking-[0.16em] font-bold text-[#E10600]">
                        Title Battle Live
                      </span>
                      <span className="text-slate-200">
                        {titleBattle.isLeading
                          ? `Leading ${titleBattle.leaderName} (${titleBattle.leaderCode}) by ${titleBattle.gapPts} PTS`
                          : `${titleBattle.gapPts} PTS behind ${titleBattle.leaderName} (${titleBattle.leaderCode})`}
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-[#D4AF37] tabular-nums">
                      {titleBattle.roundsLeft} {titleBattle.roundsLeft === 1 ? 'round' : 'rounds'} left
                    </span>
                  </div>
                )}

                {careerSubView === 'story' ? (
                  <CareerStoryPanel
                    career={career}
                    onUpdateCareer={onUpdateCareer}
                    pressCompletedThisRound={pressCompletedThisRound}
                    onOpenPressConference={() => {
                      setPressWillLaunchRace(false);
                      setPressModalMode('conference');
                    }}
                  />
                ) : (
                <>

                {activeContract?.pendingSeasonDecision && (
                  <div className="p-3.5 rounded-lg bg-[#131720] border border-cyan-400/50 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-display font-bold text-white text-sm">
                        Season {career.season} Contract Window Open
                      </div>
                      <div className="text-slate-300 mt-0.5">
                        {activeContract.seasonsRemaining === 0
                          ? `Your seat with ${careerTeam.name} expired. Renew your seat or sign a new constructor offer on the right.`
                          : `${activeContract.seasonsRemaining} season(s) remaining on ${careerTeam.name} (${activeContract.role}). Keep your seat or switch constructors before Round 1.`}
                      </div>
                    </div>
                    {(() => {
                      const currentOffer = contractOffers.find((o) => o.teamId === career.teamId);
                      return currentOffer ? (
                        <button
                          onClick={() => handleSignOffer(currentOffer)}
                          className="px-3.5 py-2 rounded-md bg-cyan-600 hover:bg-cyan-500 text-white font-semibold cursor-pointer whitespace-nowrap"
                        >
                          {activeContract.seasonsRemaining === 0
                            ? `Renew ${currentOffer.shortName} (+${currentOffer.signingBonus.toLocaleString()} CR)`
                            : `Confirm ${currentOffer.shortName} Seat`}
                        </button>
                      ) : null;
                    })()}
                  </div>
                )}

                {/* 11-Round Championship Calendar Strip */}
                <div className="grid grid-cols-4 sm:grid-cols-11 gap-1.5">
                  {CIRCUIT_ORDER.map((cid, idx) => {
                    const c = CIRCUITS[cid];
                    const isDone = idx < career.roundIndex;
                    const isCurrent = idx === career.roundIndex;
                    return (
                      <div
                        key={cid}
                        className={`px-1.5 py-1.5 rounded border text-center ${
                          isCurrent
                            ? 'bg-[#1B202C] border-[#E10600] text-white'
                            : isDone
                              ? 'bg-[#0B0D11]/80 border-emerald-500/40 text-emerald-300'
                              : 'bg-[#0B0D11]/50 border-white/10 text-slate-400'
                        }`}
                      >
                        <div className="font-mono text-[10px] font-bold">
                          R{idx + 1} {isDone ? '✓' : isCurrent ? 'NOW' : ''}
                        </div>
                        <div className="text-[10.5px] font-medium truncate">{c.country}</div>
                      </div>
                    );
                  })}
                </div>

                {/* Compact Headline, Team Pulse & Press Conference Strip */}
                <div className="w-full px-3.5 py-2.5 rounded-lg bg-[#090B10]/85 border border-white/10 flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setCareerSubView('story')}
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer group"
                  >
                    <Newspaper className="w-4 h-4 text-[#D4AF37] shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white truncate group-hover:text-[#D4AF37] transition-colors">
                        {storyState.latestHeadline?.title ?? `Season ${career.season} underway`}
                      </div>
                      <div className="text-[11px] font-mono text-slate-400 tabular-nums mt-0.5">
                        <span className={moraleMeta.toneClass}>
                          Morale {storyState.morale}% ({moraleMeta.label})
                        </span>
                        {' · '}Hype {storyState.fanHype}%
                        {' · '}Heat {storyState.rivalHeat}%
                        {' · '}
                        <span className="text-[#D4AF37]">{storyState.engPoints} Eng Pts</span>
                        {activeRacePerk && (
                          <>
                            {' · '}
                            <span className="text-emerald-300">Perk: {activeRacePerk.label}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </button>
                  <div className="flex items-center gap-3 shrink-0">
                    {!pressCompletedThisRound && (
                      <button
                        type="button"
                        onClick={() => {
                          setPressWillLaunchRace(false);
                          setPressModalMode('conference');
                        }}
                        className="px-3 py-1.5 rounded-md bg-[#D4AF37]/15 hover:bg-[#D4AF37] text-[#D4AF37] hover:text-[#090B10] border border-[#D4AF37]/40 text-[11px] font-semibold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <Mic className="w-3 h-3" />
                        Press Room
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setCareerSubView('story')}
                      className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#D4AF37] hover:text-white transition-colors whitespace-nowrap cursor-pointer"
                    >
                      {unreadStoryCount > 0 ? `${unreadStoryCount} Unread · Story` : 'Open Story'} →
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  {/* Left: Active Contract, Championship Rival & Next Round */}
                  <div className="lg:col-span-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-xs text-slate-400">
                          Season {career.season} · Round {career.roundIndex + 1} of{' '}
                          {CIRCUIT_ORDER.length}
                        </div>
                        <h2 className="font-display text-xl font-bold text-white mt-0.5">
                          {careerCircuit.name}
                        </h2>
                        {careerCircuit.signatureFeatures?.signatureTrait && (
                          <div className="text-[11px] font-medium text-amber-300/90 mt-0.5">
                            {careerCircuit.signatureFeatures.signatureTrait}
                          </div>
                        )}
                      </div>
                      <div className="text-right">
                        <div className="text-xs text-slate-400">Team Budget</div>
                        <div className="font-mono text-lg font-bold text-emerald-400 tabular-nums">
                          {career.credits.toLocaleString()} CR
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-12 gap-2">
                      <div className="col-span-6">
                        <label className="block text-[11px] text-slate-400 mb-1">Driver Name</label>
                        <input
                          type="text"
                          maxLength={22}
                          value={nameDraft}
                          onChange={(e) => setNameDraft(e.target.value)}
                          onBlur={() => commitDriverIdentity(nameDraft, codeDraft, numDraft)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.currentTarget.blur();
                            }
                          }}
                          className="w-full bg-[#0B0D11] border border-white/15 rounded-md px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-[#E10600]"
                        />
                      </div>
                      <div className="col-span-3">
                        <label className="block text-[11px] text-slate-400 mb-1">Code</label>
                        <input
                          type="text"
                          maxLength={3}
                          value={codeDraft}
                          onChange={(e) => {
                            const v = e.target.value.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 3);
                            setCodeDraft(v);
                          }}
                          onBlur={() => commitDriverIdentity(nameDraft, codeDraft, numDraft)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.currentTarget.blur();
                            }
                          }}
                          className="w-full bg-[#0B0D11] border border-white/15 rounded-md px-2 py-1.5 text-xs font-mono uppercase text-white text-center focus:outline-none focus:border-[#E10600]"
                        />
                      </div>
                      <div className="col-span-3">
                        <label className="block text-[11px] text-slate-400 mb-1">Car #</label>
                        <input
                          type="number"
                          min={1}
                          max={99}
                          value={numDraft}
                          onChange={(e) => setNumDraft(e.target.value)}
                          onBlur={() => commitDriverIdentity(nameDraft, codeDraft, numDraft)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.currentTarget.blur();
                            }
                          }}
                          className="w-full bg-[#0B0D11] border border-white/15 rounded-md px-2 py-1.5 text-xs font-mono tabular-nums text-white text-center focus:outline-none focus:border-[#E10600]"
                        />
                      </div>
                    </div>

                    {/* Active Contract & Championship Rival Card */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="p-2.5 rounded-lg bg-[#0B0D11]/85 border border-white/10 space-y-1 text-[11px]">
                        <div className="flex items-center justify-between">
                          <span className="text-slate-400">Contract</span>
                          <span className="font-semibold text-white truncate ml-1">
                            {careerTeam.shortName} · {activeContract?.role ?? 'Second Driver'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between font-mono">
                          <span className="text-slate-400">Target</span>
                          <span className="text-amber-300 font-semibold">
                            P{activeContract?.targetPosition ?? careerTeam.contractTargetPosition}+ (+900)
                          </span>
                        </div>
                        <div className="flex items-center justify-between font-mono">
                          <span className="text-slate-400">Pay / Win</span>
                          <span className="text-emerald-400 font-semibold">
                            {activeContract?.salaryPerRace ?? 700} / +{activeContract?.winBonus ?? 1200}
                          </span>
                        </div>
                        <div className="flex items-center justify-between font-mono">
                          <span className="text-slate-400">Rep / Term</span>
                          <span className="text-cyan-300 font-semibold">
                            {career.reputation} Rep · {activeContract?.seasonsRemaining ?? 1}S
                          </span>
                        </div>
                      </div>

                      {activeRival && (
                        <div className="p-2.5 rounded-lg bg-[#0B0D11]/85 border border-amber-500/35 space-y-1 text-[11px]">
                          <div className="flex items-center justify-between">
                            <span className="text-amber-300 font-semibold uppercase tracking-wide text-[10px]">
                              Season Rival
                            </span>
                            <span className="font-mono font-bold text-white">
                              {activeRival.driverCode}
                            </span>
                          </div>
                          <div className="font-semibold text-white truncate">
                            {activeRival.driverName}
                          </div>
                          <div className="flex items-center justify-between font-mono">
                            <span className="text-slate-400">Pts</span>
                            <span className="text-slate-200">
                              You {playerStandingRow?.points ?? 0} vs {rivalStandingRow?.points ?? 0}
                            </span>
                          </div>
                          <div className="flex items-center justify-between font-mono">
                            <span className="text-slate-400">H2H</span>
                            <span className="text-amber-300 font-semibold">
                              {activeRival.playerWins}-{activeRival.rivalWins} (+450 CR)
                            </span>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs text-slate-400 mb-1">
                          Race Forecast
                        </label>
                        <select
                          value={careerWeather}
                          onChange={(e) => setCareerWeather(e.target.value as WeatherPreset)}
                          className="w-full bg-[#0B0D11] border border-white/15 rounded-md px-3 py-1.5 text-xs text-white"
                        >
                          <option value="dynamic">Dynamic Forecast</option>
                          <option value="clear">Clear</option>
                          <option value="light_rain">Light Rain</option>
                          <option value="heavy_rain">Heavy Storm</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs text-slate-400 mb-1">
                          Starting Tire
                        </label>
                        <select
                          value={careerCompound}
                          onChange={(e) => setCareerCompound(e.target.value as TireCompound)}
                          className="w-full bg-[#0B0D11] border border-white/15 rounded-md px-3 py-1.5 text-xs text-white"
                        >
                          {(Object.keys(TIRE_COMPOUND_SPECS) as TireCompound[]).map((c) => (
                            <option key={c} value={c}>
                              {TIRE_COMPOUND_SPECS[c].label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {careerQualiGrid && (
                      <div className="px-3 py-1.5 rounded-md bg-emerald-950/50 border border-emerald-500/40 flex items-center justify-between text-[11px] font-mono">
                        <span className="text-emerald-300 font-semibold">
                          Qualified P{careerQualiGrid.gridPosition} for R{career.roundIndex + 1}
                        </span>
                        <span className="text-slate-300">{formatLapTime(careerQualiGrid.bestLapSec)}</span>
                        {careerQualiGrid.gridPosition === 1 && (
                          <span className="ml-2 text-purple-300 font-bold">POLE</span>
                        )}
                      </div>
                    )}

                    <div className="flex items-center gap-2">
                      <button
                        onClick={handlePrimaryLaunch}
                        className="flex-1 py-2.5 px-3 bg-[#E10600] hover:bg-[#c50500] text-white text-xs font-semibold uppercase tracking-wide rounded-md transition-colors cursor-pointer whitespace-nowrap"
                      >
                        Race R{career.roundIndex + 1} ({careerQualiGrid ? `P${careerQualiGrid.gridPosition}` : 'P5'} · {careerCircuit.defaultLaps}L)
                      </button>
                      <button
                        onClick={() =>
                          onLaunchRace({
                            mode: 'qualifying',
                            circuitId: careerCircuitId,
                            teamId: career.teamId,
                            laps: 3,
                            weatherPreset: careerWeather,
                            startingCompound: careerCompound,
                            gridStartPosition: 1,
                            driverName: career.driverName,
                            driverCode: career.driverCode,
                            driverNumber: career.driverNumber,
                            weekendTarget: 'career_race',
                            weekendLaps: careerCircuit.defaultLaps,
                          })
                        }
                        className="py-2.5 px-3 bg-[#1B202C] hover:bg-[#252c3b] border border-cyan-500/40 text-cyan-200 text-xs font-semibold uppercase tracking-wide rounded-md transition-colors cursor-pointer whitespace-nowrap"
                      >
                        Qualify (Q1–Q3)
                      </button>
                    </div>
                  </div>

                  {/* Right: R&D Engineering Tree & Constructor Contract Offers */}
                  <div className="lg:col-span-7 space-y-4 border-t lg:border-t-0 lg:border-l border-white/10 pt-4 lg:pt-0 lg:pl-6">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-display text-base font-bold text-white flex items-center gap-2">
                        <Wrench className="w-4 h-4 text-[#E10600]" />
                        R&amp;D Engineering Department
                      </h3>
                      <span className="font-mono text-xs text-slate-400 tabular-nums">
                        Aero {Math.round(upgrades.aero * 100)}% · Power {Math.round(upgrades.power * 100)}% ·{' '}
                        <span className="text-[#D4AF37]">{storyState.engPoints} Eng Pts</span>
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {(
                        [
                          {
                            key: 'aero',
                            label: 'Aerodynamics & Floor',
                            desc: 'Cornering downforce · B-Spec L4 · Works L7',
                          },
                          {
                            key: 'powertrain',
                            label: 'Power Unit & ERS',
                            desc: 'Acceleration & top end · B-Spec L4 · Works L7',
                          },
                          {
                            key: 'chassis',
                            label: 'Chassis Weight & Suspension',
                            desc: 'Mechanical grip & stability · B-Spec L4 · Works L7',
                          },
                          {
                            key: 'tirePreservation',
                            label: 'Tire Thermal Management',
                            desc: 'Degradation & heat window · B-Spec L4 · Works L7',
                          },
                        ] as const
                      ).map((item) => {
                        const lvl = career.rnd[item.key];
                        const maxed = lvl >= MAX_RND_LEVEL;
                        const breakdown = getRnDUpgradeBreakdown(
                          lvl,
                          storyState.morale,
                          storyState.engPoints
                        );
                        const nextBt = getBreakthroughSpecInfo(item.key, lvl + 1);
                        const canBuy = !maxed && career.credits >= breakdown.finalCreditCost;
                        return (
                          <div
                            key={item.key}
                            className={`p-3 rounded-lg bg-[#090B10]/80 border flex flex-col justify-between gap-2 ${
                              nextBt && !maxed ? 'border-[#D4AF37]/45' : 'border-white/10'
                            }`}
                          >
                            <div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-semibold text-white">{item.label}</span>
                                <span className="font-mono text-xs text-[#D4AF37] tabular-nums">
                                  LVL {lvl}/{MAX_RND_LEVEL}
                                </span>
                              </div>
                              <div className="grid grid-cols-8 gap-1 mt-1.5">
                                {Array.from({ length: MAX_RND_LEVEL }, (_, i) => {
                                  const segLvl = i + 1;
                                  const filled = segLvl <= lvl;
                                  const isMilestone = segLvl === 4 || segLvl === 7;
                                  return (
                                    <div
                                      key={segLvl}
                                      className={`h-1.5 rounded-[1px] ${
                                        filled
                                          ? isMilestone
                                            ? 'bg-[#D4AF37]'
                                            : 'bg-[#E10600]'
                                          : isMilestone
                                            ? 'bg-[#D4AF37]/25 border border-[#D4AF37]/40'
                                            : 'bg-white/10'
                                      }`}
                                      title={
                                        segLvl === 4
                                          ? 'Level 4: B-Spec Breakthrough'
                                          : segLvl === 7
                                            ? 'Level 7: Works Spec Breakthrough'
                                            : `Level ${segLvl}`
                                      }
                                    />
                                  );
                                })}
                              </div>
                              <p className="text-[11px] text-slate-400 mt-1.5">{item.desc}</p>
                              {!maxed && nextBt && (
                                <div className="text-[10.5px] font-mono text-[#D4AF37] mt-1">
                                  Next: {nextBt.specName} (Breakthrough)
                                </div>
                              )}
                              {!maxed && (
                                <div className="text-[10px] font-mono text-slate-400 tabular-nums mt-0.5 space-y-0.5">
                                  <div>
                                    List {breakdown.baseCost.toLocaleString()} CR
                                    {breakdown.moralePct !== 0
                                      ? ` · Morale ${breakdown.moralePct > 0 ? '+' : ''}${breakdown.moralePct}%`
                                      : ''}
                                  </div>
                                  {breakdown.engPtsUsed > 0 ? (
                                    <div className="text-[#D4AF37]">
                                      -{breakdown.engPtsUsed} Eng Pts (-{breakdown.engDiscountCr.toLocaleString()} CR · {breakdown.engCoveragePct}% earned)
                                    </div>
                                  ) : (
                                    <div className="text-slate-500">
                                      Drive cleanly to earn Eng Pts (up to 65% off)
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                            <button
                              type="button"
                              disabled={!canBuy}
                              onClick={() => handleUpgradeRnD(item.key)}
                              className={`w-full py-1.5 rounded text-xs font-semibold transition-colors tabular-nums ${
                                maxed
                                  ? 'bg-emerald-950/50 text-emerald-400 border border-emerald-500/30 cursor-default'
                                  : canBuy
                                    ? nextBt
                                      ? 'bg-[#D4AF37] hover:bg-[#e5c14d] text-[#090B10] cursor-pointer'
                                      : 'bg-[#1B202C] hover:bg-[#E10600] text-white border border-white/15 cursor-pointer'
                                    : 'bg-[#131720] text-slate-500 border border-white/5 cursor-not-allowed'
                              }`}
                            >
                              {maxed
                                ? 'Works Maxed'
                                : `${nextBt ? 'Breakthrough' : 'Upgrade'} · ${breakdown.finalCreditCost.toLocaleString()} CR`}
                            </button>
                          </div>
                        );
                      })}
                    </div>

                    {/* Multi-Season Contract Offers & Performance-Based Promotions */}
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-1 text-xs font-medium text-slate-400 mb-2">
                        <span>
                          Promotions &amp; Contracts (Spec Jump · Factory Floor · Target)
                        </span>
                        <span className="font-mono text-[10px] tabular-nums">
                          Rep {career.reputation}/100
                          {(() => {
                            const graded = career.raceHistory.filter(
                              (r) => typeof r.performanceScore === 'number'
                            );
                            if (graded.length === 0) return '';
                            const avg = Math.round(
                              graded.reduce((s, r) => s + (r.performanceScore ?? 0), 0) /
                                graded.length
                            );
                            return ` · Avg Rating ${avg}/100`;
                          })()}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                        {contractOffers.map((offer) => {
                          const active =
                            career.teamId === offer.teamId &&
                            !activeContract?.pendingSeasonDecision;
                          const targetTeam = TEAMS.find((t) => t.id === offer.teamId);
                          const currentAvg = getTeamSpecScore(careerTeam);
                          const targetAvg = targetTeam ? getTeamSpecScore(targetTeam) : currentAvg;
                          const specDeltaPct = Math.round((targetAvg - currentAvg) * 100);
                          const floor = TEAM_RND_FLOORS[offer.teamId];
                          const minFloorLvl = floor
                            ? Math.max(floor.aero, floor.powertrain, floor.chassis)
                            : 1;
                          const isUpgrade = specDeltaPct > 0;
                          const tierBadge =
                            offer.tier === 1 ? 'T1 TOP' : offer.tier === 2 ? 'T2 MID' : 'T3 ROOKIE';
                          return (
                            <button
                              key={offer.teamId}
                              disabled={!offer.unlocked || active}
                              onClick={() => handleSignOffer(offer)}
                              className={`p-2 rounded-md border text-left transition-colors ${
                                active
                                  ? 'border-[#E10600] bg-[#1B202C]'
                                  : offer.unlocked
                                    ? isUpgrade
                                      ? 'border-[#D4AF37]/50 bg-[#14120B] hover:border-[#D4AF37] cursor-pointer'
                                      : 'border-white/10 bg-[#0B0D11]/70 hover:border-white/35 cursor-pointer'
                                    : 'border-white/5 bg-[#0B0D11]/30 opacity-45 cursor-not-allowed'
                              }`}
                            >
                              <div
                                className="h-1.5 w-full rounded-sm mb-1.5"
                                style={{ backgroundColor: offer.teamColor }}
                              />
                              <div className="flex items-center justify-between gap-1">
                                <span className="font-mono text-xs font-bold text-white">
                                  {offer.shortName}
                                </span>
                                <span className="font-mono text-[9px] text-cyan-300">
                                  {tierBadge}
                                </span>
                              </div>
                              <div className="text-[10px] font-mono text-slate-300 mt-0.5 tabular-nums">
                                {offer.salaryPerRace} CR/R · P{offer.targetPosition}+
                              </div>
                              <div
                                className={`text-[9.5px] font-mono mt-0.5 tabular-nums ${
                                  specDeltaPct > 0
                                    ? 'text-emerald-300'
                                    : specDeltaPct < 0
                                      ? 'text-amber-300/80'
                                      : 'text-slate-400'
                                }`}
                              >
                                {specDeltaPct > 0
                                  ? `+${specDeltaPct}% car · L${minFloorLvl}+ floor`
                                  : specDeltaPct < 0
                                    ? `${specDeltaPct}% car`
                                    : 'Current spec'}
                              </div>
                              <div className="text-[9.5px] text-slate-400 mt-0.5 truncate">
                                {active
                                  ? `Active (${offer.role === 'Lead Driver' ? 'Lead' : 'No.2'})`
                                  : offer.unlocked
                                    ? `${isUpgrade ? 'Promote' : 'Sign'} · +${offer.signingBonus.toLocaleString()} CR`
                                    : `Need ${offer.requiredReputation} Rep`}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
                </>
                )}
              </div>
            )}

            {/* TAB 3: ONLINE MULTIPLAYER */}
            {activeTab === 'multiplayer' && (
              isGuest || !accountMeta ? (
                <div className="py-10 px-6 flex flex-col items-center justify-center text-center space-y-4">
                  <div className="w-12 h-12 rounded-xl bg-[#1B202C] border border-white/15 flex items-center justify-center">
                    <Users className="w-6 h-6 text-cyan-400" />
                  </div>
                  <div className="max-w-md space-y-1.5">
                    <h2 className="font-display text-xl font-bold text-white">
                      Sign In Required for Online Multiplayer
                    </h2>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      You are currently playing in offline Guest Mode. Quick Grand Prix and
                      Championship saves stay stored locally on this device. Sign in to host rooms,
                      join friends, and use live voice radio.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onRequestSignIn}
                    className="px-6 py-2.5 bg-[#E10600] hover:bg-[#c50500] text-white text-xs font-semibold uppercase tracking-wide rounded-md transition-colors cursor-pointer"
                  >
                    Sign In or Create Account
                  </button>
                </div>
              ) : (
                <MultiplayerLobbyPanel
                  career={career}
                  accountMeta={accountMeta}
                  pendingInvites={pendingInvites}
                  friendships={friendships}
                  friendProfiles={friendProfiles}
                  onAcceptInvite={onAcceptInvite}
                  onDeclineInvite={onDeclineInvite}
                  onSendFriendRequest={onSendFriendRequest}
                  onAcceptFriendRequest={onAcceptFriendRequest}
                  onRemoveFriendship={onRemoveFriendship}
                  onPreviewSetup={(teamId, compound) =>
                    setMpPreview((prev) =>
                      prev.teamId === teamId && prev.compound === compound
                        ? prev
                        : { teamId, compound }
                    )
                  }
                />
              )
            )}

            {/* TAB 4: CHAMPIONSHIP STANDINGS */}
            {activeTab === 'standings' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-3">
                      <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
                        <Trophy className="w-4 h-4 text-amber-400" />
                        Season {career.season} Championship
                      </h2>
                      <div className="flex items-center rounded-md border border-white/15 bg-[#0B0D11] p-0.5 text-xs">
                        <button
                          onClick={() => setStandingsView('drivers')}
                          className={`px-2.5 py-1 rounded cursor-pointer transition-colors ${
                            standingsView === 'drivers'
                              ? 'bg-[#E10600] text-white font-semibold'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          Drivers
                        </button>
                        <button
                          onClick={() => setStandingsView('constructors')}
                          className={`px-2.5 py-1 rounded cursor-pointer transition-colors ${
                            standingsView === 'constructors'
                              ? 'bg-[#E10600] text-white font-semibold'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          Constructors
                        </button>
                      </div>
                    </div>
                    <span className="text-[11px] font-mono text-slate-400">
                      25·18·15·12·10·8·6·4·2·1 +1 FL
                    </span>
                  </div>

                  <div className="overflow-hidden rounded-lg border border-white/10 bg-[#0B0D11]/70">
                    {standingsView === 'drivers' ? (
                      <table className="w-full text-xs">
                        <thead className="bg-[#1B202C] text-slate-400">
                          <tr>
                            <th className="py-2 px-3 text-left font-medium">Pos</th>
                            <th className="py-2 px-3 text-left font-medium">Driver</th>
                            <th className="py-2 px-3 text-left font-medium">Constructor</th>
                            <th className="py-2 px-2 text-right font-medium">Wins</th>
                            <th className="py-2 px-2 text-right font-medium">Pod</th>
                            <th className="py-2 px-2 text-right font-medium">FL</th>
                            <th className="py-2 px-3 text-right font-medium">Pts</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/5">
                          {career.driverStandings.map((d, idx) => {
                            const isRival = Boolean(activeRival && !d.isPlayer && d.driverCode === activeRival.driverCode);
                            return (
                            <tr
                              key={`${d.teamId}_${d.driverCode}`}
                              className={
                                d.isPlayer
                                  ? 'bg-[#E10600]/15 text-white font-semibold'
                                  : isRival
                                    ? 'bg-amber-500/10 text-amber-100'
                                    : 'text-slate-300'
                              }
                            >
                              <td className="py-2 px-3 font-mono tabular-nums">{idx + 1}</td>
                              <td className="py-2 px-3">
                                <span className="font-mono text-[11px] text-slate-400 mr-1.5">
                                  {d.driverCode}
                                </span>
                                {d.driverName}
                                {isRival && (
                                  <span className="ml-1.5 px-1 py-0.5 rounded bg-amber-500/20 text-amber-300 font-mono text-[9px] font-bold">
                                    RIVAL
                                  </span>
                                )}
                              </td>
                              <td className="py-2 px-3 flex items-center gap-2">
                                <span
                                  className="inline-block w-2.5 h-2.5 rounded-sm"
                                  style={{ backgroundColor: d.teamColor }}
                                />
                                {d.teamName}
                              </td>
                              <td className="py-2 px-2 text-right font-mono tabular-nums">{d.wins}</td>
                              <td className="py-2 px-2 text-right font-mono tabular-nums">{d.podiums}</td>
                              <td className="py-2 px-2 text-right font-mono tabular-nums text-cyan-300">
                                {d.fastestLaps ?? 0}
                              </td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums font-bold">
                                {d.points}
                              </td>
                            </tr>
                          );
                          })}
                        </tbody>
                      </table>
                    ) : (
                      <table className="w-full text-xs">
                        <thead className="bg-[#1B202C] text-slate-400">
                          <tr>
                            <th className="py-2 px-3 text-left font-medium">Pos</th>
                            <th className="py-2 px-3 text-left font-medium">Constructor</th>
                            <th className="py-2 px-2 text-right font-medium">Wins</th>
                            <th className="py-2 px-2 text-right font-medium">Pod</th>
                            <th className="py-2 px-2 text-right font-medium">FL</th>
                            <th className="py-2 px-3 text-right font-medium">Pts</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/5">
                          {career.constructorStandings.map((c, idx) => (
                            <tr
                              key={c.teamId}
                              className={
                                c.teamId === career.teamId
                                  ? 'bg-[#E10600]/15 text-white font-semibold'
                                  : 'text-slate-300'
                              }
                            >
                              <td className="py-2.5 px-3 font-mono tabular-nums">{idx + 1}</td>
                              <td className="py-2.5 px-3 flex items-center gap-2">
                                <span
                                  className="inline-block w-3 h-3 rounded-sm"
                                  style={{ backgroundColor: c.teamColor }}
                                />
                                <span>{c.teamName}</span>
                              </td>
                              <td className="py-2.5 px-2 text-right font-mono tabular-nums">{c.wins}</td>
                              <td className="py-2.5 px-2 text-right font-mono tabular-nums">{c.podiums}</td>
                              <td className="py-2.5 px-2 text-right font-mono tabular-nums text-cyan-300">
                                {c.fastestLaps}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold">
                                {c.points}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>

                <div className="lg:col-span-5 space-y-3 border-t lg:border-t-0 lg:border-l border-white/10 pt-4 lg:pt-0 lg:pl-6">
                  {/* Multi-Season Career Totals */}
                  {career.careerTotals && (
                    <div className="grid grid-cols-6 gap-1.5 text-center bg-[#0B0D11]/80 border border-white/10 rounded-lg p-2">
                      {[
                        { label: 'Races', val: career.careerTotals.races },
                        { label: 'Wins', val: career.careerTotals.wins },
                        { label: 'Pods', val: career.careerTotals.podiums },
                        { label: 'Poles', val: career.careerTotals.poles },
                        { label: 'Titles', val: career.careerTotals.championships },
                        { label: 'Pts', val: career.careerTotals.points },
                      ].map((stat) => (
                        <div key={stat.label}>
                          <div className="font-mono text-xs font-bold text-white tabular-nums">
                            {stat.val}
                          </div>
                          <div className="text-[9.5px] text-slate-400 uppercase">{stat.label}</div>
                        </div>
                      ))}
                    </div>
                  )}

                  {career.seasonHistory && career.seasonHistory.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">
                        Past Season Champions
                      </div>
                      <div className="space-y-1 max-h-24 overflow-y-auto pr-1">
                        {career.seasonHistory.map((sh) => (
                          <div
                            key={sh.season}
                            className="px-2.5 py-1.5 rounded bg-[#0B0D11]/75 border border-amber-500/25 flex items-center justify-between text-[11px] font-mono"
                          >
                            <span className="text-white font-semibold">
                              S{sh.season}: {sh.driverChampionCode}{' '}
                              {sh.driverChampionIsPlayer ? '(YOU)' : ''}
                            </span>
                            <span className="text-slate-400">
                              {sh.constructorChampionName} · Your P{sh.playerFinalRank}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-base font-bold text-white">
                      Race History (8 / Page)
                    </h3>
                    <span className="font-mono text-[11px] text-slate-400">
                      Round {career.roundIndex + 1}/{CIRCUIT_ORDER.length}
                    </span>
                  </div>
                  {historyLoading && historyItems.length === 0 ? (
                    <div className="p-6 rounded-lg border border-white/10 bg-[#0B0D11]/60 text-xs text-slate-400 text-center">
                      Loading Championship race log...
                    </div>
                  ) : historyItems.length === 0 ? (
                    <div className="p-6 rounded-lg border border-white/10 bg-[#0B0D11]/60 text-xs text-slate-400 text-center">
                      No Championship rounds completed yet. Quick Race does not affect Championship points — launch Round 1 to start your season!
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                        {historyItems.map((rec, i) => (
                          <div
                            key={`${rec.season}-${rec.round}-${i}`}
                            className="p-2.5 rounded-lg border border-white/10 bg-[#0B0D11]/70 flex items-center justify-between text-xs"
                          >
                            <div>
                              <div className="font-semibold text-white flex items-center gap-1.5">
                                <span>
                                  S{rec.season} R{rec.round} · {rec.circuitName}
                                </span>
                                {rec.gridStart && (
                                  <span className="font-mono text-[10px] text-slate-400">
                                    (Grid P{rec.gridStart})
                                  </span>
                                )}
                                {rec.beatRival !== undefined && (
                                  <span
                                    className={`font-mono text-[9.5px] px-1 rounded ${
                                      rec.beatRival
                                        ? 'bg-emerald-500/20 text-emerald-300'
                                        : 'bg-red-500/15 text-red-300'
                                    }`}
                                  >
                                    {rec.beatRival ? 'Beat Rival' : 'Lost Rival'}
                                  </span>
                                )}
                              </div>
                              <div className="text-slate-400 mt-0.5 font-mono tabular-nums">
                                Best: {formatLapTime(rec.fastestLapSec)}
                                {rec.fastestLapBonus ? ' (+1 FL)' : ''} · {rec.weather.replace('_', ' ')}
                              </div>
                            </div>
                            <div className="text-right font-mono tabular-nums">
                              <div className="text-sm font-bold text-white">P{rec.finishPosition}</div>
                              <div className="text-emerald-400">+{rec.pointsEarned} PTS</div>
                            </div>
                          </div>
                        ))}
                      </div>
                      {(historyPageIndex > 0 || historyHasMore) && (
                        <div className="flex items-center justify-between pt-1 text-[11px] font-mono">
                          <button
                            type="button"
                            disabled={historyPageIndex === 0 || historyLoading}
                            onClick={() => setHistoryPageIndex((p) => Math.max(0, p - 1))}
                            className="px-2.5 py-1 rounded bg-[#1B202C] hover:bg-[#252c3b] disabled:opacity-40 border border-white/10 text-slate-200 cursor-pointer"
                          >
                            Prev
                          </button>
                          <span className="text-slate-400">Page {historyPageIndex + 1}</span>
                          <button
                            type="button"
                            disabled={!historyHasMore || historyLoading}
                            onClick={() => {
                              if (accountMeta?.uid && historyNextCursor) {
                                setHistoryCursors((prev) => {
                                  const next = [...prev];
                                  next[historyPageIndex + 1] = historyNextCursor;
                                  return next;
                                });
                              }
                              setHistoryPageIndex((p) => p + 1);
                            }}
                            className="px-2.5 py-1 rounded bg-[#1B202C] hover:bg-[#252c3b] disabled:opacity-40 border border-white/10 text-slate-200 cursor-pointer"
                          >
                            Next
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 5: TROPHY CABINET, DRIVER PROFILE, CLOUD ACCOUNT & CONTROLS */}
            {activeTab === 'profile' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between border-b border-white/10 pb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => setProfileSubTab('trophies')}
                      className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
                        profileSubTab === 'trophies'
                          ? 'bg-[#E10600] text-white'
                          : 'bg-[#0B0D11] text-slate-400 hover:text-white border border-white/10'
                      }`}
                    >
                      <Trophy className="w-3.5 h-3.5" />
                      Trophy Cabinet ({Object.keys(career.achievements).length}/15)
                    </button>
                    <button
                      onClick={() => setProfileSubTab('account')}
                      className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                        profileSubTab === 'account'
                          ? 'bg-[#E10600] text-white'
                          : 'bg-[#0B0D11] text-slate-400 hover:text-white border border-white/10'
                      }`}
                    >
                      Account &amp; Friend Lookup
                    </button>
                    <button
                      onClick={() => setProfileSubTab('controls')}
                      className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
                        profileSubTab === 'controls'
                          ? 'bg-[#E10600] text-white'
                          : 'bg-[#0B0D11] text-slate-400 hover:text-white border border-white/10'
                      }`}
                    >
                      <Gamepad2 className="w-3.5 h-3.5" />
                      Controls &amp; Assists
                    </button>
                  </div>
                  <span className="text-xs font-mono text-slate-400 hidden sm:inline">
                    {accountMeta ? accountMeta.friendCode : 'GUEST · LOCAL SAVE'}
                  </span>
                </div>

                {profileSubTab === 'trophies' && (
                  <TrophyCabinetPanel unlocked={career.achievements} />
                )}

                {profileSubTab === 'controls' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-6 space-y-4">
                  <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
                    <Gauge className="w-4 h-4 text-[#E10600]" />
                    Driving Physics Assists &amp; Graphics
                  </h2>

                  <div className="grid grid-cols-2 gap-2.5">
                    {(
                      [
                        {
                          key: 'keyboardAssist',
                          label: 'Keyboard Assist',
                          onText: 'Smooth Steering Ramp',
                          offText: 'Raw Digital Input',
                        },
                        {
                          key: 'autoGearbox',
                          label: 'Gearbox Mode',
                          onText: 'Automatic (8-Speed)',
                          offText: 'Manual Paddles',
                        },
                        {
                          key: 'tractionControl',
                          label: 'Traction Control',
                          onText: 'Enabled (TC On)',
                          offText: 'Disabled (Raw)',
                        },
                        {
                          key: 'abs',
                          label: 'Anti-Lock Brakes',
                          onText: 'Enabled (ABS On)',
                          offText: 'Disabled (Lockups)',
                        },
                        {
                          key: 'racingLine',
                          label: 'Dynamic Racing Line',
                          onText: 'Visible on Track',
                          offText: 'Hidden',
                        },
                      ] as const
                    ).map((item) => {
                      const active = assists[item.key];
                      return (
                        <button
                          key={item.key}
                          onClick={() =>
                            onUpdateAssists({ ...assists, [item.key]: !active })
                          }
                          className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#1B202C] border-emerald-500/60'
                              : 'bg-[#0B0D11]/70 border-white/10'
                          }`}
                        >
                          <div className="text-[11px] text-slate-400">{item.label}</div>
                          <div className="text-xs font-semibold text-white mt-0.5">
                            {active ? item.onText : item.offText}
                          </div>
                        </button>
                      );
                    })}

                    <div className="p-2.5 rounded-lg border bg-[#0B0D11]/70 border-white/10">
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Graphics Quality
                      </label>
                      <select
                        value={assists.graphicsQuality}
                        onChange={(e) =>
                          onUpdateAssists({
                            ...assists,
                            graphicsQuality: e.target.value as GraphicsQualityPreset,
                          })
                        }
                        className="w-full bg-[#131720] border border-white/15 rounded px-2 py-1 text-xs font-semibold text-white focus:outline-none focus:border-[#E10600]"
                      >
                        <option value="auto">Auto (Adaptive FPS)</option>
                        <option value="high">High</option>
                        <option value="medium">Medium</option>
                        <option value="low">Low (Max FPS)</option>
                      </select>
                    </div>
                  </div>

                  <div className="space-y-3 pt-1">
                    <div>
                      <div className="flex justify-between text-xs mb-1">
                        <span className="text-slate-400">Steering Sensitivity</span>
                        <span className="font-mono text-white tabular-nums">
                          {assists.steeringSensitivity.toFixed(2)}x
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.5}
                        max={1.5}
                        step={0.05}
                        value={assists.steeringSensitivity}
                        onChange={(e) =>
                          onUpdateAssists({
                            ...assists,
                            steeringSensitivity: Number(e.target.value),
                          })
                        }
                        className="w-full accent-[#E10600]"
                      />
                    </div>

                    <div className="flex items-center gap-4">
                      <button
                        onClick={() =>
                          onUpdateAssists({ ...assists, muted: !assists.muted })
                        }
                        className="p-2 rounded-md border border-white/15 bg-[#0B0D11] text-slate-200 hover:text-white cursor-pointer"
                      >
                        {assists.muted ? (
                          <VolumeX className="w-4 h-4 text-red-400" />
                        ) : (
                          <Volume2 className="w-4 h-4 text-emerald-400" />
                        )}
                      </button>
                      <div className="flex-1">
                        <div className="flex justify-between text-xs mb-1">
                          <span className="text-slate-400">Engine & FX Volume</span>
                          <span className="font-mono text-white tabular-nums">
                            {Math.round(assists.audioVolume * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={assists.audioVolume}
                          onChange={(e) =>
                            onUpdateAssists({
                              ...assists,
                              audioVolume: Number(e.target.value),
                            })
                          }
                          className="w-full accent-[#E10600]"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Right: Live Gamepad Detection & Calibration */}
                <div className="lg:col-span-6 space-y-3 border-t lg:border-t-0 lg:border-l border-white/10 pt-4 lg:pt-0 lg:pl-6">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-base font-bold text-white flex items-center gap-2">
                      <Gamepad2 className="w-4 h-4 text-cyan-400" />
                      External Gamepad & Calibration
                    </h3>
                    <span className="text-xs font-mono text-slate-300">
                      {padLive.connected
                        ? `${detectedPads.length} Pad${detectedPads.length > 1 ? 's' : ''} Active`
                        : 'Keyboard Mode'}
                    </span>
                  </div>

                  <div className="p-3.5 rounded-lg bg-[#0B0D11]/80 border border-white/10 space-y-3 text-xs">
                    {detectedPads.length > 0 ? (
                      <div className="flex items-center gap-2">
                        <span className="text-slate-400 shrink-0">Controller:</span>
                        <select
                          value={
                            assists.gamepadMapping.preferredPadIndex === null
                              ? 'auto'
                              : String(assists.gamepadMapping.preferredPadIndex)
                          }
                          onChange={(e) =>
                            onUpdateAssists({
                              ...assists,
                              gamepadMapping: {
                                ...assists.gamepadMapping,
                                preferredPadIndex:
                                  e.target.value === 'auto' ? null : Number(e.target.value),
                              },
                            })
                          }
                          className="flex-1 min-w-0 bg-[#131720] border border-white/15 rounded px-2.5 py-1.5 text-xs text-white truncate"
                        >
                          <option value="auto">
                            Auto-Detect ({padLive.name.slice(0, 38)})
                          </option>
                          {detectedPads.map((p) => (
                            <option key={p.index} value={p.index}>
                              Pad #{p.index + 1}: {p.id.slice(0, 44)}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : (
                      <div className="text-slate-400 truncate">
                        Device:{' '}
                        <span className="text-white">
                          Plug in USB/Bluetooth controller & press any button
                        </span>
                      </div>
                    )}

                    <div className="grid grid-cols-3 gap-3 font-mono tabular-nums">
                      <div>
                        <div className="text-[11px] text-slate-400 mb-1">
                          Steer ({padLive.steer >= 0 ? '+' : ''}
                          {padLive.steer.toFixed(2)})
                        </div>
                        <div className="h-2 bg-slate-800 rounded overflow-hidden">
                          <div
                            className="h-full bg-cyan-400 transition-all"
                            style={{ width: `${Math.min(100, Math.abs(padLive.steer) * 100)}%` }}
                          />
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-400 mb-1">
                          Throttle ({Math.round(padLive.throttle * 100)}%)
                        </div>
                        <div className="h-2 bg-slate-800 rounded overflow-hidden">
                          <div
                            className="h-full bg-emerald-400 transition-all"
                            style={{ width: `${padLive.throttle * 100}%` }}
                          />
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-400 mb-1">
                          Brake ({Math.round(padLive.brake * 100)}%)
                        </div>
                        <div className="h-2 bg-slate-800 rounded overflow-hidden">
                          <div
                            className="h-full bg-[#E10600] transition-all"
                            style={{ width: `${padLive.brake * 100}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    {/* Interactive Axis & Trigger Calibration Controls */}
                    <div className="pt-1 border-t border-white/10 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Axis & Trigger Calibration
                        </span>
                        <button
                          onClick={() => {
                            setCalibratingTarget(null);
                            onUpdateAssists({
                              ...assists,
                              gamepadMapping: { ...DEFAULT_GAMEPAD_MAPPING },
                            });
                          }}
                          className="text-[11px] text-slate-400 hover:text-white underline cursor-pointer"
                        >
                          Reset Defaults
                        </button>
                      </div>

                      {calibratingTarget && (
                        <div className="flex items-center justify-between px-2.5 py-1.5 rounded bg-cyan-950/70 border border-cyan-400/50 text-cyan-200 text-[11px] font-mono">
                          <span>
                            {calibratingTarget === 'steer'
                              ? 'Move steering stick / wheel left or right...'
                              : calibratingTarget === 'throttle'
                                ? 'Press throttle trigger or pedal...'
                                : calibratingTarget === 'brake'
                                  ? 'Press brake trigger or pedal...'
                                  : calibratingTarget === 'shiftUp'
                                    ? 'Press desired Shift Up button...'
                                    : 'Press desired Shift Down button...'}
                          </span>
                          <button
                            onClick={() => setCalibratingTarget(null)}
                            className="text-white underline ml-2 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                        <div className="flex items-center gap-1">
                          <button
                            disabled={!padLive.connected}
                            onClick={() => startCalibration('steer')}
                            className={`flex-1 py-1.5 px-2 rounded border text-left transition-colors ${
                              !padLive.connected
                                ? 'bg-[#131720] border-white/5 text-slate-500 cursor-not-allowed'
                                : calibratingTarget === 'steer'
                                  ? 'bg-cyan-900/50 border-cyan-400 text-white cursor-pointer'
                                  : 'bg-[#131720] border-white/15 text-slate-200 hover:border-white/40 cursor-pointer'
                            }`}
                          >
                            Steer: Axis {assists.gamepadMapping.steerAxis}
                          </button>
                          <button
                            onClick={() =>
                              onUpdateAssists({
                                ...assists,
                                gamepadMapping: {
                                  ...assists.gamepadMapping,
                                  steerInvert: !assists.gamepadMapping.steerInvert,
                                },
                              })
                            }
                            className={`py-1.5 px-2 rounded border cursor-pointer ${
                              assists.gamepadMapping.steerInvert
                                ? 'bg-[#E10600]/30 border-[#E10600] text-white'
                                : 'bg-[#131720] border-white/15 text-slate-400'
                            }`}
                            title="Invert Steering Axis"
                          >
                            Inv
                          </button>
                        </div>

                        <button
                          disabled={!padLive.connected}
                          onClick={() => startCalibration('throttle')}
                          className={`py-1.5 px-2 rounded border text-left transition-colors ${
                            !padLive.connected
                              ? 'bg-[#131720] border-white/5 text-slate-500 cursor-not-allowed'
                              : calibratingTarget === 'throttle'
                                ? 'bg-cyan-900/50 border-cyan-400 text-white cursor-pointer'
                                : 'bg-[#131720] border-white/15 text-slate-200 hover:border-white/40 cursor-pointer'
                          }`}
                        >
                          Throttle:{' '}
                          {assists.gamepadMapping.throttleSource.type === 'button'
                            ? `Btn ${assists.gamepadMapping.throttleSource.index}`
                            : `Axis ${assists.gamepadMapping.throttleSource.index}`}
                        </button>

                        <button
                          disabled={!padLive.connected}
                          onClick={() => startCalibration('brake')}
                          className={`py-1.5 px-2 rounded border text-left transition-colors ${
                            !padLive.connected
                              ? 'bg-[#131720] border-white/5 text-slate-500 cursor-not-allowed'
                              : calibratingTarget === 'brake'
                                ? 'bg-cyan-900/50 border-cyan-400 text-white cursor-pointer'
                                : 'bg-[#131720] border-white/15 text-slate-200 hover:border-white/40 cursor-pointer'
                          }`}
                        >
                          Brake:{' '}
                          {assists.gamepadMapping.brakeSource.type === 'button'
                            ? `Btn ${assists.gamepadMapping.brakeSource.index}`
                            : `Axis ${assists.gamepadMapping.brakeSource.index}`}
                        </button>

                        <div className="grid grid-cols-2 gap-1">
                          <button
                            disabled={!padLive.connected}
                            onClick={() => startCalibration('shiftUp')}
                            className={`py-1.5 px-2 rounded border text-left truncate transition-colors ${
                              !padLive.connected
                                ? 'bg-[#131720] border-white/5 text-slate-500 cursor-not-allowed'
                                : calibratingTarget === 'shiftUp'
                                  ? 'bg-cyan-900/50 border-cyan-400 text-white cursor-pointer'
                                  : 'bg-[#131720] border-white/15 text-slate-200 hover:border-white/40 cursor-pointer'
                            }`}
                          >
                            Up: B{assists.gamepadMapping.shiftUpButton}
                          </button>
                          <button
                            disabled={!padLive.connected}
                            onClick={() => startCalibration('shiftDown')}
                            className={`py-1.5 px-2 rounded border text-left truncate transition-colors ${
                              !padLive.connected
                                ? 'bg-[#131720] border-white/5 text-slate-500 cursor-not-allowed'
                                : calibratingTarget === 'shiftDown'
                                  ? 'bg-cyan-900/50 border-cyan-400 text-white cursor-pointer'
                                  : 'bg-[#131720] border-white/15 text-slate-200 hover:border-white/40 cursor-pointer'
                            }`}
                          >
                            Dn: B{assists.gamepadMapping.shiftDownButton}
                          </button>
                        </div>
                      </div>
                    </div>

                    <div>
                      <div className="flex justify-between text-[11px] mb-1">
                        <span className="text-slate-400">Analog Stick Deadzone</span>
                        <span className="font-mono text-white tabular-nums">
                          {Math.round(assists.gamepadDeadzone * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.02}
                        max={0.25}
                        step={0.01}
                        value={assists.gamepadDeadzone}
                        onChange={(e) =>
                          onUpdateAssists({
                            ...assists,
                            gamepadDeadzone: Number(e.target.value),
                          })
                        }
                        className="w-full accent-cyan-400"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs text-slate-300 bg-[#0B0D11]/60 border border-white/10 rounded-lg p-3">
                    <div className="flex justify-between">
                      <span className="text-slate-400">Steer / Pedals</span>
                      <span className="font-mono">A,D / W,S · Stick, Triggers</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Manual Gear Up/Dn</span>
                      <span className="font-mono">G / Q, E · RB / LB</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Camera / Tower / Full</span>
                      <span className="font-mono">C / X / F · Pad A / X</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">DRS / ERS / Pit</span>
                      <span className="font-mono">V / Spc / P · Y / B / D-Up</span>
                    </div>
                  </div>
                </div>
              </div>
                )}

                {profileSubTab === 'account' && (
              isGuest || !accountMeta ? (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <div className="lg:col-span-6 space-y-4">
                    <div className="flex items-center justify-between">
                      <h2 className="font-display text-lg font-bold text-white">
                        Guest Driver Profile (Local Save)
                      </h2>
                      <span className="text-xs font-mono text-slate-400">
                        Device Storage Only
                      </span>
                    </div>

                    <div className="bg-[#0B0D11]/75 border border-white/10 rounded-lg p-4 space-y-3">
                      <div className="flex items-center justify-between gap-4">
                        <div className="min-w-0">
                          <div className="font-display text-base font-bold text-white truncate">
                            {career.driverName} · #{career.driverNumber} ({career.driverCode})
                          </div>
                          <div className="text-xs text-slate-400 truncate mt-0.5">
                            Offline Guest Mode · Zero cloud reads or writes
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={onRequestSignIn}
                          className="px-3.5 py-2 text-xs font-semibold bg-[#E10600] hover:bg-[#c50500] rounded-md text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Sign In
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-4 gap-2.5 text-center">
                      {[
                        { label: 'Season', value: `S${career.season}` },
                        {
                          label: 'Points',
                          value: String(
                            career.driverStandings.find((d) => d.isPlayer)?.points ?? 0
                          ),
                        },
                        {
                          label: 'Wins',
                          value: String(
                            career.driverStandings.find((d) => d.isPlayer)?.wins ?? 0
                          ),
                        },
                        { label: 'Races', value: String(career.careerTotals?.races ?? career.raceHistory.length) },
                      ].map((stat) => (
                        <div
                          key={stat.label}
                          className="bg-[#0B0D11]/75 border border-white/10 rounded-lg py-2.5 px-2"
                        >
                          <div className="text-[11px] text-slate-400">{stat.label}</div>
                          <div className="font-mono text-base font-bold text-white tabular-nums mt-0.5">
                            {stat.value}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="lg:col-span-6 space-y-3.5 border-t lg:border-t-0 lg:border-l border-white/10 pt-4 lg:pt-0 lg:pl-6 flex flex-col justify-center">
                    <h3 className="font-display text-base font-bold text-white">
                      Online Multiplayer &amp; Friends List
                    </h3>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      Sign in with your driver account to get a personal Friend ID, add friends,
                      sync Championship progress across devices, and race together online.
                    </p>
                    <div>
                      <button
                        type="button"
                        onClick={onRequestSignIn}
                        className="px-4 py-2 bg-[#1B202C] hover:bg-[#232938] border border-white/15 rounded-md text-xs font-semibold text-white cursor-pointer"
                      >
                        Go to Sign In Screen
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Account & Cloud Sync Panel */}
                <div className="lg:col-span-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-lg font-bold text-white">
                      Driver Account &amp; Cloud Sync
                    </h2>
                    <span
                      className={`text-xs font-mono ${
                        cloudSyncStatus === 'synced'
                          ? 'text-emerald-400'
                          : cloudSyncStatus === 'saving'
                            ? 'text-cyan-300'
                            : 'text-amber-400'
                      }`}
                    >
                      {cloudSyncStatus === 'synced'
                        ? 'Cloud Synced'
                        : cloudSyncStatus === 'saving'
                          ? 'Saving...'
                          : 'Sync Retry Needed'}
                    </span>
                  </div>

                  <div className="bg-[#0B0D11]/75 border border-white/10 rounded-lg p-4 space-y-3">
                    <div className="flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <div className="font-display text-base font-bold text-white truncate">
                          {career.driverName} · #{career.driverNumber} ({career.driverCode})
                        </div>
                        <div className="text-xs text-slate-400 truncate mt-0.5">
                          {accountMeta.email} ·{' '}
                          {accountMeta.providerId === 'google.com' ? 'Google Account' : 'Password Account'}
                        </div>
                      </div>
                      <button
                        onClick={onSignOut}
                        className="px-3.5 py-2 text-xs font-semibold bg-[#1B202C] hover:bg-[#242b3b] border border-white/15 rounded-md text-white flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        Sign Out
                      </button>
                    </div>

                    <div className="pt-3 border-t border-white/10 flex items-center justify-between gap-3">
                      <div>
                        <div className="text-[11px] text-slate-400">
                          Multiplayer Friend ID
                        </div>
                        <div className="font-mono text-sm font-semibold text-cyan-300 tabular-nums mt-0.5">
                          {accountMeta.friendCode}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => {
                            void navigator.clipboard?.writeText(accountMeta.friendCode);
                            setCopiedFriendCode(true);
                            window.setTimeout(() => setCopiedFriendCode(false), 1800);
                          }}
                          className="px-3 py-1.5 text-xs font-medium bg-[#1B202C] hover:bg-[#232938] border border-white/15 rounded-md text-slate-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          {copiedFriendCode ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          {copiedFriendCode ? 'Copied' : 'Copy ID'}
                        </button>
                        <button
                          onClick={onSyncNow}
                          className="px-3 py-1.5 text-xs font-medium bg-[#1B202C] hover:bg-[#232938] border border-white/15 rounded-md text-slate-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <Cloud className="w-3.5 h-3.5" />
                          Sync Now
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Career Telemetry Summary */}
                  <div className="grid grid-cols-4 gap-2.5 text-center">
                    {[
                      { label: 'Season', value: `S${career.season}` },
                      {
                        label: 'Points',
                        value: String(
                          career.driverStandings.find((d) => d.isPlayer)?.points ?? 0
                        ),
                      },
                      {
                        label: 'Wins',
                        value: String(
                          career.driverStandings.find((d) => d.isPlayer)?.wins ?? 0
                        ),
                      },
                      { label: 'Races', value: String(career.careerTotals?.races ?? career.raceHistory.length) },
                    ].map((stat) => (
                      <div
                        key={stat.label}
                        className="bg-[#0B0D11]/75 border border-white/10 rounded-lg py-2.5 px-2"
                      >
                        <div className="text-[11px] text-slate-400">{stat.label}</div>
                        <div className="font-mono text-base font-bold text-white tabular-nums mt-0.5">
                          {stat.value}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Danger Zone */}
                  <div className="pt-4 border-t border-red-500/20">
                    <div className="bg-[#0B0D11]/75 border border-red-500/25 rounded-lg p-3.5 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-red-400">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          Danger Zone
                        </div>
                        <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                          Permanently delete your driver login, career save, friends, and leaderboard lap times.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteAccountError(null);
                          setShowDeleteAccountModal(true);
                        }}
                        className="px-3.5 py-2 text-xs font-semibold bg-red-600/15 hover:bg-red-600/25 border border-red-500/40 rounded-md text-red-300 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete Account
                      </button>
                    </div>
                  </div>
                </div>

                {/* Saved Friends & Friend Lookup */}
                <div className="lg:col-span-6 space-y-3.5 border-t lg:border-t-0 lg:border-l border-white/10 pt-4 lg:pt-0 lg:pl-6">
                  <div>
                    <h2 className="font-display text-lg font-bold text-white">
                      Friends List &amp; Driver Lookup
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Add drivers by Friend ID ({accountMeta.friendCode}) — mutual requests save them for 1-click room invites.
                    </p>
                  </div>

                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!friendSearchInput.trim()) return;
                      setFriendSearchLoading(true);
                      setFriendActionFeedback(null);
                      try {
                        let res = await lookupDriverByFriendCode(friendSearchInput);
                        if (res.status === 'found') {
                          const targetUid = res.profile.uid;
                          const isSelfOrAcceptedFriend =
                            targetUid === accountMeta.uid ||
                            friendshipByOtherUid.get(targetUid)?.status === 'accepted';
                          if (isSelfOrAcceptedFriend) {
                            res = await lookupDriverByFriendCode(friendSearchInput, {
                              isAcceptedFriendOrSelf: true,
                            });
                          }
                        }
                        setFriendSearchResult(res);
                      } catch (err) {
                        setFriendSearchResult({
                          status: 'error',
                          message:
                            err instanceof Error ? err.message : 'Unable to look up Friend ID.',
                        });
                      } finally {
                        setFriendSearchLoading(false);
                      }
                    }}
                    className="flex items-center gap-2"
                  >
                    <div className="relative flex-1">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        maxLength={16}
                        value={friendSearchInput}
                        onChange={(e) => setFriendSearchInput(e.target.value.toUpperCase())}
                        placeholder="APEX-XXXXXX"
                        className="w-full h-9 bg-[#0B0D11] border border-white/15 rounded-md pl-9 pr-3 text-xs font-mono uppercase text-white placeholder:text-slate-500 focus:outline-none focus:border-[#E10600]"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={friendSearchLoading}
                      className="h-9 px-4 text-xs font-semibold bg-[#E10600] hover:bg-[#c50500] disabled:opacity-60 text-white rounded-md cursor-pointer whitespace-nowrap"
                    >
                      {friendSearchLoading ? 'Searching...' : 'Find Driver'}
                    </button>
                  </form>

                  {friendSearchResult.status === 'found' && (() => {
                    const target = friendSearchResult.profile;
                    const isSelf = target.uid === accountMeta.uid;
                    const relation = !isSelf ? friendshipByOtherUid.get(target.uid) : undefined;
                    const pairId = !isSelf ? getFriendshipPairId(accountMeta.uid, target.uid) : '';
                    return (
                      <div className="bg-[#0B0D11]/75 border border-cyan-500/35 rounded-lg p-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <UserCheck className="w-4 h-4 text-cyan-300 shrink-0" />
                            <span className="font-display font-bold text-sm text-white truncate">
                              {target.driverName} · #{target.driverNumber} ({target.driverCode})
                            </span>
                          </div>
                          {!isSelf && (
                            relation?.status === 'accepted' ? (
                              <span className="text-[11px] font-mono text-emerald-400 shrink-0">
                                Saved Friend
                              </span>
                            ) : relation?.status === 'pending' && relation.toUid === accountMeta.uid ? (
                              <button
                                type="button"
                                disabled={friendActionBusy === pairId}
                                onClick={async () => {
                                  setFriendActionBusy(pairId);
                                  try {
                                    await onAcceptFriendRequest(pairId);
                                    setFriendActionFeedback({
                                      ok: true,
                                      text: `${target.driverName} added to Saved Friends.`,
                                    });
                                  } catch (err) {
                                    setFriendActionFeedback({
                                      ok: false,
                                      text:
                                        err instanceof Error
                                          ? err.message
                                          : 'Could not accept friend request.',
                                    });
                                  } finally {
                                    setFriendActionBusy(null);
                                  }
                                }}
                                className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold cursor-pointer shrink-0"
                              >
                                Accept Request
                              </button>
                            ) : relation?.status === 'pending' ? (
                              <span className="text-[11px] font-mono text-amber-300 shrink-0">
                                Request Pending
                              </span>
                            ) : (
                              <button
                                type="button"
                                disabled={friendActionBusy === pairId}
                                onClick={async () => {
                                  setFriendActionBusy(pairId);
                                  try {
                                    const res = await onSendFriendRequest({
                                      uid: target.uid,
                                      driverName: target.driverName,
                                      driverCode: target.driverCode,
                                      driverNumber: target.driverNumber,
                                      friendCode: target.friendCode,
                                      teamId: target.teamId,
                                    });
                                    setFriendActionFeedback({ ok: res.ok, text: res.message });
                                  } catch (err) {
                                    setFriendActionFeedback({
                                      ok: false,
                                      text:
                                        err instanceof Error
                                          ? err.message
                                          : 'Unable to send friend request.',
                                    });
                                  } finally {
                                    setFriendActionBusy(null);
                                  }
                                }}
                                className="px-3 py-1 rounded bg-[#E10600] hover:bg-[#c50500] disabled:opacity-50 text-white text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
                              >
                                <UserPlus className="w-3.5 h-3.5" />
                                Add Friend
                              </button>
                            )
                          )}
                        </div>
                        <div className="flex items-center justify-between text-xs text-slate-400">
                          <span>
                            {TEAMS.find((t) => t.id === target.teamId)?.name ?? target.teamId}
                            {target.statsVisible && target.season ? ` · S${target.season}` : ''}
                          </span>
                          <span className="font-mono text-cyan-300">{target.friendCode}</span>
                        </div>
                        {target.statsVisible ? (
                          <div className="grid grid-cols-4 gap-2 pt-2 border-t border-white/10 text-xs font-mono tabular-nums">
                            <div>
                              <span className="text-slate-400 block text-[10px]">PTS</span>
                              <span className="text-white">{target.careerPoints ?? 0}</span>
                            </div>
                            <div>
                              <span className="text-slate-400 block text-[10px]">WINS</span>
                              <span className="text-white">{target.wins ?? 0}</span>
                            </div>
                            <div>
                              <span className="text-slate-400 block text-[10px]">PODIUMS</span>
                              <span className="text-white">{target.podiums ?? 0}</span>
                            </div>
                            <div>
                              <span className="text-slate-400 block text-[10px]">RACES</span>
                              <span className="text-white">{target.racesCompleted ?? 0}</span>
                            </div>
                          </div>
                        ) : (
                          <div className="pt-2 border-t border-white/10 text-[11px] text-slate-400">
                            Full telemetry stats unlock once you are Saved Friends.
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {friendSearchResult.status === 'not_found' && (
                    <div className="bg-[#0B0D11]/75 border border-white/10 rounded-lg px-4 py-2.5 text-xs text-slate-400">
                      No driver profile found for that Friend ID. Ask your friend to sign in first, then enter their code.
                    </div>
                  )}

                  {friendSearchResult.status === 'error' && (
                    <div className="bg-red-500/12 border border-red-500/35 rounded-lg px-4 py-2.5 text-xs text-red-200">
                      {friendSearchResult.message}
                    </div>
                  )}

                  {friendActionFeedback && (
                    <div
                      className={`text-xs px-3 py-2 rounded border ${
                        friendActionFeedback.ok
                          ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300'
                          : 'bg-red-500/10 border-red-500/35 text-red-200'
                      }`}
                    >
                      {friendActionFeedback.text}
                    </div>
                  )}

                  {/* Saved Friends & Pending Requests */}
                  <div className="bg-[#0B0D11]/75 border border-white/10 rounded-lg p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-white">
                        Saved Friends ({savedFriends.length})
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">
                        {incomingFriendRequests.length > 0
                          ? `${incomingFriendRequests.length} incoming`
                          : outgoingFriendRequests.length > 0
                            ? `${outgoingFriendRequests.length} sent`
                            : 'Mutual Accept Required'}
                      </span>
                    </div>

                    {incomingFriendRequests.map((req) => (
                      <div
                        key={req.pairId}
                        className="px-3 py-2 rounded bg-[#131720] border border-emerald-500/40 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-white truncate">
                            {req.from.driverName} · #{req.from.driverNumber} ({req.from.driverCode})
                          </div>
                          <div className="text-[11px] font-mono text-emerald-300">
                            Incoming Friend Request · {req.from.friendCode}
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
                            className="px-2 py-1 rounded bg-[#1B202C] hover:bg-[#252c3b] text-slate-300 cursor-pointer"
                          >
                            Decline
                          </button>
                        </div>
                      </div>
                    ))}

                    {savedFriends.length === 0 &&
                    incomingFriendRequests.length === 0 &&
                    outgoingFriendRequests.length === 0 ? (
                      <div className="text-xs text-slate-400 py-2 text-center">
                        No saved friends yet. Find a friend above and send a friend request.
                      </div>
                    ) : (
                      <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                        {savedFriends.map((friend) => {
                          const team = TEAMS.find((t) => t.id === friend.teamId);
                          return (
                            <div
                              key={friend.pairId}
                              className="px-3 py-2 rounded bg-[#131720] border border-white/10 flex items-center justify-between gap-2 text-xs"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span
                                  className="w-1.5 h-4 rounded-sm shrink-0"
                                  style={{ backgroundColor: team?.primaryColor ?? '#38BDF8' }}
                                />
                                <div className="min-w-0">
                                  <div className="text-white font-medium truncate">
                                    {friend.driverName}{' '}
                                    <span className="font-mono text-[11px] text-slate-400">
                                      #{friend.driverNumber} ({friend.driverCode})
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-2 text-[10px] font-mono">
                                    <span className="text-slate-400">{friend.friendCode}</span>
                                    <span
                                      className={
                                        friend.onlineStatus === 'in_race'
                                          ? 'text-amber-300'
                                          : friend.onlineStatus === 'in_paddock'
                                            ? 'text-emerald-400'
                                            : 'text-slate-500'
                                      }
                                    >
                                      {friend.onlineStatus === 'in_race'
                                        ? 'IN RACE'
                                        : friend.onlineStatus === 'in_paddock'
                                          ? 'IN PADDOCK'
                                          : 'OFFLINE'}
                                    </span>
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {mpRoom && (
                                  <button
                                    type="button"
                                    disabled={friendActionBusy === friend.uid}
                                    onClick={async () => {
                                      setFriendActionBusy(friend.uid);
                                      const res = await sendRoomInviteToUid({
                                        fromUid: accountMeta.uid,
                                        fromDriverName: career.driverName,
                                        fromDriverCode: career.driverCode,
                                        fromFriendCode: accountMeta.friendCode,
                                        targetUid: friend.uid,
                                        targetName: friend.driverName,
                                        targetCode: friend.driverCode,
                                        roomCode: mpRoom.roomCode,
                                        circuitId: mpRoom.settings.circuitId,
                                        laps: mpRoom.settings.laps,
                                        fillWithAi: mpRoom.settings.fillWithAi,
                                      });
                                      setFriendActionFeedback({
                                        ok: res.ok,
                                        text: res.ok
                                          ? `Room invite sent to ${res.targetName}.`
                                          : res.message,
                                      });
                                      setFriendActionBusy(null);
                                    }}
                                    className="px-2 py-1 rounded bg-[#E10600] hover:bg-[#c50500] text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                                    title="Invite to active room"
                                  >
                                    <Send className="w-3 h-3" />
                                    Invite
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void onRemoveFriendship(friend.pairId)}
                                  className="p-1.5 rounded bg-[#1B202C] hover:bg-red-900/60 text-slate-400 hover:text-red-200 cursor-pointer"
                                  title="Remove friend"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}

                        {outgoingFriendRequests.map((req) => (
                          <div
                            key={req.pairId}
                            className="px-3 py-1.5 rounded bg-[#131720]/70 border border-white/10 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0 truncate text-slate-300">
                              {req.to.driverName} ({req.to.driverCode}){' '}
                              <span className="font-mono text-[10px] text-amber-300 ml-1">
                                PENDING ACCEPT
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => void onRemoveFriendship(req.pairId)}
                              className="text-[11px] text-slate-400 hover:text-white underline cursor-pointer shrink-0"
                            >
                              Cancel
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
              )
                )}
              </div>
            )}
          </div>
        </main>
      )}

      {showDeleteAccountModal && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-account-title"
          onClick={() => {
            if (!deletingAccount) {
              setShowDeleteAccountModal(false);
              setDeleteAccountError(null);
            }
          }}
        >
          <div
            className="w-full max-w-md bg-[#131720] border border-red-500/35 rounded-xl p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-red-600/20 border border-red-500/40 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-red-400" />
              </div>
              <div className="min-w-0">
                <h3
                  id="delete-account-title"
                  className="font-display text-lg font-bold text-white"
                >
                  Delete Driver Account?
                </h3>
                <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                  This permanently deletes your login, career save, race history, Friend ID,
                  friends list, pending invites, and circuit leaderboard lap times. This action
                  cannot be undone.
                </p>
              </div>
            </div>

            {deleteAccountError && (
              <div className="bg-red-950/60 border border-red-500/40 rounded-md px-3 py-2 text-xs text-red-200 leading-relaxed">
                {deleteAccountError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-white/10">
              <button
                type="button"
                disabled={deletingAccount}
                onClick={() => {
                  setShowDeleteAccountModal(false);
                  setDeleteAccountError(null);
                }}
                className="px-4 py-2 text-xs font-semibold bg-[#1B202C] hover:bg-[#242b3b] border border-white/15 rounded-md text-slate-200 transition-colors cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingAccount}
                onClick={async () => {
                  setDeleteAccountError(null);
                  setDeletingAccount(true);
                  try {
                    await onDeleteAccount();
                    setShowDeleteAccountModal(false);
                  } catch (err) {
                    setDeleteAccountError(
                      err instanceof Error
                        ? err.message
                        : 'Unable to delete your driver account right now.'
                    );
                  } finally {
                    setDeletingAccount(false);
                  }
                }}
                className="px-4 py-2 text-xs font-semibold bg-[#E10600] hover:bg-[#c50500] rounded-md text-white transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {deletingAccount ? 'Deleting Account...' : 'Delete Account'}
              </button>
            </div>
          </div>
        </div>
      )}

      {pressModalMode !== 'none' && (
        <PressConferenceModal
          career={career}
          weatherPreset={careerWeather}
          mode={pressModalMode}
          willLaunchRaceOnFinish={pressWillLaunchRace}
          onEnterConference={() => setPressModalMode('conference')}
          onSkip={() => {
            const skipped = skipPressConferenceForRound(career);
            onUpdateCareer(skipped);
            const shouldLaunch = pressWillLaunchRace;
            setPressModalMode('none');
            setPressWillLaunchRace(false);
            if (shouldLaunch) {
              launchCareerRaceNow();
            }
          }}
          onCloseToPaddock={() => {
            setPressModalMode('none');
            setPressWillLaunchRace(false);
          }}
          onCommitResult={(updatedCareer, launchAfter) => {
            onUpdateCareer(updatedCareer);
            setPressModalMode('none');
            setPressWillLaunchRace(false);
            if (launchAfter) {
              launchCareerRaceNow();
            }
          }}
        />
      )}

      <SettingsModal
        open={showSettingsModal}
        assists={assists}
        isGuest={isGuest}
        onClose={() => setShowSettingsModal(false)}
        onUpdateAssists={onUpdateAssists}
        onOpenTutorialNow={() => setShowTutorialModal(true)}
        onOpenFullControls={() => {
          setInspectCarOnly(false);
          setActiveTab('profile');
          setProfileSubTab('controls');
        }}
        onOpenDeleteAccount={() => {
          setDeleteAccountError(null);
          setShowDeleteAccountModal(true);
        }}
      />

      <DriverTutorialModal
        open={showTutorialModal}
        onClose={() => setShowTutorialModal(false)}
      />

      {/* Fixed Bottom Navigation Tab Bar (Mobile Touch Devices Only) */}
      {isMobileHome && (
        <nav
          className="fixed bottom-0 left-0 right-0 z-30 bg-[#0B0D11]/98 border-t border-white/12 grid grid-cols-4 items-center"
          style={{
            paddingBottom: 'env(safe-area-inset-bottom)',
            paddingLeft: 'env(safe-area-inset-left)',
            paddingRight: 'env(safe-area-inset-right)',
          }}
        >
          {(
            [
              {
                id: 'quick_gp',
                label: 'Quick GP',
                icon: Flag,
                isActive: activeTab === 'quick_gp' && !inspectCarOnly,
                badge: 0,
              },
              {
                id: 'career',
                label: 'Career',
                icon: Trophy,
                isActive:
                  (activeTab === 'career' || activeTab === 'standings') && !inspectCarOnly,
                badge: 0,
              },
              {
                id: 'multiplayer',
                label: 'Online',
                icon: Users,
                isActive: activeTab === 'multiplayer' && !inspectCarOnly,
                badge: pendingInvites.length,
              },
              {
                id: 'profile',
                label: 'Profile',
                icon: UserCheck,
                isActive: activeTab === 'profile' && !inspectCarOnly,
                badge: incomingFriendRequests.length,
              },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setInspectCarOnly(false);
                  setActiveTab(tab.id as HubTab);
                }}
                className={`relative min-h-[56px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold tracking-wide transition-colors ${
                  tab.isActive ? 'text-white' : 'text-slate-400'
                }`}
              >
                {tab.isActive && (
                  <span className="absolute top-0 inset-x-4 h-0.5 bg-[#E10600]" />
                )}
                <Icon className={`w-4 h-4 ${tab.isActive ? 'text-[#E10600]' : ''}`} />
                <span>{tab.label}</span>
                {tab.badge > 0 && (
                  <span className="absolute top-1.5 right-[22%] min-w-[16px] h-4 px-1 rounded-full bg-[#E10600] text-white font-mono text-[9px] font-bold flex items-center justify-center">
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
}

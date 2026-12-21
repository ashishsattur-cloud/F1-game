import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Award,
  Camera,
  ChevronLeft,
  ChevronRight,
  CloudRain,
  FastForward,
  Film,
  Flag,
  Gamepad2,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Rewind,
  RotateCcw,
  ShieldAlert,
  Sun,
  Trophy,
  Volume2,
  VolumeX,
  Wifi,
  Wrench,
  X,
} from 'lucide-react';
import {
  AssistSettings,
  CameraMode,
  CoolDownShotMode,
  RaceLaunchConfig,
  SectorStatus,
  TelemetrySnapshot,
  TireCompound,
  WeatherPhase,
} from '../types/game';
import {
  ACHIEVEMENT_MAP,
  AchievementDefinition,
  evaluateLiveSessionAchievements,
} from '../data/achievements';
import { CIRCUITS, TIRE_COMPOUND_SPECS } from '../data/teamsAndCircuits';
import { UpgradeMultipliers } from '../engine/physics';
import { RaceEngine } from '../engine/RaceEngine';
import { sampleSmoothCircuit2D } from '../engine/trackSpline';
import { multiplayerClient } from '../store/multiplayerClient';
import { voiceMesh, type VoiceMeshSnapshot } from '../store/voiceMesh';
import { useFullscreen } from '../utils/fullscreen';
import {
  getSavedMobileSteerMode,
  saveMobileSteerMode,
  useDeviceMode,
  type MobileSteerMode,
} from '../utils/deviceMode';
import MobileRaceOverlay from './MobileRaceOverlay';
import PostRaceAnalytics from './PostRaceAnalytics';
import RoomChatDrawer from './RoomChatDrawer';
import { AchievementMedallionSvg } from './TrophyCabinetPanel';

interface RaceHUDProps {
  config: RaceLaunchConfig;
  upgrades: UpgradeMultipliers;
  assists: AssistSettings;
  localUid?: string;
  unlockedAchievements?: Record<string, number>;
  onUnlockAchievements?: (ids: string[]) => void;
  onUpdateAssists: (next: AssistSettings) => void;
  onRaceFinished: (snap: TelemetrySnapshot) => void;
  onProceedFromQualifying?: (gridPosition: number) => void;
  onRestartRace: () => void;
  onExitToPaddock: () => void;
  onReturnToMultiplayerRoom?: () => void;
}

function formatClock(sec: number | null): string {
  if (sec === null) return '--:--.---';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(3)}`;
}

function damageColor(val: number): string {
  if (val >= 80) return '#10B981';
  if (val >= 50) return '#F59E0B';
  return '#EF4444';
}

function weatherLabel(w: WeatherPhase): string {
  switch (w) {
    case 'clear':
      return 'Clear Dry';
    case 'overcast':
      return 'Overcast';
    case 'light_rain':
      return 'Light Rain';
    case 'heavy_rain':
      return 'Heavy Storm';
  }
}

const CAMERA_LABELS: Record<CameraMode, string> = {
  chase: 'Chase',
  tcam: 'T-Cam',
  cockpit: 'Cockpit',
  nose: 'Nose',
  broadcast: 'TV Cam',
};

export default function RaceHUD({
  config,
  upgrades,
  assists,
  localUid,
  unlockedAchievements,
  onUnlockAchievements,
  onUpdateAssists,
  onRaceFinished,
  onProceedFromQualifying,
  onRestartRace,
  onExitToPaddock,
  onReturnToMultiplayerRoom,
}: RaceHUDProps) {
  const isMultiplayer = config.mode === 'multiplayer_race';
  const isSpectateOnly = isMultiplayer && Boolean(config.spectateOnly);
  const isTestDrive = config.mode === 'test_drive';
  const isQualifying = config.mode === 'qualifying';
  const mountRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<RaceEngine | null>(null);
  const finishedHandledRef = useRef(false);

  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [paused, setPaused] = useState(false);
  const [showPitPanel, setShowPitPanel] = useState(false);
  const [finishSummary, setFinishSummary] = useState<TelemetrySnapshot | null>(null);
  const [dnfSummary, setDnfSummary] = useState<TelemetrySnapshot | null>(null);
  const [showDnfClassification, setShowDnfClassification] = useState(false);
  const [showPodiumStandings, setShowPodiumStandings] = useState(false);
  const [showPostRaceAnalytics, setShowPostRaceAnalytics] = useState(false);
  const deviceMode = useDeviceMode();
  const [mobileSteerMode, setMobileSteerMode] = useState<MobileSteerMode>(() =>
    getSavedMobileSteerMode()
  );
  const [showLeaderboard, setShowLeaderboard] = useState(
    () => config.mode !== 'test_drive' && !deviceMode.isTouchDevice
  );
  const [towerGapMode, setTowerGapMode] = useState<'interval' | 'leader'>('interval');
  const [lightsOutBanner, setLightsOutBanner] = useState(false);
  const [coolDownCamMode, setCoolDownCamMode] = useState<CoolDownShotMode>('auto');
  const prevPhaseRef = useRef<string | null>(null);
  const lightsOutTimerRef = useRef<number | null>(null);
  const { isFullscreen, supported: fullscreenSupported, toggleFullscreen } = useFullscreen(false);
  const [voice, setVoice] = useState<VoiceMeshSnapshot>(() => voiceMesh.getSnapshot());
  const [chatOpen, setChatOpen] = useState(false);
  const [chatUnread, setChatUnread] = useState(0);
  const [showMpClassification, setShowMpClassification] = useState(false);
  const [minimapPit, setMinimapPit] = useState<ReturnType<RaceEngine['getMinimapInfo']> | null>(
    null
  );

  // Live Achievement Toast Queue
  const localUnlockedRef = useRef<Record<string, number>>({ ...(unlockedAchievements ?? {}) });
  const toastedIdsRef = useRef<Set<string>>(new Set(Object.keys(unlockedAchievements ?? {})));
  const [achievementQueue, setAchievementQueue] = useState<AchievementDefinition[]>([]);
  const [activeAchievementToast, setActiveAchievementToast] =
    useState<AchievementDefinition | null>(null);
  const onUnlockAchievementsRef = useRef(onUnlockAchievements);
  onUnlockAchievementsRef.current = onUnlockAchievements;

  useEffect(() => {
    if (!unlockedAchievements) return;
    const merged = { ...localUnlockedRef.current, ...unlockedAchievements };
    localUnlockedRef.current = merged;
    const externalNew: AchievementDefinition[] = [];
    for (const id of Object.keys(unlockedAchievements)) {
      if (!toastedIdsRef.current.has(id) && ACHIEVEMENT_MAP[id]) {
        toastedIdsRef.current.add(id);
        externalNew.push(ACHIEVEMENT_MAP[id]);
      }
    }
    if (externalNew.length > 0) {
      setAchievementQueue((q) => [...q, ...externalNew]);
      engineRef.current?.playAchievementChime();
    }
  }, [unlockedAchievements]);

  useEffect(() => {
    if (activeAchievementToast || achievementQueue.length === 0) return;
    const [next, ...rest] = achievementQueue;
    setActiveAchievementToast(next);
    setAchievementQueue(rest);
  }, [activeAchievementToast, achievementQueue]);

  useEffect(() => {
    if (!activeAchievementToast) return;
    const timer = window.setTimeout(() => {
      setActiveAchievementToast(null);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [activeAchievementToast]);

  useEffect(() => {
    if (!isMultiplayer) return;
    return voiceMesh.subscribe(setVoice);
  }, [isMultiplayer]);

  const assistsRef = useRef(assists);
  assistsRef.current = assists;

  const circuit = CIRCUITS[config.circuitId];

  // Minimap SVG normalization (includes main track + pit lane loop bounds)
  const minimapTransform = useMemo(() => {
    const pts = sampleSmoothCircuit2D(circuit.points, 240);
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
    if (minimapPit) {
      minimapPit.pitPath.forEach((p) => {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
      });
    }
    const w = Math.max(1, maxX - minX);
    const h = Math.max(1, maxZ - minZ);
    const size = 148;
    const pad = 16;
    const scale = Math.min((size - pad * 2) / w, (size - pad * 2) / h);
    const offsetX = (size - w * scale) / 2 - minX * scale;
    const offsetY = (size - h * scale) / 2 - minZ * scale;

    const pathD =
      pts
        .map((p, idx) => {
          const x = (p.x * scale + offsetX).toFixed(1);
          const y = (p.z * scale + offsetY).toFixed(1);
          return `${idx === 0 ? 'M' : 'L'}${x},${y}`;
        })
        .join(' ') + ' Z';

    const pitPathD =
      minimapPit && minimapPit.pitPath.length >= 2
        ? minimapPit.pitPath
            .map((p, idx) => {
              const x = (p.x * scale + offsetX).toFixed(1);
              const y = (p.z * scale + offsetY).toFixed(1);
              return `${idx === 0 ? 'M' : 'L'}${x},${y}`;
            })
            .join(' ')
        : '';

    let sfLine: { x1: number; y1: number; x2: number; y2: number } | null = null;
    if (pts.length >= 2) {
      const p0 = pts[0];
      const p1 = pts[1];
      const dx = p1.x - p0.x;
      const dz = p1.z - p0.z;
      const len = Math.hypot(dx, dz) || 1;
      const nx = -dz / len;
      const nz = dx / len;
      const cx = p0.x * scale + offsetX;
      const cy = p0.z * scale + offsetY;
      sfLine = {
        x1: cx - nx * 5.2,
        y1: cy - nz * 5.2,
        x2: cx + nx * 5.2,
        y2: cy + nz * 5.2,
      };
    }

    return { size, scale, offsetX, offsetY, pathD, pitPathD, sfLine };
  }, [circuit, minimapPit]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;
    finishedHandledRef.current = false;

    const engine = new RaceEngine(
      container,
      config,
      upgrades,
      assistsRef.current,
      (snap) => {
        setTelemetry(snap);
        const liveUnlocked = evaluateLiveSessionAchievements(snap, config, localUnlockedRef.current);
        if (liveUnlocked.length > 0) {
          const nowMs = Date.now();
          const newIds: string[] = [];
          for (const def of liveUnlocked) {
            localUnlockedRef.current[def.id] = nowMs;
            if (!toastedIdsRef.current.has(def.id)) {
              toastedIdsRef.current.add(def.id);
              newIds.push(def.id);
            }
          }
          if (newIds.length > 0) {
            setAchievementQueue((q) => [...q, ...liveUnlocked]);
            engine.playAchievementChime();
            onUnlockAchievementsRef.current?.(newIds);
          }
        }
        if (prevPhaseRef.current === 'countdown' && snap.racePhase === 'racing') {
          setLightsOutBanner(true);
          if (lightsOutTimerRef.current) window.clearTimeout(lightsOutTimerRef.current);
          lightsOutTimerRef.current = window.setTimeout(() => setLightsOutBanner(false), 1850);
        }
        prevPhaseRef.current = snap.racePhase;
        if (snap.racePhase === 'dnf' && !finishedHandledRef.current) {
          setDnfSummary(snap);
          setShowPitPanel(false);
        }
        if (snap.racePhase === 'finished') {
          setFinishSummary((prev) => {
            if (!isMultiplayer && prev && !prev.waitingForFinishers) return prev;
            if (isMultiplayer && prev && !prev.waitingForFinishers && snap.waitingForFinishers) {
              return prev;
            }
            return snap;
          });
          if (!snap.waitingForFinishers && !finishedHandledRef.current) {
            finishedHandledRef.current = true;
            if (!isMultiplayer) {
              setShowPodiumStandings(snap.podiumCeremonyMode === 'none');
            }
            onRaceFinished(snap);
          }
        }
      },
      () => {
        setPaused((prev) => {
          const next = !prev;
          engine.setPaused(next);
          return next;
        });
      },
      () => {
        setShowLeaderboard((prev) => !prev);
      },
      isMultiplayer
        ? {
            localUid: localUid ?? '',
            onSendTelemetry: (frame) => multiplayerClient.sendTelemetry(frame),
          }
        : undefined
    );
    engineRef.current = engine;
    setMinimapPit(engine.getMinimapInfo());

    const unsubscribeMp = isMultiplayer
      ? multiplayerClient.subscribe({
          onConnectionChange: (_status, pingMs) => {
            engine.setMultiplayerPing(pingMs);
          },
          onRaceSnapshot: (snap) => {
            engine.applyMultiplayerSnapshot(snap);
          },
          onRaceCollision: (ev) => {
            engine.applyMultiplayerCollision(ev);
          },
          onRaceFinished: (data) => {
            engine.applyMultiplayerFinish(data);
          },
        })
      : undefined;

    return () => {
      if (lightsOutTimerRef.current) window.clearTimeout(lightsOutTimerRef.current);
      unsubscribeMp?.();
      engine.dispose();
      engineRef.current = null;
    };
  }, [config, isMultiplayer, localUid]);

  useEffect(() => {
    engineRef.current?.updateAssists(assists);
  }, [assists]);

  // ArrowLeft / ArrowRight spectator car cycling after DNF or finishing a multiplayer race
  const dnfSpectateHoldSec =
    telemetry?.racePhase === 'dnf' ? (telemetry.dnfSpectateReadyInSec ?? 0) : 0;
  const isDnfSpectateUnlocked =
    telemetry?.racePhase === 'dnf' && dnfSpectateHoldSec <= 0;
  const isMpPostFinishSpectate =
    isMultiplayer && telemetry?.racePhase === 'finished';
  const canSpectateCars = isDnfSpectateUnlocked || isMpPostFinishSpectate;
  const isSpectatingActive =
    canSpectateCars &&
    !paused &&
    !chatOpen &&
    !showDnfClassification &&
    !showMpClassification &&
    !showPostRaceAnalytics &&
    (isMpPostFinishSpectate || !finishSummary);

  useEffect(() => {
    if (!isSpectatingActive) return;
    const onSpectateKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'ArrowLeft') {
        e.preventDefault();
        engineRef.current?.cycleSpectateTarget(-1);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        engineRef.current?.cycleSpectateTarget(1);
      }
    };
    window.addEventListener('keydown', onSpectateKeyDown);
    return () => window.removeEventListener('keydown', onSpectateKeyDown);
  }, [isSpectatingActive]);

  const togglePause = () => {
    setPaused((prev) => {
      const next = !prev;
      engineRef.current?.setPaused(next);
      return next;
    });
  };

  const handleSelectCamera = (mode: CameraMode) => {
    engineRef.current?.setCameraMode(mode);
  };

  const handlePitCompoundSelect = (comp: TireCompound) => {
    if (!telemetry) return;
    engineRef.current?.setPitStrategy(comp, telemetry.repairInPit);
  };

  const handlePitRepairToggle = () => {
    if (!telemetry) return;
    engineRef.current?.setPitStrategy(telemetry.nextPitCompound, !telemetry.repairInPit);
  };

  const hasTelemetry = telemetry !== null;
  useEffect(() => {
    engineRef.current?.setTouchAutoGear(deviceMode.touchControlsActive);
    if (!deviceMode.touchControlsActive) {
      engineRef.current?.clearTouchInput();
    }
  }, [deviceMode.touchControlsActive, hasTelemetry]);

  const handleSetMobileSteerMode = (mode: MobileSteerMode) => {
    setMobileSteerMode(mode);
    saveMobileSteerMode(mode);
    engineRef.current?.clearTouchInput();
  };

  const pitHudStage = telemetry?.pitStopHud?.stage ?? 'none';
  useEffect(() => {
    if (pitHudStage !== 'box' && pitHudStage !== 'ready_release') return;
    const onPitReleaseKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (document.activeElement?.tagName === 'INPUT') return;
      if (e.code === 'Space' || e.code === 'Enter') {
        e.preventDefault();
        engineRef.current?.triggerPitRelease();
      }
    };
    window.addEventListener('keydown', onPitReleaseKeyDown);
    return () => window.removeEventListener('keydown', onPitReleaseKeyDown);
  }, [pitHudStage]);

  const commitDnfResultOnce = () => {
    if (dnfSummary && !finishedHandledRef.current) {
      finishedHandledRef.current = true;
      onRaceFinished(dnfSummary);
    }
  };

  const handleDnfExitToPaddock = () => {
    commitDnfResultOnce();
    onExitToPaddock();
  };

  const handleOpenDnfClassification = () => {
    commitDnfResultOnce();
    setShowDnfClassification(true);
  };

  // RPM Shift LED count (15 LEDs)
  const rpmRatio = telemetry ? Math.min(1, Math.max(0, (telemetry.rpm - 4500) / 8100)) : 0;
  const litLeds = Math.round(rpmRatio * 15);
  const gearLabel = !telemetry
    ? '1'
    : telemetry.gear === -1
      ? 'R'
      : telemetry.gear === 0
        ? 'N'
        : String(telemetry.gear);

  const replayStatus = telemetry?.replayStatus;
  const replayActive = Boolean(replayStatus?.active);

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#0B0D11]">
      {/* Isolated WebGL Viewport Container */}
      <div ref={mountRef} className="w-full h-full" />

      {/* Top-Left (Desktop Only): Compact Position/Lap/Sectors, Weather, Mandatory Pit & Left-Side F1 Broadcast Timing Tower */}
      {!deviceMode.isTouchDevice && telemetry && telemetry.podiumCeremonyMode === 'none' && !replayActive && (
        <div className="pointer-events-none absolute top-3 left-3 z-10 flex flex-col gap-1.5">
          <div className="bg-[#090B10]/94 border border-[#D4AF37]/30 border-l-2 border-l-[#E10600] rounded-md px-3.5 py-2 flex items-center gap-4 shadow-[0_8px_28px_rgba(0,0,0,0.55)]">
            <div>
              <div className="text-[9px] uppercase tracking-[0.16em] text-[#D4AF37]/90 font-semibold">
                {isTestDrive ? 'Mode' : 'Pos'}
              </div>
              <div className="font-display text-xl font-bold text-white tabular-nums leading-tight">
                {isTestDrive ? (
                  <span className="text-cyan-300">TEST</span>
                ) : (
                  <>
                    P{telemetry.position}
                    <span className="text-xs text-slate-400 font-normal">/{telemetry.totalCars}</span>
                  </>
                )}
              </div>
            </div>
            <div className="h-7 w-px bg-[#D4AF37]/20" />
            <div>
              <div className="text-[9px] uppercase tracking-[0.16em] text-[#D4AF37]/90 font-semibold">Lap</div>
              <div className="font-display text-xl font-bold text-white tabular-nums leading-tight">
                {telemetry.lap}
                {!isTestDrive && (
                  <span className="text-xs text-slate-400 font-normal">/{telemetry.totalLaps}</span>
                )}
              </div>
            </div>
            <div className="h-7 w-px bg-[#D4AF37]/20" />
            <div className="font-mono text-[11px] tabular-nums space-y-0.5">
              <div className="text-white font-semibold">
                LAP {formatClock(telemetry.currentLapTime)}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[#D4AF37]">BEST {formatClock(telemetry.bestLapTime)}</span>
                <div className="flex items-center gap-1">
                  {([0, 1, 2] as const).map((sIdx) => {
                    const st: SectorStatus = telemetry.playerSectorStates[sIdx] ?? 'none';
                    const activeSec =
                      telemetry.sectorProgress >= sIdx / 3 && telemetry.sectorProgress < (sIdx + 1) / 3;
                    const barColor =
                      st === 'purple'
                        ? 'bg-purple-500'
                        : st === 'green'
                          ? 'bg-emerald-500'
                          : st === 'yellow'
                            ? 'bg-amber-400'
                            : activeSec
                              ? 'bg-white/60'
                              : 'bg-slate-700';
                    return (
                      <div key={sIdx} className="flex flex-col items-center">
                        <span className={`w-4 h-1 rounded-[1px] ${barColor}`} />
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Dynamic Weather & Forecast Timeline Readout */}
          <div className="bg-[#0B0D11]/90 border border-white/12 rounded-md px-3 py-1.5 flex flex-col gap-1 text-[11px]">
            <div className="flex items-center gap-2">
              {telemetry.rainIntensity > 0.1 ? (
                <CloudRain className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              ) : (
                <Sun className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              )}
              <div className="font-medium text-white">{weatherLabel(telemetry.weatherPhase)}</div>
              <span className="text-slate-500">·</span>
              <div className="font-mono tabular-nums text-cyan-300">
                Wet {Math.round(telemetry.trackWetness * 100)}%
              </div>
              {telemetry.recommendedCompound && (
                <>
                  <span className="text-slate-500">·</span>
                  <div
                    className="font-mono font-bold tabular-nums"
                    style={{ color: TIRE_COMPOUND_SPECS[telemetry.recommendedCompound].color }}
                  >
                    Rec {TIRE_COMPOUND_SPECS[telemetry.recommendedCompound].short}
                  </div>
                </>
              )}
              {telemetry.isMultiplayer && (
                <>
                  <span className="text-slate-500">·</span>
                  <div className="flex items-center gap-1 font-mono tabular-nums text-emerald-300">
                    <Wifi className="w-3 h-3 shrink-0" />
                    <span>{telemetry.multiplayerPingMs ? `${telemetry.multiplayerPingMs} ms` : 'Live'}</span>
                  </div>
                </>
              )}
            </div>
            {telemetry.weatherForecast && telemetry.weatherForecast.length > 0 && (
              <div className="border-t border-white/10 pt-1 flex flex-col gap-0.5 text-[10px] font-mono tabular-nums text-slate-300">
                {telemetry.weatherForecast.map((w, idx) => (
                  <div key={`${w.phase}-${idx}`} className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">{idx === 0 ? 'Next' : 'Later'}</span>
                    <span className="text-white font-medium">{weatherLabel(w.phase)}</span>
                    <span className="text-amber-300">
                      ~{w.startsInSec}s (L{w.estimatedLap})
                    </span>
                    <span className="text-cyan-300">{w.rainChancePct}%</span>
                    <span
                      className="font-bold"
                      style={{ color: TIRE_COMPOUND_SPECS[w.recommendedCompound].color }}
                    >
                      {TIRE_COMPOUND_SPECS[w.recommendedCompound].short}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {telemetry.pitMandatory && (
            <div className="bg-[#0B0D11]/90 border border-white/12 rounded-md px-3 py-1 flex items-center gap-2 text-[11px] font-mono tabular-nums">
              <Wrench
                className={`w-3 h-3 shrink-0 ${
                  telemetry.playerPitStops >= 1 ? 'text-emerald-400' : 'text-amber-400'
                }`}
              />
              {telemetry.playerPitStops >= 1 ? (
                <span className="text-emerald-400 font-semibold">
                  Pit Stop Complete ({telemetry.playerPitStops}/1)
                </span>
              ) : telemetry.pitRequested ? (
                <span className="text-amber-300 font-semibold">
                  Box This Lap · {telemetry.playerTeamShortName}
                </span>
              ) : (
                <span className="text-amber-300">
                  Mandatory Pit (0/1) · {telemetry.playerTeamShortName} Bay
                </span>
              )}
            </div>
          )}

          {/* Left-Edge F1 TV Broadcast Timing Tower (toggled via X / Tower button, clickable during DNF spectating) */}
          {showLeaderboard &&
            !finishSummary &&
            !showDnfClassification &&
            !showPostRaceAnalytics && (
            <div className="pointer-events-auto w-[278px] bg-[#090B10]/94 border border-[#D4AF37]/25 rounded-md overflow-hidden shadow-[0_12px_32px_rgba(0,0,0,0.6)]">
              <div className="flex items-center justify-between px-2.5 py-1.5 bg-gradient-to-r from-[#14171F] via-[#11141B] to-[#1A1013] border-b border-[#D4AF37]/25">
                <div className="flex items-center gap-2">
                  <span className="w-1 h-3.5 bg-[#E10600] shadow-[0_0_8px_rgba(225,6,0,0.65)] inline-block" />
                  <span className="font-display text-[10px] font-bold uppercase tracking-[0.14em] text-white">
                    {isQualifying
                      ? 'Qualifying Grid'
                      : telemetry.racePhase === 'dnf'
                        ? 'Spectate Grid'
                        : 'Race Order'}
                  </span>
                  <span className="font-mono text-[9px] text-[#D4AF37] tabular-nums">
                    L{telemetry.lap}/{telemetry.totalLaps}
                  </span>
                </div>
                {!isQualifying && (
                  <button
                    onClick={() => setTowerGapMode((m) => (m === 'interval' ? 'leader' : 'interval'))}
                    className="px-1.5 py-0.5 rounded-[3px] bg-[#090B10] border border-[#D4AF37]/35 text-[9px] font-mono font-bold text-[#D4AF37] hover:border-[#D4AF37] cursor-pointer"
                    title="Toggle Interval vs Gap to Leader"
                  >
                    {towerGapMode === 'interval' ? 'INT' : 'LDR'}
                  </button>
                )}
              </div>

              {isQualifying && telemetry.qualifyingGrid ? (
                <div className="divide-y divide-white/[0.04]">
                  {telemetry.qualiStage && (
                    <div className="px-2 py-1 bg-[#0B0D11]/90 flex items-center justify-between text-[9.5px] font-mono uppercase tracking-wider">
                      <span className="text-cyan-300 font-bold">
                        {telemetry.qualiStage} Knockout
                      </span>
                      <span className="text-slate-400">
                        {telemetry.qualiStage === 'Q3'
                          ? 'Pole Shootout'
                          : `Top ${telemetry.qualiCutlinePos ?? 10} Advance`}
                      </span>
                    </div>
                  )}
                  {telemetry.qualifyingGrid.map((q) => {
                    const poleTime = telemetry.qualifyingGrid?.[0]?.lapTimeSec ?? null;
                    const delta =
                      q.lapTimeSec !== null && poleTime !== null && q.position > 1
                        ? q.lapTimeSec - poleTime
                        : null;
                    const isCutRow =
                      telemetry.qualiStage !== 'Q3' &&
                      telemetry.qualiCutlinePos !== undefined &&
                      q.position === telemetry.qualiCutlinePos;
                    return (
                      <div key={q.id}>
                        <div
                          className={`flex items-center justify-between px-2 py-[3.5px] text-[10.5px] font-mono tabular-nums ${
                            q.isPlayer
                              ? 'bg-[#E10600]/28 text-white font-semibold'
                              : q.eliminated
                                ? 'text-slate-500 opacity-75'
                                : 'text-slate-200'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="w-3.5 text-right text-slate-400 font-bold">
                              {q.position}
                            </span>
                            <span
                              className="w-[3px] h-3 shrink-0"
                              style={{ backgroundColor: q.teamColor }}
                            />
                            <span className="font-bold tracking-tight w-8">{q.code}</span>
                            {q.isPlayer && (
                              <span className="text-[8px] font-bold text-amber-300 bg-amber-950/90 px-1 rounded-[2px]">
                                YOU
                              </span>
                            )}
                            {q.eliminated && !q.isPlayer && (
                              <span className="text-[8px] font-bold text-red-300/80 uppercase">
                                OUT
                              </span>
                            )}
                          </div>
                          <div className="text-right">
                            {q.lapTimeSec === null ? (
                              <span className="text-slate-500">NO TIME</span>
                            ) : q.position === 1 ? (
                              <span className="text-purple-300 font-bold">
                                {formatClock(q.lapTimeSec)}
                              </span>
                            ) : (
                              <span className={q.eliminated ? 'text-slate-500' : 'text-slate-300'}>
                                {delta !== null ? `+${delta.toFixed(3)}` : formatClock(q.lapTimeSec)}
                              </span>
                            )}
                          </div>
                        </div>
                        {isCutRow && (
                          <div className="px-2 py-[2px] bg-red-950/65 border-y border-red-500/45 text-[8.5px] font-mono uppercase tracking-wider text-red-300 text-center font-bold">
                            Elimination Cutline
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="divide-y divide-white/[0.04]">
                  {telemetry.standings.map((s, idx) => {
                    const isFl = telemetry.fastestLapDriverId === s.id;
                    const gridHuman = isMultiplayer
                      ? config.multiplayer?.gridOrder.find((g) => g.id === s.id && g.isHuman)
                      : undefined;
                    const isRemoteHuman = Boolean(gridHuman && !s.isPlayer);
                    const peerVoice = isRemoteHuman ? voice.peers[s.id] : undefined;
                    const isSpeaking =
                      isMultiplayer &&
                      (s.isPlayer ? voice.localSpeaking : Boolean(peerVoice?.isSpeaking));
                    const isSpectated =
                      canSpectateCars && telemetry.spectateTarget?.id === s.id;
                    const prevDriver = idx > 0 ? telemetry.standings[idx - 1] : null;
                    const intervalSec =
                      idx === 0
                        ? 0
                        : prevDriver && !prevDriver.retired
                          ? Math.max(0.05, s.gapSec - prevDriver.gapSec)
                          : s.gapSec;
                    const compSpec = TIRE_COMPOUND_SPECS[s.compound ?? 'medium'];

                    return (
                      <div
                        key={s.id}
                        onClick={
                          canSpectateCars
                            ? () => engineRef.current?.setSpectateTarget(s.id)
                            : undefined
                        }
                        className={`flex items-center justify-between px-2 py-[3px] text-[10.5px] font-mono tabular-nums ${
                          canSpectateCars ? 'cursor-pointer hover:bg-white/[0.06]' : ''
                        } ${
                          isSpectated
                            ? 'bg-cyan-500/28 text-white font-semibold'
                            : isSpeaking
                              ? 'bg-emerald-500/24 text-white font-semibold'
                              : s.isPlayer
                                ? 'bg-[#E10600]/28 text-white font-semibold'
                                : s.isRival
                                  ? 'bg-amber-500/15 text-amber-100'
                                  : s.retired
                                    ? 'text-slate-500 bg-[#0B0D11]/60'
                                    : 'text-slate-200'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="w-3.5 text-right text-slate-400 font-bold">{s.position}</span>
                          <span
                            className="w-[3px] h-3 shrink-0"
                            style={{ backgroundColor: s.teamColor }}
                          />
                          <span className="font-bold tracking-tight w-7">{s.code}</span>
                          <span
                            className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border text-[8px] font-black leading-none shrink-0"
                            style={{ borderColor: compSpec.color, color: compSpec.color }}
                            title={compSpec.label}
                          >
                            {compSpec.short}
                          </span>
                          {s.isRival && (
                            <span className="text-[8px] font-bold text-amber-300 bg-amber-950/90 px-1 rounded-[2px]">
                              RVL
                            </span>
                          )}
                          {(s.penaltiesSec ?? 0) > 0 && !s.retired && (
                            <span className="text-[8px] font-bold text-red-300 bg-red-950/90 px-1 rounded-[2px]">
                              +{s.penaltiesSec}s
                            </span>
                          )}
                          {isRemoteHuman && (
                            <span className="text-[8px] font-bold text-cyan-300 bg-cyan-950/80 px-1 rounded-[2px]">
                              FRD
                            </span>
                          )}
                          {isSpeaking && (
                            <Volume2
                              className="w-3 h-3 text-emerald-300 shrink-0"
                              aria-label="Speaking"
                            />
                          )}
                          {isRemoteHuman && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                e.currentTarget.blur();
                                voiceMesh.togglePeerMute(s.id);
                              }}
                              title={
                                peerVoice?.locallyMuted
                                  ? `Unmute ${s.name}`
                                  : `Mute ${s.name}`
                              }
                              aria-label={
                                peerVoice?.locallyMuted
                                  ? `Unmute ${s.name}`
                                  : `Mute ${s.name}`
                              }
                              className={`p-0.5 rounded transition-colors cursor-pointer shrink-0 ${
                                peerVoice?.locallyMuted
                                  ? 'text-red-400 hover:text-red-300'
                                  : peerVoice?.isSpeaking
                                    ? 'text-emerald-300'
                                    : 'text-slate-400 hover:text-white'
                              }`}
                            >
                              {peerVoice?.locallyMuted ? (
                                <VolumeX className="w-3 h-3" />
                              ) : (
                                <Volume2 className="w-3 h-3 opacity-60 hover:opacity-100" />
                              )}
                            </button>
                          )}
                          {s.drsActive && !s.retired && (
                            <span className="text-[8px] font-bold text-emerald-300 bg-emerald-950/90 px-1 rounded-[2px]">
                              DRS
                            </span>
                          )}
                          {isFl && (
                            <span className="text-[8px] font-bold text-purple-300 bg-purple-950/90 px-1 rounded-[2px]">
                              FL
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {/* S1 | S2 | S3 color ticks */}
                          <div className="flex items-center gap-[2px]" title="Sectors 1 · 2 · 3">
                            {([0, 1, 2] as const).map((secIdx) => {
                              const st = s.sectors?.[secIdx] ?? 'none';
                              const cls =
                                st === 'purple'
                                  ? 'bg-purple-500'
                                  : st === 'green'
                                    ? 'bg-emerald-500'
                                    : st === 'yellow'
                                      ? 'bg-amber-400'
                                      : 'bg-slate-700/70';
                              return <span key={secIdx} className={`w-2 h-1.5 rounded-[1px] ${cls}`} />;
                            })}
                          </div>

                          <div className="w-11 text-right">
                            {s.retired ? (
                              <span className="text-red-400 font-bold">OUT</span>
                            ) : s.pitting ? (
                              <span className="text-amber-400 font-bold">PIT</span>
                            ) : s.position === 1 ? (
                              <span className="text-emerald-400 font-bold">LDR</span>
                            ) : (
                              <span className="text-slate-300">
                                +{(towerGapMode === 'interval' ? intervalSec : s.gapSec).toFixed(1)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Live Highlight Bookmarks Quick-Jump (Offline races) */}
          {!isMultiplayer &&
            !finishSummary &&
            replayStatus &&
            replayStatus.highlights.length > 0 && (
              <div className="pointer-events-auto flex flex-col gap-1 max-w-[278px]">
                {replayStatus.highlights.slice(0, 2).map((hl) => (
                  <button
                    key={hl.id}
                    type="button"
                    onClick={() => engineRef.current?.jumpToReplayHighlight(hl.id)}
                    className="px-2.5 py-1 rounded bg-[#0B0D11]/90 border border-cyan-500/40 hover:border-cyan-300 text-left flex items-center justify-between gap-2 text-[10px] font-mono text-cyan-200 cursor-pointer transition-colors"
                    title="Watch Instant Replay Highlight (H)"
                  >
                    <span className="flex items-center gap-1.5 truncate">
                      <Film className="w-3 h-3 text-cyan-400 shrink-0" />
                      <span className="truncate">{hl.label}</span>
                    </span>
                    <span className="text-[9px] text-slate-400 shrink-0">REPLAY</span>
                  </button>
                ))}
              </div>
            )}
        </div>
      )}


      {/* Top-Center: FIA Stewards Banner, Lights-Out Gantry, In-Pit Tire Picker, DRS, Pit Limiter & Warnings */}
      {telemetry && !replayActive && (
        <div
          className={`pointer-events-none absolute left-1/2 -translate-x-1/2 z-10 flex flex-col items-center gap-2 ${
            deviceMode.isTouchDevice ? 'top-13' : 'top-4'
          }`}
        >
          {telemetry.stewardBanner && (
            <div
              className={`rounded-lg px-4 py-2 border shadow-2xl flex items-center gap-3 min-w-[300px] max-w-md ${
                telemetry.stewardBanner.severity === 'penalty'
                  ? 'bg-red-950/95 border-red-500/80 text-red-100'
                  : telemetry.stewardBanner.severity === 'warning'
                    ? 'bg-amber-950/95 border-amber-400/80 text-amber-100'
                    : 'bg-emerald-950/95 border-emerald-400/80 text-emerald-100'
              }`}
            >
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-wider font-bold">
                  <span>FIA Race Control · {telemetry.stewardBanner.title}</span>
                  {telemetry.stewardBanner.penaltySec > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-black/40">
                      +{telemetry.stewardBanner.penaltySec}s
                    </span>
                  )}
                </div>
                <div className="text-xs font-medium mt-0.5 truncate">
                  {telemetry.stewardBanner.detail}
                </div>
              </div>
            </div>
          )}
          {telemetry.racePhase === 'countdown' && (
            <div className="bg-[#0B0D11]/95 border border-white/15 rounded-xl px-6 py-4 flex flex-col items-center gap-3 shadow-2xl transition-all duration-200">
              <div className="flex items-center gap-3">
                {[0, 1, 2, 3, 4].map((idx) => (
                  <div
                    key={idx}
                    className={`w-6 h-6 rounded-full border transition-all duration-100 ${
                      idx < telemetry.countdownLights
                        ? 'bg-[#E10600] border-red-300 shadow-[0_0_18px_rgba(225,6,0,0.9)] scale-105'
                        : 'bg-[#1a0a0a] border-white/15'
                    }`}
                  />
                ))}
              </div>
              <div className="font-display text-xs uppercase tracking-widest text-slate-300">
                Hold Throttle · Wait For Lights Out
              </div>
            </div>
          )}

          {lightsOutBanner && telemetry.racePhase === 'racing' && (
            <div className="bg-[#0B0D11]/94 border border-emerald-400/80 rounded-lg px-6 py-2.5 shadow-2xl">
              <div className="font-display text-sm font-bold uppercase tracking-widest text-emerald-400">
                Lights Out &amp; Away We Go
              </div>
            </div>
          )}

          <div className="flex items-center gap-2">
            {telemetry.pitLimiter && telemetry.racePhase !== 'pitting' && (
              <div className="bg-amber-500 text-black font-mono text-xs font-bold px-3 py-1 rounded">
                PIT LIMITER 80 KM/H
              </div>
            )}
            {telemetry.pitRequested && !telemetry.inPitLane && (
              <div className="bg-[#E10600] text-white font-mono text-xs font-bold px-3 py-1 rounded">
                BOX THIS LAP ({telemetry.playerTeamShortName}) · {TIRE_COMPOUND_SPECS[telemetry.nextPitCompound].short}
              </div>
            )}
            {telemetry.drsActive ? (
              <div className="bg-emerald-500 text-black font-mono text-xs font-bold px-3 py-1 rounded">
                DRS OPEN
              </div>
            ) : telemetry.drsAvailable ? (
              <div className="bg-emerald-950/90 border border-emerald-400 text-emerald-300 font-mono text-xs font-bold px-3 py-1 rounded">
                DRS AVAILABLE (V / Y)
              </div>
            ) : null}
            {telemetry.inGravelWarning ? (
              <div className="bg-[#2a1d0c]/95 border border-[#D4AF37] text-[#F5D782] font-mono text-xs font-bold px-3 py-1 rounded tracking-wider shadow-[0_0_16px_rgba(212,175,55,0.35)]">
                GRAVEL TRAP · HIGH DRAG
              </div>
            ) : telemetry.offTrackWarning ? (
              <div className="bg-amber-950/90 border border-amber-400 text-amber-300 font-mono text-xs font-semibold px-3 py-1 rounded">
                TRACK LIMITS · +{telemetry.penaltiesSec}s
              </div>
            ) : null}
            {telemetry.tireConditionWarning === 'aquaplaning' && (
              <div className="bg-cyan-950/95 border border-cyan-400 text-cyan-200 font-mono text-xs font-bold px-3 py-1 rounded">
                AQUAPLANING · SLICKS ON WET TRACK
              </div>
            )}
            {telemetry.tireConditionWarning === 'overheating' && (
              <div className="bg-red-950/95 border border-red-400 text-red-200 font-mono text-xs font-bold px-3 py-1 rounded">
                TIRES OVERHEATING ({Math.round(telemetry.tires.temp)}°C)
              </div>
            )}
          </div>
        </div>
      )}

      {/* Bottom-Center: F1 Broadcast Pit Stop Console & Post-Release Timing Toast */}
      {telemetry &&
        !replayActive &&
        telemetry.podiumCeremonyMode === 'none' &&
        telemetry.racePhase !== 'finished' &&
        telemetry.racePhase !== 'dnf' &&
        telemetry.pitStopHud &&
        (telemetry.pitStopHud.stage !== 'none' || telemetry.pitStopHud.lastStopSummary) && (() => {
          const pitHud = telemetry.pitStopHud;
          const stageLabel =
            pitHud.stage === 'entry'
              ? 'PIT ENTRY · AUTOPILOT'
              : pitHud.stage === 'box'
                ? 'IN BOX · SERVICING'
                : pitHud.stage === 'ready_release'
                  ? 'ALL LOCKED · RELEASE'
                  : 'PIT EXIT · LIMITER';
          const gantryLabel =
            pitHud.gantryState === 'green'
              ? 'GREEN · GO NOW'
              : pitHud.gantryState === 'amber'
                ? 'AMBER · TORQUE'
                : pitHud.gantryState === 'red'
                  ? 'RED · SERVICING'
                  : 'STANDBY · 80 KM/H';

          return (
            <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-2 pointer-events-none">
              {pitHud.lastStopSummary && pitHud.stage === 'exit' && (
                <div className="bg-[#0B0D11]/95 border border-emerald-400/70 rounded-lg px-4 py-1.5 flex items-center gap-3 shadow-2xl">
                  <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                    {pitHud.lastStopSummary.grade} STOP
                  </span>
                  <span className="font-mono text-sm font-bold text-white tabular-nums">
                    {pitHud.lastStopSummary.totalSec.toFixed(2)}s
                  </span>
                  <span className="font-mono text-[10px] text-slate-300 tabular-nums">
                    React {pitHud.lastStopSummary.reactionSec.toFixed(2)}s
                  </span>
                </div>
              )}

              {pitHud.lastStopSummary && pitHud.stage === 'none' && (
                <div className="bg-[#0B0D11]/95 border border-emerald-400/70 rounded-lg px-4 py-2 flex items-center gap-3 shadow-2xl">
                  <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                    {pitHud.lastStopSummary.grade} STOP
                  </span>
                  <span className="font-mono text-base font-bold text-white tabular-nums">
                    {pitHud.lastStopSummary.totalSec.toFixed(2)}s
                  </span>
                  <span className="font-mono text-[10px] text-slate-300 tabular-nums">
                    React {pitHud.lastStopSummary.reactionSec.toFixed(2)}s
                  </span>
                </div>
              )}

              {pitHud.stage !== 'none' && (
                <div className="pointer-events-auto w-[460px] max-w-[92vw] bg-[#0B0D11]/95 border border-white/20 rounded-xl px-4 py-3 shadow-2xl space-y-2.5">
                  <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-display text-sm font-bold text-white uppercase tracking-wide">
                          {telemetry.playerTeamShortName} Pit Box
                        </span>
                        {pitHud.repairQueued && (
                          <span className="bg-amber-500/20 border border-amber-400/50 text-amber-300 font-mono text-[9px] font-bold px-1.5 py-0.5 rounded uppercase">
                            Wing Repair
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-[10px] text-slate-300 tracking-wider mt-0.5">
                        {stageLabel}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono text-xl font-bold text-white tabular-nums leading-none">
                        {pitHud.stage === 'entry' || pitHud.stage === 'exit'
                          ? `${Math.round(telemetry.speedKmh)} KM/H`
                          : `${pitHud.elapsedSec.toFixed(2)}s`}
                      </div>
                      <div className="font-mono text-[10px] text-slate-400 tabular-nums mt-0.5">
                        {pitHud.stage === 'box'
                          ? `Est ${pitHud.estimatedTotalSec.toFixed(2)}s`
                          : pitHud.stage === 'ready_release'
                            ? `Auto in ${pitHud.releaseWindowRemainingSec.toFixed(1)}s`
                            : 'Limiter 80 KM/H'}
                      </div>
                    </div>
                  </div>

                  {(pitHud.stage === 'box' || pitHud.stage === 'ready_release') && (
                    <>
                      <div className="grid grid-cols-4 gap-2">
                        {pitHud.wheels.map((w) => {
                          const statusShort =
                            w.status === 'locked'
                              ? 'LOCK'
                              : w.status === 'mounting'
                                ? 'FIT'
                                : w.status === 'removing'
                                  ? 'OFF'
                                  : 'WAIT';
                          const barColor =
                            w.status === 'locked'
                              ? 'bg-emerald-400'
                              : w.status === 'mounting'
                                ? 'bg-amber-400'
                                : w.status === 'removing'
                                  ? 'bg-[#E10600]'
                                  : 'bg-slate-700';
                          const textColor =
                            w.status === 'locked'
                              ? 'text-emerald-300'
                              : w.status === 'mounting'
                                ? 'text-amber-300'
                                : w.status === 'removing'
                                  ? 'text-red-300'
                                  : 'text-slate-400';
                          return (
                            <div
                              key={w.id}
                              className="bg-[#131720] border border-white/10 rounded-lg px-2 py-1.5"
                            >
                              <div className="flex items-center justify-between text-[10px] font-mono">
                                <span className="font-bold text-white">{w.id}</span>
                                <span className={`font-bold ${textColor}`}>{statusShort}</span>
                              </div>
                              <div className="h-1.5 bg-slate-800 rounded mt-1 overflow-hidden">
                                <div
                                  className={`h-full transition-all duration-75 ${barColor}`}
                                  style={{ width: `${Math.round(w.progress01 * 100)}%` }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <div className="flex items-center justify-between gap-2 bg-[#131720] border border-white/10 rounded-lg px-2.5 py-2">
                        <div className="flex items-center gap-2">
                          <div className="flex items-center gap-1">
                            <span
                              className={`w-3 h-3 rounded-full border ${
                                pitHud.gantryState === 'red'
                                  ? 'bg-red-500 border-red-200'
                                  : 'bg-red-950/60 border-white/10'
                              }`}
                            />
                            <span
                              className={`w-3 h-3 rounded-full border ${
                                pitHud.gantryState === 'amber'
                                  ? 'bg-amber-400 border-amber-100'
                                  : 'bg-amber-950/60 border-white/10'
                              }`}
                            />
                            <span
                              className={`w-3 h-3 rounded-full border ${
                                pitHud.gantryState === 'green'
                                  ? 'bg-emerald-400 border-emerald-100'
                                  : 'bg-emerald-950/60 border-white/10'
                              }`}
                            />
                          </div>
                          <span
                            className={`font-mono text-[10px] font-bold tracking-wider ${
                              pitHud.earlyHoldWarning
                                ? 'text-red-300'
                                : pitHud.gantryState === 'green'
                                  ? 'text-emerald-300'
                                  : pitHud.gantryState === 'amber'
                                    ? 'text-amber-300'
                                    : 'text-slate-200'
                            }`}
                          >
                            {pitHud.earlyHoldWarning ? 'WHEEL GUN ACTIVE · HOLD' : gantryLabel}
                          </span>
                        </div>

                        <button
                          onClick={() => engineRef.current?.triggerPitRelease()}
                          className={`px-3.5 py-1.5 rounded font-mono text-xs font-bold uppercase tracking-wide cursor-pointer transition-colors ${
                            pitHud.stage === 'ready_release'
                              ? 'bg-emerald-500 text-black hover:bg-emerald-400'
                              : 'bg-slate-800 border border-white/15 text-slate-300 hover:bg-slate-700'
                          }`}
                        >
                          {pitHud.stage === 'ready_release' ? 'Release (Space)' : 'Hold Car'}
                        </button>
                      </div>
                    </>
                  )}

                  {(pitHud.stage === 'entry' || pitHud.stage === 'box') && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-slate-300">
                        <span>Next Compound (Keys 1–5)</span>
                        <button
                          onClick={handlePitRepairToggle}
                          className={`px-2 py-0.5 rounded border text-[9px] font-bold cursor-pointer ${
                            telemetry.repairInPit
                              ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                              : 'bg-[#131720] border-white/15 text-slate-400'
                          }`}
                        >
                          Repair: {telemetry.repairInPit ? 'ON' : 'OFF'}
                        </button>
                      </div>
                      <div className="grid grid-cols-5 gap-1.5">
                        {(Object.keys(TIRE_COMPOUND_SPECS) as TireCompound[]).map((comp, idx) => {
                          const spec = TIRE_COMPOUND_SPECS[comp];
                          const active = telemetry.nextPitCompound === comp;
                          return (
                            <button
                              key={comp}
                              onClick={() => handlePitCompoundSelect(comp)}
                              className={`px-2 py-1 rounded border text-center cursor-pointer transition-colors ${
                                active
                                  ? 'bg-[#1B202C] border-white text-white'
                                  : 'bg-[#131720] border-white/10 text-slate-300 hover:border-white/35'
                              }`}
                            >
                              <div className="flex items-center justify-center gap-1">
                                <span
                                  className="w-2 h-2 rounded-full inline-block"
                                  style={{ backgroundColor: spec.color }}
                                />
                                <span className="font-mono text-[11px] font-bold">{spec.short}</span>
                              </div>
                              <div className="font-mono text-[8px] text-slate-400">Key {idx + 1}</div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })()}

      {/* Isolated Mobile Landscape HUD & Multi-Touch Driving Controls */}
      {deviceMode.isTouchDevice && (
        <MobileRaceOverlay
          engineRef={engineRef}
          telemetry={telemetry}
          isPortrait={deviceMode.isPortrait}
          touchControlsActive={deviceMode.touchControlsActive}
          steerMode={mobileSteerMode}
          isTestDrive={isTestDrive}
          isFullscreen={isFullscreen}
          fullscreenSupported={fullscreenSupported}
          showLeaderboard={showLeaderboard}
          paused={paused}
          inActivePlay={
            !replayActive &&
            !finishSummary &&
            !dnfSummary &&
            !showPostRaceAnalytics &&
            (!telemetry ||
              (telemetry.podiumCeremonyMode === 'none' &&
                telemetry.racePhase !== 'finished' &&
                telemetry.racePhase !== 'dnf'))
          }
          onToggleFullscreen={toggleFullscreen}
          onToggleLeaderboard={() => setShowLeaderboard((v) => !v)}
          onTogglePitPanel={() => setShowPitPanel((v) => !v)}
          onTogglePause={togglePause}
          onCycleCamera={handleSelectCamera}
        />
      )}

      {/* Compact Mobile-Only Multiplayer Mic / Reconnect / Chat Quick Toggle */}
      {deviceMode.isTouchDevice &&
        isMultiplayer &&
        !paused &&
        !showPitPanel &&
        !showMpClassification &&
        !showPostRaceAnalytics && (
          <div className="absolute top-14 right-2.5 z-20 flex items-center gap-1.5">
            <button
              type="button"
              disabled={voice.localMicPending}
              onClick={() => void voiceMesh.toggleMic()}
              aria-label={voice.localMicActive ? 'Mute Microphone' : 'Unmute Microphone'}
              className={`p-2 rounded-lg border cursor-pointer ${
                voice.localMicPending
                  ? 'bg-[#0B0D11]/90 border-amber-400/60 text-amber-300'
                  : voice.localMicActive
                    ? 'bg-emerald-600/25 border-emerald-400/80 text-emerald-300'
                    : 'bg-[#0B0D11]/90 border-red-500/50 text-red-400'
              }`}
            >
              {voice.localMicActive ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              disabled={voice.reconnecting}
              onClick={() => void voiceMesh.reconnectVoice()}
              aria-label="Reconnect Voice Audio"
              className="p-2 rounded-lg bg-[#0B0D11]/90 border border-white/15 text-slate-200 cursor-pointer disabled:opacity-70"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${voice.reconnecting ? 'animate-spin text-cyan-300' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => setChatOpen((v) => !v)}
              aria-label="Toggle Room Chat"
              className={`relative p-2 rounded-lg border cursor-pointer ${
                chatOpen
                  ? 'bg-cyan-500/25 border-cyan-400 text-cyan-200'
                  : 'bg-[#0B0D11]/90 border-white/15 text-slate-200'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              {!chatOpen && chatUnread > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[15px] h-4 px-1 rounded bg-[#E10600] text-white font-mono text-[9px] font-bold flex items-center justify-center tabular-nums">
                  {chatUnread}
                </span>
              )}
            </button>
          </div>
        )}

      {/* Top-Right (Desktop Only): Camera Mode Switcher, Replay, Pit Toggle, Mute & Pause */}
      {!deviceMode.isTouchDevice && (telemetry?.podiumCeremonyMode === 'none' || isMultiplayer) && !replayActive && (
        <div className="absolute top-4 right-4 z-10 flex items-center gap-2">
          <div className="bg-[#0B0D11]/88 border border-white/12 rounded-lg p-1 flex items-center gap-1">
            <Camera className="w-3.5 h-3.5 text-slate-400 mx-1.5" />
            {(Object.keys(CAMERA_LABELS) as CameraMode[]).map((mode) => (
              <button
                key={mode}
                onClick={() => handleSelectCamera(mode)}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  telemetry?.cameraMode === mode
                    ? 'bg-[#E10600] text-white'
                    : 'text-slate-300 hover:text-white hover:bg-white/5'
                }`}
              >
                {CAMERA_LABELS[mode]}
              </button>
            ))}
          </div>

          {!isMultiplayer && (
            <button
              onClick={() => engineRef.current?.enterReplay()}
              disabled={!replayStatus || replayStatus.durationSec < 0.5}
              className={`px-3 py-2 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                replayStatus && replayStatus.durationSec >= 0.5
                  ? 'bg-[#0B0D11]/88 border-cyan-500/40 text-cyan-200 hover:border-cyan-300 hover:text-white cursor-pointer'
                  : 'bg-[#0B0D11]/60 border-white/10 text-slate-500 cursor-not-allowed'
              }`}
              title="Watch 30s Instant Replay (H)"
            >
              <Film className="w-3.5 h-3.5 text-cyan-400" />
              Replay
              <span className="font-mono text-[10px] text-slate-400">H</span>
            </button>
          )}

          <button
            onClick={() => setShowLeaderboard((v) => !v)}
            className={`px-3 py-2 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
              showLeaderboard
                ? 'bg-[#1B202C] border-cyan-400/70 text-white'
                : 'bg-[#0B0D11]/88 border-white/12 text-slate-200 hover:border-white/30'
            }`}
            title="Live Standings (X)"
          >
            Tower
            <span className="font-mono text-[10px] text-slate-400">X</span>
          </button>

          <button
            onClick={() => engineRef.current?.triggerDriverRadio()}
            className="px-3 py-2 rounded-lg bg-[#0B0D11]/88 border border-white/12 text-slate-200 hover:border-cyan-400/60 hover:text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
            title="Team Radio Check (R)"
          >
            <Radio className="w-3.5 h-3.5 text-cyan-400" />
            Radio
          </button>

          <button
            onClick={() => setShowPitPanel((v) => !v)}
            className={`px-3 py-2 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
              telemetry?.pitRequested || showPitPanel
                ? 'bg-[#E10600] border-[#E10600] text-white'
                : 'bg-[#0B0D11]/88 border-white/12 text-slate-200 hover:border-white/30'
            }`}
          >
            <Wrench className="w-3.5 h-3.5" />
            Pit
          </button>

          {isMultiplayer && (
            <>
              <button
                type="button"
                disabled={voice.localMicPending}
                onClick={(e) => {
                  e.currentTarget.blur();
                  void voiceMesh.toggleMic();
                }}
                className={`p-2 rounded-lg border transition-colors cursor-pointer ${
                  voice.localMicPending
                    ? 'bg-[#0B0D11]/88 border-amber-400/60 text-amber-300'
                    : voice.localMicActive
                      ? voice.localSpeaking
                        ? 'bg-emerald-500/25 border-emerald-400 text-emerald-300 shadow-[0_0_12px_rgba(16,185,129,0.4)]'
                        : 'bg-emerald-600/25 border-emerald-400/80 text-emerald-300 hover:bg-emerald-600/35'
                      : 'bg-[#0B0D11]/88 border-red-500/50 text-red-400 hover:border-red-400 hover:text-red-300'
                }`}
                title={
                  voice.localMicActive
                    ? `Voice Mic Live (${voice.activeMicLabel || 'Default Mic'}) — Press to Mute`
                    : 'Voice Mic Muted — Press to Talk (uses active default mic)'
                }
                aria-label={voice.localMicActive ? 'Mute Microphone' : 'Unmute Microphone'}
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
                onClick={(e) => {
                  e.currentTarget.blur();
                  void voiceMesh.reconnectVoice();
                }}
                className="p-2 rounded-lg bg-[#0B0D11]/88 border border-white/12 text-slate-300 hover:text-cyan-300 hover:border-cyan-400/50 cursor-pointer disabled:opacity-70"
                title={voice.reconnecting ? 'Resetting mic & voice...' : 'Refresh mic & reset voice audio'}
                aria-label="Reconnect Voice Audio"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${voice.reconnecting ? 'animate-spin text-cyan-300' : ''}`} />
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  setChatOpen((v) => !v);
                }}
                className={`relative p-2 rounded-lg border transition-colors cursor-pointer ${
                  chatOpen
                    ? 'bg-cyan-500/25 border-cyan-400 text-cyan-200'
                    : 'bg-[#0B0D11]/88 border-white/12 text-slate-200 hover:text-white'
                }`}
                title="Toggle Temporary Room Chat"
                aria-label="Toggle Room Chat"
              >
                <MessageSquare className="w-4 h-4" />
                {!chatOpen && chatUnread > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 rounded bg-[#E10600] text-white font-mono text-[9px] font-bold flex items-center justify-center tabular-nums">
                    {chatUnread}
                  </span>
                )}
              </button>
            </>
          )}

          <button
            onClick={() => onUpdateAssists({ ...assists, muted: !assists.muted })}
            className="p-2 rounded-lg bg-[#0B0D11]/88 border border-white/12 text-slate-200 hover:text-white cursor-pointer"
            title="Mute / Unmute"
          >
            {assists.muted ? <VolumeX className="w-4 h-4 text-red-400" /> : <Volume2 className="w-4 h-4" />}
          </button>

          {fullscreenSupported && (
            <button
              onClick={toggleFullscreen}
              className="p-2 rounded-lg bg-[#0B0D11]/88 border border-white/12 text-slate-200 hover:text-white hover:border-white/30 cursor-pointer"
              title={isFullscreen ? 'Restore Window Size (F)' : 'Fullscreen (F)'}
            >
              {isFullscreen ? (
                <Minimize2 className="w-4 h-4 text-cyan-400" />
              ) : (
                <Maximize2 className="w-4 h-4" />
              )}
            </button>
          )}

          <button
            onClick={togglePause}
            className="p-2 rounded-lg bg-[#0B0D11]/88 border border-white/12 text-slate-200 hover:text-white cursor-pointer"
            title="Pause (Esc)"
          >
            {paused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
          </button>
        </div>
      )}

      {/* Top-Right Stacked Cards below HUD controls: Achievement Toast, Voice Speakers, Mic Error & Team Radio */}
      {!showPitPanel && (
        (() => {
          const isHudActive = (telemetry?.podiumCeremonyMode ?? 'none') === 'none' || isMultiplayer;
          const activeSpeakers =
            isHudActive && isMultiplayer
              ? (config.multiplayer?.gridOrder ?? [])
                  .filter((g) => {
                    if (!g.isHuman || !g.uid) return false;
                    if (g.uid === localUid) return voice.localSpeaking;
                    return Boolean(voice.peers[g.uid]?.isSpeaking);
                  })
                  .map((g) => g.code)
              : [];
          const hasVoiceUi =
            isHudActive &&
            isMultiplayer &&
            (Boolean(voice.micError) || voice.audioBlocked || activeSpeakers.length > 0);
          const hasRadio = isHudActive && Boolean(telemetry?.activeRadio);

          if (!activeAchievementToast && !hasVoiceUi && !hasRadio && !(isMultiplayer && chatOpen)) {
            return null;
          }

          return (
            <div
              className={`pointer-events-none absolute right-4 z-25 flex flex-col items-end gap-2 ${
                deviceMode.isTouchDevice ? 'top-26' : 'top-16'
              }`}
            >
              {isMultiplayer && (
                <RoomChatDrawer
                  variant="race"
                  localUid={localUid ?? ''}
                  open={chatOpen}
                  onToggle={() => setChatOpen((v) => !v)}
                  onUnreadChange={setChatUnread}
                />
              )}

              {activeAchievementToast && (
                <div className="w-80 bg-[#0B0D11]/95 border border-amber-400/55 rounded-lg px-3.5 py-2.5 shadow-2xl flex items-center gap-3">
                  <AchievementMedallionSvg def={activeAchievementToast} isUnlocked size={38} />
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-mono uppercase tracking-wider text-amber-300 font-semibold">
                      Achievement Unlocked
                    </div>
                    <div className="font-display text-xs font-bold text-white truncate">
                      {activeAchievementToast.title}
                    </div>
                    <div className="text-[11px] text-slate-300 leading-tight truncate">
                      {activeAchievementToast.description}
                    </div>
                  </div>
                </div>
              )}

              {hasVoiceUi && activeSpeakers.length > 0 && (
                <div className="bg-[#0B0D11]/92 border border-emerald-400/50 rounded-md px-2.5 py-1 flex items-center gap-1.5 text-[11px] font-mono text-emerald-300 shadow-lg">
                  <Volume2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{activeSpeakers.join(' · ')}</span>
                </div>
              )}

              {hasVoiceUi && voice.audioBlocked && (
                <button
                  type="button"
                  onClick={() => voiceMesh.resumeAudioPlayback()}
                  className="pointer-events-auto bg-[#0B0D11]/94 border border-amber-400/60 rounded-md px-3 py-1.5 flex items-center gap-2 text-[11px] text-amber-200 shadow-lg cursor-pointer"
                >
                  <Volume2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Tap to enable player voice audio</span>
                </button>
              )}

              {hasVoiceUi && voice.micError && (
                <div className="pointer-events-auto bg-[#0B0D11]/94 border border-red-500/50 rounded-md px-3 py-1.5 flex items-center gap-2 text-[11px] text-red-200 shadow-lg">
                  <span>{voice.micError}</span>
                  <button
                    type="button"
                    onClick={() => voiceMesh.clearError()}
                    className="text-red-300 hover:text-white cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}

              {hasRadio && telemetry?.activeRadio && (
                <div className="w-80 bg-[#0B0D11]/94 border border-white/15 rounded-md px-3.5 py-2.5 shadow-xl">
                  <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider mb-1">
                    <div className="flex items-center gap-1.5 text-white font-semibold">
                      <Radio className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                      <span
                        className="inline-block w-2 h-2 rounded-[2px] shrink-0"
                        style={{ backgroundColor: telemetry.activeRadio.accentColor }}
                      />
                      <span>{telemetry.activeRadio.senderLabel}</span>
                    </div>
                    <span className="text-cyan-400">TEAM RADIO</span>
                  </div>
                  <div className="text-xs text-slate-100 leading-snug">
                    &ldquo;{telemetry.activeRadio.message}&rdquo;
                  </div>
                </div>
              )}
            </div>
          );
        })()
      )}

      {/* Broadcast timing tower is now docked cleanly on the left edge */}

      {/* Pit Stop Strategy Popover */}
      {showPitPanel && telemetry && (
        <div className="absolute top-16 right-4 z-20 w-72 bg-[#131720]/98 border border-white/15 rounded-xl p-4 shadow-2xl space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-bold text-white">Pit Wall Strategy</h3>
            <button
              onClick={() => setShowPitPanel(false)}
              className="text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              Close
            </button>
          </div>
          {telemetry.pitMandatory && telemetry.playerPitStops === 0 && (
            <div className="text-[11px] font-mono text-amber-300 bg-[#0B0D11]/80 border border-amber-500/30 rounded px-2.5 py-1.5">
              Mandatory 1-stop race (or +20s penalty)
            </div>
          )}
          {telemetry.recommendedCompound && (
            <div className="text-[11px] font-mono text-slate-300 flex items-center justify-between border-b border-white/10 pb-2">
              <span>Engineer Call</span>
              <span
                className="font-semibold"
                style={{ color: TIRE_COMPOUND_SPECS[telemetry.recommendedCompound].color }}
              >
                {TIRE_COMPOUND_SPECS[telemetry.recommendedCompound].label}
              </span>
            </div>
          )}
          <div className="text-xs text-slate-400 flex items-center justify-between">
            <span>Next Pit Tire Compound:</span>
            <span className="font-mono text-[10px] text-slate-400">Keys 1–5 / T · D-Dn</span>
          </div>
          <div className="grid grid-cols-5 gap-1.5">
            {(Object.keys(TIRE_COMPOUND_SPECS) as TireCompound[]).map((comp, idx) => {
              const spec = TIRE_COMPOUND_SPECS[comp];
              const active = telemetry.nextPitCompound === comp;
              const isRec = telemetry.recommendedCompound === comp;
              return (
                <button
                  key={comp}
                  onClick={() => handlePitCompoundSelect(comp)}
                  className={`py-2 rounded border text-center cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#1B202C] border-white text-white'
                      : isRec
                        ? 'bg-[#0B0D11] border-cyan-400/70 text-slate-200 hover:border-white'
                        : 'bg-[#0B0D11] border-white/10 text-slate-300 hover:border-white/30'
                  }`}
                >
                  <div
                    className="w-3 h-3 rounded-full mx-auto mb-1"
                    style={{ backgroundColor: spec.color }}
                  />
                  <div className="font-mono text-xs font-bold">{spec.short}</div>
                  <div className={`font-mono text-[9px] ${isRec ? 'text-cyan-300' : 'text-slate-400'}`}>
                    {isRec ? 'REC' : idx + 1}
                  </div>
                </button>
              );
            })}
          </div>

          <button
            onClick={handlePitRepairToggle}
            className={`w-full py-2 px-3 rounded-md border text-xs font-medium flex items-center justify-between cursor-pointer ${
              telemetry.repairInPit
                ? 'bg-[#1B202C] border-emerald-500/60 text-white'
                : 'bg-[#0B0D11] border-white/10 text-slate-400'
            }`}
          >
            <span>Repair Wings & Floor (+2.1s)</span>
            <span className="font-mono">{telemetry.repairInPit ? 'ON' : 'OFF'}</span>
          </button>

          <button
            onClick={() => {
              if (telemetry.pitRequested) {
                engineRef.current?.cancelPitStop();
              } else {
                engineRef.current?.requestPitStop(telemetry.nextPitCompound, telemetry.repairInPit);
              }
              setShowPitPanel(false);
            }}
            className="w-full py-2 rounded-md bg-[#E10600] hover:bg-[#c50500] text-white text-xs font-semibold uppercase tracking-wide cursor-pointer"
          >
            {telemetry.pitRequested ? 'Cancel Pit Call' : 'Confirm Box This Lap'}
          </button>
        </div>
      )}

      {/* Bottom-Left (Desktop Only): Minimap + Live 5-Zone Damage Schematic + Tires */}
      {!deviceMode.isTouchDevice &&
        telemetry &&
        telemetry.podiumCeremonyMode === 'none' &&
        telemetry.racePhase !== 'dnf' &&
        !replayActive && (
        <div className="pointer-events-none absolute bottom-4 left-4 z-10 flex items-end gap-3">
          {/* Track Minimap with Pit Lane Loop, Entry Gate & Team Pit Box */}
          <div className="bg-[#0B0D11]/88 border border-white/12 rounded-lg p-2">
            <svg width={minimapTransform.size} height={minimapTransform.size}>
              <path
                d={minimapTransform.pathD}
                fill="none"
                stroke="#475569"
                strokeWidth="4"
                strokeLinejoin="round"
              />
              {minimapTransform.sfLine && (
                <line
                  x1={minimapTransform.sfLine.x1}
                  y1={minimapTransform.sfLine.y1}
                  x2={minimapTransform.sfLine.x2}
                  y2={minimapTransform.sfLine.y2}
                  stroke="#FFFFFF"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
              )}
              {minimapTransform.pitPathD && (
                <path
                  d={minimapTransform.pitPathD}
                  fill="none"
                  stroke="#22D3EE"
                  strokeWidth="2.8"
                  strokeDasharray="4 2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}
              {minimapPit && (
                <>
                  <circle
                    cx={minimapPit.pitEntry.x * minimapTransform.scale + minimapTransform.offsetX}
                    cy={minimapPit.pitEntry.z * minimapTransform.scale + minimapTransform.offsetY}
                    r={4.2}
                    fill="#10B981"
                    stroke="#0B0D11"
                    strokeWidth={1.2}
                  />
                  {(() => {
                    const bx =
                      minimapPit.pitBox.x * minimapTransform.scale + minimapTransform.offsetX;
                    const by =
                      minimapPit.pitBox.z * minimapTransform.scale + minimapTransform.offsetY;
                    return (
                      <g>
                        <rect
                          x={bx - 5}
                          y={by - 5}
                          width={10}
                          height={10}
                          rx={2}
                          fill="#FACC15"
                          stroke="#0B0D11"
                          strokeWidth={1.2}
                        />
                        <text
                          x={bx}
                          y={by + 0.5}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fontSize="7.5"
                          fontWeight="800"
                          fill="#0B0D11"
                        >
                          P
                        </text>
                      </g>
                    );
                  })()}
                </>
              )}
              {telemetry.minimapCars.map((c) => {
                const cx = c.x * minimapTransform.scale + minimapTransform.offsetX;
                const cy = c.z * minimapTransform.scale + minimapTransform.offsetY;
                return (
                  <circle
                    key={c.id}
                    cx={cx}
                    cy={cy}
                    r={c.isPlayer ? 4.8 : 2.8}
                    fill={c.isPlayer ? '#E10600' : c.color}
                    stroke="#ffffff"
                    strokeWidth={c.isPlayer ? 1.5 : 0.6}
                  />
                );
              })}
            </svg>
            <div className="flex items-center justify-between text-[9px] font-mono pt-1 px-0.5 text-slate-400">
              <span className="text-emerald-400">● Pit Entry</span>
              <span className="text-amber-300">■ P Pit Box</span>
            </div>
          </div>

          {/* Car Damage & Tire Wear Telemetry */}
          <div className="bg-[#090B10]/94 border border-[#D4AF37]/25 border-b-2 border-b-[#D4AF37]/45 rounded-lg p-3 flex items-center gap-4 shadow-[0_10px_28px_rgba(0,0,0,0.58)]">
            {/* SVG F1 Damage Schematic */}
            <div className="flex flex-col items-center">
              <svg width="64" height="96" viewBox="0 0 64 96" aria-label="Car Damage Schematic">
                {/* Front Wing Left & Right */}
                <rect
                  x="6"
                  y="6"
                  width="24"
                  height="8"
                  rx="2"
                  fill={damageColor(telemetry.damage.frontWingLeft)}
                />
                <rect
                  x="34"
                  y="6"
                  width="24"
                  height="8"
                  rx="2"
                  fill={damageColor(telemetry.damage.frontWingRight)}
                />
                {/* Nose & Suspension */}
                <rect
                  x="27"
                  y="14"
                  width="10"
                  height="22"
                  rx="2"
                  fill={damageColor(telemetry.damage.suspension)}
                />
                {/* Floor & Sidepods */}
                <rect
                  x="16"
                  y="36"
                  width="32"
                  height="28"
                  rx="4"
                  fill={damageColor(telemetry.damage.floor)}
                />
                {/* Power Unit */}
                <rect
                  x="24"
                  y="44"
                  width="16"
                  height="24"
                  rx="3"
                  fill={damageColor(telemetry.damage.powerUnit)}
                />
                {/* Rear Wing */}
                <rect
                  x="14"
                  y="78"
                  width="36"
                  height="10"
                  rx="2"
                  fill={damageColor(telemetry.damage.rearWing)}
                />
              </svg>
              <span
                className={`text-[10px] font-mono font-semibold ${
                  telemetry.playerRetired ? 'text-red-400' : 'text-slate-400'
                }`}
              >
                {telemetry.playerRetired ? 'DNF' : 'DAMAGE'}
              </span>
            </div>

            {/* Numeric Health + Tire Compound */}
            <div className="space-y-1.5 text-[11px] font-mono tabular-nums min-w-[120px]">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">FW L/R</span>
                <span className="text-white">
                  {Math.round(telemetry.damage.frontWingLeft)}/{Math.round(telemetry.damage.frontWingRight)}%
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">RW / FLR</span>
                <span className="text-white">
                  {Math.round(telemetry.damage.rearWing)}/{Math.round(telemetry.damage.floor)}%
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">PU / SUSP</span>
                <span className="text-white">
                  {Math.round(telemetry.damage.powerUnit)}/{Math.round(telemetry.damage.suspension)}%
                </span>
              </div>
              <div className="h-px bg-[#D4AF37]/20 my-1" />
              <div className="flex items-center justify-between gap-2">
                <span
                  className="font-bold"
                  style={{ color: TIRE_COMPOUND_SPECS[telemetry.tires.compound].color }}
                >
                  {TIRE_COMPOUND_SPECS[telemetry.tires.compound].short} TIRE
                </span>
                <span
                  className={
                    telemetry.tireThermalState === 'optimal'
                      ? 'text-[#D4AF37] font-bold'
                      : telemetry.tireThermalState === 'blister' || telemetry.tireConditionWarning === 'overheating'
                        ? 'text-red-400 font-bold'
                        : telemetry.tireConditionWarning === 'aquaplaning'
                          ? 'text-cyan-300 font-bold'
                          : telemetry.tireThermalState === 'cold'
                            ? 'text-sky-300'
                            : 'text-white'
                  }
                >
                  {Math.round(100 - telemetry.tires.wear)}% · {Math.round(telemetry.tires.temp)}°C
                </span>
              </div>
              {(() => {
                const state = telemetry.tireThermalState ?? 'warming';
                const optTemp = TIRE_COMPOUND_SPECS[telemetry.tires.compound].optimalTemp;
                const fillPct = Math.max(8, Math.min(100, ((telemetry.tires.temp - (optTemp - 32)) / 56) * 100));
                const barColor =
                  state === 'optimal'
                    ? 'bg-gradient-to-r from-[#D4AF37] to-[#f6de86]'
                    : state === 'warming'
                      ? 'bg-emerald-400'
                      : state === 'hot'
                        ? 'bg-amber-400'
                        : state === 'blister'
                          ? 'bg-[#E10600]'
                          : 'bg-sky-400';
                const bonus = telemetry.tireGripBonusPct ?? 0;
                const label =
                  state === 'optimal'
                    ? `PEAK GRIP ${bonus >= 0 ? `+${bonus}%` : `${bonus}%`}`
                    : state === 'warming'
                      ? `WARMING ${bonus >= 0 ? `+${bonus}%` : `${bonus}%`}`
                      : state === 'hot'
                        ? `HOT ${bonus}%`
                        : state === 'blister'
                          ? `BLISTER ${bonus}%`
                          : `COLD ${bonus}%`;
                return (
                  <div className="space-y-1 pt-0.5">
                    <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden relative">
                      <div className="absolute top-0 bottom-0 left-[46%] w-[27%] border-x border-[#D4AF37]/50 pointer-events-none" />
                      <div className={`h-full transition-all duration-150 ${barColor}`} style={{ width: `${fillPct}%` }} />
                    </div>
                    <div
                      className={`text-[9.5px] font-bold tracking-[0.12em] uppercase flex items-center justify-between ${
                        telemetry.tireConditionWarning === 'aquaplaning'
                          ? 'text-cyan-300'
                          : state === 'optimal'
                            ? 'text-[#D4AF37]'
                            : state === 'blister'
                              ? 'text-red-400'
                              : state === 'hot'
                                ? 'text-amber-300'
                                : state === 'cold'
                                  ? 'text-sky-300'
                                  : 'text-emerald-300'
                      }`}
                    >
                      <span>{telemetry.tireConditionWarning === 'aquaplaning' ? 'AQUAPLANING RISK' : label}</span>
                      <span className="text-[8.5px] text-slate-500">OPT {optTemp}°</span>
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Bottom-Right (Desktop Only): RPM LED Shift Bar, Gear, Speedometer, ERS & Input Bars */}
      {!deviceMode.isTouchDevice &&
        telemetry &&
        telemetry.podiumCeremonyMode === 'none' &&
        telemetry.racePhase !== 'dnf' &&
        !replayActive && (
        <div className="pointer-events-none absolute bottom-4 right-4 z-10 bg-[#090B10]/94 border border-[#D4AF37]/30 border-t-2 border-t-[#E10600]/90 rounded-xl px-5 py-3.5 w-80 space-y-2.5 shadow-[0_14px_36px_rgba(0,0,0,0.65)]">
          {/* 15-LED Shift Light Bar */}
          <div className="flex items-center gap-1">
            {Array.from({ length: 15 }).map((_, idx) => {
              const lit = idx < litLeds;
              const bg = !lit
                ? 'bg-slate-800/80'
                : idx < 5
                  ? 'bg-[#D4AF37]'
                  : idx < 10
                    ? 'bg-[#E10600]'
                    : 'bg-cyan-300 shadow-[0_0_8px_rgba(103,232,249,0.75)]';
              return <div key={idx} className={`flex-1 h-2 rounded-xs ${bg}`} />;
            })}
          </div>

          <div className="flex items-baseline justify-between">
            <div className="flex items-baseline gap-2">
              <span className="font-display text-5xl font-bold text-[#D4AF37] leading-none tabular-nums drop-shadow-[0_0_12px_rgba(212,175,55,0.28)]">
                {gearLabel}
              </span>
              <span className="text-[11px] font-mono text-slate-400 tracking-wider">
                {assists.autoGearbox ? 'AUTO' : 'MAN'}
              </span>
            </div>

            <div className="text-right">
              <div className="font-mono text-4xl font-bold text-white leading-none tabular-nums">
                {telemetry.speedKmh}
              </div>
              <div className="text-[10px] font-mono text-[#D4AF37]/85 tracking-[0.12em]">
                KM/H · {telemetry.rpm.toLocaleString()} RPM
              </div>
            </div>
          </div>

          {/* ERS Battery + Throttle/Brake Bars */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums">
              <span className={telemetry.ersActive ? 'text-[#D4AF37] font-bold' : 'text-slate-400'}>
                ERS
              </span>
              <div className="flex-1 h-2 bg-white/10 rounded overflow-hidden">
                <div
                  className={
                    telemetry.ersActive
                      ? 'h-full bg-gradient-to-r from-[#D4AF37] to-[#fff0b0] transition-all'
                      : 'h-full bg-cyan-400 transition-all'
                  }
                  style={{ width: `${telemetry.ersBattery}%` }}
                />
              </div>
              <span className="text-white w-9 text-right">{telemetry.ersBattery}%</span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="h-1.5 bg-slate-800 rounded overflow-hidden">
                <div
                  className="h-full bg-[#E10600]"
                  style={{ width: `${telemetry.brake * 100}%` }}
                />
              </div>
              <div className="h-1.5 bg-slate-800 rounded overflow-hidden">
                <div
                  className="h-full bg-emerald-400"
                  style={{ width: `${telemetry.throttle * 100}%` }}
                />
              </div>
            </div>

            <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 tabular-nums">
              <span>
                G: {telemetry.gForceLat >= 0 ? '+' : ''}
                {telemetry.gForceLat.toFixed(1)} Lat
              </span>
              <span className="flex items-center gap-1">
                {telemetry.gamepadConnected && <Gamepad2 className="w-3 h-3 text-cyan-400" />}
                {telemetry.gamepadConnected
                  ? 'PAD · A Cam · X Tower · D-Dn Tire'
                  : assists.autoGearbox
                    ? 'KEY · X Tower · 1-5 Tire · P Pit'
                    : 'KEY · X Tower · G/Q Shift · P Pit'}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* 30-Second Instant Replay Broadcast Director Dock */}
      {replayActive && replayStatus && (
        <div className="absolute inset-x-0 bottom-5 z-30 flex justify-center px-4">
          <div className="w-full max-w-4xl bg-[#0B0D11]/94 border border-cyan-500/45 rounded-xl px-5 py-3.5 shadow-2xl space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="px-2 py-0.5 rounded bg-[#E10600] text-white font-mono text-[10px] font-bold uppercase tracking-wider">
                  Instant Replay
                </span>
                <span className="font-mono text-xs text-cyan-300 tabular-nums font-semibold">
                  -{(replayStatus.durationSec - replayStatus.cursorSec).toFixed(1)}s /{' '}
                  {replayStatus.durationSec.toFixed(1)}s
                </span>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  (Race {replayStatus.replayRaceTimeSec.toFixed(1)}s)
                </span>
              </div>

              {replayStatus.highlights.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {replayStatus.highlights.map((hl) => (
                    <button
                      key={hl.id}
                      type="button"
                      onClick={() => engineRef.current?.jumpToReplayHighlight(hl.id)}
                      className={`px-2 py-1 rounded border text-[10px] font-mono cursor-pointer transition-colors ${
                        hl.kind === 'incident'
                          ? 'bg-red-950/60 border-red-500/45 text-red-200 hover:border-red-400'
                          : hl.kind === 'fastest'
                            ? 'bg-purple-950/60 border-purple-400/45 text-purple-200 hover:border-purple-300'
                            : 'bg-cyan-950/60 border-cyan-400/45 text-cyan-200 hover:border-cyan-300'
                      }`}
                    >
                      {hl.label}
                    </button>
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={() => engineRef.current?.exitReplay()}
                className="px-3.5 py-1.5 rounded-md bg-[#E10600] hover:bg-[#c50500] text-white text-xs font-semibold uppercase tracking-wide cursor-pointer whitespace-nowrap"
              >
                Exit Replay (H)
              </button>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => engineRef.current?.seekReplay(Math.max(0, replayStatus.cursorSec - 5))}
                className="p-1.5 rounded bg-[#1B202C] hover:bg-[#252c3b] border border-white/15 text-slate-200 cursor-pointer"
                title="Rewind 5s"
              >
                <Rewind className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.setReplayPlaying(!replayStatus.playing)}
                className="p-1.5 rounded bg-[#E10600] hover:bg-[#c50500] text-white cursor-pointer"
                title={replayStatus.playing ? 'Pause Replay' : 'Play Replay'}
              >
                {replayStatus.playing ? (
                  <Pause className="w-3.5 h-3.5" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() =>
                  engineRef.current?.seekReplay(
                    Math.min(replayStatus.durationSec, replayStatus.cursorSec + 5)
                  )
                }
                className="p-1.5 rounded bg-[#1B202C] hover:bg-[#252c3b] border border-white/15 text-slate-200 cursor-pointer"
                title="Forward 5s"
              >
                <FastForward className="w-3.5 h-3.5" />
              </button>

              <input
                type="range"
                min={0}
                max={Math.max(0.1, replayStatus.durationSec)}
                step={0.05}
                value={replayStatus.cursorSec}
                onChange={(e) => engineRef.current?.seekReplay(Number(e.target.value))}
                className="flex-1 accent-cyan-400 cursor-pointer"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
              <div className="flex items-center gap-1 bg-[#131720] border border-white/12 rounded p-0.5">
                {([0.25, 0.5, 1, 2] as const).map((spd) => (
                  <button
                    key={spd}
                    type="button"
                    onClick={() => engineRef.current?.setReplaySpeed(spd)}
                    className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${
                      replayStatus.speed === spd
                        ? 'bg-cyan-500 text-black font-bold'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {spd}x
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 bg-[#131720] border border-white/12 rounded p-0.5">
                {(
                  [
                    { id: 'tv', label: 'TV Cam' },
                    { id: 'helicopter', label: 'Helicopter' },
                    { id: 'chase', label: 'Chase' },
                    { id: 'cockpit', label: 'Cockpit' },
                  ] as const
                ).map((cam) => (
                  <button
                    key={cam.id}
                    type="button"
                    onClick={() => engineRef.current?.setReplayCamMode(cam.id)}
                    className={`px-2.5 py-0.5 rounded cursor-pointer transition-colors ${
                      replayStatus.camMode === cam.id
                        ? 'bg-[#E10600] text-white font-semibold'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {cam.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Pause Overlay */}
      {paused && !finishSummary && !dnfSummary && !replayActive && (
        <div className="absolute inset-0 z-30 bg-[#0B0D11]/85 flex items-center justify-center p-6">
          <div className="w-full max-w-md bg-[#131720] border border-white/15 rounded-xl p-6 space-y-4">
            <h2 className="font-display text-2xl font-bold text-white">
              {isTestDrive ? 'Test Drive Paused' : 'Race Paused'}
            </h2>
            <p className="text-xs text-slate-400">
              {circuit.name} · {isTestDrive ? 'Team Admin Engineering Test' : `${config.laps} Laps`}
            </p>

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              {(
                [
                  { key: 'autoGearbox', label: 'Auto Gearbox' },
                  { key: 'tractionControl', label: 'Traction Control' },
                  { key: 'abs', label: 'ABS Brakes' },
                  { key: 'racingLine', label: 'Racing Line' },
                  { key: 'keyboardAssist', label: 'Keyboard Assist' },
                ] as const
              ).map((item) => (
                <button
                  key={item.key}
                  onClick={() => onUpdateAssists({ ...assists, [item.key]: !assists[item.key] })}
                  className={`py-2 px-3 rounded border text-left cursor-pointer ${
                    assists[item.key]
                      ? 'bg-[#1B202C] border-emerald-500/60 text-white'
                      : 'bg-[#0B0D11] border-white/10 text-slate-400'
                  }`}
                >
                  {item.label}: {assists[item.key] ? 'ON' : 'OFF'}
                </button>
              ))}
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Graphics Quality
              </div>
              <div className="grid grid-cols-4 gap-2 text-xs">
                {(['auto', 'high', 'medium', 'low'] as const).map((preset) => (
                  <button
                    key={preset}
                    onClick={() => onUpdateAssists({ ...assists, graphicsQuality: preset })}
                    className={`py-1.5 px-2 rounded border capitalize cursor-pointer font-semibold ${
                      assists.graphicsQuality === preset
                        ? 'bg-[#1B202C] border-[#E10600] text-white'
                        : 'bg-[#0B0D11] border-white/10 text-slate-400 hover:text-white'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            {deviceMode.isTouchDevice && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Touch Steering Style
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  {(['buttons', 'joystick'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => handleSetMobileSteerMode(mode)}
                      className={`py-2 px-3 rounded border capitalize cursor-pointer font-semibold ${
                        mobileSteerMode === mode
                          ? 'bg-[#1B202C] border-[#E10600] text-white'
                          : 'bg-[#0B0D11] border-white/10 text-slate-400 hover:text-white'
                      }`}
                    >
                      {mode === 'buttons' ? 'Left / Right Buttons' : 'Thumb Joystick'}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {!isMultiplayer && replayStatus && replayStatus.durationSec >= 0.5 && (
              <button
                onClick={() => {
                  setPaused(false);
                  engineRef.current?.setPaused(false);
                  engineRef.current?.enterReplay();
                }}
                className="w-full py-2 px-3 bg-[#1B202C] hover:bg-[#252c3b] border border-cyan-500/45 text-cyan-200 text-xs font-semibold uppercase rounded-md cursor-pointer flex items-center justify-center gap-2"
              >
                <Film className="w-3.5 h-3.5" />
                Watch 30s Instant Replay
              </button>
            )}

            <div className="flex items-center gap-3 pt-2">
              <button
                onClick={togglePause}
                className="flex-1 py-2.5 bg-[#E10600] hover:bg-[#c50500] text-white text-xs font-semibold uppercase rounded-md cursor-pointer"
              >
                {isTestDrive ? 'Resume Test' : 'Resume Race'}
              </button>
              {!isMultiplayer && (
                <button
                  onClick={onRestartRace}
                  className="py-2.5 px-4 bg-[#1B202C] hover:bg-[#252c3b] border border-white/15 text-slate-200 text-xs font-semibold uppercase rounded-md cursor-pointer"
                >
                  Restart
                </button>
              )}
              <button
                onClick={isMultiplayer ? (onReturnToMultiplayerRoom ?? onExitToPaddock) : onExitToPaddock}
                className="py-2.5 px-4 bg-[#1B202C] hover:bg-[#252c3b] border border-white/15 text-slate-200 text-xs font-semibold uppercase rounded-md cursor-pointer whitespace-nowrap"
              >
                {isMultiplayer ? 'Room Lobby' : isTestDrive ? 'Team Admin Garage' : 'Paddock'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Terminal Crash / DNF Retirement + Live Grid Spectator Dock */}
      {dnfSummary &&
        !finishSummary &&
        !showDnfClassification &&
        !showPostRaceAnalytics && (
        <div className="absolute inset-x-0 bottom-4 z-30 flex justify-center px-4">
          <div className="w-full max-w-5xl bg-[#0B0D11]/95 border border-red-500/50 rounded-xl px-5 py-3.5 shadow-2xl space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="w-10 h-10 rounded-lg bg-red-500/15 border border-red-500/40 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5 text-red-400" />
                </div>
                <div>
                  <div className="text-[11px] text-red-400 font-mono uppercase tracking-wider font-semibold">
                    DNF · Retired From Race
                  </div>
                  <div className="font-display text-lg font-bold text-white">
                    {dnfSummary.dnfReason ?? 'Terminal Crash Damage'} · Lap {dnfSummary.lap}/{dnfSummary.totalLaps}
                  </div>
                </div>
              </div>

              {/* Spectate Any Car On Grid (Left / Right Arrow Keys) */}
              {telemetry?.spectateTarget && (
                <div className="flex items-center gap-2 bg-[#131720] border border-white/12 rounded-lg px-2.5 py-1.5">
                  <button
                    type="button"
                    disabled={!isDnfSpectateUnlocked}
                    onClick={() => engineRef.current?.cycleSpectateTarget(-1)}
                    className={`p-1.5 rounded bg-[#1B202C] border border-white/10 text-white ${
                      isDnfSpectateUnlocked
                        ? 'hover:bg-[#252c3b] cursor-pointer'
                        : 'opacity-40 cursor-not-allowed'
                    }`}
                    title={
                      isDnfSpectateUnlocked
                        ? 'Previous Car (Left Arrow)'
                        : `Spectate ready in ${dnfSpectateHoldSec.toFixed(1)}s`
                    }
                    aria-label="Previous Car"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>

                  <div className="px-2 min-w-[220px]">
                    <div className="flex items-center gap-2 text-xs">
                      <span
                        className="w-2 h-3 rounded-[2px] shrink-0"
                        style={{ backgroundColor: telemetry.spectateTarget.teamColor }}
                      />
                      <span className="font-mono font-bold text-cyan-300 tabular-nums">
                        P{telemetry.spectateTarget.position}
                      </span>
                      <span className="font-display font-bold text-white truncate">
                        {telemetry.spectateTarget.name}
                      </span>
                      <span className="font-mono text-[10px] text-slate-400">
                        #{telemetry.spectateTarget.number}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-[10.5px] font-mono tabular-nums text-slate-300 mt-0.5">
                      <span>{telemetry.spectateTarget.speedKmh} km/h</span>
                      <span>·</span>
                      <span>
                        G
                        {telemetry.spectateTarget.gear === -1
                          ? 'R'
                          : telemetry.spectateTarget.gear === 0
                            ? 'N'
                            : telemetry.spectateTarget.gear}
                      </span>
                      <span>·</span>
                      <span
                        style={{
                          color: TIRE_COMPOUND_SPECS[telemetry.spectateTarget.compound].color,
                        }}
                      >
                        {TIRE_COMPOUND_SPECS[telemetry.spectateTarget.compound].short}
                      </span>
                      <span>·</span>
                      <span
                        className={
                          telemetry.spectateTarget.retired ? 'text-red-400 font-semibold' : 'text-emerald-400'
                        }
                      >
                        {telemetry.spectateTarget.retired ? 'RETIRED' : `LAP ${telemetry.spectateTarget.lap}`}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={!isDnfSpectateUnlocked}
                    onClick={() => engineRef.current?.cycleSpectateTarget(1)}
                    className={`p-1.5 rounded bg-[#1B202C] border border-white/10 text-white ${
                      isDnfSpectateUnlocked
                        ? 'hover:bg-[#252c3b] cursor-pointer'
                        : 'opacity-40 cursor-not-allowed'
                    }`}
                    title={
                      isDnfSpectateUnlocked
                        ? 'Next Car (Right Arrow)'
                        : `Spectate ready in ${dnfSpectateHoldSec.toFixed(1)}s`
                    }
                    aria-label="Next Car"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => engineRef.current?.cycleCameraMode()}
                    className="px-2.5 py-1.5 rounded bg-[#1B202C] hover:bg-[#252c3b] border border-white/10 text-[11px] font-mono text-slate-200 flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    title="Switch Camera View (C)"
                  >
                    <Camera className="w-3.5 h-3.5 text-cyan-400" />
                    {CAMERA_LABELS[telemetry.cameraMode]}
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                {!isMultiplayer && (
                  <button
                    onClick={onRestartRace}
                    className="px-3.5 py-2 bg-[#E10600] hover:bg-[#c50500] text-white text-xs font-semibold uppercase tracking-wide rounded-md cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Restart
                  </button>
                )}
                <button
                  onClick={() => {
                    commitDnfResultOnce();
                    setShowPostRaceAnalytics(true);
                  }}
                  className="px-3.5 py-2 bg-[#1B202C] hover:bg-[#252c3b] border border-cyan-500/40 text-cyan-200 text-xs font-semibold uppercase tracking-wide rounded-md cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Activity className="w-3.5 h-3.5" />
                  Race Analytics
                </button>
                <button
                  onClick={handleOpenDnfClassification}
                  className="px-3.5 py-2 bg-[#1B202C] hover:bg-[#252c3b] border border-white/15 text-white text-xs font-semibold uppercase tracking-wide rounded-md cursor-pointer whitespace-nowrap"
                >
                  Classification
                </button>
                <button
                  onClick={() => {
                    commitDnfResultOnce();
                    if (isMultiplayer && onReturnToMultiplayerRoom) {
                      onReturnToMultiplayerRoom();
                    } else {
                      handleDnfExitToPaddock();
                    }
                  }}
                  className="px-3.5 py-2 bg-[#131720] hover:bg-[#1B202C] border border-white/15 text-slate-200 text-xs font-semibold uppercase tracking-wide rounded-md cursor-pointer whitespace-nowrap"
                >
                  {isMultiplayer ? 'Return to Room' : 'Paddock'}
                </button>
              </div>
            </div>

            <div className="text-[11px] font-mono text-slate-400 flex items-center justify-between border-t border-white/8 pt-2">
              <span className={!isDnfSpectateUnlocked ? 'text-amber-300 font-semibold' : undefined}>
                {!isDnfSpectateUnlocked
                  ? `Holding camera on your retired car · Spectate controls ready in ${dnfSpectateHoldSec.toFixed(1)}s...`
                  : 'Use Left / Right Arrow keys or click a driver in the Race Tower to switch spectator camera across all cars.'}
              </span>
              <span>Press C to cycle Chase / T-Cam / Cockpit / Nose / TV views</span>
            </div>
          </div>
        </div>
      )}

      {/* Multiplayer Post-Finish / Watch Live Broadcast Spectator Dock (Non-Blocking) */}
      {isMultiplayer &&
        (finishSummary || isSpectateOnly) &&
        !showMpClassification &&
        !showPostRaceAnalytics && (
        <div className="absolute inset-x-0 bottom-4 z-30 flex justify-center px-3 sm:px-6 pointer-events-none">
          <div className="pointer-events-auto w-full max-w-6xl bg-[#0B0D11]/95 border border-cyan-400/40 rounded-xl px-4 py-3 shadow-2xl space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-amber-500/15 border border-amber-400/40 flex items-center justify-center shrink-0">
                  {finishSummary?.position === 1 ? (
                    <Trophy className="w-5 h-5 text-amber-400" />
                  ) : (
                    <Flag className="w-5 h-5 text-cyan-300" />
                  )}
                </div>
                <div>
                  <div
                    className={`text-[11px] font-mono uppercase tracking-wider font-semibold ${
                      isSpectateOnly && !finishSummary ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    {isSpectateOnly && !finishSummary
                      ? 'Watch Live · Broadcast'
                      : `Finished P${finishSummary?.position ?? '-'} · Official`}
                  </div>
                  <div className="text-xs text-slate-300 font-mono">
                    {isSpectateOnly && !finishSummary
                      ? 'Live feed — switch cars or return to Room anytime'
                      : finishSummary?.waitingForFinishers
                        ? 'Other drivers still racing — watching live'
                        : 'All drivers finished — final classification locked'}
                  </div>
                </div>
              </div>

              {telemetry?.spectateTarget && (
                <div className="flex items-center gap-1.5 bg-[#131720] border border-white/12 rounded-lg px-2 py-1">
                  <button
                    type="button"
                    onClick={() => engineRef.current?.cycleSpectateTarget(-1)}
                    className="p-1.5 rounded bg-[#1B202C] hover:bg-[#252c3b] border border-white/10 text-white cursor-pointer"
                    aria-label="Previous Car"
                    title="Previous Car (Left Arrow)"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>

                  <div className="px-2 min-w-[170px] sm:min-w-[210px]">
                    <div className="flex items-center gap-1.5 text-xs">
                      <span
                        className="w-2 h-3 rounded-[2px] shrink-0"
                        style={{ backgroundColor: telemetry.spectateTarget.teamColor }}
                      />
                      <span className="font-mono font-bold text-cyan-300 tabular-nums">
                        P{telemetry.spectateTarget.position}
                      </span>
                      <span className="font-display font-bold text-white truncate">
                        {telemetry.spectateTarget.name}
                      </span>
                      <span className="font-mono text-[10px] text-slate-400">
                        #{telemetry.spectateTarget.number}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[10px] font-mono tabular-nums text-slate-300 mt-0.5">
                      <span>{telemetry.spectateTarget.speedKmh} km/h</span>
                      <span>·</span>
                      <span>
                        G
                        {telemetry.spectateTarget.gear === -1
                          ? 'R'
                          : telemetry.spectateTarget.gear === 0
                            ? 'N'
                            : telemetry.spectateTarget.gear}
                      </span>
                      <span>·</span>
                      <span
                        style={{
                          color: TIRE_COMPOUND_SPECS[telemetry.spectateTarget.compound].color,
                        }}
                      >
                        {TIRE_COMPOUND_SPECS[telemetry.spectateTarget.compound].short}
                      </span>
                      <span>·</span>
                      <span
                        className={
                          telemetry.spectateTarget.retired
                            ? 'text-red-400 font-semibold'
                            : 'text-emerald-400'
                        }
                      >
                        {telemetry.spectateTarget.retired
                          ? 'RETIRED'
                          : `LAP ${telemetry.spectateTarget.lap}/${telemetry.totalLaps}`}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => engineRef.current?.cycleSpectateTarget(1)}
                    className="p-1.5 rounded bg-[#1B202C] hover:bg-[#252c3b] border border-white/10 text-white cursor-pointer"
                    aria-label="Next Car"
                    title="Next Car (Right Arrow)"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => engineRef.current?.cycleCameraMode()}
                    className="px-2 py-1.5 rounded bg-[#1B202C] hover:bg-[#252c3b] border border-white/10 text-[11px] font-mono text-slate-200 flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    title="Switch Camera View (C)"
                  >
                    <Camera className="w-3.5 h-3.5 text-cyan-400" />
                    <span className="hidden sm:inline">{CAMERA_LABELS[telemetry.cameraMode]}</span>
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-1.5">
                {!isSpectateOnly && (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowMpClassification(true)}
                      className="px-3 py-1.5 bg-[#1B202C] hover:bg-[#252c3b] border border-white/15 text-white text-[11px] font-semibold uppercase tracking-wide rounded-md cursor-pointer whitespace-nowrap"
                    >
                      Standings
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowPostRaceAnalytics(true)}
                      className="px-3 py-1.5 bg-[#1B202C] hover:bg-[#252c3b] border border-cyan-500/40 text-cyan-200 text-[11px] font-semibold uppercase tracking-wide rounded-md cursor-pointer flex items-center gap-1 whitespace-nowrap"
                    >
                      <Activity className="w-3.5 h-3.5" />
                      Analytics
                    </button>
                  </>
                )}
                {onReturnToMultiplayerRoom && (
                  <button
                    type="button"
                    onClick={onReturnToMultiplayerRoom}
                    className="px-3 py-1.5 bg-[#1B202C] hover:bg-[#252c3b] border border-white/15 text-slate-100 text-[11px] font-semibold uppercase tracking-wide rounded-md cursor-pointer whitespace-nowrap"
                  >
                    Room
                  </button>
                )}
                <button
                  type="button"
                  onClick={onExitToPaddock}
                  className="px-3.5 py-1.5 bg-[#E10600] hover:bg-[#c50500] text-white text-[11px] font-semibold uppercase tracking-wide rounded-md cursor-pointer whitespace-nowrap"
                >
                  Paddock
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Rolling Cool-Down Lap Cinematic Car Shot Bottom Dock (Single-player) */}
      {!isMultiplayer &&
        finishSummary &&
        finishSummary.podiumCeremonyMode !== 'none' &&
        !showPodiumStandings &&
        !showPostRaceAnalytics && (
        <div className="absolute inset-x-0 bottom-5 z-30 flex justify-center px-6">
          <div className="w-full max-w-5xl bg-[#0B0D11]/92 border border-amber-400/35 rounded-xl px-5 py-4 shadow-2xl space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="w-11 h-11 rounded-lg bg-amber-500/15 border border-amber-400/40 flex items-center justify-center shrink-0">
                  {finishSummary.position === 1 ? (
                    <Trophy className="w-6 h-6 text-amber-400" />
                  ) : (
                    <Award className="w-6 h-6 text-slate-200" />
                  )}
                </div>
                <div>
                  <div className="text-xs text-amber-300 font-mono uppercase tracking-wider">
                    {finishSummary.position === 1
                      ? 'Grand Prix Winner · Rolling Cool-Down Lap'
                      : `Podium P${finishSummary.position} · Rolling Cool-Down Lap`}
                  </div>
                  <div className="font-display text-xl font-bold text-white">
                    {finishSummary.position === 1
                      ? `${circuit.name} Victory Lap`
                      : `${circuit.name} Top 3 Finish`}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums text-xs">
                <div className="text-right mr-2">
                  <div className="text-emerald-400 font-semibold">
                    Best {formatClock(finishSummary.bestLapTime)}
                  </div>
                  <div className="text-slate-400">
                    Penalties +{finishSummary.penaltiesSec}s
                  </div>
                </div>
                <button
                  onClick={() => setShowPostRaceAnalytics(true)}
                  className="px-4 py-2 bg-[#1B202C] hover:bg-[#252c3b] border border-cyan-500/40 text-cyan-200 text-xs font-semibold uppercase tracking-wide rounded-md cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Activity className="w-3.5 h-3.5" />
                  Race Analytics
                </button>
                <button
                  onClick={() => setShowPodiumStandings(true)}
                  className="px-4 py-2 bg-[#1B202C] hover:bg-[#252c3b] border border-white/15 text-white text-xs font-semibold uppercase tracking-wide rounded-md cursor-pointer whitespace-nowrap"
                >
                  Race Classification
                </button>
                <button
                  onClick={isMultiplayer ? (onReturnToMultiplayerRoom ?? onExitToPaddock) : onExitToPaddock}
                  className="px-5 py-2 bg-[#E10600] hover:bg-[#c50500] text-white text-xs font-semibold uppercase tracking-wide rounded-md cursor-pointer whitespace-nowrap"
                >
                  {isMultiplayer ? 'Return to Room' : isTestDrive ? 'Team Admin Garage' : 'Return to Paddock'}
                </button>
              </div>
            </div>

            {/* Cool-Down Lap Camera Director Controls */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2.5 border-t border-white/10 text-xs">
              <div className="flex items-center gap-2 font-mono text-slate-300">
                <Camera className="w-3.5 h-3.5 text-cyan-400" />
                <span>Cool-Down Broadcast Director:</span>
                <span className="text-cyan-300 uppercase font-semibold">
                  {telemetry?.coolDownShotMode ?? 'helicopter'}
                </span>
              </div>
              <div className="flex items-center rounded-md border border-white/15 bg-[#0B0D11] p-0.5 font-mono text-[11px]">
                {(
                  [
                    { id: 'auto', label: 'Auto Cut' },
                    { id: 'helicopter', label: 'Helicopter' },
                    { id: 'trackside', label: 'Trackside Pan' },
                    { id: 'rolling', label: 'Rolling Car' },
                  ] as const
                ).map((cam) => (
                  <button
                    key={cam.id}
                    type="button"
                    onClick={() => {
                      setCoolDownCamMode(cam.id);
                      engineRef.current?.setCoolDownShotMode(cam.id);
                    }}
                    className={`px-2.5 py-1 rounded cursor-pointer transition-colors ${
                      coolDownCamMode === cam.id
                        ? 'bg-[#E10600] text-white font-semibold'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {cam.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Post-Race / DNF Classification Modal */}
      {(() => {
        if (showPostRaceAnalytics) return null;
        const modalSummary =
          finishSummary &&
          (isMultiplayer
            ? showMpClassification
            : finishSummary.podiumCeremonyMode === 'none' || showPodiumStandings)
            ? finishSummary
            : dnfSummary && showDnfClassification
              ? dnfSummary
              : null;
        if (!modalSummary) return null;
        const isDnfModal = modalSummary.playerRetired || modalSummary.racePhase === 'dnf';
        return (
          <div className="absolute inset-0 z-30 bg-[#0B0D11]/88 flex items-center justify-center p-6">
            <div className="w-full max-w-2xl bg-[#131720] border border-white/15 rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs text-slate-400 uppercase tracking-wider">
                    {isDnfModal ? `Retired (DNF) · ${circuit.name}` : `Checkered Flag · ${circuit.name}`}
                  </div>
                  <h2 className="font-display text-2xl font-bold text-white mt-0.5 flex items-center gap-2">
                    {isDnfModal ? (
                      <AlertTriangle className="w-5 h-5 text-red-400" />
                    ) : modalSummary.position === 1 ? (
                      <Trophy className="w-5 h-5 text-amber-400" />
                    ) : (
                      <Flag className="w-5 h-5 text-[#E10600]" />
                    )}
                    {isDnfModal
                      ? `DNF — ${modalSummary.dnfReason ?? 'Retired'}`
                      : isQualifying
                        ? `Qualified P${modalSummary.position}`
                        : `Finished P${modalSummary.position}`}
                  </h2>
                  {isMultiplayer && modalSummary.waitingForFinishers && (
                    <div className="text-xs text-cyan-300 font-mono mt-1">
                      Waiting for other drivers to cross the finish line...
                    </div>
                  )}
                </div>
                <div className="text-right font-mono tabular-nums text-xs">
                  <div className="text-emerald-400 font-semibold">
                    Best Lap: {formatClock(modalSummary.bestLapTime)}
                  </div>
                  {modalSummary.fastestLapDriverCode && !isQualifying && (
                    <div className="text-cyan-300">
                      Fastest Lap: {modalSummary.fastestLapDriverCode} ({formatClock(modalSummary.fastestLapTime)})
                    </div>
                  )}
                  <div className="text-slate-400">
                    Penalties: +{modalSummary.penaltiesSec}s
                    {modalSummary.pitPenaltySec > 0 ? ` (No Pit +${modalSummary.pitPenaltySec}s)` : ''}
                    {(modalSummary.stewardPenaltySec ?? 0) > 0
                      ? ` (Stewards +${modalSummary.stewardPenaltySec}s)`
                      : ''}
                  </div>
                </div>
              </div>

              {isQualifying && modalSummary.qualifyingGrid ? (
                <div className="max-h-72 overflow-y-auto rounded-lg border border-white/10 bg-[#0B0D11]/70">
                  <table className="w-full text-xs">
                    <thead className="bg-[#1B202C] text-slate-400">
                      <tr>
                        <th className="py-2 px-3 text-left">Grid</th>
                        <th className="py-2 px-3 text-left">Driver</th>
                        <th className="py-2 px-3 text-left">Constructor</th>
                        <th className="py-2 px-3 text-right">Quali Lap</th>
                        <th className="py-2 px-3 text-right">Gap</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {modalSummary.qualifyingGrid.map((q) => {
                        const pole = modalSummary.qualifyingGrid?.[0]?.lapTimeSec ?? null;
                        const gap =
                          q.lapTimeSec !== null && pole !== null && q.position > 1
                            ? q.lapTimeSec - pole
                            : null;
                        return (
                          <tr
                            key={q.id}
                            className={
                              q.isPlayer ? 'bg-[#E10600]/20 text-white font-semibold' : 'text-slate-300'
                            }
                          >
                            <td className="py-2 px-3 font-mono tabular-nums">P{q.position}</td>
                            <td className="py-2 px-3">
                              <span className="font-mono text-[11px] text-slate-400 mr-1.5">
                                {q.code}
                              </span>
                              {q.name}
                              {q.position === 1 && (
                                <span className="ml-1.5 text-[9px] font-mono font-bold text-purple-300 uppercase">
                                  Q3 POLE
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3 flex items-center gap-2">
                              <span
                                className="inline-block w-2.5 h-2.5 rounded-sm"
                                style={{ backgroundColor: q.teamColor }}
                              />
                              {q.teamName}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums">
                              {formatClock(q.lapTimeSec)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums">
                              {q.position === 1 ? (
                                <span className="text-purple-300 font-bold">POLE</span>
                              ) : gap !== null ? (
                                `+${gap.toFixed(3)}s`
                              ) : (
                                '--'
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="max-h-72 overflow-y-auto rounded-lg border border-white/10 bg-[#0B0D11]/70">
                  <table className="w-full text-xs">
                    <thead className="bg-[#1B202C] text-slate-400">
                      <tr>
                        <th className="py-2 px-3 text-left">Pos</th>
                        <th className="py-2 px-3 text-left">Driver</th>
                        <th className="py-2 px-3 text-right">Pits</th>
                        <th className="py-2 px-3 text-right">Gap</th>
                        <th className="py-2 px-3 text-right">Best Lap</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {modalSummary.standings.map((s) => {
                        const hasFl = modalSummary.fastestLapDriverId === s.id;
                        const isFriend =
                          isMultiplayer &&
                          !s.isPlayer &&
                          config.multiplayer?.gridOrder.some((g) => g.id === s.id && g.isHuman);
                        return (
                          <tr
                            key={s.id}
                            className={s.isPlayer ? 'bg-[#E10600]/20 text-white font-semibold' : 'text-slate-300'}
                          >
                            <td className="py-2 px-3 font-mono tabular-nums">{s.position}</td>
                            <td className="py-2 px-3 flex items-center gap-2">
                              <span
                                className="inline-block w-2.5 h-2.5 rounded-sm"
                                style={{ backgroundColor: s.teamColor }}
                              />
                              <span className="font-mono text-[11px] text-slate-400">{s.code}</span>
                              <span>{s.name}</span>
                              {s.isRival && (
                                <span className="text-[9.5px] font-mono text-amber-300 font-bold">
                                  RIVAL
                                </span>
                              )}
                              {(s.penaltiesSec ?? 0) > 0 && (
                                <span className="text-[9.5px] font-mono text-red-300">
                                  +{s.penaltiesSec}s
                                </span>
                              )}
                              {isFriend && (
                                <span className="text-[10px] font-mono text-cyan-300">FRIEND</span>
                              )}
                              {s.retired && (
                                <span className="text-[10px] font-mono text-red-400 font-semibold">
                                  (DNF)
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-300">
                              {s.pitStops}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums">
                              {s.retired ? (
                                <span className="text-red-400 font-bold">DNF</span>
                              ) : s.position === 1 ? (
                                'LEADER'
                              ) : (
                                `+${s.gapSec.toFixed(2)}s`
                              )}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums">
                              {hasFl && (
                                <span className="text-cyan-300 font-semibold mr-1.5">+1 FL</span>
                              )}
                              {formatClock(s.bestLap)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {modalSummary.incidentLog && modalSummary.incidentLog.length > 0 && (
                <div className="rounded-lg border border-white/10 bg-[#0B0D11]/70 px-3 py-2 space-y-1 max-h-24 overflow-y-auto">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-amber-300 font-semibold">
                    FIA Stewards Incident Log
                  </div>
                  {modalSummary.incidentLog.map((inc, idx) => (
                    <div
                      key={`${inc.lap}-${idx}`}
                      className="text-[11px] font-mono text-slate-300 flex items-center justify-between gap-2"
                    >
                      <span className="truncate">
                        L{inc.lap}: {inc.text}
                      </span>
                      {inc.penaltySec > 0 && (
                        <span className="text-red-400 font-bold shrink-0">+{inc.penaltySec}s</span>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                <button
                  onClick={() => setShowPostRaceAnalytics(true)}
                  className="px-4 py-2.5 bg-[#1B202C] hover:bg-[#252c3b] border border-cyan-500/40 text-cyan-200 text-xs font-semibold uppercase tracking-wide rounded-md cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Activity className="w-3.5 h-3.5" />
                  Race Analytics
                </button>
                {finishSummary && finishSummary.podiumCeremonyMode !== 'none' && (
                  <button
                    onClick={() => setShowPodiumStandings(false)}
                    className="px-4 py-2.5 bg-[#1B202C] hover:bg-[#252c3b] border border-white/15 text-white text-xs font-semibold uppercase tracking-wide rounded-md cursor-pointer whitespace-nowrap"
                  >
                    Watch Cool-Down Lap
                  </button>
                )}
                {isDnfModal && !isMultiplayer && (
                  <button
                    onClick={onRestartRace}
                    className="px-4 py-2.5 bg-[#1B202C] hover:bg-[#252c3b] border border-white/15 text-white text-xs font-semibold uppercase tracking-wide rounded-md cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Restart Race
                  </button>
                )}
                {isQualifying && onProceedFromQualifying && (
                  <button
                    onClick={() => onProceedFromQualifying(modalSummary.position)}
                    className="px-5 py-2.5 bg-[#E10600] hover:bg-[#c50500] text-white text-xs font-semibold uppercase tracking-wide rounded-md cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Flag className="w-3.5 h-3.5" />
                    Start Grand Prix (P{modalSummary.position})
                  </button>
                )}
                {isMultiplayer && finishSummary && (
                  <button
                    onClick={() => setShowMpClassification(false)}
                    className="px-4 py-2.5 bg-[#1B202C] hover:bg-[#252c3b] border border-cyan-500/40 text-cyan-200 text-xs font-semibold uppercase tracking-wide rounded-md cursor-pointer whitespace-nowrap"
                  >
                    Watch Track
                  </button>
                )}
                {isMultiplayer && onReturnToMultiplayerRoom && (
                  <button
                    onClick={() => {
                      if (isDnfModal) commitDnfResultOnce();
                      onReturnToMultiplayerRoom();
                    }}
                    className="px-4 py-2.5 bg-[#1B202C] hover:bg-[#252c3b] border border-white/15 text-white text-xs font-semibold uppercase tracking-wide rounded-md cursor-pointer whitespace-nowrap"
                  >
                    Return to Room
                  </button>
                )}
                {isMultiplayer && (
                  <button
                    onClick={() => {
                      if (isDnfModal) commitDnfResultOnce();
                      onExitToPaddock();
                    }}
                    className="px-5 py-2.5 bg-[#E10600] hover:bg-[#c50500] text-white text-xs font-semibold uppercase tracking-wide rounded-md cursor-pointer whitespace-nowrap"
                  >
                    Return to Paddock
                  </button>
                )}
                {!isMultiplayer && (
                  <button
                    onClick={isDnfModal ? handleDnfExitToPaddock : onExitToPaddock}
                    className={`px-5 py-2.5 text-white text-xs font-semibold uppercase tracking-wide rounded-md cursor-pointer whitespace-nowrap ${
                      isQualifying && onProceedFromQualifying
                        ? 'bg-[#1B202C] hover:bg-[#252c3b] border border-white/15'
                        : 'bg-[#E10600] hover:bg-[#c50500]'
                    }`}
                  >
                    {isTestDrive ? 'Team Admin Garage' : 'Return to Paddock'}
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Separate Dedicated Post-Race Telemetry & Analytics Screen */}
      {showPostRaceAnalytics && (finishSummary || dnfSummary) && (
        <PostRaceAnalytics
          summary={(finishSummary ?? dnfSummary)!}
          config={config}
          isMultiplayer={isMultiplayer}
          onBackToClassification={() => {
            setShowPostRaceAnalytics(false);
            if (finishSummary) {
              if (isMultiplayer) {
                setShowMpClassification(true);
              } else {
                setShowPodiumStandings(true);
              }
            } else if (dnfSummary) {
              setShowDnfClassification(true);
            }
          }}
          onRestartRace={onRestartRace}
          onExit={() => {
            const active = finishSummary ?? dnfSummary;
            const isDnf = Boolean(active?.playerRetired || active?.racePhase === 'dnf');
            if (isDnf) commitDnfResultOnce();
            if (isMultiplayer && onReturnToMultiplayerRoom) {
              onReturnToMultiplayerRoom();
            } else {
              onExitToPaddock();
            }
          }}
        />
      )}
    </div>
  );
}

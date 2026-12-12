import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Flag,
  Gamepad2,
  Gauge,
  RotateCcw,
  Trophy,
  Volume2,
  VolumeX,
  Wrench,
} from 'lucide-react';
import {
  AssistSettings,
  CareerState,
  CircuitId,
  GamepadInputSource,
  RaceLaunchConfig,
  TireCompound,
  WeatherPreset,
} from '../types/game';
import {
  CIRCUIT_ORDER,
  CIRCUITS,
  TEAMS,
  TIRE_COMPOUND_SPECS,
} from '../data/teamsAndCircuits';
import {
  DEFAULT_GAMEPAD_MAPPING,
  getRnDUpgradeCost,
  getUpgradeMultipliers,
} from '../store/careerStore';
import {
  listPhysicalGamepads,
  readGamepadSource,
  selectActiveGamepad,
} from '../engine/input';
import GarageViewport from './GarageViewport';

type HubTab = 'quick_gp' | 'career' | 'standings' | 'controls';

interface PaddockHubProps {
  career: CareerState;
  assists: AssistSettings;
  onUpdateAssists: (next: AssistSettings) => void;
  onUpdateCareer: (next: CareerState) => void;
  onResetCareer: () => void;
  onLaunchRace: (config: RaceLaunchConfig) => void;
}

function formatLapTime(sec: number | null | undefined): string {
  if (sec === null || sec === undefined) return '--:--.---';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(3)}`;
}

function buildCircuitSvgPath(circuitId: CircuitId): string {
  const pts = CIRCUITS[circuitId].points;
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
  onUpdateAssists,
  onUpdateCareer,
  onResetCareer,
  onLaunchRace,
}: PaddockHubProps) {
  const [activeTab, setActiveTab] = useState<HubTab>('quick_gp');
  const [inspectCarOnly, setInspectCarOnly] = useState(false);

  // Quick GP state
  const [quickCircuit, setQuickCircuit] = useState<CircuitId>('spa');
  const [quickTeamId, setQuickTeamId] = useState<string>(career.teamId);
  const [quickLaps, setQuickLaps] = useState<number>(3);
  const [quickWeather, setQuickWeather] = useState<WeatherPreset>('dynamic');
  const [quickCompound, setQuickCompound] = useState<TireCompound>('medium');

  // Career race prep state
  const [careerCompound, setCareerCompound] = useState<TireCompound>('medium');
  const [careerWeather, setCareerWeather] = useState<WeatherPreset>('dynamic');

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

  const showcaseTeamId = activeTab === 'quick_gp' ? quickTeamId : career.teamId;
  const showcaseCompound = activeTab === 'quick_gp' ? quickCompound : careerCompound;

  const careerCircuitId = CIRCUIT_ORDER[career.roundIndex % CIRCUIT_ORDER.length];
  const careerCircuit = CIRCUITS[careerCircuitId];
  const careerTeam = TEAMS.find((t) => t.id === career.teamId) ?? TEAMS[0];
  const upgrades = getUpgradeMultipliers(career, true);

  const circuitPaths = useMemo(() => {
    const map: Record<CircuitId, string> = {
      monaco: buildCircuitSvgPath('monaco'),
      spa: buildCircuitSvgPath('spa'),
      silverstone: buildCircuitSvgPath('silverstone'),
      suzuka: buildCircuitSvgPath('suzuka'),
    };
    return map;
  }, []);

  const handlePrimaryLaunch = () => {
    if (activeTab === 'career' || activeTab === 'standings') {
      onLaunchRace({
        mode: 'career_race',
        circuitId: careerCircuitId,
        teamId: career.teamId,
        laps: careerCircuit.defaultLaps,
        weatherPreset: careerWeather,
        startingCompound: careerCompound,
        gridStartPosition: 5,
      });
    } else {
      onLaunchRace({
        mode: 'quick_race',
        circuitId: quickCircuit,
        teamId: quickTeamId,
        laps: quickLaps,
        weatherPreset: quickWeather,
        startingCompound: quickCompound,
        gridStartPosition: 6,
      });
    }
  };

  const handleUpgradeRnD = (key: keyof CareerState['rnd']) => {
    const level = career.rnd[key];
    if (level >= 5) return;
    const cost = getRnDUpgradeCost(level);
    if (career.credits < cost) return;
    onUpdateCareer({
      ...career,
      credits: career.credits - cost,
      rnd: {
        ...career.rnd,
        [key]: level + 1,
      },
    });
  };

  const handleSignTeam = (teamId: string) => {
    if (teamId === career.teamId) return;
    const target = TEAMS.find((t) => t.id === teamId);
    if (!target) return;
    const reqRep = target.tier === 1 ? 60 : target.tier === 2 ? 35 : 0;
    if (career.reputation < reqRep) return;

    const updatedStandings = career.driverStandings.map((d) =>
      d.isPlayer ? { ...d, teamId: target.id, teamName: target.name, teamColor: target.primaryColor } : d
    );
    onUpdateCareer({
      ...career,
      teamId: target.id,
      driverStandings: updatedStandings,
    });
  };

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#0B0D11]">
      {/* Live 3D Showroom Background */}
      <div className="absolute inset-0 z-0">
        <GarageViewport teamId={showcaseTeamId} compound={showcaseCompound} />
      </div>

      {/* Subtle Bottom Gradient Scrim for Legibility */}
      {!inspectCarOnly && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-[#0B0D11] via-[#0B0D11]/70 to-transparent z-[1]" />
      )}

      {/* Top Navigation Bar (Strict 3-Zone Contract) */}
      <header className="relative z-20 flex items-center justify-between gap-8 px-6 py-4 bg-[#0B0D11]/90 border-b border-white/10">
        {/* Zone 1: Single text brand wordmark */}
        <div className="font-display text-xl font-bold tracking-wider uppercase text-white whitespace-nowrap shrink-0">
          Apex Grid GP
        </div>

        {/* Zone 2: Clean single-line navigation links */}
        <nav className="flex items-center gap-6 text-sm font-medium">
          {[
            { id: 'quick_gp', label: 'Quick Grand Prix' },
            { id: 'career', label: 'Career Mode' },
            { id: 'standings', label: 'Standings' },
            { id: 'controls', label: 'Controls & Assists' },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => {
                setInspectCarOnly(false);
                setActiveTab(tab.id as HubTab);
              }}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 cursor-pointer ${
                activeTab === tab.id && !inspectCarOnly
                  ? 'text-white border-[#E10600]'
                  : 'text-slate-400 border-transparent hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        {/* Zone 3: Single Primary Action */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            onClick={handlePrimaryLaunch}
            className="px-5 py-2 text-xs font-semibold tracking-wide uppercase bg-[#E10600] hover:bg-[#c50500] text-white rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {activeTab === 'career' || activeTab === 'standings' ? 'Start Career Race' : 'Launch Grand Prix'}
          </button>
        </div>
      </header>

      {/* Showroom Toggle Button (Bottom-Right when inspecting, or top-right corner below header) */}
      <div className="absolute top-20 right-6 z-20 flex items-center gap-2">
        <button
          onClick={() => setInspectCarOnly((v) => !v)}
          className="px-3 py-1.5 text-xs font-medium bg-[#131720]/95 border border-white/15 rounded-md text-slate-200 hover:text-white hover:border-white/30 transition-colors cursor-pointer whitespace-nowrap"
        >
          {inspectCarOnly ? 'Show Paddock Menu' : 'Hide Menu · Inspect Car'}
        </button>
      </div>

      {/* Main Content Dock (Anchored bottom so upper/center 3D car stays framed) */}
      {!inspectCarOnly && (
        <main className="relative z-10 h-[calc(100%-65px)] flex flex-col justify-end p-6 overflow-y-auto">
          <div className="w-full max-w-6xl mx-auto bg-[#131720]/95 border border-white/10 rounded-xl p-6 shadow-2xl">
            {/* TAB 1: QUICK GRAND PRIX */}
            {activeTab === 'quick_gp' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Circuit Selection */}
                <div className="lg:col-span-7 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-lg font-bold text-white tracking-wide">
                      Select Real-World-Inspired Circuit
                    </h2>
                    <span className="text-xs text-slate-400">
                      4 Iconic Layouts · Dynamic Elevation & Pit Lane
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                          className={`text-left p-3.5 rounded-lg border transition-colors cursor-pointer flex items-center gap-3 ${
                            active
                              ? 'bg-[#1B202C] border-[#E10600]'
                              : 'bg-[#0B0D11]/70 border-white/10 hover:border-white/25'
                          }`}
                        >
                          <svg
                            viewBox="0 0 180 120"
                            className="w-20 h-14 shrink-0"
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
                              {c.country} · {c.lengthKm.toFixed(2)} km
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-slate-400 mt-1">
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
                </div>

                {/* Race Setup & Livery */}
                <div className="lg:col-span-5 space-y-4 border-t lg:border-t-0 lg:border-l border-white/10 pt-4 lg:pt-0 lg:pl-6">
                  <div>
                    <div className="text-xs font-medium text-slate-400 mb-2">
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
                      <label className="block text-xs font-medium text-slate-400 mb-1.5">
                        Weather Mode
                      </label>
                      <select
                        value={quickWeather}
                        onChange={(e) => setQuickWeather(e.target.value as WeatherPreset)}
                        className="w-full bg-[#0B0D11] border border-white/15 rounded-md px-3 py-2 text-xs text-white focus:outline-none focus:border-[#E10600]"
                      >
                        <option value="dynamic">Dynamic Shifting</option>
                        <option value="clear">Clear & Dry</option>
                        <option value="overcast">Overcast Clouds</option>
                        <option value="light_rain">Light Rain</option>
                        <option value="heavy_rain">Heavy Storm</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-400 mb-1.5">
                        Starting Tire
                      </label>
                      <select
                        value={quickCompound}
                        onChange={(e) => setQuickCompound(e.target.value as TireCompound)}
                        className="w-full bg-[#0B0D11] border border-white/15 rounded-md px-3 py-2 text-xs text-white focus:outline-none focus:border-[#E10600]"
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
                          gridStartPosition: 6,
                        })
                      }
                      className="flex-1 py-2.5 px-4 bg-[#E10600] hover:bg-[#c50500] text-white text-xs font-semibold uppercase tracking-wide rounded-md transition-colors cursor-pointer flex items-center justify-center gap-2"
                    >
                      <Flag className="w-3.5 h-3.5" />
                      Grid Race (10 Cars)
                    </button>
                    <button
                      onClick={() =>
                        onLaunchRace({
                          mode: 'qualifying',
                          circuitId: quickCircuit,
                          teamId: quickTeamId,
                          laps: 2,
                          weatherPreset: quickWeather,
                          startingCompound: quickCompound,
                          gridStartPosition: 1,
                        })
                      }
                      className="py-2.5 px-4 bg-[#1B202C] hover:bg-[#252c3b] border border-white/15 text-slate-100 text-xs font-semibold uppercase tracking-wide rounded-md transition-colors cursor-pointer"
                    >
                      Time Trial
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: CAREER MODE */}
            {activeTab === 'career' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Left: Active Contract & Next Grand Prix */}
                <div className="lg:col-span-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs text-slate-400">
                        Season {career.season} · Round {career.roundIndex + 1} of{' '}
                        {CIRCUIT_ORDER.length}
                      </div>
                      <h2 className="font-display text-xl font-bold text-white mt-0.5">
                        {careerCircuit.name}
                      </h2>
                    </div>
                    <div className="text-right">
                      <div className="text-xs text-slate-400">Team Budget</div>
                      <div className="font-mono text-lg font-bold text-emerald-400 tabular-nums">
                        {career.credits.toLocaleString()} CR
                      </div>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-lg bg-[#0B0D11]/80 border border-white/10 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-400">Active Constructor</span>
                      <span className="font-semibold text-white">{careerTeam.name}</span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-400">Contract Race Target</span>
                      <span className="font-mono text-amber-400 font-semibold">
                        Finish P{careerTeam.contractTargetPosition} or better (+1,200 CR)
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-400">Driver Reputation</span>
                      <span className="font-mono text-cyan-400 font-semibold tabular-nums">
                        {career.reputation} / 100
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        Race Forecast
                      </label>
                      <select
                        value={careerWeather}
                        onChange={(e) => setCareerWeather(e.target.value as WeatherPreset)}
                        className="w-full bg-[#0B0D11] border border-white/15 rounded-md px-3 py-2 text-xs text-white"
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
                        className="w-full bg-[#0B0D11] border border-white/15 rounded-md px-3 py-2 text-xs text-white"
                      >
                        {(Object.keys(TIRE_COMPOUND_SPECS) as TireCompound[]).map((c) => (
                          <option key={c} value={c}>
                            {TIRE_COMPOUND_SPECS[c].label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <button
                      onClick={handlePrimaryLaunch}
                      className="flex-1 py-2.5 px-4 bg-[#E10600] hover:bg-[#c50500] text-white text-xs font-semibold uppercase tracking-wide rounded-md transition-colors cursor-pointer"
                    >
                      Race Round {career.roundIndex + 1} · {careerCircuit.defaultLaps} Laps
                    </button>
                    <button
                      onClick={onResetCareer}
                      title="Start New Career"
                      className="p-2.5 bg-[#1B202C] hover:bg-[#252c3b] border border-white/15 rounded-md text-slate-300 hover:text-white cursor-pointer"
                    >
                      <RotateCcw className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Right: R&D Engineering Tree & Constructor Contracts */}
                <div className="lg:col-span-7 space-y-4 border-t lg:border-t-0 lg:border-l border-white/10 pt-4 lg:pt-0 lg:pl-6">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-base font-bold text-white flex items-center gap-2">
                      <Wrench className="w-4 h-4 text-[#E10600]" />
                      R&D Engineering Department
                    </h3>
                    <span className="font-mono text-xs text-slate-400 tabular-nums">
                      Aero {Math.round(upgrades.aero * 100)}% · Power {Math.round(upgrades.power * 100)}%
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {(
                      [
                        {
                          key: 'aero',
                          label: 'Aerodynamics & Floor',
                          desc: '+3.2% cornering downforce per level',
                        },
                        {
                          key: 'powertrain',
                          label: 'Power Unit & ERS',
                          desc: '+3.0% acceleration & top speed',
                        },
                        {
                          key: 'chassis',
                          label: 'Chassis Weight & Suspension',
                          desc: '+2.8% mechanical grip & stability',
                        },
                        {
                          key: 'tirePreservation',
                          label: 'Tire Thermal Management',
                          desc: '-6.0% tire degradation rate',
                        },
                      ] as const
                    ).map((item) => {
                      const lvl = career.rnd[item.key];
                      const cost = getRnDUpgradeCost(lvl);
                      const maxed = lvl >= 5;
                      const canBuy = !maxed && career.credits >= cost;
                      return (
                        <div
                          key={item.key}
                          className="p-3 rounded-lg bg-[#0B0D11]/70 border border-white/10 flex flex-col justify-between gap-2"
                        >
                          <div>
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-semibold text-white">{item.label}</span>
                              <span className="font-mono text-xs text-cyan-400 tabular-nums">
                                LVL {lvl}/5
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-400 mt-0.5">{item.desc}</p>
                          </div>
                          <button
                            disabled={!canBuy}
                            onClick={() => handleUpgradeRnD(item.key)}
                            className={`w-full py-1.5 rounded text-xs font-semibold transition-colors ${
                              maxed
                                ? 'bg-emerald-950/50 text-emerald-400 border border-emerald-500/30 cursor-default'
                                : canBuy
                                  ? 'bg-[#1B202C] hover:bg-[#E10600] text-white border border-white/15 cursor-pointer'
                                  : 'bg-[#131720] text-slate-500 border border-white/5 cursor-not-allowed'
                            }`}
                          >
                            {maxed ? 'Max Development' : `Upgrade · ${cost.toLocaleString()} CR`}
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {/* Team Contracts Switcher */}
                  <div>
                    <div className="text-xs font-medium text-slate-400 mb-2">
                      Constructor Contract Offers (Unlocked by Reputation)
                    </div>
                    <div className="grid grid-cols-5 gap-2">
                      {TEAMS.map((t) => {
                        const reqRep = t.tier === 1 ? 60 : t.tier === 2 ? 35 : 0;
                        const unlocked = career.reputation >= reqRep;
                        const active = career.teamId === t.id;
                        return (
                          <button
                            key={t.id}
                            disabled={!unlocked}
                            onClick={() => handleSignTeam(t.id)}
                            className={`p-2 rounded-md border text-left transition-colors ${
                              active
                                ? 'border-[#E10600] bg-[#1B202C]'
                                : unlocked
                                  ? 'border-white/10 bg-[#0B0D11]/70 hover:border-white/30 cursor-pointer'
                                  : 'border-white/5 bg-[#0B0D11]/30 opacity-45 cursor-not-allowed'
                            }`}
                          >
                            <div
                              className="h-1.5 w-full rounded-sm mb-1.5"
                              style={{ backgroundColor: t.primaryColor }}
                            />
                            <div className="font-mono text-xs font-bold text-white">{t.shortName}</div>
                            <div className="text-[10px] text-slate-400">
                              {active ? 'Signed' : unlocked ? `Target P${t.contractTargetPosition}` : `Rep ${reqRep}`}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: CHAMPIONSHIP STANDINGS */}
            {activeTab === 'standings' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7">
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
                      <Trophy className="w-4 h-4 text-amber-400" />
                      Season {career.season} Drivers Championship
                    </h2>
                    <span className="text-xs text-slate-400">
                      Points System: 25 · 18 · 15 · 12 · 10 · 8 · 6 · 4 · 2 · 1
                    </span>
                  </div>
                  <div className="overflow-hidden rounded-lg border border-white/10 bg-[#0B0D11]/70">
                    <table className="w-full text-xs">
                      <thead className="bg-[#1B202C] text-slate-400">
                        <tr>
                          <th className="py-2 px-3 text-left font-medium">Pos</th>
                          <th className="py-2 px-3 text-left font-medium">Driver</th>
                          <th className="py-2 px-3 text-left font-medium">Constructor</th>
                          <th className="py-2 px-3 text-right font-medium">Wins</th>
                          <th className="py-2 px-3 text-right font-medium">Pts</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5">
                        {career.driverStandings.map((d, idx) => (
                          <tr
                            key={d.driverCode}
                            className={d.isPlayer ? 'bg-[#E10600]/15 text-white font-semibold' : 'text-slate-300'}
                          >
                            <td className="py-2 px-3 font-mono tabular-nums">{idx + 1}</td>
                            <td className="py-2 px-3">{d.driverName}</td>
                            <td className="py-2 px-3 flex items-center gap-2">
                              <span
                                className="inline-block w-2.5 h-2.5 rounded-sm"
                                style={{ backgroundColor: d.teamColor }}
                              />
                              {d.teamName}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums">{d.wins}</td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums font-bold">
                              {d.points}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="lg:col-span-5 space-y-3 border-t lg:border-t-0 lg:border-l border-white/10 pt-4 lg:pt-0 lg:pl-6">
                  <h3 className="font-display text-base font-bold text-white">
                    Recent Race Results
                  </h3>
                  {career.raceHistory.length === 0 ? (
                    <div className="p-6 rounded-lg border border-white/10 bg-[#0B0D11]/60 text-xs text-slate-400 text-center">
                      No Career Grand Prix races completed yet. Launch Round 1 to earn championship points and R&D credits.
                    </div>
                  ) : (
                    <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                      {career.raceHistory.map((rec, i) => (
                        <div
                          key={`${rec.season}-${rec.round}-${i}`}
                          className="p-3 rounded-lg border border-white/10 bg-[#0B0D11]/70 flex items-center justify-between text-xs"
                        >
                          <div>
                            <div className="font-semibold text-white">
                              S{rec.season} R{rec.round} · {rec.circuitName}
                            </div>
                            <div className="text-slate-400 mt-0.5 font-mono tabular-nums">
                              Best: {formatLapTime(rec.fastestLapSec)} · Weather: {rec.weather.replace('_', ' ')}
                            </div>
                          </div>
                          <div className="text-right font-mono tabular-nums">
                            <div className="text-sm font-bold text-white">P{rec.finishPosition}</div>
                            <div className="text-emerald-400">+{rec.pointsEarned} PTS</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 4: CONTROLS & ASSISTS */}
            {activeTab === 'controls' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-6 space-y-4">
                  <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
                    <Gauge className="w-4 h-4 text-[#E10600]" />
                    Driving Physics Assists & Gearbox
                  </h2>

                  <div className="grid grid-cols-2 gap-3">
                    {(
                      [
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
                          className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#1B202C] border-emerald-500/60'
                              : 'bg-[#0B0D11]/70 border-white/10'
                          }`}
                        >
                          <div className="text-xs text-slate-400">{item.label}</div>
                          <div className="text-xs font-semibold text-white mt-1">
                            {active ? item.onText : item.offText}
                          </div>
                        </button>
                      );
                    })}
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
                      <span className="font-mono">A,D / W,S · Pad</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Manual Gear Up/Dn</span>
                      <span className="font-mono">G / Q, E · RB / LB</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">DRS / ERS Boost</span>
                      <span className="font-mono">F / Space · Y / B</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Radio / Pit / Tire</span>
                      <span className="font-mono">R / P / 1–5</span>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </main>
      )}
    </div>
  );
}

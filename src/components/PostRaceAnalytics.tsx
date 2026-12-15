import { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CloudRain,
  Flag,
  Gauge,
  RotateCcw,
  Sun,
  Trophy,
} from 'lucide-react';
import {
  LapAnalyticsEntry,
  RaceLaunchConfig,
  TelemetrySnapshot,
  TireCompound,
  WeatherPhase,
} from '../types/game';
import { CIRCUITS, TIRE_COMPOUND_SPECS } from '../data/teamsAndCircuits';

interface PostRaceAnalyticsProps {
  summary: TelemetrySnapshot;
  config: RaceLaunchConfig;
  isMultiplayer: boolean;
  onBackToClassification: () => void;
  onRestartRace: () => void;
  onExit: () => void;
}

function formatClock(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '--:--.---';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(3)}`;
}

function formatSector(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '--.---';
  return sec.toFixed(3);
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

export default function PostRaceAnalytics({
  summary,
  config,
  isMultiplayer,
  onBackToClassification,
  onRestartRace,
  onExit,
}: PostRaceAnalyticsProps) {
  const circuit = CIRCUITS[config.circuitId];
  const isDnf = summary.playerRetired || summary.racePhase === 'dnf';
  const analytics = summary.analytics;
  const laps: LapAnalyticsEntry[] = analytics?.lapHistory ?? [];
  const winnerLaps = analytics?.winnerLapHistory ?? [];
  const stints = analytics?.stints ?? [];
  const weatherTimeline = analytics?.weatherTimeline ?? [];

  const [hoveredLapIdx, setHoveredLapIdx] = useState<number | null>(null);

  const playerBestSec = summary.bestLapTime;
  const sessionFastestSec = summary.fastestLapTime;
  const bestLapDelta =
    playerBestSec !== null && sessionFastestSec !== null
      ? playerBestSec - sessionFastestSec
      : null;

  // Lap Pace Chart SVG Geometry
  const paceW = 560;
  const paceH = 210;
  const padL = 56;
  const padR = 20;
  const padT = 18;
  const padB = 30;
  const plotW = paceW - padL - padR;
  const plotH = paceH - padT - padB;

  const allPaceTimes = [
    ...laps.map((l) => l.timeSec),
    ...winnerLaps.map((w) => w.timeSec),
  ].filter((v) => Number.isFinite(v) && v > 0);

  const rawMinTime = allPaceTimes.length > 0 ? Math.min(...allPaceTimes) : 70;
  const rawMaxTime = allPaceTimes.length > 0 ? Math.max(...allPaceTimes) : 90;
  const timePad = Math.max(1.2, (rawMaxTime - rawMinTime) * 0.18);
  const minTime = Math.max(5, rawMinTime - timePad);
  const maxTime = rawMaxTime + timePad;
  const timeSpan = Math.max(1, maxTime - minTime);

  const maxLapNum = Math.max(
    laps.length > 0 ? laps[laps.length - 1].lap : 1,
    winnerLaps.length > 0 ? winnerLaps[winnerLaps.length - 1].lap : 1,
    1
  );

  const xForLap = (lapNum: number) => {
    if (maxLapNum <= 1) return padL + plotW * 0.5;
    return padL + ((lapNum - 1) / (maxLapNum - 1)) * plotW;
  };
  const yForTime = (t: number) => padT + ((t - minTime) / timeSpan) * plotH;

  const playerPacePoints = laps.map((l) => ({
    x: xForLap(l.lap),
    y: yForTime(l.timeSec),
    entry: l,
  }));

  const winnerPacePoints = winnerLaps
    .filter((w) => w.lap <= maxLapNum)
    .map((w) => ({
      x: xForLap(w.lap),
      y: yForTime(w.timeSec),
      entry: w,
    }));

  const playerPacePath =
    playerPacePoints.length >= 2
      ? playerPacePoints.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
      : '';
  const winnerPacePath =
    winnerPacePoints.length >= 2
      ? winnerPacePoints.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
      : '';

  // Position Progression SVG Geometry
  const posW = 420;
  const posH = 210;
  const posPadL = 40;
  const posPadR = 18;
  const posPadT = 18;
  const posPadB = 30;
  const posPlotW = posW - posPadL - posPadR;
  const posPlotH = posH - posPadT - posPadB;
  const maxPosCars = Math.max(summary.totalCars, 2);

  const xForPosLap = (lapNum: number) => {
    if (laps.length <= 1) return posPadL + posPlotW * 0.5;
    return posPadL + ((lapNum - 1) / Math.max(1, maxLapNum - 1)) * posPlotW;
  };
  const yForPos = (pos: number) =>
    posPadT + ((Math.max(1, Math.min(maxPosCars, pos)) - 1) / Math.max(1, maxPosCars - 1)) * posPlotH;

  const posPoints = laps.map((l) => ({
    x: xForPosLap(l.lap),
    y: yForPos(l.position),
    lap: l.lap,
    pos: l.position,
  }));
  const posPath =
    posPoints.length >= 2
      ? posPoints.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
      : '';

  const hoveredLap =
    hoveredLapIdx !== null && laps[hoveredLapIdx]
      ? laps[hoveredLapIdx]
      : laps.length > 0
        ? laps[laps.length - 1]
        : null;
  const hoveredWinnerLap = hoveredLap
    ? winnerLaps.find((w) => w.lap === hoveredLap.lap) ?? null
    : null;

  // Compute personal best sectors from lapHistory for clean green/purple cell styling
  const bestS1 = laps.reduce<number | null>(
    (acc, l) => (l.sector1 !== null && (acc === null || l.sector1 < acc) ? l.sector1 : acc),
    null
  );
  const bestS2 = laps.reduce<number | null>(
    (acc, l) => (l.sector2 !== null && (acc === null || l.sector2 < acc) ? l.sector2 : acc),
    null
  );
  const bestS3 = laps.reduce<number | null>(
    (acc, l) => (l.sector3 !== null && (acc === null || l.sector3 < acc) ? l.sector3 : acc),
    null
  );

  const sectorClass = (val: number | null, sIdx: 0 | 1 | 2, personalBest: number | null) => {
    if (val === null) return 'text-slate-500';
    const sessBest = summary.sessionBestSectors[sIdx];
    if (sessBest !== null && Math.abs(val - sessBest) < 0.01) return 'text-purple-400 font-semibold';
    if (personalBest !== null && Math.abs(val - personalBest) < 0.01) {
      return 'text-emerald-400 font-semibold';
    }
    return 'text-slate-200';
  };

  return (
    <div className="absolute inset-0 z-40 bg-[#0B0D11]/98 overflow-y-auto p-5 md:p-7">
      <div className="max-w-7xl mx-auto space-y-5">
        {/* Header Navigation Strip */}
        <header className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-white/12">
          <div>
            <div className="text-xs font-mono text-slate-400 uppercase tracking-wider">
              {circuit.name} · {config.laps} Laps · {weatherLabel(summary.weatherPhase)}
            </div>
            <h1 className="font-display text-2xl md:text-3xl font-bold text-white mt-0.5 flex items-center gap-2.5">
              {isDnf ? (
                <AlertTriangle className="w-6 h-6 text-red-400 shrink-0" />
              ) : summary.position === 1 ? (
                <Trophy className="w-6 h-6 text-amber-400 shrink-0" />
              ) : (
                <Activity className="w-6 h-6 text-cyan-400 shrink-0" />
              )}
              <span>Post-Race Telemetry &amp; Analytics</span>
              <span
                className={`font-mono text-sm px-2 py-0.5 rounded border tabular-nums ${
                  isDnf
                    ? 'bg-red-950/60 border-red-500/40 text-red-300'
                    : summary.position === 1
                      ? 'bg-amber-950/60 border-amber-400/40 text-amber-300'
                      : 'bg-[#131720] border-white/15 text-slate-200'
                }`}
              >
                {isDnf ? `DNF · L${summary.lap}` : `P${summary.position}/${summary.totalCars}`}
              </span>
            </h1>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onBackToClassification}
              className="px-4 py-2 bg-[#1B202C] hover:bg-[#252c3b] border border-white/15 text-white text-xs font-semibold uppercase tracking-wide rounded-md cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Race Classification
            </button>
            {!isMultiplayer && (
              <button
                type="button"
                onClick={onRestartRace}
                className="px-4 py-2 bg-[#1B202C] hover:bg-[#252c3b] border border-white/15 text-slate-200 text-xs font-semibold uppercase tracking-wide rounded-md cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Restart Race
              </button>
            )}
            <button
              type="button"
              onClick={onExit}
              className="px-5 py-2 bg-[#E10600] hover:bg-[#c50500] text-white text-xs font-semibold uppercase tracking-wide rounded-md cursor-pointer whitespace-nowrap"
            >
              {isMultiplayer ? 'Return to Room' : 'Return to Paddock'}
            </button>
          </div>
        </header>

        {/* Top Summary Telemetry KPI Strip */}
        <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="bg-[#131720] border border-white/12 rounded-lg p-3.5">
            <div className="text-[11px] text-slate-400">Session Result</div>
            <div className="font-mono text-xl font-bold text-white tabular-nums mt-0.5">
              {isDnf ? 'DNF' : `P${summary.position}`}
            </div>
            <div className="font-mono text-[11px] text-slate-400 tabular-nums mt-0.5">
              Time {formatClock(analytics?.totalRaceTimeSec)}
            </div>
          </div>

          <div className="bg-[#131720] border border-white/12 rounded-lg p-3.5">
            <div className="text-[11px] text-slate-400">Personal Best Lap</div>
            <div className="font-mono text-xl font-bold text-emerald-400 tabular-nums mt-0.5">
              {formatClock(playerBestSec)}
            </div>
            <div className="font-mono text-[11px] text-slate-400 tabular-nums mt-0.5">
              {bestLapDelta === null
                ? 'No Timed Lap'
                : bestLapDelta <= 0.002
                  ? 'Purple Session Best'
                  : `+${bestLapDelta.toFixed(3)}s vs FL`}
            </div>
          </div>

          <div className="bg-[#131720] border border-white/12 rounded-lg p-3.5">
            <div className="text-[11px] text-slate-400">Peak / Avg Speed</div>
            <div className="font-mono text-xl font-bold text-white tabular-nums mt-0.5">
              {analytics?.topSpeedKmh ?? summary.speedKmh} km/h
            </div>
            <div className="font-mono text-[11px] text-slate-400 tabular-nums mt-0.5">
              Avg {analytics?.avgSpeedKmh ?? 0} km/h
            </div>
          </div>

          <div className="bg-[#131720] border border-white/12 rounded-lg p-3.5">
            <div className="text-[11px] text-slate-400">Peak G-Loads</div>
            <div className="font-mono text-xl font-bold text-cyan-300 tabular-nums mt-0.5">
              {(analytics?.peakLatG ?? 0).toFixed(2)}G Lat
            </div>
            <div className="font-mono text-[11px] text-slate-400 tabular-nums mt-0.5">
              {(analytics?.peakLongG ?? 0).toFixed(2)}G Long
            </div>
          </div>

          <div className="bg-[#131720] border border-white/12 rounded-lg p-3.5">
            <div className="text-[11px] text-slate-400">Pit Strategy</div>
            <div className="font-mono text-xl font-bold text-white tabular-nums mt-0.5">
              {summary.playerPitStops} {summary.playerPitStops === 1 ? 'Stop' : 'Stops'}
            </div>
            <div className="font-mono text-[11px] text-slate-400 tabular-nums mt-0.5">
              {stints.length} Tire {stints.length === 1 ? 'Stint' : 'Stints'}
            </div>
          </div>

          <div className="bg-[#131720] border border-white/12 rounded-lg p-3.5">
            <div className="text-[11px] text-slate-400">Track Limits</div>
            <div className="font-mono text-xl font-bold text-amber-300 tabular-nums mt-0.5">
              {analytics?.offTrackCount ?? 0} Off
            </div>
            <div className="font-mono text-[11px] text-slate-400 tabular-nums mt-0.5">
              Penalties +{summary.penaltiesSec}s
            </div>
          </div>
        </section>

        {/* Main Charts Row */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Lap Pace Comparison Chart */}
          <div className="lg:col-span-7 bg-[#131720] border border-white/12 rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-bold text-white flex items-center gap-2">
                  <Gauge className="w-4 h-4 text-[#E10600]" />
                  Lap Pace Comparison
                </h2>
                <p className="text-xs text-slate-400">
                  Your lap times vs race leader ({analytics?.winnerCode ?? 'LDR'})
                </p>
              </div>
              <div className="flex items-center gap-4 text-[11px] font-mono">
                <span className="flex items-center gap-1.5 text-white">
                  <span className="w-2.5 h-0.5 bg-[#E10600] inline-block" />
                  YOU
                </span>
                <span className="flex items-center gap-1.5 text-cyan-300">
                  <span className="w-2.5 h-0.5 bg-cyan-400 inline-block" />
                  {analytics?.winnerCode ?? 'LDR'}
                </span>
              </div>
            </div>

            {laps.length === 0 ? (
              <div className="h-52 rounded-md bg-[#0B0D11]/80 border border-white/8 flex items-center justify-center text-xs text-slate-400 px-6 text-center">
                No completed timed laps recorded yet. Speed, G-force, and opening stint data are shown in the panels below.
              </div>
            ) : (
              <div className="relative bg-[#0B0D11]/80 border border-white/8 rounded-md p-2">
                <svg viewBox={`0 0 ${paceW} ${paceH}`} className="w-full h-52 select-none">
                  {/* Horizontal Gridlines & Time Labels */}
                  {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                    const y = padT + frac * plotH;
                    const tVal = minTime + frac * timeSpan;
                    return (
                      <g key={frac}>
                        <line
                          x1={padL}
                          y1={y}
                          x2={paceW - padR}
                          y2={y}
                          stroke="rgba(255,255,255,0.08)"
                          strokeDasharray="3 3"
                        />
                        <text
                          x={padL - 8}
                          y={y + 3}
                          textAnchor="end"
                          fontSize="9.5"
                          fill="#94A3B8"
                          fontFamily="monospace"
                        >
                          {formatClock(tVal).slice(0, 7)}
                        </text>
                      </g>
                    );
                  })}

                  {/* Winner Reference Line */}
                  {winnerPacePath && (
                    <path
                      d={winnerPacePath}
                      fill="none"
                      stroke="#22D3EE"
                      strokeWidth="2"
                      strokeDasharray="4 3"
                    />
                  )}
                  {winnerPacePoints.map((pt) => (
                    <circle
                      key={`win-${pt.entry.lap}`}
                      cx={pt.x}
                      cy={pt.y}
                      r={3}
                      fill="#22D3EE"
                    />
                  ))}

                  {/* Player Pace Line */}
                  {playerPacePath && (
                    <path
                      d={playerPacePath}
                      fill="none"
                      stroke="#E10600"
                      strokeWidth="2.5"
                    />
                  )}

                  {/* Player Lap Points & X-Axis Labels */}
                  {playerPacePoints.map((pt, idx) => {
                    const compColor = TIRE_COMPOUND_SPECS[pt.entry.compound].color;
                    const isHovered = hoveredLap?.lap === pt.entry.lap;
                    return (
                      <g
                        key={`p-${pt.entry.lap}`}
                        onMouseEnter={() => setHoveredLapIdx(idx)}
                        onMouseLeave={() => setHoveredLapIdx(null)}
                        className="cursor-pointer"
                      >
                        <text
                          x={pt.x}
                          y={paceH - 8}
                          textAnchor="middle"
                          fontSize="9.5"
                          fill="#94A3B8"
                          fontFamily="monospace"
                        >
                          L{pt.entry.lap}
                        </text>
                        <circle
                          cx={pt.x}
                          cy={pt.y}
                          r={isHovered ? 6 : 4.2}
                          fill={compColor}
                          stroke="#FFFFFF"
                          strokeWidth={isHovered ? 2 : 1.2}
                        />
                        <circle cx={pt.x} cy={pt.y} r={14} fill="transparent" />
                      </g>
                    );
                  })}
                </svg>

                {hoveredLap && (
                  <div className="mt-2 pt-2 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 px-2 text-[11px] font-mono tabular-nums">
                    <div className="flex items-center gap-2 text-white">
                      <span className="font-bold">LAP {hoveredLap.lap}</span>
                      <span style={{ color: TIRE_COMPOUND_SPECS[hoveredLap.compound].color }}>
                        {TIRE_COMPOUND_SPECS[hoveredLap.compound].label}
                      </span>
                      <span className="text-slate-400">· P{hoveredLap.position}</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-white font-semibold">
                        You: {formatClock(hoveredLap.timeSec)}
                      </span>
                      {hoveredWinnerLap && (
                        <span className="text-cyan-300">
                          {analytics?.winnerCode}: {formatClock(hoveredWinnerLap.timeSec)} (
                          {hoveredLap.timeSec - hoveredWinnerLap.timeSec >= 0 ? '+' : ''}
                          {(hoveredLap.timeSec - hoveredWinnerLap.timeSec).toFixed(3)}s)
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Position Progression Chart */}
          <div className="lg:col-span-5 bg-[#131720] border border-white/12 rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-bold text-white flex items-center gap-2">
                  <Flag className="w-4 h-4 text-cyan-400" />
                  Position Progression
                </h2>
                <p className="text-xs text-slate-400">
                  Race standing at each lap completion (P1–P{maxPosCars})
                </p>
              </div>
              <span className="font-mono text-xs text-slate-300 tabular-nums">
                Start P{config.gridStartPosition} → {isDnf ? 'DNF' : `P${summary.position}`}
              </span>
            </div>

            {laps.length === 0 ? (
              <div className="h-52 rounded-md bg-[#0B0D11]/80 border border-white/8 flex items-center justify-center text-xs text-slate-400 px-6 text-center">
                Position progression will plot once at least one lap is completed.
              </div>
            ) : (
              <div className="bg-[#0B0D11]/80 border border-white/8 rounded-md p-2">
                <svg viewBox={`0 0 ${posW} ${posH}`} className="w-full h-52 select-none">
                  {[1, Math.ceil(maxPosCars / 2), maxPosCars].map((posTick) => {
                    const y = yForPos(posTick);
                    return (
                      <g key={posTick}>
                        <line
                          x1={posPadL}
                          y1={y}
                          x2={posW - posPadR}
                          y2={y}
                          stroke="rgba(255,255,255,0.08)"
                          strokeDasharray="3 3"
                        />
                        <text
                          x={posPadL - 8}
                          y={y + 3}
                          textAnchor="end"
                          fontSize="9.5"
                          fill="#94A3B8"
                          fontFamily="monospace"
                        >
                          P{posTick}
                        </text>
                      </g>
                    );
                  })}

                  {posPath && (
                    <path d={posPath} fill="none" stroke="#10B981" strokeWidth="2.5" />
                  )}

                  {posPoints.map((pt) => (
                    <g key={`pos-${pt.lap}`}>
                      <text
                        x={pt.x}
                        y={posH - 8}
                        textAnchor="middle"
                        fontSize="9.5"
                        fill="#94A3B8"
                        fontFamily="monospace"
                      >
                        L{pt.lap}
                      </text>
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={4.5}
                        fill="#10B981"
                        stroke="#FFFFFF"
                        strokeWidth={1.2}
                      />
                      <text
                        x={pt.x}
                        y={pt.y - 8}
                        textAnchor="middle"
                        fontSize="9.5"
                        fill="#E2E8F0"
                        fontFamily="monospace"
                      >
                        P{pt.pos}
                      </text>
                    </g>
                  ))}
                </svg>
              </div>
            )}
          </div>
        </section>

        {/* Tire Strategy Stints & Weather Timeline */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 bg-[#131720] border border-white/12 rounded-lg p-4 space-y-3">
            <h2 className="font-display text-base font-bold text-white">
              Tire Strategy Stints
            </h2>
            <div className="space-y-2">
              {stints.map((stint, idx) => {
                const spec = TIRE_COMPOUND_SPECS[stint.compound as TireCompound];
                const lapSpan = Math.max(1, stint.endLap - stint.startLap + 1);
                const widthPct = Math.max(14, (lapSpan / Math.max(1, config.laps)) * 100);
                return (
                  <div
                    key={`${stint.compound}-${idx}`}
                    className="bg-[#0B0D11]/80 border border-white/10 rounded-md p-3 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className="w-7 h-7 rounded-full border-2 flex items-center justify-center font-mono text-xs font-bold shrink-0"
                        style={{ borderColor: spec.color, color: spec.color }}
                      >
                        {spec.short}
                      </span>
                      <div>
                        <div className="text-xs font-semibold text-white">
                          Stint {idx + 1} · {spec.label}
                        </div>
                        <div className="text-[11px] font-mono text-slate-400 tabular-nums">
                          Laps {stint.startLap}–{stint.endLap} ({lapSpan}L)
                        </div>
                      </div>
                    </div>

                    <div className="flex-1 min-w-[120px] max-w-xs h-2 bg-slate-800 rounded overflow-hidden">
                      <div
                        className="h-full rounded"
                        style={{
                          width: `${Math.min(100, widthPct)}%`,
                          backgroundColor: spec.color,
                        }}
                      />
                    </div>

                    <div className="text-right font-mono text-[11px] tabular-nums">
                      <div className="text-white">
                        Wear {stint.startWear.toFixed(0)}% → {stint.endWear.toFixed(0)}%
                      </div>
                      <div className="text-slate-400">Peak {stint.peakTemp}°C</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-5 bg-[#131720] border border-white/12 rounded-lg p-4 space-y-3">
            <h2 className="font-display text-base font-bold text-white flex items-center gap-2">
              {weatherTimeline.some((w) => w.phase === 'light_rain' || w.phase === 'heavy_rain') ? (
                <CloudRain className="w-4 h-4 text-cyan-400" />
              ) : (
                <Sun className="w-4 h-4 text-amber-400" />
              )}
              Weather &amp; Track Surface Timeline
            </h2>
            <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
              {weatherTimeline.map((w, idx) => (
                <div
                  key={`${w.lap}-${w.phase}-${idx}`}
                  className="bg-[#0B0D11]/80 border border-white/10 rounded-md px-3 py-2 flex items-center justify-between text-xs font-mono tabular-nums"
                >
                  <span className="text-slate-400">Lap {w.lap}</span>
                  <span className="text-white font-semibold">{weatherLabel(w.phase)}</span>
                  <span className="text-cyan-300">Wet {w.wetnessPct}%</span>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Lap-by-Lap Sector & Speed Table */}
        <section className="bg-[#131720] border border-white/12 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-white">
              Lap-by-Lap Sector Splits &amp; Telemetry
            </h2>
            <span className="text-[11px] font-mono text-slate-400">
              Purple = Session Best · Green = Personal Best
            </span>
          </div>

          {laps.length === 0 ? (
            <div className="px-4 py-6 text-xs text-slate-400 text-center">
              No completed laps recorded in this session.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs font-mono tabular-nums">
                <thead className="bg-[#1B202C] text-slate-400 text-[11px]">
                  <tr>
                    <th className="py-2.5 px-3 text-left">Lap</th>
                    <th className="py-2.5 px-3 text-left">Pos</th>
                    <th className="py-2.5 px-3 text-left">Tire</th>
                    <th className="py-2.5 px-3 text-right">Wear</th>
                    <th className="py-2.5 px-3 text-right">Temp</th>
                    <th className="py-2.5 px-3 text-right">Top km/h</th>
                    <th className="py-2.5 px-3 text-right">S1</th>
                    <th className="py-2.5 px-3 text-right">S2</th>
                    <th className="py-2.5 px-3 text-right">S3</th>
                    <th className="py-2.5 px-3 text-right">Lap Time</th>
                    <th className="py-2.5 px-3 text-right">Track</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/6">
                  {laps.map((l) => {
                    const spec = TIRE_COMPOUND_SPECS[l.compound];
                    const isBestLap = playerBestSec !== null && Math.abs(l.timeSec - playerBestSec) < 0.005;
                    return (
                      <tr key={l.lap} className="hover:bg-white/[0.03]">
                        <td className="py-2 px-3 text-white font-semibold">L{l.lap}</td>
                        <td className="py-2 px-3 text-slate-200">P{l.position}</td>
                        <td className="py-2 px-3">
                          <span style={{ color: spec.color }} className="font-bold">
                            {spec.short}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right text-slate-300">{l.wearEnd.toFixed(0)}%</td>
                        <td className="py-2 px-3 text-right text-slate-300">{l.tempEnd}°C</td>
                        <td className="py-2 px-3 text-right text-white">{l.topSpeedKmh}</td>
                        <td className={`py-2 px-3 text-right ${sectorClass(l.sector1, 0, bestS1)}`}>
                          {formatSector(l.sector1)}
                        </td>
                        <td className={`py-2 px-3 text-right ${sectorClass(l.sector2, 1, bestS2)}`}>
                          {formatSector(l.sector2)}
                        </td>
                        <td className={`py-2 px-3 text-right ${sectorClass(l.sector3, 2, bestS3)}`}>
                          {formatSector(l.sector3)}
                        </td>
                        <td
                          className={`py-2 px-3 text-right font-semibold ${
                            isBestLap ? 'text-emerald-400' : 'text-white'
                          }`}
                        >
                          {formatClock(l.timeSec)}
                        </td>
                        <td className="py-2 px-3 text-right text-slate-400">
                          {weatherLabel(l.weatherPhase)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

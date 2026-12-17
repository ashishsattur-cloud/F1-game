import { useMemo, useState } from 'react';
import {
  Cog,
  Compass,
  Disc,
  Flame,
  Gauge,
  Play,
  RotateCcw,
  Sliders,
  Wind,
} from 'lucide-react';
import {
  CircuitId,
  FrontWingSpec,
  FloorSpec,
  GearSpacingPreset,
  PowerUnitSpec,
  RearWingSpec,
  SidepodSpec,
  TeamAdminBuildSpecs,
  TeamAdminConfig,
  TeamAdminSetup,
  TeamSpecs,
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
  computeTeamAdminDerivedSpecs,
  DEFAULT_TEAM_ADMIN_CONFIG,
  sanitizeTeamAdminConfig,
  TEAM_ADMIN_PRESETS,
} from '../data/teamAdminPresets';

interface TeamAdminPanelProps {
  config: TeamAdminConfig;
  baseTeamId: string;
  testCircuit: CircuitId;
  testWeather: WeatherPreset;
  testCompound: TireCompound;
  onChangeTestCircuit: (cid: CircuitId) => void;
  onChangeTestWeather: (w: WeatherPreset) => void;
  onChangeTestCompound: (c: TireCompound) => void;
  onUpdateConfig: (next: TeamAdminConfig) => void;
  onLaunchTestDrive: () => void;
}

type WorkbenchSection = 'aero' | 'gearbox' | 'suspension' | 'brakes';

export default function TeamAdminPanel({
  config,
  baseTeamId,
  testCircuit,
  testWeather,
  testCompound,
  onChangeTestCircuit,
  onChangeTestWeather,
  onChangeTestCompound,
  onUpdateConfig,
  onLaunchTestDrive,
}: TeamAdminPanelProps) {
  const [section, setSection] = useState<WorkbenchSection>('aero');

  const baseTeam: TeamSpecs = useMemo(
    () => TEAMS.find((t) => t.id === baseTeamId) ?? TEAMS[0],
    [baseTeamId]
  );

  const projection = useMemo(
    () => computeTeamAdminDerivedSpecs({ ...config, useCustomCarInRaces: true }, baseTeam),
    [config, baseTeam]
  );

  const updateBuild = <K extends keyof TeamAdminBuildSpecs>(
    key: K,
    val: TeamAdminBuildSpecs[K]
  ) => {
    onUpdateConfig(
      sanitizeTeamAdminConfig({
        ...config,
        build: { ...config.build, [key]: val },
      })
    );
  };

  const updateSetup = <K extends keyof TeamAdminSetup>(
    key: K,
    val: TeamAdminSetup[K]
  ) => {
    onUpdateConfig(
      sanitizeTeamAdminConfig({
        ...config,
        setup: { ...config.setup, [key]: val },
      })
    );
  };

  const rakeMm = config.setup.rearRideHeightMm - config.setup.frontRideHeightMm;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Left: Team Identity, Livery, Projected Telemetry & Track Test Launcher */}
      <div className="lg:col-span-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
              <Sliders className="w-4 h-4 text-[#E10600]" />
              Team Administrator · Car Builder
            </h2>
            <p className="text-[11px] text-slate-400">
              Custom F1 chassis hardware, setup tuning &amp; live 3D garage preview.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              onUpdateConfig(
                sanitizeTeamAdminConfig({
                  ...DEFAULT_TEAM_ADMIN_CONFIG,
                  useCustomCarInRaces: config.useCustomCarInRaces,
                })
              )
            }
            className="p-2 rounded-md bg-[#0B0D11] hover:bg-[#1B202C] border border-white/15 text-slate-300 hover:text-white cursor-pointer"
            title="Reset Car Build & Setup to Default"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Team Identity + Livery Palette */}
        <div className="bg-[#0B0D11]/80 border border-white/10 rounded-lg p-3 space-y-2.5">
          <div className="grid grid-cols-12 gap-2">
            <div className="col-span-9">
              <label className="block text-[10px] font-mono uppercase tracking-wider text-slate-400 mb-1">
                Constructor Team Name
              </label>
              <input
                type="text"
                maxLength={32}
                value={config.customTeamName}
                onChange={(e) =>
                  onUpdateConfig({
                    ...config,
                    customTeamName: e.target.value.slice(0, 32),
                  })
                }
                onBlur={() => onUpdateConfig(sanitizeTeamAdminConfig(config))}
                className="w-full bg-[#131720] border border-white/15 rounded px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-[#E10600]"
              />
            </div>
            <div className="col-span-3">
              <label className="block text-[10px] font-mono uppercase tracking-wider text-slate-400 mb-1">
                Tag
              </label>
              <input
                type="text"
                maxLength={3}
                value={config.customShortName}
                onChange={(e) => {
                  const clean = e.target.value
                    .replace(/[^a-zA-Z0-9]/g, '')
                    .toUpperCase()
                    .slice(0, 3);
                  onUpdateConfig({ ...config, customShortName: clean });
                }}
                onBlur={() => onUpdateConfig(sanitizeTeamAdminConfig(config))}
                className="w-full bg-[#131720] border border-white/15 rounded px-2 py-1.5 text-xs font-mono uppercase text-center text-white focus:outline-none focus:border-[#E10600]"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { key: 'primaryColor', label: 'Primary' },
                { key: 'secondaryColor', label: 'Secondary' },
                { key: 'accentColor', label: 'Accent' },
              ] as const
            ).map((c) => (
              <label
                key={c.key}
                className="flex items-center justify-between gap-2 bg-[#131720] border border-white/10 rounded px-2 py-1.5 cursor-pointer"
              >
                <span className="text-[11px] text-slate-300">{c.label}</span>
                <input
                  type="color"
                  value={config[c.key]}
                  onChange={(e) =>
                    onUpdateConfig(
                      sanitizeTeamAdminConfig({
                        ...config,
                        [c.key]: e.target.value,
                      })
                    )
                  }
                  className="w-6 h-5 rounded border-0 bg-transparent cursor-pointer"
                />
              </label>
            ))}
          </div>

          <button
            type="button"
            onClick={() =>
              onUpdateConfig({
                ...config,
                useCustomCarInRaces: !config.useCustomCarInRaces,
              })
            }
            className={`w-full py-2 px-3 rounded-md border text-xs flex items-center justify-between transition-colors cursor-pointer ${
              config.useCustomCarInRaces
                ? 'bg-emerald-950/50 border-emerald-500/60 text-white'
                : 'bg-[#131720] border-white/12 text-slate-300 hover:border-white/30'
            }`}
          >
            <span className="font-semibold">Deploy Custom Team Car in Races</span>
            <span
              className={`font-mono text-[11px] font-bold ${
                config.useCustomCarInRaces ? 'text-emerald-400' : 'text-slate-400'
              }`}
            >
              {config.useCustomCarInRaces ? 'ACTIVE' : 'TEST ONLY'}
            </span>
          </button>
        </div>

        {/* Live Projected Telemetry Strip */}
        <div className="grid grid-cols-4 gap-2 text-center font-mono tabular-nums">
          <div className="bg-[#0B0D11]/80 border border-white/10 rounded-lg py-2 px-1.5">
            <div className="text-[10px] text-slate-400">Vmax</div>
            <div className="text-sm font-bold text-white">
              {projection.telemetry.projectedTopSpeedKmh}
            </div>
            <div className="text-[9px] text-cyan-300">G8 {projection.telemetry.gear8VmaxKmh}</div>
          </div>
          <div className="bg-[#0B0D11]/80 border border-white/10 rounded-lg py-2 px-1.5">
            <div className="text-[10px] text-slate-400">Peak Lat</div>
            <div className="text-sm font-bold text-emerald-400">
              {projection.telemetry.projectedCornerG}G
            </div>
            <div className="text-[9px] text-slate-400">Corner</div>
          </div>
          <div className="bg-[#0B0D11]/80 border border-white/10 rounded-lg py-2 px-1.5">
            <div className="text-[10px] text-slate-400">0–200</div>
            <div className="text-sm font-bold text-white">
              {projection.telemetry.zeroTo200Sec}s
            </div>
            <div className="text-[9px] text-slate-400">Launch</div>
          </div>
          <div className="bg-[#0B0D11]/80 border border-white/10 rounded-lg py-2 px-1.5">
            <div className="text-[10px] text-slate-400">Aero Bal</div>
            <div className="text-sm font-bold text-amber-300">
              {projection.telemetry.aeroBalanceFrontPct}%F
            </div>
            <div className="text-[9px] text-slate-400">
              Drag {projection.telemetry.dragCoefficientIndex}x
            </div>
          </div>
        </div>

        {/* Track Test Drive Launch Bar */}
        <div className="bg-[#0B0D11]/85 border border-white/12 rounded-lg p-3 space-y-2.5">
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block text-[10px] font-mono text-slate-400 mb-1">Circuit</label>
              <select
                value={testCircuit}
                onChange={(e) => onChangeTestCircuit(e.target.value as CircuitId)}
                className="w-full bg-[#131720] border border-white/15 rounded px-2 py-1.5 text-xs text-white"
              >
                {CIRCUIT_ORDER.map((cid) => (
                  <option key={cid} value={cid}>
                    {CIRCUITS[cid].country}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-mono text-slate-400 mb-1">Weather</label>
              <select
                value={testWeather}
                onChange={(e) => onChangeTestWeather(e.target.value as WeatherPreset)}
                className="w-full bg-[#131720] border border-white/15 rounded px-2 py-1.5 text-xs text-white"
              >
                <option value="clear">Clear Dry</option>
                <option value="overcast">Overcast</option>
                <option value="light_rain">Light Rain</option>
                <option value="heavy_rain">Heavy Storm</option>
                <option value="dynamic">Dynamic</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-mono text-slate-400 mb-1">Tire</label>
              <select
                value={testCompound}
                onChange={(e) => onChangeTestCompound(e.target.value as TireCompound)}
                className="w-full bg-[#131720] border border-white/15 rounded px-2 py-1.5 text-xs text-white"
              >
                {(Object.keys(TIRE_COMPOUND_SPECS) as TireCompound[]).map((comp) => (
                  <option key={comp} value={comp}>
                    {TIRE_COMPOUND_SPECS[comp].label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <button
            type="button"
            onClick={onLaunchTestDrive}
            className="w-full py-2.5 px-4 bg-[#E10600] hover:bg-[#c50500] text-white text-xs font-semibold uppercase tracking-wider rounded-md transition-colors cursor-pointer flex items-center justify-center gap-2"
          >
            <Play className="w-3.5 h-3.5" />
            Launch Track Test Drive ({CIRCUITS[testCircuit].country})
          </button>
        </div>
      </div>

      {/* Right: Track Setup Presets + 4-Section F1 Engineering Workbench */}
      <div className="lg:col-span-7 space-y-3 border-t lg:border-t-0 lg:border-l border-white/10 pt-4 lg:pt-0 lg:pl-5">
        {/* Preset Selector Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {TEAM_ADMIN_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() =>
                onUpdateConfig(
                  sanitizeTeamAdminConfig({
                    ...config,
                    build: { ...preset.build },
                    setup: { ...preset.setup },
                  })
                )
              }
              title={preset.summary}
              className="px-2.5 py-1.5 rounded-md bg-[#0B0D11]/80 hover:bg-[#1B202C] border border-white/10 hover:border-white/30 text-left transition-colors cursor-pointer"
            >
              <div className="text-[11px] font-semibold text-white truncate">{preset.label}</div>
              <div className="text-[10px] text-slate-400 truncate">Apply Spec</div>
            </button>
          ))}
        </div>

        {/* Workbench Sub-Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-white/10 pb-2">
          {(
            [
              { id: 'aero', label: 'Hardware & Aero', icon: Wind },
              { id: 'gearbox', label: 'Gearbox & Diff', icon: Cog },
              { id: 'suspension', label: 'Suspension & Camber', icon: Compass },
              { id: 'brakes', label: 'Brakes & Ballast', icon: Disc },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = section === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSection(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#E10600] text-white'
                    : 'bg-[#0B0D11] text-slate-400 hover:text-white border border-white/10'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Section 1: 3D Hardware Package & Wing Angles */}
        {section === 'aero' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="bg-[#0B0D11]/75 border border-white/10 rounded-lg p-2.5">
                <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                  Front Wing Spec (3D Geometry)
                </label>
                <select
                  value={config.build.frontWingSpec}
                  onChange={(e) => updateBuild('frontWingSpec', e.target.value as FrontWingSpec)}
                  className="w-full bg-[#131720] border border-white/15 rounded px-2.5 py-1.5 text-xs text-white"
                >
                  <option value="low_drag">Low-Drag Narrow Chord</option>
                  <option value="balanced">Balanced All-Rounder</option>
                  <option value="high_downforce">High-Downforce Deep Scoop</option>
                </select>
              </div>

              <div className="bg-[#0B0D11]/75 border border-white/10 rounded-lg p-2.5">
                <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                  Rear Wing Spec (3D Biplane)
                </label>
                <select
                  value={config.build.rearWingSpec}
                  onChange={(e) => updateBuild('rearWingSpec', e.target.value as RearWingSpec)}
                  className="w-full bg-[#131720] border border-white/15 rounded px-2.5 py-1.5 text-xs text-white"
                >
                  <option value="low_drag">Monza Skinny Spoon</option>
                  <option value="medium_biplane">Medium Biplane</option>
                  <option value="max_downforce">Monaco Max Downforce</option>
                </select>
              </div>

              <div className="bg-[#0B0D11]/75 border border-white/10 rounded-lg p-2.5">
                <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                  Sidepods &amp; Cooling Louvers
                </label>
                <select
                  value={config.build.sidepodSpec}
                  onChange={(e) => updateBuild('sidepodSpec', e.target.value as SidepodSpec)}
                  className="w-full bg-[#131720] border border-white/15 rounded px-2.5 py-1.5 text-xs text-white"
                >
                  <option value="slim_zero">Slim Zero-Pod (Min Drag)</option>
                  <option value="downwash">Downwash Undercut</option>
                  <option value="high_cooling">High-Cooling Louvers</option>
                </select>
              </div>

              <div className="bg-[#0B0D11]/75 border border-white/10 rounded-lg p-2.5">
                <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                  Venturi Floor Edge Package
                </label>
                <select
                  value={config.build.floorSpec}
                  onChange={(e) => updateBuild('floorSpec', e.target.value as FloorSpec)}
                  className="w-full bg-[#131720] border border-white/15 rounded px-2.5 py-1.5 text-xs text-white"
                >
                  <option value="high_clearance">High Clearance (Curb Safe)</option>
                  <option value="balanced_venturi">Balanced Venturi Tunnels</option>
                  <option value="extreme_seal">Extreme Ground-Effect Seal</option>
                </select>
              </div>
            </div>

            <div className="bg-[#0B0D11]/75 border border-white/10 rounded-lg p-2.5">
              <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                Power Unit &amp; ERS Calibration
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'quali_peak', title: 'Quali Peak', desc: '+3.5% ICE · High ERS Drain' },
                    { id: 'balanced_hybrid', title: 'Balanced Hybrid', desc: 'Optimal Race Output' },
                    { id: 'endurance_ers', title: 'Endurance MGU-K', desc: '+24% Regen · Cool PU' },
                  ] as const
                ).map((pu) => (
                  <button
                    key={pu.id}
                    type="button"
                    onClick={() => updateBuild('powerUnitSpec', pu.id as PowerUnitSpec)}
                    className={`p-2 rounded border text-left transition-colors cursor-pointer ${
                      config.build.powerUnitSpec === pu.id
                        ? 'bg-[#1B202C] border-[#E10600] text-white'
                        : 'bg-[#131720] border-white/10 text-slate-300 hover:border-white/30'
                    }`}
                  >
                    <div className="text-xs font-semibold flex items-center gap-1">
                      <Flame className="w-3 h-3 text-amber-400 shrink-0" />
                      {pu.title}
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5">{pu.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#0B0D11]/75 border border-white/10 rounded-lg p-3">
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-300">Front Wing Angle</span>
                  <span className="font-mono text-white font-semibold tabular-nums">
                    {config.setup.frontWingAngle}°
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={50}
                  value={config.setup.frontWingAngle}
                  onChange={(e) => updateSetup('frontWingAngle', Number(e.target.value))}
                  className="w-full accent-[#E10600]"
                />
              </div>
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-300">Rear Wing Angle</span>
                  <span className="font-mono text-white font-semibold tabular-nums">
                    {config.setup.rearWingAngle}°
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={50}
                  value={config.setup.rearWingAngle}
                  onChange={(e) => updateSetup('rearWingAngle', Number(e.target.value))}
                  className="w-full accent-[#E10600]"
                />
              </div>
            </div>
          </div>
        )}

        {/* Section 2: Gearbox Ratios & Differential */}
        {section === 'gearbox' && (
          <div className="space-y-3">
            <div className="bg-[#0B0D11]/75 border border-white/10 rounded-lg p-3 space-y-3">
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-300">Final Drive Ratio</span>
                  <span className="font-mono text-cyan-300 font-semibold tabular-nums">
                    {config.setup.finalDriveRatio.toFixed(2)}x (
                    {config.setup.finalDriveRatio > 1.03
                      ? 'Short Acceleration'
                      : config.setup.finalDriveRatio < 0.96
                        ? 'Long Top Speed'
                        : 'Balanced'}
                    )
                  </span>
                </div>
                <input
                  type="range"
                  min={0.88}
                  max={1.14}
                  step={0.01}
                  value={config.setup.finalDriveRatio}
                  onChange={(e) => updateSetup('finalDriveRatio', Number(e.target.value))}
                  className="w-full accent-[#E10600]"
                />
              </div>

              <div>
                <div className="text-[11px] font-mono uppercase text-slate-400 mb-1.5">
                  8-Speed Gear Spacing Curve
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'short_accel', label: 'Short Exit Pull' },
                      { id: 'balanced', label: 'Balanced FIA' },
                      { id: 'long_top_speed', label: 'Long Slipstream' },
                    ] as const
                  ).map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => updateSetup('gearSpacing', g.id as GearSpacingPreset)}
                      className={`py-2 px-2.5 rounded border text-xs font-semibold cursor-pointer ${
                        config.setup.gearSpacing === g.id
                          ? 'bg-[#1B202C] border-[#E10600] text-white'
                          : 'bg-[#131720] border-white/10 text-slate-400 hover:text-white'
                      }`}
                    >
                      {g.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-8 gap-1.5 pt-1 text-center font-mono text-[10px] tabular-nums">
                {projection.physics.gearRatios.map((ratio, idx) => (
                  <div
                    key={idx}
                    className="bg-[#131720] border border-white/10 rounded py-1.5 px-1"
                  >
                    <div className="text-slate-400">G{idx + 1}</div>
                    <div className="text-white font-bold">{ratio.toFixed(2)}</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#0B0D11]/75 border border-white/10 rounded-lg p-3">
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-300">On-Throttle Differential</span>
                  <span className="font-mono text-white font-semibold tabular-nums">
                    {config.setup.diffOnThrottle}%
                  </span>
                </div>
                <input
                  type="range"
                  min={50}
                  max={100}
                  value={config.setup.diffOnThrottle}
                  onChange={(e) => updateSetup('diffOnThrottle', Number(e.target.value))}
                  className="w-full accent-[#E10600]"
                />
                <div className="text-[10px] text-slate-400 mt-1">
                  Higher locks rear traction on corner exit; lower prevents snap oversteer.
                </div>
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-300">Off-Throttle Differential</span>
                  <span className="font-mono text-white font-semibold tabular-nums">
                    {config.setup.diffOffThrottle}%
                  </span>
                </div>
                <input
                  type="range"
                  min={40}
                  max={90}
                  value={config.setup.diffOffThrottle}
                  onChange={(e) => updateSetup('diffOffThrottle', Number(e.target.value))}
                  className="w-full accent-[#E10600]"
                />
                <div className="text-[10px] text-slate-400 mt-1">
                  Lower boosts turn-in rotation under braking; higher stabilizes entry.
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Section 3: Suspension, Ride Height / Rake & Camber */}
        {section === 'suspension' && (
          <div className="space-y-3">
            <div className="bg-[#0B0D11]/75 border border-white/10 rounded-lg p-3 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-white">Ride Height &amp; Rake Attitude</span>
                <span className="font-mono text-cyan-300 tabular-nums">
                  Rake +{rakeMm} mm (Live 3D Pitch)
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-slate-300">Front Ride Height</span>
                    <span className="font-mono text-white tabular-nums">
                      {config.setup.frontRideHeightMm} mm
                    </span>
                  </div>
                  <input
                    type="range"
                    min={15}
                    max={45}
                    value={config.setup.frontRideHeightMm}
                    onChange={(e) => updateSetup('frontRideHeightMm', Number(e.target.value))}
                    className="w-full accent-[#E10600]"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-slate-300">Rear Ride Height</span>
                    <span className="font-mono text-white tabular-nums">
                      {config.setup.rearRideHeightMm} mm
                    </span>
                  </div>
                  <input
                    type="range"
                    min={35}
                    max={75}
                    value={config.setup.rearRideHeightMm}
                    onChange={(e) => updateSetup('rearRideHeightMm', Number(e.target.value))}
                    className="w-full accent-[#E10600]"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#0B0D11]/75 border border-white/10 rounded-lg p-3">
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-300">Front Susp Stiffness</span>
                  <span className="font-mono text-white tabular-nums">
                    {config.setup.frontSuspStiffness}/10
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={10}
                  value={config.setup.frontSuspStiffness}
                  onChange={(e) => updateSetup('frontSuspStiffness', Number(e.target.value))}
                  className="w-full accent-[#E10600]"
                />
              </div>
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-300">Rear Susp Stiffness</span>
                  <span className="font-mono text-white tabular-nums">
                    {config.setup.rearSuspStiffness}/10
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={10}
                  value={config.setup.rearSuspStiffness}
                  onChange={(e) => updateSetup('rearSuspStiffness', Number(e.target.value))}
                  className="w-full accent-[#E10600]"
                />
              </div>
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-300">Front Wheel Camber</span>
                  <span className="font-mono text-white tabular-nums">
                    {config.setup.frontCamberDeg.toFixed(1)}°
                  </span>
                </div>
                <input
                  type="range"
                  min={-3.8}
                  max={-1.8}
                  step={0.1}
                  value={config.setup.frontCamberDeg}
                  onChange={(e) => updateSetup('frontCamberDeg', Number(e.target.value))}
                  className="w-full accent-cyan-400"
                />
              </div>
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-300">Rear Wheel Camber</span>
                  <span className="font-mono text-white tabular-nums">
                    {config.setup.rearCamberDeg.toFixed(1)}°
                  </span>
                </div>
                <input
                  type="range"
                  min={-2.4}
                  max={-0.8}
                  step={0.1}
                  value={config.setup.rearCamberDeg}
                  onChange={(e) => updateSetup('rearCamberDeg', Number(e.target.value))}
                  className="w-full accent-cyan-400"
                />
              </div>
            </div>
          </div>
        )}

        {/* Section 4: Brakes & Weight Ballast */}
        {section === 'brakes' && (
          <div className="space-y-3">
            <div className="bg-[#0B0D11]/75 border border-white/10 rounded-lg p-3 space-y-3">
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-300">Brake Bias (Front / Rear)</span>
                  <span className="font-mono text-white font-semibold tabular-nums">
                    {config.setup.brakeBiasPct}% Front / {100 - config.setup.brakeBiasPct}% Rear
                  </span>
                </div>
                <input
                  type="range"
                  min={52}
                  max={62}
                  value={config.setup.brakeBiasPct}
                  onChange={(e) => updateSetup('brakeBiasPct', Number(e.target.value))}
                  className="w-full accent-[#E10600]"
                />
                <div className="text-[10px] text-slate-400 mt-1">
                  Forward bias prevents rear lockups under heavy braking; rearward aids trail-braking turn-in.
                </div>
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-300">Brake Duct Cooling Aperture</span>
                  <span className="font-mono text-white font-semibold tabular-nums">
                    Level {config.setup.brakeDuctCooling} / 5
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={5}
                  value={config.setup.brakeDuctCooling}
                  onChange={(e) => updateSetup('brakeDuctCooling', Number(e.target.value))}
                  className="w-full accent-cyan-400"
                />
                <div className="text-[10px] text-slate-400 mt-1">
                  Higher aperture reduces rim/tire thermal spike at a small straight-line drag cost.
                </div>
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-300 flex items-center gap-1.5">
                    <Gauge className="w-3.5 h-3.5 text-amber-400" />
                    Chassis Weight Ballast Distribution
                  </span>
                  <span className="font-mono text-amber-300 font-semibold tabular-nums">
                    {config.setup.ballastFrontPct}% F / {100 - config.setup.ballastFrontPct}% R ·{' '}
                    {projection.physics.carMassKg} kg
                  </span>
                </div>
                <input
                  type="range"
                  min={44}
                  max={48}
                  value={config.setup.ballastFrontPct}
                  onChange={(e) => updateSetup('ballastFrontPct', Number(e.target.value))}
                  className="w-full accent-amber-400"
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

import { useEffect, useState } from 'react';
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Eye,
  Flag,
  Gamepad2,
  MessageSquare,
  Monitor,
  Radio,
  Settings,
  Smartphone,
  Trophy,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { useDeviceMode } from '../utils/deviceMode';

interface DriverTutorialModalProps {
  open: boolean;
  onClose: () => void;
}

type ControlPlatformTab = 'pc' | 'mobile';

const TOTAL_STEPS = 5;

function KeyCap({
  label,
  wide = false,
  accent = false,
}: {
  label: string;
  wide?: boolean;
  accent?: boolean;
}) {
  return (
    <span
      className={`inline-flex items-center justify-center h-8 rounded-md border font-mono text-[11px] font-bold tracking-wide select-none tabular-nums ${
        wide ? 'px-2.5 min-w-[52px]' : 'w-8'
      } ${
        accent
          ? 'bg-[#E10600]/20 border-[#E10600]/60 text-white shadow-[0_2px_0_rgba(225,6,0,0.4)]'
          : 'bg-[#0B0D11] border-white/20 text-slate-100 shadow-[0_2px_0_rgba(255,255,255,0.12)]'
      }`}
    >
      {label}
    </span>
  );
}

function PlatformTabs({
  value,
  onChange,
}: {
  value: ControlPlatformTab;
  onChange: (next: ControlPlatformTab) => void;
}) {
  return (
    <div className="inline-flex items-center bg-[#0B0D11] border border-white/15 rounded-md p-0.5 shrink-0">
      <button
        type="button"
        onClick={() => onChange('pc')}
        className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
          value === 'pc'
            ? 'bg-[#1D2330] text-white border border-white/15'
            : 'text-slate-400 hover:text-white border border-transparent'
        }`}
      >
        <Monitor className="w-3.5 h-3.5" />
        PC
      </button>
      <button
        type="button"
        onClick={() => onChange('mobile')}
        className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
          value === 'mobile'
            ? 'bg-[#1D2330] text-white border border-white/15'
            : 'text-slate-400 hover:text-white border border-transparent'
        }`}
      >
        <Smartphone className="w-3.5 h-3.5" />
        Mobile
      </button>
    </div>
  );
}

export default function DriverTutorialModal({ open, onClose }: DriverTutorialModalProps) {
  const { isTouchDevice } = useDeviceMode();
  const [step, setStep] = useState(0);
  const [platformTab, setPlatformTab] = useState<ControlPlatformTab>(
    isTouchDevice ? 'mobile' : 'pc'
  );

  // Reset to step 1 and auto-detect device whenever the tutorial opens
  useEffect(() => {
    if (!open) return;
    setStep(0);
    setPlatformTab(isTouchDevice ? 'mobile' : 'pc');
  }, [open, isTouchDevice]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowRight' || e.key === 'Enter') {
        if ((e.target as HTMLElement | null)?.tagName === 'BUTTON') return;
        e.preventDefault();
        setStep((prev) => Math.min(TOTAL_STEPS - 1, prev + 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setStep((prev) => Math.max(0, prev - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const isFirst = step === 0;
  const isLast = step === TOTAL_STEPS - 1;

  const stepMeta = [
    { label: 'Welcome', title: 'Welcome to the Grid' },
    { label: 'Driving', title: 'Steering, Throttle & Braking' },
    { label: 'Race Tech', title: 'Gears, DRS, ERS & Camera' },
    { label: 'Pit Stops', title: 'Pit Lane, Bays & Tires' },
    { label: 'Online', title: 'Multiplayer, Voice & Spectating' },
  ][step];

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0B0D11]/92 flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="driver-tutorial-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[92vh] bg-[#131720] border border-white/15 rounded-xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#0E1219] border-b border-white/10 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-[0.18em] text-[#E10600] font-semibold">
              <span>Apex Grid GP</span>
              <span className="text-slate-600">//</span>
              <span className="text-slate-400">Driver Briefing</span>
            </div>
            <h2
              id="driver-tutorial-title"
              className="font-display text-lg sm:text-xl font-bold text-white tracking-wide truncate mt-0.5"
            >
              {stepMeta.title}
            </h2>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="font-mono text-[11px] text-slate-400 tabular-nums whitespace-nowrap">
              {step + 1} / {TOTAL_STEPS}
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close tutorial"
              className="w-8 h-8 rounded-md bg-[#1B202C] hover:bg-[#252c3b] border border-white/10 text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Step progress strip */}
        <div className="grid grid-cols-5 gap-1.5 px-5 py-2.5 bg-[#0B0D11]/60 border-b border-white/8 shrink-0">
          {['Welcome', 'Driving', 'Race Tech', 'Pit Stops', 'Online'].map((label, idx) => (
            <button
              key={label}
              type="button"
              onClick={() => setStep(idx)}
              className="group flex flex-col gap-1 text-left cursor-pointer"
            >
              <span
                className={`h-1 w-full rounded-full transition-colors ${
                  idx === step
                    ? 'bg-[#E10600]'
                    : idx < step
                      ? 'bg-emerald-500/80'
                      : 'bg-white/12 group-hover:bg-white/25'
                }`}
              />
              <span
                className={`text-[10px] font-medium truncate hidden sm:block ${
                  idx === step
                    ? 'text-white'
                    : idx < step
                      ? 'text-slate-300'
                      : 'text-slate-500'
                }`}
              >
                {label}
              </span>
            </button>
          ))}
        </div>

        {/* Scrollable Card Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {step === 0 && (
            <>
              <p className="text-sm text-slate-300 leading-relaxed">
                Get up to speed on controls, pit strategy, and live multiplayer before you hit the
                lights. You can reopen this briefing anytime from{' '}
                <span className="text-white font-semibold">Settings</span> in the top bar.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="bg-[#0B0D11] border border-white/10 rounded-lg p-3.5 space-y-2">
                  <div className="w-8 h-8 rounded-md bg-[#E10600]/15 border border-[#E10600]/35 flex items-center justify-center text-[#E10600]">
                    <Flag className="w-4 h-4" />
                  </div>
                  <div className="font-display text-sm font-bold text-white uppercase tracking-wide">
                    Quick GP
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    Pick any circuit, lap count, weather, and starting tire for an instant race
                    against the full AI grid.
                  </p>
                </div>

                <div className="bg-[#0B0D11] border border-white/10 rounded-lg p-3.5 space-y-2">
                  <div className="w-8 h-8 rounded-md bg-amber-500/15 border border-amber-500/35 flex items-center justify-center text-amber-300">
                    <Trophy className="w-4 h-4" />
                  </div>
                  <div className="font-display text-sm font-bold text-white uppercase tracking-wide">
                    Championship
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    Earn prize money, upgrade car aero & power, manage contracts, and fight for the
                    season title.
                  </p>
                </div>

                <div className="bg-[#0B0D11] border border-white/10 rounded-lg p-3.5 space-y-2">
                  <div className="w-8 h-8 rounded-md bg-cyan-500/15 border border-cyan-500/35 flex items-center justify-center text-cyan-300">
                    <Users className="w-4 h-4" />
                  </div>
                  <div className="font-display text-sm font-bold text-white uppercase tracking-wide">
                    Multiplayer
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    Host or join private rooms with friends, track who is still live on track, talk
                    on radio, and spectate.
                  </p>
                </div>
              </div>

              <div className="bg-[#0B0D11]/80 border border-white/10 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 text-xs text-slate-300">
                  <Settings className="w-4 h-4 text-cyan-300 shrink-0" />
                  <span>
                    Top-bar <span className="text-white font-semibold">Settings</span> controls this
                    tutorial toggle, audio, graphics quality, and account deletion.
                  </span>
                </div>
                <span className="font-mono text-[10px] text-emerald-400 whitespace-nowrap">
                  AUTO-HIDES AFTER FIRST VIEW
                </span>
              </div>
            </>
          )}

          {step === 1 && (
            <>
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <p className="text-xs sm:text-sm text-slate-300">
                  Smooth inputs protect rear grip on corner exit and keep your tires alive longer.
                </p>
                <PlatformTabs value={platformTab} onChange={setPlatformTab} />
              </div>

              {platformTab === 'pc' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {/* Keycap diagram */}
                  <div className="bg-[#0B0D11] border border-white/10 rounded-lg p-4 flex flex-col items-center justify-center gap-3">
                    <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                      WASD or Arrow Keys
                    </div>
                    <div className="flex items-center gap-5">
                      <div className="flex flex-col items-center gap-1.5">
                        <KeyCap label="W" accent />
                        <div className="flex items-center gap-1.5">
                          <KeyCap label="A" />
                          <KeyCap label="S" />
                          <KeyCap label="D" />
                        </div>
                      </div>
                      <span className="text-[10px] font-mono text-slate-500">OR</span>
                      <div className="flex flex-col items-center gap-1.5">
                        <KeyCap label="↑" accent />
                        <div className="flex items-center gap-1.5">
                          <KeyCap label="←" />
                          <KeyCap label="↓" />
                          <KeyCap label="→" />
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-4 text-[10px] text-slate-400 font-mono">
                      <span>W/↑ Throttle</span>
                      <span>S/↓ Brake</span>
                      <span>A/D Steer</span>
                    </div>
                  </div>

                  {/* Action breakdown + gamepad */}
                  <div className="bg-[#0B0D11] border border-white/10 rounded-lg p-4 space-y-3">
                    <div className="space-y-2 text-xs">
                      <div className="flex items-center justify-between border-b border-white/8 pb-1.5">
                        <span className="text-slate-300">Accelerate</span>
                        <span className="font-mono text-white">W / Up Arrow</span>
                      </div>
                      <div className="flex items-center justify-between border-b border-white/8 pb-1.5">
                        <span className="text-slate-300">Brake &amp; Reverse</span>
                        <span className="font-mono text-white">S / Down Arrow</span>
                      </div>
                      <div className="flex items-center justify-between border-b border-white/8 pb-1.5">
                        <span className="text-slate-300">Steer Left / Right</span>
                        <span className="font-mono text-white">A, D / Left, Right</span>
                      </div>
                    </div>

                    <div className="pt-1">
                      <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider text-cyan-300 mb-1.5">
                        <Gamepad2 className="w-3.5 h-3.5" />
                        Gamepad Supported
                      </div>
                      <div className="text-[11px] text-slate-400 leading-relaxed">
                        <span className="text-slate-200 font-mono">RT/R2</span> Throttle ·{' '}
                        <span className="text-slate-200 font-mono">LT/L2</span> Brake ·{' '}
                        <span className="text-slate-200 font-mono">Left Stick / D-pad</span> Steer.
                        Remap buttons in Controls &amp; Assists.
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Mobile landscape HUD visual */}
                  <div className="bg-[#0B0D11] border border-white/15 rounded-xl p-3 relative overflow-hidden">
                    <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 text-center mb-2">
                      Landscape Touch Layout
                    </div>
                    <div className="aspect-[16/7] max-h-44 mx-auto rounded-lg border border-white/15 bg-gradient-to-b from-[#171E2B] via-[#111622] to-[#0B0D11] p-3 flex flex-col justify-between relative">
                      {/* Center horizon track hint */}
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 flex items-end justify-center opacity-35">
                        <div className="w-32 h-16 bg-slate-600/40 [clip-path:polygon(40%_0%,60%_0%,100%_100%,0%_100%)] border-t border-white/20" />
                      </div>
                      <div className="flex items-center justify-between relative z-10">
                        <span className="text-[10px] font-mono text-emerald-300 bg-[#0B0D11]/85 border border-emerald-500/30 rounded px-2 py-0.5">
                          AUTO GEAR
                        </span>
                        <span className="text-[10px] font-mono text-slate-300 bg-[#0B0D11]/85 border border-white/15 rounded px-2 py-0.5">
                          CAM / CHAT
                        </span>
                      </div>

                      <div className="flex items-end justify-between relative z-10">
                        <div className="flex items-center gap-2">
                          <div className="w-12 h-12 rounded-lg bg-[#1B2333]/90 border border-white/25 flex items-center justify-center font-mono text-base font-bold text-white">
                            ◄
                          </div>
                          <div className="w-12 h-12 rounded-lg bg-[#1B2333]/90 border border-white/25 flex items-center justify-center font-mono text-base font-bold text-white">
                            ►
                          </div>
                        </div>
                        <div className="flex items-end gap-2">
                          <div className="w-11 h-12 rounded-lg bg-red-600/25 border border-red-500/60 flex items-center justify-center font-mono text-[10px] font-bold text-red-200">
                            BRK
                          </div>
                          <div className="w-12 h-16 rounded-lg bg-emerald-600/25 border border-emerald-500/60 flex items-center justify-center font-mono text-[10px] font-bold text-emerald-200">
                            GAS
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px] text-slate-300">
                    <div className="bg-[#0B0D11] border border-white/10 rounded-lg p-2.5">
                      <span className="text-white font-semibold">Landscape Recommended:</span> Rotate
                      your phone sideways for full pedal and steering visibility.
                    </div>
                    <div className="bg-[#0B0D11] border border-white/10 rounded-lg p-2.5">
                      <span className="text-white font-semibold">Auto-Hide With Gamepad:</span>{' '}
                      Touch buttons disappear automatically if you connect a Bluetooth controller.
                    </div>
                  </div>
                </div>
              )}
            </>
          )}

          {step === 2 && (
            <>
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <p className="text-xs sm:text-sm text-slate-300">
                  Use <span className="text-cyan-300 font-semibold">DRS</span> inside activation
                  zones and hold <span className="text-amber-300 font-semibold">ERS</span> out of
                  corners to overtake.
                </p>
                <PlatformTabs value={platformTab} onChange={setPlatformTab} />
              </div>

              {platformTab === 'pc' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="bg-[#0B0D11] border border-white/10 rounded-lg p-3.5 space-y-2.5">
                    <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                      Power &amp; Aero
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-300">Shift Up</span>
                      <div className="flex items-center gap-1">
                        <KeyCap label="G" />
                        <span className="text-[10px] text-slate-500">/</span>
                        <KeyCap label="Shift" wide />
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-300">Shift Down</span>
                      <div className="flex items-center gap-1">
                        <KeyCap label="Q" />
                        <KeyCap label="E" />
                        <KeyCap label="Ctrl" wide />
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-cyan-300 font-medium">Toggle DRS Flap</span>
                      <KeyCap label="V" />
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-amber-300 font-medium">Hold ERS Overtake</span>
                      <KeyCap label="Space" wide accent />
                    </div>
                  </div>

                  <div className="bg-[#0B0D11] border border-white/10 rounded-lg p-3.5 space-y-2.5">
                    <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                      Camera, HUD &amp; Race
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-300">Cycle Camera</span>
                      <KeyCap label="C" />
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-300">Team Radio</span>
                      <KeyCap label="R" />
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-300">Timing Tower</span>
                      <KeyCap label="X" />
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-300">Replay / Pause</span>
                      <div className="flex items-center gap-1">
                        <KeyCap label="H" />
                        <KeyCap label="Esc" wide />
                      </div>
                    </div>
                  </div>

                  <div className="sm:col-span-2 bg-[#0B0D11]/80 border border-white/10 rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                    <span className="flex items-center gap-1.5 text-cyan-300 font-mono uppercase text-[10px]">
                      <Gamepad2 className="w-3.5 h-3.5" />
                      Gamepad
                    </span>
                    <span>
                      <strong className="text-slate-200 font-mono">RB/LB</strong> Gears ·{' '}
                      <strong className="text-slate-200 font-mono">Y/△</strong> DRS ·{' '}
                      <strong className="text-slate-200 font-mono">B/○</strong> ERS ·{' '}
                      <strong className="text-slate-200 font-mono">A/×</strong> Camera ·{' '}
                      <strong className="text-slate-200 font-mono">Start</strong> Pause
                    </span>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Left thumb cluster diagram showing ERS directly above DRS */}
                  <div className="bg-[#0B0D11] border border-white/10 rounded-lg p-4 flex items-center justify-around gap-4">
                    <div className="flex flex-col items-center gap-2">
                      <div className="w-16 h-9 rounded-lg bg-amber-500/20 border border-amber-400/60 flex items-center justify-center font-mono text-[11px] font-bold text-amber-200">
                        ERS
                      </div>
                      <div className="w-16 h-9 rounded-lg bg-cyan-500/20 border border-cyan-400/60 flex items-center justify-center font-mono text-[11px] font-bold text-cyan-200">
                        DRS
                      </div>
                      <span className="text-[10px] font-mono text-slate-500">LEFT SIDE</span>
                    </div>
                    <div className="text-[11px] text-slate-300 space-y-1.5 max-w-[175px]">
                      <div>
                        <span className="text-amber-300 font-semibold">Hold ERS</span> directly above
                        DRS for electric boost on straights.
                      </div>
                      <div>
                        <span className="text-cyan-300 font-semibold">Tap DRS</span> when the rear
                        wing indicator turns green inside zones.
                      </div>
                    </div>
                  </div>

                  <div className="bg-[#0B0D11] border border-white/10 rounded-lg p-4 space-y-2.5 text-xs">
                    <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                      Quick HUD Buttons
                    </div>
                    <div className="flex items-center justify-between border-b border-white/8 pb-1.5">
                      <span className="text-slate-300">Box This Lap</span>
                      <span className="font-mono px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[10px]">
                        PIT
                      </span>
                    </div>
                    <div className="flex items-center justify-between border-b border-white/8 pb-1.5">
                      <span className="text-slate-300">Gearbox</span>
                      <span className="font-mono text-emerald-300 text-[11px]">Automatic</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-300">Camera &amp; Chat</span>
                      <span className="font-mono text-slate-200 text-[11px]">Top Bar Toggles</span>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}

          {step === 3 && (
            <>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                Apex Grid GP features a real separated pit lane: the{' '}
                <span className="text-white font-semibold">fast lane</span> stays clear so you can
                drive past stopped rivals, while your car pulls diagonally into your{' '}
                <span className="text-amber-300 font-semibold">offset team bay</span>.
              </p>

              {/* Inline SVG top-down pit lane diagram */}
              <div className="bg-[#0B0D11] border border-white/15 rounded-lg p-3">
                <svg
                  viewBox="0 0 640 164"
                  className="w-full h-auto block"
                  role="img"
                  aria-label="Top-down pit lane diagram showing fast lane and offset team pit bays"
                >
                  {/* Main straight */}
                  <rect x="0" y="6" width="640" height="44" fill="#181F2C" />
                  <line
                    x1="0"
                    y1="50"
                    x2="640"
                    y2="50"
                    stroke="#E10600"
                    strokeWidth="2.5"
                    strokeDasharray="16 10"
                    opacity="0.7"
                  />
                  <text x="16" y="33" fill="#94A3B8" fontSize="11" fontFamily="monospace">
                    MAIN TRACK STRAIGHT
                  </text>

                  {/* Pit wall */}
                  <rect x="0" y="52" width="640" height="6" fill="#334155" />

                  {/* Fast lane */}
                  <rect x="0" y="58" width="640" height="36" fill="#141922" />
                  <text x="16" y="80" fill="#22D3EE" fontSize="10" fontFamily="monospace">
                    FAST LANE (CLEAR TRAFFIC)
                  </text>

                  {/* Divider line */}
                  <line
                    x1="0"
                    y1="94"
                    x2="640"
                    y2="94"
                    stroke="#CBD5E1"
                    strokeWidth="1.5"
                    strokeDasharray="8 6"
                  />

                  {/* Offset concrete working apron */}
                  <rect x="0" y="95" width="640" height="45" fill="#242B38" />
                  {/* Team boxes */}
                  <rect
                    x="220"
                    y="102"
                    width="82"
                    height="28"
                    rx="3"
                    fill="#111622"
                    stroke="#F59E0B"
                    strokeWidth="1.5"
                  />
                  <text
                    x="261"
                    y="120"
                    textAnchor="middle"
                    fill="#FCD34D"
                    fontSize="9"
                    fontFamily="monospace"
                  >
                    RIVAL BAY
                  </text>

                  <rect
                    x="410"
                    y="102"
                    width="82"
                    height="28"
                    rx="3"
                    fill="#111622"
                    stroke="#10B981"
                    strokeWidth="1.8"
                  />
                  <text
                    x="451"
                    y="120"
                    textAnchor="middle"
                    fill="#6EE7B7"
                    fontSize="9"
                    fontFamily="monospace"
                  >
                    YOUR BAY
                  </text>

                  {/* Passing car path in fast lane */}
                  <path
                    d="M 185 76 L 340 76 C 368 76, 382 116, 420 116"
                    fill="none"
                    stroke="#10B981"
                    strokeWidth="2.5"
                    strokeDasharray="6 4"
                  />
                  <rect x="242" y="69" width="34" height="14" rx="4" fill="#10B981" />
                  <circle cx="422" cy="116" r="4" fill="#10B981" />

                  {/* Rival car stopped in offset bay */}
                  <rect x="244" y="109" width="34" height="14" rx="4" fill="#F59E0B" opacity="0.85" />

                  {/* Garages */}
                  <rect x="0" y="140" width="640" height="20" fill="#0F172A" />
                  <text
                    x="320"
                    y="154"
                    textAnchor="middle"
                    fill="#64748B"
                    fontSize="9.5"
                    fontFamily="monospace"
                  >
                    TEAM GARAGES
                  </text>
                </svg>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="bg-[#0B0D11] border border-white/10 rounded-lg p-3 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                    <Wrench className="w-3.5 h-3.5 text-amber-300" />
                    Requesting a Pit Stop
                  </div>
                  <div className="text-[11px] text-slate-300 space-y-1">
                    <div>
                      <span className="font-mono text-white">P</span> (PC),{' '}
                      <span className="font-mono text-white">PIT</span> button (Mobile), or{' '}
                      <span className="font-mono text-white">D-Pad Up</span> (Gamepad) calls Box This
                      Lap.
                    </div>
                    <div className="text-slate-400">
                      Wait behind your teammate in the fast lane only if your own team bay is busy.
                    </div>
                  </div>
                </div>

                <div className="bg-[#0B0D11] border border-white/10 rounded-lg p-3 space-y-2">
                  <div className="text-xs font-semibold text-white">
                    Next-Stop Tire Compound (<span className="font-mono text-cyan-300">T</span> to
                    cycle)
                  </div>
                  <div className="grid grid-cols-5 gap-1.5 text-center">
                    {[
                      { key: '1', code: 'S', label: 'Soft', cls: 'border-red-500/70 text-red-300' },
                      {
                        key: '2',
                        code: 'M',
                        label: 'Med',
                        cls: 'border-amber-400/70 text-amber-200',
                      },
                      {
                        key: '3',
                        code: 'H',
                        label: 'Hard',
                        cls: 'border-slate-200/70 text-slate-100',
                      },
                      {
                        key: '4',
                        code: 'I',
                        label: 'Inter',
                        cls: 'border-emerald-400/70 text-emerald-300',
                      },
                      { key: '5', code: 'W', label: 'Wet', cls: 'border-blue-400/70 text-blue-300' },
                    ].map((t) => (
                      <div
                        key={t.key}
                        className={`bg-[#131720] border ${t.cls} rounded py-1.5 flex flex-col items-center`}
                      >
                        <span className="font-mono text-xs font-bold">{t.code}</span>
                        <span className="text-[9px] text-slate-400 font-mono">Key {t.key}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </>
          )}

          {step === 4 && (
            <>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                Race friends in private rooms with live track status, instant spectating, voice
                radio, and room chat.
              </p>

              {/* Simulated clean lobby status card */}
              <div className="bg-[#0B0D11] border border-white/15 rounded-lg p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
                  <span className="font-mono text-[11px] text-slate-400 uppercase tracking-wider">
                    Room Roster Example
                  </span>
                  <span className="px-2.5 py-1 rounded bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 text-[11px] font-semibold flex items-center gap-1.5">
                    <Eye className="w-3.5 h-3.5" />
                    Watch Live
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 text-xs py-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                    <span className="text-white font-medium truncate">Alex M.</span>
                  </div>
                  <span className="font-mono text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300">
                    IN RACE
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 text-xs py-1 border-t border-white/6">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2 h-2 rounded-full bg-slate-500 shrink-0" />
                    <span className="text-slate-300 font-medium truncate">Sam R.</span>
                  </div>
                  <span className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
                    WAITING IN LOBBY
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[11px]">
                <div className="bg-[#0B0D11] border border-white/10 rounded-lg p-3 space-y-1">
                  <div className="flex items-center gap-1.5 text-emerald-300 font-semibold">
                    <Eye className="w-3.5 h-3.5" />
                    Watch Live
                  </div>
                  <p className="text-slate-400 leading-relaxed">
                    Finished early or returned to the lobby? Jump straight back in to spectate
                    friends still racing.
                  </p>
                </div>

                <div className="bg-[#0B0D11] border border-white/10 rounded-lg p-3 space-y-1">
                  <div className="flex items-center gap-1.5 text-cyan-300 font-semibold">
                    <Radio className="w-3.5 h-3.5" />
                    Voice Radio
                  </div>
                  <p className="text-slate-400 leading-relaxed">
                    Toggle your mic in the lobby or on track to coordinate strategies and pit calls
                    in real time.
                  </p>
                </div>

                <div className="bg-[#0B0D11] border border-white/10 rounded-lg p-3 space-y-1">
                  <div className="flex items-center gap-1.5 text-amber-300 font-semibold">
                    <MessageSquare className="w-3.5 h-3.5" />
                    Room Chat
                  </div>
                  <p className="text-slate-400 leading-relaxed">
                    Send quick live messages inside the room — chat clears cleanly when the room
                    closes.
                  </p>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer navigation */}
        <div className="px-5 py-3 bg-[#0E1219] border-t border-white/10 flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="text-xs font-medium text-slate-400 hover:text-white transition-colors whitespace-nowrap cursor-pointer"
          >
            {isLast ? 'Close' : 'Skip Briefing'}
          </button>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isFirst}
              onClick={() => setStep((s) => Math.max(0, s - 1))}
              className="px-3 py-2 text-xs font-semibold rounded-md bg-[#1B202C] hover:bg-[#242b3b] border border-white/15 text-slate-200 flex items-center gap-1 transition-colors disabled:opacity-35 disabled:cursor-not-allowed whitespace-nowrap cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Back
            </button>

            {isLast ? (
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold uppercase tracking-wide rounded-md bg-[#E10600] hover:bg-[#c50500] text-white flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
              >
                Start Racing
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setStep((s) => Math.min(TOTAL_STEPS - 1, s + 1))}
                className="px-4 py-2 text-xs font-semibold uppercase tracking-wide rounded-md bg-[#E10600] hover:bg-[#c50500] text-white flex items-center gap-1 transition-colors whitespace-nowrap cursor-pointer"
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  CloudRain,
  ListOrdered,
  Maximize2,
  Minimize2,
  Pause,
  RotateCcw,
  Smartphone,
  Sun,
  Wrench,
  Zap,
} from 'lucide-react';
import type { CameraMode, TelemetrySnapshot } from '../types/game';
import { TIRE_COMPOUND_SPECS } from '../data/teamsAndCircuits';
import type { RaceEngine } from '../engine/RaceEngine';
import type { MobileSteerMode } from '../utils/deviceMode';

interface MobileRaceOverlayProps {
  engineRef: React.MutableRefObject<RaceEngine | null>;
  telemetry: TelemetrySnapshot | null;
  isPortrait: boolean;
  touchControlsActive: boolean;
  steerMode: MobileSteerMode;
  isTestDrive: boolean;
  isFullscreen: boolean;
  fullscreenSupported: boolean;
  showLeaderboard: boolean;
  paused: boolean;
  inActivePlay: boolean;
  onToggleFullscreen: () => void;
  onToggleLeaderboard: () => void;
  onTogglePitPanel: () => void;
  onTogglePause: () => void;
  onCycleCamera: (next: CameraMode) => void;
}

const CAMERA_ORDER: CameraMode[] = ['chase', 'tcam', 'cockpit', 'nose', 'broadcast'];

function vibrateTap(ms = 10) {
  try {
    navigator.vibrate?.(ms);
  } catch {
    // Ignore unsupported vibration APIs (e.g. iOS Safari)
  }
}

export default function MobileRaceOverlay({
  engineRef,
  telemetry,
  isPortrait,
  touchControlsActive,
  steerMode,
  isTestDrive,
  isFullscreen,
  fullscreenSupported,
  showLeaderboard,
  paused,
  inActivePlay,
  onToggleFullscreen,
  onToggleLeaderboard,
  onTogglePitPanel,
  onTogglePause,
  onCycleCamera,
}: MobileRaceOverlayProps) {
  const [dismissedPortrait, setDismissedPortrait] = useState(false);

  // Track active pointer IDs outside React state so drags never trigger re-renders
  const steerPointerRef = useRef<{ leftId: number | null; rightId: number | null }>({
    leftId: null,
    rightId: null,
  });
  const joyPointerRef = useRef<{
    id: number | null;
    originX: number;
    originY: number;
  }>({ id: null, originX: 0, originY: 0 });
  const joyKnobRef = useRef<HTMLDivElement>(null);
  const pedalPointerRef = useRef<{ gasId: number | null; brakeId: number | null }>({
    gasId: null,
    brakeId: null,
  });
  const ersPointerIdRef = useRef<number | null>(null);

  const [leftPressed, setLeftPressed] = useState(false);
  const [rightPressed, setRightPressed] = useState(false);
  const [gasPressed, setGasPressed] = useState(false);
  const [brakePressed, setBrakePressed] = useState(false);
  const [ersPressed, setErsPressed] = useState(false);

  // Clear all active touches if orientation/pause/mode changes or component unmounts
  useEffect(() => {
    if (!touchControlsActive || paused || !inActivePlay) {
      steerPointerRef.current = { leftId: null, rightId: null };
      joyPointerRef.current = { id: null, originX: 0, originY: 0 };
      pedalPointerRef.current = { gasId: null, brakeId: null };
      ersPointerIdRef.current = null;
      if (joyKnobRef.current) joyKnobRef.current.style.transform = 'translate(0px, 0px)';
      setLeftPressed(false);
      setRightPressed(false);
      setGasPressed(false);
      setBrakePressed(false);
      setErsPressed(false);
      engineRef.current?.clearTouchInput();
    }
  }, [touchControlsActive, paused, inActivePlay, engineRef]);

  useEffect(() => {
    const clearAll = () => {
      steerPointerRef.current = { leftId: null, rightId: null };
      joyPointerRef.current = { id: null, originX: 0, originY: 0 };
      pedalPointerRef.current = { gasId: null, brakeId: null };
      ersPointerIdRef.current = null;
      if (joyKnobRef.current) joyKnobRef.current.style.transform = 'translate(0px, 0px)';
      setLeftPressed(false);
      setRightPressed(false);
      setGasPressed(false);
      setBrakePressed(false);
      setErsPressed(false);
      engineRef.current?.clearTouchInput();
    };
    window.addEventListener('blur', clearAll);
    document.addEventListener('visibilitychange', clearAll);
    return () => {
      window.removeEventListener('blur', clearAll);
      document.removeEventListener('visibilitychange', clearAll);
      clearAll();
    };
  }, [engineRef]);

  // Block native mobile browser long-press popups (Download / Share / Reload / Copy) while racing
  useEffect(() => {
    if (!touchControlsActive || !inActivePlay || paused) return;
    const blockLongPressMenu = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      e.preventDefault();
    };
    window.addEventListener('contextmenu', blockLongPressMenu, { passive: false });
    document.addEventListener('selectstart', blockLongPressMenu, { passive: false });
    return () => {
      window.removeEventListener('contextmenu', blockLongPressMenu);
      document.removeEventListener('selectstart', blockLongPressMenu);
    };
  }, [touchControlsActive, inActivePlay, paused]);

  // Auto-reset portrait dismissal when rotated back to landscape
  useEffect(() => {
    if (!isPortrait && dismissedPortrait) {
      setDismissedPortrait(false);
    }
  }, [isPortrait, dismissedPortrait]);

  const syncButtonSteer = () => {
    const l = steerPointerRef.current.leftId !== null;
    const r = steerPointerRef.current.rightId !== null;
    setLeftPressed(l);
    setRightPressed(r);
    const val = l === r ? 0 : l ? -1 : 1;
    engineRef.current?.setTouchInput({ steer: val, analogSteer: false });
  };

  const handleLeftDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    steerPointerRef.current.leftId = e.pointerId;
    vibrateTap(8);
    syncButtonSteer();
  };

  const handleLeftUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (steerPointerRef.current.leftId !== e.pointerId) return;
    steerPointerRef.current.leftId = null;
    syncButtonSteer();
  };

  const handleRightDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    steerPointerRef.current.rightId = e.pointerId;
    vibrateTap(8);
    syncButtonSteer();
  };

  const handleRightUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (steerPointerRef.current.rightId !== e.pointerId) return;
    steerPointerRef.current.rightId = null;
    syncButtonSteer();
  };

  const maxJoyRadius = 42;
  const handleJoyDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (joyPointerRef.current.id !== null) return;
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    joyPointerRef.current = {
      id: e.pointerId,
      originX: rect.left + rect.width / 2,
      originY: rect.top + rect.height / 2,
    };
    const dx = Math.max(-maxJoyRadius, Math.min(maxJoyRadius, e.clientX - joyPointerRef.current.originX));
    const norm = dx / maxJoyRadius;
    const steer = Math.abs(norm) < 0.08 ? 0 : norm;
    if (joyKnobRef.current) joyKnobRef.current.style.transform = `translate(${dx}px, 0px)`;
    engineRef.current?.setTouchInput({ steer, analogSteer: true });
  };

  const handleJoyMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joyPointerRef.current.id !== e.pointerId) return;
    const dx = Math.max(-maxJoyRadius, Math.min(maxJoyRadius, e.clientX - joyPointerRef.current.originX));
    const norm = dx / maxJoyRadius;
    const steer = Math.abs(norm) < 0.08 ? 0 : Math.sign(norm) * Math.pow(Math.abs(norm), 1.15);
    if (joyKnobRef.current) joyKnobRef.current.style.transform = `translate(${dx}px, 0px)`;
    engineRef.current?.setTouchInput({ steer, analogSteer: true });
  };

  const handleJoyUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joyPointerRef.current.id !== e.pointerId) return;
    joyPointerRef.current.id = null;
    if (joyKnobRef.current) joyKnobRef.current.style.transform = 'translate(0px, 0px)';
    engineRef.current?.setTouchInput({ steer: 0, analogSteer: false });
  };

  const handleGasDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pedalPointerRef.current.gasId = e.pointerId;
    setGasPressed(true);
    engineRef.current?.setTouchInput({ throttle: 1 });
  };

  const handleGasUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (pedalPointerRef.current.gasId !== e.pointerId) return;
    pedalPointerRef.current.gasId = null;
    setGasPressed(false);
    engineRef.current?.setTouchInput({ throttle: 0 });
  };

  const handleBrakeDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pedalPointerRef.current.brakeId = e.pointerId;
    setBrakePressed(true);
    engineRef.current?.setTouchInput({ brake: 1 });
  };

  const handleBrakeUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (pedalPointerRef.current.brakeId !== e.pointerId) return;
    pedalPointerRef.current.brakeId = null;
    setBrakePressed(false);
    engineRef.current?.setTouchInput({ brake: 0 });
  };

  const handleErsDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    ersPointerIdRef.current = e.pointerId;
    setErsPressed(true);
    vibrateTap(8);
    engineRef.current?.setTouchInput({ ersHold: true });
  };

  const handleErsUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (ersPointerIdRef.current !== e.pointerId) return;
    ersPointerIdRef.current = null;
    setErsPressed(false);
    engineRef.current?.setTouchInput({ ersHold: false });
  };

  const handleCameraCycle = () => {
    if (!telemetry) return;
    vibrateTap(8);
    const idx = CAMERA_ORDER.indexOf(telemetry.cameraMode);
    const next = CAMERA_ORDER[(idx + 1) % CAMERA_ORDER.length];
    onCycleCamera(next);
  };

  const pitStage = telemetry?.pitStopHud?.stage ?? 'none';
  const inPitBox = pitStage === 'box' || pitStage === 'ready_release';
  const tireSpec = telemetry ? TIRE_COMPOUND_SPECS[telemetry.tires.compound] : null;
  const gearLabel = !telemetry
    ? 'N'
    : telemetry.gear === 0
      ? 'N'
      : telemetry.gear === -1
        ? 'R'
        : String(telemetry.gear);

  return (
    <>
      {/* Rotate-to-Landscape Prompt on Portrait Phones */}
      {isPortrait && !dismissedPortrait && inActivePlay && !paused && (
        <div className="fixed inset-0 z-50 bg-[#0B0D11]/98 flex flex-col items-center justify-center p-6 text-center mobile-touch-surface">
          <div className="w-16 h-16 rounded-2xl bg-[#131720] border border-white/15 flex items-center justify-center mb-4">
            <Smartphone className="w-8 h-8 text-[#E10600] rotate-90" />
          </div>
          <h2 className="font-display text-2xl font-bold text-white uppercase tracking-wide">
            Rotate Your Phone
          </h2>
          <p className="text-sm text-slate-300 max-w-xs mt-2">
            Apex Grid GP plays best in landscape with two-thumb steering and pedals.
          </p>
          <button
            type="button"
            onClick={() => setDismissedPortrait(true)}
            className="mt-6 px-5 py-2.5 rounded-lg bg-[#1B202C] border border-white/15 text-xs font-semibold text-slate-200 uppercase tracking-wider"
          >
            Continue Anyway
          </button>
        </div>
      )}

      {/* Compact Mobile Top Bar (<= 12% landscape height) */}
      {telemetry && inActivePlay && (
        <div
          className="fixed top-0 left-0 right-0 z-20 flex items-center justify-between gap-2 px-3 py-1.5 pointer-events-none"
          style={{
            paddingLeft: 'max(0.75rem, env(safe-area-inset-left))',
            paddingRight: 'max(0.75rem, env(safe-area-inset-right))',
            paddingTop: 'max(0.4rem, env(safe-area-inset-top))',
          }}
        >
          {/* Left Compact Telemetry Cluster */}
          <div className="flex items-center gap-2.5 bg-[#0B0D11]/92 border border-white/12 rounded-lg px-2.5 py-1">
            <div className="flex items-baseline gap-1 font-display font-bold text-white tabular-nums leading-none">
              {isTestDrive ? (
                <span className="text-xs text-cyan-300">TEST</span>
              ) : (
                <>
                  <span className="text-sm">P{telemetry.position}</span>
                  <span className="text-[10px] text-slate-400 font-normal">/{telemetry.totalCars}</span>
                </>
              )}
            </div>
            <span className="h-3.5 w-px bg-white/12" />
            <div className="font-mono text-[11px] font-bold text-slate-100 tabular-nums leading-none">
              L{telemetry.lap}/{telemetry.totalLaps}
            </div>
            <span className="h-3.5 w-px bg-white/12" />
            <div className="flex items-baseline gap-1 font-mono tabular-nums leading-none">
              <span className="text-sm font-bold text-white">{telemetry.speedKmh}</span>
              <span className="text-[9px] text-slate-400">KMH</span>
              <span className="text-xs font-bold text-amber-300 ml-1">G{gearLabel}</span>
            </div>
            {tireSpec && (
              <>
                <span className="h-3.5 w-px bg-white/12 hidden sm:block" />
                <div className="hidden sm:flex items-center gap-1 font-mono text-[10px] tabular-nums leading-none">
                  <span className="font-bold" style={{ color: tireSpec.color }}>
                    {tireSpec.short}
                  </span>
                  <span className="text-slate-200">{Math.round(100 - telemetry.tires.wear)}%</span>
                </div>
              </>
            )}
            <span className="h-3.5 w-px bg-white/12 hidden sm:block" />
            <div className="hidden sm:flex items-center gap-1 font-mono text-[10px] text-slate-300 tabular-nums leading-none">
              {telemetry.rainIntensity > 0.1 ? (
                <CloudRain className="w-3 h-3 text-cyan-400" />
              ) : (
                <Sun className="w-3 h-3 text-amber-400" />
              )}
              <span>{Math.round(telemetry.trackWetness * 100)}%</span>
            </div>
          </div>

          {/* Right Compact Quick Actions */}
          <div className="flex items-center gap-1.5 pointer-events-auto">
            <button
              type="button"
              onClick={handleCameraCycle}
              aria-label="Switch Camera"
              className="w-9 h-9 rounded-lg bg-[#0B0D11]/92 border border-white/15 flex items-center justify-center text-slate-100 active:bg-[#1B202C]"
            >
              <Camera className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                vibrateTap(8);
                onToggleLeaderboard();
              }}
              aria-label="Timing Tower"
              className={`w-9 h-9 rounded-lg border flex items-center justify-center ${
                showLeaderboard
                  ? 'bg-[#E10600]/90 border-[#E10600] text-white'
                  : 'bg-[#0B0D11]/92 border-white/15 text-slate-100'
              }`}
            >
              <ListOrdered className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                vibrateTap(10);
                onTogglePitPanel();
              }}
              aria-label="Pit Strategy"
              className={`w-9 h-9 rounded-lg border flex items-center justify-center ${
                telemetry.pitRequested
                  ? 'bg-[#E10600] border-[#E10600] text-white'
                  : 'bg-[#0B0D11]/92 border-white/15 text-slate-100'
              }`}
            >
              <Wrench className="w-4 h-4" />
            </button>
            {fullscreenSupported && (
              <button
                type="button"
                onClick={onToggleFullscreen}
                aria-label="Fullscreen"
                className="w-9 h-9 rounded-lg bg-[#0B0D11]/92 border border-white/15 flex items-center justify-center text-slate-100 active:bg-[#1B202C]"
              >
                {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                vibrateTap(8);
                onTogglePause();
              }}
              aria-label="Pause"
              className="w-9 h-9 rounded-lg bg-[#0B0D11]/92 border border-white/15 flex items-center justify-center text-white active:bg-[#1B202C]"
            >
              <Pause className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Optional Compact Timing Drawer on Mobile (toggled by Tower button) */}
      {telemetry && showLeaderboard && inActivePlay && !paused && (
        <div
          className="fixed top-12 left-3 z-20 w-44 bg-[#0B0D11]/94 border border-white/15 rounded-lg overflow-hidden pointer-events-none"
          style={{ left: 'max(0.75rem, env(safe-area-inset-left))' }}
        >
          <div className="px-2 py-1 bg-[#131720] border-b border-white/10 font-display text-[9px] font-bold uppercase tracking-wider text-slate-300">
            Live Order
          </div>
          <div className="divide-y divide-white/5">
            {telemetry.standings.slice(0, 8).map((row) => (
              <div
                key={row.id}
                className={`px-2 py-0.5 flex items-center justify-between text-[10px] font-mono tabular-nums ${
                  row.isPlayer ? 'bg-white/12 text-white font-bold' : 'text-slate-300'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="w-3 text-slate-400">{row.position}</span>
                  <span
                    className="w-1.5 h-2.5 rounded-[1px] shrink-0"
                    style={{ backgroundColor: row.teamColor }}
                  />
                  <span className="truncate">{row.code}</span>
                </div>
                <span className="text-[9px] text-slate-400">
                  {row.retired
                    ? 'DNF'
                    : row.position === 1
                      ? 'LDR'
                      : `+${row.gapSec.toFixed(1)}s`}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Multi-Touch Driving Controls (Hidden when gamepad connected, paused, or inside pit box) */}
      {touchControlsActive && telemetry && inActivePlay && !paused && !inPitBox && (
        <div
          onContextMenu={(e) => e.preventDefault()}
          className="fixed inset-x-0 bottom-0 z-20 flex items-end justify-between px-4 pb-3 pointer-events-none mobile-touch-surface"
          style={{
            paddingLeft: 'max(1rem, env(safe-area-inset-left))',
            paddingRight: 'max(1rem, env(safe-area-inset-right))',
            paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
          }}
        >
          {/* LEFT THUMB ZONE: ERS (above DRS) + DRS + Steering (Buttons or Floating Joystick) */}
          <div className="flex flex-col items-start gap-2 pointer-events-auto">
            <button
              type="button"
              draggable={false}
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={handleErsDown}
              onPointerUp={handleErsUp}
              onPointerCancel={handleErsUp}
              onLostPointerCapture={handleErsUp}
              className={`h-11 px-4 rounded-lg border font-mono text-xs font-bold uppercase tracking-wider flex items-center gap-2 mobile-touch-surface transition-transform active:scale-95 ${
                ersPressed || telemetry.ersActive
                  ? 'bg-cyan-400 border-cyan-100 text-black'
                  : 'bg-[#0B0D11]/82 border-cyan-500/45 text-cyan-200'
              }`}
            >
              <Zap className="w-3.5 h-3.5 pointer-events-none" />
              <span className="pointer-events-none">ERS</span>
              <span className="tabular-nums text-[10px] pointer-events-none">
                {telemetry.ersBattery}%
              </span>
            </button>

            <button
              type="button"
              draggable={false}
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={(e) => {
                e.preventDefault();
                vibrateTap(12);
                engineRef.current?.triggerTouchDrs();
              }}
              className={`h-11 px-4 rounded-lg border font-mono text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 mobile-touch-surface transition-transform active:scale-95 ${
                telemetry.drsActive
                  ? 'bg-emerald-500 border-emerald-200 text-black'
                  : telemetry.drsAvailable
                    ? 'bg-emerald-950/92 border-emerald-400 text-emerald-300'
                    : 'bg-[#0B0D11]/82 border-white/15 text-slate-400'
              }`}
            >
              <span className="pointer-events-none">DRS</span>
              <span className="text-[9px] pointer-events-none">
                {telemetry.drsActive ? 'OPEN' : telemetry.drsAvailable ? 'RDY' : 'OFF'}
              </span>
            </button>

            {steerMode === 'buttons' ? (
              <div className="flex items-center gap-2.5 pt-0.5">
                <button
                  type="button"
                  draggable={false}
                  aria-label="Steer Left"
                  onContextMenu={(e) => e.preventDefault()}
                  onPointerDown={handleLeftDown}
                  onPointerUp={handleLeftUp}
                  onPointerCancel={handleLeftUp}
                  onLostPointerCapture={handleLeftUp}
                  className={`w-[74px] h-[74px] rounded-2xl border flex items-center justify-center mobile-touch-surface transition-transform ${
                    leftPressed
                      ? 'bg-[#1B202C] border-white text-white scale-95'
                      : 'bg-[#0B0D11]/82 border-white/20 text-slate-100'
                  }`}
                >
                  <ChevronLeft className="w-9 h-9 pointer-events-none" />
                </button>
                <button
                  type="button"
                  draggable={false}
                  aria-label="Steer Right"
                  onContextMenu={(e) => e.preventDefault()}
                  onPointerDown={handleRightDown}
                  onPointerUp={handleRightUp}
                  onPointerCancel={handleRightUp}
                  onLostPointerCapture={handleRightUp}
                  className={`w-[74px] h-[74px] rounded-2xl border flex items-center justify-center mobile-touch-surface transition-transform ${
                    rightPressed
                      ? 'bg-[#1B202C] border-white text-white scale-95'
                      : 'bg-[#0B0D11]/82 border-white/20 text-slate-100'
                  }`}
                >
                  <ChevronRight className="w-9 h-9 pointer-events-none" />
                </button>
              </div>
            ) : (
              <div
                aria-label="Steering Joystick"
                onContextMenu={(e) => e.preventDefault()}
                onPointerDown={handleJoyDown}
                onPointerMove={handleJoyMove}
                onPointerUp={handleJoyUp}
                onPointerCancel={handleJoyUp}
                onLostPointerCapture={handleJoyUp}
                className="relative w-[136px] h-[84px] rounded-full bg-[#0B0D11]/82 border border-white/20 flex items-center justify-center mobile-touch-surface"
              >
                <div className="w-20 h-1 bg-white/15 rounded-full pointer-events-none" />
                <div
                  ref={joyKnobRef}
                  className="absolute w-14 h-14 rounded-full bg-[#1B202C] border-2 border-white/70 flex items-center justify-center shadow-lg pointer-events-none"
                >
                  <RotateCcw className="w-5 h-5 text-slate-200 rotate-90" />
                </div>
              </div>
            )}
          </div>

          {/* RIGHT THUMB ZONE: Dedicated Brake & Gas Pedals */}
          <div className="flex items-end gap-2.5 pointer-events-auto">
            <button
              type="button"
              draggable={false}
              aria-label="Brake Pedal"
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={handleBrakeDown}
              onPointerUp={handleBrakeUp}
              onPointerCancel={handleBrakeUp}
              onLostPointerCapture={handleBrakeUp}
              className={`w-[68px] h-[90px] rounded-2xl border flex flex-col items-center justify-center gap-1 font-mono text-[11px] font-bold uppercase tracking-wider mobile-touch-surface transition-transform ${
                brakePressed
                  ? 'bg-[#E10600] border-red-200 text-white scale-95'
                  : 'bg-[#0B0D11]/82 border-[#E10600]/65 text-red-300'
              }`}
            >
              <span className="pointer-events-none">BRK</span>
              <span className="text-[9px] opacity-80 pointer-events-none">STOP</span>
            </button>
            <button
              type="button"
              draggable={false}
              aria-label="Gas Pedal"
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={handleGasDown}
              onPointerUp={handleGasUp}
              onPointerCancel={handleGasUp}
              onLostPointerCapture={handleGasUp}
              className={`w-[74px] h-[112px] rounded-2xl border flex flex-col items-center justify-center gap-1 font-mono text-xs font-bold uppercase tracking-wider mobile-touch-surface transition-transform ${
                gasPressed
                  ? 'bg-emerald-500 border-emerald-100 text-black scale-95'
                  : 'bg-[#0B0D11]/82 border-emerald-500/65 text-emerald-300'
              }`}
            >
              <span className="pointer-events-none">GAS</span>
              <span className="text-[9px] opacity-80 pointer-events-none">GO</span>
            </button>
          </div>
        </div>
      )}
    </>
  );
}

import { useEffect, useRef, useState } from 'react';
import { GamepadMapping } from '../types/game';
import { selectActiveGamepad } from '../engine/input';
import { playGamepadUiSound } from '../utils/uiSounds';

interface GamepadUINavigatorProps {
  mapping?: GamepadMapping;
  deadzone?: number;
  muted?: boolean;
}

type NavDirection = 'up' | 'down' | 'left' | 'right';

interface ReticleState {
  visible: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  accent: 'default' | 'tab' | 'slider';
}

const REPEAT_INITIAL_MS = 320;
const REPEAT_INTERVAL_MS = 115;
const STICK_THRESHOLD = 0.56;
const DRIVE_EXIT_COOLDOWN_MS = 280;

const FOCUSABLE_SELECTOR = [
  'button:not([disabled]):not([aria-hidden="true"])',
  'a[href]:not([aria-hidden="true"])',
  'input:not([disabled]):not([type="hidden"]):not([aria-hidden="true"])',
  'select:not([disabled]):not([aria-hidden="true"])',
  'textarea:not([disabled]):not([aria-hidden="true"])',
  '[role="button"]:not([aria-disabled="true"]):not([aria-hidden="true"])',
  '[role="tab"]:not([aria-disabled="true"]):not([aria-hidden="true"])',
  '[tabindex]:not([tabindex="-1"]):not([disabled]):not([aria-hidden="true"])',
].join(', ');

function playNavHaptic(pad: Gamepad | null, strength = 0.14, duration = 26) {
  if (!pad) return;
  const actuator = (
    pad as Gamepad & {
      vibrationActuator?: {
        playEffect?: (
          type: string,
          params: {
            startDelay: number;
            duration: number;
            weakMagnitude: number;
            strongMagnitude: number;
          }
        ) => Promise<string>;
      };
    }
  ).vibrationActuator;
  if (!actuator?.playEffect) return;
  try {
    void actuator
      .playEffect('dual-rumble', {
        startDelay: 0,
        duration,
        weakMagnitude: strength,
        strongMagnitude: strength * 0.45,
      })
      .catch(() => {});
  } catch {
    // Ignore unsupported vibration actuators
  }
}

function isElementVisible(el: HTMLElement): boolean {
  if (el.closest('[data-gamepad-ignore="true"]')) return false;
  if (el.offsetParent === null) {
    const pos = window.getComputedStyle(el).position;
    if (pos !== 'fixed' && pos !== 'sticky') return false;
  }
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') {
    return false;
  }
  if (parseFloat(style.opacity || '1') <= 0.02) return false;
  const rect = el.getBoundingClientRect();
  return rect.width >= 6 && rect.height >= 6;
}

function parseZIndex(el: HTMLElement): number {
  const z = window.getComputedStyle(el).zIndex;
  const n = Number.parseInt(z, 10);
  return Number.isFinite(n) ? n : 0;
}

function findActiveScope(): HTMLElement {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>('[role="dialog"], .fixed.inset-0, .absolute.inset-0')
  );

  let best: HTMLElement | null = null;
  let bestZ = -1;

  for (const el of candidates) {
    if (el.dataset.gamepadLegend === 'true' || el.closest('[data-gamepad-ignore="true"]')) {
      continue;
    }
    if (!isElementVisible(el)) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < vw * 0.5 || rect.height < vh * 0.5) continue;
    const focusables = el.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
    let hasVisibleInteractive = false;
    for (let i = 0; i < focusables.length; i++) {
      if (isElementVisible(focusables[i])) {
        hasVisibleInteractive = true;
        break;
      }
    }
    if (!hasVisibleInteractive) continue;

    const isDialog = el.getAttribute('role') === 'dialog';
    const z = parseZIndex(el) + (isDialog ? 1000 : 0);
    if (z >= bestZ) {
      bestZ = z;
      best = el;
    }
  }

  return best ?? document.body;
}

function getFocusableInScope(scope: HTMLElement): HTMLElement[] {
  const all = Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return all.filter((el) => isElementVisible(el));
}

function findActiveTabButtons(scope: HTMLElement): HTMLElement[] {
  const explicit = Array.from(
    scope.querySelectorAll<HTMLElement>('[data-gamepad-tabs], [role="tablist"]')
  ).filter((c) => isElementVisible(c));

  const containers =
    explicit.length > 0
      ? explicit
      : Array.from(scope.querySelectorAll<HTMLElement>('nav')).filter((c) => isElementVisible(c));

  for (const container of containers) {
    const tabs = Array.from(
      container.querySelectorAll<HTMLElement>('button:not([disabled]), [role="tab"]:not([aria-disabled="true"])')
    ).filter((el) => isElementVisible(el));
    if (tabs.length >= 2) return tabs;
  }
  return [];
}

function isTabActive(el: HTMLElement): boolean {
  if (el.getAttribute('aria-selected') === 'true') return true;
  if (el.dataset.active === 'true') return true;
  const cls = el.className || '';
  if (typeof cls === 'string') {
    if (
      cls.includes('border-[#E10600]') ||
      cls.includes('border-cyan-400') ||
      cls.includes('border-amber-400') ||
      cls.includes('bg-[#E10600]')
    ) {
      return true;
    }
  }
  return false;
}

function findSpatialNeighbor(
  current: HTMLElement,
  candidates: HTMLElement[],
  dir: NavDirection
): HTMLElement | null {
  const cRect = current.getBoundingClientRect();
  const cx = cRect.left + cRect.width / 2;
  const cy = cRect.top + cRect.height / 2;

  let best: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const el of candidates) {
    if (el === current) continue;
    const r = el.getBoundingClientRect();
    const ex = r.left + r.width / 2;
    const ey = r.top + r.height / 2;
    const dx = ex - cx;
    const dy = ey - cy;

    let primary = 0;
    let perp = 0;
    let overlapsPerp = false;

    if (dir === 'right') {
      if (dx <= 4) continue;
      primary = dx;
      perp = Math.abs(dy);
      overlapsPerp = r.bottom > cRect.top + 4 && r.top < cRect.bottom - 4;
    } else if (dir === 'left') {
      if (dx >= -4) continue;
      primary = -dx;
      perp = Math.abs(dy);
      overlapsPerp = r.bottom > cRect.top + 4 && r.top < cRect.bottom - 4;
    } else if (dir === 'down') {
      if (dy <= 4) continue;
      primary = dy;
      perp = Math.abs(dx);
      overlapsPerp = r.right > cRect.left + 4 && r.left < cRect.right - 4;
    } else {
      if (dy >= -4) continue;
      primary = -dy;
      perp = Math.abs(dx);
      overlapsPerp = r.right > cRect.left + 4 && r.left < cRect.right - 4;
    }

    const score = primary + perp * (overlapsPerp ? 0.85 : 2.35);
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }

  return best;
}

function stepRangeInput(el: HTMLInputElement, deltaSign: -1 | 1): boolean {
  const min = el.min !== '' ? Number.parseFloat(el.min) : 0;
  const max = el.max !== '' ? Number.parseFloat(el.max) : 100;
  const rawStep = el.step && el.step !== 'any' ? Number.parseFloat(el.step) : (max - min) / 20;
  const step = Number.isFinite(rawStep) && rawStep > 0 ? rawStep : 1;
  const cur = Number.parseFloat(el.value);
  const next = Math.max(min, Math.min(max, (Number.isFinite(cur) ? cur : min) + deltaSign * step));
  if (Math.abs(next - cur) < 1e-6) return false;

  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  if (setter) {
    setter.call(el, String(Number(next.toFixed(4))));
  } else {
    el.value = String(Number(next.toFixed(4)));
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

function stepSelectInput(el: HTMLSelectElement, deltaSign: -1 | 1): boolean {
  if (el.options.length < 2) return false;
  const nextIdx = (el.selectedIndex + deltaSign + el.options.length) % el.options.length;
  if (nextIdx === el.selectedIndex) return false;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')?.set;
  if (setter) {
    setter.call(el, el.options[nextIdx].value);
  } else {
    el.selectedIndex = nextIdx;
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

function triggerBackAction(scope: HTMLElement): boolean {
  const explicit = scope.querySelector<HTMLElement>('[data-gamepad-back="true"]');
  if (explicit && isElementVisible(explicit)) {
    explicit.click();
    return true;
  }

  const escEv = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true });
  window.dispatchEvent(escEv);

  if (scope !== document.body) {
    const buttons = getFocusableInScope(scope).filter((el) => el.tagName === 'BUTTON');
    const backBtn = buttons.find((btn) => {
      const label = (btn.getAttribute('aria-label') || btn.textContent || '').trim().toLowerCase();
      return (
        label === 'close' ||
        label === 'cancel' ||
        label === 'back' ||
        label === 'dismiss' ||
        label === 'resume' ||
        label === 'resume race' ||
        label === 'skip' ||
        label.includes('close ') ||
        label.includes('skip press')
      );
    });
    if (backBtn) {
      backBtn.click();
      return true;
    }
  }
  return false;
}

/* Bespoke inline SVG F1 Steering-Wheel Hardware Glyphs */
function DPadGlyph() {
  return (
    <svg viewBox="0 0 22 22" className="w-[19px] h-[19px] shrink-0" aria-hidden="true">
      <circle cx="11" cy="11" r="10" fill="#171b24" stroke="rgba(255,255,255,0.18)" strokeWidth="1" />
      <path
        d="M9 4.5h4v4.5h4.5v4H13v4.5H9V13H4.5V9H9V4.5z"
        fill="#e2e8f0"
        fillOpacity="0.9"
      />
      <circle cx="11" cy="11" r="1.4" fill="#0b0e14" />
    </svg>
  );
}

function WheelButtonGlyph({ label, ringColor, textColor }: { label: string; ringColor: string; textColor: string }) {
  return (
    <svg viewBox="0 0 22 22" className="w-[19px] h-[19px] shrink-0" aria-hidden="true">
      <circle cx="11" cy="11" r="9.6" fill="#141821" stroke={ringColor} strokeWidth="2" />
      <circle cx="11" cy="11" r="7.2" fill="#0d1118" stroke="rgba(255,255,255,0.08)" strokeWidth="0.6" />
      <text
        x="11"
        y="14.2"
        textAnchor="middle"
        fill={textColor}
        fontSize="9.5"
        fontWeight="700"
        fontFamily="JetBrains Mono, ui-monospace, monospace"
      >
        {label}
      </text>
    </svg>
  );
}

function PaddleGlyph({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center justify-center px-1.5 h-[18px] rounded-[3px] bg-gradient-to-b from-[#2c3342] to-[#171b24] border border-white/25 font-mono text-[9.5px] font-bold tracking-wider text-slate-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.28)]">
      {label}
    </span>
  );
}

function DialGlyph() {
  return (
    <svg viewBox="0 0 22 22" className="w-[19px] h-[19px] shrink-0" aria-hidden="true">
      <circle cx="11" cy="11" r="9.5" fill="#171b24" stroke="rgba(245,158,11,0.72)" strokeWidth="1.6" />
      <path d="M8.4 11l2.4-2.3v4.6L8.4 11zm5.2 0l-2.4-2.3v4.6l2.4-2.3z" fill="#fbbf24" />
    </svg>
  );
}

export default function GamepadUINavigator({ mapping, deadzone = 0.16, muted = false }: GamepadUINavigatorProps) {
  const [connected, setConnected] = useState(false);
  const [driving, setDriving] = useState(false);
  const [hasTabs, setHasTabs] = useState(false);
  const [hasBack, setHasBack] = useState(false);
  const [sliderFocused, setSliderFocused] = useState(false);
  const [showLegend, setShowLegend] = useState(false);
  const [reticle, setReticle] = useState<ReticleState>({
    visible: false,
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    accent: 'default',
  });

  const mappingRef = useRef(mapping);
  mappingRef.current = mapping;
  const deadzoneRef = useRef(deadzone);
  deadzoneRef.current = deadzone;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  const focusedElRef = useRef<HTMLElement | null>(null);
  const reticleVisibleRef = useRef(false);
  const prevButtonsRef = useRef<boolean[]>([]);
  const holdDirRef = useRef<NavDirection | null>(null);
  const nextRepeatAtRef = useRef<number>(0);
  const wasDrivingRef = useRef(false);
  const cooldownUntilRef = useRef(0);
  const lastMetaCheckRef = useRef(0);
  const lastRectSigRef = useRef('');

  useEffect(() => {
    const hideReticle = () => {
      reticleVisibleRef.current = false;
      lastRectSigRef.current = '';
      setReticle((prev) => (prev.visible ? { ...prev, visible: false } : prev));
    };

    const syncReticleToEl = (el: HTMLElement | null) => {
      if (!el || !document.contains(el) || !isElementVisible(el)) {
        hideReticle();
        return;
      }
      const r = el.getBoundingClientRect();
      const pad = 4;
      const x = Math.round(r.left - pad);
      const y = Math.round(r.top - pad);
      const w = Math.round(r.width + pad * 2);
      const h = Math.round(r.height + pad * 2);
      const isSlider =
        (el instanceof HTMLInputElement && el.type === 'range') || el instanceof HTMLSelectElement;
      const isTab =
        el.getAttribute('role') === 'tab' || Boolean(el.closest('[data-gamepad-tabs], nav'));
      const accent: ReticleState['accent'] = isSlider ? 'slider' : isTab ? 'tab' : 'default';
      const sig = `${x}|${y}|${w}|${h}|${accent}`;
      if (sig === lastRectSigRef.current && reticleVisibleRef.current) return;
      lastRectSigRef.current = sig;
      reticleVisibleRef.current = true;
      setReticle({ visible: true, x, y, w, h, accent });
    };

    const setFocusTarget = (el: HTMLElement | null, scroll = true) => {
      focusedElRef.current = el;
      if (el) {
        el.focus({ preventScroll: true });
        if (scroll) {
          el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
        }
        const isSlider = el instanceof HTMLInputElement && el.type === 'range';
        const isSelect = el instanceof HTMLSelectElement;
        setSliderFocused(isSlider || isSelect);
        syncReticleToEl(el);
      } else {
        setSliderFocused(false);
        hideReticle();
      }
    };

    const onPointerDown = () => {
      hideReticle();
      setSliderFocused(false);
    };

    const onPadChange = () => {
      const pad = selectActiveGamepad(mappingRef.current);
      setConnected(Boolean(pad));
      if (!pad) {
        focusedElRef.current = null;
        hideReticle();
        setShowLegend(false);
      }
    };

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('gamepadconnected', onPadChange);
    window.addEventListener('gamepaddisconnected', onPadChange);
    onPadChange();

    let rafId = 0;

    const tick = (now: number) => {
      const pad = selectActiveGamepad(mappingRef.current);
      const isDrivingNow = document.body.dataset.gamepadDriving === '1';

      if (wasDrivingRef.current && !isDrivingNow) {
        cooldownUntilRef.current = now + DRIVE_EXIT_COOLDOWN_MS;
        prevButtonsRef.current = pad ? pad.buttons.map((b) => Boolean(b.pressed)) : [];
      }
      wasDrivingRef.current = isDrivingNow;

      setDriving((prev) => (prev !== isDrivingNow ? isDrivingNow : prev));
      setConnected((prev) => (prev !== Boolean(pad) ? Boolean(pad) : prev));

      if (!pad) {
        hideReticle();
        setShowLegend(false);
        rafId = window.requestAnimationFrame(tick);
        return;
      }

      if (isDrivingNow) {
        hideReticle();
        setShowLegend(false);
        prevButtonsRef.current = pad.buttons.map((b) => Boolean(b.pressed));
        holdDirRef.current = null;
        rafId = window.requestAnimationFrame(tick);
        return;
      }

      setShowLegend(true);

      // Keep reticle locked onto focused target during smooth scroll/resize
      if (reticleVisibleRef.current && focusedElRef.current) {
        syncReticleToEl(focusedElRef.current);
      }

      if (now - lastMetaCheckRef.current > 240) {
        lastMetaCheckRef.current = now;
        const scope = findActiveScope();
        const tabs = findActiveTabButtons(scope);
        setHasTabs(tabs.length >= 2);
        const modalOpen = scope !== document.body;
        const explicitBack = Boolean(scope.querySelector('[data-gamepad-back="true"]'));
        setHasBack(modalOpen || explicitBack);

        if (
          focusedElRef.current &&
          (!document.contains(focusedElRef.current) ||
            !scope.contains(focusedElRef.current) ||
            !isElementVisible(focusedElRef.current))
        ) {
          focusedElRef.current = null;
          hideReticle();
          setSliderFocused(false);
        }
      }

      if (now < cooldownUntilRef.current) {
        prevButtonsRef.current = pad.buttons.map((b) => Boolean(b.pressed));
        rafId = window.requestAnimationFrame(tick);
        return;
      }

      const prev = prevButtonsRef.current;
      const justBtn = (idx: number) => Boolean(pad.buttons[idx]?.pressed) && !Boolean(prev[idx]);

      const dz = Math.max(STICK_THRESHOLD, deadzoneRef.current + 0.25);
      const axX = pad.axes[0] ?? 0;
      const axY = pad.axes[1] ?? 0;
      let dir: NavDirection | null = null;
      if (pad.buttons[12]?.pressed) dir = 'up';
      else if (pad.buttons[13]?.pressed) dir = 'down';
      else if (pad.buttons[14]?.pressed) dir = 'left';
      else if (pad.buttons[15]?.pressed) dir = 'right';
      else if (Math.abs(axX) > dz || Math.abs(axY) > dz) {
        if (Math.abs(axX) > Math.abs(axY)) {
          dir = axX > 0 ? 'right' : 'left';
        } else {
          dir = axY > 0 ? 'down' : 'up';
        }
      }

      let fireDir: NavDirection | null = null;
      if (dir !== holdDirRef.current) {
        holdDirRef.current = dir;
        if (dir) {
          fireDir = dir;
          nextRepeatAtRef.current = now + REPEAT_INITIAL_MS;
        }
      } else if (dir && now >= nextRepeatAtRef.current) {
        fireDir = dir;
        nextRepeatAtRef.current = now + REPEAT_INTERVAL_MS;
      }

      const scope = findActiveScope();

      if (fireDir) {
        const cur = focusedElRef.current;
        const focusables = getFocusableInScope(scope);

        if (cur && document.contains(cur) && scope.contains(cur) && isElementVisible(cur)) {
          if ((fireDir === 'left' || fireDir === 'right') && cur instanceof HTMLInputElement && cur.type === 'range') {
            const changed = stepRangeInput(cur, fireDir === 'right' ? 1 : -1);
            if (changed) {
              playNavHaptic(pad, 0.08, 18);
              playGamepadUiSound(fireDir === 'right' ? 'tune_up' : 'tune_down', mutedRef.current);
            }
          } else if ((fireDir === 'left' || fireDir === 'right') && cur instanceof HTMLSelectElement) {
            const changed = stepSelectInput(cur, fireDir === 'right' ? 1 : -1);
            if (changed) {
              playNavHaptic(pad, 0.1, 20);
              playGamepadUiSound(fireDir === 'right' ? 'tune_up' : 'tune_down', mutedRef.current);
            }
          } else {
            const next = findSpatialNeighbor(cur, focusables, fireDir);
            if (next) {
              setFocusTarget(next, true);
              playNavHaptic(pad, 0.08, 16);
              playGamepadUiSound('move', mutedRef.current);
            }
          }
        } else if (focusables.length > 0) {
          const initial = focusables.find((el) => el.dataset.gamepadAutofocus === 'true') ?? focusables[0];
          setFocusTarget(initial, true);
          playNavHaptic(pad, 0.08, 16);
          playGamepadUiSound('move', mutedRef.current);
        }
      }

      // LB (4) / RB (5) paddle tab switching
      const lbPressed = justBtn(4);
      const rbPressed = justBtn(5);
      if (lbPressed || rbPressed) {
        const tabs = findActiveTabButtons(scope);
        if (tabs.length >= 2) {
          let activeIdx = tabs.findIndex(isTabActive);
          if (activeIdx < 0 && focusedElRef.current) {
            activeIdx = tabs.indexOf(focusedElRef.current);
          }
          if (activeIdx < 0) activeIdx = 0;
          const nextIdx = (activeIdx + (rbPressed ? 1 : -1) + tabs.length) % tabs.length;
          const targetTab = tabs[nextIdx];
          targetTab.click();
          setFocusTarget(targetTab, true);
          playNavHaptic(pad, 0.16, 26);
          playGamepadUiSound('tab', mutedRef.current);
        }
      }

      // A (0) confirm push-button
      if (justBtn(0)) {
        const cur = focusedElRef.current;
        if (cur && document.contains(cur) && scope.contains(cur) && isElementVisible(cur)) {
          if (
            cur instanceof HTMLInputElement &&
            (cur.type === 'text' ||
              cur.type === 'search' ||
              cur.type === 'number' ||
              cur.type === 'email' ||
              cur.type === 'password')
          ) {
            cur.focus();
          } else {
            cur.click();
          }
          playNavHaptic(pad, 0.2, 30);
          playGamepadUiSound('select', mutedRef.current);
        } else {
          const focusables = getFocusableInScope(scope);
          if (focusables.length > 0) {
            const initial = focusables.find((el) => el.dataset.gamepadAutofocus === 'true') ?? focusables[0];
            setFocusTarget(initial, true);
            playNavHaptic(pad, 0.1, 18);
            playGamepadUiSound('move', mutedRef.current);
          }
        }
      }

      // B (1) back push-button
      if (justBtn(1)) {
        const closed = triggerBackAction(scope);
        if (closed) {
          playNavHaptic(pad, 0.15, 24);
          playGamepadUiSound('back', mutedRef.current);
          focusedElRef.current = null;
          hideReticle();
          setSliderFocused(false);
        }
      }

      prevButtonsRef.current = pad.buttons.map((b) => Boolean(b.pressed));
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('gamepadconnected', onPadChange);
      window.removeEventListener('gamepaddisconnected', onPadChange);
    };
  }, []);

  if (!connected || driving || !showLegend) return null;

  const bracketColor =
    reticle.accent === 'slider'
      ? '#f59e0b'
      : reticle.accent === 'tab'
        ? '#e10600'
        : '#f8fafc';
  const bracketGlow =
    reticle.accent === 'slider'
      ? 'drop-shadow(0 0 6px rgba(245,158,11,0.55))'
      : reticle.accent === 'tab'
        ? 'drop-shadow(0 0 6px rgba(225,6,0,0.6))'
        : 'drop-shadow(0 0 6px rgba(248,250,252,0.45))';

  return (
    <>
      {/* Gliding F1 Corner-Bracket Telemetry Reticle */}
      <div
        aria-hidden="true"
        data-gamepad-ignore="true"
        className="f1-gamepad-reticle"
        style={{
          width: `${Math.max(0, reticle.w)}px`,
          height: `${Math.max(0, reticle.h)}px`,
          transform: `translate3d(${reticle.x}px, ${reticle.y}px, 0)`,
          opacity: reticle.visible ? 1 : 0,
          filter: bracketGlow,
        }}
      >
        {/* Top-left bracket */}
        <span
          className="absolute top-0 left-0 w-3 h-3 rounded-tl-[4px]"
          style={{
            borderTop: `2.5px solid ${bracketColor}`,
            borderLeft: `2.5px solid ${bracketColor}`,
          }}
        />
        {/* Top-right bracket */}
        <span
          className="absolute top-0 right-0 w-3 h-3 rounded-tr-[4px]"
          style={{
            borderTop: `2.5px solid ${bracketColor}`,
            borderRight: `2.5px solid ${bracketColor}`,
          }}
        />
        {/* Bottom-left bracket */}
        <span
          className="absolute bottom-0 left-0 w-3 h-3 rounded-bl-[4px]"
          style={{
            borderBottom: `2.5px solid ${bracketColor}`,
            borderLeft: `2.5px solid ${bracketColor}`,
          }}
        />
        {/* Bottom-right bracket */}
        <span
          className="absolute bottom-0 right-0 w-3 h-3 rounded-br-[4px]"
          style={{
            borderBottom: `2.5px solid ${bracketColor}`,
            borderRight: `2.5px solid ${bracketColor}`,
          }}
        />
      </div>

      {/* Sculpted F1 Carbon Steering-Wheel Bottom Dock */}
      <div
        data-gamepad-legend="true"
        data-gamepad-ignore="true"
        className="pointer-events-none fixed bottom-0 left-1/2 -translate-x-1/2 z-[95] flex flex-col items-center"
      >
        <div className="f1-carbon-dock border-x border-t border-white/15 px-7 pt-2 pb-2.5 flex items-center gap-5 whitespace-nowrap">
          {/* Subtle F1 Wheel Crown Rev-Bar Hairline */}
          <div
            aria-hidden="true"
            className="absolute top-0 left-1/2 -translate-x-1/2 w-[112px] h-[2px] flex items-center gap-[3px]"
          >
            <span className="flex-1 h-full bg-[#10b981]/80" />
            <span className="flex-1 h-full bg-[#10b981]/80" />
            <span className="flex-1 h-full bg-[#f59e0b]/85" />
            <span className="flex-1 h-full bg-[#f59e0b]/85" />
            <span className="flex-1 h-full bg-[#e10600]/95" />
            <span className="flex-1 h-full bg-[#e10600]/95" />
          </div>

          <div className="flex items-center gap-2">
            <DPadGlyph />
            <span className="font-display text-[11px] font-semibold tracking-wider uppercase text-slate-200">
              Navigate
            </span>
          </div>

          {sliderFocused && (
            <>
              <span className="h-3.5 w-px bg-white/12" aria-hidden="true" />
              <div className="flex items-center gap-2">
                <DialGlyph />
                <span className="font-display text-[11px] font-semibold tracking-wider uppercase text-amber-300">
                  Tune
                </span>
              </div>
            </>
          )}

          <span className="h-3.5 w-px bg-white/12" aria-hidden="true" />

          <div className="flex items-center gap-2">
            <WheelButtonGlyph label="A" ringColor="#10b981" textColor="#ecfdf5" />
            <span className="font-display text-[11px] font-semibold tracking-wider uppercase text-white">
              Select
            </span>
          </div>

          {hasBack && (
            <>
              <span className="h-3.5 w-px bg-white/12" aria-hidden="true" />
              <div className="flex items-center gap-2">
                <WheelButtonGlyph label="B" ringColor="#e10600" textColor="#fee2e2" />
                <span className="font-display text-[11px] font-semibold tracking-wider uppercase text-slate-200">
                  Back
                </span>
              </div>
            </>
          )}

          {hasTabs && (
            <>
              <span className="h-3.5 w-px bg-white/12" aria-hidden="true" />
              <div className="flex items-center gap-1.5">
                <PaddleGlyph label="LB" />
                <PaddleGlyph label="RB" />
                <span className="ml-0.5 font-display text-[11px] font-semibold tracking-wider uppercase text-slate-200">
                  Tabs
                </span>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

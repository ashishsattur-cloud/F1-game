import * as THREE from 'three';
import { AssistSettings, GamepadInputSource, GamepadMapping, TireCompound } from '../types/game';

export interface PolledInputState {
  throttle: number;
  brake: number;
  steer: number;
  shiftUp: boolean;
  shiftDown: boolean;
  drsToggle: boolean;
  ersHold: boolean;
  ersJustPressed: boolean;
  pitReleasePress: boolean;
  cameraCycle: boolean;
  pitToggle: boolean;
  pauseToggle: boolean;
  radioTrigger: boolean;
  leaderboardToggle: boolean;
  selectTireCompound: TireCompound | null;
  cycleTireOffset: -1 | 0 | 1;
  gamepadConnected: boolean;
  gamepadName: string;
  usingGamepadSteer: boolean;
  usingKeyboardInput: boolean;
}

export interface TouchInputState {
  steer: number; // -1..1
  throttle: number; // 0..1
  brake: number; // 0..1
  ersHold: boolean;
  /** True when steering comes from an analog joystick rather than digital L/R pads. */
  analogSteer?: boolean;
}

export interface DetectedGamepadInfo {
  index: number;
  id: string;
  mapping: string;
  axesCount: number;
  buttonsCount: number;
}

export function listPhysicalGamepads(): Gamepad[] {
  if (!navigator.getGamepads) return [];
  const raw = Array.from(navigator.getGamepads());
  return raw.filter(
    (p): p is Gamepad =>
      Boolean(p && p.connected && (p.axes.length >= 2 || p.buttons.length >= 4))
  );
}

export function selectActiveGamepad(mapping?: GamepadMapping): Gamepad | null {
  const pads = listPhysicalGamepads();
  if (pads.length === 0) return null;
  if (mapping?.preferredPadIndex !== null && mapping?.preferredPadIndex !== undefined) {
    const exact = pads.find((p) => p.index === mapping.preferredPadIndex);
    if (exact) return exact;
  }
  const standard = pads.find((p) => p.mapping === 'standard');
  return standard ?? pads[0];
}

export function readGamepadSource(pad: Gamepad, src: GamepadInputSource): number {
  if (src.type === 'button') {
    const btn = pad.buttons[src.index];
    if (!btn) return 0;
    return THREE.MathUtils.clamp(btn.value || (btn.pressed ? 1 : 0), 0, 1);
  }
  const rawVal = pad.axes[src.index];
  if (rawVal === undefined) return 0;
  // Normalize from restValue (-1 or 0) toward end (+1 or -1)
  if (Math.abs(src.restValue) > 0.5) {
    // Trigger axis resting at -1 (going to +1) or +1 (going to -1)
    const span = src.restValue < 0 ? 2 : -2;
    const norm = (rawVal - src.restValue) / span;
    return THREE.MathUtils.clamp(norm, 0, 1);
  }
  const delta = (rawVal - src.restValue) * src.activeSign;
  return THREE.MathUtils.clamp(delta, 0, 1);
}

export class InputManager {
  private keys = new Set<string>();
  private prevKeys = new Set<string>();
  private prevButtons: boolean[] = [];
  private smoothKeySteer = 0;
  private smoothKeyThrottle = 0;
  private smoothKeyBrake = 0;
  private smoothTouchSteer = 0;
  private smoothTouchThrottle = 0;
  private smoothTouchBrake = 0;
  private touchState: TouchInputState = {
    steer: 0,
    throttle: 0,
    brake: 0,
    ersHold: false,
    analogSteer: false,
  };
  private touchDrsLatched = false;
  private touchPitLatched = false;
  private lastRumbleMs = 0;
  private active = false;

  constructor() {
    this.onKeyDown = this.onKeyDown.bind(this);
    this.onKeyUp = this.onKeyUp.bind(this);
    this.onWindowBlur = this.onWindowBlur.bind(this);
  }

  public attach() {
    if (this.active) return;
    this.active = true;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
    window.addEventListener('gamepadconnected', this.onGamepadEvent);
    window.addEventListener('gamepaddisconnected', this.onGamepadEvent);
  }

  public detach() {
    if (!this.active) return;
    this.active = false;
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onWindowBlur);
    window.removeEventListener('gamepadconnected', this.onGamepadEvent);
    window.removeEventListener('gamepaddisconnected', this.onGamepadEvent);
    this.keys.clear();
    this.prevKeys.clear();
    this.clearTouchInput();
  }

  private onWindowBlur() {
    this.keys.clear();
    this.clearTouchInput();
  }

  public setTouchInput(partial: Partial<TouchInputState>) {
    this.touchState = { ...this.touchState, ...partial };
  }

  public triggerTouchDrs() {
    this.touchDrsLatched = true;
  }

  public triggerTouchPit() {
    this.touchPitLatched = true;
  }

  public clearTouchInput() {
    this.touchState = {
      steer: 0,
      throttle: 0,
      brake: 0,
      ersHold: false,
      analogSteer: false,
    };
    this.smoothTouchSteer = 0;
    this.smoothTouchThrottle = 0;
    this.smoothTouchBrake = 0;
    this.touchDrsLatched = false;
    this.touchPitLatched = false;
  }

  private onGamepadEvent = () => {
    // Reset previous button snapshot cleanly on hot-plug
    this.prevButtons = [];
  };

  private isTypingElement(el: Element | null): boolean {
    if (!el) return false;
    const tag = el.tagName;
    return (
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      (el as HTMLElement).isContentEditable
    );
  }

  private onKeyDown(e: KeyboardEvent) {
    if (this.isTypingElement(document.activeElement)) {
      this.keys.clear();
      return;
    }
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
      e.preventDefault();
    }
    this.keys.add(e.code);
  }

  private onKeyUp(e: KeyboardEvent) {
    this.keys.delete(e.code);
  }

  private justPressedKey(codes: string[]): boolean {
    return codes.some((c) => this.keys.has(c) && !this.prevKeys.has(c));
  }

  private isAnyKeyDown(codes: string[]): boolean {
    return codes.some((c) => this.keys.has(c));
  }

  public poll(assists: AssistSettings, dt: number, speedMs = 0): PolledInputState {
    const keyThrottleTarget = this.isAnyKeyDown(['KeyW', 'ArrowUp']) ? 1 : 0;
    const keyBrakeTarget = this.isAnyKeyDown(['KeyS', 'ArrowDown']) ? 1 : 0;
    const keyLeft = this.isAnyKeyDown(['KeyA', 'ArrowLeft']) ? -1 : 0;
    const keyRight = this.isAnyKeyDown(['KeyD', 'ArrowRight']) ? 1 : 0;
    const rawKeySteer = keyLeft + keyRight;

    const speedKmh = speedMs * 3.6;
    const speed01 = THREE.MathUtils.clamp((speedKmh - 90) / 245, 0, 1);
    // Slightly livelier keyboard steering/pedal response for a modest bump in challenge
    const maxKeySteer =
      rawKeySteer === 0
        ? 0
        : rawKeySteer *
          (assists.keyboardAssist ? THREE.MathUtils.lerp(1.0, 0.94, speed01) : 1.0);

    let steerDampRate: number;
    if (rawKeySteer === 0) {
      // Slightly less aggressive auto-centering when key is released
      steerDampRate = assists.keyboardAssist ? 14.5 : 18.0;
    } else if (
      Math.sign(rawKeySteer) !== Math.sign(this.smoothKeySteer) &&
      Math.abs(this.smoothKeySteer) > 0.06
    ) {
      // Responsive counter-steering when catching a slide
      steerDampRate = 19.0;
    } else {
      // Slightly sharper turn-in requiring cleaner tapping/rhythm on corners
      steerDampRate = assists.keyboardAssist
        ? THREE.MathUtils.lerp(13.2, 8.6, speed01)
        : 20.0;
    }

    this.smoothKeySteer = THREE.MathUtils.damp(this.smoothKeySteer, maxKeySteer, steerDampRate, dt);
    this.smoothKeyThrottle = THREE.MathUtils.damp(
      this.smoothKeyThrottle,
      keyThrottleTarget,
      keyThrottleTarget > this.smoothKeyThrottle ? 22 : 22,
      dt
    );
    this.smoothKeyBrake = THREE.MathUtils.damp(
      this.smoothKeyBrake,
      keyBrakeTarget,
      keyBrakeTarget > this.smoothKeyBrake ? 26 : 24,
      dt
    );

    let shiftUp = this.justPressedKey(['KeyG', 'ShiftLeft', 'ShiftRight']);
    let shiftDown = this.justPressedKey(['KeyQ', 'KeyE', 'ControlLeft', 'ControlRight']);
    let drsToggle = this.justPressedKey(['KeyV']);
    let ersHold = this.isAnyKeyDown(['Space']);
    let ersJustPressed = this.justPressedKey(['Space']);
    let pitReleasePress = ersJustPressed;
    let cameraCycle = this.justPressedKey(['KeyC']);
    let pitToggle = this.justPressedKey(['KeyP']);
    let pauseToggle = this.justPressedKey(['Escape']);
    let radioTrigger = this.justPressedKey(['KeyR']);
    let leaderboardToggle = this.justPressedKey(['KeyX']);

    let selectTireCompound: TireCompound | null = null;
    if (this.justPressedKey(['Digit1'])) selectTireCompound = 'soft';
    else if (this.justPressedKey(['Digit2'])) selectTireCompound = 'medium';
    else if (this.justPressedKey(['Digit3'])) selectTireCompound = 'hard';
    else if (this.justPressedKey(['Digit4'])) selectTireCompound = 'inter';
    else if (this.justPressedKey(['Digit5'])) selectTireCompound = 'wet';

    let cycleTireOffset: -1 | 0 | 1 = 0;
    if (this.justPressedKey(['KeyT'])) cycleTireOffset = 1;

    let throttle = this.smoothKeyThrottle;
    let brake = this.smoothKeyBrake;
    let steer = this.smoothKeySteer;

    let gamepadConnected = false;
    let gamepadName = '';
    let usingGamepadSteer = false;
    let usingTouch = false;
    const map = assists.gamepadMapping;
    const pad = selectActiveGamepad(map);

    // Merge mobile multi-touch input when active (smooth turn-in for digital pads, crisp direct response for joystick)
    if (!pad) {
      const ts = this.touchState;
      if (ts.analogSteer) {
        this.smoothTouchSteer = THREE.MathUtils.damp(this.smoothTouchSteer, ts.steer, 24, dt);
      } else {
        const tRate =
          Math.abs(ts.steer) < 0.02
            ? 18.0
            : Math.sign(ts.steer) !== Math.sign(this.smoothTouchSteer) &&
                Math.abs(this.smoothTouchSteer) > 0.06
              ? 18.0
              : THREE.MathUtils.lerp(11.0, 7.2, speed01);
        this.smoothTouchSteer = THREE.MathUtils.damp(this.smoothTouchSteer, ts.steer, tRate, dt);
      }
      this.smoothTouchThrottle = THREE.MathUtils.damp(
        this.smoothTouchThrottle,
        ts.throttle,
        ts.throttle > this.smoothTouchThrottle ? 18 : 26,
        dt
      );
      this.smoothTouchBrake = THREE.MathUtils.damp(
        this.smoothTouchBrake,
        ts.brake,
        ts.brake > this.smoothTouchBrake ? 22 : 28,
        dt
      );

      if (Math.abs(this.smoothTouchSteer) > Math.abs(steer)) {
        steer = this.smoothTouchSteer;
        usingTouch = true;
        if (ts.analogSteer) usingGamepadSteer = true;
      }
      if (this.smoothTouchThrottle > throttle) {
        throttle = this.smoothTouchThrottle;
        usingTouch = true;
      }
      if (this.smoothTouchBrake > brake) {
        brake = this.smoothTouchBrake;
        usingTouch = true;
      }
      if (ts.ersHold) ersHold = true;
      if (this.touchDrsLatched) {
        drsToggle = true;
        this.touchDrsLatched = false;
      }
      if (this.touchPitLatched) {
        pitToggle = true;
        this.touchPitLatched = false;
      }
    } else {
      // Controller connected: drop any stale latched touch taps
      this.touchDrsLatched = false;
      this.touchPitLatched = false;
    }

    if (pad) {
      gamepadConnected = true;
      gamepadName = pad.id;

      // 1. Steering: custom steerAxis + deadzone + progressive curve + D-pad fallback
      const rawX = (pad.axes[map.steerAxis] ?? 0) * (map.steerInvert ? -1 : 1);
      const dz = assists.gamepadDeadzone;
      if (Math.abs(rawX) > dz) {
        const norm = (Math.abs(rawX) - dz) / (1 - dz);
        const curved = Math.pow(norm, 1.35) * Math.sign(rawX);
        if (Math.abs(curved) >= Math.abs(steer) || rawKeySteer === 0) {
          steer = curved;
          usingGamepadSteer = true;
        }
      } else {
        // D-pad Left (14) / Right (15) fallback for digital gamepads
        const dLeft = pad.buttons[14]?.pressed ? -1 : 0;
        const dRight = pad.buttons[15]?.pressed ? 1 : 0;
        if (dLeft + dRight !== 0 && Math.abs(steer) < 0.1) {
          steer = (dLeft + dRight) * 0.85;
          usingGamepadSteer = true;
        }
      }

      // 2. Throttle & Brake (handles both trigger buttons and axis pedals)
      let padThrottle = readGamepadSource(pad, map.throttleSource);
      let padBrake = readGamepadSource(pad, map.brakeSource);

      // Smart fallback for non-standard gamepads if default RT/LT buttons are 0
      if (pad.mapping !== 'standard' && map.throttleSource.type === 'button' && padThrottle < 0.03) {
        // Check common secondary stick / trigger axis (axes[3] or axes[5])
        const ax3 = pad.axes[3];
        if (ax3 !== undefined && ax3 < -0.15) padThrottle = Math.min(1, Math.abs(ax3));
        if (ax3 !== undefined && ax3 > 0.15) padBrake = Math.max(padBrake, Math.min(1, ax3));
      }

      if (padThrottle > 0.04) throttle = Math.max(throttle, padThrottle);
      if (padBrake > 0.04) brake = Math.max(brake, padBrake);

      const justBtn = (idx: number) => {
        const cur = Boolean(pad.buttons[idx]?.pressed);
        const prev = Boolean(this.prevButtons[idx]);
        return cur && !prev;
      };

      // Action buttons: A (0) = Camera, X (2) = Leaderboard, RB/LB = Manual Shifts
      if (justBtn(map.shiftUpButton)) {
        shiftUp = true;
        pitReleasePress = true;
      }
      if (justBtn(map.shiftDownButton)) {
        shiftDown = true;
        pitReleasePress = true;
      }
      if (justBtn(map.drsButton)) drsToggle = true;
      if (pad.buttons[map.ersButton]?.pressed) ersHold = true;
      if (justBtn(map.ersButton)) {
        ersJustPressed = true;
        pitReleasePress = true;
      }
      if (justBtn(map.cameraButton)) cameraCycle = true;
      if (justBtn(2)) leaderboardToggle = true;
      if (justBtn(map.pauseButton)) pauseToggle = true;
      if (justBtn(map.pitButton)) pitToggle = true;
      // D-pad Down (button 13) cycles pit tire compound cleanly without colliding with D-pad L/R steering
      if (justBtn(13)) cycleTireOffset = 1;

      this.prevButtons.length = pad.buttons.length;
      for (let i = 0; i < pad.buttons.length; i++) this.prevButtons[i] = pad.buttons[i].pressed;
    } else {
      this.prevButtons.length = 0;
    }

    // Reuse the same Set so no new one is created every frame
    this.prevKeys.clear();
    this.keys.forEach((k) => this.prevKeys.add(k));

    return {
      throttle: THREE.MathUtils.clamp(throttle, 0, 1),
      brake: THREE.MathUtils.clamp(brake, 0, 1),
      steer: THREE.MathUtils.clamp(steer, -1, 1),
      shiftUp,
      shiftDown,
      drsToggle,
      ersHold,
      ersJustPressed,
      pitReleasePress,
      cameraCycle,
      pitToggle,
      pauseToggle,
      radioTrigger,
      leaderboardToggle,
      selectTireCompound,
      cycleTireOffset,
      gamepadConnected,
      gamepadName,
      usingGamepadSteer,
      usingKeyboardInput: !usingGamepadSteer && !usingTouch && !pad,
    };
  }

  public triggerHaptics(
    assists: AssistSettings,
    strongMagnitude: number,
    weakMagnitude: number,
    durationMs = 70,
    priority = false
  ) {
    const pad = selectActiveGamepad(assists.gamepadMapping);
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

    const now = performance.now();
    if (!priority && now - this.lastRumbleMs < 55) return;
    this.lastRumbleMs = now;

    const strong = THREE.MathUtils.clamp(strongMagnitude, 0, 1);
    const weak = THREE.MathUtils.clamp(weakMagnitude, 0, 1);
    if (strong < 0.02 && weak < 0.02) return;

    try {
      void actuator
        .playEffect('dual-rumble', {
          startDelay: 0,
          duration: Math.max(25, Math.min(350, durationMs)),
          weakMagnitude: weak,
          strongMagnitude: strong,
        })
        .catch(() => {});
    } catch {
      // Ignore unsupported actuator calls
    }
  }
}

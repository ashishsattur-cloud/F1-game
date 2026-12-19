import { useEffect, useState } from 'react';
import { listPhysicalGamepads } from '../engine/input';

export type MobileSteerMode = 'buttons' | 'joystick';

const STEER_MODE_KEY = 'apexgrid_mobile_steer_mode';

export function getSavedMobileSteerMode(): MobileSteerMode {
  try {
    const raw = window.localStorage.getItem(STEER_MODE_KEY);
    return raw === 'joystick' ? 'joystick' : 'buttons';
  } catch {
    return 'buttons';
  }
}

export function saveMobileSteerMode(mode: MobileSteerMode): void {
  try {
    window.localStorage.setItem(STEER_MODE_KEY, mode);
  } catch {
    // Ignore storage errors in private/restricted browsers
  }
}

function detectTouchPrimaryDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)')?.matches ?? false;
  const noHover = window.matchMedia?.('(hover: none)')?.matches ?? false;
  const maxTouch = navigator.maxTouchPoints ?? 0;
  const ua = navigator.userAgent ?? '';
  const mobileUa = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
  // Handles iPadOS Safari desktop-mode UA while avoiding touch-screen Windows laptops
  const iPadDesktop = /Macintosh/i.test(ua) && maxTouch > 1;
  return mobileUa || iPadDesktop || (coarse && noHover && maxTouch > 0);
}

function detectPortraitViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return window.innerHeight > window.innerWidth * 1.02;
}

export interface DeviceModeState {
  /** True on phones/tablets whose primary input is touch (false on desktop PCs). */
  isTouchDevice: boolean;
  /** True when the viewport is currently taller than it is wide. */
  isPortrait: boolean;
  /** True when at least one physical gamepad/controller is currently connected. */
  gamepadConnected: boolean;
  /** True only when touch controls should actively render (mobile/tablet AND no gamepad). */
  touchControlsActive: boolean;
}

export function useDeviceMode(): DeviceModeState {
  const [state, setState] = useState<DeviceModeState>(() => {
    const isTouchDevice = detectTouchPrimaryDevice();
    const isPortrait = detectPortraitViewport();
    const gamepadConnected =
      typeof navigator !== 'undefined' ? listPhysicalGamepads().length > 0 : false;
    return {
      isTouchDevice,
      isPortrait,
      gamepadConnected,
      touchControlsActive: isTouchDevice && !gamepadConnected,
    };
  });

  useEffect(() => {
    const refresh = () => {
      const isTouchDevice = detectTouchPrimaryDevice();
      const isPortrait = detectPortraitViewport();
      const gamepadConnected = listPhysicalGamepads().length > 0;
      setState((prev) => {
        const touchControlsActive = isTouchDevice && !gamepadConnected;
        if (
          prev.isTouchDevice === isTouchDevice &&
          prev.isPortrait === isPortrait &&
          prev.gamepadConnected === gamepadConnected &&
          prev.touchControlsActive === touchControlsActive
        ) {
          return prev;
        }
        return { isTouchDevice, isPortrait, gamepadConnected, touchControlsActive };
      });
    };

    const coarseMq = window.matchMedia?.('(pointer: coarse)');
    const hoverMq = window.matchMedia?.('(hover: none)');

    window.addEventListener('resize', refresh);
    window.addEventListener('orientationchange', refresh);
    window.addEventListener('gamepadconnected', refresh);
    window.addEventListener('gamepaddisconnected', refresh);
    coarseMq?.addEventListener?.('change', refresh);
    hoverMq?.addEventListener?.('change', refresh);

    // Lightweight fallback poll for browsers that don't always emit gamepadconnected promptly
    const padPoll = window.setInterval(refresh, 1500);

    return () => {
      window.removeEventListener('resize', refresh);
      window.removeEventListener('orientationchange', refresh);
      window.removeEventListener('gamepadconnected', refresh);
      window.removeEventListener('gamepaddisconnected', refresh);
      coarseMq?.removeEventListener?.('change', refresh);
      hoverMq?.removeEventListener?.('change', refresh);
      window.clearInterval(padPoll);
    };
  }, []);

  return state;
}

// Subtle modern minimal Web Audio UI ticks for gamepad menu navigation.
// Zero external asset fetches; lazily unlocked on first interaction.

export type UiSoundKind = 'move' | 'select' | 'back' | 'tab' | 'tune_up' | 'tune_down';

let sharedCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedCtx) {
    try {
      sharedCtx = new Ctor();
    } catch {
      return null;
    }
  }
  if (sharedCtx.state === 'suspended') {
    void sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

export function playGamepadUiSound(kind: UiSoundKind, muted = false) {
  if (muted) return;
  const ctx = getAudioContext();
  if (!ctx || ctx.state !== 'running') return;

  const now = ctx.currentTime;

  const tone = (
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    peakGain: number,
    type: OscillatorType = 'sine',
    delaySec = 0
  ) => {
    const start = now + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, start);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), start + durationSec);
    }
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(peakGain, start + Math.min(0.004, durationSec * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + durationSec + 0.008);
  };

  try {
    switch (kind) {
      case 'move':
        // Whisper-soft high-pass minimal directional tick
        tone(660, 520, 0.022, 0.032, 'sine');
        break;
      case 'select':
        // Crisp modern rising confirmation tap
        tone(620, 740, 0.034, 0.044, 'triangle');
        tone(930, 1080, 0.046, 0.034, 'sine', 0.022);
        break;
      case 'back':
        // Gentle muted descending click
        tone(500, 320, 0.042, 0.036, 'sine');
        break;
      case 'tab':
        // Clean light paddle shift tick
        tone(820, 680, 0.028, 0.038, 'triangle');
        break;
      case 'tune_up':
        tone(760, 820, 0.018, 0.026, 'sine');
        break;
      case 'tune_down':
        tone(580, 520, 0.018, 0.026, 'sine');
        break;
    }
  } catch {
    // Ignore transient browser audio restrictions
  }
}

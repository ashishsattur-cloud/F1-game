export class ProceduralF1Audio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineGain: GainNode | null = null;
  private oscPrimary: OscillatorNode | null = null;
  private oscHarmonic: OscillatorNode | null = null;
  private oscSub: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private turboOsc: OscillatorNode | null = null;
  private turboGain: GainNode | null = null;
  private curbGain: GainNode | null = null;
  private curbFilter: BiquadFilterNode | null = null;
  private screechGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private started = false;

  public unlock() {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = 0.45;
      master.connect(ctx.destination);
      this.masterGain = master;

      // V6 Turbo-Hybrid Engine Synth (fundamental + 2nd harmonic + sub-octave exhaust growl)
      const engineGain = ctx.createGain();
      engineGain.gain.value = 0;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 520;
      filter.Q.value = 3.4;

      const osc1 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.value = 95;

      const osc2 = ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.value = 190;

      const osc2Gain = ctx.createGain();
      osc2Gain.gain.value = 0.48;

      const oscSub = ctx.createOscillator();
      oscSub.type = 'triangle';
      oscSub.frequency.value = 48;

      const oscSubGain = ctx.createGain();
      oscSubGain.gain.value = 0.42;

      osc1.connect(filter);
      osc2.connect(osc2Gain);
      osc2Gain.connect(filter);
      oscSub.connect(oscSubGain);
      oscSubGain.connect(filter);
      filter.connect(engineGain);
      engineGain.connect(master);

      osc1.start();
      osc2.start();
      oscSub.start();

      // MGU-H Turbo Spool Whistle
      const turboOsc = ctx.createOscillator();
      turboOsc.type = 'sine';
      turboOsc.frequency.value = 2600;
      const turboGain = ctx.createGain();
      turboGain.gain.value = 0;
      turboOsc.connect(turboGain);
      turboGain.connect(master);
      turboOsc.start();

      this.oscPrimary = osc1;
      this.oscHarmonic = osc2;
      this.oscSub = oscSub;
      this.engineFilter = filter;
      this.engineGain = engineGain;
      this.turboOsc = turboOsc;
      this.turboGain = turboGain;

      // White noise buffer for tire screech, curb rumble & rain bed
      const bufSize = ctx.sampleRate * 2;
      const noiseBuf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < bufSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      const screechSrc = ctx.createBufferSource();
      screechSrc.buffer = noiseBuf;
      screechSrc.loop = true;
      const screechFilter = ctx.createBiquadFilter();
      screechFilter.type = 'bandpass';
      screechFilter.frequency.value = 1650;
      screechFilter.Q.value = 4.5;
      const screechGain = ctx.createGain();
      screechGain.gain.value = 0;
      screechSrc.connect(screechFilter);
      screechFilter.connect(screechGain);
      screechGain.connect(master);
      screechSrc.start();
      this.screechGain = screechGain;

      // Textured Curb & Off-Track Rumble Bed
      const curbSrc = ctx.createBufferSource();
      curbSrc.buffer = noiseBuf;
      curbSrc.loop = true;
      const curbFilter = ctx.createBiquadFilter();
      curbFilter.type = 'bandpass';
      curbFilter.frequency.value = 78;
      curbFilter.Q.value = 2.4;
      const curbGain = ctx.createGain();
      curbGain.gain.value = 0;
      curbSrc.connect(curbFilter);
      curbFilter.connect(curbGain);
      curbGain.connect(master);
      curbSrc.start();
      this.curbFilter = curbFilter;
      this.curbGain = curbGain;

      const rainSrc = ctx.createBufferSource();
      rainSrc.buffer = noiseBuf;
      rainSrc.loop = true;
      const rainFilter = ctx.createBiquadFilter();
      rainFilter.type = 'lowpass';
      rainFilter.frequency.value = 950;
      const rainGain = ctx.createGain();
      rainGain.gain.value = 0;
      rainSrc.connect(rainFilter);
      rainFilter.connect(rainGain);
      rainGain.connect(master);
      rainSrc.start();
      this.rainGain = rainGain;

      this.started = true;
    } catch {
      // Ignore audio init errors in restricted headless contexts
    }
  }

  public update(
    rpm: number,
    throttle: number,
    lateralSlip: number,
    rainIntensity: number,
    volume: number,
    muted: boolean,
    isActive: boolean,
    onCurb = false,
    offTrack = false,
    speedMs = 0,
    voiceDuckFactor = 1.0
  ) {
    if (!this.started || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const targetMaster = muted || !isActive ? 0 : volume * 0.5 * voiceDuckFactor;
    const timeConst = voiceDuckFactor < 0.95 ? 0.08 : 0.22;
    this.masterGain.gain.setTargetAtTime(targetMaster, now, timeConst);

    if (!isActive || muted) return;

    // F1 V6 RPM mapped to crisp high-rev harmonic frequencies
    const rpmNorm = Math.max(0, Math.min(1, (rpm - 3500) / 9200));
    const baseFreq = 72 + rpmNorm * 252;
    this.oscPrimary?.frequency.setTargetAtTime(baseFreq, now, 0.022);
    this.oscHarmonic?.frequency.setTargetAtTime(baseFreq * 1.99, now, 0.022);
    this.oscSub?.frequency.setTargetAtTime(baseFreq * 0.502, now, 0.025);
    this.engineFilter?.frequency.setTargetAtTime(380 + rpmNorm * 1850 + throttle * 620, now, 0.035);
    this.engineGain?.gain.setTargetAtTime(0.14 + throttle * 0.14 + rpmNorm * 0.09, now, 0.028);

    // Subtle MGU-H turbo spool whistle rising with boost load & high RPM
    this.turboOsc?.frequency.setTargetAtTime(2200 + rpmNorm * 3900 + throttle * 450, now, 0.06);
    this.turboGain?.gain.setTargetAtTime((0.008 + throttle * 0.024) * rpmNorm, now, 0.08);

    // Tire screech
    const screechLvl = Math.max(0, (lateralSlip - 0.14) * 0.25);
    this.screechGain?.gain.setTargetAtTime(Math.min(0.16, screechLvl), now, 0.05);

    // Curb / Gravel Rumble proportional to car speed
    const speedNorm = Math.max(0, Math.min(1, speedMs / 65));
    const rumbleGain = offTrack ? 0.22 * speedNorm : onCurb ? 0.16 * speedNorm : 0;
    const rumbleFreq = offTrack ? 58 + speedNorm * 28 : 74 + speedNorm * 46;
    this.curbFilter?.frequency.setTargetAtTime(rumbleFreq, now, 0.04);
    this.curbGain?.gain.setTargetAtTime(rumbleGain, now, 0.025);

    // Rain ambiance
    this.rainGain?.gain.setTargetAtTime(rainIntensity * 0.12, now, 0.2);
  }

  public playGearShift(upshift: boolean) {
    if (!this.started || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    // Primary mechanical shift thunk
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(upshift ? 340 : 210, now);
    osc.frequency.exponentialRampToValueAtTime(upshift ? 95 : 375, now + 0.068);
    g.gain.setValueAtTime(0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.072);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.078);

    // Upshift exhaust ignition-cut crack / downshift throttle blip
    const pop = this.ctx.createOscillator();
    const pg = this.ctx.createGain();
    pop.type = 'sawtooth';
    pop.frequency.setValueAtTime(upshift ? 165 : 290, now + 0.012);
    pop.frequency.exponentialRampToValueAtTime(upshift ? 58 : 420, now + 0.055);
    pg.gain.setValueAtTime(upshift ? 0.095 : 0.065, now + 0.012);
    pg.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    pop.connect(pg);
    pg.connect(this.masterGain);
    pop.start(now + 0.012);
    pop.stop(now + 0.065);
  }

  public playImpact(intensity: number) {
    if (!this.started || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(120, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.18);
    g.gain.setValueAtTime(Math.min(0.38, 0.12 + intensity * 0.02), now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.22);
  }

  public playPuddleSplash(intensity01: number) {
    if (!this.started || !this.ctx || !this.masterGain) return;
    const amt = Math.max(0, Math.min(1, intensity01));
    if (amt < 0.08) return;
    try {
      const now = this.ctx.currentTime;
      const dur = 0.26;
      const sampleCount = Math.floor(this.ctx.sampleRate * dur);
      const buf = this.ctx.createBuffer(1, sampleCount, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < sampleCount; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buf;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(950 + amt * 900, now);
      filter.frequency.exponentialRampToValueAtTime(480, now + dur);
      filter.Q.value = 0.9;

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.05 + amt * 0.11, now + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, now + dur);

      src.connect(filter);
      filter.connect(g);
      g.connect(this.masterGain);
      src.start(now);
      src.stop(now + dur + 0.02);
    } catch {
      // Ignore splash synthesis error
    }
  }

  public playStartBeep(lightsOut: boolean) {
    if (!this.started || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(lightsOut ? 880 : 440, now);
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (lightsOut ? 0.35 : 0.14));
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + (lightsOut ? 0.38 : 0.16));
  }

  public playTireSelectChirp() {
    if (!this.started || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1040, now);
    osc.frequency.setValueAtTime(1320, now + 0.045);
    g.gain.setValueAtTime(0.1, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  public playErsEngageChirp() {
    if (!this.started || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(860, now + 0.065);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.055, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  public playPitReleaseChirp() {
    if (!this.started || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(780, now);
    osc.frequency.setValueAtTime(1180, now + 0.04);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.085, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  public playAchievementUnlock() {
    if (!this.started || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const freqs = [587.33, 880.0, 1174.66];
    freqs.forEach((f, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const start = now + idx * 0.075;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, start);
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.13, start + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.36);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + 0.4);
    });
  }

  public playPodiumFanfare(isWin: boolean) {
    if (!this.started || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const notes = isWin
      ? [392.0, 493.88, 587.33, 783.99, 987.77] // G major triumphant F1 fanfare arpeggio
      : [392.0, 493.88, 587.33, 783.99];

    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const start = now + idx * 0.14;
      const dur = idx === notes.length - 1 ? 1.45 : 0.28;
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, start);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1800, start);
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.16, start + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, start + dur);
      osc.connect(filter);
      filter.connect(g);
      g.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + dur + 0.04);
    });
  }

  public playRadioTransmission(
    speaker: 'engineer' | 'driver' | 'crew',
    speechText: string,
    volume: number,
    muted: boolean
  ) {
    if (muted) return;

    // 1. Crisp F1 radio squelch + double-tone cue
    if (this.started && this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      const toneA = speaker === 'driver' ? 1280 : 1620;
      const toneB = speaker === 'driver' ? 1560 : 1960;

      [toneA, toneB].forEach((freq, i) => {
        if (!this.ctx || !this.masterGain) return;
        const start = now + i * 0.055;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, start);
        g.gain.setValueAtTime(0.08 * Math.max(0.2, volume), start);
        g.gain.exponentialRampToValueAtTime(0.001, start + 0.05);
        osc.connect(g);
        g.connect(this.masterGain);
        osc.start(start);
        osc.stop(start + 0.055);
      });
    }

    // 2. Spoken Team Radio voice alert via browser SpeechSynthesis
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(speechText);
        utter.rate = 1.12;
        utter.pitch = speaker === 'driver' ? 0.92 : speaker === 'crew' ? 1.04 : 0.98;
        utter.volume = Math.max(0, Math.min(1, volume * 0.85));
        window.speechSynthesis.speak(utter);
      }
    } catch {
      // Ignore speech synthesis errors in restricted environments
    }
  }

  public dispose() {
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // Ignore
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.started = false;
  }
}

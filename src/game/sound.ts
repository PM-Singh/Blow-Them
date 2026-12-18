class CartoonSoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private noiseBuffer: AudioBuffer | null = null;

  // Active charge loop nodes
  private chargeOsc: OscillatorNode | null = null;
  private chargeLfo: OscillatorNode | null = null;
  private chargeGain: GainNode | null = null;
  private lastSqueakStage = 0;

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (typeof window === 'undefined') return null;

    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    if (!this.noiseBuffer && this.ctx) {
      const sampleRate = this.ctx.sampleRate;
      const length = sampleRate * 1.5;
      const buf = this.ctx.createBuffer(1, length, sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buf;
    }

    return this.ctx;
  }

  public unlock(): void {
    this.ensureContext();
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      this.stopCharge();
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public updateCharge(isCharging: boolean, pressure: number): void {
    if (this.muted || !isCharging) {
      this.stopCharge();
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    if (!this.chargeOsc || !this.chargeGain || !this.chargeLfo) {
      const osc = ctx.createOscillator();
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      const gain = ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(140, now);

      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(9, now);
      lfoGain.gain.setValueAtTime(14, now);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.065, now + 0.08);

      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);
      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      lfo.start(now);

      this.chargeOsc = osc;
      this.chargeLfo = lfo;
      this.chargeGain = gain;
      this.lastSqueakStage = 0;
    }

    const t = Math.max(0, Math.min(1, pressure / 100));
    const targetFreq = 135 + t * 290;
    const wobbleSpeed = 8 + t * 22;
    this.chargeOsc.frequency.setTargetAtTime(targetFreq, now, 0.04);
    this.chargeLfo.frequency.setTargetAtTime(wobbleSpeed, now, 0.04);
    this.chargeGain.gain.setTargetAtTime(0.04 + t * 0.06, now, 0.05);

    // Funny tension squeaks at 50% and 90%
    if (pressure >= 50 && this.lastSqueakStage < 1) {
      this.lastSqueakStage = 1;
      this.playTinySqueak(460);
    } else if (pressure >= 90 && this.lastSqueakStage < 2) {
      this.lastSqueakStage = 2;
      this.playTinySqueak(680);
    }
  }

  public stopCharge(): void {
    this.lastSqueakStage = 0;
    if (this.chargeOsc && this.chargeGain && this.ctx) {
      const now = this.ctx.currentTime;
      try {
        this.chargeGain.gain.cancelScheduledValues(now);
        this.chargeGain.gain.setTargetAtTime(0.0001, now, 0.02);
        this.chargeOsc.stop(now + 0.06);
        this.chargeLfo?.stop(now + 0.06);
      } catch {
        // Ignore stopped oscillator
      }
    }
    this.chargeOsc = null;
    this.chargeLfo = null;
    this.chargeGain = null;
  }

  private playTinySqueak(startFreq: number): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(startFreq * 1.45, now + 0.07);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  public playFartBlast(power: number, overcharged: boolean): void {
    this.stopCharge();
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const p = Math.max(0.1, Math.min(1, power));
    const duration = 0.22 + p * 0.44;

    // 1. Brassy flutter-tongue cartoon fart oscillator
    const osc = ctx.createOscillator();
    const subOsc = ctx.createOscillator();
    const flutterLfo = ctx.createOscillator();
    const flutterGain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    const mainGain = ctx.createGain();

    osc.type = 'sawtooth';
    subOsc.type = 'square';

    const startHz = p < 0.35 ? 210 : p < 0.75 ? 128 : 96;
    const endHz = p < 0.35 ? 85 : p < 0.75 ? 52 : 34;

    osc.frequency.setValueAtTime(startHz, now);
    osc.frequency.exponentialRampToValueAtTime(endHz, now + duration);

    subOsc.frequency.setValueAtTime(startHz * 0.52, now);
    subOsc.frequency.exponentialRampToValueAtTime(endHz * 0.5, now + duration);

    // Lip-buzz modulation
    flutterLfo.type = 'sine';
    flutterLfo.frequency.setValueAtTime(22 + p * 18, now);
    flutterLfo.frequency.linearRampToValueAtTime(11, now + duration);
    flutterGain.gain.setValueAtTime(28 + p * 36, now);

    flutterLfo.connect(flutterGain);
    flutterGain.connect(osc.frequency);

    filter.type = 'lowpass';
    filter.Q.setValueAtTime(3.8, now);
    filter.frequency.setValueAtTime(550 + p * 750, now);
    filter.frequency.exponentialRampToValueAtTime(190, now + duration);

    mainGain.gain.setValueAtTime(0.01, now);
    mainGain.gain.linearRampToValueAtTime(0.24 + p * 0.14, now + 0.025);
    mainGain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(filter);
    subOsc.connect(filter);
    filter.connect(mainGain);
    mainGain.connect(ctx.destination);

    osc.start(now);
    subOsc.start(now);
    flutterLfo.start(now);
    osc.stop(now + duration + 0.03);
    subOsc.stop(now + duration + 0.03);
    flutterLfo.stop(now + duration + 0.03);

    // 2. Whoosh wind noise burst
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(420 + p * 500, now);
      bp.Q.setValueAtTime(1.4, now);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.18 + p * 0.2, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + duration * 0.9);

      noise.connect(bp);
      bp.connect(nGain);
      nGain.connect(ctx.destination);
      noise.start(now);
      noise.stop(now + duration);
    }

    // 3. Overcharged comical squeaky tail whistle!
    if (overcharged || p > 0.85) {
      const tail = ctx.createOscillator();
      const tailGain = ctx.createGain();
      tail.type = 'sine';
      const tailStart = now + duration * 0.65;
      tail.frequency.setValueAtTime(540, tailStart);
      tail.frequency.exponentialRampToValueAtTime(280, tailStart + 0.16);
      tailGain.gain.setValueAtTime(0.09, tailStart);
      tailGain.gain.exponentialRampToValueAtTime(0.001, tailStart + 0.17);
      tail.connect(tailGain);
      tailGain.connect(ctx.destination);
      tail.start(tailStart);
      tail.stop(tailStart + 0.18);
    }
  }

  public playHitBoing(power: number): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(210, now);
    osc.frequency.exponentialRampToValueAtTime(640 + power * 280, now + 0.14);
    osc.frequency.exponentialRampToValueAtTime(310, now + 0.28);

    gain.gain.setValueAtTime(0.15, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.32);
  }

  public playJump(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(260, now);
    osc.frequency.exponentialRampToValueAtTime(540, now + 0.11);
    gain.gain.setValueAtTime(0.1, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  public playSplash(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1600, now);
      lp.frequency.exponentialRampToValueAtTime(240, now + 0.45);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.28, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
      noise.connect(lp);
      lp.connect(gain);
      gain.connect(ctx.destination);
      noise.start(now);
      noise.stop(now + 0.52);
    }

    // Staggered comical water bloop bubbles
    const bubbleOffsets = [0.05, 0.12, 0.21, 0.31];
    bubbleOffsets.forEach((offset, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      const t = now + offset;
      osc.type = 'sine';
      const base = 340 + idx * 110;
      osc.frequency.setValueAtTime(base, t);
      osc.frequency.exponentialRampToValueAtTime(base * 1.9, t + 0.08);
      g.gain.setValueAtTime(0.09, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.1);
    });
  }

  public playKoDing(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = [659.25, 880, 1174.66];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      const t = now + i * 0.065;
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.11, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.24);
    });
  }
}

export const soundEngine = new CartoonSoundEngine();

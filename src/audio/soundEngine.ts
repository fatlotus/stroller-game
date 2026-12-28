export class SoundEngine {
  private ctx: AudioContext | null = null;
  public muted = false;

  private ensureCtx(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public unlock(): void {
    this.ensureCtx();
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    return this.muted;
  }

  public setPaused(paused: boolean): void {
    if (!this.ctx) return;
    if (paused) {
      this.ctx.suspend().catch(() => {});
    } else if (!this.muted) {
      this.ctx.resume().catch(() => {});
    }
  }

  private tone(
    freq: number,
    duration: number,
    type: OscillatorType = 'sine',
    gainLevel = 0.08,
    endFreq?: number,
    delay = 0,
  ): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainLevel, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  public tick(): void {
    this.tone(540, 0.055, 'triangle', 0.05, 420);
  }

  public venueChime(): void {
    this.tone(523.25, 0.16, 'triangle', 0.07, 523.25, 0);
    this.tone(659.25, 0.2, 'triangle', 0.07, 659.25, 0.08);
    this.tone(783.99, 0.26, 'sine', 0.07, 783.99, 0.16);
  }

  public feedCoo(): void {
    this.tone(440, 0.18, 'sine', 0.06, 560, 0);
    this.tone(587.33, 0.22, 'sine', 0.06, 660, 0.14);
  }

  public burpPat(hit: boolean): void {
    if (hit) {
      this.tone(180, 0.09, 'triangle', 0.11, 95);
      this.tone(587.33, 0.14, 'sine', 0.06, 698.46, 0.04);
    } else {
      this.tone(150, 0.12, 'sawtooth', 0.05, 90);
    }
  }

  public perfectBurp(): void {
    this.tone(523.25, 0.18, 'triangle', 0.08, 523.25, 0);
    this.tone(659.25, 0.18, 'triangle', 0.08, 659.25, 0.09);
    this.tone(783.99, 0.22, 'triangle', 0.08, 783.99, 0.18);
    this.tone(1046.5, 0.36, 'sine', 0.09, 1046.5, 0.28);
  }

  public angryAlert(stars: number): void {
    if (stars >= 4) {
      this.tone(360, 0.18, 'sawtooth', 0.06, 260, 0);
      this.tone(420, 0.18, 'sawtooth', 0.06, 290, 0.18);
    } else if (stars >= 2) {
      this.tone(290, 0.16, 'triangle', 0.06, 220);
    }
  }

  public napAchieved(): void {
    this.tone(130.81, 0.55, 'triangle', 0.12, 98, 0);
    this.tone(523.25, 0.45, 'sine', 0.07, 523.25, 0.06);
    this.tone(659.25, 0.5, 'sine', 0.07, 659.25, 0.18);
    this.tone(783.99, 0.65, 'sine', 0.08, 783.99, 0.3);
  }

  public meltdownBoom(): void {
    this.tone(110, 0.65, 'sawtooth', 0.12, 42, 0);
    this.tone(155, 0.45, 'triangle', 0.08, 72, 0.1);
  }

  public bump(): void {
    this.tone(115, 0.08, 'square', 0.05, 58);
  }

  public errandComplete(): void {
    this.tone(587.33, 0.14, 'triangle', 0.08, 587.33, 0);
    this.tone(783.99, 0.16, 'triangle', 0.08, 783.99, 0.07);
    this.tone(1174.66, 0.28, 'sine', 0.09, 1174.66, 0.15);
  }

  public listComplete(): void {
    this.tone(261.63, 0.48, 'triangle', 0.1, 261.63, 0);
    this.tone(523.25, 0.22, 'triangle', 0.08, 523.25, 0.04);
    this.tone(659.25, 0.22, 'triangle', 0.08, 659.25, 0.12);
    this.tone(783.99, 0.24, 'triangle', 0.09, 783.99, 0.2);
    this.tone(1046.5, 0.52, 'sine', 0.1, 1046.5, 0.3);
  }

  public diaperAlert(urgent: boolean): void {
    if (urgent) {
      this.tone(520, 0.12, 'sawtooth', 0.065, 390, 0);
      this.tone(620, 0.12, 'sawtooth', 0.065, 440, 0.14);
      this.tone(520, 0.14, 'sawtooth', 0.065, 350, 0.28);
    } else {
      this.tone(392, 0.16, 'triangle', 0.07, 329.63, 0);
      this.tone(440, 0.2, 'triangle', 0.07, 349.23, 0.14);
    }
  }

  public diaperChanged(): void {
    this.tone(587.33, 0.12, 'sine', 0.07, 659.25, 0);
    this.tone(783.99, 0.14, 'triangle', 0.07, 783.99, 0.09);
    this.tone(987.77, 0.28, 'sine', 0.08, 1046.5, 0.18);
  }
}

class SoundEngine {
  private ctx: AudioContext | null = null;
  private sfxVolume = 0.6;
  private musicVolume = 0.25;
  private muted = false;
  private musicTimer: number | null = null;
  private musicStep = 0;

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => undefined);
    }
    return this.ctx;
  }

  public setSettings(opts: { sfxVolume?: number; musicVolume?: number; muted?: boolean }): void {
    if (typeof opts.sfxVolume === 'number') this.sfxVolume = opts.sfxVolume;
    if (typeof opts.musicVolume === 'number') this.musicVolume = opts.musicVolume;
    if (typeof opts.muted === 'boolean') {
      this.muted = opts.muted;
      if (this.muted) this.stopMusic();
    }
  }

  public getSettings() {
    return { sfxVolume: this.sfxVolume, musicVolume: this.musicVolume, muted: this.muted };
  }

  private playTone(
    freq: number,
    endFreq: number,
    duration: number,
    type: OscillatorType,
    volumeMultiplier = 1,
    delay = 0,
  ): void {
    const ctx = this.ensureContext();
    if (!ctx || this.sfxVolume <= 0) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    const vol = Math.max(0.001, this.sfxVolume * 0.22 * volumeMultiplier);
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  public playEat(golden = false): void {
    if (golden) {
      this.playTone(660, 990, 0.11, 'triangle', 1.1);
      this.playTone(990, 1320, 0.16, 'sine', 1.1, 0.07);
    } else {
      this.playTone(520, 780, 0.09, 'sine', 0.85);
    }
  }

  public playGrow(): void {
    this.playTone(340, 560, 0.12, 'triangle', 0.6);
  }

  public playPowerUp(): void {
    this.playTone(440, 880, 0.12, 'sawtooth', 0.65);
    this.playTone(660, 1180, 0.18, 'triangle', 0.85, 0.08);
  }

  public playBoost(): void {
    this.playTone(170, 290, 0.12, 'sawtooth', 0.45);
  }

  public playCollision(): void {
    this.playTone(220, 48, 0.34, 'sawtooth', 1.25);
    this.playTone(130, 35, 0.42, 'square', 0.9, 0.04);
  }

  public playVictory(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, i) => {
      this.playTone(n, n * 1.02, 0.22, 'triangle', 0.95, i * 0.11);
    });
  }

  public playUiClick(): void {
    this.playTone(640, 840, 0.05, 'sine', 0.4);
  }

  public startMusic(): void {
    if (this.muted || this.musicVolume <= 0 || this.musicTimer !== null) return;
    const bassNotes = [110, 110, 130.81, 146.83, 98, 98, 130.81, 164.81];
    const arpNotes = [440, 523.25, 659.25, 783.99, 659.25, 523.25, 440, 392];

    this.musicTimer = window.setInterval(() => {
      if (this.muted || this.musicVolume <= 0) return;
      const ctx = this.ensureContext();
      if (!ctx) return;

      const idx = this.musicStep % bassNotes.length;
      const now = ctx.currentTime;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(bassNotes[idx], now);
      const bVol = Math.max(0.001, this.musicVolume * 0.11);
      gain.gain.setValueAtTime(bVol, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.28);

      if (this.musicStep % 2 === 0) {
        const arp = ctx.createOscillator();
        const aGain = ctx.createGain();
        arp.type = 'sine';
        arp.frequency.setValueAtTime(arpNotes[(this.musicStep / 2) % arpNotes.length], now);
        const aVol = Math.max(0.001, this.musicVolume * 0.06);
        aGain.gain.setValueAtTime(aVol, now);
        aGain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
        arp.connect(aGain);
        aGain.connect(ctx.destination);
        arp.start(now);
        arp.stop(now + 0.24);
      }

      this.musicStep += 1;
    }, 280);
  }

  public stopMusic(): void {
    if (this.musicTimer !== null) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
  }
}

export const soundEngine = new SoundEngine();

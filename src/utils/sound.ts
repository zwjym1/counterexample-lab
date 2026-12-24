/**
 * 全离线 Web Audio 合成音效：
 * 木质啪嗒 / 滑稽重击连音 / 金属链条警报 / 锁链崩断 / 扫描波。
 * AudioContext 只在用户首次手势后创建，避免浏览器自动播放告警。
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private unlocked = false;
  private noiseBuffer: AudioBuffer | null = null;
  private _enabled = true;

  constructor() {
    if (typeof window !== 'undefined') {
      try {
        const saved = window.localStorage.getItem('tribunal-sound');
        if (saved === 'off') this._enabled = false;
      } catch {
        // 忽略本地存储不可用
      }
      const unlock = (): void => {
        this.unlocked = true;
        if (this._enabled) this.ensureContext();
      };
      window.addEventListener('pointerdown', unlock, { once: true, capture: true });
      window.addEventListener('keydown', unlock, { once: true, capture: true });
    }
  }

  get enabled(): boolean {
    return this._enabled;
  }

  setEnabled(enabled: boolean): void {
    this._enabled = enabled;
    try {
      window.localStorage.setItem('tribunal-sound', enabled ? 'on' : 'off');
    } catch {
      // 忽略
    }
    if (enabled) {
      this.unlocked = true;
      this.ensureContext();
    }
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(enabled ? 0.5 : 0, this.ctx.currentTime, 0.03);
    }
  }

  toggle(): boolean {
    this.setEnabled(!this._enabled);
    return this._enabled;
  }

  private ensureContext(): AudioContext | null {
    if (!this._enabled) return null;
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => undefined);
      }
      return this.ctx;
    }
    try {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      const ctx = new Ctor();
      const master = ctx.createGain();
      master.gain.value = 0.5;
      master.connect(ctx.destination);
      this.ctx = ctx;
      this.master = master;
      const length = Math.floor(ctx.sampleRate * 1.2);
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buffer;
      return ctx;
    } catch {
      return null;
    }
  }

  private noise(duration: number, gainPeak: number, filterType: BiquadFilterType, freq: number, q = 1): void {
    if (!this._enabled || !this.unlocked) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.master || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freq, now);
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, gainPeak), now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    src.start(now);
    src.stop(now + duration + 0.02);
  }

  private tone(
    freq: number,
    startOffset: number,
    duration: number,
    gainPeak: number,
    type: OscillatorType = 'sine',
    endFreq?: number,
  ): void {
    if (!this._enabled || !this.unlocked) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.master) return;
    const now = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, gainPeak), now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(now);
    osc.stop(now + duration + 0.03);
  }

  /** 筹码 / 木牌落桌：短促木质啪嗒 */
  woodTap(pitch = 1): void {
    this.noise(0.055, 0.22, 'bandpass', 1050 * pitch, 2.4);
    this.tone(190 * pitch, 0, 0.075, 0.22, 'triangle', 110 * pitch);
    this.tone(420 * pitch, 0.004, 0.035, 0.08, 'sine', 280 * pitch);
  }

  /** 规则卡牌拍落桌侧：更厚实的木击 + 纸声 */
  cardSlam(): void {
    this.noise(0.09, 0.3, 'bandpass', 560, 1.6);
    this.noise(0.14, 0.12, 'highpass', 1800);
    this.tone(128, 0, 0.16, 0.34, 'triangle', 62);
  }

  /** 钻空子成功的滑稽重击连音 */
  comedicThud(): void {
    const notes = [330, 262, 208, 156];
    notes.forEach((freq, index) => {
      this.tone(freq, index * 0.085, 0.18, 0.24, 'triangle', freq * 0.82);
      this.noise(0.05, 0.1, 'lowpass', 700 + index * 60, 0.8);
    });
    this.tone(72, 0.3, 0.34, 0.4, 'sine', 44);
  }

  /** 补规则后阻尼落定的轻柔上行音 */
  settleChime(): void {
    [392, 494, 587].forEach((freq, index) => {
      this.tone(freq, index * 0.07, 0.24, 0.12, 'sine');
    });
    this.woodTap(0.8);
  }

  /** 金属链条警报 */
  chainAlarm(): void {
    if (!this._enabled || !this.unlocked) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.master) return;
    for (let pulse = 0; pulse < 3; pulse += 1) {
      const offset = pulse * 0.19;
      const now = ctx.currentTime + offset;
      for (const [freq, gainPeak] of [
        [740, 0.18],
        [1113, 0.12],
        [1490, 0.08],
      ] as Array<[number, number]>) {
        const osc = ctx.createOscillator();
        osc.type = pulse % 2 === 0 ? 'square' : 'triangle';
        osc.frequency.setValueAtTime(freq, now);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.985, now + 0.13);
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = freq;
        filter.Q.value = 6;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
        osc.connect(filter);
        filter.connect(gain);
        gain.connect(this.master);
        osc.start(now);
        osc.stop(now + 0.18);
      }
    }
    this.noise(0.5, 0.09, 'bandpass', 2600, 3);
  }

  /** 锁链崩断 */
  chainSnap(): void {
    this.noise(0.22, 0.34, 'highpass', 1400);
    this.noise(0.4, 0.16, 'bandpass', 3200, 2);
    this.tone(880, 0, 0.3, 0.22, 'triangle', 180);
    this.tone(120, 0.02, 0.32, 0.32, 'sawtooth', 48);
    this.tone(1240, 0.16, 0.22, 0.12, 'sine', 620);
  }

  /** 全息扫描波切换 */
  scanWhoosh(): void {
    if (!this._enabled || !this.unlocked) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.master) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 2.5;
    filter.frequency.setValueAtTime(260, now);
    filter.frequency.exponentialRampToValueAtTime(3200, now + 0.48);
    filter.frequency.exponentialRampToValueAtTime(180, now + 0.6);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.2, now + 0.12);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.62);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    src.start(now);
    src.stop(now + 0.65);
    this.tone(660, 0.08, 0.32, 0.07, 'sine', 990);
  }

  /** 温和的错误提示 */
  softError(): void {
    this.tone(180, 0, 0.12, 0.12, 'triangle', 140);
    this.tone(150, 0.1, 0.16, 0.1, 'triangle', 110);
  }
}

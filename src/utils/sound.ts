// 原创桌游小品。离线渲染一次，让循环与余音不受画面帧率影响。
async function composeLoop() {
  const beat = 60 / 78;
  const rate = 24000;
  const harmony = [
    [38, 53, 57, 60, 64], [43, 53, 57, 59, 62], [36, 52, 55, 59, 62], [41, 52, 55, 57, 60],
    [35, 50, 53, 57, 62], [40, 50, 56, 59, 65], [33, 48, 55, 59, 64], [33, 49, 55, 58, 64],
  ];
  const bars = harmony.length * 2;
  const frames = Math.round(bars * 4 * beat * rate);
  const ctx = new OfflineAudioContext(2, frames, rate);
  const note = (start: number, key: number, length: number, volume: number, pan: number) => {
    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;
    panner.connect(ctx.destination);
    const frequency = 440 * 2 ** ((key - 69) / 12);
    for (const [partial, gain, decay] of [[1, 1, 1], [2.002, .24, .55], [3.008, .08, .24]]) {
      const osc = ctx.createOscillator();
      osc.frequency.value = frequency * partial;
      const env = ctx.createGain();
      env.gain.setValueAtTime(0, start);
      env.gain.linearRampToValueAtTime(volume * gain, start + .013);
      env.gain.exponentialRampToValueAtTime(.00001, start + length * decay);
      osc.connect(env).connect(panner);
      osc.start(start);
      osc.stop(start + length * decay);
    }
  };
  for (let bar = 0; bar < bars; bar++) {
    const [bass, low, mid, high, top] = harmony[bar % harmony.length];
    const t = bar * 4 * beat;
    const second = bar >= harmony.length;
    note(t, bass, 2.3, .29, 0);
    note(t + beat * .55, low, 1.75, .14, -.3);
    note(t + beat * .59, high, 1.9, .11, .27);
    if (bar === bars - 1) {
      note(t + beat * 1.55, mid, 1.6, .11, -.12);
      continue;
    }
    note(t + beat * 2, bass + 12, 1.2, .13, 0);
    note(t + beat * 2.56, mid, 1.5, .12, .28);
    if (bar % 2 === 0) {
      note(t + beat * (second ? 1.54 : 1), top + 12, 1.8, .09, -.15);
      note(t + beat * 3, (second ? mid : high) + 12, 1.6, .075, .15);
    } else if (second) note(t + beat, top, 2.1, .11, -.21);
  }
  return ctx.startRendering();
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private effects!: GainNode;
  private music!: GainNode;
  private noiseBuffer!: AudioBuffer;
  private track?: Promise<AudioBuffer>;
  private loop?: AudioBufferSourceNode;
  private lastTap = -1;
  private lastSlam = -1;
  private _enabled = true;
  private _musicEnabled = true;

  constructor() {
    try {
      this._enabled = localStorage.getItem('tribunal-sound') !== 'off';
      const saved = localStorage.getItem('tribunal-music');
      this._musicEnabled = saved === null ? this._enabled : saved === 'on';
    } catch { /* 隐私模式下只保存本次设置 */ }
    window.addEventListener('pointerdown', this.unlock, true);
    window.addEventListener('keydown', this.unlock, true);
    document.addEventListener('visibilitychange', this.visibility);
  }

  get enabled() { return this._enabled; }
  get musicEnabled() { return this._musicEnabled; }

  private unlock = () => {
    if (!window.AudioContext || (!this.enabled && !this.musicEnabled)) return;
    if (!this.ctx) {
      const ctx = this.ctx = new AudioContext();
      this.effects = ctx.createGain();
      this.effects.gain.value = this.enabled ? .6 : 0;
      this.effects.connect(ctx.destination);
      this.music = ctx.createGain();
      this.music.gain.value = 0;
      this.music.connect(ctx.destination);
      this.noiseBuffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const samples = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      this.syncMusic();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
  };

  private visibility = () => {
    if (!this.ctx) return;
    if (document.hidden) void this.ctx.suspend();
    else {
      this.music.gain.cancelScheduledValues(this.ctx.currentTime);
      this.music.gain.value = 0;
      this.syncMusic();
      void this.ctx.resume().catch(() => {});
    }
  };

  private syncMusic() {
    const ctx = this.ctx;
    if (!ctx) return;
    if (this.musicEnabled && !this.track) {
      this.track = composeLoop();
      void this.track.then(buffer => {
        if (this.ctx !== ctx) return;
        const loop = this.loop = ctx.createBufferSource();
        loop.buffer = buffer;
        loop.loop = true;
        loop.connect(this.music);
        loop.start();
        this.syncMusic();
      }).catch(() => { this.track = undefined; });
    }
    const gain = this.music.gain;
    gain.cancelScheduledValues(ctx.currentTime);
    gain.setTargetAtTime(this.musicEnabled && this.loop ? .26 : 0, ctx.currentTime, .085);
  }

  private duck() {
    if (!this.ctx || !this.enabled || !this.musicEnabled || !this.loop) return;
    const now = this.ctx.currentTime;
    const gain = this.music.gain;
    gain.cancelScheduledValues(now);
    gain.setTargetAtTime(.105, now, .022);
    gain.setTargetAtTime(.26, now + .28, .22);
  }

  setEnabled(enabled: boolean) {
    this._enabled = enabled;
    try { localStorage.setItem('tribunal-sound', enabled ? 'on' : 'off'); } catch { /* 仅本次 */ }
    if (enabled) this.unlock();
    if (this.ctx) this.effects.gain.setTargetAtTime(enabled ? .6 : 0, this.ctx.currentTime, .014);
  }

  toggle() {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  toggleMusic() {
    this._musicEnabled = !this.musicEnabled;
    try { localStorage.setItem('tribunal-music', this.musicEnabled ? 'on' : 'off'); } catch { /* 仅本次 */ }
    if (this.musicEnabled) this.unlock();
    this.syncMusic();
    return this.musicEnabled;
  }

  private tone(freq: number, offset: number, duration: number, peak: number, end = freq, type: OscillatorType = 'sine') {
    const ctx = this.ctx;
    if (!ctx || !this.enabled || document.hidden) return;
    const time = ctx.currentTime + offset;
    const source = ctx.createOscillator();
    source.type = type;
    source.frequency.setValueAtTime(freq, time);
    source.frequency.exponentialRampToValueAtTime(end, time + duration);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, time);
    env.gain.linearRampToValueAtTime(peak, time + .005);
    env.gain.exponentialRampToValueAtTime(.0001, time + duration);
    source.connect(env).connect(this.effects);
    source.start(time);
    source.stop(time + duration);
  }

  private noise(duration: number, peak: number, from: number, to: number, delay = 0) {
    const ctx = this.ctx;
    if (!ctx || !this.enabled || document.hidden) return;
    const time = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(from, time);
    filter.frequency.exponentialRampToValueAtTime(to, time + duration);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, time);
    env.gain.linearRampToValueAtTime(peak, time + Math.min(.025, duration * .1));
    env.gain.exponentialRampToValueAtTime(.0001, time + duration);
    src.connect(filter).connect(env).connect(this.effects);
    src.start(time, Math.random() * .3, duration);
  }

  woodTap(pitch = 1) {
    if (!this.ctx || this.ctx.currentTime - this.lastTap < .048) return;
    this.lastTap = this.ctx.currentTime;
    this.noise(.055, .16, 1300 * pitch, 720);
    this.tone(255 * pitch, 0, .108, .19, 164 * pitch, 'triangle');
    this.tone(502 * pitch, .003, .061, .087, 430 * pitch);
  }

  paperSlide() {
    this.noise(.19, .11, 1250, 4200);
    this.noise(.22, .085, 2900, 680, .046);
  }

  cardSlam() {
    if (!this.ctx || this.ctx.currentTime - this.lastSlam < .085) return;
    this.lastSlam = this.ctx.currentTime;
    this.duck();
    this.noise(.091, .29, 1250, 450);
    this.noise(.14, .105, 3100, 960, .016);
    this.tone(138, 0, .2, .35, 62);
    this.tone(266, .027, .065, .1, 132, 'triangle');
  }

  comedicThud() {
    this.tone(310, 0, .155, .115, 221, 'triangle');
    this.tone(205, .098, .24, .14, 128);
  }

  settleChime() {
    this.duck();
    this.noise(.11, .27, 850, 330);
    this.tone(124, 0, .23, .38, 54);
    [440, 659.25, 880].forEach((freq, i) => this.tone(freq, .06 + i * .087, .64, .11 - i * .02));
  }

  chainAlarm() {
    this.duck();
    for (const offset of [0, .14]) {
      this.noise(.16, .14, 3100, 1250, offset);
      this.tone(592, offset, .31, .11, 553);
      this.tone(921, offset + .015, .24, .06, 887);
      this.tone(159, offset, .29, .15, 97, 'triangle');
    }
  }

  chainSnap() {
    this.duck();
    for (let i = 0; i < 6; i++) this.noise(.068, .17 + .025 * (i % 2), 1700 + i * 360, 840, i * .021);
    this.tone(1050, .065, .25, .11, 690);
    this.tone(168, .081, .22, .27, 63, 'triangle');
    this.tone(1422, .18, .23, .055, 1310);
  }

  scanWhoosh() {
    this.noise(.56, .16, 460, 3900);
    this.tone(486, .05, .34, .062, 959);
  }

  softError() {
    this.tone(205, 0, .17, .13, 145, 'triangle');
    this.tone(158, .1, .19, .11, 122);
  }

  dispose() {
    window.removeEventListener('pointerdown', this.unlock, true);
    window.removeEventListener('keydown', this.unlock, true);
    document.removeEventListener('visibilitychange', this.visibility);
    this.loop?.stop();
    void this.ctx?.close();
    this.ctx = null;
  }
}

export type ThemeMode = 'tabletop' | 'blueprint';

export interface ThemeFrame {
  mode: ThemeMode;
  /** 0 = 暖木桌游沙盘，1 = 全息逻辑法庭蓝图 */
  blend: number;
  /** 扫描波进度 0..1；未在切换时为 -1 */
  scanProgress: number;
}

/**
 * 双态视觉控制器：0.6 秒扫描波在「暖木桌游」与「全息蓝图」之间切换。
 * 场景与界面只读取 ThemeFrame，不各自维护计时，保证扫描波严格同步。
 */
export class LogicThemeController {
  readonly duration = 0.6;
  private mode: ThemeMode = 'tabletop';
  private blend = 0;
  private from = 0;
  private to = 0;
  private elapsed = 1;
  private transitioning = false;
  private readonly listeners = new Set<(frame: ThemeFrame) => void>();

  get currentMode(): ThemeMode {
    return this.mode;
  }

  get currentBlend(): number {
    return this.blend;
  }

  get isBlueprint(): boolean {
    return this.mode === 'blueprint';
  }

  subscribe(listener: (frame: ThemeFrame) => void): () => void {
    this.listeners.add(listener);
    listener(this.frame());
    return () => this.listeners.delete(listener);
  }

  setMode(next: ThemeMode, instant = false): void {
    if (next === this.mode && !instant) return;
    this.mode = next;
    const target = next === 'blueprint' ? 1 : 0;
    if (instant) {
      this.blend = target;
      this.from = target;
      this.to = target;
      this.elapsed = this.duration;
      this.transitioning = false;
      this.emit();
      return;
    }
    if (Math.abs(this.blend - target) < 0.001) {
      this.transitioning = false;
      this.blend = target;
      this.emit();
      return;
    }
    this.from = this.blend;
    this.to = target;
    this.elapsed = 0;
    this.transitioning = true;
    this.emit();
  }

  toggle(): ThemeMode {
    this.setMode(this.mode === 'blueprint' ? 'tabletop' : 'blueprint');
    return this.mode;
  }

  update(dt: number): ThemeFrame {
    if (!this.transitioning) return this.frame();
    this.elapsed = Math.min(this.duration, this.elapsed + dt);
    const t = this.elapsed / this.duration;
    const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    this.blend = this.from + (this.to - this.from) * eased;
    if (this.elapsed >= this.duration) {
      this.blend = this.to;
      this.transitioning = false;
    }
    const frame = this.frame();
    this.emit();
    return frame;
  }

  private frame(): ThemeFrame {
    return {
      mode: this.mode,
      blend: this.blend,
      scanProgress: this.transitioning ? this.elapsed / this.duration : -1,
    };
  }

  private emit(): void {
    const frame = this.frame();
    for (const listener of this.listeners) listener(frame);
  }
}

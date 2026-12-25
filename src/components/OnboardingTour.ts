export interface TourRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface TourPoint {
  x: number;
  y: number;
}

interface TourDeps {
  container: HTMLElement;
  getStep3Rect: () => TourRect | null;
  getDeletePoints: () => TourPoint[];
  isStep3Settled: () => boolean;
  onOpen: () => void;
  onEnterStep3: () => void;
  onLeaveStep3: () => void;
  onClose: () => void;
}

type TourStep = 1 | 2 | 3;

const STORAGE_KEY = 'counterexample-lab.onboarding-guide.v1';
const DEMO_STEP_MS = 2500;
const STEPS: ReadonlyArray<{ text: string; next: string }> = [
  {
    text: 'Bob 连值五天班，竟然完全合规。风险分 70，达到反例阈值 20。来试着修订这套排班规则。',
    next: '下一步',
  },
  {
    text: '先拍推荐牌 R4，看最坏的合规排班怎么变。还有漏洞就继续出牌，金边牌能自写规则。',
    next: '下一步',
  },
  {
    text: '红牌锁在一起，说明这组规则有冲突。点白叉或底部按钮撕掉一张，系统会重检剩余规则。',
    next: '开始',
  },
];

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));
const overlaps = (a: TourRect, b: TourRect, gap = 8) =>
  a.left < b.left + b.width + gap && a.left + a.width + gap > b.left &&
  a.top < b.top + b.height + gap && a.top + a.height + gap > b.top;

export class OnboardingTour {
  private layer: HTMLElement | null = null;
  private hole: HTMLElement | null = null;
  private card: HTMLElement | null = null;
  private textEl: HTMLElement | null = null;
  private nextBtn: HTMLButtonElement | null = null;
  private pulseLayer: HTMLElement | null = null;
  private pulseEls: HTMLElement[] = [];
  private step: TourStep = 1;
  private demo = false;
  private raf = 0;
  private timer: number | null = null;
  private preparedStep3 = false;
  private placedKey = '';

  constructor(private readonly deps: TourDeps) {}

  static hasSeen(): boolean {
    try {
      return localStorage.getItem(STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  private static markSeen(): void {
    try {
      localStorage.setItem(STORAGE_KEY, '1');
    } catch {
      // 隐私模式下不可写，不阻塞引导
    }
  }

  get isOpen(): boolean {
    return this.layer !== null;
  }

  get currentStep(): TourStep {
    return this.step;
  }

  get isDemo(): boolean {
    return this.demo;
  }

  open(options: { demo?: boolean } = {}): void {
    if (this.layer) this.teardown(false);
    this.step = 1;
    this.demo = Boolean(options.demo);
    this.preparedStep3 = false;
    this.deps.onOpen();
    this.build();
    this.applyStep();
    this.loop();
    if (this.demo) this.schedule();
  }

  next(): void {
    if (!this.layer) return;
    this.clearTimer();
    if (this.step < 3) {
      this.step = (this.step + 1) as TourStep;
      this.applyStep();
      if (this.demo) this.schedule();
    } else {
      this.close();
    }
  }

  close(): void {
    if (!this.layer) return;
    this.teardown(true);
  }

  private teardown(restore: boolean): void {
    this.clearTimer();
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.layer?.remove();
    this.layer = null;
    this.hole = null;
    this.card = null;
    this.textEl = null;
    this.nextBtn = null;
    this.pulseLayer = null;
    this.pulseEls = [];
    const prepared = this.preparedStep3;
    this.preparedStep3 = false;
    if (restore) {
      OnboardingTour.markSeen();
      if (prepared) this.deps.onLeaveStep3();
      this.deps.onClose();
    }
  }

  private build(): void {
    const layer = document.createElement('div');
    layer.className = 'tour-layer';
    layer.innerHTML = `
      <div class="tour-hole" aria-hidden="true"></div>
      <div class="tour-pulses" aria-hidden="true"></div>
      <section class="tour-card" role="dialog" aria-modal="true" aria-label="规则法庭上手引导" data-step="1">
        <p class="tour-text"></p>
        <footer>
          <button type="button" class="tour-skip">跳过</button>
          <button type="button" class="tour-next">下一步</button>
        </footer>
      </section>`;
    this.deps.container.appendChild(layer);
    this.layer = layer;
    this.hole = layer.querySelector<HTMLElement>('.tour-hole')!;
    this.card = layer.querySelector<HTMLElement>('.tour-card')!;
    this.textEl = layer.querySelector<HTMLElement>('.tour-text')!;
    this.nextBtn = layer.querySelector<HTMLButtonElement>('.tour-next')!;
    this.pulseLayer = layer.querySelector<HTMLElement>('.tour-pulses')!;
    layer.querySelector<HTMLButtonElement>('.tour-skip')!.addEventListener('click', () => this.close());
    this.nextBtn.addEventListener('click', () => this.next());
  }

  private applyStep(): void {
    if (!this.card || !this.textEl || !this.nextBtn || !this.hole) return;
    const copy = STEPS[this.step - 1];
    this.textEl.textContent = copy.text;
    this.nextBtn.textContent = copy.next;
    this.card.dataset.step = String(this.step);
    this.hole.dataset.step = String(this.step);
    this.placedKey = '';
    if (this.step === 3) {
      if (!this.preparedStep3) {
        this.preparedStep3 = true;
        this.deps.onEnterStep3();
      }
      this.ensurePulses();
    } else {
      this.clearPulses();
    }
    this.position();
  }

  private schedule(): void {
    this.clearTimer();
    this.timer = window.setTimeout(() => {
      this.timer = null;
      this.next();
    }, DEMO_STEP_MS);
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private loop = (): void => {
    if (!this.layer) return;
    this.position();
    this.raf = requestAnimationFrame(this.loop);
  };

  private targetRect(): TourRect | null {
    if (this.step === 3) return this.deps.getStep3Rect();
    const selector = this.step === 1 ? '.case-panel' : '.hand';
    const el = this.deps.container.querySelector<HTMLElement>(selector);
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  }

  private position(): void {
    if (!this.layer || !this.hole || !this.card) return;
    const target = this.targetRect();
    if (!target) {
      this.hole.style.visibility = 'hidden';
      this.updatePulses();
      return;
    }
    const pad = this.step === 3 ? 12 : 8;
    const hole: TourRect = {
      left: Math.max(0, target.left - pad),
      top: Math.max(0, target.top - pad),
      width: Math.min(window.innerWidth, target.left + target.width + pad) - Math.max(0, target.left - pad),
      height: Math.min(window.innerHeight, target.top + target.height + pad) - Math.max(0, target.top - pad),
    };
    this.hole.style.visibility = 'visible';
    this.hole.style.left = `${Math.round(hole.left)}px`;
    this.hole.style.top = `${Math.round(hole.top)}px`;
    this.hole.style.width = `${Math.round(hole.width)}px`;
    this.hole.style.height = `${Math.round(hole.height)}px`;
    this.updatePulses();

    const cardBox = this.card.getBoundingClientRect();
    const cw = cardBox.width;
    const ch = cardBox.height;
    if (cw <= 0 || ch <= 0) return;
    const placementKey = `${this.step}:${window.innerWidth}x${window.innerHeight}`;
    if (this.placedKey === placementKey) return;
    if (this.step === 3 && !this.deps.isStep3Settled()) return;
    const margin = 14;
    let left = hole.left + (hole.width - cw) / 2;
    let top = hole.top - ch - 12;
    if (this.step === 1) {
      left = hole.left + hole.width + margin;
      top = hole.top;
    }
    left = clamp(left, 12, window.innerWidth - cw - 12);
    top = clamp(top, 12, window.innerHeight - ch - 12);

    const banner = this.deps.container.querySelector<HTMLElement>('#verdict-banner');
    const bannerRect = banner && banner.offsetWidth > 0
      ? { left: banner.offsetLeft - banner.offsetWidth / 2, top: banner.offsetTop, width: banner.offsetWidth, height: banner.offsetHeight }
      : null;
    let box: TourRect = { left, top, width: cw, height: ch };
    if (this.step === 1 && bannerRect && overlaps(box, bannerRect)) {
      top = clamp(bannerRect.top + bannerRect.height + 10, 12, window.innerHeight - ch - 12);
      box = { left, top, width: cw, height: ch };
    }
    if (this.step === 3 && bannerRect && overlaps(box, bannerRect)) {
      // 卡回到上方右侧，避开裁决牌与红牌组
      left = clamp(window.innerWidth - cw - 16, 12, window.innerWidth - cw - 12);
      const tools = this.deps.container.querySelector<HTMLElement>('.tour-tools');
      const toolsBottom = tools && tools.offsetHeight > 0 ? tools.offsetTop + tools.offsetHeight : bannerRect.top + bannerRect.height;
      top = clamp(toolsBottom + 10, 12, window.innerHeight - ch - 12);
    }
    this.card.style.left = `${Math.round(left)}px`;
    this.card.style.top = `${Math.round(top)}px`;
    this.placedKey = placementKey;
  }

  private ensurePulses(): void {
    if (!this.pulseLayer) return;
    const points = this.deps.getDeletePoints();
    const wanted = points.length * 2;
    if (this.pulseEls.length !== wanted) {
      this.pulseLayer.replaceChildren();
      this.pulseEls = Array.from({ length: wanted }, (_, index) => {
        const ring = document.createElement('i');
        ring.className = 'tour-pulse';
        ring.style.animationDelay = `${(index % 2) * 0.75}s`;
        this.pulseLayer!.appendChild(ring);
        return ring;
      });
    }
  }

  private clearPulses(): void {
    this.pulseLayer?.replaceChildren();
    this.pulseEls = [];
  }

  private updatePulses(): void {
    if (this.step !== 3 || !this.pulseEls.length) return;
    const ready = this.deps.isStep3Settled();
    const points = ready ? this.deps.getDeletePoints() : [];
    this.pulseEls.forEach((ring, index) => {
      const point = points[Math.floor(index / 2)];
      if (!point) {
        ring.style.visibility = 'hidden';
        return;
      }
      ring.style.visibility = 'visible';
      ring.style.left = `${Math.round(point.x)}px`;
      ring.style.top = `${Math.round(point.y)}px`;
    });
  }
}

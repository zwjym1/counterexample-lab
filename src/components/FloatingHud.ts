import type { SceneKind } from '../scene/scenarioConfig';
import { defaultBlockValues, getRuleBlock, listRuleBlocks, type RuleDsl } from '../ui/ruleBlocks';
import type { CounterexampleEvalResult } from '../types/counterexample';
import { computePressure, describeVerdict, RISK_METRIC_NOTE } from '../utils/verdictCopy';

interface HandCard { id: string; label: string; strict: boolean }
interface CaseStatus {
  progress: { current: boolean; closed: boolean }[];
  stamp: boolean;
  rechecked: boolean;
  reason: string;
  conflictCards: { id: string; label: string }[];
  custom: boolean;
}
interface Actions {
  tear: (id: string) => void;
  move: (step: number, custom?: boolean) => void;
  play: (id: string) => void;
  write: (dsl: RuleDsl, clause?: string) => boolean;
  policy: () => string;
  importCase: (text: string) => void;
  sound: () => void;
  music: () => void;
  xray: () => void;
  tour: () => void;
  demo: () => void;
}

const examples = {
  schedule: ['每人最多值班 2 次', '禁止连续值班'],
  scholarship: ['零处分', '绩点必须不低于 3.5'],
  credits: ['核心课学分至少 12 学分', '实验课学分至少 4 学分'],
};

export class FloatingHud {
  private readonly root = document.createElement('div');
  private tearPhase: 'idle' | 'rising' | 'bursting' | 'ready' = 'idle';
  private feedbackTimer: number | null = null;
  private get<T extends HTMLElement = HTMLElement>(selector: string): T {
    return this.root.querySelector<T>(selector)!;
  }

  constructor(container: HTMLElement, actions: Actions) {
    this.root.className = 'hud-root';
    this.root.innerHTML = `
      <section class="case-panel">
        <div class="court-brand"><svg viewBox="0 0 40 32" aria-hidden="true" width="30" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M20 2v26M10 29h20M3 9l17-4 17 4M8 8L2 20h12ZM32 8l-6 12h12Z"/><path fill="currentColor" d="M2 20q6 8 12 0M26 20q6 8 12 0"/></svg>规则法庭<button id="retry" title="清空本局出牌，重新开庭">重新开庭</button></div>
        <div class="purpose">输入制度规则 → 找最坏合规反例 → 修订与导出</div>
        <div class="modes"><button id="cases">翻车案卷</button><button id="checkup">自定义体检</button></div>
        <nav><button id="prev" aria-label="上一案卷">‹</button><strong id="preset-label"></strong><button id="next" aria-label="下一案卷">›</button></nav>
        <div class="case-progress" role="list" aria-label="三案进度"><i role="listitem"></i><i role="listitem"></i><i role="listitem"></i></div>
        <div id="meter">原始风险分 <b id="pressure-value"></b><span>反例阈值 ≥ <strong id="threshold"></strong></span><small id="closed" hidden>已结案</small></div>
        <div id="score-reason"></div><div class="model-note" title="${RISK_METRIC_NOTE}">${RISK_METRIC_NOTE}</div>
      </section>
      <section id="verdict-banner" aria-live="polite"><strong class="verdict-headline"></strong><div class="verdict-detail"></div></section>
      <nav class="tools">
        <button id="xray-toggle">X-Ray 透视 <kbd>T</kbd></button>
        <button id="policy-open">查看/复制规章</button>
        <button id="import-open" title="导入自定义案卷">导入</button><button id="sound-toggle"></button>
      </nav>
      <nav class="tour-tools" aria-label="配乐和上手引导">
        <button id="music-toggle" title="背景音乐"></button>
        <button id="tour-help" title="重放上手引导" aria-label="重放上手引导">?</button>
        <button id="tour-demo" title="自动演示三步引导">看演示</button>
      </nav>
      <section id="settlement" hidden>
        <button id="stamp">结案！本案目标下无反例<small>规则自洽 · 继续下一案卷 →</small></button>
        <button id="stamp-policy">查看/复制规章</button>
      </section>
      <dialog id="policy" aria-labelledby="policy-title">
        <header><strong id="policy-title">防杠精规章</strong><button id="policy-close" aria-label="关闭规章">×</button></header>
        <pre id="policy-text"></pre>
        <footer><button id="policy-prev">上一页</button><span id="policy-page"></span><button id="policy-next">下一页</button>
          <span role="status" id="copy-status"></span><button id="copy-policy">一键复制</button></footer>
      </dialog>
      <div id="tear-feedback" role="status" aria-live="polite" hidden></div>
      <section id="tear-list" aria-label="选择撕掉的规矩" hidden></section>
      <section class="hand" aria-label="手牌区">
        <div id="patch-chips"></div>
        <button class="card blank" id="write"><small>积木 / 手写</small>＋ 加一条规矩</button>
      </section>
      <section id="composer" hidden aria-label="加一条规矩">
        <header role="tablist"><button role="tab" id="blocks-tab">规矩积木</button><button role="tab" id="text-tab">一句话手写</button>
          <button id="cancel" aria-label="收起">×</button></header>
        <form id="blocks-form"><select id="block-kind" aria-label="选择规矩积木"></select>
          <div id="block-slots"></div><button id="block-submit">拍上桌</button></form>
        <form id="nl-form" hidden autocomplete="off">
          <input id="nl-input" type="text" aria-label="手写规矩" required><div id="examples"></div><button id="nl-submit">拍上桌</button>
        </form>
        <output id="compile-feedback" role="alert"></output>
      </section>
      <div class="modal-backdrop" id="import-modal" inert>
        <section class="import-modal" role="dialog" aria-modal="true" aria-label="导入自定义案卷">
          <header class="import-head"><h3>导入自定义案卷</h3><button class="import-close" id="import-close" aria-label="关闭">×</button></header>
          <div class="import-file-row"><label class="import-file-btn" for="custom-file-input">选择本地 JSON</label>
            <input type="file" id="custom-file-input" class="import-file-input" accept=".json,application/json">
            <span class="import-file-name" id="import-file-name">未选择文件</span></div>
          <textarea id="custom-json-input" class="import-textarea" spellcheck="false" placeholder="也可以直接粘贴案卷 JSON…"></textarea>
          <div id="import-feedback" class="import-feedback" aria-live="polite"></div>
          <div class="import-actions"><button class="import-cancel" id="import-cancel">取消</button><button class="import-submit" id="import-submit">校验并导入</button></div>
        </section>
      </div>`;
    container.appendChild(this.root);
    this.get('#retry').onclick = () => actions.move(0);
    this.get('#tear-list').onclick = event => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-tear-id]');
      if (button) actions.tear(button.dataset.tearId!);
    };
    this.get('#prev').onclick = () => actions.move(-1);
    this.get('#next').onclick = this.get('#stamp').onclick = () => actions.move(1);
    this.get('#xray-toggle').onclick = actions.xray;
    this.get('#sound-toggle').onclick = actions.sound;
    this.get('#music-toggle').onclick = actions.music;
    this.get('#tour-help').onclick = actions.tour;
    this.get('#tour-demo').onclick = actions.demo;
    this.get('#patch-chips').onclick = e => {
      const card = (e.target as HTMLElement).closest('button');
      if (!card) return;
      this.fly(card.getBoundingClientRect(), card.innerText);
      actions.play(card.dataset.id!);
    };
    this.get('#cases').onclick = () => actions.move(0, false);
    this.get('#checkup').onclick = () => actions.move(0, true);
    const input = this.get<HTMLInputElement>('#nl-input');
    const picker = this.get<HTMLSelectElement>('#block-kind');
    const slots = this.get('#block-slots');
    const switchTab = (blocks: boolean) => {
      this.reject('');
      this.get('#blocks-tab').setAttribute('aria-selected', String(blocks));
      this.get('#text-tab').setAttribute('aria-selected', String(!blocks));
      this.get('#blocks-form').hidden = !blocks;
      this.get('#nl-form').hidden = blocks;
      (blocks ? picker : input).focus();
    };
    this.get('#blocks-tab').onclick = () => switchTab(true);
    this.get('#text-tab').onclick = () => switchTab(false);
    this.get('#write').onclick = () => {
      this.get('#composer').hidden = false;
      switchTab(true);
    };
    picker.onchange = () => this.renderSlots(picker.value);
    this.get('#blocks-form').onsubmit = e => {
      e.preventDefault();
      const block = getRuleBlock(picker.value)!;
      const values = defaultBlockValues(block);
      slots.querySelectorAll('select').forEach(el => {
        values[el.name] = typeof values[el.name] === 'number' ? Number(el.value) : el.value;
      });
      const text = block.toPlainClause(values);
      const box = slots.getBoundingClientRect();
      if (actions.write(block.toDsl(values), text)) this.fly(box, text);
    };
    const policy = this.get<HTMLDialogElement>('#policy');
    this.get('#policy-open').onclick = this.get('#stamp-policy').onclick = () => {
      this.clearNl();
      this.showPolicy(actions.policy());
    };
    this.get('#policy-close').onclick = () => policy.close();
    this.get('#cancel').onclick = () => this.clearNl();
    this.get('#nl-form').onsubmit = e => {
      e.preventDefault();
      const text = input.value;
      const box = this.get('#nl-form').getBoundingClientRect();
      if (actions.write(text)) this.fly(box, text);
    };
    const modal = this.get('#import-modal');
    const area = this.get<HTMLTextAreaElement>('#custom-json-input');
    this.get('#import-open').onclick = () => {
      modal.inert = false;
      modal.classList.add('is-open');
      this.get('#import-feedback').replaceChildren();
      area.focus();
    };
    this.get('#import-cancel').onclick = this.get('#import-close').onclick = () => this.closeImportModal();
    modal.onclick = e => { if (e.target === modal) this.closeImportModal(); };
    this.get('#import-submit').onclick = () => actions.importCase(area.value);
    const chooser = this.get<HTMLInputElement>('#custom-file-input');
    chooser.onchange = async () => {
      const file = chooser.files?.[0];
      if (!file) return;
      this.get('#import-file-name').textContent = file.name;
      area.value = await file.text();
      this.get('#import-feedback').replaceChildren();
    };
  }

  private renderSlots(id: string) {
    this.reject('');
    this.get('#block-slots').replaceChildren(...getRuleBlock(id)!.segments.map(segment => {
      if (typeof segment === 'string') return segment;
      const select = document.createElement('select');
      select.name = segment.key;
      select.setAttribute('aria-label', segment.key);
      if (segment.type === 'select') {
        for (const item of segment.options) select.add(new Option(item.label, item.value));
      } else {
        const step = segment.step ?? 1;
        const count = Math.round((segment.max - segment.min) / step);
        for (let i = 0; i <= count; i++) {
          const value = String(Number((segment.min + i * step).toFixed(2)));
          select.add(new Option(value, value));
        }
      }
      select.value = String(segment.default);
      return select;
    }));
  }

  private showPolicy(text: string) {
    const dialog = this.get<HTMLDialogElement>('#policy');
    const prev = this.get<HTMLButtonElement>('#policy-prev');
    const next = this.get<HTMLButtonElement>('#policy-next');
    const status = this.get('#copy-status');
    const lines = text.split('\n');
    const pages = Math.ceil(lines.length / 12);
    let page = 0;
    const show = (index: number) => {
      page = index;
      this.get('#policy-text').textContent = lines.slice(index * 12, index * 12 + 12).join('\n');
      prev.hidden = next.hidden = pages === 1;
      prev.disabled = !index;
      next.disabled = index === pages - 1;
      this.get('#policy-page').textContent = pages > 1 ? `${index + 1} / ${pages}` : '';
    };
    prev.onclick = () => show(page - 1);
    next.onclick = () => show(page + 1);
    status.textContent = '';
    this.get('#copy-policy').onclick = async () => {
      try {
        await navigator.clipboard.writeText(text);
        status.textContent = '已复制到剪贴板';
      } catch {
        status.textContent = '无法访问剪贴板，请手动复制';
      }
    };
    show(0);
    dialog.showModal();
  }

  private fly(rect: DOMRect, text: string) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const ghost = document.createElement('div');
    ghost.className = 'card flying';
    ghost.textContent = text;
    ghost.style.left = `${rect.left}px`;
    ghost.style.top = `${rect.top}px`;
    this.root.append(ghost);
    const destination = `translate(${innerWidth * .46 - rect.left - 90}px, ${innerHeight * .47 - rect.top}px)`;
    ghost.animate([{ transform: 'scale(1)' }, { transform: destination + ' rotate(-8deg) scale(1.15)', offset: .72 },
      { transform: destination + ' scale(.55)', opacity: 0 }], { duration: 300, easing: 'ease-out' }).onfinish = () => ghost.remove();
  }

  render(title: string, kind: SceneKind, result: CounterexampleEvalResult, cards: HandCard[], status: CaseStatus) {
    const { progress, stamp, custom, rechecked } = status;
    this.clearNl();
    this.get('#preset-label').textContent = title;
    this.get('#preset-label').classList.toggle('is-custom', custom);
    const track = this.get('.case-progress');
    const active = progress.find(item => item.current);
    track.hidden = !active;
    track.querySelectorAll('i').forEach((marker, index) => {
      const { current, closed } = progress[index];
      marker.setAttribute('aria-current', current ? 'step' : 'false');
      marker.classList.toggle('is-closed', closed);
      marker.title = `案卷 0${index + 1} · ${closed ? '已结案' : '未结案'}`;
      marker.setAttribute('aria-label', marker.title);
    });
    this.get('#closed').hidden = !active?.closed;
    this.get('#closed').textContent = stamp ? '已结案' : '曾结案';
    this.get('#cases').setAttribute('aria-pressed', String(!custom));
    this.get('#checkup').setAttribute('aria-pressed', String(custom));
    this.get('#settlement').hidden = !stamp;
    const pressure = computePressure(result);
    this.get('#meter').dataset.tone = pressure.tone;
    this.get('#pressure-value').textContent = pressure.valueText;
    this.get('#threshold').textContent = String(result.absurdityThreshold);
    const reason = this.get('#score-reason');
    reason.title = `${status.reason} · ${RISK_METRIC_NOTE}`;
    reason.textContent = status.reason;
    const next = result.verdict === 'COUNTEREXAMPLE_FOUND' ? cards.find(c => !c.strict) : undefined;
    const copy = describeVerdict(result, next?.id, rechecked);
    const banner = this.get('#verdict-banner');
    banner.dataset.tone = copy.tone;
    this.get('.verdict-headline').textContent = copy.headline;
    this.get('.verdict-detail').textContent = copy.detail;
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      banner.getAnimations().forEach(animation => animation.cancel());
      banner.animate([{ translate: '0 -9px', opacity: .64 }, { translate: '0 0', opacity: 1 }],
        { duration: 245, easing: 'cubic-bezier(.18,.8,.2,1)' });
      this.get('#pressure-value').animate([{ scale: '1.17' }, { scale: '1' }], { duration: 290, easing: 'ease-out' });
    }
    const input = this.get<HTMLInputElement>('#nl-input');
    input.placeholder = `例：${examples[kind][0]}`;
    this.get('#examples').replaceChildren(...examples[kind].map(text => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = text;
      button.onclick = () => { input.value = text; this.reject(''); input.focus(); };
      return button;
    }));
    const blocks = listRuleBlocks(kind);
    this.get('#block-kind').replaceChildren(...blocks.map(block => new Option(block.title, block.id)));
    this.renderSlots(blocks[0].id);
    const tearList = this.get('#tear-list');
    tearList.hidden = !status.conflictCards.length;
    const hint = document.createElement('div');
    hint.className = 'tear-hint';
    hint.dataset.tearHint = '';
    const tearRow = document.createElement('div');
    tearRow.className = 'tear-buttons';
    tearRow.append(...status.conflictCards.map(({ id, label }) => {
      const rule = document.createElement('button');
      rule.type = 'button';
      rule.dataset.tearId = id;
      const heading = document.createElement('strong');
      heading.textContent = `撕掉 ${id}`;
      rule.append(heading, label);
      return rule;
    }));
    tearList.replaceChildren(hint, tearRow);
    if (status.conflictCards.length) this.applyTearPhase(this.tearPhase === 'idle' ? 'ready' : this.tearPhase);
    else this.applyTearPhase('idle');
    this.get('.hand').hidden = copy.tone === 'conflict';
    this.get('#patch-chips').replaceChildren(...cards.map(({ id, label, strict }) => {
      const card = document.createElement('button');
      card.className = 'card patch-chip';
      card.dataset.id = id;
      if (strict) card.dataset.over = 'true';
      else card.dataset.patchId = id;
      const ribbon = document.createElement('small');
      if (id === next?.id) card.classList.add('recommended');
      ribbon.textContent = `${id === next?.id ? '推荐' : strict ? '加码' : '堵漏'} · ${id}`;
      card.append(ribbon, label);
      card.title = label;
      return card;
    }));
  }

  setTearPhase(phase: 'idle' | 'rising' | 'bursting' | 'ready') {
    this.applyTearPhase(phase);
  }

  private applyTearPhase(phase: 'idle' | 'rising' | 'bursting' | 'ready') {
    this.tearPhase = phase;
    const tearList = this.get('#tear-list');
    tearList.dataset.ready = String(phase === 'ready');
    const hint = tearList.querySelector<HTMLElement>('[data-tear-hint]');
    if (!hint) return;
    hint.textContent = phase === 'rising' ? '红牌正在升空就位，稍候即可点白叉；下方按钮可立即撕牌'
      : phase === 'bursting' ? '碎片飞散中，下方按钮可立即处理下一组冲突'
      : phase === 'ready' ? '已可撕牌：点牌面白叉，或直接点下方「撕掉」按钮'
      : '';
  }

  flashTearFeedback(text: string) {
    const feedback = this.get('#tear-feedback');
    feedback.textContent = text;
    feedback.hidden = false;
    if (this.feedbackTimer !== null) window.clearTimeout(this.feedbackTimer);
    this.feedbackTimer = window.setTimeout(() => {
      this.feedbackTimer = null;
      feedback.hidden = true;
    }, 1800);
  }

  setFallbackMode() {
    this.root.classList.add('is-fallback');
    this.get('#tour-help').hidden = true;
    this.get('#tour-demo').hidden = true;
  }

  reject(text: string) { this.get('#compile-feedback').textContent = text; }
  clearNl() {
    this.get<HTMLInputElement>('#nl-input').value = '';
    this.reject('');
    this.get('#composer').hidden = true;
  }
  setAudio(channel: 'sound' | 'music', enabled: boolean) {
    const button = this.get(`#${channel}-toggle`);
    button.setAttribute('aria-pressed', String(enabled));
    button.textContent = `${channel === 'music' ? '音乐' : '音效'}：${enabled ? '开' : '关'}`;
  }
  setTheme(blue: boolean) {
    this.clearNl();
    this.root.inert = blue;
    this.root.classList.toggle('is-blueprint', blue);
    this.get('#xray-toggle').setAttribute('aria-pressed', String(blue));
  }
  setInert(inert: boolean) { this.root.inert = inert; }
  get viewingPolicy() { return this.get<HTMLDialogElement>('#policy').open; }
  get importing() { return !this.get('#import-modal').inert; }
  closeImportModal() {
    const modal = this.get('#import-modal');
    modal.inert = true;
    modal.classList.remove('is-open');
  }
  importErrors(errors: string[]) {
    const list = document.createElement('div');
    list.className = 'import-errors';
    list.textContent = `导入失败，当前规则集未变更。\n${errors.join('\n')}`;
    this.get('#import-feedback').replaceChildren(list);
  }
  clearImportErrors() {
    this.get('#import-feedback').replaceChildren();
  }
}

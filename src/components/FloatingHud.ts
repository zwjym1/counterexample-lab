import type { SceneKind } from '../scene/scenarioConfig';
import type { CounterexampleEvalResult } from '../types/counterexample';
import { computePressure, describeVerdict } from '../utils/verdictCopy';

interface HandCard { id: string; label: string; strict: boolean }
interface CaseStatus {
  progress: { current: boolean; closed: boolean }[];
  stamp: boolean;
  resolved: boolean;
  conflictCards: { id: string; label: string }[];
  custom: boolean;
}
interface Actions {
  tear: (id: string) => void;
  move: (step: number) => void;
  play: (id: string) => void;
  write: (text: string) => boolean;
  importCase: (text: string) => void;
  sound: () => void;
  xray: () => void;
}

const examples = { schedule: '每人最多值班 2 次', scholarship: '零处分', credits: '核心课至少 12 学分' };

export class FloatingHud {
  private readonly root = document.createElement('div');
  private get<T extends HTMLElement = HTMLElement>(selector: string): T {
    return this.root.querySelector<T>(selector)!;
  }

  constructor(container: HTMLElement, actions: Actions) {
    this.root.className = 'hud-root';
    this.root.innerHTML = `
      <section class="case-panel">
        <div class="court-brand"><svg viewBox="0 0 40 32" aria-hidden="true" width="30" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M20 2v26M10 29h20M3 9l17-4 17 4M8 8L2 20h12ZM32 8l-6 12h12Z"/><path fill="currentColor" d="M2 20q6 8 12 0M26 20q6 8 12 0"/></svg>规则法庭<button id="retry" title="清空本局出牌，重新开庭">重新开庭</button></div>
        <nav><button id="prev" aria-label="上一案卷">‹</button><strong id="preset-label"></strong><button id="next" aria-label="下一案卷">›</button></nav>
        <div class="case-progress" role="list" aria-label="三案进度"><i role="listitem"></i><i role="listitem"></i><i role="listitem"></i></div>
        <div id="meter">离谱指数 <b id="pressure-value"></b><span><i></i></span><small id="closed" hidden>已结案</small></div>
      </section>
      <section id="verdict-banner" aria-live="polite"><strong class="verdict-headline"></strong><div class="verdict-detail"></div></section>
      <nav class="tools">
        <button id="xray-toggle">X-Ray 透视 <kbd>T</kbd></button>
        <button id="import-open">导入自定义案卷</button><button id="sound-toggle"></button>
      </nav>
      <button id="stamp" hidden>结案！规则自洽<small>继续下一案卷 →</small></button>
      <section id="tear-list" aria-label="选择撕掉的规矩" hidden></section>
      <section class="hand" aria-label="手牌区">
        <div id="patch-chips"></div>
        <button class="card blank" id="write"><small>手写牌</small>自己写一条规矩…</button>
        <form id="nl-form" class="card blank" hidden autocomplete="off">
          <label for="nl-input">写好按回车出牌</label><button type="button" id="cancel" aria-label="收起手写牌">×</button>
          <input id="nl-input" type="text"><button id="nl-submit">拍出</button>
          <output id="compile-feedback" role="alert"></output>
        </form>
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
    this.get('#patch-chips').onclick = e => {
      const card = (e.target as HTMLElement).closest('button');
      if (!card) return;
      this.fly(card.getBoundingClientRect(), card.innerText);
      actions.play(card.dataset.id!);
    };
    const input = this.get<HTMLInputElement>('#nl-input');
    this.get('#write').onclick = () => {
      this.get('#write').hidden = true;
      this.get('#nl-form').hidden = false;
      input.focus();
    };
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

  private fly(rect: DOMRect, text: string) {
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
    const { progress, stamp, custom, resolved } = status;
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
    this.get('#stamp').hidden = !stamp;
    const pressure = computePressure(result);
    this.get('#meter').dataset.tone = pressure.tone;
    this.get('#pressure-value').textContent = pressure.valueText;
    this.get('#meter i').style.width = `${pressure.value * 100}%`;
    const copy = describeVerdict(result, cards.some(c => c.strict), stamp, resolved);
    const banner = this.get('#verdict-banner');
    banner.dataset.tone = copy.tone;
    this.get('.verdict-headline').textContent = copy.headline;
    this.get('.verdict-detail').textContent = copy.detail;
    banner.animate([{ transform: 'translate(-50%, -110%)' }, { transform: 'translate(-50%, 0)' }], { duration: 270 });
    this.get<HTMLInputElement>('#nl-input').placeholder = `例：${examples[kind]}`;
    const tearList = this.get('#tear-list');
    tearList.hidden = !status.conflictCards.length;
    tearList.replaceChildren(...status.conflictCards.map(({ id, label }) => {
      const rule = document.createElement('button');
      rule.type = 'button';
      rule.dataset.tearId = id;
      const heading = document.createElement('strong');
      heading.textContent = `撕掉 ${id}`;
      rule.append(heading, label);
      return rule;
    }));
    this.get('.hand').hidden = copy.tone === 'conflict';
    this.get('#patch-chips').replaceChildren(...cards.map(({ id, label, strict }) => {
      const card = document.createElement('button');
      card.className = 'card patch-chip';
      card.dataset.id = id;
      if (strict) card.dataset.over = 'true';
      else card.dataset.patchId = id;
      const ribbon = document.createElement('small');
      ribbon.textContent = `${strict ? '加码' : '堵漏'} · ${id}`;
      card.append(ribbon, label);
      card.title = label;
      return card;
    }));
  }

  reject(text: string) { this.get('#compile-feedback').textContent = text; }
  clearNl() {
    this.get<HTMLInputElement>('#nl-input').value = '';
    this.reject('');
    this.get('#nl-form').hidden = true;
    this.get('#write').hidden = false;
  }
  setSound(enabled: boolean) { this.get('#sound-toggle').textContent = `音效：${enabled ? '开' : '关'}`; }
  setTheme(blue: boolean) {
    this.root.classList.toggle('is-blueprint', blue);
    this.get('#xray-toggle').setAttribute('aria-pressed', String(blue));
  }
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

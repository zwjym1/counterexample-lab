import type { AstNodeData, XRayData } from '../core/diagnostics';

type XRayTab = 'ast' | 'objective' | 'mus';

function escapeHtml(value: unknown): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderTreeLines(node: AstNodeData, prefix = '', isLast = true, isRoot = true): string[] {
  const lines: string[] = [];
  if (isRoot) {
    lines.push(node.label + (node.detail ? `: ${node.detail}` : ''));
  } else {
    lines.push(`${prefix}${isLast ? '└─ ' : '├─ '}${node.label}${node.detail ? `: ${node.detail}` : ''}`);
  }
  const children = node.children ?? [];
  const childPrefix = isRoot ? '' : `${prefix}${isLast ? '   ' : '│  '}`;
  children.forEach((child, index) => {
    lines.push(
      ...renderTreeLines(child, childPrefix, index === children.length - 1, false),
    );
  });
  return lines;
}

function renderTree(node: AstNodeData): string {
  return `<pre class="xray-tree">${escapeHtml(renderTreeLines(node).join('\n'))}</pre>`;
}

export class XRayDrawer {
  private readonly root: HTMLElement;
  private readonly contentEl: HTMLElement;
  private readonly tabs: HTMLButtonElement[] = [];
  private data: XRayData | null = null;
  private activeTab: XRayTab = 'ast';
  private userPickedTab = false;
  private openFlag = false;

  constructor(container: HTMLElement, onClose: () => void, onStress: () => void) {
    this.root = document.createElement('aside');
    this.root.className = 'xray-drawer';
    this.root.setAttribute('aria-label', '全息逻辑法庭蓝图 X-Ray');
    this.root.innerHTML = `
      <div class="xray-scanline"></div>
      <header class="xray-head">
        <div>
          <div class="xray-kicker">HOLOGRAPHIC LOGIC COURT</div>
          <h2>全息逻辑法庭 · X-RAY</h2>
        </div>
        <button type="button" class="xray-tab" id="stress">载入 20 条规则</button>
        <button type="button" class="xray-close" data-xray-close aria-label="关闭 X-Ray">✕</button>
      </header>
      <nav class="xray-tabs" role="tablist">
        <button type="button" class="xray-tab is-active" data-xray-tab="ast" role="tab">算子 AST</button>
        <button type="button" class="xray-tab" data-xray-tab="objective" role="tab">目标轨迹</button>
        <button type="button" class="xray-tab" data-xray-tab="mus" role="tab">MUS 推演</button>
      </nav>
      <div class="xray-content" id="xray-content"></div>
    `;
    this.root.querySelector('#stress')!.addEventListener('click', onStress);
    this.root.inert = true;
    this.root.setAttribute('aria-hidden', 'true');
    container.appendChild(this.root);
    this.contentEl = this.root.querySelector('#xray-content') as HTMLElement;
    this.root.querySelectorAll<HTMLButtonElement>('[data-xray-tab]').forEach((button) => {
      this.tabs.push(button);
      button.addEventListener('click', () => {
        const tab = button.dataset.xrayTab as XRayTab;
        this.userPickedTab = true;
        this.setTab(tab);
      });
    });
    this.root.querySelector('[data-xray-close]')?.addEventListener('click', onClose);
  }

  get isOpen(): boolean {
    return this.openFlag;
  }

  open(): void {
    this.root.inert = false;
    this.openFlag = true;
    this.root.classList.add('is-open');
    this.root.setAttribute('aria-hidden', 'false');
  }

  close(): void {
    this.root.inert = true;
    this.contentEl.replaceChildren();
    this.openFlag = false;
    this.userPickedTab = false;
    this.root.classList.remove('is-open');
    this.root.setAttribute('aria-hidden', 'true');
  }

  toggle(): boolean {
    if (this.openFlag) this.close();
    else this.open();
    return this.openFlag;
  }

  setTab(tab: XRayTab): void {
    this.activeTab = tab;
    this.tabs.forEach((button) => {
      button.classList.toggle('is-active', button.dataset.xrayTab === tab);
    });
    this.renderBody();
  }

  render(data: XRayData): void {
    const verdictChangedToUnsat = data.verdict === 'UNSAT_CONFLICT' && this.data?.verdict !== 'UNSAT_CONFLICT';
    this.data = data;
    if (!this.userPickedTab || verdictChangedToUnsat) {
      this.activeTab = data.verdict === 'UNSAT_CONFLICT' ? 'mus' : 'ast';
      this.userPickedTab = false;
      this.tabs.forEach((button) => {
        button.classList.toggle('is-active', button.dataset.xrayTab === this.activeTab);
      });
    }
    this.renderBody();
  }

  private renderBody(): void {
    const data = this.data;
    if (!data) {
      this.contentEl.innerHTML = '<p class="xray-empty">等待求解器返回第一份蓝图数据…</p>';
      return;
    }
    if (this.activeTab === 'ast') this.contentEl.innerHTML = this.renderAstTab(data);
    else if (this.activeTab === 'objective') this.contentEl.innerHTML = this.renderObjectiveTab(data);
    else this.contentEl.innerHTML = this.renderMusTab(data);
  }

  private renderAstTab(data: XRayData): string {
    const atlasHtml = data.atlas
      .map((item) => {
        const used = item.usedBy.length > 0;
        return `<div class="xray-op ${used ? 'is-used' : ''}">
          <div class="xray-op-head">
            <span class="xray-op-name">${escapeHtml(item.operator)}</span>
            ${used ? `<span class="xray-op-used">×${item.usedBy.length}</span>` : '<span class="xray-op-idle">未用</span>'}
          </div>
          <div class="xray-op-expr">${escapeHtml(item.expression)}</div>
          <div class="xray-op-desc">${escapeHtml(item.description)}${used ? ` · ${escapeHtml(item.usedBy.join(','))}` : ''}</div>
        </div>`;
      })
      .join('');

    const rulesHtml =
      data.ruleAsts.length > 0
        ? data.ruleAsts
            .map(
              (rule) => `<div class="xray-rule">
                <div class="xray-rule-head">
                  <span class="xray-rule-id">${escapeHtml(rule.ruleId)}</span>
                  <span class="xray-rule-op">${escapeHtml(rule.operator)}</span>
                  <span class="xray-rule-scope">scope: [${escapeHtml(rule.scope.join(', '))}]</span>
                </div>
                <div class="xray-rule-expr">${escapeHtml(rule.expression)}</div>
                ${renderTree(rule.tree)}
              </div>`,
            )
            .join('')
        : '<p class="xray-empty">当前规则集为空。</p>';

    return `
      <section class="xray-section">
        <div class="xray-section-title"><span>01</span> 15 种算子编译器图谱</div>
        <div class="xray-op-grid">${atlasHtml}</div>
      </section>
      <section class="xray-section">
        <div class="xray-section-title"><span>02</span> 当前规则编译 AST（${data.ruleAsts.length} 条）</div>
        <div class="xray-rule-list">${rulesHtml}</div>
      </section>
    `;
  }

  private renderObjectiveTab(data: XRayData): string {
    const objective = data.objective;
    const formula = objective.formula;
    const points = objective.points;
    const maxY = Math.max(
      objective.threshold,
      objective.maxScore ?? 0,
      ...points.map((point) => point.score),
      1,
    );
    const chartW = 368;
    const chartH = 132;
    const padL = 30;
    const padR = 10;
    const padT = 12;
    const padB = 22;
    const plotW = chartW - padL - padR;
    const plotH = chartH - padT - padB;
    const yOf = (value: number): number => padT + plotH - (value / (maxY * 1.12)) * plotH;
    const xOf = (i: number): number =>
      padL + (points.length <= 1 ? plotW / 2 : (i / (points.length - 1)) * plotW);

    let chartInner = '';
    if (points.length > 0) {
      const scorePath = points
        .map((point, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(point.score).toFixed(1)}`)
        .join(' ');
      const bestPath = points
        .map((point, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(point.runningBest).toFixed(1)}`)
        .join(' ');
      const thresholdY = yOf(objective.threshold).toFixed(1);
      const dots = points
        .map((point, idx) => {
          return `<circle cx="${xOf(idx).toFixed(1)}" cy="${yOf(point.score).toFixed(1)}" r="1.7" fill="rgba(255,179,71,0.55)" data-idx="${idx}" />`;
        })
        .join('');
      chartInner = `
        <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="rgba(255,196,107,0.28)" stroke-width="1" />
        <line x1="${padL}" y1="${padT + plotH}" x2="${chartW - padR}" y2="${padT + plotH}" stroke="rgba(255,196,107,0.28)" stroke-width="1" />
        <line x1="${padL}" y1="${thresholdY}" x2="${chartW - padR}" y2="${thresholdY}" stroke="rgba(255,96,76,0.85)" stroke-width="1.4" stroke-dasharray="5 4" />
        <text x="${chartW - padR}" y="${Number(thresholdY) - 4}" text-anchor="end" fill="rgba(255,130,110,0.9)" font-size="9">阈值 ${objective.threshold}</text>
        <path d="${scorePath}" fill="none" stroke="rgba(120,210,255,0.42)" stroke-width="1.2" />
        <path d="${bestPath}" fill="none" stroke="#ffb347" stroke-width="2" />
        ${dots}
        <text x="4" y="${yOf(maxY * 1.1).toFixed(1)}" fill="rgba(140,214,255,0.75)" font-size="9">${escapeHtml(maxY)}</text>
        <text x="4" y="${padT + plotH}" fill="rgba(140,214,255,0.75)" font-size="9">0</text>
        <text x="${padL}" y="${chartH - 6}" fill="rgba(140,214,255,0.65)" font-size="9">解 1</text>
        <text x="${chartW - padR}" y="${chartH - 6}" text-anchor="end" fill="rgba(140,214,255,0.65)" font-size="9">解 ${objective.evaluated}</text>
      `;
    }

    const formulaTreeHtml = formula.error
      ? `<p class="xray-empty">公式解析失败：${escapeHtml(formula.error)}</p>`
      : `${renderTree(formula.tree)}`;

    const topHtml =
      objective.topSolutions.length > 0
        ? objective.topSolutions
            .map(
              (item, index) => `<div class="xray-top-row">
                <span class="xray-top-rank">#${index + 1}</span>
                <span class="xray-top-score">${escapeHtml(item.score)}</span>
                <span class="xray-top-assign">${escapeHtml(item.assignmentText)}</span>
              </div>`,
            )
            .join('')
        : '<p class="xray-empty">当前规则集不可满足，可行解集合为空，目标函数轨迹为零点。</p>';

    return `
      <section class="xray-section">
        <div class="xray-section-title"><span>01</span> 荒谬度目标函数 AST</div>
        <div class="xray-formula">${escapeHtml(formula.formula)}</div>
        <div class="xray-ident">标识符：${escapeHtml(formula.identifiers.join(' · ') || '—')}</div>
        ${formulaTreeHtml}
      </section>
      <section class="xray-section">
        <div class="xray-section-title"><span>02</span> QED 目标函数轨迹 · ${points.length} 采样点</div>
        <div class="xray-stat-row">
          <div class="xray-stat"><span>最大荒谬度</span><strong>${escapeHtml(objective.maxScore ?? '—')}</strong></div>
          <div class="xray-stat"><span>阈值</span><strong>${escapeHtml(objective.threshold)}</strong></div>
          <div class="xray-stat"><span>已评估解</span><strong>${escapeHtml(objective.evaluated)}</strong></div>
          <div class="xray-stat"><span>解空间</span><strong>${escapeHtml(objective.totalSpace.toLocaleString('en-US'))}</strong></div>
        </div>
        ${objective.truncated ? `<p class="xray-note">解空间较大，出图前 ${objective.evaluated} 个可行解已采样；最终得分以内核判定为准。</p>` : ''}
        <div class="xray-chart-wrap">
          <svg class="xray-chart" viewBox="0 0 ${chartW} ${chartH}" role="img" aria-label="荒谬度目标函数轨迹">
            ${chartInner}
          </svg>
        </div>
        <div class="xray-legend">
          <span><i style="background:#ffb347"></i>运行最大值</span>
          <span><i style="background:rgba(120,210,255,0.55)"></i>各解荒谬度</span>
          <span><i style="background:#ff6a55"></i>阈值线</span>
        </div>
      </section>
      <section class="xray-section">
        <div class="xray-section-title"><span>03</span> 高分候选解</div>
        <div class="xray-top-list">${topHtml}</div>
      </section>
    `;
  }

  private renderMusTab(data: XRayData): string {
    const mus = data.mus;
    const statusPill = mus.applicable
      ? `<span class="xray-pill xray-pill--danger">UNSAT · ${mus.musIds.length} 条核心</span>`
      : `<span class="xray-pill xray-pill--ok">SAT · 无冲突核</span>`;

    if (!mus.applicable) {
      return `
        <section class="xray-section">
          <div class="xray-section-title"><span>MUS</span> 最小冲突核删除树</div>
          <div class="xray-step-head">${statusPill}</div>
          <p class="xray-note">${escapeHtml(mus.note)}</p>
          ${mus.hardUnsat ? `<p class="xray-note">软规则数量：${mus.softRuleCount}（固定硬公理冲突，删除法不产生软规则 MUS）</p>` : `<p class="xray-note">软规则数量：${mus.softRuleCount} · 求解耗时 ${data.solverMs.toFixed(2)} ms</p>`}
        </section>
      `;
    }

    const stepsHtml =
      mus.steps.length > 0
        ? mus.steps
            .map(
              (step) => `<div class="xray-mus-step ${step.action === 'discard' ? 'is-discard' : 'is-retain'}">
                <div class="xray-mus-node">${step.index + 1}</div>
                <div class="xray-mus-body">
                  <div class="xray-mus-line">
                    试删 <b>${escapeHtml(step.candidateId)}</b>
                    <span class="xray-mus-arrow">→</span>
                    ${step.trialUnsat ? '剩余约束仍不可满足' : '恢复可满足'}
                    <span class="xray-mus-verdict">${step.trialUnsat ? '剔除出核心' : '保留 · 属于 MUS'}</span>
                  </div>
                  <div class="xray-mus-kept">保留集合 (${step.keptIds.length})：${escapeHtml(step.keptIds.join(', ') || '∅')}</div>
                </div>
              </div>`,
            )
            .join('')
        : '<p class="xray-empty">软规则为空或无需逐条试删。</p>';

    const verificationHtml =
      mus.verification.length > 0
        ? mus.verification
            .map(
              (item) => `<div class="xray-verify-row ${item.satisfiable ? 'is-ok' : 'is-bad'}">
                <span>删除 ${escapeHtml(item.ruleId)}</span>
                <span>可满足：${item.satisfiable ? '是' : '否'}</span>
                <span>${escapeHtml(item.verdict)}</span>
              </div>`,
            )
            .join('')
        : '<p class="xray-empty">没有可验证的 MUS 软规则。</p>';

    return `
      <section class="xray-section">
        <div class="xray-section-title"><span>01</span> 最小冲突核</div>
        <div class="xray-step-head">
          ${statusPill}
          <span class="xray-kernel-flag">${mus.matchesKernel ? '与内核 extractMUS 一致' : '与内核结果不一致'}</span>
        </div>
        <div class="xray-mus-chips">
          ${mus.musIds.map((id) => `<span class="xray-mus-chip">${escapeHtml(id)}</span>`).join('')}
        </div>
        <p class="xray-note">${escapeHtml(mus.note)}</p>
      </section>
      <section class="xray-section">
        <div class="xray-section-title"><span>02</span> 删除树 · 逐条试删（固定硬公理，按原始顺序）</div>
        <div class="xray-mus-tree">${stepsHtml}</div>
      </section>
      <section class="xray-section">
        <div class="xray-section-title"><span>03</span> 删除单条后的重解验证</div>
        <div class="xray-verify-list">${verificationHtml}</div>
      </section>
    `;
  }
}

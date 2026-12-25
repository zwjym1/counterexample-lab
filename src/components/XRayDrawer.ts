import type { AstNodeData, ObjectiveTrace, XRayData } from '../core/diagnostics';
import type { CounterexampleEvalResult } from '../types/counterexample';
import { isCaseSafe } from '../utils/verdictCopy';

function escapeHtml(value: unknown): string {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function tree(node: AstNodeData, prefix = '', branch = ''): string {
  const line = `${prefix}${branch}${node.label}${node.detail ? ': ' + node.detail : ''}`;
  const indent = prefix + (branch === '├─ ' ? '│  ' : branch ? '   ' : '');
  return [line, ...(node.children ?? []).map((child, i, all) =>
    tree(child, indent, i === all.length - 1 ? '└─ ' : '├─ '))].join('\n');
}

function trajectory(trace: ObjectiveTrace) {
  const { points, threshold } = trace;
  if (!points.length) return '<p>没有可行解，无法计算目标轨迹。</p>';
  const max = Math.max(1, threshold, ...points.map(p => p.score));
  const x = (i: number) => (14 + 440 * i / Math.max(1, points.length - 1)).toFixed(2);
  const y = (value: number) => (128 - 116 * value / max).toFixed(2);
  const line = (key: 'score' | 'runningBest') => points.map((p, i) => `${x(i)},${y(p[key])}`).join(' ');
  return `<svg class="xray-chart" viewBox="0 0 470 144" role="img" aria-label="各解得分与运行最大值">
    <path d="M14 6V128H455" fill="none" stroke="#7eb5cc"/>
    <polyline points="${line('score')}" stroke="#7acfef73" fill="none"/>
    ${points.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.score)}" r="1.8" fill="#97deff"><title>${escapeHtml(p.assignmentText)} · ${p.score}</title></circle>`).join('')}
    <polyline points="${line('runningBest')}" stroke="#ffc360" stroke-width="2" fill="none"/>
    <path d="M14 ${y(threshold)}H455" stroke="#ff8364" stroke-width="1.8" stroke-dasharray="5 4"/>
    <g font-size="10" fill="#ceeaff"><text x="12" y="141">解 1</text><text x="455" y="141" text-anchor="end">解 ${trace.evaluated}</text></g>
  </svg><div class="legend"><span>各解得分</span><b>运行最大值 ${trace.maxScore}</b><em>反例阈值 ≥ ${threshold}</em></div>`;
}

export class XRayDrawer {
  private readonly root = document.createElement('aside');
  private readonly grid = document.createElement('div');

  constructor(container: HTMLElement, onClose: () => void, onStress: () => void) {
    this.root.className = 'xray-overlay';
    this.root.inert = true;
    this.root.setAttribute('aria-label', '全息逻辑蓝图');
    this.root.innerHTML = `<header><strong>X-RAY <span>／ 全息逻辑蓝图</span></strong>
      <div class="xray-result" role="status"></div><button id="stress">载入 20 条规则</button><button data-xray-close>返回桌面　T / Esc</button></header>`;
    this.root.querySelector('#stress')!.addEventListener('click', onStress);
    this.root.querySelector('[data-xray-close]')!.addEventListener('click', onClose);
    this.grid.className = 'xray-grid';
    this.root.append(this.grid);
    container.append(this.root);
  }

  get isOpen() { return !this.root.inert; }
  open() {
    this.root.inert = false;
    this.root.classList.add('is-open');
  }
  close() {
    this.root.inert = true;
    this.root.classList.remove('is-open');
  }

  render(data: XRayData, result: CounterexampleEvalResult) {
    const { ruleAsts, atlas, mus, objective: trace } = data;
    const conflict = result.verdict === 'UNSAT_CONFLICT';
    const safe = isCaseSafe(result);
    this.root.classList.toggle('has-conflict', conflict);
    this.root.querySelector('.xray-result')!.textContent = conflict
      ? `规则无解 · ${result.musRuleIds.length ? '本组冲突核：' + result.musRuleIds.join('、') : '检查固定规矩'}`
      : `${safe ? '本案目标下无反例' : '发现反例'} · 最坏得分 ${result.absurdityScore} ${safe ? '<' : '≥'} 阈值 ${result.absurdityThreshold}`;
    const rules = ruleAsts.map(r => `<button class="xray-rule" title="${escapeHtml(r.description)}">
      <b>${escapeHtml(r.ruleId)}</b> ${escapeHtml(r.operator)}</button>`).join('');
    const ops = atlas.map(op => `<div class="xray-op ${op.usedBy.length ? 'used' : ''}"
      title="${escapeHtml([op.expression, op.description, op.usedBy.join(', ')].join(' · '))}">${escapeHtml(op.operator)}<b>${op.usedBy.length}</b></div>`).join('');
    const steps = mus.steps.map(s => `<div class="xray-mus-step ${s.action}" title="试删 ${escapeHtml(s.candidateId)}，${s.trialUnsat ? '仍冲突' : '恢复可满足'}；保留 ${escapeHtml(s.keptIds.join(', '))}">
      ${s.index + 1} ├ ${escapeHtml(s.candidateId)} · ${s.action === 'retain' ? '保留' : '剔除'}</div>`).join('');
    this.grid.innerHTML = `
      <section class="ast"><h3>01　规则 AST <small title="规则怎么写：每条规矩拆成可检查的语法树">规则怎么写 · ${ruleAsts.length} 条</small></h3>
        <div class="xray-rules">${rules}</div><div class="expression"></div><pre class="xray-tree"></pre></section>
      <section class="atlas"><h3>02　算子图谱 <small title="规则有哪些类型：各算子调用次数">规则有哪些类型 · ${atlas.length} 种</small></h3><div class="ops">${ops}</div></section>
      <section class="objective"><h3>03　QED 目标轨迹 <small title="是否还有漏洞：目标得分轨迹与反例阈值">是否还有漏洞 · ${trace.points.length} 点</small></h3>
        ${conflict ? '<strong>当前 0 可行解 · 不计算风险分</strong><p>先解除这组冲突，重检有解后再查看得分轨迹。</p>' : trajectory(trace)}
        <div class="formula">${escapeHtml(trace.formula.formula)}</div>
        ${trace.truncated ? '轨迹仅含已采样解，得分以内核为准' : ''}</section>
      <section class="mus"><h3>04　MUS 删除树 <small title="哪几条互相打架：逐条试删找最小冲突组 · ${data.solverMs.toFixed(2)} ms">哪几条互相打架</small></h3>
        ${mus.applicable ? `<div class="xray-kernel-flag">${mus.matchesKernel ? '与内核 extractMUS 一致' : '与内核结果不一致'}</div>
        <div class="steps">${steps}</div><strong>冲突核　${escapeHtml(mus.musIds.join(' · '))}</strong>` : `<p>${escapeHtml(mus.note)}</p>`}</section>`;
    const buttons = this.grid.querySelectorAll<HTMLButtonElement>('.xray-rule');
    const select = (index: number) => {
      const rule = ruleAsts[index];
      buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
      this.grid.querySelector('.expression')!.textContent = `${rule.ruleId}　${rule.expression}`;
      this.grid.querySelector('.xray-tree')!.textContent = tree(rule.tree);
    };
    buttons.forEach((button, i) => { button.onclick = () => select(i); });
    if (buttons.length) select(Math.max(0, ruleAsts.findIndex(rule => result.musRuleIds.includes(rule.ruleId))));
  }
}

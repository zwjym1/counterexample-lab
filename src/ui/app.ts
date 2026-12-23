import datasetJson from '../../data/counterexample_lab_presets_payload.json';
import { compileRulesLocal } from '../ai/ruleCompiler';
import { validateCustomPresetText } from '../core/customRuleSet';
import { evaluatePreset } from '../core/ruleEngine';
import type {
  CompiledRule,
  CounterexampleEvalResult,
  DomainValue,
  PresetDataset,
  PresetPayload,
} from '../types/counterexample';
import './styles.css';

const dataset = datasetJson as PresetDataset;

interface AppState {
  presetId: string;
  patchCount: number;
  overApplied: boolean;
  customRules: CompiledRule[];
  nextCustomNumber: number;
  result: CounterexampleEvalResult | null;
  compileOutput: {
    provider: string;
    fallbackUsed: boolean;
    rules: CompiledRule[];
    warnings: string[];
  } | null;
  nlText: string;
  importedPreset: PresetPayload | null;
  usingCustom: boolean;
  importText: string;
  importErrors: string[];
  importNotice: string | null;
}

const state: AppState = {
  presetId: dataset.presets[0].presetId,
  patchCount: 0,
  overApplied: false,
  customRules: [],
  nextCustomNumber: 1,
  result: null,
  compileOutput: null,
  nlText: '',
  importedPreset: null,
  usingCustom: false,
  importText: '',
  importErrors: [],
  importNotice: null,
};

function getActivePreset(): PresetPayload {
  if (state.usingCustom && state.importedPreset) return state.importedPreset;
  const preset = dataset.presets.find((item) => item.presetId === state.presetId);
  if (!preset) throw new Error(`未找到预设: ${state.presetId}`);
  return preset;
}

function currentRules(preset: PresetPayload): CompiledRule[] {
  return [
    ...preset.initialRules,
    ...preset.patchSequenceForQED.slice(0, state.patchCount),
    ...(state.overApplied ? [preset.overConstraintForUNSAT] : []),
    ...state.customRules,
  ];
}

function ruleOrigin(rule: CompiledRule, preset: PresetPayload): { label: string; cls: string } {
  if (state.customRules.some((item) => item.ruleId === rule.ruleId)) {
    return { label: '自然语言', cls: 'tag--warn' };
  }
  if (preset.initialRules.some((item) => item.ruleId === rule.ruleId)) {
    return { label: '初始', cls: '' };
  }
  if (rule.ruleId === preset.overConstraintForUNSAT.ruleId) {
    return { label: '过度约束', cls: 'tag--danger' };
  }
  return { label: '补丁', cls: 'tag--success' };
}

function escapeHtml(value: unknown): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatValue(value: DomainValue): string {
  return typeof value === 'number' ? String(value) : `"${value}"`;
}

function renderAssignment(assignment: Record<string, DomainValue>): string {
  const rows = Object.entries(assignment)
    .map(
      ([varId, value]) =>
        `<tr><td>${escapeHtml(varId)}</td><td>${escapeHtml(formatValue(value))}</td></tr>`,
    )
    .join('');
  return `<table class="assignment"><thead><tr><th>变量</th><th>取值</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function renderResult(preset: PresetPayload, rules: CompiledRule[]): string {
  const result = state.result;
  if (!result) {
    return '<p class="muted">尚未运行。点击上方「运行判定」查看三阶段结果。</p>';
  }

  if (result.verdict === 'COUNTEREXAMPLE_FOUND') {
    return `
      <div class="verdict verdict--counterexample">
        <div class="verdict-title">COUNTEREXAMPLE_FOUND</div>
        <div>找到荒谬度达到阈值的反例（最大化荒谬度解）。</div>
        <div class="score">${escapeHtml(result.absurdityScore)}</div>
        <div class="muted">荒谬度分数 / 阈值 ${escapeHtml(result.absurdityThreshold)}</div>
        <dl class="kv">
          <dt>公式</dt><dd>${escapeHtml(preset.absurdityFormula)}</dd>
          <dt>可满足</dt><dd>${result.satisfiable ? '是' : '否'}</dd>
          <dt>求解耗时</dt><dd>${result.solveMs.toFixed(2)} ms</dd>
          <dt>参与规则</dt><dd>${escapeHtml(result.rulesEvaluated.join(', '))}</dd>
        </dl>
        <h3>反例变量取值</h3>
        ${result.counterexample ? renderAssignment(result.counterexample) : '<p class="muted">无</p>'}
      </div>
    `;
  }

  if (result.verdict === 'QED_VERIFIED') {
    return `
      <div class="verdict verdict--qed">
        <div class="verdict-title">QED_VERIFIED</div>
        <div>可满足，且不存在荒谬度 ≥ 阈值 ${escapeHtml(result.absurdityThreshold)} 的反例，零反例闭环。</div>
        <dl class="kv">
          <dt>最大荒谬度</dt><dd>${escapeHtml(result.absurdityScore)}（&lt; ${escapeHtml(result.absurdityThreshold)}）</dd>
          <dt>公式</dt><dd>${escapeHtml(preset.absurdityFormula)}</dd>
          <dt>求解耗时</dt><dd>${result.solveMs.toFixed(2)} ms</dd>
          <dt>参与规则</dt><dd>${escapeHtml(result.rulesEvaluated.join(', '))}</dd>
        </dl>
        <h3>合法解示例</h3>
        ${result.legalSolution ? renderAssignment(result.legalSolution) : '<p class="muted">无</p>'}
      </div>
    `;
  }

  const musSet = new Set(result.musRuleIds);
  const musRules = rules.filter((rule) => musSet.has(rule.ruleId));
  const hasMus = result.musRuleIds.length > 0;
  const musSummary = hasMus
    ? `当前规则集不可满足，存在最小冲突核 MUS（${result.musRuleIds.length} 条）：`
    : '当前规则集不可满足；冲突来自硬公理，未提取到软规则 MUS：';
  return `
    <div class="verdict verdict--unsat">
      <div class="verdict-title">UNSAT_CONFLICT</div>
      <div>${musSummary}</div>
      ${
        hasMus
          ? `<div class="chips" style="margin-top: var(--space-2);">
        ${result.musRuleIds.map((id) => `<span class="chip">${escapeHtml(id)}</span>`).join('')}
      </div>`
          : ''
      }
      <dl class="kv">
        <dt>可满足</dt><dd>否</dd>
        <dt>求解耗时</dt><dd>${result.solveMs.toFixed(2)} ms</dd>
        <dt>参与规则</dt><dd>${escapeHtml(result.rulesEvaluated.join(', '))}</dd>
      </dl>
      ${
        musRules.length > 0
          ? `<ul class="mus-list" style="margin-top: var(--space-2);">
        ${musRules
          .map(
            (rule) =>
              `<li class="mus-item"><span class="rule-id">${escapeHtml(rule.ruleId)}</span> ${escapeHtml(rule.description)}</li>`,
          )
          .join('')}
      </ul>`
          : ''
      }
    </div>
  `;
}

function renderMusPanel(preset: PresetPayload, rules: CompiledRule[]): string {
  const result = state.result;
  if (!result || result.verdict !== 'UNSAT_CONFLICT') {
    return '<p class="muted">仅当判定结果为 UNSAT_CONFLICT 时，这里会高亮最小冲突核（MUS）并验证删除效果。</p>';
  }
  if (result.musRuleIds.length === 0) {
    return '<p class="muted">当前不可满足来自硬公理冲突，MUS 提取仅针对非硬公理规则，因此没有可逐条删除验证的软规则。</p>';
  }

  const musSet = new Set(result.musRuleIds);
  const verification = result.musRuleIds.map((ruleId) => {
    const reduced = rules.filter((rule) => rule.ruleId !== ruleId);
    const reducedResult = evaluatePreset(preset, reduced);
    return { ruleId, verdict: reducedResult.verdict, satisfiable: reducedResult.satisfiable };
  });
  const allRestored = verification.every((item) => item.satisfiable);
  const summary = allRestored
    ? '<p>删掉其中任一条即可恢复可满足（以下为求解器对删除后规则集的实测）：</p>'
    : '<p>当前存在多个冲突核，求解器只返回其中一个极小冲突核；删除其中单条后规则集仍可能不可满足（以下为实测）：</p>';

  return `
    <div class="chips">
      ${result.musRuleIds.map((id) => `<span class="chip">${escapeHtml(id)}</span>`).join('')}
    </div>
    ${summary}
    <ul class="mus-list">
      ${verification
        .map(
          (item) =>
            `<li class="mus-item">删除 <span class="rule-id">${escapeHtml(item.ruleId)}</span> → 可满足：${
              item.satisfiable ? '是' : '否'
            }，判定 <strong>${escapeHtml(item.verdict)}</strong></li>`,
        )
        .join('')}
    </ul>
    <p class="muted">MUS 规则 ID：${escapeHtml([...musSet].join(', '))}</p>
  `;
}

function renderImportFeedback(): string {
  if (state.importErrors.length > 0) {
    return `
      <div class="import-feedback import-errors" role="alert">
        <div class="import-error-title">导入失败：${state.importErrors.length} 项校验未通过，当前规则集未变更</div>
        <ul class="import-error-list">
          ${state.importErrors.map((error) => `<li>${escapeHtml(error)}</li>`).join('')}
        </ul>
      </div>
    `;
  }
  if (state.importNotice) {
    return `<p class="import-success">${escapeHtml(state.importNotice)}</p>`;
  }
  return '';
}

function renderCompileOutput(): string {
  const output = state.compileOutput;
  if (!output) return '';
  const rulesHtml =
    output.rules.length > 0
      ? `<ul class="rule-list">${output.rules
          .map(
            (rule) =>
              `<li class="rule-item"><div class="rule-head"><span class="rule-id">${escapeHtml(rule.ruleId)}</span><span class="tag tag--warn">${escapeHtml(rule.operator)}</span></div><div class="rule-desc">${escapeHtml(rule.description)}</div></li>`,
          )
          .join('')}</ul>`
      : '<p class="nl-error">未能编译：未生成任何规则，当前规则集未变更。</p>';
  const warningsHtml =
    output.warnings.length > 0
      ? `<ul class="warning-list">${output.warnings.map((warning) => `<li>${escapeHtml(warning)}</li>`).join('')}</ul>`
      : '';
  return `
    <div class="nl-output">
      <div>编译通道：<span class="tag tag--warn">${escapeHtml(output.provider)}</span>
        <span class="muted">fallbackUsed=${String(output.fallbackUsed)}</span></div>
      ${rulesHtml}
      ${warningsHtml}
    </div>
  `;
}

function render(): void {
  const preset = getActivePreset();
  const isCustomActive = state.usingCustom && state.importedPreset !== null;
  const rules = currentRules(preset);
  const musSet = new Set(state.result?.verdict === 'UNSAT_CONFLICT' ? state.result.musRuleIds : []);
  const nextPatch = preset.patchSequenceForQED[state.patchCount];
  const allPatchesApplied = state.patchCount >= preset.patchSequenceForQED.length;
  const overId = preset.overConstraintForUNSAT.ruleId;
  const presetLabel = isCustomActive
    ? `<span class="tag tag--warn custom-badge">自定义规则集</span> ${escapeHtml(preset.name)}（${escapeHtml(preset.presetId)}）`
    : `${escapeHtml(preset.name)}（${escapeHtml(preset.presetId)}）`;

  const app = document.getElementById('app');
  if (!app) return;

  app.innerHTML = `
    <div class="app">
      <header class="topbar">
        <div>
          <h1>反例实验室 · Counterexample Lab</h1>
          <div class="subtitle">三阶段判定：COUNTEREXAMPLE_FOUND / QED_VERIFIED / UNSAT_CONFLICT</div>
        </div>
        <div class="muted">当前预设：${presetLabel}</div>
      </header>

      <main class="layout">
        <aside class="panel" aria-label="预设与规则集">
          <h2>预设切换</h2>
          <div class="preset-list">
            ${dataset.presets
              .map(
                (item) =>
                  `<button type="button" class="btn ${!state.usingCustom && item.presetId === state.presetId ? 'is-active' : ''}" data-action="preset" data-preset-id="${escapeHtml(item.presetId)}">${escapeHtml(item.name)}</button>`,
              )
              .join('')}
            ${
              state.importedPreset
                ? `<button type="button" class="btn ${state.usingCustom ? 'is-active' : ''}" data-action="preset" data-preset-id="${escapeHtml(state.importedPreset.presetId)}" data-custom="true">自定义规则集 · ${escapeHtml(state.importedPreset.name)}</button>`
                : ''
            }
          </div>

          <hr class="section-divider" />
          <h2>当前规则集（${rules.length} 条）</h2>
          <ul class="rule-list">
            ${rules
              .map((rule) => {
                const origin = ruleOrigin(rule, preset);
                const isMus = musSet.has(rule.ruleId);
                return `<li class="rule-item ${isMus ? 'is-mus' : ''}">
                  <div class="rule-head">
                    <span class="rule-id">${escapeHtml(rule.ruleId)}</span>
                    <span class="tag ${origin.cls}">${origin.label}</span>
                    ${isMus ? '<span class="tag tag--danger">MUS</span>' : ''}
                  </div>
                  <div class="rule-desc">${escapeHtml(rule.description)}</div>
                  <div class="rule-meta">${escapeHtml(rule.operator)}</div>
                </li>`;
              })
              .join('')}
          </ul>

          <div class="btn-row">
            <button type="button" class="btn" data-action="add-patch" ${allPatchesApplied ? 'disabled' : ''}>
              ${allPatchesApplied ? '补丁已全部叠加' : `叠加补丁 ${escapeHtml(nextPatch.ruleId)}`}
            </button>
            <button type="button" class="btn ${state.overApplied ? 'is-active' : ''}" data-action="toggle-over">
              ${state.overApplied ? `移除过度约束 ${escapeHtml(overId)}` : `叠加过度约束 ${escapeHtml(overId)}`}
            </button>
            <button type="button" class="btn" data-action="reset-rules">重置规则集</button>
          </div>

          <hr class="section-divider" />
          <h2>导入自定义规则集</h2>
          <div class="import-box">
            <label class="file-label" for="custom-file-input">选择本地 JSON 文件</label>
            <input type="file" id="custom-file-input" class="file-input" accept=".json,application/json" />
            <textarea id="custom-json-input" class="nl-input import-input" placeholder="或直接粘贴单个预设 JSON（variables / initialRules / patchSequenceForQED / overConstraintForUNSAT / absurdityFormula / absurdityThreshold）">${escapeHtml(state.importText)}</textarea>
            <div class="btn-row">
              <button type="button" class="btn" data-action="import-custom">导入自定义规则集</button>
            </div>
            ${renderImportFeedback()}
          </div>
        </aside>

        <section class="panel" aria-label="判定结果">
          <h2>运行判定</h2>
          <button type="button" class="btn btn-primary" data-action="run">运行判定</button>
          <div class="muted">荒谬度公式：${escapeHtml(preset.absurdityFormula)} · 阈值 ${escapeHtml(preset.absurdityThreshold)}</div>
          ${renderResult(preset, rules)}
        </section>

        <aside class="panel" aria-label="MUS 与自然语言规则">
          <h2>最小冲突核（MUS）</h2>
          ${renderMusPanel(preset, rules)}

          <hr class="section-divider" />
          <h2>自然语言规则（零 Key 正则降级）</h2>
          <textarea id="nl-input" class="nl-input" placeholder="例如：每人最多值班 2 次；禁止连续值班；GPA 至少 3.5；零处分；论文至少 1 篇">${escapeHtml(state.nlText)}</textarea>
          <div class="btn-row">
            <button type="button" class="btn" data-action="compile-nl">编译并加入规则集</button>
            <button type="button" class="btn" data-action="clear-custom" ${state.customRules.length === 0 ? 'disabled' : ''}>清空自然语言规则</button>
          </div>
          ${renderCompileOutput()}
        </aside>
      </main>
    </div>
  `;

  bindEvents();
}

function invalidateResult(): void {
  state.result = null;
}

function bindEvents(): void {
  const app = document.getElementById('app');
  if (!app) return;

  app.querySelectorAll<HTMLButtonElement>('[data-action]').forEach((button) => {
    button.addEventListener('click', () => {
      const action = button.dataset.action;
      const preset = getActivePreset();

      if (action === 'preset') {
        if (button.dataset.custom === 'true' && state.importedPreset) {
          state.usingCustom = true;
          state.presetId = state.importedPreset.presetId;
        } else {
          state.usingCustom = false;
          state.presetId = button.dataset.presetId ?? state.presetId;
        }
        state.patchCount = 0;
        state.overApplied = false;
        state.customRules = [];
        state.nextCustomNumber = 1;
        state.compileOutput = null;
        state.nlText = '';
        invalidateResult();
      } else if (action === 'import-custom') {
        const importInput = document.getElementById('custom-json-input') as HTMLTextAreaElement | null;
        if (importInput) state.importText = importInput.value;
        const validation = validateCustomPresetText(state.importText);
        if (!validation.ok) {
          state.importErrors = validation.errors;
          state.importNotice = null;
        } else {
          const reservedIds = new Set(dataset.presets.map((item) => item.presetId));
          let customPresetId = validation.preset.presetId;
          if (reservedIds.has(customPresetId)) customPresetId = `custom_${customPresetId}`;
          const imported: PresetPayload = { ...validation.preset, presetId: customPresetId };
          state.importedPreset = imported;
          state.usingCustom = true;
          state.presetId = imported.presetId;
          state.patchCount = 0;
          state.overApplied = false;
          state.customRules = [];
          state.nextCustomNumber = 1;
          state.compileOutput = null;
          state.nlText = '';
          state.result = null;
          state.importErrors = [];
          state.importNotice = `已导入自定义规则集「${imported.name}」：${imported.variables.length} 个变量 / ${imported.initialRules.length + imported.patchSequenceForQED.length + 1} 条规则`;
        }
      } else if (action === 'add-patch') {
        if (state.patchCount < preset.patchSequenceForQED.length) state.patchCount += 1;
        invalidateResult();
      } else if (action === 'toggle-over') {
        state.overApplied = !state.overApplied;
        invalidateResult();
      } else if (action === 'reset-rules') {
        state.patchCount = 0;
        state.overApplied = false;
        state.customRules = [];
        state.nextCustomNumber = 1;
        state.compileOutput = null;
        state.nlText = '';
        invalidateResult();
      } else if (action === 'run') {
        state.result = evaluatePreset(preset, currentRules(preset));
      } else if (action === 'compile-nl') {
        const input = document.getElementById('nl-input') as HTMLTextAreaElement | null;
        state.nlText = input?.value ?? state.nlText;
        const compiled = compileRulesLocal(state.nlText, preset.variables, {
          ruleIdPrefix: 'N',
          startRuleNumber: state.nextCustomNumber,
        });
        state.customRules = [...state.customRules, ...compiled.rules];
        state.nextCustomNumber += compiled.rules.length;
        state.compileOutput = {
          provider: compiled.provider,
          fallbackUsed: compiled.fallbackUsed,
          rules: compiled.rules,
          warnings: compiled.warnings,
        };
        invalidateResult();
      } else if (action === 'clear-custom') {
        state.customRules = [];
        state.nextCustomNumber = 1;
        state.compileOutput = null;
        invalidateResult();
      }

      render();
    });
  });

  const nlInput = document.getElementById('nl-input') as HTMLTextAreaElement | null;
  if (nlInput) {
    nlInput.addEventListener('input', () => {
      state.nlText = nlInput.value;
    });
  }

  const importInput = document.getElementById('custom-json-input') as HTMLTextAreaElement | null;
  if (importInput) {
    importInput.addEventListener('input', () => {
      state.importText = importInput.value;
    });
  }

  const fileInput = document.getElementById('custom-file-input') as HTMLInputElement | null;
  if (fileInput) {
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      void file.text().then((text) => {
        state.importText = text;
        state.importErrors = [];
        state.importNotice = null;
        render();
      });
    });
  }
}

render();

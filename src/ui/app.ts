import * as THREE from 'three';
import datasetJson from '../../data/counterexample_lab_presets_payload.json';
import { compileRulesLocal } from '../ai/ruleCompiler';
import { validateCustomPresetText } from '../core/customRuleSet';
import { buildXRayData } from '../core/diagnostics';
import { evaluatePreset } from '../core/ruleEngine';
import { FloatingHud } from '../components/FloatingHud';
import { OnboardingTour } from '../components/OnboardingTour';
import { XRayDrawer } from '../components/XRayDrawer';
import { LogicThemeController } from '../scene/LogicThemeController';
import { RuleCardsAndChains3D, type RuleCardData } from '../scene/RuleCardsAndChains3D';
import { detectSceneKind } from '../scene/scenarioConfig';
import { TribunalBoard3D } from '../scene/TribunalBoard3D';
import type {
  CompiledRule,
  CounterexampleEvalResult,
  PresetDataset,
  PresetPayload,
  RuleOperator,
} from '../types/counterexample';
import { SoundEngine } from '../utils/sound';
import { cases, computePressure, demand, describeVerdict, isCaseSafe, scoreReason } from '../utils/verdictCopy';
import { getCustomCheckupBase } from './casePresets';
import { exportPolicyMarkdown } from './policyExporter';
import { RULE_SCENARIOS, type RuleDsl } from './ruleBlocks';
import './styles.css';

const dataset = datasetJson as PresetDataset;

function escapeHtml(value: unknown): string {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function supportsWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    if (!context) return false;
    context.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

const builtinKeys = ['preset_1', 'preset_2', 'preset_3'] as const;
type BuiltinKey = typeof builtinKeys[number];
type PresetKey = BuiltinKey | 'custom' | 'stress20';
function getBuiltinPreset(presetId: BuiltinKey): PresetPayload {
  const preset = dataset.presets.find((item) => item.presetId === presetId);
  if (!preset) throw new Error(`未找到预设: ${presetId}`);
  return preset;
}

function buildStressPreset(base: PresetPayload): PresetPayload {
  const fullDomain = ['Alice', 'Bob', 'Carol', 'Dave'];
  const shiftIds = base.variables.map((variable) => variable.varId);
  const extraRules: CompiledRule[] = [];
  const pushRule = (
    ruleId: string,
    description: string,
    operator: RuleOperator,
    scope: string[],
    params: Record<string, unknown>,
  ): void => {
    extraRules.push({ ruleId, description, scope, operator, params, isHardAxiom: false });
  };
  shiftIds.forEach((varId, index) => {
    pushRule(`R${8 + index}`, `${varId} 可排任意成员（冗余白名单）`, 'in', [varId], { values: [...fullDomain] });
  });
  pushRule('R13', '每位成员最多值班 5 次（冗余上限）', 'max_load_lte', shiftIds, { limit: 5 });
  pushRule('R14', '每位成员最多值班 4 次（冗余上限）', 'max_load_lte', shiftIds, { limit: 4 });
  pushRule('R15', '每位成员至少值班 0 次（冗余下限）', 'min_load_gte', shiftIds, { limit: 0 });
  pushRule('R16', 'Bob 最多值班 5 次（冗余上限）', 'member_load_lte', shiftIds, { member: 'Bob', limit: 5 });
  pushRule('R17', 'Carol 最多值班 5 次（冗余上限）', 'member_load_lte', shiftIds, { member: 'Carol', limit: 5 });
  pushRule('R18', 'Dave 最多值班 5 次（冗余上限）', 'member_load_lte', shiftIds, { member: 'Dave', limit: 5 });
  pushRule('R19', 'D1 只能是四名成员之一（冗余白名单）', 'in', ['D1'], { values: [...fullDomain] });
  pushRule('R20', 'D5 不得由 Nobody 值班（永真约束）', 'neq', ['D5'], { value: 'Nobody' });

  return {
    presetId: 'stress_20',
    name: '20 条规则瞬间死锁',
    variables: base.variables,
    absurdityFormula: base.absurdityFormula,
    absurdityThreshold: base.absurdityThreshold,
    initialRules: [
      ...base.initialRules,
      ...base.patchSequenceForQED,
      base.overConstraintForUNSAT,
      ...extraRules,
    ],
    patchSequenceForQED: [],
    overConstraintForUNSAT: base.overConstraintForUNSAT,
  };
}

class TribunalApp {
  private readonly theme = new LogicThemeController();
  private readonly sound = new SoundEngine();
  private readonly board: TribunalBoard3D | null;
  private readonly ruleCards: RuleCardsAndChains3D | null;
  private readonly hud: FloatingHud;
  private readonly xray: XRayDrawer;
  private readonly tour: OnboardingTour | null;
  private fallbackPanel: HTMLElement | null = null;
  private readonly raycaster = new THREE.Raycaster();
  private readonly stressPreset: PresetPayload;
  private tourSnapshot: {
    key: PresetKey; preset: PresetPayload; rules: CompiledRule[];
    closed: Set<PresetKey>; nextNumber: number;
    torn: { rule: CompiledRule; reason: string }[];
  } | null = null;
  private tourDirty = false;
  private torn: { rule: CompiledRule; reason: string }[] = [];
  private timer: number | null = null;
  private chipPitchToggle = false;
  private presetKey: PresetKey = 'preset_1';
  private preset = getBuiltinPreset('preset_1');
  private rules: CompiledRule[] = [];
  private result!: CounterexampleEvalResult;
  private nextNumber = 1;
  private closed = new Set<PresetKey>();
  constructor() {
    const container = document.getElementById('app');
    if (!container) throw new Error('缺少 #app 容器');
    container.innerHTML = '<div class="stage" id="stage"><div class="hud-layer" id="hud-layer"></div></div>';
    const stage = document.getElementById('stage') as HTMLElement;
    const hudLayer = document.getElementById('hud-layer') as HTMLElement;

    this.stressPreset = buildStressPreset(getBuiltinPreset('preset_1'));
    this.hud = new FloatingHud(hudLayer, {
      tear: id => this.handleDeleteRule(id),
      move: (step, custom) => {
        if (!step && custom === undefined) return this.activate(this.presetKey, this.preset);
        const index = RULE_SCENARIOS.indexOf(detectSceneKind(this.preset));
        const next = (index + step + builtinKeys.length) % builtinKeys.length;
        if (custom ?? (this.presetKey === 'custom' && this.preset.presetId.startsWith('custom_checkup_'))) this.activate('custom', getCustomCheckupBase(RULE_SCENARIOS[next]));
        else this.activate(builtinKeys[next], getBuiltinPreset(builtinKeys[next]));
      },
      policy: () => this.policyMarkdown(),
      play: id => {
        const card = this.available().find(rule => rule.ruleId === id);
        if (!card) return;
        this.torn = this.torn.filter(item => item.rule.ruleId !== card.ruleId);
        this.rules.push(card);
        this.present('play');
      },
      write: (dsl, clause) => this.write(dsl, clause),
      importCase: text => this.importCase(text),
      xray: () => this.toggle(),
      sound: () => {
        this.hud.setAudio('sound', this.sound.toggle());
        if (this.sound.enabled) this.sound.woodTap(1);
      },
      music: () => this.hud.setAudio('music', this.sound.toggleMusic()),
      tour: () => this.tour?.open(),
      demo: () => this.tour?.open({ demo: true }),
    });
    this.xray = new XRayDrawer(hudLayer, () => this.toggle(), () => this.activate('stress20', this.stressPreset));

    let board: TribunalBoard3D | null = null;
    let ruleCards: RuleCardsAndChains3D | null = null;
    let tour: OnboardingTour | null = null;
    let initError: unknown = null;
    if (!supportsWebGL()) {
      initError = new Error('WebGL unavailable');
    } else {
      try {
        board = new TribunalBoard3D(stage, this.theme, {
          onChipLand: () => {
            this.chipPitchToggle = !this.chipPitchToggle;
            this.sound.woodTap(this.chipPitchToggle ? 1 : 0.86);
          },
        });
        const cards = new RuleCardsAndChains3D(board.scene, board.getCamera(), this.theme, {
          onDeleteRule: (ruleId) => this.handleDeleteRule(ruleId),
          onCardSlam: () => this.sound.cardSlam(),
          onChainAlarm: () => this.sound.chainAlarm(),
          onChainSnap: () => this.sound.chainSnap(),
          onDeleteReady: () => this.syncTearPhase(),
        });
        board.registerUpdatable((dt, elapsed) => cards.update(dt, elapsed));
        ruleCards = cards;
      } catch (error) {
        initError = error;
      }
    }
    if (initError) {
      try {
        board?.dispose();
      } catch {
        // 初始化中断时忽略二次清理异常
      }
      board = null;
      ruleCards = null;
      stage.querySelectorAll('.tribunal-canvas, .pawn-bubble').forEach(el => el.remove());
      this.createFallback(stage, initError);
      this.hud.setFallbackMode();
    }
    this.board = board;
    this.ruleCards = ruleCards;
    if (board && ruleCards) {
      const boundBoard = board;
      tour = new OnboardingTour({
        container: hudLayer,
        getStep3Rect: () => this.conflictScreenRect(),
        getDeletePoints: () => this.conflictDeletePoints(),
        isStep3Settled: () => this.ruleCards?.isConflictSettled() ?? true,
        onOpen: () => this.enterTour(),
        onEnterStep3: () => this.enterTourConflict(),
        onLeaveStep3: () => this.leaveTourState(),
        onClose: () => {
          this.hud.setInert(this.theme.isBlueprint);
          boundBoard.getCanvas().focus({ preventScroll: true });
        },
      });
      boundBoard.getCanvas().setAttribute('tabindex', '-1');
    }
    this.tour = tour;
    this.hud.setAudio('sound', this.sound.enabled);
    this.hud.setAudio('music', this.sound.musicEnabled);
    this.activate(this.presetKey, this.preset);
    this.bindCanvasEvents();
    this.bindKeyboard();
    this.exposeDebugApi();
    window.addEventListener('beforeunload', () => this.dispose());
    if (this.tour && !OnboardingTour.hasSeen()) {
      requestAnimationFrame(() => { if (this.tour && !this.tour.isOpen) this.tour.open(); });
    }
  }

  private createFallback(stage: HTMLElement, error: unknown): void {
    const panel = document.createElement('section');
    panel.className = 'fallback-panel';
    panel.id = 'fallback-panel';
    panel.setAttribute('aria-label', '规则法庭二维兼容视图');
    panel.dataset.webglError = error instanceof Error ? error.message : String(error ?? '');
    panel.innerHTML = `
      <div class="fallback-compat" role="alert"><strong>兼容性提示：</strong>当前浏览器或设备未启用 WebGL，3D 沙盘无法启动，已切换为二维规则法庭。规则求解、反例结论、出牌 / 撕牌与规章导出仍可正常使用；启用硬件加速或更换支持 WebGL 的浏览器即可恢复 3D 沙盘。</div>
      <h2>规则法庭 · 二维规则视图</h2>
      <p class="fallback-purpose">输入制度规则 → 找最坏合规反例 → 修订与导出</p>
      <div class="fallback-verdict" data-fallback-verdict role="status"></div>
      <h3>当前规则 <small data-fallback-count></small></h3>
      <ul class="fallback-rules" data-fallback-rules></ul>`;
    stage.append(panel);
    this.fallbackPanel = panel;
  }

  private renderFallback(): void {
    const panel = this.fallbackPanel;
    if (!panel || !this.result) return;
    const result = this.result;
    const mus = new Set(result.musRuleIds);
    const nextRule = this.available().find(rule => rule !== this.preset.overConstraintForUNSAT);
    const copy = describeVerdict(result, nextRule?.ruleId, false);
    const assignment = result.counterexample ?? result.legalSolution;
    const assignmentText = assignment
      ? Object.entries(assignment).map(([key, value]) => `${key}=${value}`).join(' · ')
      : '无可行解';
    const verdict = panel.querySelector<HTMLElement>('[data-fallback-verdict]')!;
    verdict.dataset.tone = copy.tone;
    verdict.innerHTML = `<strong>${escapeHtml(copy.headline)}</strong><span>${escapeHtml(copy.detail)}</span>
      <dl><dt>原始风险分</dt><dd>${escapeHtml(result.absurdityScore ?? '—')}</dd><dt>反例阈值</dt><dd>${escapeHtml(result.absurdityThreshold)}</dd></dl>
      <p class="fallback-assignment">${result.verdict === 'UNSAT_CONFLICT'
        ? `冲突核：${escapeHtml(result.musRuleIds.join('、') || '固定规矩')}`
        : `当前${result.counterexample ? '反例' : '合规解'}：${escapeHtml(assignmentText)}`}</p>`;
    const list = panel.querySelector<HTMLElement>('[data-fallback-rules]')!;
    list.replaceChildren(...this.rules.map((rule) => {
      const item = document.createElement('li');
      item.className = `fallback-rule${mus.has(rule.ruleId) ? ' is-mus' : ''}`;
      item.dataset.fallbackRule = rule.ruleId;
      const id = document.createElement('b');
      id.textContent = rule.ruleId;
      const text = document.createElement('span');
      text.textContent = this.caption(rule);
      const tag = document.createElement('em');
      tag.textContent = mus.has(rule.ruleId) ? '冲突红牌' : rule.operator;
      item.append(id, text, tag);
      return item;
    }));
    panel.querySelector<HTMLElement>('[data-fallback-count]')!.textContent = `${this.rules.length} 条`;
  }

  private syncTearPhase(): void {
    if (!this.result) return;
    const phase = !this.result.musRuleIds.length ? 'idle'
      : this.ruleCards ? this.ruleCards.getDeletePhase() : 'ready';
    this.hud.setTearPhase(phase);
  }

  private enterTour(): void {
    this.hud.setInert(true);
    this.tourSnapshot = {
      key: this.presetKey, preset: this.preset, rules: [...this.rules],
      closed: new Set(this.closed), nextNumber: this.nextNumber,
      torn: [...this.torn],
    };
    this.tourDirty = false;
    const base = getBuiltinPreset('preset_1');
    const pristine = this.presetKey === 'preset_1' && this.preset === base &&
      this.rules.length === base.initialRules.length &&
      this.rules.every((rule, index) => rule === base.initialRules[index]);
    if (!pristine) {
      this.tourDirty = true;
      this.presetKey = 'preset_1';
      this.preset = base;
      this.rules = [...base.initialRules];
      this.nextNumber = 1;
      this.torn = [];
      this.present('open');
    }
  }

  private enterTourConflict(): void {
    if (!this.tourSnapshot) return;
    const base = getBuiltinPreset('preset_1');
    this.tourDirty = true;
    this.presetKey = 'preset_1';
    this.preset = base;
    this.rules = [...base.initialRules, ...base.patchSequenceForQED, base.overConstraintForUNSAT];
    this.nextNumber = 1;
    this.torn = [];
    this.present('play');
  }

  private leaveTourState(): void {
    const snapshot = this.tourSnapshot;
    this.tourSnapshot = null;
    if (!snapshot || !this.tourDirty) return;
    this.tourDirty = false;
    this.presetKey = snapshot.key;
    this.preset = snapshot.preset;
    this.rules = snapshot.rules;
    this.closed = snapshot.closed;
    this.nextNumber = snapshot.nextNumber;
    this.torn = snapshot.torn;
    this.present('open');
  }

  private policyMarkdown(): string {
    return exportPolicyMarkdown({
      scenarioName: this.preset.name,
      activeRules: this.rules,
      absurdityScore: this.result.absurdityScore,
      absurdityThreshold: this.result.absurdityThreshold,
      verdict: this.result.verdict,
      tornRules: this.torn.map(item => item.rule),
      tornReasons: Object.fromEntries(this.torn.map(item => [item.rule.ruleId, item.reason])),
    });
  }

  private conflictScreenRect() {
    const board = this.board;
    const ruleCards = this.ruleCards;
    if (!board || !ruleCards) return null;
    const rect = board.getCanvas().getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return ruleCards.getConflictScreenRect(rect);
  }

  private deleteScreenPoint(ruleId: string) {
    const board = this.board;
    const ruleCards = this.ruleCards;
    if (!board || !ruleCards) {
      const button = document.querySelector<HTMLElement>(`#tear-list [data-tear-id="${ruleId}"]`);
      if (!button) return null;
      const rect = button.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }
    const world = ruleCards.getDeleteButtonWorldPosition(ruleId);
    if (!world) return null;
    const camera = board.getCamera();
    const projected = world.clone().project(camera);
    const rect = board.getCanvas().getBoundingClientRect();
    return {
      x: rect.left + (projected.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-projected.y * 0.5 + 0.5) * rect.height,
    };
  }

  private conflictDeletePoints() {
    const points: { x: number; y: number }[] = [];
    for (const id of this.result.musRuleIds) {
      const point = this.deleteScreenPoint(id);
      if (point) points.push(point);
    }
    return points;
  }

  private activate(key: PresetKey, preset: PresetPayload) {
    this.presetKey = key;
    this.preset = preset;
    this.rules = [...preset.initialRules];
    this.nextNumber = 1;
    this.torn = [];
    this.present('open');
  }

  private available() {
    const { patchSequenceForQED, overConstraintForUNSAT } = this.preset;
    const available = (rule: CompiledRule) => !this.rules.includes(rule);
    return [...patchSequenceForQED.filter(available).slice(0, 3),
      ...(available(overConstraintForUNSAT) && !this.preset.initialRules.includes(overConstraintForUNSAT) ? [overConstraintForUNSAT] : [])];
  }

  private caption(rule: CompiledRule) {
    return demand(rule, detectSceneKind(this.preset), this.presetKey === 'custom');
  }

  private syncCards(animateNew: boolean) {
    const blueprint = this.theme.isBlueprint;
    const cards = this.rules.map((rule): RuleCardData => {
      const originTone = rule === this.preset.overConstraintForUNSAT ? 'over' :
        this.preset.initialRules.includes(rule) ? 'initial' : this.preset.patchSequenceForQED.includes(rule) ? 'patch' : 'custom';
      return {
        rule: blueprint ? rule : { ...rule, description: this.caption(rule) },
        originTone, originLabel: { over: '加码', initial: '原规矩', patch: '堵漏', custom: '手写' }[originTone],
      };
    });
    if (!this.ruleCards) {
      this.renderFallback();
      return;
    }
    this.ruleCards.setCards({ cards, musIds: this.result.musRuleIds, blueprint, animateNew });
  }

  private present(action: 'open' | 'play' | 'tear') {
    this.clearTimer();
    const preset = this.preset;
    const kind = detectSceneKind(preset);
    const result = this.result = evaluatePreset(preset, this.rules);
    const conflict = result.verdict === 'UNSAT_CONFLICT';
    const stamp = isCaseSafe(result);
    this.board?.applyJudgement({ preset, kind, verdict: result.verdict,
      assignment: result.counterexample ?? result.legalSolution ?? null,
      mode: conflict ? 'clear' : action === 'open' ? 'slam' : 'spring',
    });
    this.board?.setConflictMode(conflict);
    this.syncCards(action === 'play');
    if (action === 'play') {
      if (conflict) this.sound.cardSlam();
      else this.sound.paperSlide();
    }
    const custom = this.presetKey === 'custom';
    if (stamp && !custom) this.closed.add(this.presetKey);
    const title = custom ? preset.name : this.presetKey === 'stress20' ? '排班特案 · 20 条规矩' : cases[kind];
    this.hud.render(title, kind, result, this.available().map(rule => ({
      id: rule.ruleId, label: this.caption(rule), strict: rule === preset.overConstraintForUNSAT,
    })), {
      progress: builtinKeys.map(key => ({ current: key === this.presetKey, closed: this.closed.has(key) })),
      conflictCards: this.rules.filter(rule => result.musRuleIds.includes(rule.ruleId))
        .map(rule => ({ id: rule.ruleId, label: this.caption(rule) })),
      stamp, rechecked: action === 'tear', custom, reason: scoreReason(preset, result),
    });
    this.syncTearPhase();
    if (this.xray.isOpen) this.renderBlueprint();
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (conflict) {
      if (!reduced) this.board?.triggerShake(.065, .23);
    } else if (action !== 'open') {
      this.timer = window.setTimeout(() => {
        this.timer = null;
        if (stamp) this.sound.settleChime();
        else this.sound.comedicThud();
      }, reduced ? 0 : stamp ? 350 : 425);
    }
  }

  private handleDeleteRule(id: string) {
    if (!this.result.musRuleIds.includes(id)) return;
    const rule = this.rules.find(item => item.ruleId === id);
    if (!rule) return;
    const peers = this.result.musRuleIds.filter(peer => peer !== id);
    const reason = peers.length
      ? `与第 ${peers.join('、')} 条构成逻辑冲突，经反例压测无解后废止`
      : '经反例压测无解后废止';
    this.torn = this.torn.filter(item => item.rule.ruleId !== id);
    this.torn.push({ rule, reason });
    this.ruleCards?.burstChain(id);
    this.rules = this.rules.filter(item => item.ruleId !== id);
    this.present('tear');
  }

  private write(dsl: RuleDsl, clause?: string) {
    const occupied = new Set([...this.rules, ...this.preset.patchSequenceForQED, this.preset.overConstraintForUNSAT].map(r => r.ruleId));
    const compiled = typeof dsl === 'string'
      ? compileRulesLocal(dsl.trim(), this.preset.variables, { ruleIdPrefix: 'N', startRuleNumber: this.nextNumber })
      : { rules: [dsl], warnings: [] };
    if (compiled.rules.some(rule => rule.scope.some(id => !this.preset.variables.some(v => v.varId === id)))) {
      this.hud.reject('这条积木与导入案卷的变量不匹配，请换一条规矩。');
      return false;
    }
    if (!compiled.rules.length || compiled.warnings.length) {
      this.hud.reject('未能编译，规矩未变。' + compiled.warnings.join('；'));
      this.sound.softError();
      return false;
    }
    for (const rule of compiled.rules) {
      while (occupied.has('N' + this.nextNumber)) this.nextNumber++;
      this.rules.push({ ...rule, description: clause ?? rule.description, ruleId: 'N' + this.nextNumber++ });
    }
    this.present('play');
    return true;
  }

  private importCase(text: string) {
    const validation = validateCustomPresetText(text);
    if (!validation.ok) {
      this.hud.importErrors(validation.errors);
      this.sound.softError();
      return;
    }
    const reservedIds = new Set(dataset.presets.map((item) => item.presetId));
    let customPresetId = validation.preset.presetId;
    if (reservedIds.has(customPresetId)) customPresetId = `custom_${customPresetId}`;
    const imported: PresetPayload = { ...validation.preset, presetId: customPresetId };
    this.hud.clearImportErrors();
    this.hud.closeImportModal();
    if (this.theme.isBlueprint) this.toggle();
    this.activate('custom', imported);
  }

  private diagnostics() { return buildXRayData(this.preset, this.rules, this.result); }

  private renderBlueprint() {
    this.xray.render(this.diagnostics(), this.result);
  }

  private toggle() {
    this.theme.toggle();
    this.hud.setTheme(this.theme.isBlueprint);
    this.syncCards(false);
    if (this.theme.isBlueprint) {
      this.xray.open();
      this.renderBlueprint();
    } else this.xray.close();
    this.sound.scanWhoosh();
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
  }
  private bindCanvasEvents(): void {
    const board = this.board;
    const ruleCards = this.ruleCards;
    if (!board || !ruleCards) return;
    const canvas = board.getCanvas();
    let press: { id: string; pointer: number; x: number; y: number; result: CounterexampleEvalResult } | null = null;
    canvas.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0) return;
      const id = this.pickDeleteButton(event);
      if (!id) {
        const phase = ruleCards.getDeletePhase();
        if (phase === 'rising' || phase === 'bursting') {
          this.hud.flashTearFeedback('红牌还在就位，请稍候片刻，或直接点下方「撕掉」按钮');
        }
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      canvas.setPointerCapture(event.pointerId);
      press = { id, pointer: event.pointerId, x: event.clientX, y: event.clientY, result: this.result };
    }, true);
    canvas.addEventListener('lostpointercapture', () => { press = null; });
    canvas.addEventListener('pointermove', event => {
      if (press?.pointer === event.pointerId) event.stopImmediatePropagation();
    }, true);
    canvas.addEventListener('pointerup', event => {
      if (press?.pointer !== event.pointerId) return;
      event.stopImmediatePropagation();
      const start = press;
      press = null;
      if (start.result === this.result && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 7) this.handleDeleteRule(start.id);
    }, true);
    canvas.addEventListener('pointermove', (event) => {
      const ruleId = this.pickDeleteButton(event);
      ruleCards.setHoveredDelete(ruleId);
      canvas.style.cursor = ruleId ? 'pointer' : 'default';
    });
    canvas.addEventListener('pointerleave', () => {
      ruleCards.setHoveredDelete(null);
      canvas.style.cursor = 'default';
    });
  }

  private pickDeleteButton(event: PointerEvent): string | null {
    const board = this.board;
    const ruleCards = this.ruleCards;
    if (!board || !ruleCards) return null;
    const canvas = board.getCanvas();
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const ndc = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    return ruleCards.handlePointer(ndc, board.getCamera(), this.raycaster);
  }
  private bindKeyboard(): void {
    window.addEventListener('keydown', (event) => {
      if (this.tour?.isOpen) {
        if (event.key === 'Escape') {
          event.preventDefault();
          this.tour.close();
        }
        return;
      }
      if (this.hud.viewingPolicy) return;
      const target = event.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (event.key === 'Escape') {
        if (this.hud.importing) this.hud.closeImportModal();
        else if (this.theme.isBlueprint) this.toggle();
        else this.hud.clearNl();
      } else if (!typing && !this.hud.importing && !event.repeat && event.key.toLowerCase() === 't') {
        event.preventDefault();
        this.toggle();
      }
    });
  }

  private exposeDebugApi(): void {
    const api = {
      getState: () => ({
        presetKey: this.presetKey, presetId: this.preset.presetId, presetName: this.preset.name,
        sceneKind: detectSceneKind(this.preset), rules: this.rules, result: this.result,
        musIds: this.result.musRuleIds, pressure: computePressure(this.result),
        camera: this.board?.getCamera().quaternion.toArray() ?? [],
        theme: this.theme.currentMode,
        xrayOpen: this.xray.isOpen,
        renderMode: this.board ? '3d' : '2d-fallback',
      }),
      getRendererStats: () => this.board?.getRendererStats() ?? { geometries: 0, textures: 0, programs: 0 },
      isRuleCardsSettled: () => this.ruleCards?.isSettled() ?? true,
      getDeletePhase: () => this.ruleCards?.getDeletePhase() ?? (this.result.musRuleIds.length ? 'ready' : 'idle'),
      getChipDebug: () => this.board?.getChipDebug() ?? [],
      getRigDebug: () => this.board?.getRigDebug() ?? {
        wireframe: false, blend: this.theme.currentBlend, rigKind: null, pawns: 0, chips: 0, elapsed: 0,
      },
      getDeleteScreenPoint: (ruleId: string) => this.deleteScreenPoint(ruleId),
      getXRayData: () => this.diagnostics(),
    };
    (window as unknown as { __counterexampleLab?: typeof api }).__counterexampleLab = api;
  }

  private dispose(): void {
    this.clearTimer();
    this.sound.dispose();
    this.ruleCards?.dispose();
    this.board?.dispose();
  }
}

new TribunalApp();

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
import { cases, computePressure, demand, isCaseSafe } from '../utils/verdictCopy';
import { getCustomCheckupBase } from './casePresets';
import { exportPolicyMarkdown } from './policyExporter';
import { RULE_SCENARIOS, type RuleDsl } from './ruleBlocks';
import './styles.css';

const dataset = datasetJson as PresetDataset;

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
  private readonly board: TribunalBoard3D;
  private readonly ruleCards: RuleCardsAndChains3D;
  private readonly hud: FloatingHud;
  private readonly xray: XRayDrawer;
  private readonly tour: OnboardingTour;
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
    this.board = new TribunalBoard3D(stage, this.theme, {
      onChipLand: () => {
        this.chipPitchToggle = !this.chipPitchToggle;
        this.sound.woodTap(this.chipPitchToggle ? 1 : 0.86);
      },
    });
    this.ruleCards = new RuleCardsAndChains3D(this.board.scene, this.board.getCamera(), this.theme, {
      onDeleteRule: (ruleId) => this.handleDeleteRule(ruleId),
      onCardSlam: () => this.sound.cardSlam(),
      onChainAlarm: () => this.sound.chainAlarm(),
      onChainSnap: () => this.sound.chainSnap(),
    });
    this.board.registerUpdatable((dt, elapsed) => this.ruleCards.update(dt, elapsed));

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
        this.hud.setSound(this.sound.toggle());
        if (this.sound.enabled) this.sound.woodTap(1);
      },
      tour: () => this.tour.open(),
      demo: () => this.tour.open({ demo: true }),
    });
    this.xray = new XRayDrawer(hudLayer, () => this.toggle(), () => this.activate('stress20', this.stressPreset));
    this.board.getCanvas().setAttribute('tabindex', '-1');
    this.tour = new OnboardingTour({
      container: hudLayer,
      getStep3Rect: () => this.conflictScreenRect(),
      getDeletePoints: () => this.conflictDeletePoints(),
      isStep3Settled: () => this.ruleCards.isConflictSettled(),
      onOpen: () => this.enterTour(),
      onEnterStep3: () => this.enterTourConflict(),
      onLeaveStep3: () => this.leaveTourState(),
      onClose: () => {
        this.hud.setInert(this.theme.isBlueprint);
        this.board.getCanvas().focus({ preventScroll: true });
      },
    });
    this.hud.setSound(this.sound.enabled);
    this.activate(this.presetKey, this.preset);
    this.bindCanvasEvents();
    this.bindKeyboard();
    this.exposeDebugApi();
    window.addEventListener('beforeunload', () => this.dispose());
    if (!OnboardingTour.hasSeen()) {
      requestAnimationFrame(() => { if (!this.tour.isOpen) this.tour.open(); });
    }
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
    const rect = this.board.getCanvas().getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return this.ruleCards.getConflictScreenRect(rect);
  }

  private deleteScreenPoint(ruleId: string) {
    const world = this.ruleCards.getDeleteButtonWorldPosition(ruleId);
    if (!world) return null;
    const camera = this.board.getCamera();
    const projected = world.clone().project(camera);
    const rect = this.board.getCanvas().getBoundingClientRect();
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
    this.ruleCards.setCards({ cards, musIds: this.result.musRuleIds, blueprint, animateNew });
  }

  private present(action: 'open' | 'play' | 'tear') {
    this.clearTimer();
    const preset = this.preset;
    const kind = detectSceneKind(preset);
    const result = this.result = evaluatePreset(preset, this.rules);
    const conflict = result.verdict === 'UNSAT_CONFLICT';
    const stamp = isCaseSafe(result);
    this.board.applyJudgement({ preset, kind, verdict: stamp ? 'QED_VERIFIED' : result.verdict,
      assignment: result.counterexample ?? result.legalSolution ?? null,
      mode: conflict ? 'clear' : action === 'open' ? 'slam' : 'spring',
    });
    this.board.setConflictMode(conflict);
    this.syncCards(action === 'play');
    if (action === 'play' && conflict) this.sound.cardSlam();
    const resolved = action === 'tear' && !conflict;
    const custom = this.presetKey === 'custom';
    if (stamp && !custom) this.closed.add(this.presetKey);
    const title = custom ? preset.name : this.presetKey === 'stress20' ? '排班特案 · 20 条规矩' : cases[kind];
    this.hud.render(title, kind, result, this.available().map(rule => ({
      id: rule.ruleId, label: this.caption(rule), strict: rule === preset.overConstraintForUNSAT,
    })), {
      progress: builtinKeys.map(key => ({ current: key === this.presetKey, closed: this.closed.has(key) })),
      conflictCards: this.rules.filter(rule => result.musRuleIds.includes(rule.ruleId))
        .map(rule => ({ id: rule.ruleId, label: this.caption(rule) })),
      stamp, resolved, custom,
    });
    if (this.xray.isOpen) this.renderBlueprint();
    if (conflict) this.board.triggerShake(0.11, 0.32);
    else this.timer = window.setTimeout(() => {
      this.timer = null;
      if (stamp) this.sound.settleChime();
      else this.sound.comedicThud();
    }, 550);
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
    this.ruleCards.burstChain(id);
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
    const data = this.diagnostics();
    if (this.presetKey === 'stress20' && !data.objective.points.length) {
      const base = getBuiltinPreset('preset_1');
      const baseline = buildXRayData(base, base.initialRules, evaluatePreset(base, base.initialRules));
      this.xray.render(data, baseline.objective);
    } else this.xray.render(data);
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
    const canvas = this.board.getCanvas();
    let press: { id: string; pointer: number; x: number; y: number; result: CounterexampleEvalResult } | null = null;
    canvas.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0) return;
      const id = this.pickDeleteButton(event);
      if (!id) return;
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
      this.ruleCards.setHoveredDelete(ruleId);
      canvas.style.cursor = ruleId ? 'pointer' : 'default';
    });
    canvas.addEventListener('pointerleave', () => {
      this.ruleCards.setHoveredDelete(null);
      canvas.style.cursor = 'default';
    });
  }

  private pickDeleteButton(event: PointerEvent): string | null {
    const canvas = this.board.getCanvas();
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const ndc = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    return this.ruleCards.handlePointer(ndc, this.board.getCamera(), this.raycaster);
  }
  private bindKeyboard(): void {
    window.addEventListener('keydown', (event) => {
      if (this.tour.isOpen) {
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
        camera: this.board.getCamera().quaternion.toArray(),
        theme: this.theme.currentMode,
        xrayOpen: this.xray.isOpen,
      }),
      getRendererStats: () => this.board.getRendererStats(),
      isRuleCardsSettled: () => this.ruleCards.isSettled(),
      getChipDebug: () => this.board.getChipDebug(),
      getRigDebug: () => this.board.getRigDebug(),
      getDeleteScreenPoint: (ruleId: string) => this.deleteScreenPoint(ruleId),
      getXRayData: () => this.diagnostics(),
    };
    (window as unknown as { __counterexampleLab?: typeof api }).__counterexampleLab = api;
  }

  private dispose(): void {
    this.clearTimer();
    this.ruleCards.dispose();
    this.board.dispose();
  }
}

new TribunalApp();

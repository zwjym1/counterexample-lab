import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  Assignment,
  CompiledRule,
  CounterexampleEvalResult,
  CspConstraint,
  CspProblem,
  DomainValue,
  DomainVariable,
  PresetDataset,
  PresetPayload,
} from '../types/counterexample';
import { extractMUS, solveCsp, solveMaxObjective } from './cspSolver';

const NUMERIC_EPS = 1e-9;
const PRESET_DATA_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../data/counterexample_lab_presets_payload.json',
);

export function loadPresetDataset(): PresetDataset {
  const raw = fs.readFileSync(PRESET_DATA_PATH, 'utf-8');
  return JSON.parse(raw) as PresetDataset;
}

export function getPreset(presetId: string, dataset: PresetDataset = loadPresetDataset()): PresetPayload {
  const preset = dataset.presets.find((item) => item.presetId === presetId);
  if (!preset) throw new Error(`未找到预设: ${presetId}`);
  return preset;
}

function toNumber(value: DomainValue, varId: string): number {
  if (typeof value === 'number') return value;
  const parsed = Number(value);
  if (Number.isNaN(parsed)) {
    throw new Error(`变量 ${varId} 的值 "${value}" 不能作为数值参与规则计算`);
  }
  return parsed;
}

function requireParam<T>(rule: CompiledRule, key: string): T {
  const value = rule.params[key];
  if (value === undefined) {
    throw new Error(`规则 ${rule.ruleId} (${rule.operator}) 缺少参数 ${key}`);
  }
  return value as T;
}

function buildPredicate(rule: CompiledRule, variableMap: Map<string, DomainVariable>): (assignment: Assignment) => boolean {
  const { ruleId, operator, scope } = rule;

  for (const varId of scope) {
    if (!variableMap.has(varId)) {
      throw new Error(`规则 ${ruleId} 的 scope 引用了未知变量 ${varId}`);
    }
  }

  switch (operator) {
    case 'in': {
      const varId = scope[0];
      const allowed = new Set<DomainValue>(requireParam<DomainValue[]>(rule, 'values'));
      return (assignment) => allowed.has(assignment[varId]);
    }
    case 'neq': {
      const varId = scope[0];
      const value = requireParam<DomainValue>(rule, 'value');
      return (assignment) => assignment[varId] !== value;
    }
    case 'eq': {
      const varId = scope[0];
      const value = requireParam<DomainValue>(rule, 'value');
      return (assignment) => assignment[varId] === value;
    }
    case 'gte': {
      const varId = scope[0];
      const value = requireParam<number>(rule, 'value');
      return (assignment) => toNumber(assignment[varId], varId) >= value - NUMERIC_EPS;
    }
    case 'lte': {
      const varId = scope[0];
      const value = requireParam<number>(rule, 'value');
      return (assignment) => toNumber(assignment[varId], varId) <= value + NUMERIC_EPS;
    }
    case 'member_load_lte': {
      const member = requireParam<DomainValue>(rule, 'member');
      const limit = requireParam<number>(rule, 'limit');
      return (assignment) => {
        let count = 0;
        for (const varId of scope) {
          if (assignment[varId] === member) count += 1;
        }
        return count <= limit;
      };
    }
    case 'max_load_lte': {
      const limit = requireParam<number>(rule, 'limit');
      return (assignment) => {
        const counts = new Map<DomainValue, number>();
        for (const varId of scope) {
          const value = assignment[varId];
          counts.set(value, (counts.get(value) ?? 0) + 1);
        }
        for (const count of counts.values()) {
          if (count > limit) return false;
        }
        return true;
      };
    }
    case 'min_load_gte': {
      const limit = requireParam<number>(rule, 'limit');
      const members = new Set<DomainValue>();
      for (const varId of scope) {
        const varDef = variableMap.get(varId);
        if (!varDef) throw new Error(`规则 ${ruleId} 的 scope 引用了未知变量 ${varId}`);
        for (const value of varDef.domain) members.add(value);
      }
      return (assignment) => {
        for (const member of members) {
          let count = 0;
          for (const varId of scope) {
            if (assignment[varId] === member) count += 1;
          }
          if (count < limit) return false;
        }
        return true;
      };
    }
    case 'no_consecutive': {
      return (assignment) => {
        for (let i = 0; i + 1 < scope.length; i += 1) {
          if (assignment[scope[i]] === assignment[scope[i + 1]]) return false;
        }
        return true;
      };
    }
    case 'none_eq': {
      const value = requireParam<DomainValue>(rule, 'value');
      return (assignment) => scope.every((varId) => assignment[varId] !== value);
    }
    case 'linear_gte': {
      const weights = requireParam<Record<string, number>>(rule, 'weights');
      const rhs = requireParam<number>(rule, 'rhs');
      return (assignment) => {
        let sum = 0;
        for (const varId of scope) {
          sum += (weights[varId] ?? 0) * toNumber(assignment[varId], varId);
        }
        return sum >= rhs - NUMERIC_EPS;
      };
    }
    case 'linear_lte': {
      const weights = requireParam<Record<string, number>>(rule, 'weights');
      const rhs = requireParam<number>(rule, 'rhs');
      return (assignment) => {
        let sum = 0;
        for (const varId of scope) {
          sum += (weights[varId] ?? 0) * toNumber(assignment[varId], varId);
        }
        return sum <= rhs + NUMERIC_EPS;
      };
    }
    case 'and_gte': {
      const minValues = requireParam<Record<string, number>>(rule, 'minValues');
      const entries = Object.entries(minValues);
      return (assignment) =>
        entries.every(([varId, minValue]) => toNumber(assignment[varId], varId) >= minValue - NUMERIC_EPS);
    }
    case 'sum_gte': {
      const rhs = requireParam<number>(rule, 'rhs');
      return (assignment) => {
        let sum = 0;
        for (const varId of scope) sum += toNumber(assignment[varId], varId);
        return sum >= rhs - NUMERIC_EPS;
      };
    }
    case 'sum_lte': {
      const rhs = requireParam<number>(rule, 'rhs');
      return (assignment) => {
        let sum = 0;
        for (const varId of scope) sum += toNumber(assignment[varId], varId);
        return sum <= rhs + NUMERIC_EPS;
      };
    }
    default: {
      const exhaustiveCheck: never = operator;
      throw new Error(`不支持的规则算子: ${String(exhaustiveCheck)}`);
    }
  }
}

export function compileRule(rule: CompiledRule, variables: DomainVariable[]): CspConstraint {
  const variableMap = new Map(variables.map((item) => [item.varId, item]));
  const evaluate = buildPredicate(rule, variableMap);
  return {
    id: rule.ruleId,
    variables: [...rule.scope],
    evaluate,
  };
}

export function compileRules(rules: CompiledRule[], variables: DomainVariable[]): CspConstraint[] {
  const variableMap = new Map(variables.map((item) => [item.varId, item]));
  return rules.map((rule) => ({
    id: rule.ruleId,
    variables: [...rule.scope],
    evaluate: buildPredicate(rule, variableMap),
  }));
}

// ---------------------------------------------------------------------------
// 荒谬度公式解析与求值（支持 + - * /、括号、比较、三元表达式与排班统计函数）
// ---------------------------------------------------------------------------

type Token =
  | { type: 'number'; value: number }
  | { type: 'ident'; value: string }
  | { type: 'op'; value: string };

type FormulaNode =
  | { kind: 'number'; value: number }
  | { kind: 'identifier'; name: string }
  | { kind: 'unary'; op: '-' | '+'; operand: FormulaNode }
  | {
      kind: 'binary';
      op: '+' | '-' | '*' | '/' | '==' | '!=' | '>=' | '<=' | '>' | '<';
      left: FormulaNode;
      right: FormulaNode;
    }
  | { kind: 'ternary'; condition: FormulaNode; consequent: FormulaNode; alternate: FormulaNode };

function tokenizeFormula(formula: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  while (index < formula.length) {
    const ch = formula[index];
    if (/\s/.test(ch)) {
      index += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let end = index;
      while (end < formula.length && /[0-9.]/.test(formula[end])) end += 1;
      const text = formula.slice(index, end);
      const value = Number(text);
      if (Number.isNaN(value)) throw new Error(`荒谬度公式包含非法数字: ${text}`);
      tokens.push({ type: 'number', value });
      index = end;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let end = index;
      while (end < formula.length && /[A-Za-z0-9_]/.test(formula[end])) end += 1;
      tokens.push({ type: 'ident', value: formula.slice(index, end) });
      index = end;
      continue;
    }
    const two = formula.slice(index, index + 2);
    if (two === '==' || two === '!=' || two === '>=' || two === '<=') {
      tokens.push({ type: 'op', value: two });
      index += 2;
      continue;
    }
    if ('+-*/()?:<>'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      index += 1;
      continue;
    }
    throw new Error(`荒谬度公式包含无法识别的字符: ${ch}`);
  }
  return tokens;
}

function parseFormula(formula: string): FormulaNode {
  const tokens = tokenizeFormula(formula);
  let pos = 0;

  const peek = (): Token | undefined => tokens[pos];
  const peekOp = (): string | null => {
    const token = tokens[pos];
    return token && token.type === 'op' ? token.value : null;
  };
  const consume = (): Token => {
    const token = tokens[pos];
    if (!token) throw new Error('荒谬度公式意外结束');
    pos += 1;
    return token;
  };
  const expectOp = (op: string): void => {
    const token = consume();
    if (token.type !== 'op' || token.value !== op) {
      throw new Error(`荒谬度公式期望 "${op}"，实际为 ${JSON.stringify(token)}`);
    }
  };

  const parsePrimary = (): FormulaNode => {
    const token = peek();
    if (!token) throw new Error('荒谬度公式意外结束');
    if (token.type === 'number') {
      pos += 1;
      return { kind: 'number', value: token.value };
    }
    if (token.type === 'ident') {
      pos += 1;
      return { kind: 'identifier', name: token.value };
    }
    if (token.type === 'op' && token.value === '(') {
      pos += 1;
      const node = parseTernary();
      expectOp(')');
      return node;
    }
    throw new Error(`荒谬度公式无法解析的 token: ${JSON.stringify(token)}`);
  };

  const parseUnary = (): FormulaNode => {
    const op = peekOp();
    if (op === '-' || op === '+') {
      pos += 1;
      return { kind: 'unary', op, operand: parseUnary() };
    }
    return parsePrimary();
  };

  const parseMultiplicative = (): FormulaNode => {
    let left = parseUnary();
    let op = peekOp();
    while (op === '*' || op === '/') {
      pos += 1;
      const right = parseUnary();
      left = { kind: 'binary', op, left, right };
      op = peekOp();
    }
    return left;
  };

  const parseAdditive = (): FormulaNode => {
    let left = parseMultiplicative();
    let op = peekOp();
    while (op === '+' || op === '-') {
      pos += 1;
      const right = parseMultiplicative();
      left = { kind: 'binary', op, left, right };
      op = peekOp();
    }
    return left;
  };

  const parseComparison = (): FormulaNode => {
    let left = parseAdditive();
    let op = peekOp();
    while (op === '==' || op === '!=' || op === '>=' || op === '<=' || op === '>' || op === '<') {
      pos += 1;
      const right = parseAdditive();
      left = { kind: 'binary', op, left, right };
      op = peekOp();
    }
    return left;
  };

  const parseTernary = (): FormulaNode => {
    const condition = parseComparison();
    if (peekOp() === '?') {
      pos += 1;
      const consequent = parseTernary();
      expectOp(':');
      const alternate = parseTernary();
      return { kind: 'ternary', condition, consequent, alternate };
    }
    return condition;
  };

  const ast = parseTernary();
  if (pos !== tokens.length) {
    throw new Error(`荒谬度公式存在未消费的 token: ${JSON.stringify(tokens[pos])}`);
  }
  return ast;
}

function collectIdentifiers(node: FormulaNode, out: Set<string> = new Set()): Set<string> {
  switch (node.kind) {
    case 'number':
      return out;
    case 'identifier':
      out.add(node.name);
      return out;
    case 'unary':
      return collectIdentifiers(node.operand, out);
    case 'binary':
      collectIdentifiers(node.left, out);
      collectIdentifiers(node.right, out);
      return out;
    case 'ternary':
      collectIdentifiers(node.condition, out);
      collectIdentifiers(node.consequent, out);
      collectIdentifiers(node.alternate, out);
      return out;
  }
}

function evaluateFormulaNode(node: FormulaNode, env: Record<string, number>): number {
  switch (node.kind) {
    case 'number':
      return node.value;
    case 'identifier': {
      if (!(node.name in env)) throw new Error(`荒谬度公式引用了未知标识符: ${node.name}`);
      return env[node.name];
    }
    case 'unary': {
      const value = evaluateFormulaNode(node.operand, env);
      return node.op === '-' ? -value : value;
    }
    case 'binary': {
      const left = evaluateFormulaNode(node.left, env);
      const right = evaluateFormulaNode(node.right, env);
      switch (node.op) {
        case '+':
          return left + right;
        case '-':
          return left - right;
        case '*':
          return left * right;
        case '/':
          return left / right;
        case '==':
          return Math.abs(left - right) <= NUMERIC_EPS ? 1 : 0;
        case '!=':
          return Math.abs(left - right) > NUMERIC_EPS ? 1 : 0;
        case '>=':
          return left >= right - NUMERIC_EPS ? 1 : 0;
        case '<=':
          return left <= right + NUMERIC_EPS ? 1 : 0;
        case '>':
          return left > right + NUMERIC_EPS ? 1 : 0;
        case '<':
          return left < right - NUMERIC_EPS ? 1 : 0;
      }
      break;
    }
    case 'ternary': {
      const condition = evaluateFormulaNode(node.condition, env);
      return condition !== 0
        ? evaluateFormulaNode(node.consequent, env)
        : evaluateFormulaNode(node.alternate, env);
    }
  }
  throw new Error('荒谬度公式求值失败');
}

export function parseAbsurdityFormulaIdentifiers(formula: string): string[] {
  const ast = parseFormula(formula);
  return [...collectIdentifiers(ast)];
}

function formulaEnvironment(variables: DomainVariable[], referenced: Set<string>) {
  const needsScheduleMetrics =
    referenced.has('maxLoad') || referenced.has('minLoad') || referenced.has('maxConsecutive');

  const memberUniverse: string[] = [];
  if (needsScheduleMetrics) {
    const seen = new Set<string>();
    for (const varDef of variables) {
      for (const value of varDef.domain) {
        const key = String(value);
        if (!seen.has(key)) {
          seen.add(key);
          memberUniverse.push(key);
        }
      }
    }
  }

  return (assignment: Assignment) => {
    const env: Record<string, number> = {};
    for (const varDef of variables) {
      const raw = assignment[varDef.varId];
      if (typeof raw === 'number') {
        env[varDef.varId] = raw;
      } else if (referenced.has(varDef.varId)) {
        env[varDef.varId] = Number(raw);
      }
    }

    if (needsScheduleMetrics) {
      const counts = new Map<string, number>();
      for (const member of memberUniverse) counts.set(member, 0);
      for (const varDef of variables) {
        const key = String(assignment[varDef.varId]);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }

      let maxLoad = 0;
      let minLoad = Number.POSITIVE_INFINITY;
      for (const member of memberUniverse) {
        const count = counts.get(member) ?? 0;
        if (count > maxLoad) maxLoad = count;
        if (count < minLoad) minLoad = count;
      }
      if (memberUniverse.length === 0) {
        maxLoad = 0;
        minLoad = 0;
      }

      let maxConsecutive = 0;
      let currentRun = 0;
      let previous: string | null = null;
      for (const varDef of variables) {
        const key = String(assignment[varDef.varId]);
        currentRun = key === previous ? currentRun + 1 : 1;
        previous = key;
        if (currentRun > maxConsecutive) maxConsecutive = currentRun;
      }

      env.maxLoad = maxLoad;
      env.minLoad = minLoad;
      env.maxConsecutive = maxConsecutive;
    }

    return env;
  };
}

export function createAbsurdityEvaluator(
  formula: string,
  variables: DomainVariable[],
): (assignment: Assignment) => number {
  const ast = parseFormula(formula);
  const environment = formulaEnvironment(variables, collectIdentifiers(ast));
  return assignment => evaluateFormulaNode(ast, environment(assignment));
}

// 只对最终选出的解拆分加法项，与求解器共用同一棵公式树的求值逻辑。
export function scoreTerms(preset: PresetPayload, assignment: Assignment) {
  const ast = parseFormula(preset.absurdityFormula);
  const env = formulaEnvironment(preset.variables, collectIdentifiers(ast))(assignment);
  const terms: { keys: string[]; score: number }[] = [];
  function visit(node: FormulaNode) {
    if (node.kind === 'binary' && node.op === '+') {
      visit(node.left);
      visit(node.right);
    } else {
      terms.push({ keys: [...collectIdentifiers(node)], score: evaluateFormulaNode(node, env) });
    }
  }
  visit(ast);
  return terms;
}

/**
 * 三阶段判定状态机：
 * ① 可满足且存在 absurdity >= threshold 的解 → COUNTEREXAMPLE_FOUND（返回最大化荒谬度反例）
 * ② 可满足且叠加 absurdity >= threshold 后不可满足 → QED_VERIFIED（零反例闭环）
 * ③ 规则集本身不可满足 → UNSAT_CONFLICT（extractMUS 输出最小冲突规则 ID 列表）
 */
export function evaluatePreset(preset: PresetPayload, rules: CompiledRule[]): CounterexampleEvalResult {
  const startedAt = performance.now();
  const hardRules = rules.filter((rule) => rule.isHardAxiom);
  const softRules = rules.filter((rule) => !rule.isHardAxiom);
  const hardConstraints = compileRules(hardRules, preset.variables);
  const softConstraints = compileRules(softRules, preset.variables);
  const allConstraints = [...hardConstraints, ...softConstraints];
  const problem: CspProblem = { variables: preset.variables, constraints: allConstraints };
  const absurdity = createAbsurdityEvaluator(preset.absurdityFormula, preset.variables);
  const rulesEvaluated = rules.map((rule) => rule.ruleId);

  const firstSolution = solveCsp(problem);
  if (!firstSolution) {
    const mus = extractMUS({
      variables: preset.variables,
      hardConstraints,
      softConstraints,
    });
    return {
      presetId: preset.presetId,
      verdict: 'UNSAT_CONFLICT',
      absurdityScore: null,
      absurdityThreshold: preset.absurdityThreshold,
      counterexample: null,
      legalSolution: null,
      satisfiable: false,
      musRuleIds: mus.musIds,
      rulesEvaluated,
      solveMs: performance.now() - startedAt,
    };
  }

  const best = solveMaxObjective(problem, absurdity);
  if (!best) {
    throw new Error('规则集已判定可满足，但最大化目标求解意外返回空结果');
  }

  if (best.score >= preset.absurdityThreshold) {
    return {
      presetId: preset.presetId,
      verdict: 'COUNTEREXAMPLE_FOUND',
      absurdityScore: best.score,
      absurdityThreshold: preset.absurdityThreshold,
      counterexample: best.solution,
      legalSolution: null,
      satisfiable: true,
      musRuleIds: [],
      rulesEvaluated,
      solveMs: performance.now() - startedAt,
    };
  }

  // 阶段②：显式叠加 absurdity >= threshold 约束，确认不存在阈值以上反例
  const thresholdConstraint: CspConstraint = {
    id: '__absurdity_threshold__',
    variables: preset.variables.map((varDef) => varDef.varId),
    evaluate: (assignment) => absurdity(assignment) >= preset.absurdityThreshold,
  };
  const thresholdProbe = solveCsp({
    variables: preset.variables,
    constraints: [...allConstraints, thresholdConstraint],
  });

  if (thresholdProbe) {
    return {
      presetId: preset.presetId,
      verdict: 'COUNTEREXAMPLE_FOUND',
      absurdityScore: absurdity(thresholdProbe),
      absurdityThreshold: preset.absurdityThreshold,
      counterexample: thresholdProbe,
      legalSolution: null,
      satisfiable: true,
      musRuleIds: [],
      rulesEvaluated,
      solveMs: performance.now() - startedAt,
    };
  }

  return {
    presetId: preset.presetId,
    verdict: 'QED_VERIFIED',
    absurdityScore: best.score,
    absurdityThreshold: preset.absurdityThreshold,
    counterexample: null,
    legalSolution: best.solution,
    satisfiable: true,
    musRuleIds: [],
    rulesEvaluated,
    solveMs: performance.now() - startedAt,
  };
}

import type {
  Assignment,
  CompiledRule,
  CounterexampleEvalResult,
  DomainValue,
  PresetPayload,
  RuleOperator,
} from '../types/counterexample';
import { solveCsp, searchSolutions } from './cspSolver';
import {
  compileRules,
  createAbsurdityEvaluator,
  evaluatePreset,
} from './ruleEngine';

export interface AstNodeData {
  label: string;
  detail?: string;
  children?: AstNodeData[];
}

export interface RuleAstView {
  ruleId: string;
  operator: RuleOperator;
  description: string;
  scope: string[];
  expression: string;
  tree: AstNodeData;
}

export interface OperatorAtlasItem {
  operator: RuleOperator;
  signature: string;
  expression: string;
  description: string;
  tree: AstNodeData;
  usedBy: string[];
}

export interface FormulaAstView {
  formula: string;
  expression: string;
  tree: AstNodeData;
  identifiers: string[];
  error: string | null;
}

export interface ObjectivePoint {
  index: number;
  score: number;
  runningBest: number;
  assignmentText: string;
  sampled: boolean;
}

export interface ObjectiveTrace {
  points: ObjectivePoint[];
  evaluated: number;
  totalSpace: number;
  truncated: boolean;
  maxScore: number | null;
  threshold: number;
  formula: FormulaAstView;
  topSolutions: Array<{ score: number; assignmentText: string }>;
}

export interface MusStep {
  index: number;
  candidateId: string;
  trialUnsat: boolean;
  action: 'discard' | 'retain';
  keptIds: string[];
  trialIds: string[];
}

export interface MusVerification {
  ruleId: string;
  satisfiable: boolean;
  verdict: string;
}

export interface MusTrace {
  applicable: boolean;
  hardUnsat: boolean;
  softRuleCount: number;
  musIds: string[];
  steps: MusStep[];
  verification: MusVerification[];
  note: string;
  matchesKernel: boolean;
}

export interface XRayData {
  verdict: string;
  ruleAsts: RuleAstView[];
  atlas: OperatorAtlasItem[];
  objective: ObjectiveTrace;
  mus: MusTrace;
  solverMs: number;
}

function formatValue(value: DomainValue): string {
  return typeof value === 'number' ? String(value) : `"${value}"`;
}

function param(rule: CompiledRule, key: string): unknown {
  return rule.params[key];
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function linearExpression(rule: CompiledRule, op: '≥' | '≤'): string {
  const weights = (param(rule, 'weights') as Record<string, number> | undefined) ?? {};
  const terms = Object.entries(weights).map(([varId, weight]) => `${weight}·${varId}`);
  const rhs = asNumber(param(rule, 'rhs'));
  return `${terms.join(' + ') || '0'} ${op} ${rhs}`;
}

export function buildRuleAst(rule: CompiledRule): RuleAstView {
  const scope = rule.scope;
  const first = scope[0] ?? '?';
  let expression = '';
  let tree: AstNodeData;

  switch (rule.operator) {
    case 'in': {
      const values = (param(rule, 'values') as DomainValue[] | undefined) ?? [];
      expression = `${first} ∈ {${values.map(formatValue).join(', ')}}`;
      tree = {
        label: `Call in(${rule.ruleId})`,
        children: [
          { label: `var: ${first}` },
          { label: `values: [${values.map(formatValue).join(', ')}]` },
        ],
      };
      break;
    }
    case 'neq':
    case 'eq': {
      const value = param(rule, 'value') as DomainValue;
      const sym = rule.operator === 'neq' ? '≠' : '=';
      expression = `${first} ${sym} ${formatValue(value)}`;
      tree = {
        label: `Call ${rule.operator}(${rule.ruleId})`,
        children: [{ label: `var: ${first}` }, { label: `literal: ${formatValue(value)}` }],
      };
      break;
    }
    case 'gte':
    case 'lte': {
      const value = asNumber(param(rule, 'value'));
      const sym = rule.operator === 'gte' ? '≥' : '≤';
      expression = `${first} ${sym} ${value}`;
      tree = {
        label: `Call ${rule.operator}(${rule.ruleId})`,
        children: [{ label: `var: ${first}` }, { label: `bound: ${value}` }],
      };
      break;
    }
    case 'member_load_lte': {
      const member = param(rule, 'member') as DomainValue;
      const limit = asNumber(param(rule, 'limit'));
      expression = `COUNT_{s∈scope}[s == ${formatValue(member)}] ≤ ${limit}`;
      tree = {
        label: `Call member_load_lte(${rule.ruleId})`,
        children: [
          { label: `member: ${formatValue(member)}` },
          { label: `limit: ${limit}` },
          { label: `scope(${scope.length}): [${scope.join(', ')}]` },
        ],
      };
      break;
    }
    case 'max_load_lte':
    case 'min_load_gte': {
      const limit = asNumber(param(rule, 'limit'));
      const cmp = rule.operator === 'max_load_lte' ? '≤' : '≥';
      expression = `∀m ∈ dom(scope): COUNT_{s∈scope}[s = m] ${cmp} ${limit}`;
      tree = {
        label: `Call ${rule.operator}(${rule.ruleId})`,
        children: [
          { label: `limit: ${limit}` },
          { label: `scope(${scope.length}): [${scope.join(', ')}]` },
        ],
      };
      break;
    }
    case 'no_consecutive': {
      expression = `∀i ∈ [0, ${Math.max(0, scope.length - 2)}]: ${first} ≠ ${scope[1] ?? 'next'}`;
      tree = {
        label: `Call no_consecutive(${rule.ruleId})`,
        children: [
          { label: `∀i: scope[i] ≠ scope[i+1]` },
          { label: `scope(${scope.length}): [${scope.join(', ')}]` },
        ],
      };
      break;
    }
    case 'none_eq': {
      const value = param(rule, 'value') as DomainValue;
      expression = `∀x ∈ scope: x ≠ ${formatValue(value)}`;
      tree = {
        label: `Call none_eq(${rule.ruleId})`,
        children: [
          { label: `forbidden: ${formatValue(value)}` },
          { label: `scope(${scope.length}): [${scope.join(', ')}]` },
        ],
      };
      break;
    }
    case 'linear_gte': {
      expression = linearExpression(rule, '≥');
      const weights = (param(rule, 'weights') as Record<string, number> | undefined) ?? {};
      tree = {
        label: `Call linear_gte(${rule.ruleId})`,
        children: [
          {
            label: 'weights',
            children: Object.entries(weights).map(([k, v]) => ({ label: `${k}: ${v}` })),
          },
          { label: `rhs: ${asNumber(param(rule, 'rhs'))}` },
        ],
      };
      break;
    }
    case 'linear_lte': {
      expression = linearExpression(rule, '≤');
      const weights = (param(rule, 'weights') as Record<string, number> | undefined) ?? {};
      tree = {
        label: `Call linear_lte(${rule.ruleId})`,
        children: [
          {
            label: 'weights',
            children: Object.entries(weights).map(([k, v]) => ({ label: `${k}: ${v}` })),
          },
          { label: `rhs: ${asNumber(param(rule, 'rhs'))}` },
        ],
      };
      break;
    }
    case 'and_gte': {
      const minValues = (param(rule, 'minValues') as Record<string, number> | undefined) ?? {};
      const entries = Object.entries(minValues);
      expression = entries.length > 0 ? entries.map(([k, v]) => `${k} ≥ ${v}`).join(' ∧ ') : '⊤';
      tree = {
        label: `Call and_gte(${rule.ruleId})`,
        children: entries.map(([k, v]) => ({ label: `Conjunct: ${k} ≥ ${v}` })),
      };
      break;
    }
    case 'sum_gte':
    case 'sum_lte': {
      const rhs = asNumber(param(rule, 'rhs'));
      const cmp = rule.operator === 'sum_gte' ? '≥' : '≤';
      expression = `(${scope.join(' + ')}) ${cmp} ${rhs}`;
      tree = {
        label: `Call ${rule.operator}(${rule.ruleId})`,
        children: [
          { label: `Sum`, children: scope.map((varId) => ({ label: `var: ${varId}` })) },
          { label: `rhs: ${rhs}` },
        ],
      };
      break;
    }
    default: {
      expression = `${String(rule.operator)}(${scope.join(', ')})`;
      tree = { label: `Unknown ${String(rule.operator)}` };
    }
  }
  return {
    ruleId: rule.ruleId,
    operator: rule.operator,
    description: rule.description,
    scope: [...scope],
    expression,
    tree,
  };
}

const OPERATOR_TEMPLATES: Array<{
  operator: RuleOperator;
  signature: string;
  expression: string;
  description: string;
  tree: AstNodeData;
}> = [
  {
    operator: 'in',
    signature: 'in(x, values[])',
    expression: 'x ∈ {v1, v2, …}',
    description: '单变量取值白名单',
    tree: { label: 'Call in', children: [{ label: 'var: x' }, { label: 'values: {v1, v2, …}' }] },
  },
  {
    operator: 'neq',
    signature: 'neq(x, value)',
    expression: 'x ≠ value',
    description: '单变量禁取值',
    tree: { label: 'Call neq', children: [{ label: 'var: x' }, { label: 'literal: value' }] },
  },
  {
    operator: 'eq',
    signature: 'eq(x, value)',
    expression: 'x = value',
    description: '单变量定值',
    tree: { label: 'Call eq', children: [{ label: 'var: x' }, { label: 'literal: value' }] },
  },
  {
    operator: 'gte',
    signature: 'gte(x, value)',
    expression: 'x ≥ value',
    description: '数值下界',
    tree: { label: 'Call gte', children: [{ label: 'var: x' }, { label: 'bound: value' }] },
  },
  {
    operator: 'lte',
    signature: 'lte(x, value)',
    expression: 'x ≤ value',
    description: '数值上界',
    tree: { label: 'Call lte', children: [{ label: 'var: x' }, { label: 'bound: value' }] },
  },
  {
    operator: 'member_load_lte',
    signature: 'member_load_lte(scope, member, limit)',
    expression: 'COUNT(scope = member) ≤ limit',
    description: '指定成员出现次数上限',
    tree: {
      label: 'Call member_load_lte',
      children: [{ label: 'member: m' }, { label: 'limit: k' }, { label: 'scope: [x1..xn]' }],
    },
  },
  {
    operator: 'max_load_lte',
    signature: 'max_load_lte(scope, limit)',
    expression: '∀m: COUNT(scope = m) ≤ limit',
    description: '任一成员负载上限',
    tree: { label: 'Call max_load_lte', children: [{ label: 'limit: k' }, { label: 'scope: [x1..xn]' }] },
  },
  {
    operator: 'min_load_gte',
    signature: 'min_load_gte(scope, limit)',
    expression: '∀m: COUNT(scope = m) ≥ limit',
    description: '任一成员负载下限',
    tree: { label: 'Call min_load_gte', children: [{ label: 'limit: k' }, { label: 'scope: [x1..xn]' }] },
  },
  {
    operator: 'no_consecutive',
    signature: 'no_consecutive(scope)',
    expression: '∀i: scope[i] ≠ scope[i+1]',
    description: '相邻槽位不可同值',
    tree: { label: 'Call no_consecutive', children: [{ label: '∀i: scope[i] ≠ scope[i+1]' }] },
  },
  {
    operator: 'none_eq',
    signature: 'none_eq(scope, value)',
    expression: '∀x ∈ scope: x ≠ value',
    description: '整个作用域禁排某值',
    tree: { label: 'Call none_eq', children: [{ label: 'forbidden: value' }, { label: 'scope: [x1..xn]' }] },
  },
  {
    operator: 'linear_gte',
    signature: 'linear_gte(scope, weights{}, rhs)',
    expression: 'Σ w_i·x_i ≥ rhs',
    description: '加权线性下界',
    tree: { label: 'Call linear_gte', children: [{ label: 'weights: {x_i: w_i}' }, { label: 'rhs: R' }] },
  },
  {
    operator: 'linear_lte',
    signature: 'linear_lte(scope, weights{}, rhs)',
    expression: 'Σ w_i·x_i ≤ rhs',
    description: '加权线性上界',
    tree: { label: 'Call linear_lte', children: [{ label: 'weights: {x_i: w_i}' }, { label: 'rhs: R' }] },
  },
  {
    operator: 'and_gte',
    signature: 'and_gte(scope, minValues{})',
    expression: '∧_i (x_i ≥ min_i)',
    description: '多变量同时下界',
    tree: {
      label: 'Call and_gte',
      children: [{ label: 'conjuncts: {x_i ≥ min_i}' }],
    },
  },
  {
    operator: 'sum_gte',
    signature: 'sum_gte(scope, rhs)',
    expression: 'Σ x_i ≥ rhs',
    description: '总和下界',
    tree: { label: 'Call sum_gte', children: [{ label: 'Sum(scope)' }, { label: 'rhs: R' }] },
  },
  {
    operator: 'sum_lte',
    signature: 'sum_lte(scope, rhs)',
    expression: 'Σ x_i ≤ rhs',
    description: '总和上界',
    tree: { label: 'Call sum_lte', children: [{ label: 'Sum(scope)' }, { label: 'rhs: R' }] },
  },
];

export function buildOperatorAtlas(rules: CompiledRule[]): OperatorAtlasItem[] {
  return OPERATOR_TEMPLATES.map((template) => ({
    ...template,
    usedBy: rules.filter((rule) => rule.operator === template.operator).map((rule) => rule.ruleId),
  }));
}

// ---------------------------------------------------------------------------
// 荒谬度公式 AST（只读展示用解析器，不参与求解）
// ---------------------------------------------------------------------------

type FormulaNode =
  | { kind: 'number'; value: number }
  | { kind: 'ident'; name: string }
  | { kind: 'unary'; op: string; operand: FormulaNode }
  | { kind: 'binary'; op: string; left: FormulaNode; right: FormulaNode }
  | { kind: 'ternary'; cond: FormulaNode; yes: FormulaNode; no: FormulaNode };

function tokenizeFormula(formula: string): Array<{ type: 'num' | 'id' | 'op'; value: string }> {
  const tokens: Array<{ type: 'num' | 'id' | 'op'; value: string }> = [];
  let i = 0;
  while (i < formula.length) {
    const ch = formula[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < formula.length && /[0-9.]/.test(formula[j])) j += 1;
      tokens.push({ type: 'num', value: formula.slice(i, j) });
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < formula.length && /[A-Za-z0-9_]/.test(formula[j])) j += 1;
      tokens.push({ type: 'id', value: formula.slice(i, j) });
      i = j;
      continue;
    }
    const two = formula.slice(i, i + 2);
    if (['==', '!=', '>=', '<='].includes(two)) {
      tokens.push({ type: 'op', value: two });
      i += 2;
      continue;
    }
    if ('+-*/()?:<>'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }
    throw new Error(`无法识别的字符: ${ch}`);
  }
  return tokens;
}

function parseFormulaAst(formula: string): FormulaNode {
  const tokens = tokenizeFormula(formula);
  let pos = 0;
  const peek = (): { type: string; value: string } | undefined => tokens[pos];
  const peekOp = (): string | null => {
    const token = tokens[pos];
    return token && token.type === 'op' ? token.value : null;
  };
  const consume = (): { type: string; value: string } => {
    const token = tokens[pos];
    if (!token) throw new Error('公式意外结束');
    pos += 1;
    return token;
  };
  const expect = (op: string): void => {
    const token = consume();
    if (token.value !== op) throw new Error(`期望 ${op}`);
  };
  const parsePrimary = (): FormulaNode => {
    const token = peek();
    if (!token) throw new Error('公式意外结束');
    if (token.type === 'num') {
      pos += 1;
      return { kind: 'number', value: Number(token.value) };
    }
    if (token.type === 'id') {
      pos += 1;
      return { kind: 'ident', name: token.value };
    }
    if (token.type === 'op' && token.value === '(') {
      pos += 1;
      const node = parseTernary();
      expect(')');
      return node;
    }
    throw new Error(`无法解析 ${token.value}`);
  };
  const parseUnary = (): FormulaNode => {
    const op = peekOp();
    if (op === '-' || op === '+') {
      pos += 1;
      return { kind: 'unary', op, operand: parseUnary() };
    }
    return parsePrimary();
  };
  const parseMul = (): FormulaNode => {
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
  const parseAdd = (): FormulaNode => {
    let left = parseMul();
    let op = peekOp();
    while (op === '+' || op === '-') {
      pos += 1;
      const right = parseMul();
      left = { kind: 'binary', op, left, right };
      op = peekOp();
    }
    return left;
  };
  const parseCmp = (): FormulaNode => {
    let left = parseAdd();
    let op = peekOp();
    while (op && ['==', '!=', '>=', '<=', '>', '<'].includes(op)) {
      pos += 1;
      const right = parseAdd();
      left = { kind: 'binary', op, left, right };
      op = peekOp();
    }
    return left;
  };
  const parseTernary = (): FormulaNode => {
    const cond = parseCmp();
    if (peekOp() === '?') {
      pos += 1;
      const yes = parseTernary();
      expect(':');
      const no = parseTernary();
      return { kind: 'ternary', cond, yes, no };
    }
    return cond;
  };
  const ast = parseTernary();
  if (pos !== tokens.length) throw new Error('公式存在未消费的 token');
  return ast;
}

function formulaNodeToAst(node: FormulaNode): AstNodeData {
  switch (node.kind) {
    case 'number':
      return { label: `Number`, detail: String(node.value) };
    case 'ident':
      return { label: `Identifier`, detail: node.name };
    case 'unary':
      return { label: `Unary ${node.op}`, children: [formulaNodeToAst(node.operand)] };
    case 'binary':
      return {
        label: `Binary ${node.op}`,
        children: [formulaNodeToAst(node.left), formulaNodeToAst(node.right)],
      };
    case 'ternary':
      return {
        label: `Ternary ?:`,
        children: [
          { label: 'condition', children: [formulaNodeToAst(node.cond)] },
          { label: 'then', children: [formulaNodeToAst(node.yes)] },
          { label: 'else', children: [formulaNodeToAst(node.no)] },
        ],
      };
  }
}

function collectFormulaIdentifiers(node: FormulaNode, out = new Set<string>()): string[] {
  switch (node.kind) {
    case 'number':
      break;
    case 'ident':
      out.add(node.name);
      break;
    case 'unary':
      collectFormulaIdentifiers(node.operand, out);
      break;
    case 'binary':
      collectFormulaIdentifiers(node.left, out);
      collectFormulaIdentifiers(node.right, out);
      break;
    case 'ternary':
      collectFormulaIdentifiers(node.cond, out);
      collectFormulaIdentifiers(node.yes, out);
      collectFormulaIdentifiers(node.no, out);
      break;
  }
  return [...out];
}

function formulaNodeText(node: FormulaNode): string {
  switch (node.kind) {
    case 'number':
      return String(node.value);
    case 'ident':
      return node.name;
    case 'unary':
      return `${node.op}${formulaNodeText(node.operand)}`;
    case 'binary':
      return `(${formulaNodeText(node.left)} ${node.op} ${formulaNodeText(node.right)})`;
    case 'ternary':
      return `(${formulaNodeText(node.cond)} ? ${formulaNodeText(node.yes)} : ${formulaNodeText(node.no)})`;
  }
}

export function buildFormulaAst(formula: string): FormulaAstView {
  try {
    const ast = parseFormulaAst(formula);
    return {
      formula,
      expression: formulaNodeText(ast),
      tree: formulaNodeToAst(ast),
      identifiers: collectFormulaIdentifiers(ast),
      error: null,
    };
  } catch (error) {
    return {
      formula,
      expression: formula,
      tree: { label: 'ParseError', detail: (error as Error).message },
      identifiers: [],
      error: (error as Error).message,
    };
  }
}

function summarizeAssignment(preset: PresetPayload, assignment: Assignment): string {
  return preset.variables
    .map((variable) => {
      const value = assignment[variable.varId];
      return `${variable.varId}=${typeof value === 'number' ? value : String(value)}`;
    })
    .join(' · ');
}

function buildObjectiveTrace(
  preset: PresetPayload,
  rules: CompiledRule[],
  result: CounterexampleEvalResult,
): ObjectiveTrace {
  const space = preset.variables.reduce((acc, variable) => acc * BigInt(variable.domain.length), 1n);
  const totalSpace = space > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(space);
  const hardLimit = 4096;
  const truncated = space > BigInt(hardLimit);
  const cap = truncated ? 360 : hardLimit;
  const constraints = compileRules(rules, preset.variables);
  const scoreOf = createAbsurdityEvaluator(preset.absurdityFormula, preset.variables);
  const rawPoints: Array<{ score: number; assignmentText: string }> = [];
  let runningBest = Number.NEGATIVE_INFINITY;
  try {
    searchSolutions({ variables: preset.variables, constraints }, (assignment) => {
      const score = scoreOf(assignment);
      if (score > runningBest) runningBest = score;
      rawPoints.push({ score, assignmentText: summarizeAssignment(preset, assignment) });
      if (rawPoints.length >= cap) return false;
      return true;
    });
  } catch {
    // 目标函数求值异常时保留已有轨迹
  }

  const stride = rawPoints.length > 420 ? Math.ceil(rawPoints.length / 420) : 1;
  const points: ObjectivePoint[] = [];
  let best = Number.NEGATIVE_INFINITY;
  rawPoints.forEach((point, index) => {
    if (point.score > best) best = point.score;
    if (index % stride === 0 || index === rawPoints.length - 1) {
      points.push({
        index,
        score: point.score,
        runningBest: best,
        assignmentText: point.assignmentText,
        sampled: stride > 1,
      });
    }
  });
  const topSolutions = [...rawPoints]
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((item) => ({ score: item.score, assignmentText: item.assignmentText }));

  return {
    points,
    evaluated: rawPoints.length,
    totalSpace,
    truncated,
    maxScore: rawPoints.length > 0 ? best : result.absurdityScore,
    threshold: preset.absurdityThreshold,
    formula: buildFormulaAst(preset.absurdityFormula),
    topSolutions,
  };
}

function buildMusTrace(
  preset: PresetPayload,
  rules: CompiledRule[],
  result: CounterexampleEvalResult,
): MusTrace {
  if (result.verdict !== 'UNSAT_CONFLICT') {
    return {
      applicable: false,
      hardUnsat: false,
      softRuleCount: rules.filter((rule) => !rule.isHardAxiom).length,
      musIds: [],
      steps: [],
      verification: [],
      note: '当前规则集可满足，不存在不可满足冲突核，MUS 删除树为空。',
      matchesKernel: true,
    };
  }
  const hardRules = rules.filter((rule) => rule.isHardAxiom);
  const softRules = rules.filter((rule) => !rule.isHardAxiom);
  const variables = preset.variables;
  const hardConstraints = compileRules(hardRules, variables);
  const softConstraints = compileRules(softRules, variables);
  const unsatWith = (softSubset: typeof softConstraints): boolean =>
    solveCsp({ variables, constraints: [...hardConstraints, ...softSubset] }) === null;

  const hardUnsat = unsatWith([]);
  const steps: MusStep[] = [];
  let computedMus: string[] = [];

  if (hardUnsat) {
    return {
      applicable: false,
      hardUnsat: true,
      softRuleCount: softRules.length,
      musIds: [],
      steps: [],
      verification: [],
      note: '固定硬公理本身已不可满足；内核 MUS 删除法只扫描软规则，因此软规则 MUS 为空。',
      matchesKernel: result.musRuleIds.length === 0,
    };
  }

  if (unsatWith(softConstraints)) {
    let kept = [...softConstraints];
    let index = 0;
    for (const candidate of softConstraints) {
      if (!kept.includes(candidate)) continue;
      const trial = kept.filter((constraint) => constraint !== candidate);
      const stillUnsat = unsatWith(trial);
      if (stillUnsat) kept = trial;
      steps.push({
        index,
        candidateId: candidate.id,
        trialUnsat: stillUnsat,
        action: stillUnsat ? 'discard' : 'retain',
        keptIds: kept.map((constraint) => constraint.id),
        trialIds: trial.map((constraint) => constraint.id),
      });
      index += 1;
    }
    computedMus = kept.map((constraint) => constraint.id);
  }

  const verification: MusVerification[] = result.musRuleIds.map((ruleId) => {
    const reduced = rules.filter((rule) => rule.ruleId !== ruleId);
    const reducedResult = evaluatePreset(preset, reduced);
    return {
      ruleId,
      satisfiable: reducedResult.satisfiable,
      verdict: reducedResult.verdict,
    };
  });

  const matchesKernel =
    computedMus.length === result.musRuleIds.length &&
    computedMus.every((id) => result.musRuleIds.includes(id));

  return {
    applicable: true,
    hardUnsat: false,
    softRuleCount: softRules.length,
    musIds: result.musRuleIds,
    steps,
    verification,
    note: matchesKernel
      ? `按原始顺序逐条试删软规则，最终保留 ${result.musRuleIds.length} 条极小不可满足核心。`
      : '展示轨迹与内核返回的 MUS 不完全一致，请以内核结果为准。',
    matchesKernel,
  };
}

export function buildXRayData(
  preset: PresetPayload,
  rules: CompiledRule[],
  result: CounterexampleEvalResult,
): XRayData {
  return {
    verdict: result.verdict,
    ruleAsts: rules.map((rule) => buildRuleAst(rule)),
    atlas: buildOperatorAtlas(rules),
    objective: buildObjectiveTrace(preset, rules, result),
    mus: buildMusTrace(preset, rules, result),
    solverMs: result.solveMs,
  };
}

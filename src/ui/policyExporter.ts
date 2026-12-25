import type {
  CompiledRule,
  LabVerdict,
  RuleOperator,
} from '../types/counterexample';

export type ClauseKind = 'initial' | 'patch' | 'torn';

export interface PolicyClause {
  ruleId: string;
  text: string;
  kind: ClauseKind;
  operator: RuleOperator;
  scope: string[];
  reason?: string;
}

export interface PolicyExporterInput {
  scenarioName: string;
  activeRules: CompiledRule[];
  absurdityScore: number | null;
  absurdityThreshold: number;
  tornRules?: CompiledRule[];
  tornRuleIds?: Iterable<string>;
  tornReasons?: Readonly<Record<string, string>>;
  initialRuleIds?: Iterable<string>;
  patchRuleIds?: Iterable<string>;
  verdict?: LabVerdict;
  title?: string;
}

export interface PolicyExportDocument {
  clauses: PolicyClause[];
  exportMarkdownText(): string;
}

const TECHNICAL_TERMS: Array<[RegExp, string]> = [
  [/\bMUS\b/gi, '冲突规则'],
  [/\bQED\b/gi, '验证通过'],
  [/\bAST\b/gi, '规则结构'],
  [/\bCSP\b/gi, '规则检查'],
  [/\bUNSAT\b/gi, '规则冲突'],
  [/\bSAT\b/gi, '规则可满足'],
  [/\bLLM\b/gi, ''],
  [/\bSMT\b/gi, ''],
];

const VARIABLE_TERMS: Array<[RegExp, string]> = [
  [/GPA\s*绩点|gpa_x10|\bGPA\b/gi, '绩点'],
  [/\bpapers\b/gi, '论文篇数'],
  [/\bvol_hrs\b/gi, '志愿时长'],
  [/\bpenalty\b/gi, '处分记录'],
  [/\bcapstone\b/gi, '毕业设计'],
  [/\bcore\b/gi, '核心课'],
  [/\belective\b/gi, '选修课'],
  [/\blab\b/gi, '实验课'],
];

const SYMBOL_TERMS: Array<[RegExp, string]> = [
  [/>=|≥/g, '不低于'],
  [/<=|≤/g, '不超过'],
  [/!=|≠/g, '不等于'],
  [/==|=/g, '等于'],
  [/\*/g, '×'],
  [/\+/g, '加'],
  [/\bD(\d+)\b/g, '第$1班'],
];

export function toPlainRuleText(description: string): string {
  let text = description.trim();
  text = text
    .replace(/^(?:补丁|patch)\s*\d*\s*[:：]\s*/i, '')
    .replace(/^(?:过度约束|加码检测|规则)\s*\d*\s*[:：]\s*/i, '');

  for (const [pattern, replacement] of TECHNICAL_TERMS) {
    text = text.replace(pattern, replacement);
  }
  for (const [pattern, replacement] of VARIABLE_TERMS) {
    text = text.replace(pattern, replacement);
  }
  for (const [pattern, replacement] of SYMBOL_TERMS) {
    text = text.replace(pattern, replacement);
  }

  return text
    .replace(/\s+/g, ' ')
    .replace(/\s+([，。；：、])/g, '$1')
    .trim();
}

function clampScore(score: number | null): number {
  if (score === null || !Number.isFinite(score)) return 0;
  return Math.min(100, Math.max(0, Math.round(score)));
}

function collectIds(source: Iterable<string> | undefined): Set<string> {
  return new Set(source ?? []);
}

function classifyActiveRule(
  rule: CompiledRule,
  initialIds: Set<string>,
  patchIds: Set<string>,
): ClauseKind {
  if (initialIds.has(rule.ruleId)) return 'initial';
  if (patchIds.has(rule.ruleId)) return 'patch';
  if (/^(?:补丁|patch)/i.test(rule.description.trim())) return 'patch';
  return 'initial';
}

function toPolicyClause(rule: CompiledRule, kind: ClauseKind): PolicyClause {
  const text = toPlainRuleText(rule.description);
  return {
    ruleId: rule.ruleId,
    text: text || rule.description,
    kind,
    operator: rule.operator,
    scope: [...rule.scope],
  };
}

export function buildPolicyClauses(input: PolicyExporterInput): PolicyClause[] {
  const initialIds = collectIds(input.initialRuleIds);
  const patchIds = collectIds(input.patchRuleIds);
  const tornIds = collectIds(input.tornRuleIds);
  const tornById = new Map<string, CompiledRule>();

  for (const rule of input.tornRules ?? []) {
    tornById.set(rule.ruleId, rule);
  }
  for (const rule of input.activeRules) {
    if (tornIds.has(rule.ruleId)) tornById.set(rule.ruleId, rule);
  }

  const active = input.activeRules.filter((rule) => !tornById.has(rule.ruleId));
  const clauses = active.map((rule) =>
    toPolicyClause(rule, classifyActiveRule(rule, initialIds, patchIds)),
  );
  const torn = [...tornById.values()].map((rule) => {
    const clause = toPolicyClause(rule, 'torn');
    const reason = input.tornReasons?.[rule.ruleId]?.trim();
    if (reason) clause.reason = reason;
    return clause;
  });
  return [...clauses, ...torn];
}

export class PolicyExporter implements PolicyExportDocument {
  readonly clauses: PolicyClause[];
  readonly scenarioName: string;
  readonly absurdityScore: number | null;
  readonly absurdityThreshold: number;
  readonly verdict?: LabVerdict;
  readonly title: string;

  constructor(input: PolicyExporterInput) {
    this.scenarioName = input.scenarioName;
    this.absurdityScore = input.absurdityScore;
    this.absurdityThreshold = input.absurdityThreshold;
    this.verdict = input.verdict;
    this.title = input.title?.trim() || input.scenarioName.trim() || '现行规章';
    this.clauses = buildPolicyClauses(input);
  }

  exportMarkdownText(): string {
    const active = this.clauses.filter((clause) => clause.kind !== 'torn');
    const torn = this.clauses.filter((clause) => clause.kind === 'torn' && clause.reason);
    const lines: string[] = [`《${this.title}》`, ''];
    active.forEach((clause, index) => {
      lines.push(`${index + 1}. ${clause.text}`);
    });
    if (torn.length) {
      lines.push('', '已废止条款');
      for (const clause of torn) {
        lines.push(`- 第 ${clause.ruleId} 条：${clause.text}`, `  废止理由：${clause.reason}`);
      }
    }
    lines.push('');
    const score = `当前离谱指数 ${clampScore(this.absurdityScore)}/100`;
    if (this.verdict === 'UNSAT_CONFLICT') lines.push('规章草案：存在逻辑冲突，暂无合法解。');
    else if (this.absurdityScore !== null && this.absurdityScore > this.absurdityThreshold)
      lines.push(`规章草案：${score}，超过安全线 ${this.absurdityThreshold}，仍有漏洞。`);
    else lines.push(`已通过 Counterexample Lab 反例压测，${score}，无逻辑冲突。`);
    return lines.join('\n');
  }
}

export function createPolicyExporter(input: PolicyExporterInput): PolicyExporter {
  return new PolicyExporter(input);
}

export function exportPolicyMarkdown(input: PolicyExporterInput): string {
  return new PolicyExporter(input).exportMarkdownText();
}

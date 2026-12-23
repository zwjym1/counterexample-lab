import type { CompiledRule, DomainValue, DomainVariable, RuleOperator } from '../types/counterexample';

export interface RuleCompilerOptions {
  apiKey?: string;
  apiBaseUrl?: string;
  model?: string;
  ruleIdPrefix?: string;
  startRuleNumber?: number;
}

export interface RuleCompilerResult {
  rules: CompiledRule[];
  fallbackUsed: boolean;
  provider: 'remote-llm' | 'local-regex-fallback';
  warnings: string[];
}

const SUPPORTED_OPERATORS: RuleOperator[] = [
  'in',
  'neq',
  'eq',
  'gte',
  'lte',
  'member_load_lte',
  'max_load_lte',
  'min_load_gte',
  'no_consecutive',
  'none_eq',
  'linear_gte',
  'linear_lte',
  'and_gte',
  'sum_gte',
  'sum_lte',
];

function findVariable(variables: DomainVariable[], keys: string[]): DomainVariable | undefined {
  for (const key of keys) {
    const lowerKey = key.toLowerCase();
    const found = variables.find((variable) => {
      const id = variable.varId.toLowerCase();
      return id === lowerKey || id.includes(lowerKey);
    });
    if (found) return found;
  }
  return undefined;
}

function firstNumber(text: string): number | null {
  const match = text.match(/(\d+(?:\.\d+)?)/);
  return match ? Number(match[1]) : null;
}

function numberNearThresholdKeyword(text: string): number | null {
  const match = text.match(
    /(?:>=|≥|<=|≤|不低于|不少于|不高于|不超过|至少|最多|至多|达到|at\s+least|at\s+most)\s*(\d+(?:\.\d+)?)/i,
  );
  if (match) return Number(match[1]);
  return firstNumber(text);
}

function stripRulePrefix(clause: string): string {
  return clause.replace(/^(?:补丁|规则|rule|patch)?\s*[A-Za-z]?\d+\s*[:：.]\s*/i, '').trim();
}

/**
 * 零 Key 本地确定性正则降级编译器。
 * 支持：每人最多/至少值班次数、指定成员最多值班次数、禁止连班、指定班次禁排某人、
 * 指定班次仅限某些成员、GPA 阈值、零处分、论文数量、核心/选修/实验/志愿/毕业设计阈值。
 */
export function compileRulesLocal(
  text: string,
  variables: DomainVariable[],
  options: RuleCompilerOptions = {},
): RuleCompilerResult {
  const prefix = options.ruleIdPrefix ?? 'R';
  let nextNumber = options.startRuleNumber ?? 1;
  const rules: CompiledRule[] = [];
  const warnings: string[] = [];

  const shiftVars = variables.filter((variable) => variable.domain.every((value) => typeof value === 'string'));
  const shiftScope = shiftVars.map((variable) => variable.varId);
  const members: string[] = [];
  for (const variable of shiftVars) {
    for (const value of variable.domain) {
      if (typeof value === 'string' && !members.includes(value)) members.push(value);
    }
  }

  const pushRule = (
    rule: Omit<CompiledRule, 'ruleId' | 'description' | 'isHardAxiom'>,
    description: string,
  ): void => {
    rules.push({
      ruleId: `${prefix}${nextNumber}`,
      description,
      scope: rule.scope,
      operator: rule.operator,
      params: rule.params,
      isHardAxiom: false,
    });
    nextNumber += 1;
  };

  const clauses = text
    .split(/[\n;；。]+/)
    .map((clause) => clause.trim())
    .filter((clause) => clause.length > 0);

  if (clauses.length === 0) {
    warnings.push('输入为空，未能编译任何规则');
  }

  for (const clause of clauses) {
    const body = stripRulePrefix(clause);
    let matched = false;

    // 1) 禁止连续值班
    if (
      /no[\s_-]*consecutive/i.test(body) ||
      (/(连续|连班|相邻)/.test(body) && /(禁止|严禁|不得|不能|不允许|avoid|forbid)/i.test(body))
    ) {
      if (shiftScope.length > 0) {
        pushRule({ scope: shiftScope, operator: 'no_consecutive', params: {} }, clause);
        matched = true;
      } else {
        warnings.push(`片段缺少排班变量，无法编译连班规则: ${clause}`);
        matched = true;
      }
      if (matched) continue;
    }

    // 2) 每人最多/至少值班次数
    const mentionsEveryMember = /(每人|每位成员|每个人|所有成员|每名成员|each\s+member)/i.test(body);
    if (mentionsEveryMember && /(最多|至多|不超过|不能超过|at\s+most)/i.test(body)) {
      const limit = numberNearThresholdKeyword(body);
      if (shiftScope.length > 0 && limit !== null) {
        pushRule({ scope: shiftScope, operator: 'max_load_lte', params: { limit } }, clause);
        continue;
      }
    }
    if (mentionsEveryMember && /(至少|最少|不少于|不低于|at\s+least)/i.test(body)) {
      const limit = numberNearThresholdKeyword(body);
      if (shiftScope.length > 0 && limit !== null) {
        pushRule({ scope: shiftScope, operator: 'min_load_gte', params: { limit } }, clause);
        continue;
      }
    }

    // 3) 指定成员最多值班次数
    const mentionedMember = members.find((member) => body.includes(member));
    if (mentionedMember && /(最多|至多|不超过|不能超过|at\s+most)/i.test(body)) {
      const limit = numberNearThresholdKeyword(body);
      if (shiftScope.length > 0 && limit !== null) {
        pushRule(
          { scope: shiftScope, operator: 'member_load_lte', params: { member: mentionedMember, limit } },
          clause,
        );
        continue;
      }
    }

    // 4) 指定班次仅限某些成员 / 禁止某人
    const mentionedShiftVars = shiftScope.filter((varId) => new RegExp(`\\b${varId}\\b`, 'i').test(body));
    if (mentionedShiftVars.length > 0 && mentionedMember) {
      if (/(必须由|只能由|仅能由|仅限|must\s+be)/i.test(body)) {
        const allowed = members.filter((member) => body.includes(member));
        if (allowed.length > 0) {
          pushRule(
            { scope: [mentionedShiftVars[0]], operator: 'in', params: { values: allowed } },
            clause,
          );
          continue;
        }
      }
      if (/(不能由|不得由|不可由|禁止由|不能是|不得是|不能值班|cannot)/i.test(body)) {
        pushRule(
          { scope: [mentionedShiftVars[0]], operator: 'neq', params: { value: mentionedMember } },
          clause,
        );
        continue;
      }
    }

    // 5) GPA 阈值
    if (/gpa|绩点/i.test(body)) {
      const gpaVar = findVariable(variables, ['gpa']);
      const rawValue = numberNearThresholdKeyword(body);
      if (gpaVar && rawValue !== null) {
        const value = rawValue <= 5 ? Math.round(rawValue * 10) : rawValue;
        const operator: RuleOperator = /(最多|至多|不超过|不高于|<=|≤)/.test(body) ? 'lte' : 'gte';
        pushRule({ scope: [gpaVar.varId], operator, params: { value } }, clause);
        continue;
      }
    }

    // 6) 零处分
    if (/(处分|penalty)/i.test(body) && /(零|无|没有|严禁|不得|不能|no\s+penalty|==\s*0|=\s*0)/i.test(body)) {
      const penaltyVar = findVariable(variables, ['penalty']);
      if (penaltyVar) {
        pushRule({ scope: [penaltyVar.varId], operator: 'eq', params: { value: 0 } }, clause);
        continue;
      }
    }

    // 7) 论文/科研数量
    if (/(论文|科研|papers?)/i.test(body)) {
      const papersVar = findVariable(variables, ['papers']);
      if (papersVar && /(至少|不少于|不低于|>=|≥|at\s+least)/i.test(body)) {
        const value = numberNearThresholdKeyword(body);
        if (value !== null) {
          pushRule({ scope: [papersVar.varId], operator: 'gte', params: { value } }, clause);
          continue;
        }
      }
      if (papersVar && /(最多|至多|不超过|<=|≤|at\s+most)/i.test(body)) {
        const value = numberNearThresholdKeyword(body);
        if (value !== null) {
          pushRule({ scope: [papersVar.varId], operator: 'lte', params: { value } }, clause);
          continue;
        }
      }
    }

    // 8) 毕业设计
    if (/(毕业设计|capstone)/i.test(body)) {
      const capstoneVar = findVariable(variables, ['capstone']);
      if (capstoneVar && /(必须完成|必须|必修|完成|==\s*1|=\s*1)/.test(body)) {
        pushRule({ scope: [capstoneVar.varId], operator: 'eq', params: { value: 1 } }, clause);
        continue;
      }
    }

    // 9) 通用数值变量阈值：实验/核心/选修/志愿时长
    const thresholdTargets: Array<{ keys: string[]; pattern: RegExp }> = [
      { keys: ['lab'], pattern: /(实验|lab)/i },
      { keys: ['core'], pattern: /(核心|core)/i },
      { keys: ['elective'], pattern: /(选修|elective)/i },
      { keys: ['vol_hrs', 'vol'], pattern: /(志愿|vol_hrs)/i },
    ];
    for (const target of thresholdTargets) {
      if (!target.pattern.test(body)) continue;
      const variable = findVariable(variables, target.keys);
      if (!variable) continue;
      const isUpperBound = /(最多|至多|不超过|不高于|<=|≤|at\s+most)/i.test(body);
      const isLowerBound = /(至少|不少于|不低于|>=|≥|达到|at\s+least)/i.test(body);
      if (!isUpperBound && !isLowerBound) continue;
      const value = numberNearThresholdKeyword(body);
      if (value === null) continue;
      pushRule(
        { scope: [variable.varId], operator: isUpperBound ? 'lte' : 'gte', params: { value } },
        clause,
      );
      matched = true;
      break;
    }
    if (matched) continue;

    warnings.push(`未识别的规则片段: ${clause}`);
  }

  return {
    rules,
    fallbackUsed: true,
    provider: 'local-regex-fallback',
    warnings,
  };
}

function extractJsonArray(content: string): string {
  const start = content.indexOf('[');
  const end = content.lastIndexOf(']');
  if (start < 0 || end < start) throw new Error('LLM 返回中未找到 JSON 数组');
  return content.slice(start, end + 1);
}

function isDomainValue(value: unknown): value is DomainValue {
  return typeof value === 'string' || typeof value === 'number';
}

function normalizeRemoteRule(
  raw: unknown,
  index: number,
  variables: DomainVariable[],
  options: RuleCompilerOptions,
): CompiledRule {
  if (!raw || typeof raw !== 'object') {
    throw new Error(`LLM 返回的第 ${index + 1} 条规则不是对象`);
  }
  const item = raw as Record<string, unknown>;
  const operator = item.operator;
  if (typeof operator !== 'string' || !SUPPORTED_OPERATORS.includes(operator as RuleOperator)) {
    throw new Error(`LLM 返回了不支持的算子: ${String(operator)}`);
  }
  const scope = Array.isArray(item.scope) ? item.scope.filter((v): v is string => typeof v === 'string') : [];
  const knownVars = new Set(variables.map((variable) => variable.varId));
  for (const varId of scope) {
    if (!knownVars.has(varId)) throw new Error(`LLM 规则引用了未知变量: ${varId}`);
  }
  const params =
    item.params && typeof item.params === 'object' && !Array.isArray(item.params)
      ? (item.params as Record<string, unknown>)
      : {};
  for (const value of Object.values(params)) {
    if (Array.isArray(value)) {
      for (const entry of value) {
        if (!isDomainValue(entry)) throw new Error('LLM 规则参数包含非法值');
      }
    }
  }
  const prefix = options.ruleIdPrefix ?? 'R';
  const fallbackNumber = (options.startRuleNumber ?? 1) + index;
  return {
    ruleId: typeof item.ruleId === 'string' && item.ruleId.length > 0 ? item.ruleId : `${prefix}${fallbackNumber}`,
    description: typeof item.description === 'string' ? item.description : `LLM 编译规则 ${index + 1}`,
    scope,
    operator: operator as RuleOperator,
    params,
    isHardAxiom: item.isHardAxiom === true,
  };
}

async function compileViaRemote(
  text: string,
  variables: DomainVariable[],
  apiKey: string,
  options: RuleCompilerOptions,
): Promise<CompiledRule[]> {
  const baseUrl = (options.apiBaseUrl ?? process.env.COUNTEREXAMPLE_LLM_BASE_URL ?? 'https://api.openai.com/v1').replace(
    /\/$/,
    '',
  );
  const model = options.model ?? process.env.COUNTEREXAMPLE_LLM_MODEL ?? 'gpt-4o-mini';
  const systemPrompt = [
    '你是规则编译器，将自然语言规则编译为 JSON 数组。',
    `只允许使用这些算子: ${SUPPORTED_OPERATORS.join(', ')}。`,
    '每条规则结构: {"ruleId": string, "description": string, "scope": string[], "operator": string, "params": object, "isHardAxiom": boolean}。',
    '只输出 JSON 数组，不要输出任何解释或 Markdown 代码块。',
  ].join('\n');

  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: `变量定义:\n${JSON.stringify(variables)}\n\n规则文本:\n${text}` },
      ],
    }),
  });

  if (!response.ok) {
    throw new Error(`LLM 请求失败: HTTP ${response.status}`);
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = payload.choices?.[0]?.message?.content;
  if (!content) throw new Error('LLM 返回内容为空');

  const parsed = JSON.parse(extractJsonArray(content)) as unknown;
  if (!Array.isArray(parsed)) throw new Error('LLM 返回结果不是规则数组');
  return parsed.map((item, index) => normalizeRemoteRule(item, index, variables, options));
}

/**
 * 自然语言规则 → CompiledRule JSON。
 * 未配置 API Key 或远程请求失败时，自动降级为零 Key 本地确定性正则编译。
 */
export async function compileRulesFromText(
  text: string,
  variables: DomainVariable[],
  options: RuleCompilerOptions = {},
): Promise<RuleCompilerResult> {
  const apiKey = options.apiKey ?? process.env.COUNTEREXAMPLE_LLM_API_KEY ?? process.env.OPENAI_API_KEY;

  if (apiKey) {
    try {
      const rules = await compileViaRemote(text, variables, apiKey, options);
      return { rules, fallbackUsed: false, provider: 'remote-llm', warnings: [] };
    } catch (error) {
      const local = compileRulesLocal(text, variables, options);
      return {
        ...local,
        fallbackUsed: true,
        provider: 'local-regex-fallback',
        warnings: [`远程编译失败，已降级本地正则: ${(error as Error).message}`, ...local.warnings],
      };
    }
  }

  return compileRulesLocal(text, variables, options);
}

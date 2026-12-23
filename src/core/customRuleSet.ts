import type {
  CompiledRule,
  DomainValue,
  DomainVariable,
  PresetPayload,
  RuleOperator,
} from '../types/counterexample';
import { parseAbsurdityFormulaIdentifiers } from './ruleEngine';

export const SUPPORTED_OPERATORS: readonly RuleOperator[] = [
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

export const FORMULA_BUILTIN_IDENTIFIERS = ['maxLoad', 'minLoad', 'maxConsecutive'] as const;

/** 变量域笛卡尔积规模上限：超过后求解器枚举全部可行解会长时间卡死。 */
export const MAX_DOMAIN_SEARCH_SPACE = 2_000_000;

export type CustomPresetValidationResult =
  | { ok: true; preset: PresetPayload }
  | { ok: false; errors: string[] };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isDomainValue(value: unknown): value is DomainValue {
  return typeof value === 'string' || isFiniteNumber(value);
}

function isSupportedOperator(value: unknown): value is RuleOperator {
  return typeof value === 'string' && (SUPPORTED_OPERATORS as readonly string[]).includes(value);
}

function checkRequiredFiniteNumber(
  params: Record<string, unknown>,
  key: string,
  path: string,
  errors: string[],
): void {
  if (!(key in params)) {
    errors.push(`${path}.params 缺少参数 ${key}`);
    return;
  }
  if (!isFiniteNumber(params[key])) {
    errors.push(`${path}.params.${key} 必须是有限数值`);
  }
}

function checkRequiredDomainValue(
  params: Record<string, unknown>,
  key: string,
  path: string,
  errors: string[],
): void {
  if (!(key in params)) {
    errors.push(`${path}.params 缺少参数 ${key}`);
    return;
  }
  if (!isDomainValue(params[key])) {
    errors.push(`${path}.params.${key} 必须是字符串或有限数值`);
  }
}

function checkVariableNumberMap(
  params: Record<string, unknown>,
  key: string,
  path: string,
  declaredVarIds: Set<string>,
  errors: string[],
): void {
  if (!(key in params)) {
    errors.push(`${path}.params 缺少参数 ${key}`);
    return;
  }
  const map = params[key];
  if (!isPlainObject(map)) {
    errors.push(`${path}.params.${key} 必须是对象（变量 ID → 数值）`);
    return;
  }
  const entries = Object.entries(map);
  if (entries.length === 0) {
    errors.push(`${path}.params.${key} 不能为空`);
  }
  for (const [varId, value] of entries) {
    if (!declaredVarIds.has(varId)) {
      errors.push(`${path}.params.${key} 引用了未声明的变量 "${varId}"`);
    }
    if (!isFiniteNumber(value)) {
      errors.push(`${path}.params.${key}["${varId}"] 必须是有限数值`);
    }
  }
}

function validateRuleParams(
  operator: RuleOperator,
  params: Record<string, unknown>,
  path: string,
  declaredVarIds: Set<string>,
  errors: string[],
): void {
  switch (operator) {
    case 'in': {
      if (!('values' in params)) {
        errors.push(`${path}.params 缺少参数 values`);
        return;
      }
      if (!Array.isArray(params.values)) {
        errors.push(`${path}.params.values 必须是数组`);
        return;
      }
      if (params.values.length === 0) {
        errors.push(`${path}.params.values 不能为空数组`);
      }
      params.values.forEach((value, index) => {
        if (!isDomainValue(value)) {
          errors.push(`${path}.params.values[${index}] 必须是字符串或有限数值`);
        }
      });
      return;
    }
    case 'neq':
    case 'eq':
    case 'none_eq':
      checkRequiredDomainValue(params, 'value', path, errors);
      return;
    case 'gte':
    case 'lte':
      checkRequiredFiniteNumber(params, 'value', path, errors);
      return;
    case 'member_load_lte':
      checkRequiredDomainValue(params, 'member', path, errors);
      checkRequiredFiniteNumber(params, 'limit', path, errors);
      return;
    case 'max_load_lte':
    case 'min_load_gte':
      checkRequiredFiniteNumber(params, 'limit', path, errors);
      return;
    case 'no_consecutive':
      return;
    case 'linear_gte':
    case 'linear_lte':
      checkVariableNumberMap(params, 'weights', path, declaredVarIds, errors);
      checkRequiredFiniteNumber(params, 'rhs', path, errors);
      return;
    case 'and_gte':
      checkVariableNumberMap(params, 'minValues', path, declaredVarIds, errors);
      return;
    case 'sum_gte':
    case 'sum_lte':
      checkRequiredFiniteNumber(params, 'rhs', path, errors);
      return;
  }
}

function validateRule(
  raw: unknown,
  path: string,
  declaredVarIds: Set<string>,
  seenRuleIds: Map<string, string>,
  errors: string[],
): CompiledRule | null {
  if (!isPlainObject(raw)) {
    errors.push(`${path} 必须是规则对象`);
    return null;
  }

  let ruleId = '';
  if (typeof raw.ruleId !== 'string' || raw.ruleId.trim() === '') {
    errors.push(`${path}.ruleId 必须是非空字符串`);
  } else {
    ruleId = raw.ruleId.trim();
    const firstPath = seenRuleIds.get(ruleId);
    if (firstPath) {
      errors.push(`规则 ID "${ruleId}" 重复：${path}.ruleId 与 ${firstPath}.ruleId 冲突`);
    } else {
      seenRuleIds.set(ruleId, path);
    }
  }

  let description = ruleId || path;
  if (raw.description !== undefined) {
    if (typeof raw.description !== 'string') {
      errors.push(`${path}.description 必须是字符串`);
    } else if (raw.description.trim() !== '') {
      description = raw.description;
    }
  }

  let isHardAxiom = false;
  if (raw.isHardAxiom !== undefined) {
    if (typeof raw.isHardAxiom !== 'boolean') {
      errors.push(`${path}.isHardAxiom 必须是布尔值`);
    } else {
      isHardAxiom = raw.isHardAxiom;
    }
  }

  const scope: string[] = [];
  if (!Array.isArray(raw.scope)) {
    errors.push(`${path}.scope 必须是字符串数组`);
  } else if (raw.scope.length === 0) {
    errors.push(`${path}.scope 不能为空`);
  } else {
    raw.scope.forEach((varId, index) => {
      if (typeof varId !== 'string' || varId.trim() === '') {
        errors.push(`${path}.scope[${index}] 必须是非空字符串`);
        return;
      }
      if (!declaredVarIds.has(varId)) {
        errors.push(`${path}.scope[${index}] 引用了未声明的变量 "${varId}"`);
        return;
      }
      scope.push(varId);
    });
  }

  let operator: RuleOperator | null = null;
  if (!isSupportedOperator(raw.operator)) {
    errors.push(
      `${path}.operator "${String(raw.operator)}" 不在支持的算子集合中（支持：${SUPPORTED_OPERATORS.join(', ')}）`,
    );
  } else {
    operator = raw.operator;
  }

  let params: Record<string, unknown> = {};
  if (raw.params !== undefined) {
    if (!isPlainObject(raw.params)) {
      errors.push(`${path}.params 必须是对象`);
    } else {
      params = raw.params;
    }
  }

  if (operator) {
    validateRuleParams(operator, params, path, declaredVarIds, errors);
  }

  if (!ruleId || !operator) return null;
  return {
    ruleId,
    description,
    scope,
    operator,
    params,
    isHardAxiom,
  };
}

function validateVariables(raw: unknown, errors: string[]): {
  variables: DomainVariable[];
  declaredVarIds: Set<string>;
} {
  const variables: DomainVariable[] = [];
  const declaredVarIds = new Set<string>();

  if (!Array.isArray(raw)) {
    errors.push('variables 必须是数组');
    return { variables, declaredVarIds };
  }
  if (raw.length === 0) {
    errors.push('variables 不能为空：至少需要声明一个变量');
    return { variables, declaredVarIds };
  }

  const firstIndexByVarId = new Map<string, number>();
  raw.forEach((item, index) => {
    const path = `variables[${index}]`;
    if (!isPlainObject(item)) {
      errors.push(`${path} 必须是变量对象`);
      return;
    }
    let varId = '';
    if (typeof item.varId !== 'string' || item.varId.trim() === '') {
      errors.push(`${path}.varId 必须是非空字符串`);
    } else {
      varId = item.varId.trim();
      const firstIndex = firstIndexByVarId.get(varId);
      if (firstIndex !== undefined) {
        errors.push(`变量 ID "${varId}" 重复：${path}.varId 与 variables[${firstIndex}].varId 冲突`);
      } else {
        firstIndexByVarId.set(varId, index);
      }
    }

    const domain: DomainValue[] = [];
    if (!Array.isArray(item.domain)) {
      errors.push(`${path}.domain 必须是数组`);
    } else if (item.domain.length === 0) {
      errors.push(`${path}.domain 不能为空`);
    } else {
      item.domain.forEach((value, valueIndex) => {
        if (!isDomainValue(value)) {
          errors.push(`${path}.domain[${valueIndex}] 必须是字符串或有限数值`);
          return;
        }
        domain.push(value);
      });
    }

    if (varId && domain.length > 0) {
      declaredVarIds.add(varId);
      variables.push({ varId, domain });
    }
  });

  return { variables, declaredVarIds };
}

function validateScale(variables: DomainVariable[], errors: string[]): void {
  if (variables.length === 0) return;
  const sizes = variables.map((item) => item.domain.length);
  if (sizes.some((size) => size <= 0)) return;
  const product = sizes.reduce((acc, size) => acc * BigInt(size), 1n);
  if (product > BigInt(MAX_DOMAIN_SEARCH_SPACE)) {
    errors.push(
      `变量域组合规模过大：${sizes.join('×')} = ${product.toLocaleString('en-US')} 超过上限 ${MAX_DOMAIN_SEARCH_SPACE.toLocaleString('en-US')}，求解器会枚举全部可行解，请缩小变量域或减少变量数量`,
    );
  }
}

function validateRuleArray(
  raw: unknown,
  fieldName: string,
  declaredVarIds: Set<string>,
  seenRuleIds: Map<string, string>,
  errors: string[],
  requireNonEmpty: boolean,
): CompiledRule[] {
  const rules: CompiledRule[] = [];
  if (!Array.isArray(raw)) {
    errors.push(
      requireNonEmpty
        ? `${fieldName} 缺失或不是数组：至少需要一条规则`
        : `${fieldName} 必须是数组`,
    );
    return rules;
  }
  if (requireNonEmpty && raw.length === 0) {
    errors.push(`${fieldName} 不能为空：仅有变量无法判定`);
    return rules;
  }
  raw.forEach((item, index) => {
    const rule = validateRule(item, `${fieldName}[${index}]`, declaredVarIds, seenRuleIds, errors);
    if (rule) rules.push(rule);
  });
  return rules;
}

export function validateCustomPresetText(text: string): CustomPresetValidationResult {
  if (typeof text !== 'string' || text.trim() === '') {
    return { ok: false, errors: ['文件内容为空：请提供自定义规则集 JSON'] };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { ok: false, errors: [`JSON 解析失败：${(error as Error).message}`] };
  }

  return validateCustomPresetObject(parsed);
}

export function validateCustomPresetObject(raw: unknown): CustomPresetValidationResult {
  if (!isPlainObject(raw)) {
    return {
      ok: false,
      errors: ['JSON 顶层必须是单个预设对象（包含 variables / initialRules / patchSequenceForQED / overConstraintForUNSAT 等字段）'],
    };
  }

  const errors: string[] = [];
  const { variables, declaredVarIds } = validateVariables(raw.variables, errors);
  validateScale(variables, errors);

  const seenRuleIds = new Map<string, string>();
  const initialRules = validateRuleArray(
    raw.initialRules,
    'initialRules',
    declaredVarIds,
    seenRuleIds,
    errors,
    true,
  );
  const patchSequenceForQED = validateRuleArray(
    raw.patchSequenceForQED,
    'patchSequenceForQED',
    declaredVarIds,
    seenRuleIds,
    errors,
    false,
  );

  let overConstraintForUNSAT: CompiledRule | null = null;
  if (!isPlainObject(raw.overConstraintForUNSAT)) {
    errors.push('overConstraintForUNSAT 必须是单个规则对象');
  } else {
    overConstraintForUNSAT = validateRule(
      raw.overConstraintForUNSAT,
      'overConstraintForUNSAT',
      declaredVarIds,
      seenRuleIds,
      errors,
    );
  }

  let absurdityFormula = '';
  if (typeof raw.absurdityFormula !== 'string' || raw.absurdityFormula.trim() === '') {
    errors.push('absurdityFormula 必须是非空字符串');
  } else {
    absurdityFormula = raw.absurdityFormula.trim();
    try {
      const identifiers = parseAbsurdityFormulaIdentifiers(absurdityFormula);
      const builtins = new Set<string>(FORMULA_BUILTIN_IDENTIFIERS);
      const reported = new Set<string>();
      for (const name of identifiers) {
        if (declaredVarIds.has(name) || builtins.has(name) || reported.has(name)) continue;
        reported.add(name);
        errors.push(`absurdityFormula 引用了未声明变量或未知标识符 "${name}"`);
      }
    } catch (error) {
      errors.push(`absurdityFormula 解析失败：${(error as Error).message}`);
    }
  }

  if (!isFiniteNumber(raw.absurdityThreshold)) {
    errors.push('absurdityThreshold 必须是有限数值');
  }

  let presetId = 'custom';
  if (raw.presetId !== undefined) {
    if (typeof raw.presetId !== 'string' || raw.presetId.trim() === '') {
      errors.push('presetId 必须是非空字符串');
    } else {
      presetId = raw.presetId.trim();
    }
  }

  let name = '自定义规则集';
  if (raw.name !== undefined) {
    if (typeof raw.name !== 'string' || raw.name.trim() === '') {
      errors.push('name 必须是非空字符串');
    } else {
      name = raw.name.trim();
    }
  }

  if (errors.length > 0 || !overConstraintForUNSAT) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    preset: {
      presetId,
      name,
      variables,
      absurdityFormula,
      absurdityThreshold: raw.absurdityThreshold as number,
      initialRules,
      patchSequenceForQED,
      overConstraintForUNSAT,
    },
  };
}

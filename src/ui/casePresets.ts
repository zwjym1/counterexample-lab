import type { CompiledRule, PresetPayload, RuleOperator } from '../types/counterexample';
import { scenarioBaseVariables, type RuleScenario } from './ruleBlocks';

export const SCENARIO_DISPLAY_NAMES: Record<RuleScenario, string> = {
  schedule: '社团/实验室排班规则',
  scholarship: '奖学金评优规则',
  credits: '毕业学分与选课规则',
};

function baseRule(
  ruleId: string,
  description: string,
  scope: string[],
  operator: RuleOperator,
  params: Record<string, unknown>,
): CompiledRule {
  return {
    ruleId,
    description,
    scope,
    operator,
    params,
    isHardAxiom: false,
  };
}

export const CUSTOM_CHECKUP_BASES: Record<RuleScenario, PresetPayload> = {
  schedule: {
    presetId: 'custom_checkup_schedule',
    name: '社团排班 · 自定义体检',
    variables: scenarioBaseVariables('schedule'),
    // 风险分按本案规则与目标计算，非跨案可比的公平性评价。
    absurdityFormula: '10 * (maxLoad - minLoad) + 5 * (maxConsecutive - 1)',
    absurdityThreshold: 20,
    initialRules: [
      baseRule('C1', '每人最多值班 5 次', ['D1', 'D2', 'D3', 'D4', 'D5'], 'max_load_lte', { limit: 5 }),
    ],
    patchSequenceForQED: [],
    overConstraintForUNSAT: baseRule(
      'C2',
      '第 1 至 4 班期间 Alice 不得值班',
      ['D1', 'D2', 'D3', 'D4'],
      'none_eq',
      { value: 'Alice' },
    ),
  },
  scholarship: {
    presetId: 'custom_checkup_scholarship',
    name: '奖学金评优 · 自定义体检',
    variables: scenarioBaseVariables('scholarship'),
    // 风险分按本案规则与目标计算，非跨案可比的公平性评价。
    absurdityFormula: '3 * (40 - gpa_x10) + 50 * penalty + (papers == 0 ? 15 : 0)',
    absurdityThreshold: 25,
    initialRules: [
      baseRule('C1', '绩点不得低于 2.0', ['gpa_x10'], 'gte', { value: 20 }),
    ],
    patchSequenceForQED: [],
    overConstraintForUNSAT: baseRule(
      'C2',
      '必须同时满足论文至少 3 篇、志愿时长至少 100 小时',
      ['papers', 'vol_hrs'],
      'and_gte',
      { minValues: { papers: 3, vol_hrs: 100 } },
    ),
  },
  credits: {
    presetId: 'custom_checkup_credits',
    name: '毕业学分 · 自定义体检',
    variables: scenarioBaseVariables('credits'),
    // 风险分按本案规则与目标计算，非跨案可比的公平性评价。
    absurdityFormula: '4 * (16 - core) + 40 * (1 - capstone) + 3 * (6 - lab)',
    absurdityThreshold: 30,
    initialRules: [
      baseRule('C1', '毕业总学分至少 20 分', ['core', 'elective', 'lab'], 'sum_gte', { rhs: 20 }),
    ],
    patchSequenceForQED: [],
    overConstraintForUNSAT: baseRule(
      'C2',
      '通识选修课学分不得少于 12 分',
      ['elective'],
      'gte',
      { value: 12 },
    ),
  },
};

function clonePreset(preset: PresetPayload): PresetPayload {
  return JSON.parse(JSON.stringify(preset)) as PresetPayload;
}

export function getCustomCheckupBase(scenario: RuleScenario): PresetPayload {
  return clonePreset(CUSTOM_CHECKUP_BASES[scenario]);
}

export function listCustomCheckupBases(): PresetPayload[] {
  return (Object.keys(CUSTOM_CHECKUP_BASES) as RuleScenario[]).map((scenario) =>
    getCustomCheckupBase(scenario),
  );
}

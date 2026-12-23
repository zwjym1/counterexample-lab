import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  MAX_DOMAIN_SEARCH_SPACE,
  validateCustomPresetObject,
  validateCustomPresetText,
} from '../src/core/customRuleSet';
import { compileRule, evaluatePreset } from '../src/core/ruleEngine';
import type { PresetPayload } from '../src/types/counterexample';

const samplePath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../docs/sample-custom-rules.json',
);
const sampleRaw = fs.readFileSync(samplePath, 'utf-8');

function cloneSample(): Record<string, any> {
  return JSON.parse(sampleRaw) as Record<string, any>;
}

function expectTextRejected(text: string, fragment: string): void {
  const result = validateCustomPresetText(text);
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.errors.join('\n')).toContain(fragment);
  }
}

function expectRejected(raw: unknown, fragments: string[]): string[] {
  const result = validateCustomPresetObject(raw);
  expect(result.ok).toBe(false);
  if (result.ok) return [];
  for (const fragment of fragments) {
    expect(result.errors.join('\n')).toContain(fragment);
  }
  return result.errors;
}

function getSamplePreset(): PresetPayload {
  const result = validateCustomPresetText(sampleRaw);
  if (!result.ok) throw new Error(`示例文件校验失败: ${result.errors.join('; ')}`);
  return result.preset;
}

describe('自定义规则集导入校验', () => {
  it('示例 JSON 通过校验并归一化为单个预设结构', () => {
    const result = validateCustomPresetText(sampleRaw);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.preset.presetId).toBe('custom_shift_demo');
    expect(result.preset.name).toBe('自定义值班规则示例');
    expect(result.preset.variables).toHaveLength(4);
    expect(result.preset.initialRules.map((rule) => rule.ruleId)).toEqual(['C1', 'C2']);
    expect(result.preset.patchSequenceForQED.map((rule) => rule.ruleId)).toEqual(['P1', 'P2', 'P3']);
    expect(result.preset.overConstraintForUNSAT.ruleId).toBe('O1');
    expect(result.preset.absurdityThreshold).toBe(25);
  });

  it('空文件、空白内容、非 JSON、非对象顶层整体拒绝', () => {
    expectTextRejected('', '文件内容为空');
    expectTextRejected('   \n\t', '文件内容为空');
    expectTextRejected('{ not json', 'JSON 解析失败');
    expectTextRejected('[]', 'JSON 顶层必须是单个预设对象');
    expectTextRejected('null', 'JSON 顶层必须是单个预设对象');
    expectTextRejected('"text"', 'JSON 顶层必须是单个预设对象');
  });

  it('变量校验：ID 唯一、域非空、域值类型合法', () => {
    const duplicateId = cloneSample();
    duplicateId.variables[1].varId = 'S1';
    expectRejected(duplicateId, [
      '变量 ID "S1" 重复',
      'variables[1].varId 与 variables[0].varId 冲突',
    ]);

    const emptyDomain = cloneSample();
    emptyDomain.variables[0].domain = [];
    expectRejected(emptyDomain, ['variables[0].domain 不能为空']);

    const badDomain = cloneSample();
    badDomain.variables[0].domain = ['Ann', true, null];
    expectRejected(badDomain, [
      'variables[0].domain[1] 必须是字符串或有限数值',
      'variables[0].domain[2] 必须是字符串或有限数值',
    ]);

    const badVarId = cloneSample();
    badVarId.variables[0].varId = '';
    expectRejected(badVarId, ['variables[0].varId 必须是非空字符串']);

    const emptyVariables = cloneSample();
    emptyVariables.variables = [];
    expectRejected(emptyVariables, ['variables 不能为空']);
  });

  it('规则校验：ID 跨集合唯一、scope 引用存在、算子受支持', () => {
    const duplicateRuleId = cloneSample();
    duplicateRuleId.patchSequenceForQED[0].ruleId = 'C1';
    expectRejected(duplicateRuleId, [
      '规则 ID "C1" 重复',
      'patchSequenceForQED[0].ruleId 与 initialRules[0].ruleId 冲突',
    ]);

    const duplicateOverId = cloneSample();
    duplicateOverId.overConstraintForUNSAT.ruleId = 'C2';
    expectRejected(duplicateOverId, [
      '规则 ID "C2" 重复',
      'overConstraintForUNSAT.ruleId 与 initialRules[1].ruleId 冲突',
    ]);

    const unknownScope = cloneSample();
    unknownScope.initialRules[0].scope = ['GHOST'];
    expectRejected(unknownScope, [
      'initialRules[0].scope[0] 引用了未声明的变量 "GHOST"',
    ]);

    const emptyScope = cloneSample();
    emptyScope.initialRules[0].scope = [];
    expectRejected(emptyScope, ['initialRules[0].scope 不能为空']);

    const badOperator = cloneSample();
    badOperator.initialRules[0].operator = 'mystery_op';
    expectRejected(badOperator, [
      'initialRules[0].operator "mystery_op" 不在支持的算子集合中',
    ]);

    const badRuleShape = cloneSample();
    badRuleShape.initialRules[0] = 'not-a-rule';
    expectRejected(badRuleShape, ['initialRules[0] 必须是规则对象']);
  });

  it('算子参数齐全且类型正确（含 linear_gte / and_gte / 单值算子）', () => {
    const missingLinearParams = cloneSample();
    missingLinearParams.initialRules[0] = {
      ruleId: 'L1',
      description: '线性规则',
      scope: ['S1'],
      operator: 'linear_gte',
      params: {},
    };
    expectRejected(missingLinearParams, [
      'initialRules[0].params 缺少参数 weights',
      'initialRules[0].params 缺少参数 rhs',
    ]);

    const badLinearWeights = cloneSample();
    badLinearWeights.initialRules[0] = {
      ruleId: 'L1',
      description: '线性规则',
      scope: ['S1'],
      operator: 'linear_lte',
      params: { weights: { GHOST: 'x' }, rhs: 'abc' },
    };
    expectRejected(badLinearWeights, [
      'initialRules[0].params.weights 引用了未声明的变量 "GHOST"',
      'initialRules[0].params.weights["GHOST"] 必须是有限数值',
      'initialRules[0].params.rhs 必须是有限数值',
    ]);

    const badInValues = cloneSample();
    badInValues.initialRules[0].params = { values: ['Ann', null] };
    expectRejected(badInValues, [
      'initialRules[0].params.values[1] 必须是字符串或有限数值',
    ]);

    const emptyInValues = cloneSample();
    emptyInValues.initialRules[0].params = { values: [] };
    expectRejected(emptyInValues, ['initialRules[0].params.values 不能为空数组']);

    const badMemberLoad = cloneSample();
    badMemberLoad.initialRules[1] = {
      ruleId: 'C2',
      description: '成员负载',
      scope: ['S1'],
      operator: 'member_load_lte',
      params: { limit: 'two' },
    };
    expectRejected(badMemberLoad, [
      'initialRules[1].params 缺少参数 member',
      'initialRules[1].params.limit 必须是有限数值',
    ]);

    const badGte = cloneSample();
    badGte.initialRules[1] = {
      ruleId: 'C2',
      description: '阈值',
      scope: ['S1'],
      operator: 'gte',
      params: { value: '12' },
    };
    expectRejected(badGte, ['initialRules[1].params.value 必须是有限数值']);

    const badAndGte = cloneSample();
    badAndGte.initialRules[1] = {
      ruleId: 'C2',
      description: '与约束',
      scope: ['S1'],
      operator: 'and_gte',
      params: { minValues: [] },
    };
    expectRejected(badAndGte, ['initialRules[1].params.minValues 必须是对象']);

    const badSum = cloneSample();
    badSum.patchSequenceForQED[0] = {
      ruleId: 'P1',
      description: '求和',
      scope: ['S1'],
      operator: 'sum_lte',
      params: {},
    };
    expectRejected(badSum, ['patchSequenceForQED[0].params 缺少参数 rhs']);
  });

  it('荒谬度公式必须可解析且只引用已声明变量或内置指标', () => {
    const badSyntax = cloneSample();
    badSyntax.absurdityFormula = '10 * (maxLoad -';
    expectRejected(badSyntax, ['absurdityFormula 解析失败']);

    const unknownIdentifier = cloneSample();
    unknownIdentifier.absurdityFormula = '10 * ghost + maxLoad';
    expectRejected(unknownIdentifier, [
      'absurdityFormula 引用了未声明变量或未知标识符 "ghost"',
    ]);

    const emptyFormula = cloneSample();
    emptyFormula.absurdityFormula = '   ';
    expectRejected(emptyFormula, ['absurdityFormula 必须是非空字符串']);

    const declaredIdentifier = cloneSample();
    declaredIdentifier.variables = [
      { varId: 'score', domain: [1, 2, 3] },
    ];
    declaredIdentifier.absurdityFormula = '10 - score + maxLoad';
    declaredIdentifier.initialRules = [
      {
        ruleId: 'C1',
        description: 'score 至少 1',
        scope: ['score'],
        operator: 'gte',
        params: { value: 1 },
      },
    ];
    declaredIdentifier.patchSequenceForQED = [];
    declaredIdentifier.overConstraintForUNSAT = {
      ruleId: 'O1',
      description: 'score 至少 2',
      scope: ['score'],
      operator: 'gte',
      params: { value: 2 },
    };
    expect(validateCustomPresetObject(declaredIdentifier).ok).toBe(true);
  });

  it('只有变量没有规则、字段缺失、域过大均整体拒绝并给出具体提示', () => {
    const onlyVariables = { variables: cloneSample().variables };
    expectRejected(onlyVariables, [
      'initialRules 缺失或不是数组：至少需要一条规则',
      'patchSequenceForQED 必须是数组',
      'overConstraintForUNSAT 必须是单个规则对象',
      'absurdityFormula 必须是非空字符串',
      'absurdityThreshold 必须是有限数值',
    ]);

    const emptyInitialRules = cloneSample();
    emptyInitialRules.initialRules = [];
    expectRejected(emptyInitialRules, ['initialRules 不能为空：仅有变量无法判定']);

    const badThreshold = cloneSample();
    badThreshold.absurdityThreshold = '25';
    expectRejected(badThreshold, ['absurdityThreshold 必须是有限数值']);

    const tooLarge = cloneSample();
    tooLarge.variables = Array.from({ length: 15 }, (_, index) => ({
      varId: `V${index + 1}`,
      domain: ['A', 'B', 'C', 'D'],
    }));
    tooLarge.initialRules = [
      {
        ruleId: 'C1',
        description: 'V1 至少为 A',
        scope: ['V1'],
        operator: 'in',
        params: { values: ['A'] },
      },
    ];
    tooLarge.patchSequenceForQED = [];
    tooLarge.overConstraintForUNSAT = {
      ruleId: 'O1',
      description: 'V1 为 B',
      scope: ['V1'],
      operator: 'eq',
      params: { value: 'B' },
    };
    const errors = expectRejected(tooLarge, [
      '变量域组合规模过大',
      '4×4×4×4×4×4×4×4×4×4×4×4×4×4×4',
      `超过上限 ${MAX_DOMAIN_SEARCH_SPACE.toLocaleString('en-US')}`,
    ]);
    expect(errors.some((error) => error.includes('1,073,741,824'))).toBe(true);
  });

  it('任意一条规则不合法时整体拒绝，不返回部分导入结果', () => {
    const raw = cloneSample();
    raw.patchSequenceForQED[1].scope = ['NOPE'];
    const result = validateCustomPresetObject(raw);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((error) => error.includes('patchSequenceForQED[1].scope[0]'))).toBe(true);
    }
    expect('preset' in result).toBe(false);
  });
});

describe('自定义规则集三阶段判定', () => {
  it('初始规则 → COUNTEREXAMPLE_FOUND，叠加补丁 → QED_VERIFIED，叠加过度约束 → UNSAT_CONFLICT 与 MUS', () => {
    const preset = getSamplePreset();

    const stage1 = evaluatePreset(preset, preset.initialRules);
    expect(stage1.verdict).toBe('COUNTEREXAMPLE_FOUND');
    expect(stage1.satisfiable).toBe(true);
    expect(stage1.absurdityScore).toBe(60);
    expect(stage1.rulesEvaluated).toEqual(['C1', 'C2']);
    expect(stage1.counterexample).not.toBeNull();

    const patchedRules = [...preset.initialRules, ...preset.patchSequenceForQED];
    const stage2 = evaluatePreset(preset, patchedRules);
    expect(stage2.verdict).toBe('QED_VERIFIED');
    expect(stage2.satisfiable).toBe(true);
    expect(stage2.absurdityScore).toBe(15);
    expect(stage2.absurdityThreshold).toBe(25);
    expect(stage2.legalSolution).not.toBeNull();
    for (const rule of patchedRules) {
      expect(compileRule(rule, preset.variables).evaluate(stage2.legalSolution!)).toBe(true);
    }

    const unsatRules = [...patchedRules, preset.overConstraintForUNSAT];
    const stage3 = evaluatePreset(preset, unsatRules);
    expect(stage3.verdict).toBe('UNSAT_CONFLICT');
    expect(stage3.satisfiable).toBe(false);
    expect(stage3.musRuleIds).toEqual(['C1', 'O1']);

    for (const ruleId of stage3.musRuleIds) {
      const reduced = unsatRules.filter((rule) => rule.ruleId !== ruleId);
      const reducedResult = evaluatePreset(preset, reduced);
      expect(reducedResult.satisfiable, `删除 ${ruleId} 后应恢复可满足`).toBe(true);
      expect(reducedResult.verdict).not.toBe('UNSAT_CONFLICT');
    }
  });
});

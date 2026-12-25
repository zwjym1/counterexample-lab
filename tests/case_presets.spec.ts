import { describe, expect, it } from 'vitest';

import { validateCustomPresetObject } from '../src/core/customRuleSet';
import { evaluatePreset } from '../src/core/ruleEngine';
import type { PresetPayload } from '../src/types/counterexample';
import {
  CUSTOM_CHECKUP_BASES,
  SCENARIO_DISPLAY_NAMES,
  getCustomCheckupBase,
  listCustomCheckupBases,
} from '../src/ui/casePresets';
import { RULE_SCENARIOS } from '../src/ui/ruleBlocks';
import { computePressure, describeVerdict, isCaseSafe, RISK_METRIC_NOTE } from '../src/utils/verdictCopy';

const FORBIDDEN_ACRONYMS = /\b(QED|MUS|AST|CSP)\b/i;

describe('案卷与自定义体检底座', () => {
  it('分数恰等于阈值仍有反例，不得结案', () => {
    const preset = getCustomCheckupBase('schedule');
    preset.absurdityThreshold = evaluatePreset(preset, preset.initialRules).absurdityScore!;
    const result = evaluatePreset(preset, preset.initialRules);
    expect(result.verdict).toBe('COUNTEREXAMPLE_FOUND');
    expect(isCaseSafe(result)).toBe(false);
    expect(computePressure(result).tone).toBe('danger');
    expect(isCaseSafe({ ...result, verdict: 'QED_VERIFIED' })).toBe(false);
    expect(isCaseSafe({ ...result, satisfiable: false })).toBe(false);
    expect(isCaseSafe({ ...result, absurdityThreshold: preset.absurdityThreshold - 1 })).toBe(false);
  });

  it('三个场景均有干净的初始底座：保留基础实体与最少必要规则', () => {
    expect(Object.keys(CUSTOM_CHECKUP_BASES)).toEqual([...RULE_SCENARIOS]);
    for (const scenario of RULE_SCENARIOS) {
      const base = CUSTOM_CHECKUP_BASES[scenario];
      expect(base.variables.length).toBeGreaterThan(0);
      expect(base.initialRules).toHaveLength(1);
      expect(base.patchSequenceForQED).toEqual([]);
      expect(base.variables.map((variable) => variable.varId)).toEqual(
        getCustomCheckupBase(scenario).variables.map((variable) => variable.varId),
      );

      const validation = validateCustomPresetObject(base as unknown as Record<string, unknown>);
      expect(validation.ok, JSON.stringify(validation)).toBe(true);
    }
  });

  it('底座可直接参与三阶段判定，且不引入额外冲突', () => {
    for (const base of listCustomCheckupBases()) {
      const initial = evaluatePreset(base, base.initialRules);
      expect(['COUNTEREXAMPLE_FOUND', 'QED_VERIFIED']).toContain(initial.verdict);
      expect(initial.satisfiable).toBe(true);

      const withOver = [...base.initialRules, base.overConstraintForUNSAT];
      const over = evaluatePreset(base, withOver);
      expect(['COUNTEREXAMPLE_FOUND', 'QED_VERIFIED']).toContain(over.verdict);
      expect(over.satisfiable).toBe(true);
    }
  });

  it('风险分口径注明为本案自定义度量，结案文案突出本案目标下无反例', () => {
    expect(RISK_METRIC_NOTE).toBe('按本案设定规则与目标计算，非跨案可比的公平性评价');
    const preset = getCustomCheckupBase('schedule');
    const safePreset = { ...preset, absurdityThreshold: 1000 };
    const safe = evaluatePreset(safePreset, safePreset.initialRules);
    expect(isCaseSafe(safe)).toBe(true);
    const copy = describeVerdict(safe, undefined, false);
    expect(copy.detail).toContain('本案目标下无反例');
    expect(copy.detail).not.toContain('绝对无风险');
    const unsafe = evaluatePreset(preset, preset.initialRules);
    expect(describeVerdict(unsafe, 'R4', false).headline).toBe('钻空子成功！');
  });

  it('返回副本避免污染共享底座，所有展示文案不含专业缩写', () => {
    const first = getCustomCheckupBase('schedule');
    first.initialRules[0].description = '已修改';
    expect(CUSTOM_CHECKUP_BASES.schedule.initialRules[0].description).not.toBe('已修改');

    for (const scenario of RULE_SCENARIOS) {
      const preset: PresetPayload = CUSTOM_CHECKUP_BASES[scenario];
      expect(preset.name).not.toMatch(FORBIDDEN_ACRONYMS);
      expect(SCENARIO_DISPLAY_NAMES[scenario]).not.toMatch(FORBIDDEN_ACRONYMS);
      expect(JSON.stringify(preset.initialRules)).not.toMatch(FORBIDDEN_ACRONYMS);
      expect(JSON.stringify(preset.overConstraintForUNSAT)).not.toMatch(FORBIDDEN_ACRONYMS);
    }
  });
});

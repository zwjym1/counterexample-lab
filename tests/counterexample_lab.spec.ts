import { describe, expect, it } from 'vitest';
import { compileRule, evaluatePreset, loadPresetDataset } from '../src/core/ruleEngine';
import type { CompiledRule, PresetPayload } from '../src/types/counterexample';

const dataset = loadPresetDataset();

function getPresetOrThrow(presetId: string): PresetPayload {
  const preset = dataset.presets.find((item) => item.presetId === presetId);
  if (!preset) throw new Error(`测试预设缺失: ${presetId}`);
  return preset;
}

const preset1 = getPresetOrThrow('preset_1');
const preset2 = getPresetOrThrow('preset_2');
const preset3 = getPresetOrThrow('preset_3');

function assertRulesSatisfied(preset: PresetPayload, rules: CompiledRule[], assignment: Record<string, string | number>): void {
  for (const rule of rules) {
    const constraint = compileRule(rule, preset.variables);
    expect(constraint.evaluate(assignment), `规则 ${rule.ruleId} 应被合法解满足`).toBe(true);
  }
}

describe('Counterexample Lab Session 1 纯内核闭环', () => {
  it('1) 预设 1 初始规则在 <100ms 内攻破，verdict 为 COUNTEREXAMPLE_FOUND 且荒谬度为 70', () => {
    const result = evaluatePreset(preset1, preset1.initialRules);

    expect(result.solveMs).toBeLessThan(100);
    expect(result.verdict).toBe('COUNTEREXAMPLE_FOUND');
    expect(result.absurdityScore).toBe(70);
  });

  it('2) 预设 1 加入 R4-R6 补丁后触发 QED_VERIFIED 且存在合法排班解', () => {
    const rules = [...preset1.initialRules, ...preset1.patchSequenceForQED];
    const result = evaluatePreset(preset1, rules);

    expect(result.verdict).toBe('QED_VERIFIED');
    expect(result.satisfiable).toBe(true);
    expect(result.legalSolution).not.toBeNull();
    assertRulesSatisfied(preset1, rules, result.legalSolution!);
  });

  it('3) 预设 1 再加入 R7 后触发 UNSAT_CONFLICT 且 musRuleIds 精确等于 [R3, R5, R7]', () => {
    const rules = [...preset1.initialRules, ...preset1.patchSequenceForQED, preset1.overConstraintForUNSAT];
    const result = evaluatePreset(preset1, rules);

    expect(result.verdict).toBe('UNSAT_CONFLICT');
    expect(result.musRuleIds).toEqual(['R3', 'R5', 'R7']);
  });

  it('4) 预设 2 初始规则攻破反例精确等于 { gpa_x10: 25, papers: 0, vol_hrs: 300, penalty: 1 } 且荒谬度为 110', () => {
    const result = evaluatePreset(preset2, preset2.initialRules);

    expect(result.verdict).toBe('COUNTEREXAMPLE_FOUND');
    expect(result.counterexample).toEqual({ gpa_x10: 25, papers: 0, vol_hrs: 300, penalty: 1 });
    expect(result.absurdityScore).toBe(110);
  });

  it('5) 预设 2 加入 R3-R6 后精确 musRuleIds 等于 [R2, R6]', () => {
    const rules = [...preset2.initialRules, ...preset2.patchSequenceForQED, preset2.overConstraintForUNSAT];
    const result = evaluatePreset(preset2, rules);

    expect(result.verdict).toBe('UNSAT_CONFLICT');
    expect(result.musRuleIds).toEqual(['R2', 'R6']);
  });

  it('6) 预设 3 加入 R3-R6 后精确 musRuleIds 等于 [R2, R3, R5, R6]，且移除任意 1 条后恢复 SAT', () => {
    const rules = [...preset3.initialRules, ...preset3.patchSequenceForQED, preset3.overConstraintForUNSAT];
    const result = evaluatePreset(preset3, rules);

    expect(result.verdict).toBe('UNSAT_CONFLICT');
    expect(result.musRuleIds).toEqual(['R2', 'R3', 'R5', 'R6']);

    for (const musRuleId of result.musRuleIds) {
      const reducedRules = rules.filter((rule) => rule.ruleId !== musRuleId);
      const reducedResult = evaluatePreset(preset3, reducedRules);
      expect(reducedResult.satisfiable, `移除 ${musRuleId} 后应恢复 SAT`).toBe(true);
      expect(reducedResult.verdict).not.toBe('UNSAT_CONFLICT');
    }
  });
});

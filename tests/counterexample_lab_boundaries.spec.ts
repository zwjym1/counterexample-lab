import { describe, expect, it } from 'vitest';

import { compileRulesLocal } from '../src/ai/ruleCompiler';
import { extractMUS, solveCsp } from '../src/core/cspSolver';
import { compileRule, compileRules, evaluatePreset, loadPresetDataset } from '../src/core/ruleEngine';
import type {
  CompiledRule,
  DomainVariable,
  PresetPayload,
  RuleOperator,
} from '../src/types/counterexample';

const dataset = loadPresetDataset();

function presetOf(presetId: string): PresetPayload {
  const preset = dataset.presets.find((item) => item.presetId === presetId);
  if (!preset) throw new Error(`测试预设缺失: ${presetId}`);
  return preset;
}

const preset1 = presetOf('preset_1');
const preset2 = presetOf('preset_2');

const SHIFTS = ['D1', 'D2', 'D3', 'D4', 'D5'];

function makeRule(
  ruleId: string,
  operator: RuleOperator,
  scope: string[],
  params: Record<string, unknown> = {},
  isHardAxiom = false,
): CompiledRule {
  return {
    ruleId,
    description: `边界测试规则 ${ruleId}`,
    scope,
    operator,
    params,
    isHardAxiom,
  };
}

/** 验证返回的 MUS 子集本身不可满足，且从子集删除任一条即恢复可满足（极小性）。 */
function expectMusMinimalAsSubset(preset: PresetPayload, musRules: CompiledRule[]): void {
  expect(evaluatePreset(preset, musRules).verdict).toBe('UNSAT_CONFLICT');
  for (const rule of musRules) {
    const reduced = musRules.filter((item) => item.ruleId !== rule.ruleId);
    const result = evaluatePreset(preset, reduced);
    expect(result.satisfiable, `从 MUS 子集删除 ${rule.ruleId} 后应恢复 SAT`).toBe(true);
    expect(result.verdict).not.toBe('UNSAT_CONFLICT');
  }
}

describe('Counterexample Lab 边界与异常', () => {
  describe('规则集边界', () => {
    it('空规则集：三套预设均确定返回 COUNTEREXAMPLE_FOUND，重复调用一致', () => {
      const expectedScores: Record<string, number> = {
        preset_1: 70,
        preset_2: 125,
        preset_3: 122,
      };
      for (const preset of dataset.presets) {
        const first = evaluatePreset(preset, []);
        const second = evaluatePreset(preset, []);
        expect(first.verdict).toBe('COUNTEREXAMPLE_FOUND');
        expect(first.satisfiable).toBe(true);
        expect(first.absurdityScore).toBe(expectedScores[preset.presetId]);
        expect(first.musRuleIds).toEqual([]);
        expect(second.verdict).toBe(first.verdict);
        expect(second.absurdityScore).toBe(first.absurdityScore);
        expect(second.counterexample).toEqual(first.counterexample);
      }
    });

    it('只有硬公理：可满足时正常判定；硬公理互相矛盾时确定返回 UNSAT_CONFLICT', () => {
      const satisfiable = evaluatePreset(preset1, [
        makeRule('H1', 'in', ['D1'], { values: ['Alice', 'Bob'] }, true),
      ]);
      expect(satisfiable.verdict).toBe('COUNTEREXAMPLE_FOUND');
      expect(satisfiable.satisfiable).toBe(true);
      expect(satisfiable.absurdityScore).toBe(70);

      const contradictoryRules = [
        makeRule('H1', 'eq', ['D1'], { value: 'Alice' }, true),
        makeRule('H2', 'eq', ['D1'], { value: 'Bob' }, true),
      ];
      const first = evaluatePreset(preset1, contradictoryRules);
      const second = evaluatePreset(preset1, contradictoryRules);
      expect(first.verdict).toBe('UNSAT_CONFLICT');
      expect(first.satisfiable).toBe(false);
      // 内核 MUS 提取固定硬公理、只扫描软规则，因此硬公理冲突时软规则 MUS 为空
      expect(first.musRuleIds).toEqual([]);
      expect(second.verdict).toBe(first.verdict);
      expect(second.musRuleIds).toEqual(first.musRuleIds);
    });

    it('规则互相矛盾且未叠加补丁：UNSAT_CONFLICT 且 MUS 精确为冲突规则', () => {
      const rules = [
        ...preset1.initialRules,
        makeRule('C1', 'in', ['D1'], { values: ['Carol'] }),
      ];
      const result = evaluatePreset(preset1, rules);
      expect(result.verdict).toBe('UNSAT_CONFLICT');
      expect(result.satisfiable).toBe(false);
      expect(result.musRuleIds).toEqual(['R1', 'C1']);
      const musRules = rules.filter((rule) => result.musRuleIds.includes(rule.ruleId));
      expectMusMinimalAsSubset(preset1, musRules);
    });

    it('只有一条规则：三类结论均确定返回而非异常', () => {
      const sat = evaluatePreset(preset1, [
        makeRule('S1', 'in', ['D1'], { values: ['Alice', 'Bob'] }),
      ]);
      expect(sat.verdict).toBe('COUNTEREXAMPLE_FOUND');
      expect(sat.absurdityScore).toBe(70);

      const qedRule = makeRule('S1', 'min_load_gte', SHIFTS, { limit: 1 });
      const qed = evaluatePreset(preset1, [qedRule]);
      expect(qed.verdict).toBe('QED_VERIFIED');
      expect(qed.satisfiable).toBe(true);
      expect(qed.absurdityScore).toBe(15);
      expect(qed.legalSolution).not.toBeNull();
      expect(compileRule(qedRule, preset1.variables).evaluate(qed.legalSolution!)).toBe(true);

      const unsat = evaluatePreset(preset1, [
        makeRule('S1', 'max_load_lte', SHIFTS, { limit: 1 }),
      ]);
      expect(unsat.verdict).toBe('UNSAT_CONFLICT');
      expect(unsat.satisfiable).toBe(false);
      expect(unsat.musRuleIds).toEqual(['S1']);
    });
  });

  describe('自然语言输入异常', () => {
    it('空输入 / 纯分隔符：0 规则且明确给出空输入警告', () => {
      for (const text of ['', '   ', '\n；；。']) {
        const output = compileRulesLocal(text, preset1.variables, { ruleIdPrefix: 'N' });
        expect(output.rules).toEqual([]);
        expect(output.provider).toBe('local-regex-fallback');
        expect(output.fallbackUsed).toBe(true);
        expect(output.warnings).toContain('输入为空，未能编译任何规则');
      }
    });

    it('无法解析 / 与当前变量无关：0 规则并逐句告警，不生成无效规则', () => {
      const unparseable = compileRulesLocal('今天天气不错', preset1.variables, {
        ruleIdPrefix: 'N',
      });
      expect(unparseable.rules).toEqual([]);
      expect(unparseable.warnings).toEqual(['未识别的规则片段: 今天天气不错']);

      const unrelated = compileRulesLocal('GPA 必须 3.5', preset1.variables, {
        ruleIdPrefix: 'N',
      });
      expect(unrelated.rules).toEqual([]);
      expect(unrelated.warnings).toEqual(['未识别的规则片段: GPA 必须 3.5']);

      // 同一句在含 GPA 变量的预设 2 上正常生成规则，证明无关判断来自当前变量集
      const related = compileRulesLocal('GPA 必须 3.5', preset2.variables, {
        ruleIdPrefix: 'N',
      });
      expect(related.rules).toHaveLength(1);
      expect(related.rules[0]).toMatchObject({
        ruleId: 'N1',
        operator: 'gte',
        scope: ['gpa_x10'],
        params: { value: 35 },
      });
      expect(related.warnings).toEqual([]);
    });
  });

  describe('MUS 边界', () => {
    it('多条最小冲突核同时存在：只返回一个且 MUS 子集逐条删除后均恢复 SAT', () => {
      const rules = [
        makeRule('A1', 'eq', ['D1'], { value: 'Alice' }),
        makeRule('A2', 'eq', ['D1'], { value: 'Bob' }),
        makeRule('B1', 'eq', ['D2'], { value: 'Carol' }),
        makeRule('B2', 'eq', ['D2'], { value: 'Dave' }),
      ];
      const result = evaluatePreset(preset1, rules);
      expect(result.verdict).toBe('UNSAT_CONFLICT');
      expect(result.musRuleIds).toEqual(['B1', 'B2']);
      expect(new Set(result.musRuleIds).size).toBe(result.musRuleIds.length);

      const musRules = rules.filter((rule) => result.musRuleIds.includes(rule.ruleId));
      expectMusMinimalAsSubset(preset1, musRules);

      // 另一冲突核 A1/A2 仍在：删除返回 MUS 中的单条后，完整规则集仍不可满足
      for (const ruleId of result.musRuleIds) {
        const reducedAll = rules.filter((rule) => rule.ruleId !== ruleId);
        expect(evaluatePreset(preset1, reducedAll).satisfiable).toBe(false);
      }
    });

    it('自然语言生成两组独立冲突时只返回一个 MUS，且子集极小性成立', () => {
      const compiled = compileRulesLocal(
        'D1 必须由 Alice 值班；D1 必须由 Bob 值班；D2 必须由 Carol 值班；D2 必须由 Dave 值班',
        preset1.variables,
        { ruleIdPrefix: 'N', startRuleNumber: 1 },
      );
      expect(compiled.rules).toHaveLength(4);
      expect(compiled.warnings).toEqual([]);

      const rules = [...preset1.initialRules, ...compiled.rules];
      const result = evaluatePreset(preset1, rules);
      expect(result.verdict).toBe('UNSAT_CONFLICT');
      expect(result.musRuleIds).toEqual(['N3', 'N4']);
      const musRules = rules.filter((rule) => result.musRuleIds.includes(rule.ruleId));
      expectMusMinimalAsSubset(preset1, musRules);
    });
  });

  describe('规模与耗时', () => {
    it(
      '变量域 2x/3x 与变量数量 2x：求解与 MUS 提取耗时在可接受范围内',
      () => {
        const baseMembers = ['Alice', 'Bob', 'Carol', 'Dave'];
        const budgetRecords: Array<{ label: string; ms: number; budgetMs: number }> = [];

        // 变量域放大 2x / 3x（成员 8 / 12，5 个班次）
        for (const factor of [2, 3]) {
          const domain = [
            ...baseMembers,
            ...Array.from({ length: 4 * (factor - 1) }, (_, index) => `M${index + 1}`),
          ];
          const variables: DomainVariable[] = SHIFTS.map((varId) => ({ varId, domain: [...domain] }));
          const preset: PresetPayload = { ...preset1, presetId: `scale_domain_${factor}`, variables };
          const satRules = [
            makeRule('R1', 'in', ['D1'], { values: ['Alice', 'Bob'] }),
            makeRule('R2', 'member_load_lte', SHIFTS, { member: 'Alice', limit: 3 }),
            makeRule('R3', 'neq', ['D5'], { value: 'Alice' }),
          ];

          const satStart = performance.now();
          const satResult = evaluatePreset(preset, satRules);
          const satMs = performance.now() - satStart;
          expect(satResult.verdict).toBe('COUNTEREXAMPLE_FOUND');
          console.log(`[scale] domain ${factor}x SAT ${domain.length}^5: ${satMs.toFixed(2)}ms`);
          budgetRecords.push({
            label: `domain-${factor}x-sat`,
            ms: satMs,
            budgetMs: factor === 2 ? 1000 : 1500,
          });

          const unsatRules = [
            ...satRules,
            makeRule('R4', 'min_load_gte', SHIFTS, { limit: 1 }),
            makeRule('R5', 'max_load_lte', SHIFTS, { limit: 2 }),
          ];
          const unsatStart = performance.now();
          const unsatResult = evaluatePreset(preset, unsatRules);
          const unsatMs = performance.now() - unsatStart;
          expect(unsatResult.verdict).toBe('UNSAT_CONFLICT');
          expect(unsatResult.musRuleIds).toEqual(['R4']);
          console.log(`[scale] domain ${factor}x UNSAT+MUS: ${unsatMs.toFixed(2)}ms`);

          // 拆分求解与 MUS 提取耗时
          const hardConstraints = compileRules([], variables);
          const softConstraints = compileRules(unsatRules, variables);
          const solveStart = performance.now();
          const solved = solveCsp({
            variables,
            constraints: [...hardConstraints, ...softConstraints],
          });
          const solveMs = performance.now() - solveStart;
          const musStart = performance.now();
          const mus = extractMUS({ variables, hardConstraints, softConstraints });
          const musMs = performance.now() - musStart;
          expect(solved).toBeNull();
          expect(mus.musIds).toEqual(['R4']);
          console.log(
            `[scale] domain ${factor}x solve=${solveMs.toFixed(2)}ms mus=${musMs.toFixed(2)}ms`,
          );
          budgetRecords.push({
            label: `domain-${factor}x-solve`,
            ms: solveMs,
            budgetMs: factor === 2 ? 1000 : 1500,
          });
          budgetRecords.push({
            label: `domain-${factor}x-mus`,
            ms: musMs,
            budgetMs: factor === 2 ? 1000 : 2000,
          });
        }

        // 变量数量放大 2x（10 个班次，4 名成员）
        const varCount = 10;
        const variables: DomainVariable[] = Array.from({ length: varCount }, (_, index) => ({
          varId: `D${index + 1}`,
          domain: [...baseMembers],
        }));
        const scope = variables.map((item) => item.varId);
        const preset: PresetPayload = { ...preset1, presetId: 'scale_vars_2', variables };
        const satRules = [
          makeRule('R1', 'in', ['D1'], { values: ['Alice', 'Bob'] }),
          makeRule('R2', 'member_load_lte', scope, { member: 'Alice', limit: 3 }),
          makeRule('R3', 'neq', [scope[scope.length - 1]], { value: 'Alice' }),
        ];
        const satStart = performance.now();
        const satResult = evaluatePreset(preset, satRules);
        const satMs = performance.now() - satStart;
        expect(satResult.verdict).toBe('COUNTEREXAMPLE_FOUND');
        console.log(`[scale] vars 2x SAT 4^${varCount}: ${satMs.toFixed(2)}ms`);
        expect(satMs).toBeLessThan(5000);

        const unsatRules = [
          ...satRules,
          makeRule('R4', 'min_load_gte', scope, { limit: 4 }),
          makeRule('R5', 'max_load_lte', scope, { limit: 5 }),
        ];
        const unsatStart = performance.now();
        const unsatResult = evaluatePreset(preset, unsatRules);
        const unsatMs = performance.now() - unsatStart;
        expect(unsatResult.verdict).toBe('UNSAT_CONFLICT');
        expect(unsatResult.musRuleIds).toEqual(['R4']);
        console.log(`[scale] vars 2x UNSAT+MUS: ${unsatMs.toFixed(2)}ms`);
        expect(unsatMs).toBeLessThan(8000);

        for (const record of budgetRecords) {
          expect(record.ms, `${record.label} 耗时 ${record.ms.toFixed(2)}ms 超过预算`).toBeLessThan(
            record.budgetMs,
          );
        }
      },
      30_000,
    );
  });
});

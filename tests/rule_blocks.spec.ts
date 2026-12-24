import { describe, expect, it } from 'vitest';

import { compileRulesLocal } from '../src/ai/ruleCompiler';
import { validateCustomPresetObject } from '../src/core/customRuleSet';
import { compileRule, evaluatePreset } from '../src/core/ruleEngine';
import type { CompiledRule, DomainValue, PresetPayload } from '../src/types/counterexample';
import {
  RULE_SCENARIOS,
  defaultBlockValues,
  getRuleBlock,
  listRuleBlocks,
  ruleBlocks,
  scenarioBaseVariables,
  type BlockSlot,
  type BlockValues,
  type RuleBlock,
  type RuleScenario,
} from '../src/ui/ruleBlocks';

const FORBIDDEN_ACRONYMS = /\b(QED|MUS|AST|CSP)\b/i;

function slotsOf(block: RuleBlock): BlockSlot[] {
  return block.segments.filter((segment): segment is BlockSlot => typeof segment !== 'string');
}

function candidatesOf(slot: BlockSlot): DomainValue[] {
  if (slot.type === 'number') {
    return [...new Set([slot.min, slot.max, slot.default])];
  }
  return slot.options.map((option) => option.value);
}

function valueCombinations(block: RuleBlock): BlockValues[] {
  let combos: BlockValues[] = [{}];
  for (const slot of slotsOf(block)) {
    const next: BlockValues[] = [];
    for (const combo of combos) {
      for (const candidate of candidatesOf(slot)) {
        next.push({ ...combo, [slot.key]: candidate });
      }
    }
    combos = next;
  }
  return combos;
}

function compileBlock(block: RuleBlock, values: BlockValues): CompiledRule {
  const variables = scenarioBaseVariables(block.scenario);
  const dsl = block.toDsl(values);
  if (typeof dsl === 'string') {
    const compiled = compileRulesLocal(dsl, variables, { ruleIdPrefix: 'B', startRuleNumber: 1 });
    expect(compiled.warnings, `积木 ${block.id} 的文本未能被解析: ${dsl}`).toEqual([]);
    expect(compiled.rules, `积木 ${block.id} 应编译出且仅编译出一条规则: ${dsl}`).toHaveLength(1);
    return compiled.rules[0];
  }
  return dsl;
}

function presetWithRule(block: RuleBlock, rule: CompiledRule): PresetPayload {
  return {
    presetId: `block_${block.id}`,
    name: block.title,
    variables: scenarioBaseVariables(block.scenario),
    absurdityFormula: 'maxLoad',
    absurdityThreshold: 20,
    initialRules: [rule],
    patchSequenceForQED: [],
    overConstraintForUNSAT: { ...rule, ruleId: `${rule.ruleId}__over` },
  };
}

describe('规矩积木定义与编译器', () => {
  it('三个场景均至少提供 5 条积木，ID 唯一且槽位定义合法', () => {
    for (const scenario of RULE_SCENARIOS) {
      expect(listRuleBlocks(scenario).length).toBeGreaterThanOrEqual(5);
    }
    expect(new Set(ruleBlocks.map((block) => block.id)).size).toBe(ruleBlocks.length);
    expect(getRuleBlock('schedule.max_load')?.scenario).toBe('schedule');

    for (const block of ruleBlocks) {
      const slotKeys = slotsOf(block).map((slot) => slot.key);
      expect(new Set(slotKeys).size).toBe(slotKeys.length);
      for (const slot of slotsOf(block)) {
        if (slot.type === 'number') {
          expect(slot.min).toBeLessThanOrEqual(slot.default);
          expect(slot.default).toBeLessThanOrEqual(slot.max);
          expect(slot.min).toBeLessThan(slot.max);
        } else {
          expect(slot.options.length).toBeGreaterThan(0);
          expect(slot.options.some((option) => option.value === slot.default)).toBe(true);
        }
      }
      const defaults = defaultBlockValues(block);
      expect(Object.keys(defaults).sort()).toEqual([...slotKeys].sort());
    }
  });

  it('所有积木在默认值与槽位边界组合下均可被现有 DSL 编译、校验并求解，且结果确定', () => {
    for (const block of ruleBlocks) {
      const variables = scenarioBaseVariables(block.scenario);
      for (const values of valueCombinations(block)) {
        const first = block.toDsl(values);
        const second = block.toDsl(values);
        expect(second).toEqual(first);

        const firstClause = block.toPlainClause(values);
        const secondClause = block.toPlainClause(values);
        expect(secondClause).toBe(firstClause);
        expect(firstClause.trim().length).toBeGreaterThan(0);
        expect(firstClause.trim().endsWith('。')).toBe(true);
        expect(firstClause).not.toMatch(FORBIDDEN_ACRONYMS);
        if (typeof first === 'string') {
          expect(first).not.toMatch(FORBIDDEN_ACRONYMS);
        }

        const rule = compileBlock(block, values);
        expect(rule.scope.length).toBeGreaterThan(0);
        expect(variables.some((variable) => variable.varId === rule.scope[0])).toBe(true);

        const validation = validateCustomPresetObject(presetWithRule(block, rule));
        expect(validation.ok, `积木 ${block.id} 生成的规则未通过校验: ${JSON.stringify(validation)}`).toBe(true);

        const assignment = Object.fromEntries(
          variables.map((variable) => [variable.varId, variable.domain[0]]),
        );
        expect(() => compileRule(rule, variables).evaluate(assignment)).not.toThrow();

        const result = evaluatePreset(presetWithRule(block, rule), [rule]);
        expect(['COUNTEREXAMPLE_FOUND', 'QED_VERIFIED', 'UNSAT_CONFLICT']).toContain(result.verdict);
        expect(result.satisfiable === false || result.satisfiable === true).toBe(true);
      }
    }
  });

  it('排班积木转换为现有算子语义（负载、连班、限定、排除、时段禁排）', () => {
    const compile = (id: string, values: BlockValues) => compileBlock(getRuleBlock(id)!, values);

    const maxLoad = compile('schedule.max_load', { limit: 2 });
    expect(maxLoad).toMatchObject({
      operator: 'max_load_lte',
      scope: ['D1', 'D2', 'D3', 'D4', 'D5'],
      params: { limit: 2 },
    });

    const minLoad = compile('schedule.min_load', { limit: 1 });
    expect(minLoad).toMatchObject({
      operator: 'min_load_gte',
      scope: ['D1', 'D2', 'D3', 'D4', 'D5'],
      params: { limit: 1 },
    });

    const noConsecutive = compile('schedule.no_consecutive', {});
    expect(noConsecutive.operator).toBe('no_consecutive');
    expect(noConsecutive.params).toEqual({});

    const memberCap = compile('schedule.member_cap', { member: 'Bob', limit: 4 });
    expect(memberCap).toMatchObject({
      operator: 'member_load_lte',
      scope: ['D1', 'D2', 'D3', 'D4', 'D5'],
      params: { member: 'Bob', limit: 4 },
    });

    const shiftOnly = compile('schedule.shift_only', { shift: 'D2', member: 'Carol' });
    expect(shiftOnly).toMatchObject({
      operator: 'in',
      scope: ['D2'],
      params: { values: ['Carol'] },
    });

    const shiftBan = compile('schedule.shift_ban', { shift: 'D5', member: 'Alice' });
    expect(shiftBan).toMatchObject({
      operator: 'neq',
      scope: ['D5'],
      params: { value: 'Alice' },
    });

    const absence = compile('schedule.absence', { member: 'Dave' });
    expect(absence).toMatchObject({
      operator: 'none_eq',
      scope: ['D1', 'D2', 'D3', 'D4'],
      params: { value: 'Dave' },
    });
  });

  it('奖学金与学分积木覆盖阈值、清零、线性与求和算子', () => {
    const compile = (id: string, values: BlockValues) => compileBlock(getRuleBlock(id)!, values);

    expect(compile('scholarship.gpa_min', { gpa: 3.5 })).toMatchObject({
      operator: 'gte',
      scope: ['gpa_x10'],
      params: { value: 35 },
    });
    expect(compile('scholarship.no_penalty', {})).toMatchObject({
      operator: 'eq',
      scope: ['penalty'],
      params: { value: 0 },
    });
    expect(compile('scholarship.papers_min', { papers: 1 })).toMatchObject({
      operator: 'gte',
      scope: ['papers'],
      params: { value: 1 },
    });
    expect(compile('scholarship.vol_min', { hours: 100 })).toMatchObject({
      operator: 'gte',
      scope: ['vol_hrs'],
      params: { value: 100 },
    });
    expect(compile('scholarship.papers_max', { papers: 3 })).toMatchObject({
      operator: 'lte',
      scope: ['papers'],
      params: { value: 3 },
    });
    expect(compile('scholarship.score_line', { score: 80 })).toMatchObject({
      operator: 'linear_gte',
      scope: ['gpa_x10', 'papers', 'vol_hrs'],
      params: { weights: { gpa_x10: 1.5, papers: 10, vol_hrs: 0.15 }, rhs: 80 },
    });
    expect(compile('scholarship.effort_cap', { hours: 300 })).toMatchObject({
      operator: 'linear_lte',
      scope: ['papers', 'vol_hrs'],
      params: { weights: { papers: 80, vol_hrs: 1 }, rhs: 300 },
    });

    expect(compile('credits.total_min', { total: 20 })).toMatchObject({
      operator: 'sum_gte',
      scope: ['core', 'elective', 'lab'],
      params: { rhs: 20 },
    });
    expect(compile('credits.total_max', { total: 26 })).toMatchObject({
      operator: 'sum_lte',
      scope: ['core', 'elective', 'lab'],
      params: { rhs: 26 },
    });
    expect(compile('credits.core_min', { credits: 12 })).toMatchObject({
      operator: 'gte',
      scope: ['core'],
      params: { value: 12 },
    });
    expect(compile('credits.lab_min', { credits: 4 })).toMatchObject({
      operator: 'gte',
      scope: ['lab'],
      params: { value: 4 },
    });
    expect(compile('credits.elective_min', { credits: 12 })).toMatchObject({
      operator: 'gte',
      scope: ['elective'],
      params: { value: 12 },
    });
    expect(compile('credits.core_max', { credits: 16 })).toMatchObject({
      operator: 'lte',
      scope: ['core'],
      params: { value: 16 },
    });
    expect(compile('credits.capstone', {})).toMatchObject({
      operator: 'eq',
      scope: ['capstone'],
      params: { value: 1 },
    });
  });

  it('人话条款符合公告口径，缺失槽位使用默认值、越界值被夹紧且未知选项回退默认', () => {
    const maxLoad = getRuleBlock('schedule.max_load')!;
    expect(maxLoad.toPlainClause({})).toBe('每人每周值班次数不得超过 2 次。');
    expect(maxLoad.toDsl({ limit: 99 })).toBe('每人最多值班 5 次');
    expect(maxLoad.toDsl({ limit: -3 })).toBe('每人最多值班 1 次');
    expect(maxLoad.toPlainClause({ limit: '3' })).toBe('每人每周值班次数不得超过 3 次。');

    const gpa = getRuleBlock('scholarship.gpa_min')!;
    expect(gpa.toDsl({})).toBe('绩点必须不低于 3.5');
    expect(gpa.toPlainClause({})).toBe('学生学业成绩绩点不得低于 3.5。');
    expect(gpa.toDsl({ gpa: 4.9 })).toBe('绩点必须不低于 4');
    expect(gpa.toDsl({ gpa: 1 })).toBe('绩点必须不低于 2');

    const memberCap = getRuleBlock('schedule.member_cap')!;
    expect(memberCap.toDsl({ member: 'Nobody', limit: 3 })).toBe('Alice 最多值班 3 次');

    const shiftOnly = getRuleBlock('schedule.shift_only')!;
    expect(shiftOnly.toPlainClause({ shift: 'D3', member: 'Carol' })).toBe('第三班只能由 Carol 值班。');

    const noPenalty = getRuleBlock('scholarship.no_penalty')!;
    expect(noPenalty.toPlainClause({})).toBe('参评学年内不得存在任何处分记录。');

    const capstone = getRuleBlock('credits.capstone')!;
    expect(capstone.toPlainClause({})).toBe('学生必须完成毕业设计方可毕业。');
  });

  it('场景变量底座覆盖三套案卷的基础实体且不包含专业缩写', () => {
    const expectations: Record<RuleScenario, string[]> = {
      schedule: ['D1', 'D2', 'D3', 'D4', 'D5'],
      scholarship: ['gpa_x10', 'papers', 'vol_hrs', 'penalty'],
      credits: ['core', 'elective', 'lab', 'capstone'],
    };
    for (const scenario of RULE_SCENARIOS) {
      const variables = scenarioBaseVariables(scenario);
      expect(variables.map((variable) => variable.varId)).toEqual(expectations[scenario]);
      expect(JSON.stringify(variables)).not.toMatch(FORBIDDEN_ACRONYMS);
    }
  });
});

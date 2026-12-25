import { describe, expect, it } from 'vitest';

import { loadPresetDataset } from '../src/core/ruleEngine';
import type { CompiledRule, PresetPayload } from '../src/types/counterexample';
import {
  PolicyExporter,
  createPolicyExporter,
  exportPolicyMarkdown,
  toPlainRuleText,
} from '../src/ui/policyExporter';

const FORBIDDEN_ACRONYMS = /\b(QED|MUS|AST|CSP)\b/i;

const dataset = loadPresetDataset();

function presetOf(presetId: string): PresetPayload {
  const preset = dataset.presets.find((item) => item.presetId === presetId);
  if (!preset) throw new Error(`测试预设缺失: ${presetId}`);
  return preset;
}

function customRule(
  ruleId: string,
  description: string,
  operator: CompiledRule['operator'] = 'gte',
  scope: string[] = ['core'],
  params: Record<string, unknown> = { value: 12 },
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

describe('防杠精版规章正文生成器', () => {
  it('区分初始条款、已拍入补丁与已撕除冲突条款，并剥离内部前缀', () => {
    const preset = presetOf('preset_1');
    const activeRules = [...preset.initialRules, ...preset.patchSequenceForQED];
    const exporter = new PolicyExporter({
      scenarioName: '社团/实验室排班规则',
      activeRules,
      tornRules: [preset.overConstraintForUNSAT],
      verdict: 'QED_VERIFIED',
      absurdityScore: 10,
      absurdityThreshold: 20,
    });

    expect(exporter.clauses).toHaveLength(7);
    expect(exporter.clauses.map((clause) => clause.ruleId)).toEqual([
      'R1',
      'R2',
      'R3',
      'R4',
      'R5',
      'R6',
      'R7',
    ]);
    expect(exporter.clauses.map((clause) => clause.kind)).toEqual([
      'initial',
      'initial',
      'initial',
      'patch',
      'patch',
      'patch',
      'torn',
    ]);
    expect(exporter.clauses[3].text).toBe('每位成员最多值班 2 次');
    expect(exporter.clauses[6].text).not.toContain('过度约束');
    expect(exporter.clauses.every((clause) => !FORBIDDEN_ACRONYMS.test(clause.text))).toBe(true);

    const markdown = exporter.exportMarkdownText();
    expect(markdown).toContain('《社团/实验室排班规则》');
    expect(markdown).toContain('1. ');
    expect(markdown).toContain('6. 严禁同一人连续两班值守');
    expect(markdown).not.toContain('7. ');
    expect(markdown).not.toContain('出差');
    expect(markdown).not.toContain('补丁1');
    expect(markdown).toContain(
      '已通过 Counterexample Lab 反例压测，原始风险分 10，反例阈值 20（含），无逻辑冲突',
    );
    expect(markdown).not.toMatch(FORBIDDEN_ACRONYMS);
  });

  it('未提供初始/补丁 ID 时按描述前缀归类，显式 ID 映射优先', () => {
    const rules = [
      customRule('A1', '核心课学分不得少于 12 学分'),
      customRule('A2', '补丁1: 实验课学分不得少于 4 学分', 'gte', ['lab'], { value: 4 }),
      customRule('A3', '通识选修课学分不得少于 12 学分', 'gte', ['elective'], { value: 12 }),
    ];
    const byPrefix = new PolicyExporter({
      scenarioName: '毕业学分与选课规则',
      activeRules: rules,
      absurdityScore: 22,
      absurdityThreshold: 30,
    });
    expect(byPrefix.clauses.map((clause) => clause.kind)).toEqual(['initial', 'patch', 'initial']);
    expect(byPrefix.clauses[1].text).toBe('实验课学分不得少于 4 学分');

    const byIds = new PolicyExporter({
      scenarioName: '毕业学分与选课规则',
      activeRules: rules,
      initialRuleIds: ['A1'],
      patchRuleIds: ['A2', 'A3'],
      absurdityScore: 22,
      absurdityThreshold: 30,
    });
    expect(byIds.clauses.map((clause) => clause.kind)).toEqual(['initial', 'patch', 'patch']);
  });

  it('已撕除冲突条款不进入公告正文，同 ID 活跃规则会被归入撕除列表', () => {
    const torn = customRule('X1', '第 5 班不能由 Alice 值班', 'neq', ['D5'], { value: 'Alice' });
    const activeSameId = customRule('X1', '旧版冲突条款', 'neq', ['D5'], { value: 'Bob' });
    const active = [
      customRule('X2', '每人最多值班 2 次', 'max_load_lte', ['D1', 'D2', 'D3', 'D4', 'D5'], { limit: 2 }),
      activeSameId,
    ];
    const exporter = createPolicyExporter({
      scenarioName: '社团排班',
      activeRules: active,
      tornRules: [torn],
      absurdityScore: 5,
      absurdityThreshold: 20,
    });

    expect(exporter.clauses.map((clause) => [clause.ruleId, clause.kind])).toEqual([
      ['X2', 'initial'],
      ['X1', 'torn'],
    ]);
    const markdown = exportPolicyMarkdown({
      scenarioName: '社团排班',
      activeRules: active,
      tornRules: [torn],
      absurdityScore: 5,
      absurdityThreshold: 20,
    });
    expect(markdown).toContain('每人最多值班 2 次');
    expect(markdown).not.toContain('旧版冲突条款');
    expect(markdown).not.toContain('Alice');
    expect(markdown).toContain('原始风险分 5');
    expect(markdown).not.toContain('已通过');
  });

  it('术语转写延续人话口径，不含专业缩写与原始符号', () => {
    const plain = toPlainRuleText('补丁1: GPA 必须 >= 3.5');
    expect(plain).toContain('绩点');
    expect(plain).toContain('不低于 3.5');
    expect(plain).not.toContain('补丁');
    expect(plain).not.toMatch(/GPA|>=/);

    const mixed = toPlainRuleText('QED MUS AST CSP papers*80 + vol_hrs <= 300');
    expect(mixed).not.toMatch(FORBIDDEN_ACRONYMS);
    expect(mixed).not.toMatch(/\bpapers\b|\bvol_hrs\b|<=|\*/);
    expect(mixed).toContain('验证通过');
    expect(mixed).toContain('冲突规则');
    expect(mixed).toContain('规则结构');
    expect(mixed).toContain('规则检查');
    expect(mixed).toContain('论文篇数');
    expect(mixed).toContain('志愿时长');
    expect(mixed).toContain('不超过');
  });

  it('有撕除记录时输出「已废止条款」节，含条号、人话条款与废止理由', () => {
    const preset = presetOf('preset_1');
    const activeRules = [...preset.initialRules, ...preset.patchSequenceForQED];
    const torn = preset.overConstraintForUNSAT;
    const reason = '与第 R5、R7 条构成逻辑冲突，经反例压测无解后废止';
    const markdown = exportPolicyMarkdown({
      scenarioName: '社团/实验室排班规则',
      activeRules,
      tornRules: [torn],
      tornReasons: { [torn.ruleId]: reason },
      verdict: 'QED_VERIFIED',
      absurdityScore: 10,
      absurdityThreshold: 20,
    });

    expect(markdown).toContain('已废止条款');
    expect(markdown).toContain(`- 第 ${torn.ruleId} 条：${toPlainRuleText(torn.description)}`);
    expect(markdown).toContain(`  废止理由：${reason}`);
    expect(markdown).toContain('6. 严禁同一人连续两班值守');
    expect(markdown).not.toContain('7. ');
    expect(markdown).toContain(
      '已通过 Counterexample Lab 反例压测，原始风险分 10，反例阈值 20（含），无逻辑冲突',
    );
    expect(markdown.indexOf('已废止条款')).toBeLessThan(markdown.indexOf('已通过 Counterexample Lab'));
  });

  it('无撕除记录时不输出「已废止条款」空标题', () => {
    const preset = presetOf('preset_1');
    const activeRules = [...preset.initialRules, ...preset.patchSequenceForQED];
    for (const markdown of [
      exportPolicyMarkdown({
        scenarioName: '社团/实验室排班规则',
        activeRules,
        absurdityScore: 10,
        absurdityThreshold: 20,
      }),
      exportPolicyMarkdown({
        scenarioName: '社团/实验室排班规则',
        activeRules,
        tornRules: [],
        tornReasons: {},
        absurdityScore: 10,
        absurdityThreshold: 20,
      }),
    ]) {
      expect(markdown).not.toContain('已废止条款');
      expect(markdown).not.toContain('废止理由');
    }
  });

  it('原始风险分不截断，压线和无解不通过，标题可覆盖', () => {
    const base = {
      scenarioName: '奖学金评优规则',
      activeRules: [customRule('R1', '绩点不得低于 2.0')],
      absurdityThreshold: 25,
    };
    for (const score of [120, -5, 15.6]) {
      expect(exportPolicyMarkdown({ ...base, absurdityScore: score })).toContain(`原始风险分 ${score}`);
    }
    const boundary = { ...base, absurdityScore: 25 };
    expect(exportPolicyMarkdown({ ...boundary, verdict: 'COUNTEREXAMPLE_FOUND' })).toContain('仍有漏洞');
    expect(exportPolicyMarkdown({ ...boundary, verdict: 'QED_VERIFIED' })).not.toContain('已通过');
    expect(exportPolicyMarkdown({ ...base, absurdityScore: null, verdict: 'UNSAT_CONFLICT' })).toContain('无法评分');
    expect(
      new PolicyExporter({ ...base, absurdityScore: 15, title: '2026 年奖学金评选办法' }).exportMarkdownText(),
    ).toContain('《2026 年奖学金评选办法》');
  });
});

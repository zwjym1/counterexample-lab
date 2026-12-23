// 保存为 scripts/generate_counterexample_lab_presets.mjs 并执行: node scripts/generate_counterexample_lab_presets.mjs
import fs from 'node:fs';
import path from 'node:path';

const rule = (ruleId, description, scope, operator, params = {}, isHardAxiom = false) => ({
  ruleId,
  description,
  scope,
  operator,
  params,
  isHardAxiom,
});

const SHIFTS = ['D1', 'D2', 'D3', 'D4', 'D5'];
const MEMBERS = ['Alice', 'Bob', 'Carol', 'Dave'];

const payload = {
  project: 'counterexample_lab',
  kernel: 'kernel_b',
  presets: [
    {
      presetId: 'preset_1',
      name: '社团/实验室排班规则',
      variables: SHIFTS.map((varId) => ({ varId, domain: [...MEMBERS] })),
      absurdityFormula: '10 * (maxLoad - minLoad) + 5 * (maxConsecutive - 1)',
      absurdityThreshold: 20.0,
      initialRules: [
        rule('R1', 'D1 必须由资深成员 (Alice 或 Bob) 值班', ['D1'], 'in', { values: ['Alice', 'Bob'] }),
        rule('R2', 'Alice 最多值班 3 次', SHIFTS, 'member_load_lte', { member: 'Alice', limit: 3 }),
        rule('R3', 'D5 不能由 Alice 值班', ['D5'], 'neq', { value: 'Alice' }),
      ],
      patchSequenceForQED: [
        rule('R4', '补丁1: 每位成员最多值班 2 次', SHIFTS, 'max_load_lte', { limit: 2 }),
        rule('R5', '补丁2: 每位成员至少值班 1 次', SHIFTS, 'min_load_gte', { limit: 1 }),
        rule('R6', '补丁3: 严禁同一人连续两班值守', SHIFTS, 'no_consecutive', {}),
      ],
      overConstraintForUNSAT: rule('R7', '过度约束: D1-D4 期间 Alice 出差不可值班', ['D1', 'D2', 'D3', 'D4'], 'none_eq', { value: 'Alice' }),
    },
    {
      presetId: 'preset_2',
      name: '奖学金评优规则',
      variables: [
        { varId: 'gpa_x10', domain: [20, 25, 30, 35, 38, 40] },
        { varId: 'papers', domain: [0, 1, 2, 3] },
        { varId: 'vol_hrs', domain: [0, 50, 100, 200, 300] },
        { varId: 'penalty', domain: [0, 1] },
      ],
      absurdityFormula: '3 * (40 - gpa_x10) + 50 * penalty + (papers == 0 ? 15 : 0)',
      absurdityThreshold: 25.0,
      initialRules: [
        rule('R1', '综合加权分 >= 80 即可获一等奖学金 (gpa_x10*1.5 + papers*10 + vol_hrs*0.15 >= 80)', ['gpa_x10', 'papers', 'vol_hrs'], 'linear_gte', { weights: { gpa_x10: 1.5, papers: 10.0, vol_hrs: 0.15 }, rhs: 80.0 }),
        rule('R2', '学生时间精力物理上限: papers*80 + vol_hrs <= 300', ['papers', 'vol_hrs'], 'linear_lte', { weights: { papers: 80.0, vol_hrs: 1.0 }, rhs: 300.0 }),
      ],
      patchSequenceForQED: [
        rule('R3', '补丁1: GPA 必须 >= 3.5', ['gpa_x10'], 'gte', { value: 35 }),
        rule('R4', '补丁2: 严禁存在处分记录 (penalty == 0)', ['penalty'], 'eq', { value: 0 }),
        rule('R5', '补丁3: 至少发表 1 篇科研成果 (papers >= 1)', ['papers'], 'gte', { value: 1 }),
      ],
      overConstraintForUNSAT: rule('R6', '过度约束: 必须同时满足 papers >= 3 且志愿时长 >= 100h', ['papers', 'vol_hrs'], 'and_gte', { minValues: { papers: 3, vol_hrs: 100 } }),
    },
    {
      presetId: 'preset_3',
      name: '毕业学分与选课规则',
      variables: [
        { varId: 'core', domain: [0, 4, 8, 12, 16] },
        { varId: 'elective', domain: [0, 4, 8, 12, 16] },
        { varId: 'lab', domain: [0, 2, 4, 6] },
        { varId: 'capstone', domain: [0, 1] },
      ],
      absurdityFormula: '4 * (16 - core) + 40 * (1 - capstone) + 3 * (6 - lab)',
      absurdityThreshold: 30.0,
      initialRules: [
        rule('R1', '总学分 >= 20 即可毕业', ['core', 'elective', 'lab'], 'sum_gte', { rhs: 20 }),
        rule('R2', '每学期修读上限: core + elective + lab <= 26', ['core', 'elective', 'lab'], 'sum_lte', { rhs: 26 }),
      ],
      patchSequenceForQED: [
        rule('R3', '补丁1: 核心课学分 >= 12', ['core'], 'gte', { value: 12 }),
        rule('R4', '补丁2: 必须完成毕业设计 (capstone == 1)', ['capstone'], 'eq', { value: 1 }),
        rule('R5', '补丁3: 实验学分 >= 4', ['lab'], 'gte', { value: 4 }),
      ],
      overConstraintForUNSAT: rule('R6', '过度约束: 通识选修课学分必须 >= 12', ['elective'], 'gte', { value: 12 }),
    },
  ],
};

fs.mkdirSync('data', { recursive: true });
fs.writeFileSync(path.join('data', 'counterexample_lab_presets_payload.json'), JSON.stringify(payload, null, 2), 'utf-8');
console.log('Generated data/counterexample_lab_presets_payload.json successfully.');

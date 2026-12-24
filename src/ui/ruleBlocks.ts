import type {
  CompiledRule,
  DomainValue,
  DomainVariable,
  RuleOperator,
} from '../types/counterexample';
import type { SceneKind } from '../scene/scenarioConfig';

export type RuleScenario = SceneKind;

export interface NumberSlot {
  type: 'number';
  key: string;
  min: number;
  max: number;
  default: number;
  step?: number;
}

export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectSlot {
  type: 'select';
  key: string;
  options: SelectOption[];
  default: string;
}

export type BlockSlot = NumberSlot | SelectSlot;
export type BlockSegment = string | BlockSlot;
export type BlockValues = Record<string, DomainValue>;
export type RuleDsl = string | CompiledRule;

export interface RuleBlock {
  id: string;
  scenario: RuleScenario;
  title: string;
  segments: BlockSegment[];
  toDsl(values: BlockValues): RuleDsl;
  toPlainClause(values: BlockValues): string;
}

export const SCHEDULE_SHIFT_IDS = ['D1', 'D2', 'D3', 'D4', 'D5'] as const;
export const SCHEDULE_MEMBERS = ['Alice', 'Bob', 'Carol', 'Dave'] as const;
export const RULE_SCENARIOS: readonly RuleScenario[] = ['schedule', 'scholarship', 'credits'];

const SHIFT_ORDINALS: Record<string, string> = {
  D1: '一',
  D2: '二',
  D3: '三',
  D4: '四',
  D5: '五',
};

const SHIFT_OPTIONS: SelectOption[] = SCHEDULE_SHIFT_IDS.map((id) => ({
  value: id,
  label: id.slice(1),
}));

const MEMBER_OPTIONS: SelectOption[] = SCHEDULE_MEMBERS.map((name) => ({
  value: name,
  label: name,
}));

export function scenarioBaseVariables(scenario: RuleScenario): DomainVariable[] {
  if (scenario === 'schedule') {
    return SCHEDULE_SHIFT_IDS.map((varId) => ({
      varId,
      domain: [...SCHEDULE_MEMBERS],
    }));
  }
  if (scenario === 'scholarship') {
    return [
      { varId: 'gpa_x10', domain: [20, 25, 30, 35, 38, 40] },
      { varId: 'papers', domain: [0, 1, 2, 3] },
      { varId: 'vol_hrs', domain: [0, 50, 100, 200, 300] },
      { varId: 'penalty', domain: [0, 1] },
    ];
  }
  return [
    { varId: 'core', domain: [0, 4, 8, 12, 16] },
    { varId: 'elective', domain: [0, 4, 8, 12, 16] },
    { varId: 'lab', domain: [0, 2, 4, 6] },
    { varId: 'capstone', domain: [0, 1] },
  ];
}

function roundToStep(value: number, step: number | undefined): number {
  if (step === undefined || !Number.isFinite(step) || step <= 0) {
    return Math.round(value);
  }
  const rounded = Math.round(value / step) * step;
  const decimals = (String(step).split('.')[1] ?? '').length;
  return Number(rounded.toFixed(Math.min(6, decimals)));
}

function readNumberSlot(slot: NumberSlot, values: BlockValues): number {
  const raw = values[slot.key];
  const parsed = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : Number.NaN;
  const base = Number.isFinite(parsed) ? parsed : slot.default;
  const clamped = Math.min(slot.max, Math.max(slot.min, base));
  const stepped = roundToStep(clamped, slot.step);
  return Math.min(slot.max, Math.max(slot.min, stepped));
}

function readSelectSlot(slot: SelectSlot, values: BlockValues): string {
  const raw = values[slot.key];
  if (typeof raw === 'string' && slot.options.some((option) => option.value === raw)) {
    return raw;
  }
  return slot.default;
}

function formatNumber(value: number): string {
  return String(value);
}

function astRule(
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

const scheduleMaxLimit: NumberSlot = {
  type: 'number',
  key: 'limit',
  min: 1,
  max: 5,
  default: 2,
};

const scheduleMinLimit: NumberSlot = {
  type: 'number',
  key: 'limit',
  min: 0,
  max: 5,
  default: 1,
};

const scheduleMemberSlot: SelectSlot = {
  type: 'select',
  key: 'member',
  options: MEMBER_OPTIONS,
  default: 'Alice',
};

const scheduleMemberLimit: NumberSlot = {
  type: 'number',
  key: 'limit',
  min: 0,
  max: 5,
  default: 3,
};

const scheduleShiftOnlySlot: SelectSlot = {
  type: 'select',
  key: 'shift',
  options: SHIFT_OPTIONS,
  default: 'D1',
};

const scheduleShiftOnlyMember: SelectSlot = {
  type: 'select',
  key: 'member',
  options: MEMBER_OPTIONS,
  default: 'Alice',
};

const scheduleShiftBanSlot: SelectSlot = {
  type: 'select',
  key: 'shift',
  options: SHIFT_OPTIONS,
  default: 'D5',
};

const scheduleShiftBanMember: SelectSlot = {
  type: 'select',
  key: 'member',
  options: MEMBER_OPTIONS,
  default: 'Alice',
};

const scheduleAbsenceMember: SelectSlot = {
  type: 'select',
  key: 'member',
  options: MEMBER_OPTIONS,
  default: 'Alice',
};

const scholarshipGpaSlot: NumberSlot = {
  type: 'number',
  key: 'gpa',
  min: 2,
  max: 4,
  default: 3.5,
  step: 0.1,
};

const scholarshipPapersMinSlot: NumberSlot = {
  type: 'number',
  key: 'papers',
  min: 0,
  max: 5,
  default: 1,
};

const scholarshipVolSlot: NumberSlot = {
  type: 'number',
  key: 'hours',
  min: 0,
  max: 300,
  default: 100,
  step: 10,
};

const scholarshipPapersMaxSlot: NumberSlot = {
  type: 'number',
  key: 'papers',
  min: 0,
  max: 5,
  default: 3,
};

const scholarshipScoreSlot: NumberSlot = {
  type: 'number',
  key: 'score',
  min: 60,
  max: 100,
  default: 80,
};

const scholarshipEffortSlot: NumberSlot = {
  type: 'number',
  key: 'hours',
  min: 100,
  max: 500,
  default: 300,
  step: 10,
};

const creditsTotalMinSlot: NumberSlot = {
  type: 'number',
  key: 'total',
  min: 10,
  max: 40,
  default: 20,
};

const creditsTotalMaxSlot: NumberSlot = {
  type: 'number',
  key: 'total',
  min: 10,
  max: 40,
  default: 26,
};

const creditsCoreMinSlot: NumberSlot = {
  type: 'number',
  key: 'credits',
  min: 0,
  max: 20,
  default: 12,
};

const creditsLabMinSlot: NumberSlot = {
  type: 'number',
  key: 'credits',
  min: 0,
  max: 10,
  default: 4,
};

const creditsElectiveMinSlot: NumberSlot = {
  type: 'number',
  key: 'credits',
  min: 0,
  max: 20,
  default: 12,
};

const creditsCoreMaxSlot: NumberSlot = {
  type: 'number',
  key: 'credits',
  min: 0,
  max: 20,
  default: 16,
};

const scheduleMaxLoad: RuleBlock = {
  id: 'schedule.max_load',
  scenario: 'schedule',
  title: '每人值班次数上限',
  segments: ['每人最多值班', scheduleMaxLimit, '次'],
  toDsl(values) {
    const limit = readNumberSlot(scheduleMaxLimit, values);
    return `每人最多值班 ${limit} 次`;
  },
  toPlainClause(values) {
    const limit = readNumberSlot(scheduleMaxLimit, values);
    return `每人每周值班次数不得超过 ${limit} 次。`;
  },
};

const scheduleMinLoad: RuleBlock = {
  id: 'schedule.min_load',
  scenario: 'schedule',
  title: '每人值班次数下限',
  segments: ['每人至少值班', scheduleMinLimit, '次'],
  toDsl(values) {
    const limit = readNumberSlot(scheduleMinLimit, values);
    return `每人至少值班 ${limit} 次`;
  },
  toPlainClause(values) {
    const limit = readNumberSlot(scheduleMinLimit, values);
    return `每人每周值班次数不得少于 ${limit} 次。`;
  },
};

const scheduleNoConsecutive: RuleBlock = {
  id: 'schedule.no_consecutive',
  scenario: 'schedule',
  title: '禁止连续值班',
  segments: ['严禁同一人连续两班值守'],
  toDsl() {
    return '严禁同一人连续两班值守';
  },
  toPlainClause() {
    return '严禁同一人连续两班值守，相邻两班必须由不同成员承担。';
  },
};

const scheduleMemberCap: RuleBlock = {
  id: 'schedule.member_cap',
  scenario: 'schedule',
  title: '指定成员值班上限',
  segments: [scheduleMemberSlot, '每周最多值班', scheduleMemberLimit, '次'],
  toDsl(values) {
    const member = readSelectSlot(scheduleMemberSlot, values);
    const limit = readNumberSlot(scheduleMemberLimit, values);
    return `${member} 最多值班 ${limit} 次`;
  },
  toPlainClause(values) {
    const member = readSelectSlot(scheduleMemberSlot, values);
    const limit = readNumberSlot(scheduleMemberLimit, values);
    return `${member} 每周值班次数不得超过 ${limit} 次。`;
  },
};

const scheduleShiftOnly: RuleBlock = {
  id: 'schedule.shift_only',
  scenario: 'schedule',
  title: '指定班次限定人选',
  segments: ['第', scheduleShiftOnlySlot, '班只能由', scheduleShiftOnlyMember, '值班'],
  toDsl(values) {
    const shift = readSelectSlot(scheduleShiftOnlySlot, values);
    const member = readSelectSlot(scheduleShiftOnlyMember, values);
    return `${shift} 必须由 ${member} 值班`;
  },
  toPlainClause(values) {
    const shift = readSelectSlot(scheduleShiftOnlySlot, values);
    const member = readSelectSlot(scheduleShiftOnlyMember, values);
    return `第${SHIFT_ORDINALS[shift]}班只能由 ${member} 值班。`;
  },
};

const scheduleShiftBan: RuleBlock = {
  id: 'schedule.shift_ban',
  scenario: 'schedule',
  title: '指定班次排除某人',
  segments: ['第', scheduleShiftBanSlot, '班不能由', scheduleShiftBanMember, '值班'],
  toDsl(values) {
    const shift = readSelectSlot(scheduleShiftBanSlot, values);
    const member = readSelectSlot(scheduleShiftBanMember, values);
    return `${shift} 不能由 ${member} 值班`;
  },
  toPlainClause(values) {
    const shift = readSelectSlot(scheduleShiftBanSlot, values);
    const member = readSelectSlot(scheduleShiftBanMember, values);
    return `第${SHIFT_ORDINALS[shift]}班不得安排 ${member} 值班。`;
  },
};

const scheduleAbsence: RuleBlock = {
  id: 'schedule.absence',
  scenario: 'schedule',
  title: '某成员时段内不得值班',
  segments: ['第 1 至 4 班期间', scheduleAbsenceMember, '不得值班'],
  toDsl(values) {
    const member = readSelectSlot(scheduleAbsenceMember, values);
    const description = `第 1 至 4 班期间，${member} 不得参与值班。`;
    return astRule(
      'schedule.absence',
      description,
      ['D1', 'D2', 'D3', 'D4'],
      'none_eq',
      { value: member },
    );
  },
  toPlainClause(values) {
    const member = readSelectSlot(scheduleAbsenceMember, values);
    return `第 1 至 4 班期间，${member} 不得参与值班。`;
  },
};

const scholarshipGpaMin: RuleBlock = {
  id: 'scholarship.gpa_min',
  scenario: 'scholarship',
  title: '绩点门槛',
  segments: ['绩点不得低于', scholarshipGpaSlot],
  toDsl(values) {
    const gpa = readNumberSlot(scholarshipGpaSlot, values);
    return `绩点必须不低于 ${formatNumber(gpa)}`;
  },
  toPlainClause(values) {
    const gpa = readNumberSlot(scholarshipGpaSlot, values);
    return `学生学业成绩绩点不得低于 ${gpa.toFixed(1)}。`;
  },
};

const scholarshipNoPenalty: RuleBlock = {
  id: 'scholarship.no_penalty',
  scenario: 'scholarship',
  title: '不得有处分记录',
  segments: ['参评学年内不得有任何处分记录'],
  toDsl() {
    return '严禁存在处分记录';
  },
  toPlainClause() {
    return '参评学年内不得存在任何处分记录。';
  },
};

const scholarshipPapersMin: RuleBlock = {
  id: 'scholarship.papers_min',
  scenario: 'scholarship',
  title: '科研论文数量下限',
  segments: ['至少发表', scholarshipPapersMinSlot, '篇科研论文'],
  toDsl(values) {
    const papers = readNumberSlot(scholarshipPapersMinSlot, values);
    return `至少发表 ${papers} 篇科研论文`;
  },
  toPlainClause(values) {
    const papers = readNumberSlot(scholarshipPapersMinSlot, values);
    return `参评学生须至少发表 ${papers} 篇科研论文。`;
  },
};

const scholarshipVolMin: RuleBlock = {
  id: 'scholarship.vol_min',
  scenario: 'scholarship',
  title: '志愿服务时长下限',
  segments: ['志愿服务时长至少', scholarshipVolSlot, '小时'],
  toDsl(values) {
    const hours = readNumberSlot(scholarshipVolSlot, values);
    return `志愿服务时长至少 ${hours} 小时`;
  },
  toPlainClause(values) {
    const hours = readNumberSlot(scholarshipVolSlot, values);
    return `参评学生志愿服务时长不得少于 ${hours} 小时。`;
  },
};

const scholarshipPapersMax: RuleBlock = {
  id: 'scholarship.papers_max',
  scenario: 'scholarship',
  title: '科研论文数量上限',
  segments: ['科研论文最多', scholarshipPapersMaxSlot, '篇'],
  toDsl(values) {
    const papers = readNumberSlot(scholarshipPapersMaxSlot, values);
    return `论文最多 ${papers} 篇`;
  },
  toPlainClause(values) {
    const papers = readNumberSlot(scholarshipPapersMaxSlot, values);
    return `参评学生科研论文数量不得超过 ${papers} 篇。`;
  },
};

const scholarshipScoreLine: RuleBlock = {
  id: 'scholarship.score_line',
  scenario: 'scholarship',
  title: '综合加权分门槛',
  segments: ['综合加权分达到', scholarshipScoreSlot, '分可参评一等奖学金'],
  toDsl(values) {
    const score = readNumberSlot(scholarshipScoreSlot, values);
    const description = `综合加权分达到 ${score} 分即可参评一等奖学金（按绩点、论文篇数与志愿时长加权计算）。`;
    return astRule(
      'scholarship.score_line',
      description,
      ['gpa_x10', 'papers', 'vol_hrs'],
      'linear_gte',
      {
        weights: { gpa_x10: 1.5, papers: 10, vol_hrs: 0.15 },
        rhs: score,
      },
    );
  },
  toPlainClause(values) {
    const score = readNumberSlot(scholarshipScoreSlot, values);
    return `综合加权分达到 ${score} 分即可参评一等奖学金（按绩点、论文篇数与志愿时长加权计算）。`;
  },
};

const scholarshipEffortCap: RuleBlock = {
  id: 'scholarship.effort_cap',
  scenario: 'scholarship',
  title: '论文与志愿投入上限',
  segments: ['论文与志愿服务总投入最多', scholarshipEffortSlot, '小时'],
  toDsl(values) {
    const hours = readNumberSlot(scholarshipEffortSlot, values);
    const description = `每篇论文折算 80 小时，论文与志愿服务合计投入不得超过 ${hours} 小时。`;
    return astRule(
      'scholarship.effort_cap',
      description,
      ['papers', 'vol_hrs'],
      'linear_lte',
      {
        weights: { papers: 80, vol_hrs: 1 },
        rhs: hours,
      },
    );
  },
  toPlainClause(values) {
    const hours = readNumberSlot(scholarshipEffortSlot, values);
    return `每篇论文折算 80 小时，论文与志愿服务合计投入不得超过 ${hours} 小时。`;
  },
};

const creditsTotalMin: RuleBlock = {
  id: 'credits.total_min',
  scenario: 'credits',
  title: '毕业总学分下限',
  segments: ['毕业总学分至少', creditsTotalMinSlot, '分'],
  toDsl(values) {
    const total = readNumberSlot(creditsTotalMinSlot, values);
    const description = `学生毕业总学分不得少于 ${total} 学分。`;
    return astRule(
      'credits.total_min',
      description,
      ['core', 'elective', 'lab'],
      'sum_gte',
      { rhs: total },
    );
  },
  toPlainClause(values) {
    const total = readNumberSlot(creditsTotalMinSlot, values);
    return `学生毕业总学分不得少于 ${total} 学分。`;
  },
};

const creditsTotalMax: RuleBlock = {
  id: 'credits.total_max',
  scenario: 'credits',
  title: '每学期修读学分上限',
  segments: ['每学期修读学分合计最多', creditsTotalMaxSlot, '分'],
  toDsl(values) {
    const total = readNumberSlot(creditsTotalMaxSlot, values);
    const description = `每学期修读学分合计不得超过 ${total} 学分。`;
    return astRule(
      'credits.total_max',
      description,
      ['core', 'elective', 'lab'],
      'sum_lte',
      { rhs: total },
    );
  },
  toPlainClause(values) {
    const total = readNumberSlot(creditsTotalMaxSlot, values);
    return `每学期修读学分合计不得超过 ${total} 学分。`;
  },
};

const creditsCoreMin: RuleBlock = {
  id: 'credits.core_min',
  scenario: 'credits',
  title: '核心课学分下限',
  segments: ['核心课学分至少', creditsCoreMinSlot, '分'],
  toDsl(values) {
    const credits = readNumberSlot(creditsCoreMinSlot, values);
    return `核心课学分至少 ${credits} 学分`;
  },
  toPlainClause(values) {
    const credits = readNumberSlot(creditsCoreMinSlot, values);
    return `核心课学分不得少于 ${credits} 学分。`;
  },
};

const creditsLabMin: RuleBlock = {
  id: 'credits.lab_min',
  scenario: 'credits',
  title: '实验课学分下限',
  segments: ['实验课学分至少', creditsLabMinSlot, '分'],
  toDsl(values) {
    const credits = readNumberSlot(creditsLabMinSlot, values);
    return `实验课学分至少 ${credits} 学分`;
  },
  toPlainClause(values) {
    const credits = readNumberSlot(creditsLabMinSlot, values);
    return `实验课学分不得少于 ${credits} 学分。`;
  },
};

const creditsElectiveMin: RuleBlock = {
  id: 'credits.elective_min',
  scenario: 'credits',
  title: '通识选修课学分下限',
  segments: ['通识选修课学分至少', creditsElectiveMinSlot, '分'],
  toDsl(values) {
    const credits = readNumberSlot(creditsElectiveMinSlot, values);
    return `通识选修课学分至少 ${credits} 学分`;
  },
  toPlainClause(values) {
    const credits = readNumberSlot(creditsElectiveMinSlot, values);
    return `通识选修课学分不得少于 ${credits} 学分。`;
  },
};

const creditsCoreMax: RuleBlock = {
  id: 'credits.core_max',
  scenario: 'credits',
  title: '核心课学分上限',
  segments: ['核心课学分最多', creditsCoreMaxSlot, '分'],
  toDsl(values) {
    const credits = readNumberSlot(creditsCoreMaxSlot, values);
    return `核心课学分最多 ${credits} 学分`;
  },
  toPlainClause(values) {
    const credits = readNumberSlot(creditsCoreMaxSlot, values);
    return `核心课学分不得超过 ${credits} 学分。`;
  },
};

const creditsCapstone: RuleBlock = {
  id: 'credits.capstone',
  scenario: 'credits',
  title: '必须完成毕业设计',
  segments: ['必须完成毕业设计'],
  toDsl() {
    return '必须完成毕业设计';
  },
  toPlainClause() {
    return '学生必须完成毕业设计方可毕业。';
  },
};

export const ruleBlocks: readonly RuleBlock[] = [
  scheduleMaxLoad,
  scheduleMinLoad,
  scheduleNoConsecutive,
  scheduleMemberCap,
  scheduleShiftOnly,
  scheduleShiftBan,
  scheduleAbsence,
  scholarshipGpaMin,
  scholarshipNoPenalty,
  scholarshipPapersMin,
  scholarshipVolMin,
  scholarshipPapersMax,
  scholarshipScoreLine,
  scholarshipEffortCap,
  creditsTotalMin,
  creditsTotalMax,
  creditsCoreMin,
  creditsLabMin,
  creditsElectiveMin,
  creditsCoreMax,
  creditsCapstone,
];

export function listRuleBlocks(scenario?: RuleScenario): RuleBlock[] {
  return scenario
    ? ruleBlocks.filter((block) => block.scenario === scenario)
    : [...ruleBlocks];
}

export function getRuleBlock(id: string): RuleBlock | undefined {
  return ruleBlocks.find((block) => block.id === id);
}

export function defaultBlockValues(block: RuleBlock): BlockValues {
  const values: BlockValues = {};
  for (const segment of block.segments) {
    if (typeof segment === 'string') continue;
    values[segment.key] = segment.default;
  }
  return values;
}

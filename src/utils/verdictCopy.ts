import type { CompiledRule, CounterexampleEvalResult, PresetPayload } from '../types/counterexample';
import type { SceneKind } from '../scene/scenarioConfig';
import { scoreTerms } from '../core/ruleEngine';

export const cases = { schedule: '案卷 01：社团排班惨案', scholarship: '案卷 02：奖学金钻空子', credits: '案卷 03：毕业学分死循环' };
const demands = {
  schedule: ['首日只排 Alice 或 Bob', 'Alice 最多值 3 班', '第 5 天不能排 Alice', '每人最多值 2 班', '每人至少值 1 班', '禁止连轴转', 'Alice 前 4 天出差'],
  scholarship: ['综合分满 80 就获奖', '论文每篇占 80 小时，连同志愿服务最多 300 小时', '绩点至少 3.5', '不能有处分', '至少发表 1 篇论文', '至少 3 篇论文和 100 小时志愿服务'],
  credits: ['总学分满 20 就毕业', '总学分最多 26 分', '核心课至少 12 分', '必须完成毕设', '实验至少 4 分', '通识选修至少 12 分'],
};

export function demand(rule: CompiledRule, kind: SceneKind, custom: boolean) {
  const index = /^R\d+$/.test(rule.ruleId) ? Number(rule.ruleId.slice(1)) - 1 : -1;
  return (!custom && demands[kind][index]) || rule.description.replace(/^(补丁|过度约束)\s*\d*[:：]\s*/, '');
}

type Assessment = Pick<CounterexampleEvalResult, 'absurdityScore' | 'absurdityThreshold'> & Partial<Pick<CounterexampleEvalResult, 'verdict' | 'satisfiable'>>;
export function isCaseSafe(result: Assessment): boolean {
  const score = result.absurdityScore;
  return result.verdict === 'QED_VERIFIED' && result.satisfiable !== false && score !== null && Number.isFinite(score) && score < result.absurdityThreshold;
}

export function computePressure(result: CounterexampleEvalResult) {
  return { valueText: String(result.absurdityScore ?? '—'), tone: isCaseSafe(result) ? 'safe' : 'danger' };
}

export const RISK_METRIC_NOTE = '按本案设定规则与目标计算，非跨案可比的公平性评价';

const labels: Record<string, string> = {
  'maxLoad,minLoad': '班次差', maxConsecutive: '连续值班', gpa_x10: '绩点差', penalty: '处分', papers: '缺论文', core: '核心课差额', capstone: '缺毕设', lab: '实验差额',
};
export function scoreReason(preset: PresetPayload, result: CounterexampleEvalResult) {
  const solution = result.counterexample ?? result.legalSolution;
  if (!solution) return '没有合规方案，无法评分';
  const terms = scoreTerms(preset, solution).filter(t => t.score !== 0).sort((a,b) => Math.abs(b.score) - Math.abs(a.score));
  return terms.slice(0, 3).map(({ keys, score }) => {
    const name = keys.join(',');
    return `${Object.hasOwn(labels, name) ? labels[name] : name || '常数项'} ${score > 0 ? '+' : ''}${score}`;
  }).join(' · ') || '各项风险贡献均为 0';
}

export function describeVerdict(result: CounterexampleEvalResult, next: string | undefined, rechecked: boolean) {
  if (result.verdict === 'UNSAT_CONFLICT') {
    const count = result.musRuleIds.length;
    return { tone: 'conflict', headline: rechecked ? '重检后仍有冲突' : count ? `${count} 条规矩打起来了！` : '基础规矩互相矛盾！',
      detail: count ? '撕一张红牌解除这组冲突，再自动重检剩余规则' : '请修改案卷里的固定规矩' };
  }
  if (isCaseSafe(result)) {
    return { tone: 'success', headline: rechecked ? '重检通过，漏洞已堵住！' : '漏洞已堵住！', detail: '本案目标下无反例：最坏合规方案也低于阈值，可复制修订后的规章' };
  }
  return { tone: 'danger', headline: rechecked ? '重检有解，还有漏洞！' : '钻空子成功！', detail: next ? `下一步：试打「${next}」，再看反例怎么变` : '下一步：加一条规矩，重新检验' };
}

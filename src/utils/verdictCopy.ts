import type { CompiledRule, CounterexampleEvalResult } from '../types/counterexample';
import type { SceneKind } from '../scene/scenarioConfig';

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

export function isCaseSafe(result: CounterexampleEvalResult): boolean {
  return result.satisfiable && (result.legalSolution ?? result.counterexample) !== null && result.absurdityScore !== null &&
    result.absurdityScore <= result.absurdityThreshold;
}

export function computePressure(result: CounterexampleEvalResult) {
  const score = result.absurdityScore;
  if (score == null) return { value: 0, valueText: '— / 100', tone: 'danger' };
  const level = Math.min(100, Math.max(0, score));
  return { value: level / 100, valueText: `${level} / 100`,
    tone: isCaseSafe(result) ? 'safe' : level >= 60 ? 'danger' : 'warn' };
}

export function describeVerdict(result: CounterexampleEvalResult, canRaise: boolean, stamp = false, resolved = false) {
  if (result.verdict === 'UNSAT_CONFLICT') {
    const count = result.musRuleIds.length;
    return { tone: 'conflict', headline: count ? `${count} 条规矩打起来了！` : '基础规矩互相矛盾！',
      detail: count ? '点掉任意一张红牌，解开死局' : '请修改案卷里的固定规矩' };
  }
  if (isCaseSafe(result)) {
    return { tone: 'success', headline: '漏洞已堵住！', detail: stamp ? '规矩不再打架，点击印章继续' : canRaise ? '还能再加码吗？试试打出红牌' : '所有规矩都能同时满足' };
  }
  const level = Math.round(computePressure(result).value * 100);
  return { tone: 'danger', headline: resolved ? '死局解开了，还有漏洞！' : '钻空子成功！', detail: `完全守规矩，离谱指数 ${level} / 100。不服？出牌堵我！` };
}

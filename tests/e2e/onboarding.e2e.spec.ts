import { expect, test, type Page } from '@playwright/test';

const STEP1 = 'Bob 连值五天班，竟然完全合规。风险分 70，达到反例阈值 20。来试着修订这套排班规则。';
const STEP2 = '先拍推荐牌 R4，看最坏的合规排班怎么变。还有漏洞就继续出牌，金边牌能自写规则。';
const STEP3 = '红牌锁在一起，说明这组规则有冲突。点白叉或底部按钮撕掉一张，系统会重检剩余规则。';
const SEEN_KEY = 'counterexample-lab.onboarding-guide.v1';

interface Rect { left: number; top: number; right: number; bottom: number; width: number; height: number }
interface LabApi {
  getState: () => {
    presetKey: string; rules: { ruleId: string }[]; musIds: string[];
    result: { verdict: string; absurdityScore?: number };
  };
  getDeleteScreenPoint: (id: string) => { x: number; y: number } | null;
  isRuleCardsSettled: () => boolean;
}

let errors: string[];

const rectOf = (page: Page, selector: string): Promise<Rect> => page.evaluate((sel) => {
  const el = document.querySelector(sel);
  if (!el) throw new Error(`missing ${sel}`);
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
}, selector);

async function assertNoScroll(page: Page): Promise<void> {
  const size = page.viewportSize()!;
  const metrics = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    scrollH: document.documentElement.scrollHeight,
    bodyW: document.body.scrollWidth,
    bodyH: document.body.scrollHeight,
  }));
  expect(metrics).toEqual({ scrollW: size.width, scrollH: size.height, bodyW: size.width, bodyH: size.height });
}

async function assertCardFits(page: Page): Promise<void> {
  const size = page.viewportSize()!;
  const card = await rectOf(page, '.tour-card');
  expect(card.left).toBeGreaterThanOrEqual(0);
  expect(card.top).toBeGreaterThanOrEqual(0);
  expect(card.right).toBeLessThanOrEqual(size.width);
  expect(card.bottom).toBeLessThanOrEqual(size.height);
  const overflow = await page.evaluate(() => {
    const el = document.querySelector('.tour-card')!;
    return el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
  });
  expect(overflow).toBe(false);
}

async function covers(page: Page, selector: string): Promise<boolean> {
  const hole = await rectOf(page, '.tour-hole');
  const target = await rectOf(page, selector);
  return hole.left <= target.left && hole.top <= target.top &&
    hole.right >= target.right && hole.bottom >= target.bottom;
}

async function openFresh(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('.tour-layer')).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
});

test.afterEach(() => expect(errors).toEqual([]));

test('首次自动出现并走完三步，关闭后恢复初始案卷与画布焦点', async ({ page }) => {
  await openFresh(page);
  await expect(page.locator('.tour-text')).toHaveText(STEP1);
  await expect(page.locator('.tour-skip')).toHaveText('跳过');
  await expect(page.locator('.tour-next')).toHaveText('下一步');
  let hole = await rectOf(page, '.tour-hole');
  let card = await rectOf(page, '.tour-card');
  expect(await covers(page, '.case-panel')).toBe(true);
  expect(card.left).toBeGreaterThanOrEqual(hole.right);
  await assertCardFits(page);
  await assertNoScroll(page);

  await page.click('.tour-next');
  await expect(page.locator('.tour-text')).toHaveText(STEP2);
  await expect(page.locator('.tour-next')).toHaveText('下一步');
  hole = await rectOf(page, '.tour-hole');
  card = await rectOf(page, '.tour-card');
  expect(await covers(page, '.hand')).toBe(true);
  expect(card.bottom).toBeLessThanOrEqual(hole.top);
  await assertCardFits(page);
  await assertNoScroll(page);

  await page.click('.tour-next');
  await expect(page.locator('.tour-text')).toHaveText(STEP3);
  await expect(page.locator('.tour-next')).toHaveText('开始');
  await page.waitForFunction(() => (window as unknown as { __counterexampleLab: LabApi }).__counterexampleLab.isRuleCardsSettled(), null, { timeout: 20_000 });
  await expect.poll(async () => {
    const h = await rectOf(page, '.tour-hole');
    const c = await rectOf(page, '.tour-card');
    return c.bottom <= h.top;
  }).toBe(true);
  await assertCardFits(page);
  await assertNoScroll(page);
  const conflict = await page.evaluate(() => {
    const lab = (window as unknown as { __counterexampleLab: LabApi }).__counterexampleLab;
    const state = lab.getState();
    const rect = (el: Element) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    return {
      verdict: state.result.verdict,
      musIds: state.musIds,
      hole: rect(document.querySelector('.tour-hole')!),
      card: rect(document.querySelector('.tour-card')!),
      points: state.musIds.map((id) => ({ id, ...lab.getDeleteScreenPoint(id)! })),
      pulses: [...document.querySelectorAll('.tour-pulse')].map((el) => {
        const r = el.getBoundingClientRect();
        return { visibility: getComputedStyle(el).visibility, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
      }),
    };
  });
  expect(conflict.verdict).toBe('UNSAT_CONFLICT');
  expect(conflict.musIds).toHaveLength(3);
  expect(conflict.card.bottom).toBeLessThanOrEqual(conflict.hole.top);
  for (const point of conflict.points) {
    expect(point.x).toBeGreaterThanOrEqual(conflict.hole.left);
    expect(point.x).toBeLessThanOrEqual(conflict.hole.right);
    expect(point.y).toBeGreaterThanOrEqual(conflict.hole.top);
    expect(point.y).toBeLessThanOrEqual(conflict.hole.bottom);
    const ring = conflict.pulses.find((pulse) => Math.abs(pulse.cx - point.x) < 2 && Math.abs(pulse.cy - point.y) < 2);
    expect(ring, `${point.id} 删除圆钮应有脉冲高亮`).toBeTruthy();
  }
  expect(conflict.pulses).toHaveLength(6);
  expect(conflict.pulses.every((pulse) => pulse.visibility === 'visible')).toBe(true);

  await page.click('.tour-next');
  await expect(page.locator('.tour-layer')).toHaveCount(0);
  await expect(page.locator('.tour-hole')).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement?.classList.contains('tribunal-canvas'))).toBe(true);
  expect(await page.evaluate(() => document.querySelector<HTMLElement>('.hud-root')!.inert)).toBe(false);
  const state = await page.evaluate(() => {
    const lab = (window as unknown as { __counterexampleLab: LabApi }).__counterexampleLab;
    const s = lab.getState();
    return { presetKey: s.presetKey, rules: s.rules.map((r) => r.ruleId), verdict: s.result.verdict, score: s.result.absurdityScore };
  });
  expect(state).toEqual({ presetKey: 'preset_1', rules: ['R1', 'R2', 'R3'], verdict: 'COUNTEREXAMPLE_FOUND', score: 70 });
  await assertNoScroll(page);
});

test('点跳过立刻关闭遮罩，刷新后不再自动出现', async ({ page }) => {
  await openFresh(page);
  await page.click('.tour-skip');
  await expect(page.locator('.tour-layer')).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement?.classList.contains('tribunal-canvas'))).toBe(true);
  await assertNoScroll(page);

  await page.reload();
  await expect(page.locator('#pressure-value')).toHaveText('70');
  await page.waitForTimeout(400);
  await expect(page.locator('.tour-layer')).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), SEEN_KEY)).toBe('1');
  await assertNoScroll(page);
});

test('点「?」可重开，窗口缩放后高亮重定位，Esc 关闭并归焦画布', async ({ page }) => {
  await page.addInitScript((key) => localStorage.setItem(key, '1'), SEEN_KEY);
  await page.goto('/');
  await expect(page.locator('#pressure-value')).toHaveText('70');
  await expect(page.locator('.tour-layer')).toHaveCount(0);

  await page.click('#tour-help');
  await expect(page.locator('.tour-layer')).toBeVisible();
  await expect(page.locator('.tour-text')).toHaveText(STEP1);
  expect(await covers(page, '.case-panel')).toBe(true);

  const size = page.viewportSize()!;
  await page.setViewportSize({ width: size.width! - 96, height: size.height! - 48 });
  await expect.poll(() => covers(page, '.case-panel')).toBe(true);
  await assertCardFits(page);
  await assertNoScroll(page);
  await page.setViewportSize(size);
  await expect.poll(() => covers(page, '.case-panel')).toBe(true);
  await assertNoScroll(page);

  await page.keyboard.press('Escape');
  await expect(page.locator('.tour-layer')).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement?.classList.contains('tribunal-canvas'))).toBe(true);
  await assertNoScroll(page);
});

test('点「看演示」自动走完三步并退出', async ({ page }) => {
  await page.addInitScript((key) => localStorage.setItem(key, '1'), SEEN_KEY);
  await page.goto('/');
  await expect(page.locator('#pressure-value')).toHaveText('70');
  await page.click('#tour-demo');
  await expect(page.locator('.tour-layer')).toBeVisible();
  await expect(page.locator('.tour-text')).toHaveText(STEP1);
  await expect(page.locator('.tour-text')).toHaveText(STEP2, { timeout: 5_000 });
  await assertCardFits(page);
  await assertNoScroll(page);
  await expect(page.locator('.tour-text')).toHaveText(STEP3, { timeout: 5_000 });
  await expect(page.locator('.tour-layer')).toHaveCount(0, { timeout: 5_000 });
  expect(await page.evaluate(() => document.activeElement?.classList.contains('tribunal-canvas'))).toBe(true);
  const rules = await page.evaluate(() => {
    const lab = (window as unknown as { __counterexampleLab: LabApi }).__counterexampleLab;
    return lab.getState().rules.map((rule) => rule.ruleId);
  });
  expect(rules).toEqual(['R1', 'R2', 'R3']);
  await assertNoScroll(page);
});

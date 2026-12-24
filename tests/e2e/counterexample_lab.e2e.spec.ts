import { expect, test, type Page } from '@playwright/test';
import type { CounterexampleEvalResult } from '../../src/types/counterexample';

declare global {
  interface Window {
    __counterexampleLab: {
      getState(): { result: CounterexampleEvalResult; presetKey: string; camera: number[]; rules: {ruleId: string; operator: string}[] };
      getRendererStats(): { geometries: number; textures: number; programs: number };
      getChipDebug(): { visible: boolean; pos: number[]; target: number[] }[];
      isRuleCardsSettled(): boolean;
      getDeleteScreenPoint(id: string): { x: number; y: number };
    };
  }
}

let errors: string[];
const state = (page: Page) => page.evaluate(() => window.__counterexampleLab.getState());
const patch = (page: Page, id: string) => page.locator(`[data-patch-id="${id}"]`).click();
async function landed(page: Page) {
  await page.waitForFunction(() => {
    const api = window.__counterexampleLab;
    const chips = api.getChipDebug().filter(c => c.visible);
    return api.isRuleCardsSettled() && chips.length && chips.every(c => c.pos.every((n,i) => Math.abs(n-c.target[i]) < .001));
  });
}
async function tear(page: Page, id: string) {
  await page.waitForFunction(() => window.__counterexampleLab.isRuleCardsSettled());
  const point = await page.evaluate(id => window.__counterexampleLab.getDeleteScreenPoint(id), id);
  const before = await state(page);
  expect(point).toBeTruthy();
  await page.mouse.click(point.x, point.y);
  await expect(page.locator('#stamp')).toBeVisible();
  await landed(page);
  const after = await state(page);
  expect(after.camera).toEqual(before.camera);
  expect(after.rules.map(r => r.ruleId)).toEqual(before.rules.map(r => r.ruleId).filter(r => r !== id));
  expect(after.result.verdict).toBe('QED_VERIFIED');
  expect(after.result.legalSolution).toBeTruthy();
}

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/');
  await expect(page.locator('#pressure-value')).toHaveText('70 / 100');
});
test.afterEach(() => expect(errors).toEqual([]));

test('开局自动落位，指数和棋子诉求来自真实分配', async ({ page }) => {
  await landed(page);
  await expect(page.locator('.pawn-bubble')).toContainText('连值 5');
  await expect(page.locator('.pawn-bubble')).toBeVisible();
  expect(Object.values((await state(page)).result.counterexample!)).toEqual(Array(5).fill('Bob'));
  const chips = await page.evaluate(() => window.__counterexampleLab.getChipDebug().filter(c => c.visible));
  expect(new Set(chips.map(c => c.pos[0])).size).toBe(5);
  expect(await page.locator('body').innerText()).not.toMatch(/QED|MUS|AST|CSP|荒谬度/);
});

for (const [index, title, score, core, remove] of [
  [0, '社团排班惨案', 10, ['R3','R5','R7'], 'R3'],
  [1, '奖学金钻空子', 15, ['R2','R6'], 'R6'],
  [2, '毕业学分死循环', 22, ['R2','R3','R5','R6'], 'R6'],
] as const) {
  test(`${title}：拍牌、冲突、鼠标撕牌、继续下一案`, async ({ page }) => {
    if (index) await page.click(index === 1 ? '#next' : '#prev');
    await expect(page.locator('#preset-label')).toContainText(title);
    const initial = (await state(page)).result.absurdityScore!;
    expect(initial).toBe(index ? 110 : 70);
    await expect(page.locator('#pressure-value')).toHaveText(`${Math.min(100, initial)} / 100`);
    await landed(page);
    for (const id of index ? ['R3','R4','R5'] : ['R4','R5','R6']) {
      await patch(page, id);
      expect((await state(page)).result.absurdityScore!).toBeLessThan(initial);
    }
    await expect(page.locator('#pressure-value')).toHaveText(`${score} / 100`);
    await expect(page.locator('#verdict-banner')).toContainText('漏洞已堵住');
    await page.click('[data-over]');
    expect((await state(page)).result.musRuleIds).toEqual(core);
    await expect(page.locator('#verdict-banner')).toContainText(`${core.length} 条规矩打起来了`);
    await tear(page, remove);
    await page.click('#stamp');
    expect((await state(page)).presetKey).toBe(`preset_${(index+1)%3+1}`);
    await page.click('#prev');
    await expect(page.locator('#closed')).toBeVisible();
  });
}

test('重新开庭与底部撕牌：解开死局不等于结案', async ({ page }) => {
  const markers = page.locator('.case-progress i');
  await expect(markers.nth(0)).toHaveAttribute('aria-current', 'step');
  await patch(page, 'R4');
  await page.click('#retry');
  await expect(page.locator('#pressure-value')).toHaveText('70 / 100');
  expect((await state(page)).rules).toHaveLength(3);
  await page.click('#next');
  await expect(markers.nth(1)).toHaveAttribute('aria-current', 'step');
  await page.click('[data-over]');
  await expect(page.locator('[data-tear-id]')).toHaveCount(2);
  const remove = page.locator('[data-tear-id=R6]');
  await expect(remove).toContainText('志愿服务');
  await page.waitForFunction(() => window.__counterexampleLab.isRuleCardsSettled());
  const before = await state(page);
  await remove.click();
  await landed(page);
  const after = await state(page);
  expect(after.camera).toEqual(before.camera);
  expect(after.result.verdict).toBe('COUNTEREXAMPLE_FOUND');
  await expect(page.locator('.verdict-headline')).toContainText('还有漏洞');
  await expect(page.locator('#stamp')).toBeHidden();
  await expect(page.locator('.case-progress .is-closed')).toHaveCount(0);
  for (const id of ['R3','R4','R5']) await patch(page, id);
  await page.click('[data-over]');
  await remove.click();
  expect((await state(page)).result.verdict).toBe('QED_VERIFIED');
  await expect(page.locator('#stamp')).toBeVisible();
  await expect(markers.nth(1)).toHaveClass(/is-closed/);
  await page.click('#retry');
  await expect(page.locator('#closed')).toHaveText('曾结案');
  await expect(page.locator('#stamp')).toBeHidden();
});

test('手写牌回车提交，非法句子保留原规矩', async ({ page }) => {
  await page.click('#write');
  await page.fill('#nl-input','每人最多值班 2 次；禁止连续值班');
  await page.press('#nl-input','Enter');
  const before = await state(page);
  expect(before.rules.slice(3).map(r => r.operator)).toEqual(['max_load_lte','no_consecutive']);
  await page.click('#write');
  await page.fill('#nl-input','今天天气不错');
  await page.press('#nl-input','Enter');
  await expect(page.locator('#compile-feedback')).toContainText('未能编译');
  expect((await state(page)).rules).toEqual(before.rules);
});

test('透视：开局 381 点、15 算子、20 条规则和删除树', async ({ page }) => {
  await page.keyboard.press('t');
  await expect(page.locator('.xray-op')).toHaveCount(15);
  await expect(page.locator('.xray-rule')).toHaveCount(3);
  await page.click('[data-xray-tab=objective]');
  await expect(page.locator('.xray-chart circle')).toHaveCount(381);
  await expect(page.locator('.xray-chart')).toBeVisible();
  await page.click('#stress');
  await page.click('[data-xray-tab=ast]');
  await expect(page.locator('.xray-rule .xray-tree')).toHaveCount(20);
  await page.click('[data-xray-tab=mus]');
  await expect(page.locator('.xray-mus-step')).toHaveCount(20);
  await expect(page.locator('.xray-kernel-flag')).toContainText('与内核 extractMUS 一致');
  await page.click('#xray-toggle');
  await tear(page, 'R7');
  expect((await state(page)).rules).toHaveLength(19);
});

test('四轮三案切换，各场景几何体、贴图和程序计数恒定', async ({ page }) => {
  const baseline = new Map();
  for (let round = 0; round < 4; round++) {
    for (const key of ['preset_2','preset_3','preset_1']) {
      await page.click('#next');
      await landed(page);
      expect((await state(page)).presetKey).toBe(key);
      const stats = await page.evaluate(() => window.__counterexampleLab.getRendererStats());
      if (!round) baseline.set(key, stats);
      expect(stats).toEqual(baseline.get(key));
    }
  }
});

test('画布铺满，三案及透视没有页面滚动', async ({ page }) => {
  for (const selector of ['#next','#next','#next','#xray-toggle']) {
    await page.click(selector);
    const size = page.viewportSize()!;
    expect(await page.locator('.tribunal-canvas').boundingBox()).toEqual({ x:0,y:0,...size });
    expect(await page.evaluate(() => ({ width:document.documentElement.scrollWidth, height:document.documentElement.scrollHeight }))).toEqual(size);
  }
});

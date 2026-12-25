import { expect, test } from '@playwright/test';

let errors: string[];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.addInitScript(() => {
    localStorage.setItem('counterexample-lab.onboarding-guide.v1', '1');
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...args: unknown[]) {
      if (typeof type === 'string' && type.toLowerCase().includes('webgl')) return null;
      return (original as (...rest: unknown[]) => RenderingContext | null).call(this, type, ...args);
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
  await page.goto('/');
  await expect(page.locator('#fallback-panel')).toBeVisible();
});

test.afterEach(() => expect(errors).toEqual([]));

test('WebGL 不可用时显示兼容提示、规则与结论，并可继续拍牌、撕牌与切换案卷', async ({ page }) => {
  const panel = page.locator('#fallback-panel');
  await expect(panel).toContainText('兼容性提示');
  await expect(panel).toContainText('WebGL');
  await expect(panel).toContainText('规则法庭');
  await expect(panel.locator('[data-fallback-rule]')).toHaveCount(3);
  await expect(panel).toContainText('R1');
  await expect(panel.locator('[data-fallback-verdict]')).toContainText('钻空子成功');
  await expect(panel.locator('[data-fallback-verdict]')).toContainText('当前反例');
  await expect(page.locator('.verdict-headline')).toContainText('钻空子成功');
  await expect(page.locator('.model-note')).toHaveText('按本案设定规则与目标计算，非跨案可比的公平性评价');
  expect(await page.evaluate(() => (window as unknown as { __counterexampleLab: { getState: () => { renderMode: string } } }).__counterexampleLab.getState().renderMode)).toBe('2d-fallback');
  expect(await page.locator('.tribunal-canvas').count()).toBe(0);

  const size = page.viewportSize()!;
  expect(await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    height: document.documentElement.scrollHeight,
  }))).toEqual(size);

  for (const id of ['R4', 'R5', 'R6']) {
    await page.click(`[data-patch-id="${id}"]`);
    await expect(panel.locator('[data-fallback-rule]')).toHaveCount(4 + ['R4', 'R5', 'R6'].indexOf(id));
  }
  await expect(page.locator('#pressure-value')).toHaveText('10');
  await expect(page.locator('#stamp')).toBeVisible();
  await expect(page.locator('#stamp')).toContainText('本案目标下无反例');
  await expect(panel.locator('[data-fallback-verdict]')).toContainText('本案目标下无反例');

  await page.click('[data-over]');
  await expect(page.locator('#verdict-banner')).toContainText('条规矩打起来了');
  await expect(page.locator('#tear-list [data-tear-id]')).toHaveCount(3);
  await expect(panel.locator('.fallback-rule.is-mus')).toHaveCount(3);
  await page.locator('#tear-list [data-tear-id="R7"]').click();
  await expect(page.locator('#stamp')).toBeVisible();
  await expect(panel.locator('[data-fallback-verdict]')).toContainText('本案目标下无反例');

  await page.click('#next');
  await expect(page.locator('#preset-label')).toContainText('奖学金');
  await expect(panel.locator('[data-fallback-rule]')).toHaveCount(2);
  await page.keyboard.press('t');
  await expect(page.locator('.xray-overlay')).toBeVisible();
  await expect(page.locator('.xray-rule')).toHaveCount(2);
  await page.keyboard.press('t');
  await expect(page.locator('.xray-overlay')).toBeHidden();
  expect(await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    height: document.documentElement.scrollHeight,
  }))).toEqual(size);
});

import { expect, test, type Page } from '@playwright/test';
import type { CounterexampleEvalResult } from '../../src/types/counterexample';

declare global {
  interface Window {
    __counterexampleLab: {
      getState(): { result: CounterexampleEvalResult; presetKey: string; camera: number[]; rules: {ruleId: string; operator: string}[] };
      getRendererStats(): { geometries: number; textures: number; programs: number };
      getChipDebug(): { visible: boolean; pos: number[]; target: number[]; endTime: number }[];
      getRigDebug(): { wireframe: boolean; blend: number };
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
  await page.addInitScript(() => localStorage.setItem('counterexample-lab.onboarding-guide.v1', '1'));
  await page.goto('/');
  await expect(page.locator('#pressure-value')).toHaveText('70');
});
test.afterEach(() => expect(errors).toEqual([]));

test('音乐与音效可独立开关，刷新后仍生效', async ({ page }) => {
  const music = page.locator('#music-toggle');
  const sound = page.locator('#sound-toggle');
  await music.click();
  await expect(music).toHaveAttribute('aria-pressed', 'false');
  await expect(sound).toHaveAttribute('aria-pressed', 'true');
  await sound.click();
  await music.click();
  await page.reload();
  await expect(sound).toHaveText('音效：关');
  await expect(music).toHaveText('音乐：开');
  await sound.click();
  await expect(sound).toHaveAttribute('aria-pressed', 'true');
});

test('开局自动落位，风险分和棋子诉求来自真实分配', async ({ page }) => {
  await landed(page);
  await expect(page.locator('.pawn-bubble')).toContainText('连值 5');
  await expect(page.locator('.pawn-bubble')).toBeVisible();
  expect(Object.values((await state(page)).result.counterexample!)).toEqual(Array(5).fill('Bob'));
  const chips = await page.evaluate(() => window.__counterexampleLab.getChipDebug().filter(c => c.visible));
  expect(new Set(chips.map(c => c.pos[0])).size).toBe(5);
  const end = Math.max(...chips.map(c => c.endTime));
  expect(end).toBeLessThanOrEqual(.6);
  console.log(`自动落位：${chips.length} 枚，末枚动画终点 ${end.toFixed(3)}s`);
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
    await expect(page.locator('#pressure-value')).toHaveText(String(initial));
    await expect(page.locator('#threshold')).toHaveText(String([20,25,30][index]));
    await expect(page.locator('.recommended')).toHaveCount(1);
    await landed(page);
    for (const id of index ? ['R3','R4','R5'] : ['R4','R5','R6']) {
      await patch(page, id);
      expect((await state(page)).result.absurdityScore!).toBeLessThan(initial);
    }
    await expect(page.locator('#pressure-value')).toHaveText(String(score));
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
  await expect(page.locator('#pressure-value')).toHaveText('70');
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

async function assertFits(page: Page, selector: string) {
  const targets = page.locator(selector);
  await targets.evaluateAll(elements => Promise.all(elements.flatMap(el => el.getAnimations().map(a => a.finished.then(() => true)))));
  const overflow = await targets.evaluateAll(elements => elements.flatMap(el => {
    const r = el.getBoundingClientRect();
    const fits = r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight &&
      el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1;
    return fits ? [] : [`${el.id || el.className}: ${el.scrollWidth}×${el.scrollHeight} / ${el.clientWidth}×${el.clientHeight}`];
  }));
  expect(overflow).toEqual([]);
}

test('积木拍牌直接结案，复制真实规章，死锁后一击删掉 3D 红牌', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.click('#policy-open');
  await expect(page.locator('#policy-text')).toContainText('仍有漏洞');
  await page.click('#policy-close');
  for (const [name, value] of [['max_load','2'], ['min_load','1'], ['no_consecutive','']]) {
    await page.click('#write');
    await expect(page.locator('#blocks-tab')).toHaveAttribute('aria-selected','true');
    await page.selectOption('#block-kind', `schedule.${name}`);
    if (value) await page.selectOption('#block-slots select', value);
    await assertFits(page, '#composer');
    await page.click('#block-submit');
    await expect(page.locator('#composer')).toBeHidden();
    expect((await state(page)).result.satisfiable).toBe(true);
  }
  const { result, rules } = await state(page);
  expect(rules.slice(3).map(r => r.operator)).toEqual(['max_load_lte','min_load_gte','no_consecutive']);
  expect(result.absurdityScore).toBe(10);
  expect(result.absurdityScore!).toBeLessThan(result.absurdityThreshold);
  await expect(page.locator('#pressure-value')).toHaveText('10');
  await expect(page.locator('#stamp')).toBeVisible();
  await expect(page.locator('#stamp')).toContainText('本案目标下无反例');
  await expect(page.locator('.model-note')).toHaveText('按本案设定规则与目标计算，非跨案可比的公平性评价');
  await expect(page.locator('.verdict-detail')).toContainText('本案目标下无反例');
  await page.click('#stamp-policy');
  const policy = await page.locator('#policy-text').innerText();
  expect(policy).toContain('不得超过 2 次');
  expect(policy).toContain('原始风险分 10');
  await assertFits(page, '#policy');
  await page.click('#copy-policy');
  await expect(page.locator('#copy-status')).toContainText('已复制');
  const clipboard = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboard.replace(/\r\n/g, '\n')).toBe(policy);
  await page.click('#policy-close');
  await page.click('[data-over]');
  await expect(page.locator('#stamp')).toBeHidden();
  expect((await state(page)).result.verdict).toBe('UNSAT_CONFLICT');
  await tear(page, 'R7');
  console.log('70 → 原始风险分 10，直接结案，剪贴板全文匹配，3D R7 删除后合法且相机未转动');
});

test('双轨切换及自定义体检的三场景底座', async ({ page }) => {
  await page.click('#checkup');
  for (const kind of ['schedule','scholarship','credits']) {
    expect((await state(page)).rules).toHaveLength(1);
    await page.click('#write');
    await expect(page.locator('#block-kind')).toHaveValue(new RegExp(`^${kind}\\.`));
    await page.click('#cancel');
    await page.click('#next');
  }
  await page.click('#cases');
  expect((await state(page)).presetKey).toBe('preset_1');
});

test('手写牌回车提交，非法句子保留原规矩', async ({ page }) => {
  await page.click('#write');
  await page.click('#text-tab');
  await expect(page.locator('#examples button')).toHaveCount(2);
  await page.locator('#examples button').first().click();
  await expect(page.locator('#nl-input')).toHaveValue('每人最多值班 2 次');
  await page.fill('#nl-input','每人最多值班 2 次；禁止连续值班');
  await page.press('#nl-input','Enter');
  const before = await state(page);
  expect(before.rules.slice(3).map(r => r.operator)).toEqual(['max_load_lte','no_consecutive']);
  await page.click('#write');
  await page.click('#text-tab');
  await page.fill('#nl-input','今天天气不错');
  await page.press('#nl-input','Enter');
  await expect(page.locator('#compile-feedback')).toContainText('未能编译');
  expect((await state(page)).rules).toEqual(before.rules);
});

test('透视：开局 381 点、15 算子、20 条规则和删除树', async ({ page }) => {
  await page.keyboard.press('t');
  await expect(page.locator('.xray-op')).toHaveCount(15);
  await expect(page.locator('.xray-rule')).toHaveCount(3);
  const overlay = page.locator('.xray-overlay');
  await expect(overlay).toBeVisible();
  const xrayHeadings = page.locator('.xray-grid h3');
  await expect(xrayHeadings.nth(0)).toContainText('规则怎么写');
  await expect(xrayHeadings.nth(1)).toContainText('规则有哪些类型');
  await expect(xrayHeadings.nth(2)).toContainText('是否还有漏洞');
  await expect(xrayHeadings.nth(3)).toContainText('哪几条互相打架');
  expect(await overlay.boundingBox()).toEqual({x:0, y:0, ...page.viewportSize()!});
  await page.waitForFunction(() => window.__counterexampleLab.getRigDebug().blend === 1);
  expect(await page.evaluate(() => window.__counterexampleLab.getRigDebug().wireframe)).toBe(true);
  await expect(page.locator('.xray-chart circle')).toHaveCount(381);
  await expect(page.locator('.xray-chart')).toBeVisible();
  await page.click('#stress');
  await expect(page.locator('.xray-rule')).toHaveCount(20);
  await page.locator('.xray-rule').last().click();
  await expect(page.locator('.expression')).toContainText('R20');
  await expect(page.locator('.xray-tree')).toContainText('Nobody');
  await expect(page.locator('.xray-chart')).toHaveCount(0);
  await expect(page.locator('.xray-result')).toContainText('规则无解');
  await expect(page.locator('.objective')).toContainText('当前 0 可行解');
  await expect(page.locator('.xray-op')).toHaveCount(15);
  await assertFits(page, '.xray-grid section, .xray-rule, .xray-op, .xray-mus-step, .xray-chart');
  await expect(page.locator('.xray-mus-step')).toHaveCount(20);
  await expect(page.locator('.xray-kernel-flag')).toContainText('与内核 extractMUS 一致');
  await page.keyboard.press('t');
  await expect(overlay).toBeHidden();
  await page.waitForFunction(() => window.__counterexampleLab.getRigDebug().blend === 0);
  expect(await page.evaluate(() => window.__counterexampleLab.getRigDebug().wireframe)).toBe(false);
  await page.click('#xray-toggle');
  await page.keyboard.press('Escape');
  await expect(overlay).toBeHidden();
  await page.click('#xray-toggle');
  await page.click('[data-xray-close]');
  await expect(overlay).toBeHidden();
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
      expect(Object.values(stats).every(v => v > 0)).toBe(true);
    }
  }
  console.log('WebGL ×4 轮恒定', JSON.stringify(Object.fromEntries(baseline)));
});

test('冲突红牌就位前有明确反馈，底部撕牌列表始终可发现可用', async ({ page }) => {
  for (const id of ['R4', 'R5', 'R6']) await patch(page, id);
  await page.click('[data-over]');
  const tearList = page.locator('#tear-list');
  await expect(tearList).toBeVisible();
  await expect(page.locator('[data-tear-id]')).toHaveCount(3);
  await expect(tearList.locator('.tear-hint')).toContainText(/红牌正在升空就位|已可撕牌/);
  const ready = await tearList.getAttribute('data-ready');
  expect(['false', 'true']).toContain(ready);
  if (ready === 'false') {
    await page.mouse.click(640, 360);
    await expect(page.locator('#tear-feedback')).toBeVisible();
    await expect(page.locator('#tear-feedback')).toContainText(/就位|撕掉/);
  }
  await page.locator('[data-tear-id="R7"]').click();
  await expect(page.locator('#stamp')).toBeVisible();
  await expect(page.locator('#tear-list')).toBeHidden();
});

test('画布铺满，三案及透视没有页面滚动', async ({ page }) => {
  for (const selector of ['#next','#next','#next','#xray-toggle']) {
    await page.click(selector);
    if (selector === '#next') await assertFits(page, '.case-panel, .tools, .hand button, #verdict-banner');
    const size = page.viewportSize()!;
    expect(await page.locator('.tribunal-canvas').boundingBox()).toEqual({ x:0,y:0,...size });
    expect(await page.evaluate(() => ({ width:document.documentElement.scrollWidth, height:document.documentElement.scrollHeight }))).toEqual(size);
  }
});

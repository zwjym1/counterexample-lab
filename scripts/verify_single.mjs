// 用 Chromium 以 file:// 直接打开 dist-single/index.html 实测首屏、托底案卷与手牌交互，并检查控制台零 error。
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const htmlPath = path.join(root, 'dist-single', 'index.html');
if (!existsSync(htmlPath)) {
  console.error(`未找到单文件产物: ${htmlPath}，请先执行 npm run build:single`);
  process.exit(1);
}
const url = pathToFileURL(htmlPath).href;

const failures = [];
const check = (name, ok, detail = '') => {
  if (ok) console.log(`  ✓ ${name}`);
  else {
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
    failures.push(name);
  }
};

const errors = [];
const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
  });
  page.on('requestfailed', (r) =>
    errors.push(`requestfailed: ${r.url()} (${r.failure()?.errorText ?? 'unknown'})`),
  );
  // 与 e2e 一致：跳过首次上手引导，避免引导层遮挡手牌
  await page.addInitScript(() => {
    try {
      localStorage.setItem('counterexample-lab.onboarding-guide.v1', '1');
    } catch {
      /* file:// 下 localStorage 不可用时忽略，后续断言会暴露遮挡问题 */
    }
  });

  console.log(`[verify:single] 打开 ${url}`);
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(
    () => document.querySelector('#pressure-value')?.textContent?.trim() === '70 / 100',
    undefined,
    { timeout: 15_000 },
  );

  // 托底案卷首屏
  const presetLabel = (await page.locator('#preset-label').innerText()).trim();
  check('案卷标题为社团排班惨案', presetLabel.includes('社团排班惨案'), presetLabel);
  check('离谱指数 70 / 100', true);
  check('三案进度标记', (await page.locator('.case-progress i').count()) === 3);
  check('案卷面板可见', await page.locator('.case-panel').isVisible());

  // 手牌区
  const patchCount = await page.locator('#patch-chips button').count();
  check('手牌补丁牌 ≥ 3 张', patchCount >= 3, `count=${patchCount}`);
  check('手牌「加一条规矩」可见', await page.locator('.hand #write').isVisible());

  // 3D 棋盘与开局落位
  await page.waitForFunction(
    () => {
      const api = window.__counterexampleLab;
      if (!api) return false;
      const chips = api.getChipDebug().filter((c) => c.visible);
      return (
        api.isRuleCardsSettled() &&
        chips.length > 0 &&
        chips.every((c) => c.pos.every((n, i) => Math.abs(n - c.target[i]) < 0.001))
      );
    },
    undefined,
    { timeout: 15_000 },
  );
  const stats = await page.evaluate(() => window.__counterexampleLab.getRendererStats());
  check(
    'WebGL 场景已渲染（几何/贴图/程序 > 0）',
    stats.geometries > 0 && stats.textures > 0 && stats.programs > 0,
    JSON.stringify(stats),
  );
  const bubble = (await page.locator('.pawn-bubble').innerText()).trim();
  check('棋子诉求气泡「连值 5」', bubble.includes('连值 5'), bubble);
  const initial = await page.evaluate(() => window.__counterexampleLab.getState());
  check('初始判决仍有漏洞', initial.result.verdict === 'COUNTEREXAMPLE_FOUND', initial.result.verdict);

  // 手牌交互：拍牌 R4 / R5 / R6 堵住漏洞
  for (const id of ['R4', 'R5', 'R6']) await page.locator(`[data-patch-id="${id}"]`).click();
  await page.waitForFunction(
    () => document.querySelector('#pressure-value')?.textContent?.trim() === '10 / 100',
    undefined,
    { timeout: 10_000 },
  );
  check('拍三张补丁后离谱指数 10 / 100', true);
  const bannerAfterPatch = (await page.locator('#verdict-banner').innerText()).trim();
  check('漏洞已堵住', bannerAfterPatch.includes('漏洞已堵住'), bannerAfterPatch.replace(/\s+/g, ' '));

  // 亮牌校验核心冲突
  await page.locator('[data-over]').click();
  await page.waitForFunction(
    () => window.__counterexampleLab.getState().result.musRuleIds?.length === 3,
    undefined,
    { timeout: 10_000 },
  );
  const mus = await page.evaluate(() => window.__counterexampleLab.getState().result.musRuleIds);
  check('最小冲突核 R3 / R5 / R7', JSON.stringify(mus) === JSON.stringify(['R3', 'R5', 'R7']), JSON.stringify(mus));
  const bannerAfterOver = (await page.locator('#verdict-banner').innerText()).trim();
  check('3 条规矩打起来了', bannerAfterOver.includes('3 条规矩打起来了'), bannerAfterOver.replace(/\s+/g, ' '));

  // 切换下一案卷再切回
  await page.locator('#next').click();
  await page.waitForFunction(
    () => document.querySelector('#preset-label')?.textContent?.includes('奖学金钻空子'),
    undefined,
    { timeout: 10_000 },
  );
  check('下一案卷切到奖学金钻空子', true);
  await page.locator('#prev').click();
  await page.waitForFunction(
    () => document.querySelector('#preset-label')?.textContent?.includes('社团排班惨案'),
    undefined,
    { timeout: 10_000 },
  );
  check('上一案卷切回社团排班惨案', true);

  await page.waitForTimeout(300);
} finally {
  await browser.close();
}

console.log(`[verify:single] 控制台 error 数: ${errors.length}`);
for (const item of errors) console.log(`  ! ${item}`);
if (errors.length) failures.push('控制台零 error');

if (failures.length) {
  console.error(`[verify:single] FAIL: ${failures.join('；')}`);
  process.exit(1);
}
console.log('[verify:single] PASS: file:// 首屏、托底案卷与手牌交互正常，控制台零 error');

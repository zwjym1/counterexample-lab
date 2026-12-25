import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'verify_shots');
const PORT = 4284;
const BASE_URL = `http://127.0.0.1:${PORT}`;

function startServer() {
  return spawn(
    'npx',
    ['vite', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort', '--bypass-lock'],
    { cwd: root, shell: true, stdio: 'ignore' },
  );
}

function stopServer(child) {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {
      // 进程可能已退出
    }
  } else {
    child.kill('SIGTERM');
  }
}

async function waitForServer(timeoutMs = 30_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(BASE_URL);
      if (response.ok) return;
    } catch {
      // 服务尚未就绪
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Vite dev server not ready at ${BASE_URL}`);
}

async function main() {
  mkdirSync(outDir, { recursive: true });
  const server = startServer();
  let browser = null;
  try {
    await waitForServer();
    browser = await chromium.launch({
      headless: true,
      args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto(BASE_URL);
    await page.locator('.tour-layer').waitFor();
    const shot = async (name) => {
      const file = path.join(outDir, name);
      await page.screenshot({ path: file, fullPage: false });
      console.log(file);
    };
    await page.waitForTimeout(700);
    await shot('guide-step1.png');

    await page.locator('.tour-next').click();
    await page.locator('.tour-card[data-step="2"]').waitFor();
    await page.waitForTimeout(500);
    await shot('guide-step2.png');

    await page.locator('.tour-next').click();
    await page.locator('.tour-card[data-step="3"]').waitFor();
    await page.waitForFunction(() => window.__counterexampleLab.isRuleCardsSettled(), null, { timeout: 20_000 });
    await page.waitForFunction(() => {
      const card = document.querySelector('.tour-card')?.getBoundingClientRect();
      const hole = document.querySelector('.tour-hole')?.getBoundingClientRect();
      return Boolean(card && hole && card.bottom <= hole.top && card.top > 0);
    }, null, { timeout: 10_000 });
    await page.waitForTimeout(600);
    await shot('guide-step3.png');

    if (errors.length) throw new Error(`控制台出现错误:\n${errors.join('\n')}`);
    await context.close();
  } finally {
    if (browser) await browser.close();
    stopServer(server);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

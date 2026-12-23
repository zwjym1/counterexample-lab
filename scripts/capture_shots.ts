import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { chromium, type Page } from "@playwright/test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "verify_shots");

const PORT = 4184;
const BASE_URL = `http://127.0.0.1:${PORT}`;

const VIEWPORTS = [
  { name: "1920x1080", width: 1920, height: 1080 },
  { name: "1440x900", width: 1440, height: 900 },
] as const;

function startServer(): ChildProcess {
  return spawn(
    "npx",
    ["vite", "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"],
    { cwd: root, shell: true, stdio: "ignore" },
  );
}

function stopServer(child: ChildProcess): void {
  if (!child.pid) {
    return;
  }
  if (process.platform === "win32") {
    try {
      execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
      });
    } catch {
      // 进程可能已退出
    }
  } else {
    child.kill("SIGTERM");
  }
}

async function waitForServer(timeoutMs = 30_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(BASE_URL);
      if (response.ok) {
        return;
      }
    } catch {
      // 服务尚未就绪
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Vite dev server not ready at ${BASE_URL}`);
}

async function settle(page: Page, extraMs = 200): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts?.ready;
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
  });
  await page.waitForTimeout(extraMs);
}

async function waitVerdict(page: Page, verdict: string): Promise<void> {
  await page.waitForFunction(
    (expected) => document.querySelector(".verdict-title")?.textContent === expected,
    verdict,
  );
}

async function captureViewport(
  browser: Awaited<ReturnType<typeof chromium.launch>>,
  viewport: (typeof VIEWPORTS)[number],
): Promise<string[]> {
  const written: string[] = [];
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  await page.goto(BASE_URL);
  await page.locator(".preset-list [data-preset-id='preset_1'].is-active").waitFor();
  await settle(page);

  const shot = async (stage: string): Promise<void> => {
    const file = `${stage}-${viewport.name}.png`;
    await page.screenshot({ path: path.join(outDir, file), fullPage: true });
    written.push(file);
  };

  // 阶段 1：攻破反例（预设 1 初始规则，荒谬度 70）
  await page.locator('[data-action="run"]').click();
  await waitVerdict(page, "COUNTEREXAMPLE_FOUND");
  await settle(page);
  await shot("01_counterexample-found");

  // 阶段 2：QED 验证（叠加 R4-R6 补丁后零反例闭环）
  for (let index = 0; index < 3; index += 1) {
    await page.locator('[data-action="add-patch"]').click();
  }
  await page.locator('[data-action="run"]').click();
  await waitVerdict(page, "QED_VERIFIED");
  await settle(page);
  await shot("02_qed-verified");

  // 阶段 3：UNSAT + MUS（叠加 R7 后最小冲突核 R3, R5, R7 高亮与逐条删除验证）
  await page.locator('[data-action="toggle-over"]').click();
  await page.locator('[data-action="run"]').click();
  await waitVerdict(page, "UNSAT_CONFLICT");
  await page.waitForFunction(
    () => document.querySelectorAll(".panel[aria-label='预设与规则集'] .rule-item.is-mus").length === 3,
  );
  await settle(page);
  await shot("03_unsat-mus");

  await context.close();
  return written;
}

async function main(): Promise<void> {
  mkdirSync(outDir, { recursive: true });
  const server = startServer();
  let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;
  try {
    await waitForServer();
    browser = await chromium.launch({ headless: true });
    const files: string[] = [];
    for (const viewport of VIEWPORTS) {
      files.push(...(await captureViewport(browser, viewport)));
    }
    console.log(`verify_shots ready (${files.length} files):`);
    for (const file of files) {
      console.log(`  ${file}`);
    }
  } finally {
    if (browser) {
      await browser.close();
    }
    stopServer(server);
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

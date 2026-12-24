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
  { name: "1280x720", width: 1280, height: 720 },
  { name: "1440x900", width: 1440, height: 900 },
] as const;

function startServer(): ChildProcess {
  return spawn(
    "npx",
    ["vite", "--host", "127.0.0.1", "--port", String(PORT), "--strictPort", "--bypass-lock"],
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

async function waitResult(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const api = (window as unknown as { __counterexampleLab?: { getState: () => { result: unknown } } })
        .__counterexampleLab;
      return Boolean(api?.getState().result);
    },
    null,
    { timeout: 15_000 },
  );
}

async function waitVerdict(page: Page, verdict: string): Promise<void> {
  await page.waitForFunction(
    (expected) => {
      const api = (
        window as unknown as {
          __counterexampleLab?: { getState: () => { result: { verdict: string } | null } };
        }
      ).__counterexampleLab;
      return api?.getState().result?.verdict === expected;
    },
    verdict,
    { timeout: 15_000 },
  );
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
  await page.waitForFunction(() =>
    Boolean((window as unknown as { __counterexampleLab?: unknown }).__counterexampleLab),
  );
  await waitResult(page);
  await settle(page, 2400);

  const shot = async (stage: string): Promise<void> => {
    const file = `${stage}-${viewport.name}.png`;
    await page.screenshot({ path: path.join(outDir, file), fullPage: false });
    written.push(file);
  };

  // 阶段 1：找漏洞（预设 1 初始规则，荒谬度 70，筹码砸格 + 冒汗红脸 + 裁决牌）
  await waitVerdict(page, "COUNTEREXAMPLE_FOUND");
  await shot("01_counterexample-found");

  // 阶段 2：补规则（R4-R6 拍落桌侧，筹码弹簧回位，棋子微笑绿标，压力表回落）
  for (const ruleId of ["R4", "R5", "R6"]) {
    await page.locator(`.patch-chip[data-patch-id="${ruleId}"]`).click();
    await settle(page, 600);
  }
  await waitVerdict(page, "QED_VERIFIED");
  await settle(page, 2200);
  await shot("02_qed-verified");

  // 阶段 2b：全息逻辑法庭蓝图 + X-Ray 目标函数轨迹（QED 上下文中目标轨迹有数据）
  await page.locator('[data-mode="blueprint"]').click();
  await settle(page, 900);
  await page.locator('[data-xray-tab="objective"]').click();
  await settle(page, 350);
  await shot("02b_blueprint-xray-objective");

  // 阶段 3：抓冲突（叠加 R7 过度约束 → UNSAT，MUS R3/R5/R7 高亮 + 红色 3D 锁链 + 删除按钮）
  await page.keyboard.press("Escape");
  await settle(page, 700);
  await page.locator('.patch-chip[data-over="true"]').click();
  await waitVerdict(page, "UNSAT_CONFLICT");
  await settle(page, 2400);
  await shot("03_unsat-mus-chain");

  // 阶段 3b：全息蓝图下的 MUS 推演树
  await page.keyboard.press("t");
  await settle(page, 900);
  await shot("03b_blueprint-xray-mus");
  await page.keyboard.press("Escape");
  await settle(page, 700);

  // 阶段 4：点击冲突牌右上角删除按钮 → 锁链崩断，重排合法解
  await page.waitForFunction(
    () => {
      const api = (
        window as unknown as { __counterexampleLab?: { isRuleCardsSettled: () => boolean } }
      ).__counterexampleLab;
      return api?.isRuleCardsSettled() ?? false;
    },
    null,
    { timeout: 15_000 },
  );
  const point = await page.evaluate(() => {
    const api = (
      window as unknown as {
        __counterexampleLab: {
          getDeleteScreenPoint: (ruleId: string) => { x: number; y: number } | null;
        };
      }
    ).__counterexampleLab;
    return api.getDeleteScreenPoint("R3");
  });
  if (point) {
    await page.mouse.click(point.x, point.y);
    await waitVerdict(page, "QED_VERIFIED");
    await settle(page, 2400);
    await shot("04_chain-broken-legal-solution");
  }

  // 阶段 5：奖学金评优场景（领奖台 + 金币勋章）
  await page.locator('.scene-tab[data-scene="scholarship"]').click();
  await waitVerdict(page, "COUNTEREXAMPLE_FOUND");
  await settle(page, 2400);
  await shot("05_scholarship-scene");

  // 阶段 6：毕业学分场景（学分积木槽）
  await page.locator('.scene-tab[data-scene="credits"]').click();
  await waitVerdict(page, "COUNTEREXAMPLE_FOUND");
  await settle(page, 2400);
  await shot("06_credits-scene");

  // 阶段 7：20 条规则瞬间死锁
  await page.locator('.script-capsule[data-script="deadlock20"]').click();
  await waitVerdict(page, "UNSAT_CONFLICT");
  await settle(page, 2400);
  await shot("07_deadlock-20-rules");

  await context.close();
  return written;
}

async function main(): Promise<void> {
  mkdirSync(outDir, { recursive: true });
  const server = startServer();
  let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;
  try {
    await waitForServer();
    browser = await chromium.launch({
      headless: true,
      args: [
        "--use-gl=angle",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
        "--ignore-gpu-blocklist",
      ],
    });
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

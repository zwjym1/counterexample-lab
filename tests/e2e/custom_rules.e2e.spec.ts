import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

interface LabState {
  presetKey: string;
  presetId: string;
  rules: Array<{ ruleId: string }>;
  result: { verdict: string; absurdityScore?: number; musRuleIds?: string[] } | null;
  musIds: string[];
}

const samplePath = path.resolve(process.cwd(), "docs/sample-custom-rules.json");
const sampleRaw = fs.readFileSync(samplePath, "utf-8");

async function openApp(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem("counterexample-lab.onboarding-guide.v1", "1"));
  await page.goto("/");
  await expect(page.locator("#next")).toBeVisible();
  await page.waitForFunction(
    () =>
      Boolean(
        (
          window as unknown as {
            __counterexampleLab?: { getState: () => { result: unknown } };
          }
        ).__counterexampleLab?.getState().result,
      ),
  );
}

async function getState(page: Page): Promise<LabState> {
  return page.evaluate(() => {
    const api = (
      window as unknown as { __counterexampleLab: { getState: () => LabState } }
    ).__counterexampleLab;
    return api.getState();
  });
}

async function waitVerdict(page: Page, verdict: string): Promise<void> {
  await page.waitForFunction(
    (expected) =>
      (
        window as unknown as {
          __counterexampleLab: { getState: () => { result: { verdict: string } | null } };
        }
      ).__counterexampleLab.getState().result?.verdict === expected,
    verdict,
  );
}

test.describe("自定义规则集导入验收", () => {
  test("导入本地 JSON → 三阶段判定 → 删除冲突牌解链 → 切回内置预设", async ({ page }) => {
    await openApp(page);

    // 打开导入弹窗，选择本地 JSON 文件后内容进入输入框
    await page.locator("#import-open").click();
    await expect(page.locator("#import-modal")).toHaveClass(/is-open/);
    await page.locator("#custom-file-input").setInputFiles(samplePath);
    await expect(page.locator("#custom-json-input")).toHaveValue(/custom_shift_demo/);
    await expect(page.locator("#import-file-name")).toHaveText("sample-custom-rules.json");

    await page.locator("#import-submit").click();
    await page.waitForFunction(
      () =>
        (
          window as unknown as {
            __counterexampleLab: { getState: () => { presetKey: string; result: unknown } };
          }
        ).__counterexampleLab.getState().presetKey === "custom" &&
        Boolean(
          (window as unknown as { __counterexampleLab: { getState: () => { result: unknown } } })
            .__counterexampleLab.getState().result,
        ),
    );
    await expect(page.locator("#import-modal")).not.toHaveClass(/is-open/);
    await expect(page.locator("#preset-label")).toContainText("自定义值班规则示例");
    await expect(page.locator("#preset-label")).toHaveClass(/is-custom/);
    await expect(page.locator("#write")).toBeVisible();

    let state = await getState(page);
    expect(state.presetId).toBe("custom_shift_demo");
    expect(state.rules.map((rule) => rule.ruleId)).toEqual(["C1", "C2"]);

    // 阶段①：初始规则攻破反例，荒谬度 60
    await waitVerdict(page, "COUNTEREXAMPLE_FOUND");
    state = await getState(page);
    expect(state.result?.absurdityScore).toBe(60);
    await expect(page.locator("#verdict-banner")).toContainText("离谱指数 60 / 100");

    // 阶段②：叠加 P1-P3 补丁后 QED
    for (const ruleId of ["P1", "P2", "P3"]) {
      await page.locator(`.patch-chip[data-patch-id="${ruleId}"]`).click();
      await page.waitForFunction(
        (expected) =>
          (
            window as unknown as {
              __counterexampleLab: { getState: () => { rules: Array<{ ruleId: string }> } };
            }
          ).__counterexampleLab.getState().rules.some((rule) => rule.ruleId === expected),
        ruleId,
      );
    }
    await waitVerdict(page, "QED_VERIFIED");
    state = await getState(page);
    expect(state.rules.map((rule) => rule.ruleId)).toEqual(["C1", "C2", "P1", "P2", "P3"]);
    expect(state.result?.absurdityScore).toBe(15);
    await expect(page.locator(".verdict-headline")).toContainText("漏洞已堵住！");

    // 阶段③：叠加 O1 过度约束后 UNSAT，MUS = C1, O1
    await page.locator('.patch-chip[data-over="true"]').click();
    await waitVerdict(page, "UNSAT_CONFLICT");
    state = await getState(page);
    expect(state.musIds).toEqual(["C1", "O1"]);
    await expect(page.locator("#verdict-banner")).toContainText("2 条规矩打起来了！");

    // X-Ray 的 MUS 推演应与内核一致，且两条规则删除后均可解
    const xray = await page.evaluate(() => {
      const api = (
        window as unknown as {
          __counterexampleLab: {
            getXRayData: () => {
              mus: {
                matchesKernel: boolean;
                musIds: string[];
                steps: Array<{ candidateId: string; trialUnsat: boolean; action: string }>;
                verification: Array<{ ruleId: string; satisfiable: boolean; verdict: string }>;
              };
            };
          };
        }
      ).__counterexampleLab;
      return api.getXRayData().mus;
    });
    expect(xray.matchesKernel).toBe(true);
    expect(xray.musIds).toEqual(["C1", "O1"]);
    for (const ruleId of ["C1", "O1"]) {
      const step = xray.steps.find((item) => item.candidateId === ruleId);
      expect(step, `删除 ${ruleId} 的推演步骤应存在`).toBeTruthy();
      expect(step!.trialUnsat).toBe(false);
      expect(step!.action).toBe("retain");
      const check = xray.verification.find((item) => item.ruleId === ruleId);
      expect(check?.satisfiable).toBe(true);
    }

    // 删除冲突牌 O1 → 解链重排 QED（等卡牌拍落/升起动画结束后用真实鼠标点击）
    await page.waitForFunction(
      () =>
        (
          window as unknown as {
            __counterexampleLab: { isRuleCardsSettled: () => boolean };
          }
        ).__counterexampleLab.isRuleCardsSettled(),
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
      return api.getDeleteScreenPoint("O1");
    });
    expect(point, "未取到 O1 删除按钮的投影坐标").not.toBeNull();
    await page.mouse.click(point!.x, point!.y);
    await waitVerdict(page, "QED_VERIFIED");
    state = await getState(page);
    expect(state.rules.map((rule) => rule.ruleId)).toEqual(["C1", "C2", "P1", "P2", "P3"]);
    expect(state.result?.absurdityScore).toBe(15);

    // 切回内置预设：自定义标识消失、规则与判定重置
    await page.locator('#next').click();
    await page.waitForFunction(
      () =>
        (
          window as unknown as {
            __counterexampleLab: { getState: () => { presetKey: string; result: unknown } };
          }
        ).__counterexampleLab.getState().presetKey === "preset_2" &&
        Boolean(
          (window as unknown as { __counterexampleLab: { getState: () => { result: unknown } } })
            .__counterexampleLab.getState().result,
        ),
    );
    await expect(page.locator("#preset-label")).not.toHaveClass(/is-custom/);
    await expect(page.locator("#preset-label")).toContainText("奖学金钻空子");
    await expect(page.locator("#preset-label")).not.toContainText("自定义");
    state = await getState(page);
    expect(state.rules.map((rule) => rule.ruleId)).toEqual(["R1", "R2"]);
    expect(state.presetId).toBe("preset_2");
  });

  test("校验失败逐字段提示且不改变当前规则集，随后粘贴有效 JSON 可导入", async ({ page }) => {
    await openApp(page);
    await waitVerdict(page, "COUNTEREXAMPLE_FOUND");
    let state = await getState(page);
    expect(state.result?.absurdityScore).toBe(70);

    await page.locator("#import-open").click();

    // 空内容
    await page.locator("#import-submit").click();
    await expect(page.locator(".import-errors")).toContainText("文件内容为空");
    state = await getState(page);
    expect(state.rules.map((rule) => rule.ruleId)).toEqual(["R1", "R2", "R3"]);

    // 非 JSON
    await page.locator("#custom-json-input").fill("{ broken json");
    await page.locator("#import-submit").click();
    await expect(page.locator(".import-errors")).toContainText("JSON 解析失败");
    state = await getState(page);
    expect(state.rules.map((rule) => rule.ruleId)).toEqual(["R1", "R2", "R3"]);

    // 多字段校验错误：整体拒绝，不改变当前规则集与既有判定
    const invalid = {
      presetId: "bad_custom",
      name: "非法规则集",
      variables: [
        { varId: "X", domain: [] },
        { varId: "X", domain: ["A"] },
      ],
      absurdityFormula: "10 * ghost",
      absurdityThreshold: 20,
      initialRules: [
        {
          ruleId: "A1",
          description: "坏规则",
          scope: ["NOPE"],
          operator: "mystery",
          params: {},
        },
      ],
      patchSequenceForQED: [],
      overConstraintForUNSAT: {
        ruleId: "A1",
        description: "重复 ID",
        scope: ["X"],
        operator: "eq",
        params: { value: "A" },
      },
    };
    await page.locator("#custom-json-input").fill(JSON.stringify(invalid));
    await page.locator("#import-submit").click();

    const errors = page.locator(".import-errors");
    await expect(errors).toBeVisible();
    await expect(errors).toContainText("当前规则集未变更");
    await expect(errors).toContainText("variables[0].domain 不能为空");
    await expect(errors).toContainText('变量 ID "X" 重复');
    await expect(errors).toContainText('initialRules[0].scope[0] 引用了未声明的变量 "NOPE"');
    await expect(errors).toContainText('initialRules[0].operator "mystery" 不在支持的算子集合中');
    await expect(errors).toContainText('规则 ID "A1" 重复');
    await expect(errors).toContainText('absurdityFormula 引用了未声明变量或未知标识符 "ghost"');

    // 当前规则集、判定与预设均保持不变，弹窗仍停留
    await expect(page.locator("#import-modal")).toHaveClass(/is-open/);
    state = await getState(page);
    expect(state.presetKey).toBe("preset_1");
    expect(state.presetId).toBe("preset_1");
    expect(state.rules.map((rule) => rule.ruleId)).toEqual(["R1", "R2", "R3"]);
    expect(state.result?.verdict).toBe("COUNTEREXAMPLE_FOUND");
    expect(state.result?.absurdityScore).toBe(70);
    await expect(page.locator("#preset-label")).toContainText("社团排班惨案");

    // 直接粘贴有效 JSON 导入成功
    await page.locator("#custom-json-input").fill(sampleRaw);
    await page.locator("#import-submit").click();
    await page.waitForFunction(
      () =>
        (
          window as unknown as {
            __counterexampleLab: { getState: () => { presetKey: string; result: unknown } };
          }
        ).__counterexampleLab.getState().presetKey === "custom",
    );
    await expect(page.locator(".import-errors")).toHaveCount(0);
    await expect(page.locator("#import-modal")).not.toHaveClass(/is-open/);
    state = await getState(page);
    expect(state.rules.map((rule) => rule.ruleId)).toEqual(["C1", "C2"]);
    await expect(page.locator("#preset-label")).toHaveClass(/is-custom/);
  });
});

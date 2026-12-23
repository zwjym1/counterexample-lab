import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const RULES_PANEL = '.panel[aria-label="预设与规则集"]';
const RESULT_PANEL = '.panel[aria-label="判定结果"]';
const MUS_PANEL = '.panel[aria-label="MUS 与自然语言规则"]';

const samplePath = path.resolve(process.cwd(), "docs/sample-custom-rules.json");
const sampleRaw = fs.readFileSync(samplePath, "utf-8");

async function openApp(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator("h1")).toHaveText("反例实验室 · Counterexample Lab");
  await expect(page.locator(`${RULES_PANEL} .preset-list button`)).toHaveCount(3);
}

async function clickAction(page: Page, action: string): Promise<void> {
  await page.locator(`[data-action="${action}"]`).click();
}

async function runJudge(page: Page): Promise<void> {
  await clickAction(page, "run");
  await expect(page.locator(`${RESULT_PANEL} .verdict`)).toBeVisible();
}

async function expectVerdict(page: Page, verdict: string): Promise<void> {
  await expect(page.locator(`${RESULT_PANEL} .verdict-title`)).toHaveText(verdict);
}

test.describe("自定义规则集导入验收", () => {
  test("导入本地 JSON → 三阶段判定 → 查看 MUS → 切回内置预设", async ({ page }) => {
    await openApp(page);

    // 选择本地 JSON 文件后内容进入输入框
    await page.locator("#custom-file-input").setInputFiles(samplePath);
    await expect(page.locator("#custom-json-input")).toHaveValue(/custom_shift_demo/);

    await clickAction(page, "import-custom");
    await expect(page.locator(".topbar .custom-badge")).toHaveText("自定义规则集");
    await expect(page.locator(".topbar")).toContainText("自定义值班规则示例");
    await expect(page.locator(`${RULES_PANEL} [data-custom="true"]`)).toHaveClass(/is-active/);
    await expect(page.locator(`${RULES_PANEL} [data-preset-id="preset_1"]`)).not.toHaveClass(/is-active/);
    await expect(page.locator(`${RULES_PANEL} .rule-list .rule-id`)).toHaveText(["C1", "C2"]);
    await expect(page.locator(`${RULES_PANEL} h2`).nth(1)).toHaveText("当前规则集（2 条）");
    await expect(page.locator(".import-success")).toContainText("已导入自定义规则集");

    // 阶段①：初始规则攻破反例
    await runJudge(page);
    await expectVerdict(page, "COUNTEREXAMPLE_FOUND");
    await expect(page.locator(`${RESULT_PANEL} .verdict--counterexample .score`)).toHaveText("60");
    await expect(page.locator(`${RESULT_PANEL} .kv`)).toContainText("C1, C2");
    await expect(page.locator(`${RESULT_PANEL} .assignment tbody tr`)).toHaveCount(4);

    // 阶段②：叠加 P1-P3 补丁后 QED
    await clickAction(page, "add-patch");
    await clickAction(page, "add-patch");
    await clickAction(page, "add-patch");
    await expect(page.locator(`${RULES_PANEL} .rule-list .rule-id`)).toHaveText([
      "C1",
      "C2",
      "P1",
      "P2",
      "P3",
    ]);
    await expect(page.locator('[data-action="add-patch"]')).toBeDisabled();
    await runJudge(page);
    await expectVerdict(page, "QED_VERIFIED");
    await expect(page.locator(`${RESULT_PANEL} .verdict--qed`)).toContainText("15（< 25）");
    await expect(page.locator(`${RESULT_PANEL} .assignment tbody tr`)).toHaveCount(4);

    // 阶段③：叠加 O1 过度约束后 UNSAT 并查看 MUS
    await clickAction(page, "toggle-over");
    await expect(page.locator(`${RULES_PANEL} .rule-list .rule-id`)).toHaveText([
      "C1",
      "C2",
      "P1",
      "P2",
      "P3",
      "O1",
    ]);
    await expect(
      page.locator(`${RULES_PANEL} .rule-item:has(.rule-id:text-is("O1")) .tag`),
    ).toHaveText("过度约束");
    await runJudge(page);
    await expectVerdict(page, "UNSAT_CONFLICT");
    await expect(page.locator(`${RESULT_PANEL} .verdict--unsat .chip`)).toHaveText(["C1", "O1"]);
    await expect(page.locator(`${RULES_PANEL} .rule-item.is-mus .rule-id`)).toHaveText(["C1", "O1"]);

    const musItems = page.locator(`${MUS_PANEL} .mus-item`);
    await expect(musItems).toHaveCount(2);
    await expect(musItems.nth(0)).toContainText("删除 C1 → 可满足：是，判定 QED_VERIFIED");
    await expect(musItems.nth(1)).toContainText("删除 O1 → 可满足：是，判定 QED_VERIFIED");
    await expect(page.locator(MUS_PANEL)).toContainText("MUS 规则 ID：C1, O1");

    // 切回内置预设：顶栏标记消失、规则与判定重置
    await page.locator(`${RULES_PANEL} [data-preset-id="preset_2"]`).click();
    await expect(page.locator(`${RULES_PANEL} [data-preset-id="preset_2"]`)).toHaveClass(/is-active/);
    await expect(page.locator(`${RULES_PANEL} [data-custom="true"]`)).not.toHaveClass(/is-active/);
    await expect(page.locator(".topbar .custom-badge")).toHaveCount(0);
    await expect(page.locator(".topbar")).toContainText("奖学金评优规则");
    await expect(page.locator(".topbar")).toContainText("preset_2");
    await expect(page.locator(`${RULES_PANEL} .rule-list .rule-id`)).toHaveText(["R1", "R2"]);
    await expect(page.locator(`${RESULT_PANEL} .verdict`)).toHaveCount(0);
    await expect(page.locator(RESULT_PANEL)).toContainText("尚未运行");
  });

  test("校验失败逐字段提示且不改变当前规则集，随后粘贴有效 JSON 可导入", async ({ page }) => {
    await openApp(page);

    // 先运行内置预设 1，得到既有结果
    await runJudge(page);
    await expectVerdict(page, "COUNTEREXAMPLE_FOUND");
    await expect(page.locator(`${RESULT_PANEL} .verdict--counterexample .score`)).toHaveText("70");

    // 空内容
    await clickAction(page, "import-custom");
    await expect(page.locator(".import-errors")).toContainText("文件内容为空");
    await expect(page.locator(`${RULES_PANEL} .rule-list .rule-id`)).toHaveText(["R1", "R2", "R3"]);

    // 非 JSON
    await page.locator("#custom-json-input").fill("{ broken json");
    await clickAction(page, "import-custom");
    await expect(page.locator(".import-errors")).toContainText("JSON 解析失败");
    await expect(page.locator(`${RULES_PANEL} .rule-list .rule-id`)).toHaveText(["R1", "R2", "R3"]);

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
    await clickAction(page, "import-custom");

    const errors = page.locator(".import-errors");
    await expect(errors).toBeVisible();
    await expect(errors).toContainText("当前规则集未变更");
    await expect(errors).toContainText("variables[0].domain 不能为空");
    await expect(errors).toContainText('变量 ID "X" 重复');
    await expect(errors).toContainText('initialRules[0].scope[0] 引用了未声明的变量 "NOPE"');
    await expect(errors).toContainText('initialRules[0].operator "mystery" 不在支持的算子集合中');
    await expect(errors).toContainText('规则 ID "A1" 重复');
    await expect(errors).toContainText('absurdityFormula 引用了未声明变量或未知标识符 "ghost"');

    // 当前规则集、顶栏与既有判定均保持不变
    await expect(page.locator(`${RULES_PANEL} [data-preset-id="preset_1"]`)).toHaveClass(/is-active/);
    await expect(page.locator(`${RULES_PANEL} .rule-list .rule-id`)).toHaveText(["R1", "R2", "R3"]);
    await expect(page.locator(".topbar")).toContainText("社团/实验室排班规则");
    await expect(page.locator(".topbar .custom-badge")).toHaveCount(0);
    await expect(page.locator(`${RULES_PANEL} [data-custom="true"]`)).toHaveCount(0);
    await expectVerdict(page, "COUNTEREXAMPLE_FOUND");
    await expect(page.locator(`${RESULT_PANEL} .verdict--counterexample .score`)).toHaveText("70");

    // 直接粘贴有效 JSON 导入成功
    await page.locator("#custom-json-input").fill(sampleRaw);
    await clickAction(page, "import-custom");
    await expect(page.locator(".import-errors")).toHaveCount(0);
    await expect(page.locator(".topbar .custom-badge")).toHaveText("自定义规则集");
    await expect(page.locator(`${RULES_PANEL} .rule-list .rule-id`)).toHaveText(["C1", "C2"]);
    await expect(page.locator(`${RESULT_PANEL} .verdict`)).toHaveCount(0);
  });
});

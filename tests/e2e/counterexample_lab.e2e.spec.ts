import { expect, test, type Page } from "@playwright/test";

const PRESET_NAMES = {
  preset_1: "社团/实验室排班规则",
  preset_2: "奖学金评优规则",
  preset_3: "毕业学分与选课规则",
} as const;

type PresetId = keyof typeof PRESET_NAMES;

const RULES_PANEL = '.panel[aria-label="预设与规则集"]';
const RESULT_PANEL = '.panel[aria-label="判定结果"]';
const MUS_PANEL = '.panel[aria-label="MUS 与自然语言规则"]';

async function openApp(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator("h1")).toHaveText("反例实验室 · Counterexample Lab");
  await expect(page.locator(`${RULES_PANEL} .preset-list button`)).toHaveCount(3);
}

async function switchPreset(page: Page, presetId: PresetId): Promise<void> {
  await page.locator(`${RULES_PANEL} [data-preset-id="${presetId}"]`).click();
  await expect(page.locator(`${RULES_PANEL} [data-preset-id="${presetId}"]`)).toHaveClass(/is-active/);
  await expect(page.locator(".topbar")).toContainText(PRESET_NAMES[presetId]);
  await expect(page.locator(".topbar")).toContainText(presetId);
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

async function applyAllPatches(page: Page, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await clickAction(page, "add-patch");
  }
  await expect(page.locator('[data-action="add-patch"]')).toBeDisabled();
  await expect(page.locator('[data-action="add-patch"]')).toContainText("补丁已全部叠加");
}

async function expectRuleIds(page: Page, expected: string[]): Promise<void> {
  await expect(page.locator(`${RULES_PANEL} .rule-list .rule-id`)).toHaveText(expected);
}

async function expectMusHighlight(page: Page, expected: string[]): Promise<void> {
  await expect(page.locator(`${RULES_PANEL} .rule-item.is-mus .rule-id`)).toHaveText(expected);
  const highlighted = page.locator(`${RULES_PANEL} .rule-item.is-mus`);
  await expect(highlighted).toHaveCount(expected.length);
  for (let index = 0; index < expected.length; index += 1) {
    await expect(highlighted.nth(index).locator('.tag--danger:text-is("MUS")')).toHaveText("MUS");
  }
}

test.describe("Counterexample Lab 无头验收", () => {
  test("三套预设切换：名称、规则集与判定状态正确重置", async ({ page }) => {
    await openApp(page);

    // 预设 1 默认激活
    await expect(page.locator(`${RULES_PANEL} [data-preset-id="preset_1"]`)).toHaveClass(/is-active/);
    await expect(page.locator(".topbar")).toContainText(PRESET_NAMES.preset_1);
    await expectRuleIds(page, ["R1", "R2", "R3"]);
    await expect(page.locator(`${RULES_PANEL} h2`).nth(1)).toHaveText("当前规则集（3 条）");

    // 先跑出判定，切换预设后判定应被清空
    await runJudge(page);
    await expectVerdict(page, "COUNTEREXAMPLE_FOUND");

    await switchPreset(page, "preset_2");
    await expectRuleIds(page, ["R1", "R2"]);
    await expect(page.locator(`${RULES_PANEL} h2`).nth(1)).toHaveText("当前规则集（2 条）");
    await expect(page.locator(`${RULES_PANEL} [data-action="add-patch"]`)).toContainText("叠加补丁 R3");
    await expect(page.locator(`${RESULT_PANEL} .verdict`)).toHaveCount(0);
    await expect(page.locator(RESULT_PANEL)).toContainText("尚未运行");

    await switchPreset(page, "preset_3");
    await expectRuleIds(page, ["R1", "R2"]);
    await expect(page.locator(`${RULES_PANEL} [data-action="add-patch"]`)).toContainText("叠加补丁 R3");

    await switchPreset(page, "preset_1");
    await expectRuleIds(page, ["R1", "R2", "R3"]);
    await expect(page.locator(`${RESULT_PANEL} .verdict`)).toHaveCount(0);
  });

  test("预设 1 三阶段：荒谬度 70 → QED → UNSAT 且 MUS 为 R3, R5, R7", async ({ page }) => {
    await openApp(page);

    // 阶段①：初始规则攻破反例，荒谬度 70
    await runJudge(page);
    await expectVerdict(page, "COUNTEREXAMPLE_FOUND");
    await expect(page.locator(`${RESULT_PANEL} .verdict--counterexample .score`)).toHaveText("70");
    await expect(page.locator(`${RESULT_PANEL} .verdict--counterexample`)).toContainText(
      "荒谬度分数 / 阈值 20",
    );
    await expect(page.locator(`${RESULT_PANEL} .kv`)).toContainText("R1, R2, R3");
    await expect(page.locator(`${RESULT_PANEL} .assignment tbody tr`)).toHaveCount(5);

    // 阶段②：叠加 R4-R6 补丁后 QED_VERIFIED
    await clickAction(page, "add-patch");
    await expectRuleIds(page, ["R1", "R2", "R3", "R4"]);
    await clickAction(page, "add-patch");
    await expectRuleIds(page, ["R1", "R2", "R3", "R4", "R5"]);
    await clickAction(page, "add-patch");
    await expectRuleIds(page, ["R1", "R2", "R3", "R4", "R5", "R6"]);
    await expect(page.locator('[data-action="add-patch"]')).toBeDisabled();

    await runJudge(page);
    await expectVerdict(page, "QED_VERIFIED");
    await expect(page.locator(`${RESULT_PANEL} .verdict--qed`)).toContainText("10（< 20）");
    await expect(page.locator(`${RESULT_PANEL} .kv`)).toContainText("R1, R2, R3, R4, R5, R6");
    await expect(page.locator(`${RESULT_PANEL} .assignment tbody tr`)).toHaveCount(5);

    // 阶段③：叠加过度约束 R7 后 UNSAT_CONFLICT，MUS = [R3, R5, R7]
    await clickAction(page, "toggle-over");
    await expectRuleIds(page, ["R1", "R2", "R3", "R4", "R5", "R6", "R7"]);
    await expect(
      page.locator(`${RULES_PANEL} .rule-item:has(.rule-id:text-is("R7")) .tag`),
    ).toHaveText("过度约束");

    await runJudge(page);
    await expectVerdict(page, "UNSAT_CONFLICT");
    await expect(page.locator(`${RESULT_PANEL} .verdict--unsat .chip`)).toHaveText([
      "R3",
      "R5",
      "R7",
    ]);

    // MUS 高亮：左侧规则列表高亮 3 条并打 MUS 标签
    await expectMusHighlight(page, ["R3", "R5", "R7"]);

    // 逐条删除验证：删除任一条均恢复可满足，并展示对应判定
    const musItems = page.locator(`${MUS_PANEL} .mus-item`);
    await expect(musItems).toHaveCount(3);
    await expect(musItems.nth(0)).toContainText("删除 R3 → 可满足：是，判定 QED_VERIFIED");
    await expect(musItems.nth(1)).toContainText(
      "删除 R5 → 可满足：是，判定 COUNTEREXAMPLE_FOUND",
    );
    await expect(musItems.nth(2)).toContainText("删除 R7 → 可满足：是，判定 QED_VERIFIED");
    await expect(page.locator(MUS_PANEL)).toContainText("MUS 规则 ID：R3, R5, R7");

    // 移除过度约束后恢复 QED，高亮消失
    await clickAction(page, "toggle-over");
    await runJudge(page);
    await expectVerdict(page, "QED_VERIFIED");
    await expect(page.locator(`${RULES_PANEL} .rule-item.is-mus`)).toHaveCount(0);
    await expect(page.locator(`${MUS_PANEL} .mus-item`)).toHaveCount(0);
  });

  test("预设 2 三阶段：荒谬度 110 → QED → UNSAT 且 MUS 为 R2, R6", async ({ page }) => {
    await openApp(page);
    await switchPreset(page, "preset_2");

    await runJudge(page);
    await expectVerdict(page, "COUNTEREXAMPLE_FOUND");
    await expect(page.locator(`${RESULT_PANEL} .verdict--counterexample .score`)).toHaveText("110");
    const assignment = page.locator(`${RESULT_PANEL} .assignment`);
    await expect(assignment).toContainText("gpa_x10");
    await expect(assignment).toContainText("25");
    await expect(assignment).toContainText("papers");
    await expect(assignment).toContainText("vol_hrs");
    await expect(assignment).toContainText("300");
    await expect(assignment).toContainText("penalty");
    await expect(page.locator(`${RESULT_PANEL} .assignment tbody tr`)).toHaveCount(4);

    await applyAllPatches(page, 3);
    await expectRuleIds(page, ["R1", "R2", "R3", "R4", "R5"]);
    await runJudge(page);
    await expectVerdict(page, "QED_VERIFIED");
    await expect(page.locator(`${RESULT_PANEL} .verdict--qed`)).toContainText("15（< 25）");

    await clickAction(page, "toggle-over");
    await expectRuleIds(page, ["R1", "R2", "R3", "R4", "R5", "R6"]);
    await runJudge(page);
    await expectVerdict(page, "UNSAT_CONFLICT");
    await expect(page.locator(`${RESULT_PANEL} .verdict--unsat .chip`)).toHaveText(["R2", "R6"]);
    await expectMusHighlight(page, ["R2", "R6"]);

    const musItems = page.locator(`${MUS_PANEL} .mus-item`);
    await expect(musItems).toHaveCount(2);
    await expect(musItems.nth(0)).toContainText("删除 R2 → 可满足：是，判定 QED_VERIFIED");
    await expect(musItems.nth(1)).toContainText("删除 R6 → 可满足：是，判定 QED_VERIFIED");
    await expect(page.locator(MUS_PANEL)).toContainText("MUS 规则 ID：R2, R6");
  });

  test("预设 3 三阶段：荒谬度 110 → QED → UNSAT 且 MUS 为 R2, R3, R5, R6", async ({ page }) => {
    await openApp(page);
    await switchPreset(page, "preset_3");

    await runJudge(page);
    await expectVerdict(page, "COUNTEREXAMPLE_FOUND");
    await expect(page.locator(`${RESULT_PANEL} .verdict--counterexample .score`)).toHaveText("110");

    await applyAllPatches(page, 3);
    await expectRuleIds(page, ["R1", "R2", "R3", "R4", "R5"]);
    await runJudge(page);
    await expectVerdict(page, "QED_VERIFIED");
    await expect(page.locator(`${RESULT_PANEL} .verdict--qed`)).toContainText("22（< 30）");

    await clickAction(page, "toggle-over");
    await expectRuleIds(page, ["R1", "R2", "R3", "R4", "R5", "R6"]);
    await runJudge(page);
    await expectVerdict(page, "UNSAT_CONFLICT");
    await expect(page.locator(`${RESULT_PANEL} .verdict--unsat .chip`)).toHaveText([
      "R2",
      "R3",
      "R5",
      "R6",
    ]);
    await expectMusHighlight(page, ["R2", "R3", "R5", "R6"]);

    const musItems = page.locator(`${MUS_PANEL} .mus-item`);
    await expect(musItems).toHaveCount(4);
    await expect(musItems.nth(0)).toContainText("删除 R2 → 可满足：是，判定 QED_VERIFIED");
    await expect(musItems.nth(1)).toContainText(
      "删除 R3 → 可满足：是，判定 COUNTEREXAMPLE_FOUND",
    );
    await expect(musItems.nth(2)).toContainText(
      "删除 R5 → 可满足：是，判定 COUNTEREXAMPLE_FOUND",
    );
    await expect(musItems.nth(3)).toContainText("删除 R6 → 可满足：是，判定 QED_VERIFIED");
    await expect(page.locator(MUS_PANEL)).toContainText("MUS 规则 ID：R2, R3, R5, R6");
  });

  test("自然语言规则：零 Key 正则降级并生成规则", async ({ page }) => {
    await openApp(page);

    // 预设 1：排班类自然语言 → max_load_lte / no_consecutive
    await page
      .locator("#nl-input")
      .fill("每人最多值班 2 次；禁止连续值班");
    await clickAction(page, "compile-nl");

    const output = page.locator(`${MUS_PANEL} .nl-output`);
    await expect(output).toBeVisible();
    await expect(output).toContainText("local-regex-fallback");
    await expect(output).toContainText("fallbackUsed=true");
    await expect(output.locator(".rule-item")).toHaveCount(2);
    await expect(output.locator(".rule-item .rule-id")).toHaveText(["N1", "N2"]);
    await expect(output.locator(".rule-item").nth(0)).toContainText("max_load_lte");
    await expect(output.locator(".rule-item").nth(1)).toContainText("no_consecutive");
    await expectRuleIds(page, ["R1", "R2", "R3", "N1", "N2"]);
    await expect(page.locator(`${RULES_PANEL} .rule-item .tag--warn`)).toHaveCount(2);
    await expect(page.locator(`${RULES_PANEL} .rule-item .tag--warn`).first()).toHaveText("自然语言");

    // 清空自然语言规则
    await clickAction(page, "clear-custom");
    await expectRuleIds(page, ["R1", "R2", "R3"]);
    await expect(page.locator(`${MUS_PANEL} .nl-output`)).toHaveCount(0);

    // 预设 2：数值阈值 / 零处分 / 论文数量
    await switchPreset(page, "preset_2");
    await page.locator("#nl-input").fill("GPA 至少 3.5；零处分；论文至少 1 篇");
    await clickAction(page, "compile-nl");

    const output2 = page.locator(`${MUS_PANEL} .nl-output`);
    await expect(output2).toContainText("local-regex-fallback");
    await expect(output2).toContainText("fallbackUsed=true");
    await expect(output2.locator(".rule-item")).toHaveCount(3);
    await expect(output2.locator(".rule-item .rule-id")).toHaveText(["N1", "N2", "N3"]);
    await expect(output2.locator(".rule-item .tag")).toHaveText(["gte", "eq", "gte"]);
    await expectRuleIds(page, ["R1", "R2", "N1", "N2", "N3"]);
    await expect(page.locator(`${RULES_PANEL} .rule-item .tag--warn`)).toHaveCount(3);

    // 生成规则参与判定（可正常运行并给出结论）
    await runJudge(page);
    await expect(page.locator(`${RESULT_PANEL} .verdict-title`)).toHaveText(
      /COUNTEREXAMPLE_FOUND|QED_VERIFIED|UNSAT_CONFLICT/,
    );

    // 重置规则集：自定义规则、编译输出与输入框一并清空
    await clickAction(page, "reset-rules");
    await expectRuleIds(page, ["R1", "R2"]);
    await expect(page.locator(`${MUS_PANEL} .nl-output`)).toHaveCount(0);
    await expect(page.locator("#nl-input")).toHaveValue("");
    await expect(page.locator(`${RESULT_PANEL} .verdict`)).toHaveCount(0);
  });

  test("自然语言输入异常：空输入 / 无法解析 / 无关规则均明确提示未能编译", async ({ page }) => {
    await openApp(page);
    const output = page.locator(`${MUS_PANEL} .nl-output`);

    // 空输入
    await clickAction(page, "compile-nl");
    await expect(output).toBeVisible();
    await expect(output).toContainText("未能编译：未生成任何规则，当前规则集未变更。");
    await expect(output).toContainText("输入为空，未能编译任何规则");
    await expect(output.locator(".rule-item")).toHaveCount(0);
    await expectRuleIds(page, ["R1", "R2", "R3"]);
    await expect(page.locator(`${RULES_PANEL} .rule-item .tag--warn`)).toHaveCount(0);

    // 无法解析的句子
    await page.locator("#nl-input").fill("今天天气不错");
    await clickAction(page, "compile-nl");
    await expect(output).toContainText("未能编译：未生成任何规则，当前规则集未变更。");
    await expect(output).toContainText("未识别的规则片段: 今天天气不错");
    await expect(output.locator(".rule-item")).toHaveCount(0);
    await expectRuleIds(page, ["R1", "R2", "R3"]);
    await expect(page.locator(`${RULES_PANEL} .rule-item .tag--warn`)).toHaveCount(0);

    // 与当前预设变量无关的规则（排班预设里写 GPA）
    await page.locator("#nl-input").fill("GPA 必须 3.5");
    await clickAction(page, "compile-nl");
    await expect(output).toContainText("未能编译：未生成任何规则，当前规则集未变更。");
    await expect(output).toContainText("未识别的规则片段: GPA 必须 3.5");
    await expect(output.locator(".rule-item")).toHaveCount(0);
    await expectRuleIds(page, ["R1", "R2", "R3"]);
    await expect(page.locator(`${RULES_PANEL} .rule-item .tag--warn`)).toHaveCount(0);

    // 同一句在含 GPA 变量的预设 2 上正常编译
    await switchPreset(page, "preset_2");
    await page.locator("#nl-input").fill("GPA 必须 3.5");
    await clickAction(page, "compile-nl");
    const output2 = page.locator(`${MUS_PANEL} .nl-output`);
    await expect(output2).not.toContainText("未能编译");
    await expect(output2.locator(".rule-item")).toHaveCount(1);
    await expect(output2.locator(".rule-item .rule-id")).toHaveText(["N1"]);
    await expectRuleIds(page, ["R1", "R2", "N1"]);
  });

  test("MUS 多冲突核边界：只返回一个 MUS 并提示删除单条仍可能不可满足", async ({ page }) => {
    await openApp(page);
    await page
      .locator("#nl-input")
      .fill("D1 必须由 Alice 值班；D1 必须由 Bob 值班；D2 必须由 Carol 值班；D2 必须由 Dave 值班");
    await clickAction(page, "compile-nl");
    await expectRuleIds(page, ["R1", "R2", "R3", "N1", "N2", "N3", "N4"]);

    await runJudge(page);
    await expectVerdict(page, "UNSAT_CONFLICT");
    await expect(page.locator(`${RESULT_PANEL} .verdict--unsat .chip`)).toHaveText(["N3", "N4"]);
    await expectMusHighlight(page, ["N3", "N4"]);

    const musPanel = page.locator(MUS_PANEL);
    await expect(musPanel).toContainText("当前存在多个冲突核，求解器只返回其中一个极小冲突核");
    await expect(musPanel).not.toContainText("删掉其中任一条即可恢复可满足");
    const musItems = musPanel.locator(".mus-item");
    await expect(musItems).toHaveCount(2);
    await expect(musItems.nth(0)).toContainText("删除 N3 → 可满足：否，判定 UNSAT_CONFLICT");
    await expect(musItems.nth(1)).toContainText("删除 N4 → 可满足：否，判定 UNSAT_CONFLICT");
  });
});

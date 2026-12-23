# Session 4 · E2E 验收与截帧缺陷记录

- 验收方式：Playwright（Chromium headless，1920×1080 与 1440×900 双视口）
- 用例文件：`tests/e2e/counterexample_lab.e2e.spec.ts`
- 截帧脚本：`scripts/capture_shots.ts`（`npm run shots`，输出 `verify_shots/`）
- 内核口径与既有 6 条单测期望值未改动。

## 已修复

| 编号 | 发现 | 根因 | 修复与验证 |
|---|---|---|---|
| F-01 | `npm test` 误收集 `tests/e2e/counterexample_lab.e2e.spec.ts`，Vitest 会执行 Playwright 用例 | `vitest.config.ts` 默认 `include: ['tests/**/*.spec.ts']`，未排除 e2e 目录 | 在 `vitest.config.ts` 增加 `exclude: ['tests/e2e/**', 'node_modules/**', 'dist/**']`；`npm test` 恢复原有 6 条单测全绿 |
| F-02 | 项目缺少 Playwright 依赖与 e2e / 截帧脚本入口，无法直接执行验收 | `package.json` 未声明 `@playwright/test`，也没有 `e2e` / `shots` 脚本与 Playwright 配置 | 安装 `@playwright/test@^1.66.1`；新增 `playwright.config.ts`（双视口项目 + Vite webServer）；`package.json` 增加 `e2e` 与 `shots`；`npm run typecheck` 通过 |
| F-03 | 点击「重置规则集」后自定义规则与编译输出已清空，但右侧自然语言输入框仍残留旧文本，界面状态与规则集不一致 | `reset-rules` 分支重置了 `customRules`、`nextCustomNumber`、`compileOutput`，但未清空 `state.nlText` | `src/ui/app.ts` 的 `reset-rules` 同时清空 `state.nlText`；E2E 自然语言用例补充断言（重置后规则恢复 `R1, R2`、`.nl-output` 消失、`#nl-input` 为空、判定结果清空）并通过 |

## 待定

| 编号 | 事项 | 说明 / 后续建议 |
|---|---|---|
| P-01 | 同项目并行启动多个 Vite dev server 会触发命令锁 | Vite 8 的 `vite:command-lock` 检测到同项目已有 dev 进程时会拒绝启动；本次 `npm run e2e` 与 `npm run shots` 需串行执行，若后续 CI 并行化可复用已有服务或加 `--bypass-lock` |
| P-02 | 自然语言输入框占位示例为跨预设通用文案 | 预设 1（排班）下占位示例中的 GPA / 零处分 / 论文片段会产生“未识别的规则片段”警告，符合本地正则降级预期；是否按当前预设动态切换占位文案待产品确认 |
| P-03 | MUS 逐条删除恢复 SAT 为只读展示 | 当前右栏展示求解器对每条 MUS 规则删除后的实测判定（可满足：是 / 判定结论），未提供实际点击删除规则按钮；本次验收按展示口径覆盖 |

## 验收覆盖摘要

- 三套预设切换：预设 1 / 2 / 3 名称、激活态、规则集（3 / 2 / 2 条）正确，切换后旧判定被清空并回到「尚未运行」。
- 预设 1 三阶段：初始规则 `COUNTEREXAMPLE_FOUND` 荒谬度 70 → 叠加 R4–R6 后 `QED_VERIFIED`（最大荒谬度 10 < 20）→ 叠加 R7 后 `UNSAT_CONFLICT`，MUS 为 `R3, R5, R7`；左侧规则列表高亮 3 条并带 MUS 标签；删除 R3 / R5 / R7 均恢复可满足（判定分别为 `QED_VERIFIED` / `COUNTEREXAMPLE_FOUND` / `QED_VERIFIED`）；移除过度约束后恢复 QED 且高亮消失。
- 预设 2 三阶段：初始反例荒谬度 110 → 补丁后 QED（15 < 25）→ 过度约束后 UNSAT，MUS 为 `R2, R6`；逐条删除 R2 / R6 均恢复可满足（`QED_VERIFIED`）。
- 预设 3 三阶段：初始反例荒谬度 110 → 补丁后 QED（22 < 30）→ 过度约束后 UNSAT，MUS 为 `R2, R3, R5, R6`；逐条删除均恢复可满足（R2 / R6 → `QED_VERIFIED`，R3 / R5 → `COUNTEREXAMPLE_FOUND`）。
- 自然语言规则：无 Key 走 `local-regex-fallback`（`fallbackUsed=true`）；预设 1 输入「每人最多值班 2 次；禁止连续值班」生成 `N1 max_load_lte`、`N2 no_consecutive`；预设 2 输入「GPA 至少 3.5；零处分；论文至少 1 篇」生成 `N1 gte`、`N2 eq`、`N3 gte`，规则以「自然语言」标签加入规则集并可参与判定。
- 截帧：`verify_shots/` 下 6 张（3 阶段 × 2 视口）：
  - `01_counterexample-found-1920x1080.png` / `01_counterexample-found-1440x900.png`
  - `02_qed-verified-1920x1080.png` / `02_qed-verified-1440x900.png`
  - `03_unsat-mus-1920x1080.png` / `03_unsat-mus-1440x900.png`

---

# 边界与异常测试补充

- 新增单测：`tests/counterexample_lab_boundaries.spec.ts`（9 条，覆盖规则集边界 / 自然语言异常 / MUS 边界 / 规模耗时）
- E2E 追加：自然语言输入异常、MUS 多冲突核边界两条（双视口共 14 次执行）
- 既有 6 条单测期望值未改动。

## 已修复（本轮）

| 编号 | 发现 | 根因 | 修复与验证 |
|---|---|---|---|
| F-04 | Playwright 默认端口 4173 与 `aed-net` 的 dev server 冲突，`reuseExistingServer: true` 直接复用了正在运行的 AED-Net，页面加载成 AED-Net 导致全部 e2e 找不到 `h1` | 相邻项目共用 4173/4174 端口且允许复用已有服务 | `playwright.config.ts` 改用独立端口 4183，`scripts/capture_shots.ts` 改用 4184；e2e 14 项通过，不再误复用其他项目服务 |
| F-05 | 自然语言空输入时只有“未编译出规则”，没有明确警告；无法解析 / 与当前变量无关时提示不够醒目 | `compileRulesLocal` 对空输入不产出 warning；UI 空结果文案未包含“未能编译” | 编译器空输入新增 warning「输入为空，未能编译任何规则」；`app.ts` 空结果显示红色「未能编译：未生成任何规则，当前规则集未变更。」；单测与 e2e 覆盖空输入、纯分隔符、乱句、排班预设写 GPA，均 0 规则且规则集不变 |
| F-06 | 多条 MUS 同时存在时，MUS 面板仍写“删掉其中任一条即可恢复可满足”，但实测删除单条后仍 `UNSAT_CONFLICT`，文案与实测矛盾 | `renderMusPanel` 固定文案，未区分是否存在其他冲突核 | 按实测动态切换文案：全部恢复时保留原句；存在多冲突核时提示“当前存在多个冲突核，求解器只返回其中一个极小冲突核；删除其中单条后规则集仍可能不可满足”；新增 e2e 通过自然语言构造两组独立冲突（N1/N2 与 N3/N4）验证只返回 `N3, N4` 且提示多冲突核 |
| F-07 | 硬公理互相矛盾时 `musRuleIds` 为空，界面会显示“MUS（0 条）”和空列表 | 内核 MUS 提取按设计固定硬公理、只扫描软规则 | 保留内核口径不改；UI 对 0 条 MUS 的 UNSAT 结果展示“冲突来自硬公理，未提取到软规则 MUS”，MUS 面板给出对应说明；单测锁定内核返回 `UNSAT_CONFLICT` + `musRuleIds: []` |

## 未修复（含原因）

| 编号 | 发现 | 原因 / 影响 | 当前处理 |
|---|---|---|---|
| U-01 | 变量数量放大 3 倍（15 个班次 × 4 成员，解空间 4^15 ≈ 1.07×10^9）求解耗时不可接受 | 内核 `solveMaxObjective` 枚举全部可行解、`solveCsp` 回溯无剪枝优化，耗时随变量数指数增长；引入分支定界/剪枝属于求解器算法口径调整，超出本轮边界且回归风险高 | 未改内核；单测锁定变量域 2x/3x 与变量数 2x 的耗时预算，并在下方记录实测值；15 变量场景未运行 |
| U-02 | 硬公理冲突无法给出具体 MUS 规则 ID（`musRuleIds` 为空） | 内核 `extractMUS` 语义固定为“固定硬公理、只对软约束做删除法”，改为把硬公理纳入 MUS 会改变既有内核口径 | 未改内核；已通过 F-07 让 UI 明确提示冲突来自硬公理，单测锁定当前确定行为 |

## 规模实测（单位 ms，本机单次运行）

| 场景 | 规模 | 求解耗时 | MUS 提取耗时 | 结论 |
|---|---|---|---|---|
| 变量域 2x（SAT） | 8^5 | 40.28 | — | 可接受 |
| 变量域 2x（UNSAT+MUS） | 8^5 | 7.07 | 63.17（合计 86.99） | 可接受 |
| 变量域 3x（SAT） | 12^5 | 129.87 | — | 可接受 |
| 变量域 3x（UNSAT+MUS） | 12^5 | 18.74 | 338.09（合计 360.28） | 可接受 |
| 变量数量 2x（SAT） | 10 变量，4^10 | 1233.34 | — | 可接受（预算 5000ms） |
| 变量数量 2x（UNSAT+MUS） | 10 变量，4^10 | — | 合计 2962.56 | 可接受（预算 8000ms） |
| 变量数量 3x | 15 变量，4^15 | 未运行 | 未运行 | 不可接受，未修复（U-01） |

> 注：以上为最终一轮实测（与 build / typecheck 并行运行，耗时略高于空闲单跑；空闲单跑时变量域 3x SAT 约 88ms、UNSAT+MUS 约 301ms）。

## 边界结论一览

- 空规则集：三套预设均确定返回 `COUNTEREXAMPLE_FOUND`，荒谬度分别为 70 / 125 / 122，重复调用结果一致，无异常。
- 只有硬公理：可满足时正常 `COUNTEREXAMPLE_FOUND`（70）；硬公理互相矛盾时确定 `UNSAT_CONFLICT`，软规则 MUS 为空（见 F-07 / U-02）。
- 规则互相矛盾且无补丁：`UNSAT_CONFLICT`，MUS 精确为冲突对 `[R1, C1]`，删除任一条恢复 SAT。
- 只有一条规则：可满足 → `COUNTEREXAMPLE_FOUND`（70）；`min_load_gte 1` → `QED_VERIFIED`（15 < 20）；`max_load_lte 1` → `UNSAT_CONFLICT`，MUS `[S1]`。
- 自然语言异常：空输入 / 纯分隔符 / 乱句 / 与当前变量无关的 `GPA 必须 3.5`（排班预设）均为 0 规则并明确提示“未能编译”，不向规则集加入无效规则；同一句在预设 2 正常生成 `N1 gte gpa_x10=35`。
- MUS 多冲突核：构造 A1/A2 与 B1/B2 两组独立冲突，只返回一个 MUS `[B1, B2]`；该子集本身不可满足，从子集逐条删除任一条均恢复 SAT（极小性成立）；完整规则集删除单条仍 UNSAT，UI 已按多冲突核文案如实提示。

## Context

本变更把 [craft-and-aesthetics.md](../../../docs/craft-and-aesthetics.md) 提出的六层「大厂精密仪器范儿」转化为精确的代码改动、共享契约与自动化门禁，并与上游既有的 [STYLEGUIDE.md](../../../docs/upstream/STYLEGUIDE.md) 和 [main.css](../../../src/renderer/src/assets/main.css) 完全对齐。

## Goals / Non-Goals

**Goals：**

- 第一眼即具备 Apple Pro / OpenAI / Anthropic / Linear 级别的克制、锋利、高密度真实技术质感，彻底摆脱「浅蓝办公 IM」观感。
- 精致感同时渗透到文字微文案、Agent 回复纪律、CLI 命令行输出和后端结构化错误与状态机，做到内外如一。
- 用组件 Fixture 截图、设计系统 lint 与测试护栏把美学标准固化，防止后续 C1–C8 实现过程中审美回退。

**Non-Goals：**

- 不替换 Tailwind v4、shadcn 原语或 `Geist` 字体；不引入花哨霓虹特效、重型 3D 动效或非标准第四层阴影。
- 不改变领域数据存储格式，保证与旧版 SQLite 与配对客户端 100% 兼容。

## Decisions

### 1. 重铸 `project-messenger.css` 与单色令牌体系

在 `src/renderer/src/assets/main.css`（同时覆盖 `:root` 与 `.dark`）和 `src/renderer/src/assets/project-messenger.css` 执行系统性去蓝与精密化改造：

1. **清除非语义亮蓝与装饰渐变**：
   - 删除 `messenger-projects-canvas` 的 `linear-gradient(155deg, color-mix(--callout-note ...))` 与 `room-profile-heading` 的 `linear-gradient(115deg, ...)`，改为纯净 `var(--background)` / 细腻 1px 描边分隔；
   - 将 `--messenger-picked` 从 `color-mix(var(--callout-note) 11%, ...)` 改为中性高质感选态 `var(--accent)`（浅色极浅石墨、深色低亮度柔碳灰）+ 精细 1px 边界，选中的导航项、筛选标签、当前会话行文字统一为 `var(--foreground)` 而非亮蓝；
   - 将 `messenger-primary` 按钮变体统一对齐至单色高对比 `bg-primary text-primary-foreground`（浅色墨黑底白字、深色柔白底墨黑字），彻底消除饱和蓝大按钮；
   - 用户发言表面（`--chat-user-surface`）采用克制中性微灰表面 + 1px 极细边界（对标 Anthropic / OpenAI / Linear 风格），聚焦框统一使用标准 `var(--ring)`。
2. **引入精密技术状态令牌（Semantic Signal Tokens Only）**：
   - 仅在 `:root` 与 `.dark` 为客观工程信号定义克制语义色：`--signal-pass`（验证通过/就绪）、`--signal-attention`（待决策/警告）、`--signal-block`（失败/阻塞），并暴露于 `@theme inline`，严禁用于普通装饰。
3. **技术仪表排印与零裸露 UUID**：
   - 新增可复用微组件 `src/renderer/src/components/messenger/TechnicalMetaChip.tsx`：统一渲染 7 位等宽 Commit SHA、分支短名、门禁耗时（`tabular-nums`）、`Agent · Model · 只读` 成员签名，自带点击复制反馈；
   - 审查并替换所有顶栏与标题区裸露长 UUID（如 `task-<uuid>`），改为展示人类语义标题 + 紧凑分支/工作区短标，完整 ID 收纳在可点击复制的详情弹层中。
4. **光学动效规范**：
   - 在 `project-messenger.css` 定义 `--ease-instrument: cubic-bezier(0.22, 1, 0.36, 1)`，面板入场与微交互严格控制在 `120ms–160ms`，全部包裹在 `@media (prefers-reduced-motion: no-preference)` 中。

### 2. Agent 零废话技术输出准则（`src/main/bots/bot-task-turn.ts`）

在 `taskTurnBody` 的指令拼装层新增一段极简且高约束的输出礼仪规则（同时作为所有内置模板与 `.orca-team` 默认基线）：

- 禁止开场寒暄、夸赞与情绪感叹词；
- 禁止在正文和列表中使用装饰性 emoji 堆砌；
- 采用「结论先行 + 客观改动/验证证据锚点 + 显式未验证边界或待拍板选项」结构；
- 未实际执行过的命令与测试不得宣称通过。

### 3. 统一结构化错误码与 CLI 精致排版

1. **领域错误契约（`src/shared/errors/orca-diagnostic-error.ts`）**：
   ```ts
   export type OrcaErrorCode =
     | 'E_AGENT_NOT_READY'
     | 'E_AGENT_AUTH_REQUIRED'
     | 'E_AGENDA_INVALID'
     | 'E_AGENDA_CYCLE'
     | 'E_GATE_FAILED'
     | 'E_GATE_TIMEOUT'
     | 'E_GATE_APPROVAL_STALE'
     | 'E_WORKSPACE_CONFLICT'
     | 'E_WORKSPACE_BOUNDARY'
     | 'E_HOST_OFFLINE'
     | 'E_BUDGET_EXCEEDED'

   export type OrcaDiagnosticPayload = {
     code: OrcaErrorCode
     message: string
     remediation?: string // 面向人类或 Agent 的明确下一步操作或可直接复制命令
     details?: Record<string, string | number | boolean>
   }
   ```
2. **CLI 双模输出引擎（`src/cli/output/technical-terminal-format.ts`）**：
   - 自动检测 `process.stdout.isTTY` 与 `NO_COLOR` 环境变量；
   - TTY 态输出等宽精准列对齐表格、低对比辅助信息、克制单字符状态符号（`●` / `○` / `✕`），错误统一呈现 `error[E_CODE]: <message>` + 缩进 `hint: <remediation>`（对标 Rust Cargo 风格）；
   - `--json` 态严格保证 stdout 仅含单份合法 JSON，诊断信息只写 stderr。

### 4. 代码落点与自动化质检护栏

- `src/renderer/src/assets/main.css` & `src/renderer/src/assets/project-messenger.css`
- `src/renderer/src/components/ui/button.tsx`（收拢 `messenger-primary` 至单色精密标准）
- `src/renderer/src/components/messenger/TechnicalMetaChip.tsx`（新增精密技术元信息徽章组件）
- `src/renderer/src/components/messenger/ProjectEntry.tsx`、`MessengerRail.tsx`、`ConversationList.tsx`、`ConversationWorkspaceHeader.tsx`、`ContactDirectory.tsx`（去蓝、去裸露 UUID、强化排印层次与空态指引）
- `src/main/bots/bot-task-turn.ts`（注入 Zero-Slop 技术输出准则）
- `src/shared/errors/orca-diagnostic-error.ts` & `src/cli/output/technical-terminal-format.ts`
- `config/oxlint-design-system.json`（补充防 `project-messenger` 引入硬编码 hex 或装饰性渐变回潮的静态检查规则）
- `src/renderer/src/components/messenger/*.fixture.tsx`（新增项目入口、单聊/群聊、交付卡、联系人名片在浅色/深色 × 390/720/1280/1440px 下的可复现截图样本）

## Risks / Trade-offs

- **单色极简模式下如果对比度处理不好会显得平淡难辨焦点**：严格校准浅色与深色两套表面阶梯（`background` / `card` / `accent` / 1px `border`）并保证按钮、当前会话行、输入框与交付卡均有清晰 WCAG AA 以上对比度，使用真实双主题多宽度截图逐屏走查 `docs/upstream/styleguide/ux-review-rubric.md`。

## Verification Plan

- 静态检查：`pnpm run lint:design-system`、`pnpm run check:dead-classes`、`pnpm run verify:localization-catalog`。
- 单元测试：`orca-diagnostic-error.test.ts`、`technical-terminal-format.test.ts`（验证 TTY 对齐、`NO_COLOR` 去色、`--json` 零污染 stdout、Cargo 风格错误提示）、`bot-task-turn.test.ts`（验证无状态零废话输出指令正确注入）。
- 视觉走查（`ORCA_BACKGROUND_LAUNCH=1` + `pnpm fixtures:shot`）：在 390px / 720px / 1280px / 1440px 下采集浅色与深色全套截图，逐条核对 [craft-and-aesthetics.md](../../../docs/craft-and-aesthetics.md) 的十条出厂质检红线并归档至 `verification.md`。

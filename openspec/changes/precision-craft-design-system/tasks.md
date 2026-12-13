# C0 · 全栈精致感与精密仪器设计系统实施清单

前置依赖：无（M0 最高优先级底座，为 C1–C8 锁定全栈视觉、文案、Agent 输出与 CLI 质检红线）。设计依据见 [design.md](design.md)、[全栈精致感与工程美学宪法](../../../docs/craft-and-aesthetics.md) 与 [验收记录](verification.md)。

## 1. 精密单色令牌与 `project-messenger.css` 重铸

- [x] 1.1 在 `src/renderer/src/assets/main.css` 的 `:root`、`.dark` 与 `@theme inline` 补齐客观系统信号令牌（`--signal-pass`、`--signal-attention`、`--signal-block`）与光学减速曲线变量 `--ease-instrument: cubic-bezier(0.22, 1, 0.36, 1)`。
- [x] 1.2 重构 `src/renderer/src/assets/project-messenger.css`：清除所有非语义 `--callout-note` 亮蓝选态与装饰性蓝渐变（`messenger-projects-canvas`、`room-profile-heading`、侧栏导轨、筛选胶囊、会话选中行、用户消息气泡、输入框聚焦框），改为单色中性阶层 + 精细 1px 描边。
- [x] 1.3 更新 `src/renderer/src/components/ui/button.tsx` 中的 `messenger-primary` 变体，对齐高对比单色主操作风格（浅色墨黑 / 深色净白），确保与 `STYLEGUIDE.md` 及无障碍对比度完全一致。
- [x] 1.4 统一动效时长（`120ms–160ms`）与 `prefers-reduced-motion` 保护，核对切群、按钮态切换与数字刷新零横向布局抖动。

## 2. 技术仪表排印与界面去原型化

- [x] 2.1 新增 `src/renderer/src/components/messenger/TechnicalMetaChip.tsx`：统一渲染 7 位等宽 Commit SHA、分支短名、门禁耗时（`tabular-nums`）、`Agent · Model · 读写权限` 成员签名，自带安静点击复制反馈与完整值悬浮提示。
- [x] 2.2 改造项目入口 `ProjectEntry.tsx`、左侧导轨 `MessengerRail.tsx`、会话列表 `ConversationList.tsx`、会话顶栏 `ConversationWorkspaceHeader.tsx` 与联系人页 `ContactDirectory.tsx`：彻底移除顶栏裸露的原始长 UUID，收紧排印字距与留白比例，统一使用 `<ShortcutKeyCombo />` 展示跨平台物理键帽。
- [x] 2.3 全面审计消息壳层中英文文案（`src/renderer/src/i18n/`）：清除感叹号、装饰 emoji、翻译腔与在待执行状态下虚报结果的动词，并运行 `verify:localization-catalog`。

## 3. Agent 零废话输出礼仪

- [x] 3.1 在 `src/main/bots/bot-task-turn.ts` 注入简洁明确的「结论与客观实证先行、禁奉承废话与装饰 emoji 堆砌、诚实标注未验证边界」输出准则，并扩展 `bot-task-turn.test.ts` 锁定无状态与输出礼仪契约。

## 4. 语义错误码与 CLI 精致终端排版

- [x] 4.1 新增 `src/shared/errors/orca-diagnostic-error.ts` 及单元测试，定义统一 `OrcaErrorCode`、`OrcaDiagnosticPayload`（`code` / `message` / `remediation`）与向桌面/移动端安全投影函数（绝不向主界面倾倒原始调用栈）。
- [x] 4.2 新增 `src/cli/output/technical-terminal-format.ts` 及单元测试：实现 TTY 列对齐表格、克制单字符状态点、`NO_COLOR` 尊重、Cargo 风格 `error[E_CODE]` + `hint:` 输出，以及 `--json` 模式下 stdout 严格单份合法 JSON 契约。

## 5. 视觉样本库与出厂质检门禁

- [x] 5.1 核对 `config/oxlint-design-system.json` 与 `oxlint-dead-classes.json`，确认 `src/renderer/src/components/messenger/` 全部 85 文件 0 警告 0 错误。
- [x] 5.2 补全 `src/renderer/src/components/messenger/MessengerCraft.fixture.tsx` 视觉样本，用 `ORCA_BACKGROUND_LAUNCH=1` 与 `fixtures:shot` 采集浅色/深色 × 窄屏/桌面 2× 实拍截图并逐屏视觉验收，归档至 [verification.md](verification.md)。
- [x] 5.3 完成全量类型检查（`tc:node`、`tc:web`、`tc:cli`）、静态门禁、定位测试与格式化校验。

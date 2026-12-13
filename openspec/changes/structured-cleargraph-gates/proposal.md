## Why

当前任务群的日程编排（`src/main/bots/project-agenda-protocol.ts` 与 `project-agenda-runtime.ts`）存在四处硬天花板：

1. 依赖单行 Markdown 正则解析日程草案与总审结论，模型只要多写一个 `|`、代码块或排版微调就会静默失效；
2. 验收条件完全是主观文字，宿主无法在工作区自动执行确定性命令（如类型检查、单测、Lint、文件或 Schema 校验），导致主审和人类被迫肉眼充当编译器；
3. 子项回报证据被硬截断至 600 UTF-16 字符，返工上限硬编码为 1 轮，且执行中途无法根据新发现动态拆分子任务或设置轮次/超时熔断；
4. 需要把「无状态 Bot 干活」的可靠性推到工业级：依靠强类型协议和确定性门禁把关，而不是靠猜模型有没有真跑通。

## What Changes

- 引入强类型、Schema-First 的日程结构化写入通道（`orca bot agenda propose / report / amend / review` CLI 与等价 MCP/工具契约），替代易碎的 Markdown 正则作为主通道（保留原有 Markdown 语法作为老式 Agent 兼容兜底）。
- 在日程节点中引入一等公民「确定性验收门禁（Verification Gates）」（`command` / `file-exists` / `schema-check` / `visual-check`），由用户在确认日程时冻结；子项回报后由执行主机在任务工作区自动运行，失败时携带完整退出码、错误摘要与日志路径直接触发原执行者定向自愈，通过全部必选门禁后才释放下游与进入总审。
- 支持结构化产物回执与外部落盘日志（突破 600 字符截断），支持可配置预算与熔断策略（最大自愈轮次、总审返工轮次、最大总轮次、单节点超时），以及执行中动态增改 DAG 的受控提案流程。

## Capabilities

### New Capabilities

- [structured-agenda-protocol](specs/structured-agenda-protocol/spec.md)：Schema-First 日程草案、结构化回报、动态改图提案、总审裁决与向后兼容降级。
- [deterministic-verification-gates](specs/deterministic-verification-gates/spec.md)：冻结式确定性门禁执行、失败日志定向自愈、重试上限与执行主机安全边界。
- [agenda-budgets-and-mutation](specs/agenda-budgets-and-mutation/spec.md)：日程级与节点级轮次/时间熔断、动态拆解与改图校验、以及崩溃恢复一致性。

### Modified Capabilities

无（向后兼容扩展 `ProjectAgendaSchema` 与 `project-agenda-runtime.ts`，所有旧日程历史保持可读）。

## Impact

涉及 `src/shared/bots/project-agenda.ts`、`src/main/bots/project-agenda-protocol.ts`、`src/main/bots/project-agenda-runtime.ts`、`src/main/bots/bot-task-turn.ts`、`src/cli/bots/`、`src/main/runtime/rpc/` 与桌面/移动端日程卡片展示。

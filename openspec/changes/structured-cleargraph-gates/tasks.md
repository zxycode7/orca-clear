# C2 · ClearGraph 结构化协议、确定性验证门禁与熔断实施清单

前置依赖：无。设计依据见 [design.md](design.md)、[ClearGraph 编排内核](../../../docs/cleargraph-orchestration.md) 与 [验收记录](verification.md)。

## 1. 领域 Schema 与无环图校验

- [x] 1.1 在 `src/shared/bots/project-agenda.ts` 向后兼容扩展 `VerificationGateSchema`、`GateExecutionReceiptSchema`、`AgendaBudgetSchema`、`AgendaAmendmentSchema` 及扩展后的 `decisionReason` / `item` 字段，历史 SQLite 记录零迁移兼容。
- [x] 1.2 在 `src/shared/bots/project-agenda-labels.ts` 补齐 `gate-failed`、`budget-exceeded`、`amendment` 及门禁运行状态文案键。
- [x] 1.3 新增 `src/shared/bots/project-agenda-graph-validation.ts`、`project-agenda-gate-validation.ts` 及单元测试：实现通用 DAG 环路检测、已完成节点不可变校验、路径边界与成员资格校验。

## 2. Schema-First 日程协议与受限 CLI 通道

- [x] 2.1 在 `src/main/bots/project-agenda-protocol.ts`（含 `project-agenda-markdown-fallback.ts`、`project-agenda-amendment-validation.ts`）新增结构化 payload 校验器，并保留旧 Markdown 正则只读降级路径。
- [x] 2.2 在 `src/main/bots/project-agenda-artifacts.ts` 实现异步 containment 校验的运行产物存储（`<userData>/agenda-artifacts/<groupId>/<planId>/`，防符号链接逃逸与 512 KiB 日志截断上限）。
- [x] 2.3 在 `src/main/runtime/rpc/methods/bot-group-agenda.ts` 与 `bot-groups.ts` 注册 `bots.groups.agenda.propose`、`report`、`amend`、`review`、`approveAmendment`、`rejectAmendment`、`approve` 与 `readGateLog`。
- [x] 2.4 新增 `src/cli/bots/bot-agenda.ts`、`bot-agenda-format.ts`、`src/cli/specs/bot-agenda.ts` 并挂载到 `bot.ts`，暴露 `orca bot agenda propose | report | amend | review`（`--stdin` / `--file` / `--json`）。
- [x] 2.5 更新 `src/main/bots/bot-task-turn.ts` 无状态指令构造：引导优先使用 `orca bot agenda` 并在自愈轮次注入精准失败门禁摘要与日志路径。

## 3. 确定性验证门禁执行器与状态机集成

- [x] 3.1 新增 `src/main/bots/project-agenda-gate-runner.ts`（含 `project-agenda-gate-executors.ts`、`project-agenda-schema-validator.ts`），异步执行 `command` / `file-exists` / `schema-check` / `visual-check` 门禁，支持超时强杀与日志落盘。
- [x] 3.2 在 `src/main/bots/project-agenda-runtime.ts`（含 `project-agenda-approval.ts`、`project-agenda-gate-settlement.ts`、`project-agenda-dispatch.ts`、`project-agenda-staging-store.ts`）接入冻结门禁、执行后自检、失败自动定向自愈与通过后释放下游。
- [x] 3.3 实现预算熔断（`turnsUsed`、`maxTotalTurns`、`maxDurationMs`、`maxAutoRepairRounds`）与执行中受控动态改图事务（`project-agenda-amendment.ts`）。
- [x] 3.4 实现 `reconcileInterruptedAgendaGates` 崩溃重启恢复：检查遗留 `gateState === 'running'` 的在途门禁并安全重跑，永不跳过必选门禁放行。

## 4. 桌面端与移动端 UI 接入

- [x] 4.1 升级 `src/renderer/src/components/messenger/ConversationAgenda.tsx`（含 `AgendaDraftControls.tsx`、`AgendaDraftGatesCard.tsx`、`AgendaDraftBudgetCard.tsx`、`AgendaAmendmentCard.tsx`）：草案明文列出门禁命令与禁用开关、预算设置与改图审批卡片。
- [x] 4.2 升级 `src/renderer/src/components/messenger/AgendaAssignments.tsx` 与 `AgendaItemGateDetails.tsx`：展示门禁状态灯、自愈次数、产物引用芯片与内联日志展开器。
- [ ] 4.3 移动端 `MobileGroupHeaderActions.tsx` 同步补充细粒度门禁日志与改图审批按钮（移动端核心指挥官证据包与急停已在 C6 落地）。

## 5. 测试与端到端验收

- [x] 5.1 编写并通过 `project-agenda-graph-validation.test.ts`、`project-agenda-protocol.test.ts`、`project-agenda-gate-runner.test.ts`、`project-agenda-runtime.test.ts`、`bot-task-turn.test.ts` 全套测试（24/24 用例全绿）。
- [x] 5.2 通过 `orca bot agenda --help` 真机 CLI 烟测及 `project-agenda-runtime.test.ts` 完整门禁失败自愈→二次通过→重启恢复端到端事务闭环，记录于 [verification.md](verification.md)。
- [x] 5.3 全量类型检查、RPC catalog 与静态 ratchet 全部通过。

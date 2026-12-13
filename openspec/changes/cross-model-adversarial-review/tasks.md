# C3 · 跨模型红蓝军对抗评审实施清单

前置依赖：C2（`structured-cleargraph-gates`）。设计依据见 [design.md](design.md)、[ClearGraph 编排内核](../../../docs/cleargraph-orchestration.md) 与 [验收记录](verification.md)。

## 1. 领域 Schema 与异构判定

- [x] 1.1 在 `src/shared/bots/project-agenda-adversarial-schema.ts` 与 `project-agenda.ts` 扩展 `adversarial-review` 阶段、`AdversarialLensSchema`、`AdversarialReviewerSchema` 与 `ReviewFindingSchema`，保持旧日程记录向后兼容。
- [x] 1.2 新增 `src/shared/bots/adversarial-heterogeneity.ts` 及单元测试：归一化 CLI Agent 与模型家族，精确判断每位审稿官与写任务实现者是否构成真实异构覆盖。
- [x] 1.3 更新 `src/shared/bots/project-agenda-labels.ts`，新增对抗评审阶段、审查视角、异构覆盖徽章及严重度文案键。

## 2. 只读对抗评审运行时与 CLI

- [x] 2.1 新增 `src/main/bots/project-agenda-adversarial.ts`、`project-agenda-adversarial-critique.ts`、`project-agenda-adversarial-staging.ts`：实现只读审稿官并行派发、强制 `readOnly: true` 沙盒校验、独立汇报屏障汇聚、重启幂等恢复以及审稿官失败诚实降级为 `abstain`。
- [x] 2.2 在 `src/main/bots/project-agenda-runtime.ts`、`project-agenda-gate-settlement.ts`、`project-agenda-dispatch.ts` 与 `project-agenda-approval.ts` 接入 `working -> adversarial-review -> review` 状态转移并严格遵守预算上限。
- [x] 2.3 在 `src/main/bots/bot-task-turn.ts` 新增 `adversarialStep` 无状态只读视角审查指令拼装（零 Bot memory、不注入其他审稿官草稿）。
- [x] 2.4 在 `bot-group-agenda.ts` 注册 `bots.groups.agenda.critique` 并在 `bot-agenda.ts` / `bot-handler-groups.ts` / `specs/bot-agenda.ts` 暴露 `orca bot agenda critique`。

## 3. 桌面端与移动端审稿视图

- [x] 3.1 在 `ConversationAgenda.tsx` 与 `AgendaDraftControls.tsx` 新增「跨模型对抗评审」一键开关与 1–3 名审稿官槽位配置及异构覆盖芯片。
- [x] 3.2 新增 `src/renderer/src/components/messenger/AgendaReviewSummary.tsx`：按审查视角展示审稿官结论、置顶 `blocking` 缺陷（点击 `filePath:lineStart` 直跳代码位置）、折叠 `warning`/`nit` 到「可选改进」。
- [x] 3.3 在 `MobileEvidenceBundleSheet.tsx` / `MobileEvidenceSummarySections.tsx` 同步渲染对抗审稿结论芯片与阻断/警告计数。

## 4. 验收测试

- [x] 4.1 编写并通过 `adversarial-heterogeneity.test.ts` 与 `project-agenda-adversarial.test.ts`（覆盖双异构并行审稿汇聚、只读会话强制校验、仅 `nit` 不阻塞交付、`blocking` 精准定向返工、单审稿官出错诚实降级 `abstain` 与重启幂等恢复）。
- [x] 4.2 归档完整实证至 [verification.md](verification.md)。
- [x] 4.3 全量类型检查、RPC catalog 与静态门禁全部通过。

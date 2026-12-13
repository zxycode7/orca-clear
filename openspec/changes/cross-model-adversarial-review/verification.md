# C3 · 实施与验收记录

## 实测证据

- **异构模型与对抗评审测试**：
  - `src/shared/bots/adversarial-heterogeneity.test.ts` 与 `src/main/bots/project-agenda-adversarial.test.ts` 全部通过，覆盖跨 Provider/模型家族归一化与推荐、双异构审稿官并行只读派发（`isReadOnlyProjectChatSession` 强校验）、互相隔离不见草稿、仅 `nit`/`warning` 不触发返工、`blocking` 缺陷携带文件行号证据送入主审并触发精准返工、单审稿官失败诚实记为 `abstain` 且全失败不伪造通过、以及 SQLite 重启恢复防重放。
- **CLI 与 RPC 契约**：
  - `orca bot agenda critique` 在 `bot-agenda.ts` / `bot-handler-groups.ts` / `specs/bot-agenda.ts` 全链路注册并通过 `help.test.ts`、`args.test.ts` 与 `verify:rpc-params-catalog`。
- **界面与静态门禁**：`AgendaReviewSummary.tsx`、`AgendaDraftControls.tsx` 通过 `oxlint-design-system` 零警告、`tc:web` / `tc:node` / `tc:cli` 全部 Exit 0。

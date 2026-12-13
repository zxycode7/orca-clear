## Why

Orca Clear 走纯本地 BYO Agent 路线，用户电脑上往往同时装着多款不同家族的强力模型与 CLI（如 Claude Code、Codex、Gemini CLI、DeepSeek、Kimi、OpenCode、本地开源模型）。同一模型自己写代码、自己审查时往往存在「系统性盲区」，而单模型产品无法做到真正的异构互相挑刺。把用户手头已有的不同模型组织成**只读独立红蓝军对抗评审流水线**，是纯本地开源形态下最难被大厂复制的硬核质量杀手锏。

## What Changes

- 在 ClearGraph（C2）的「全项通过门禁」与「主 Agent 最终总审」之间，新增可选但一键启用的「跨模型对抗评审阶段（`adversarial-review`）」。
- 支持为同一日程并行指派 1–3 名只读独立审稿官，分别负责不同审查视角（架构与边界、安全与可靠性、验收与测试完备性），并自动校验/标注审稿官与实现者是否属于不同 Provider/模型家族（异构覆盖）。
- 强制审稿官运行在严格无状态只读沙盒中：仅阅读项目真实文件、交付 Commit Diff、冻结验收条件与确定性门禁结果（不注入任何 Bot 长期记忆），并通过结构化 CLI（`orca bot agenda critique`）提交按严重度分级的带行号/文件证据缺陷列表。
- 严格区分 `blocking`（触发定向返工或上报主审）与 `warning` / `nit`（仅作折叠提示，绝不触发无休止返工循环），且审稿官之间不互发辩论消息，彻底防止死循环。

## Capabilities

### New Capabilities

- [adversarial-review-stage](specs/adversarial-review-stage/spec.md)：异构审稿官指派、异构覆盖校验、严格只读并行执行与确定性汇聚屏障。
- [structured-review-findings](specs/structured-review-findings/spec.md)：结构化分级缺陷契约（`blocking` / `warning` / `nit`）、证据核验、去噪归类与定向返工衔接。

### Modified Capabilities

扩展 C2 的日程阶段状态机（在 `working` → `review` 之间插入条件性 `adversarial-review` 屏障，旧日程无缝兼容）。

## Impact

依赖 C2（`structured-cleargraph-gates`）。涉及 `src/shared/bots/project-agenda.ts`、`src/main/bots/project-agenda-runtime.ts`、`src/main/bots/project-agenda-adversarial.ts`、`src/main/bots/bot-task-turn.ts`、`src/cli/bots/bot-agenda.ts` 及桌面/移动端审稿结论视图。

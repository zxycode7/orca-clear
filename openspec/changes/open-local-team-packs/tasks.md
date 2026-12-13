# C8 · 纯本地开放团队包（`.orca-team`）与无状态项目评测实施清单

前置依赖：C1、C2、C3、C5。设计依据见 [design.md](design.md)、[本地底座与开放团队包](../../../docs/local-runtime-and-team-packs.md) 与 [验收记录](verification.md)。

## 1. `.orca-team/` 规范 Schema 与安全校验器

- [x] 1.1 新增 `src/shared/bots/team-pack-schema.ts` 与 `team-pack-rpc-contracts.ts`，使用 `lazyZodSchema` 定义清单、门禁预设、评测用例及 SHA-256 命令审批指纹契约，严禁任何 Bot 记忆字段。
- [x] 1.2 新增 `team-pack-validator.ts`（含 `path-containment`、`security-scan`、`role-graph-validation`、`gates-evals-validation`）及安全单测：拦截路径穿越、符号链接逃逸、密钥/绝对路径残留、可执行脚本及任何 `MEMORY.md` 夹带。

## 2. 导出、安全导入审批与跨机槽位绑定

- [x] 2.1 新增 `team-pack-exporter.ts` 与 `team-pack-archive.ts`：支持导出纯文本 `.orca-team/` 目录与防 zip-bomb `.orca-team.zip` 归档，自动剥离凭据、本机路径与聊天记录，零 `MEMORY.md`。
- [x] 2.2 新增 `team-pack-importer.ts`、`team-pack-approval-store.ts` 与 `team-pack-gate-review.ts`：结合 C1 `bindTeamPresetSlots` 自动完成跨机异构绑定，按 `(repoId, hostId, gateId)` 持久化门禁命令审批指纹（`git pull` 修改任意 1 字符即抛 `E_GATE_APPROVAL_STALE`）。
- [x] 2.3 编写并通过 `team-pack-validator.test.ts` 与 `team-pack-exporter-importer.test.ts` 全量安全与防篡改测试。

## 3. 纯本地隔离项目评测套件与批注显式沉淀

- [x] 3.1 新增 `team-eval-runner.ts`（含 `team-eval-workspace.ts`、`team-eval-metrics-and-gates.ts`）及测试：在独立临时 Git worktree / 目录副本中以严格无状态上下文运行本地评测矩阵并输出量化指标后清理工作区。
- [x] 3.2 新增 `annotation-to-project-rule.ts`、`annotation-rule-formatter.ts` 及测试：二阶段 diff 预演 + 显式确认写入项目自身文档（`AGENTS.md` / `docs/` / `.orca-team/evals/`），拒绝一切 Bot 记忆目标路径。
- [x] 3.3 新增 `src/cli/bots/bot-team.ts`（含 `flags`、`format`）与 `src/cli/specs/bot-team.ts` 并挂载至 `bot-handler-groups.ts`、`specs/index.ts` 与 `remote-selection-scope.ts`，暴露 `orca team validate | export | import | eval`。
- [x] 3.4 在 `bots-team-packs-methods.ts` 与 `bot-rpc-methods.ts` 注册 `bots.teamPacks.inspect | apply | export | runEval` 并刷新 `rpc-params-catalog.generated.ts`。

## 4. 桌面端交互与端到端验收

- [x] 4.1 新增 `TeamPackReviewDialog.tsx`（强制 `<DialogContent surface="security" scrollable>`）、`TeamPackRoleBindingSection.tsx`、`TeamPackGateApprovalSection.tsx` 与 `use-project-team-pack.ts` 并接入 `MessengerWindowBar.tsx` / `MessagesDesktop.tsx`，检测到 `.orca-team` 时提供安全审阅与门禁逐条审批。
- [x] 4.2 新增 `TeamEvalReportView.tsx`、`TeamEvalCaseBreakdown.tsx`、`TeamEvalPromotionSlot.tsx` 及 `TeamPacksCraft.fixture.tsx`，用 `ORCA_BACKGROUND_LAUNCH=1` 渲染并视觉复核 8 张 2× 深浅色实拍截图。
- [x] 4.3 真机跑通 `orca team export --preset hardcore-engineering` → `orca team validate --json` 与全套安全/评测单测，归档至 [verification.md](verification.md)。
- [x] 4.4 全端类型检查、RPC catalog、设计系统检查与全部静态 ratchet 均 Exit 0。

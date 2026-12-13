## Why

随着团队在本地项目里打磨出极佳的多 Agent 分工阵型、确定性验证门禁组合（C2）、异构对抗审稿配置（C3）以及定制审阅面板，目前这些资产只能停留在某台机器的内部 SQLite 里，既无法随 Git 仓库共享给开源社区和协作者，也无法在不同的本机 Agent 组合之间透明迁移；同时，在坚持「Bot 绝不保存私人长期记忆」的前提下，项目需要一种**纯文件、人类可读、可版本化、可复现验证**的方式来沉淀最佳实践并客观评估不同本地 Agent/模型在本项目上的真实交付质量。

## What Changes

- 定义开放、纯文本、零云锁定的本地团队包标准 `.orca-team/`（Org-as-Code）：以 `team.yaml`、`roles/*.md`、`gates.yaml`、`evals/` 与可选声明式 `panels/` 描述一支完整的无状态多 Agent 战队；可直接随项目 Git 提交或打包为本地归档文件分享。
- 实现跨主机异构槽位自动绑定：团队包声明能力偏好标签与异构约束（而非写死个人账号或私有模型），任何人导入后自动映射到自己电脑已探测就绪的 CLI Agent（Claude Code / Codex / Gemini / DeepSeek / 本地模型等），并经过显式安全审批（重点审查任何可执行门禁命令与工具权限）才启用。
- 提供纯本地可复现项目评测套件（`orca team eval`）：在隔离临时工作区中用真实项目任务 + 确定性验证门禁对比不同模型组合或角色配置的一次通过率、门禁失败率与耗时；支持将人类在日常批注中反复指出的一类问题，一键显式沉淀为项目内可读规范或本地 Eval 用例（彻底替代黑盒 Bot 记忆）。

## Capabilities

### New Capabilities

- [open-team-pack-format](specs/open-team-pack-format/spec.md)：`.orca-team/` 纯文本规范、版本校验、零 Bot 记忆静态拒绝规则与本地导入/导出。
- [team-pack-security-and-binding](specs/team-pack-security-and-binding/spec.md)：外部团队包安全审阅（命令门禁与工具权限显式授权）以及跨主机异构 Agent 槽位自动映射。
- [local-project-eval-runner](specs/local-project-eval-runner/spec.md)：纯本地隔离沙盒项目评测命令 `orca team eval`、批注转项目规范/Eval 用例与量化对照报告。

### Modified Capabilities

扩展 `src/main/bots/sharing/` 的包导入导出与授权审阅机制，覆盖整支项目团队包。

## Impact

依赖 C1（本地 Agent 探测与槽位绑定）、C2（确定性门禁）、C3（异构对抗评审）与 C5（批注与证据包）。涉及 `src/shared/bots/team-pack-schema.ts`、`src/main/bots/team-packs/`、`src/cli/bots/`、`src/renderer/src/components/messenger/` 与 `mobile/src/bots/`。

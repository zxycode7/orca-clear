## Why

Orca Clear 坚持 100% 纯本地开源与 BYO Agent 路线，但当前首次上手门槛过高：用户电脑上已经安装了 Claude Code、Codex、Gemini CLI、DeepSeek、OpenCode 或本地开源模型，进入应用后却需要手工创建联系人、理解 Provider/Model/SOUL 术语，且联系人配置仅有一个空白 `<textarea>`（`ContactRoleEditor`）。这导致非极客用户首日流失严重，也无法一眼感受到多异构 Agent 协同的威力。

## What Changes

- 新增执行主机级「本地 Agent 自动探测与健康诊断」，并行扫描目标主机（本机 / SSH / WSL）已安装的 CLI Agent、认证状态、可用模型与思考强度支持，并在界面以绿/黄/灰三态清晰展示，支持一键打开终端完成缺失登录。
- 新增 6 套开箱即用的中英文内置团队模板（研发战队、一人全栈闪电队、产品设计共创组、只读代码审计队、技术研究组、极简双人单聊组），根据本机探测结果自动将角色槽位映射到用户已就绪的异构 Agent。
- 升级联系人与群成员配置器，从纯文本框演进为结构化角色卡片（职责、专长标签、Agent/模型/思考强度、只读或可写权限、已链接技能），同时与清晰可读的 `SOUL.md` 双向同步并允许展开原文精调。
- 在引导与配置中明确坚持「Bot 无长期记忆」原则：每个成员只作为无状态执行者，进入项目后按需阅读项目真实文件与当前群公开历史。

## Capabilities

### New Capabilities

- [local-agent-discovery](specs/local-agent-discovery/spec.md)：跨平台（本机/SSH/WSL）并行探测已装 CLI Agent、认证健康状态、可用模型目录与一键登录修复入口。
- [builtin-team-presets](specs/builtin-team-presets/spec.md)：内置多角色团队模板、异构槽位自动绑定、一键在选定项目内建群与零记忆无状态约束。
- [structured-role-editor](specs/structured-role-editor/spec.md)：结构化成员资料与群成员覆盖配置器（职责、权限边界、模型选项、技能与 SOUL 双向同步）。

### Modified Capabilities

无。完全复用现有 Bot 目录、成员入群配置版本机制与项目选择流程。

## Impact

涉及 `src/shared/bots/` 新增探测与模板 Schema、`src/main/agent-launch/preflight/` 与 `src/main/runtime/rpc/` 新增探测 RPC、`src/renderer/src/components/messenger/` 首启引导与角色配置器、以及 `mobile/src/bots/` 移动端只读展示与建群模板复用。不引入任何云端账号、托管计费或 Bot 长期记忆。

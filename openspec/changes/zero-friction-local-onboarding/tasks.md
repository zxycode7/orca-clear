# C1 · 零阻力本地开箱与 Agent 探测实施清单

前置依赖：无。设计依据见 [design.md](design.md)、[本地底座与开放团队包](../../../docs/local-runtime-and-team-packs.md) 与 [验收记录](verification.md)。

## 1. 共享 Schema 与纯逻辑层

- [x] 1.1 新增 `src/shared/bots/local-agent-probe.ts`，使用 `lazyZodSchema` 定义 `AgentProbeStatus`、`LocalAgentProbeResult` 与探测请求/响应 Schema。
- [x] 1.2 新增 `src/shared/bots/builtin-team-presets.ts` 及领域拆分文件，定义 6 套中英文内置团队模板（含角色槽位、默认读写权限、能力偏好标签与 `preferDifferentProviderFrom` 异构偏好，严禁包含任何 Bot memory 配置）。
- [x] 1.3 新增 `src/shared/bots/team-preset-slot-binding.ts` 及对应单元测试 `team-preset-slot-binding.test.ts`，实现 0/1/2/多就绪 Agent 下的确定性槽位映射与安全回退。
- [x] 1.4 新增 `src/shared/bots/structured-role-soul.ts` 及往返单元测试 `structured-role-soul.test.ts`，实现可视化字段与 `SOUL.md` 文本的无损双向序列化（保留手写自定义段落）。

## 2. 主机探测服务、RPC 与 CLI

- [x] 2.1 在 `src/main/agent-launch/preflight/local-agent-probe-runner.ts`（含 `local-agent-probe-catalog.ts`、`local-agent-cli-checks.ts`）实现 23 款 CLI Agent 跨平台并行探测引擎：单 CLI 2500ms 异步超时保护（零主进程同步 spawn/fs）、60 秒 TTL 缓存与强制刷新。
- [x] 2.2 通过 `bots.agents.probe` 与既有主机路由支持在目标执行主机（本机/SSH/WSL）执行探测并返回真实路径与状态。
- [x] 2.3 在 `src/main/runtime/rpc/methods/bots-onboarding-methods.ts` 与 `bot-rpc-methods.ts` 注册 `bots.agents.probe` 与 `bots.groups.createFromPreset` 并同步刷新 `rpc-params-catalog.generated.ts`。
- [x] 2.4 在 `src/cli/agents/agent-doctor.ts` 注册 `orca agent doctor [--host <id>] [--refresh] [--json]` 命令并实机跑通。

## 3. 桌面端渐进式开箱界面与角色配置器

- [x] 3.1 新增 `src/renderer/src/components/messenger/LocalAgentHealthBanner.tsx` 及 `use-local-agent-probe.ts`，以客观信号色呈现本机已探测 Agent，为 `needs-auth` 项提供一键打开内置终端运行本地登录命令按钮。
- [x] 3.2 新增 `src/renderer/src/components/messenger/TeamPresetPickerDialog.tsx` 与 `TeamPresetSlotRow.tsx`，展示 6 套模板卡片、实时槽位→本地 Agent 异构映射预览、支持创建前微调每项 Agent/只读开关并一键建群。
- [x] 3.3 改造 `src/renderer/src/components/messenger/ConversationPane.tsx` 空态与新建群入口：项目尚无会话时嵌入 `LocalAgentHealthBanner` 与「一键组建预制团队」入口。
- [x] 3.4 重构 `src/renderer/src/components/messenger/ContactRoleEditor.tsx` 及 `StructuredRoleFieldsForm.tsx`：升级为结构化表单 + 可折叠原始 `SOUL.md` 编辑器，显式标注「默认模板」vs「仅本群生效」与「无长期记忆」边界。
- [x] 3.5 同步补充桌面与移动端英文目录并通过 `verify:localization-catalog`、`verify:mobile-localization` 与 `lint:design-system`。

## 4. 移动端适配与端到端验收

- [x] 4.1 新增 `mobile/src/bots/MobileTeamPresetSheet.tsx` 与 `MobileTeamPresetDetail.tsx`，复用 `BUILTIN_TEAM_PRESETS` 与 `bindTeamPresetSlots`，通过 `mobile/tsconfig.json` 与 `mobile/.oxlintrc.json`。
- [x] 4.2 新增 `OnboardingCraft.fixture.tsx` 视觉样本，并完成单元/RPC/CLI 真实运行验收（见 [verification.md](verification.md)）。
- [x] 4.3 全量类型检查、静态门禁与定向单元测试全部通过。

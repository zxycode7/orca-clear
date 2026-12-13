## Context

当前启动链路为 `MessagesDesktop.tsx` → `ProjectEntry.tsx` → `ConversationPane.tsx`；联系人编辑位于 `src/renderer/src/components/messenger/ContactDirectory.tsx` 和 `ContactRoleEditor.tsx`；已有底层能力包括 `src/main/agent-launch/preflight/`、`src/main/acp/discovery/`、`src/shared/bots/bot-agent-setup.ts` 和 `src/shared/bot-soul.ts`。详见[本地底座与开放团队包](../../../docs/local-runtime-and-team-packs.md)。

## Goals / Non-Goals

**Goals：**

- 用户安装并选定首个项目文件夹后，60 秒内完成「看到本机可用 Agent → 选一个预制团队模板 → 发出第一条任务消息」。
- 充分利用用户已装的多款异构 Agent，自动按能力档位做异构分配，且全程允许用户覆写。
- 严格保持纯本地、零云端依赖、Bot 零长期记忆（不写、不读、不提示任何 Bot memory）。

**Non-Goals：**

- 不做官方云托管模型代理、不内置 API Key 购买/计费系统。
- 不替用户静默下载或安装外部 CLI 二进制（仅提供官方安装指引或显式终端命令复制）。

## Decisions

### 1. 本地 Agent 探测契约（`src/shared/bots/local-agent-probe.ts`）

```ts
export type AgentProbeStatus = 'ready' | 'needs-auth' | 'missing' | 'error'

export type LocalAgentProbeResult = {
  agent: BotAgent
  displayName: string
  hostId: string
  status: AgentProbeStatus
  binaryPath?: string
  version?: string
  authSummary?: string // 例如 "Logged in (local CLI)" 或 "Run `claude login`"
  loginCommand?: string // 供 UI 一键在内置终端执行的本地登录命令
  installHint?: string
  models: Array<{ id: string; label: string; supportsReasoningEffort?: boolean }>
  capabilityTags: Array<'reasoning' | 'coding' | 'multimodal' | 'fast' | 'local-offline'>
  probedAt: number
}
```

- 探测逻辑在目标执行主机上并行执行，单个 CLI 探测设置 2500ms 硬超时（避免慢/挂死的外部二进制阻塞主进程，严守 `check:main-sync-spawn-ratchet` 与非阻塞规则），缓存 60 秒并支持用户手动点击刷新。
- 新增 RPC：`bots.agents.probe({ hostId, refresh?: boolean })`，CLI 同步暴露 `orca agent doctor [--host <id>] --json`。

### 2. 内置团队模板与槽位自动映射（`src/shared/bots/builtin-team-presets.ts`）

每套模板以纯声明式 TypeScript 常量定义（支持中英文 i18n）：

```ts
export type TeamPresetSlot = {
  slotId: string
  defaultNameKey: string
  roleSummaryKey: string
  soulTemplateKey: string
  readOnly: boolean
  isLead?: boolean
  preferredCapabilities: Array<'reasoning' | 'coding' | 'multimodal' | 'fast' | 'local-offline'>
  preferDifferentProviderFrom?: string // 引导异构搭配，例如审稿官优先选与开发不同的已装 CLI
}
```

映射算法（`src/shared/bots/team-preset-slot-binding.ts`，纯函数，便于单测）：

1. 仅从 `status === 'ready'` 的探测结果中选型；若用户只有 1 个就绪 Agent，所有槽位安全回退到该 Agent（并提示「再装一个不同 Agent 即可开启异构交叉审稿」）；
2. 若存在 ≥ 2 个就绪 Agent，满足 `preferDifferentProviderFrom` 的槽位优先分配与目标槽位不同的 `agent`，其次匹配 `preferredCapabilities` 命中度最高者；
3. 创建时复用现有 `bots.create` / `bots.groups.create`，将每个成员的本群配置快照写入项目群成员记录，绝不启用旧版 Bot memory。

### 3. 结构化角色配置器与 SOUL 双向同步（`src/shared/bots/structured-role-soul.ts`）

- 将角色定义分为「结构化字段（一句话职责、擅长领域、交付规则、禁止越权边界、只读/可写）」与「完整 `SOUL.md` 文本」：
  - 普通用户在可视化表单编辑时，确定性序列化为干净可读的 `SOUL.md` Markdown 章节；
  - 极客手动编辑原始 `SOUL.md` 时，解析器无损保留自定义段落，避免覆盖手写内容；
  - 在「编辑默认资料」与「编辑本群角色」顶部显式展示作用域徽章（`默认模板 · 仅影响新建会话` vs `本群专属 · 仅影响当前群`）以及只读权限开关。

### 4. 代码落点

- Shared Schema & 纯逻辑：
  - `src/shared/bots/local-agent-probe.ts`
  - `src/shared/bots/builtin-team-presets.ts`
  - `src/shared/bots/team-preset-slot-binding.ts`
  - `src/shared/bots/structured-role-soul.ts`
- Main & RPC & CLI：
  - `src/main/agent-launch/preflight/local-agent-probe-runner.ts`
  - `src/main/runtime/rpc/methods/`（注册 `bots.agents.probe` 与 `bots.groups.createFromPreset`）
  - `src/cli/agents/`（新增 `orca agent doctor` 子命令）
- Renderer UI（严格遵守 `STYLEGUIDE.md` 与 `src/renderer/src/components/ui/`）：
  - `src/renderer/src/components/messenger/LocalAgentHealthBanner.tsx`
  - `src/renderer/src/components/messenger/TeamPresetPickerDialog.tsx`
  - `src/renderer/src/components/messenger/ContactRoleEditor.tsx`（重构为结构化卡片 + 高级 SOUL 折叠区）
  - `src/renderer/src/components/messenger/ConversationPane.tsx`（项目空态直接展示「一键组建预制团队」与「单聊」入口）

## Risks / Trade-offs

- **不同 CLI 的认证检测方式各异**：部分 CLI 没有 `--status` 命令。解法：优先复用 `src/main/agent-launch/preflight` 和本地凭证文件存在性检查（不触发付费 API 调用），不确定时标为 `ready` 并在首次实际运行失败时精准引导登录。
- **Windows / WSL PATH 差异**：复用 `src/main/startup/shell-environment/` 与 WSL 宿主路由，禁止在主进程用同步 `execFileSync` 扫描 PATH。

## Verification Plan

- 纯逻辑单测：`team-preset-slot-binding.test.ts`（验证 0/1/2/多 Agent 异构映射、缺省回退）、`structured-role-soul.test.ts`（验证可视化表单 ↔ `SOUL.md` 无损往返）。
- CLI 与运行时验证：在隔离环境下运行 `orca agent doctor --json`，核对超时保护与状态分类。
- 隐藏窗口 Electron CDP 验证（`ORCA_BACKGROUND_LAUNCH=1`）：空配置首次打开项目 → 看到本地探测绿/黄灯 → 点选预设团队一键建群 → 在结构化编辑器修改某成员为只读并确认生效，保存 1280px 与 390px 深浅色截图。

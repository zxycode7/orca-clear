## Context

当前 `ProjectAgendaSchema` 定义在 [project-agenda.ts](../../../src/shared/bots/project-agenda.ts)，运行时状态机位于 [project-agenda-runtime.ts](../../../src/main/bots/project-agenda-runtime.ts)，消息组装位于 [bot-task-turn.ts](../../../src/main/bots/bot-task-turn.ts)。详细架构设计见 [cleargraph-orchestration.md](../../../docs/cleargraph-orchestration.md)。

## Goals / Non-Goals

**Goals：**

- 任何 CLI Agent 都能通过受限运行凭证调用 `orca bot agenda` 子命令提交 100% 合法的结构化日程、回执、改图和裁决，解析成功率接近 100%。
- 每个子项可挂载 0–N 条确定性验证门禁；门禁由宿主在真实工作区执行并冻结于确认时刻，执行者不可篡改。
- 失败门禁先自动定向自愈（最多 `maxItemGateRetries` 次，默认 2），不打扰主审与人类；耗尽自愈或触发预算熔断时以清晰原因转入 `decision`。
- 完整日志与产物落在受控运行目录（`<runtimeData>/agenda-artifacts/<groupId>/<planId>/`），SQLite 仅保存摘要、状态与相对路径，防止膨胀。

**Non-Goals：**

- 不做跨群/跨项目的长期 Bot 记忆；每次运行仍按无状态规则只读项目文件与当前群公开历史。
- 本 Change 不包含跨模型对抗评审（见 C3）与动态子工作树并行写入（见 C4），但为它们预留清晰扩展字段与钩子。

## Decisions

### 1. 向后兼容扩展 `ProjectAgendaSchema`（`src/shared/bots/project-agenda.ts`）

所有新增字段均设为 optional，旧 SQLite 记录零迁移兼容：

```ts
export const VerificationGateSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1).max(64),
    kind: z.enum(['command', 'file-exists', 'schema-check', 'visual-check']),
    label: z.string().min(1).max(120),
    command: z.string().min(1).max(1000).optional(), // command 类必填
    targetPath: z.string().min(1).max(400).optional(), // file-exists / schema-check
    schemaPath: z.string().min(1).max(400).optional(),
    timeoutMs: z.number().int().min(1000).max(900_000).default(120_000),
    required: z.boolean().default(true)
  })
)

export const GateExecutionReceiptSchema = lazyZodSchema(() =>
  z.object({
    gateId: z.string(),
    attempt: z.number().int().positive(),
    status: z.enum(['passed', 'failed', 'timed-out', 'skipped']),
    exitCode: z.number().int().optional(),
    durationMs: z.number().int().nonnegative(),
    summary: z.string().max(1200),
    logArtifactPath: z.string().optional(),
    outputArtifacts: z.array(z.string()).optional(),
    finishedAt: z.number().int()
  })
)

export const AgendaBudgetSchema = lazyZodSchema(() =>
  z.object({
    maxAutoRepairRounds: z.number().int().min(0).max(5).default(1),
    maxItemGateRetries: z.number().int().min(0).max(5).default(2),
    maxTotalTurns: z.number().int().min(1).max(256).optional(),
    maxDurationMs: z.number().int().min(30_000).max(86_400_000).optional(),
    maxItemTimeoutMs: z.number().int().min(10_000).max(3_600_000).optional()
  })
)
```

在 `ProjectAgendaSchema` 顶层新增：

- `protocolVersion?: 1 | 2`
- `budget?: AgendaBudget`
- `turnsUsed?: number`
- `startedAt?: number`
- `pendingAmendment?: AgendaAmendment`
- `decisionReason` 扩展枚举：`'member' | 'dependency' | 'review' | 'limit' | 'gate-failed' | 'budget-exceeded' | 'amendment'`

在每个 `item` 上新增：

- `gates?: VerificationGate[]`
- `gateState?: 'idle' | 'running' | 'passed' | 'failed'`
- `gateReceipts?: GateExecutionReceipt[]`
- `gateRetries?: number`
- `artifactRefs?: Array<{ kind: 'commit' | 'file' | 'screenshot' | 'log' | 'url'; ref: string; label?: string }>`
- `structuredSummary?: string`

### 2. 受限运行凭证下的 `orca bot agenda` CLI 通道

复用现有 `orca bot history` 的同一套主机运行凭证（绑定当前 `groupId`、`operationId`、`memberSessionId` 与运行实例）：

- `orca bot agenda propose --stdin | --file <path>`：校验调用者为当前主 Agent 或获授权草案提出者，校验无环 DAG、合法成员与门禁字段，落入当前运行的操作侧通道（`agendaActionPayload`），回合结算时直接由 `finishAgendaTurn` 消费；
- `orca bot agenda report --item <id> --status ok|blocked|failed --summary <text> [--artifact kind:ref]`：校验调用者与 `item.owner.session` 和当前 `item.dispatch` 一致，禁止跨项伪造回执；
- `orca bot agenda amend --plan <id> --stdin | --file <path>`：校验新增/调整节点无环、成员有效，写为 `pendingAmendment`；仅在安全只读/预算内拆解或经用户明确点击确认后生效；
- `orca bot agenda review --plan <id> --verdict deliver|repair|decision --stdin | --file <path>`：校验调用者为当前 `plan.lead.session` 且 `plan.phase === 'review'`。

### 3. 确定性门禁执行器（`src/main/bots/project-agenda-gate-runner.ts`）

- 在执行主机本地安全子进程中运行 `command`（通过现有平台安全 shell/process 封装，禁止在主进程同步 spawn），工作目录严格锁定为该次运行的 `turn.workspace.path`；
- 门禁执行受项目已有命令授权策略约束：**日程确认卡片必须高亮展示所有将被自动执行的 `command` 门禁原文**，用户点击「确认并分派」即构成对冻结门禁集的显式授权；
- 执行完成后：
  - 将完整 stdout/stderr 写入运行产物文件，截取首尾诊断摘要生成 `GateExecutionReceipt`；
  - 若所有 `required: true` 门禁通过 → 在群队列事务中将 `item.gateState = 'passed'`、`item.reported = true`，推进依赖图；
  - 若任一 `required` 门禁失败且 `(item.gateRetries ?? 0) < budget.maxItemGateRetries` → 事务性递减剩余自愈额度、递增 `item.gateRetries`，派发定向自愈轮次给原 `item.owner`（附失败门禁名、退出码、摘要与日志路径）；
  - 若超过自愈上限 → 标记 `item.failed = true`、`item.gateState = 'failed'`，阻塞依赖项，当无其余可运行项时进入 `decision`（原因 `gate-failed`）。

### 4. 代码落点

- `src/shared/bots/project-agenda.ts`（扩展 Zod Schema 与辅助计算函数）
- `src/shared/bots/project-agenda-labels.ts`（新增阶段与熔断原因文案键）
- `src/main/bots/project-agenda-protocol.ts`（结构化 payload 校验器 + 旧 Markdown 解析降级）
- `src/main/bots/project-agenda-gate-runner.ts`（新增：跨平台异步门禁执行与产物落盘）
- `src/main/bots/project-agenda-runtime.ts`（集成结构化通道、门禁状态机、预算计数熔断、动态改图事务）
- `src/main/bots/bot-task-turn.ts`（更新无状态指令，引导 Agent 使用 `orca bot agenda` 并在自愈轮次精准注入门禁日志路径）
- `src/cli/bots/bot-agenda.ts`（新增 CLI 子命令）与 `src/cli/bots/bot.ts`（挂载）
- `src/renderer/src/components/messenger/ConversationAgenda.tsx` & `AgendaAssignments.tsx`（展示冻结门禁命令、实时门禁状态灯、失败日志展开、预算设置与改图审批按钮）

## Risks / Trade-offs

- **恶意或危险门禁命令风险**：严禁在未经用户确认前运行任何模型提出的 `command` 门禁；草案卡片必须明文列出全部门禁命令，并支持用户在确认前删除或勾选禁用单条门禁。
- **门禁执行期间宿主重启**：将门禁状态持久化为 `gateState: 'running'` 与当前尝试号；重启恢复时若检测到遗留的 `running` 门禁，因门禁命令应为幂等检查，安全重跑或标记待核实，不跳过必选门禁直接放行。

## Verification Plan

- 单元测试：`project-agenda-protocol.test.ts`（Schema 校验、环路检测、非法成员拒绝、老 Markdown 降级）、`project-agenda-gate-runner.test.ts`（通过/失败/超时/日志落盘/越权路径拒绝）、`project-agenda-runtime.test.ts`（门禁失败自愈→二次通过放行下游、自愈耗尽转人工决定、预算超限熔断、执行中动态改图与重启恢复）。
- 集成验证：受控 CLI 进程在隔离工作区真实调用 `orca bot agenda propose` → 确认 → 首次故意写错触发真实命令门禁失败 → 自动定向修复后门禁通过 → 主审调用 `orca bot agenda review` 交付。

## Context

本变更建立在 C2 的强类型 ClearGraph 日程协议与验证门禁之上，完整产品背景见 [cleargraph-orchestration.md](../../../docs/cleargraph-orchestration.md)。每个审稿官都是完全无状态的只读工作成员，直接读取项目自身文件、当前工作区变更和门禁结果。

## Goals / Non-Goals

**Goals：**

- 让用户本机已有的不同 CLI Agent 形成「A 实现 → B/C 异构挑刺 → 证据汇总给主审/定向返工」的高可靠闭环。
- 保证审稿官绝对无法修改工作区文件、无法篡改门禁、无法互相触发二次辩论消耗配额。
- 所有 `blocking` 缺陷必须附带可定位的客观证据（文件路径 + 行号、Diff 片段、违背的具体验收编号或门禁日志），过滤空泛挑刺。

**Non-Goals：**

- 不做多轮自由辩论式"法庭辩论"（实践证明极易烧预算且降低信噪比）。
- 不依赖任何云端评审模型服务，100% 运行用户本地或自备主机的自有 Agent。

## Decisions

### 1. 扩展 `ProjectAgendaSchema` 对抗评审字段（`src/shared/bots/project-agenda.ts`）

```ts
export const AdversarialLensSchema = z.enum([
  'architecture-correctness',
  'security-reliability',
  'spec-and-tests',
  'visual-ux'
])

export const AdversarialReviewerSchema = lazyZodSchema(() =>
  z.object({
    reviewerId: z.string(),
    member: z.object({ id: z.string(), name: z.string(), session: z.string() }),
    lens: AdversarialLensSchema,
    agent: z.string(), // 记录当时实际使用的 Provider/Agent 类型，用于展示异构覆蓋
    model: z.string().optional(),
    heterogeneous: z.boolean(), // 是否与目标实现者使用了不同 Agent 或模型家族
    dispatch: z.string().optional(),
    reported: z.boolean().optional(),
    failed: z.boolean().optional(),
    verdict: z.enum(['approve', 'request-changes', 'abstain']).optional()
  })
)

export const ReviewFindingSchema = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    reviewerId: z.string(),
    lens: AdversarialLensSchema,
    severity: z.enum(['blocking', 'warning', 'nit']),
    itemNumber: z.number().int().positive().optional(), // 关联具体日程子项
    filePath: z.string().max(400).optional(),
    lineStart: z.number().int().positive().optional(),
    lineEnd: z.number().int().positive().optional(),
    evidence: z.string().min(10).max(1600), // 必须给具体观察证据
    requiredFix: z.string().max(1200).optional()
  })
)
```

在 `ProjectAgendaSchema` 上新增：

- `phase` 枚举新增 `'adversarial-review'`
- `adversarial?: { enabled: boolean; reviewers: AdversarialReviewer[]; findings: ReviewFinding[]; passIndex: number }`

### 2. 异构覆盖判定（`src/shared/bots/adversarial-heterogeneity.ts`）

纯函数对比所有写任务实现者的 `(agent, modelFamily)` 与审稿官的 `(agent, modelFamily)`：

- 不同 `agent`（例如 `codex` vs `claude` vs `gemini` vs `deepseek`）或不同模型家族 → `heterogeneous: true`，徽章显示「异构覆盖」；
- 相同 `agent` 且同模型家族 → `heterogeneous: false`，仍允许运行（满足单模型用户的独立只读复核），但在界面诚实标注「同模型独立复核」。

### 3. 并行只读派发与汇聚屏障（`src/main/bots/project-agenda-adversarial.ts`）

1. 当所有 `plan.items` 的必选验证门禁全部通过且 `plan.adversarial?.enabled === true` 且存在 ≥ 1 名可用审稿官时：
   - 宿主在同一事务中将 `plan.phase = 'adversarial-review'`，并为每位审稿官预留只读运行轮次（`taskRunReservation(..., { forceReadOnly: true })`）；
   - 派发输入仅包含：项目目标、冻结验收条件、变更文件摘要/Commit SHA、各子项门禁通过矩阵，以及本审稿官的 `lens` 审查清单。**不包含任何其他审稿官的输出，保证审查完全独立。**
2. 审稿官通过 `orca bot agenda critique --plan <id> --reviewer <id> --stdin | --file <json>` 提交结构化 `verdict` 与 `findings`；
3. **屏障汇聚**：当所有审稿官均已回报（或超时失败记为 `abstain`）：
   - 剔除所有 `nit` 与 `warning` 不进入阻断队列（完整保留供人查看）；
   - 将全部 `blocking` 缺陷与每名审稿官的 `verdict` 打包送入 `plan.lead` 的最终 `review` 轮次（或当所有审稿官一致 `approve` 且无阻断项时作为强背书输入给主审）；
   - 若某审稿官运行出错且所有审稿官均失败，则不伪造通过，把失败事实附入主审与人工决策视图。

### 4. 代码落点

- `src/shared/bots/project-agenda.ts`（扩展阶段与对抗评审 Schema）
- `src/shared/bots/adversarial-heterogeneity.ts`（新增：异构家族归一化与覆盖判定）
- `src/main/bots/project-agenda-adversarial.ts`（新增：只读派发、独立屏障汇聚、缺陷去噪与持久化）
- `src/main/bots/project-agenda-runtime.ts`（挂接 `working -> adversarial-review -> review` 状态转移）
- `src/main/bots/bot-task-turn.ts`（新增 `adversarialStep` 只读指令与多视角审查 Prompt 构造）
- `src/cli/bots/bot-agenda.ts`（新增 `orca bot agenda critique` 子命令）
- `src/renderer/src/components/messenger/ConversationAgenda.tsx` & `AgendaReviewSummary.tsx`（草案配置对抗审稿官、展示异构覆盖徽章与按严重度分层的缺陷列表）

## Risks / Trade-offs

- **审稿官过度吹毛求疵导致返工暴涨**：通过强类型 `severity` 约束 + 仅 `blocking` 缺陷影响裁决 + 共享 `AgendaBudget.maxAutoRepairRounds` 硬上限，彻底封死无限拉锯。
- **审稿官试图修改工作区**：在工具授权与工作区绑定层强制 `readOnly: true`，执行主机拒绝任何写工具调用。

## Verification Plan

- 单元测试：`adversarial-heterogeneity.test.ts`（校验异构/同构识别）、`project-agenda-adversarial.test.ts`（双审稿官并行汇聚、单审稿官崩溃降级、仅 `nit` 不阻塞交付、`blocking` 缺陷准确送入主审并触发定向返工、重启后旧审稿回执被阶段挡住）。
- 端到端验收：在隔离项目群中由受控 Agent A 实现、受控异构 Agent B（架构）与 Agent C（安全）并行只读审查，验证 Agent B 提交 `blocking` 带文件行号缺陷触发精准返工、修复后复审通过交付。

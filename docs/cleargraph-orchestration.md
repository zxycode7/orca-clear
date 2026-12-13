# ClearGraph 编排内核、确定性验收门禁与跨模型对抗评审

本文档定义 Orca Clear 多 Agent 协作引擎从「文本正则驱动的日程 v1」演进到「强类型、可验证、异构对抗的 ClearGraph 编排内核」的完整技术与产品设计。对应 OpenSpec Changes：[`structured-cleargraph-gates`](../openspec/changes/structured-cleargraph-gates/proposal.md) 与 [`cross-model-adversarial-review`](../openspec/changes/cross-model-adversarial-review/proposal.md)。

## 为什么必须重构日程协议

检查现有实现 [project-agenda-protocol.ts](../src/main/bots/project-agenda-protocol.ts) 和 [project-agenda-runtime.ts](../src/main/bots/project-agenda-runtime.ts) 可以看到四处硬瓶颈：

1. **单行正则解析极其脆弱**：`parseAgendaProposal` 要求模型严格输出 `- [ ] @成员 | 交付 | 验收 | after #1`，任务描述中一旦出现额外 `|`、代码块或格式微调就会静默返回 `null`。
2. **验收依赖主观文本**：验收条件只是纯字符串，宿主无法自动执行编译、测试、Lint、类型检查或浏览器视觉断言；主 Agent 必须肉眼猜执行者有没有真正跑通。
3. **证据截断与死板返工上限**：子项回报被硬截断到 600 UTF-16 字符（`item.evidence`），返工硬编码限制 `plan.round === 0`（最多 1 轮），且无法在执行中途拆分子任务或追加预算上限。
4. **浪费了异构多模型红利**：用户本机明明同时装了 Claude Code、Codex、Gemini、DeepSeek、本地模型，却没有原生机制让不同模型互相担任「实现者」与「只读独立审稿官」。

## 一、Schema-First 日程协议（告别正则脆性）

### 1.1 双通道结构化写入

宿主提供一套强类型 CLI 与结构化工具入口（复用当前运行的受限成员凭证 `BOT_ORCA_CLI`）：

- `orca bot agenda propose --file <json> | --stdin`：主 Agent 提交结构化日程草案（标题、摘要、任务节点数组、依赖边、每项可选的确定性验收门禁、可选对抗评审配置、预算限制）。
- `orca bot agenda report --item <id> --status ok|blocked|failed --summary <text> --artifact <ref...>`：执行者提交结构化交付回执，附带结构化摘要与产物引用（Commit SHA、文件路径、截图、测试日志路径），不再靠截取前 600 字符拼凑证据。
- `orca bot agenda amend --plan <id> --file <json>`：执行中发现新阻塞或需拆解任务时，提出动态改图提案（新增子节点、重设依赖或换人），由宿主校验无环后决定自动生效（限只读/子拆解且在预算内）或挂起等用户确认。
- `orca bot agenda review --plan <id> --verdict deliver|repair|decision --file <json>`：总审或独立审稿官提交结构化裁决与按子项编号绑定的具体缺陷记录（引用文件路径、行号、门禁日志或消息 ID）。

**向后兼容**：老旧或不支持工具调用的 CLI Agent 若直接输出 Markdown 格式日程，保留现有正则解析器作为只读降级兜底，但任何结构化调用均拥有最高权威且不依赖正文排版。

### 1.2 扩展后的 `ProjectAgenda` 领域模型

在 [project-agenda.ts](../src/shared/bots/project-agenda.ts) 的 Zod Schema 上向后兼容地扩展（所有新字段均为可选，确保历史 SQLite 记录零迁移即可读取）：

```ts
type VerificationGate = {
  id: string
  kind: 'command' | 'visual-check' | 'file-exists' | 'schema-check'
  label: string
  command?: string // command 类门禁在任务工作区执行，受命令白名单与超时保护
  timeoutMs?: number // 默认 120_000 ms，上限由项目策略限定
  required: boolean // true 表示失败会阻塞进入总审并触发定向自愈
  workingDir?: 'task-workspace' | 'sub-worktree'
}

type GateExecutionReceipt = {
  gateId: string
  attempt: number
  status: 'passed' | 'failed' | 'timed-out' | 'skipped'
  exitCode?: number
  durationMs: number
  stdoutTailPath?: string // 完整日志落盘到受控运行产物目录，避免撑爆 SQLite JSON
  summary: string
  artifacts?: string[] // 截图、覆盖率报告、diff 摘要路径
}

type AgendaBudget = {
  maxAutoRepairRounds: number // 默认 2，可配置 0–5
  maxTotalTurns?: number // 整个日程允许的最大模型轮次硬上限
  maxDurationMs?: number // 单日程最长运行墙钟时间
  maxItemTimeoutMs?: number // 单任务超时熔断
}
```

## 二、一等公民：确定性验收门禁（Verification Gates）

### 2.1 状态机流转

```mermaid
stateDiagram-v2
    [*] --> Draft: 主Agent提交结构化草案
    Draft --> Working: 人类确认并派工 (锁定成员/门禁/预算)
    Working --> GateRunning: 子项执行者提交完成回执
    GateRunning --> ItemPassed: 全部 required 门禁通过
    GateRunning --> ItemAutoRepair: 门禁失败且未达单节点自愈上限
    ItemAutoRepair --> Working: 携带精确失败日志/堆栈/截图定向回传原执行者
    GateRunning --> ItemBlocked: 达自愈上限仍失败 -> 标记阻塞并暂停下游依赖
    ItemPassed --> Working: 释放所有前置满足的下游节点
    ItemPassed --> AdversarialReview: 全部节点通过且启用对抗评审
    ItemPassed --> LeadReview: 全部节点通过且未启用对抗评审
    AdversarialReview --> LeadReview: 独立审稿官提交结构化缺陷与证据
    LeadReview --> Delivered: 主审通过且无失败项
    LeadReview --> Working: 定向返工 (未达 maxAutoRepairRounds)
    LeadReview --> Decision: 达返工上限 / 成员变化 / 预算熔断 / 阻塞需人裁决
```

### 2.2 为什么这是让用户立刻感受到「绝对硬核」的核心设计

- **人类与主审不再当肉眼编译器**：执行者自称「写完了」，宿主会在同一个隔离工作区里亲自跑完 `pnpm typecheck`、定向单测或视觉截图脚本；没跑过直接带着精确报错行号退回执行者自己修，连群聊主时间线都保持干净（失败与自愈折叠在节点详情里）。
- **防作弊与安全边界**：
  - 验证门禁由「用户确认日程时冻结」，执行者无法自行删除或篡改门禁命令；
  - 门禁运行在任务工作区对应的执行主机上，继承该主机和项目的工具执行授权，不额外放权；
  - 完整日志写入运行产物文件，SQLite 仅保存摘要、状态与文件路径，保证长日志不会拖慢消息渲染或撑爆数据库。

## 三、跨模型红蓝军对抗评审（Adversarial Cross-Model Review）

充分利用用户本地已装的多款不同 CLI Agent（例如 Claude Code、Codex、Gemini CLI、DeepSeek、Kimi、本地开源模型），在不需要任何云端服务的前提下，打造单模型工具无法复制的质量壁垒。

### 3.1 设计原则

1. **严格无状态只读沙盒**：独立审稿官启动时强制 `readOnly: true`，只拥有当前任务工作区（或交付 Commit Diff）、项目真实文件（代码/文档/测试规范）、日程验收条件、确定性门禁结果以及受限群历史查询能力——**禁止修改代码，禁止注入任何跨群历史记忆**。
2. **异构强制校验**：配置对抗评审时，系统明确标注实现者与审稿官的 `agent + model` 组合；默认推荐与实现者不同的 Provider/模型（例如实现用 Codex，审稿用 Claude 或 Gemini），并在 UI 显式提示「异构覆盖」还是「同模型不同人设」。
3. **多视角并行专审（Lens-Based Parallel Review）**：一次交付可并行派出 1–3 名只读审稿官，各自专注不同维度：
   - **架构与边界审查（Correctness & Architecture）**：核查边界条件、并发竞争、错误处理与仓库既有规范一致性；
   - **安全与权限审查（Security & Reliability）**：核查路径穿越、命令注入、凭据泄露、资源泄漏与降级恢复；
   - **测试与验收审查（Spec & Verification）**：对照日程每条 `accept` 与门禁日志，抓出「跳过测试、Mock 造假、未覆盖核心路径」的伪完成。
4. **去噪与防互相甩锅**：
   - 审稿官必须按结构化 Schema 输出每条缺陷的严重度（`blocking` / `warning` / `nit`）、精确文件与行号范围（或交付产物路径）、复现/观察证据；
   - 只有带具体证据的 `blocking` 缺陷才会触发定向返工或上报主审；纯风格建议（`nit`）自动归类到「可选改进」折叠区，绝不引发无休止返工循环；
   - 审稿官之间互不触发二次辩论，所有意见一次性汇总至主审或用户决策卡，严格受 `AgendaBudget` 保护。

## 四、无状态上下文拼装原则

无论是执行者、动态改图者还是对抗审稿官，[bot-task-turn.ts](../src/main/bots/bot-task-turn.ts) 组装本轮输入时严格只包含：

1. 本成员在本群的职责定义（SOUL）与只读/可写工具边界；
2. 当前任务目标、验收条件、已冻结门禁清单、直接前置节点的公开产出摘录（含原文消息引用）；
3. 若为返工轮次：上一轮的精确门禁报错日志路径或审稿官带行号证据的阻塞项；
4. 当前工作区路径与按需读项目文件 / 查本群公开历史的 CLI 入口。

**绝对不包含**：Bot 跨群长期记忆、其他项目的历史对话、未经确认的草稿方案。Bot 通过直接阅读项目目录里的真实代码与规范文件来理解项目。

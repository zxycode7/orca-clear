## Context

当前右侧抽屉位于 [ConversationInspector.tsx](../../../src/renderer/src/components/messenger/ConversationInspector.tsx)，浏览器元素抓取位于 `src/main/browser/element-grab/`，Diff 行评验收链路见 `tests/e2e/golden-journeys/project-chat-review-journey.ts`。完整交互与设计理念见 [spatial-workbench-and-evidence.md](../../../docs/spatial-workbench-and-evidence.md)。所有 UI 严格遵循 `docs/upstream/STYLEGUIDE.md` 与 `src/renderer/src/assets/main.css`。

## Goals / Non-Goals

**Goals：**

- 默认界面依然像日常聊天一样零压迫感，绝不把所有开发面板默认摊满屏幕。
- 点开交付物或作战图时，无需跳出当前聊天，即可获得超越传统 IDE 的高带宽验货与批注体验。
- 证据包纯由客观运行事实拼装（Git/文件夹真实 Diff、真实门禁退出码、真实审稿回执、真实截图），禁止用模型编造假百分比评分。

**Non-Goals：**

- 不做云端在线文档托管或外部 SaaS 链接发布（严守纯本地路线；外部审阅如需导出，仅支持导出本地自包含 HTML/Markdown 证据归档包）。

## Decisions

### 1. 30 秒可信证据包 Schema（`src/shared/bots/evidence-bundle.ts`）

```ts
export type EvidenceRiskFile = {
  path: string
  additions: number
  deletions: number
  reasons: Array<
    'schema-change' | 'auth-or-security' | 'public-api' | 'large-rewrite' | 'deleted-file'
  >
}

export type EvidenceBundle = {
  bundleId: string
  groupId: string
  planId?: string
  generatedAt: number
  workspaceKind: 'git' | 'folder'
  commitSha?: string
  branch?: string
  verdict: 'ready-to-accept' | 'needs-attention' | 'blocked'
  changeStats: { filesChanged: number; additions: number; deletions: number }
  riskSpotlight: EvidenceRiskFile[] // 最多 5 项，纯确定性启发规则计算
  gateMatrix: Array<{
    itemNumber: number
    gateLabel: string
    status: 'passed' | 'failed' | 'timed-out' | 'skipped'
    durationMs: number
    logArtifactPath?: string
  }>
  adversarialSummary?: Array<{
    reviewerName: string
    agent: string
    model?: string
    lens: string
    heterogeneous: boolean
    verdict: 'approve' | 'request-changes' | 'abstain'
    blockingCount: number
    warningCount: number
  }>
  visualProofs: Array<{
    id: string
    label: string
    viewport?: string
    beforePath?: string
    afterPath: string
  }>
}
```

### 2. 主机证据包装配器（`src/main/bots/project-evidence-assembler.ts`）

- 当日程进入 `delivered` / `decision` 或单次写交付产出不可变 Commit/文件夹快照时，在执行主机异步组装 `EvidenceBundle` 并落盘持久化（关联到该条交付消息 ID）；
- `riskSpotlight` 使用纯确定性静态路径与 diff hunk 规则排序（例如匹配 `schema` / `migration` / `auth` / `security` / `permission` / `protocol` / 删除文件 / 单文件变更超 200 行），零额外 LLM 调用，保证 < 150ms 内完成组装；
- 若交付或门禁中包含视觉产物（`visual-check` 或 `artifactRefs` 中 `kind: 'screenshot'`），自动收录进 `visualProofs` 并按路径 containment 校验后授权给桌面与配对移动端读取。

### 3. 全模态统一批注契约（`src/shared/bots/artifact-annotation.ts`）

```ts
export type ArtifactAnnotationAnchor =
  | {
      kind: 'diff-line'
      filePath: string
      commitSha?: string
      startLine: number
      endLine: number
      side: 'old' | 'new'
    }
  | {
      kind: 'browser-element'
      url: string
      selector: string
      viewport: { width: number; height: number }
      box?: { x: number; y: number; w: number; h: number }
      cropImagePath?: string
    }
  | { kind: 'document-range'; filePath: string; page?: number; quote: string; offset?: number }
  | { kind: 'visual-point'; artifactPath: string; normX: number; normY: number; device?: string } // 适用于图片与移动模拟器截图

export type ArtifactAnnotationDraft = {
  id: string
  groupId: string
  sourceMessageId?: string
  anchor: ArtifactAnnotationAnchor
  note: string
  targetMemberId?: string
  createdAt: number
}
```

- 在渲染层维护按 `(hostId, groupId)` 隔离的批注暂存托盘（Annotation Tray）：用户可在 Diff、内置浏览器 Design Mode、文档预览和模拟器画面上连续添加多条批注，点击「全部带回群聊」即一次性序列化为带可点击锚点引用的草稿（或直接发送并 `@` 目标负责人）；
- 点击聊天历史里的批注锚点时，自动展开活画布并精准滚动/高亮到原版本对应文件行、DOM 元素、页码或归一化坐标。

### 4. 三态空间容器与 War Room DAG 视图

- 在 `MessagesDesktop.tsx` / `BotGroupChat.tsx` 引入会话级布局态 `roomSurfaceMode: 'focus' | 'canvas' | 'war-room'`（记忆在视图状态，窄屏 `< 900px` 自动退化为单栏抽屉与返回按钮）：
  - `focus`：默认干净群聊，消息流内嵌紧凑 `EvidenceSummaryCard`（展示绿/红门禁计数、审稿徽章、文件改动数与「30 秒验货」主按钮）；
  - `canvas`：左侧保持可输入的对话流（最小 340px），右侧占 55%–65% 宽度展示多标签活画布（证据包详情、Monaco CombinedDiffViewer、内置浏览器 Design Mode、Markdown/PDF/图片预览、模拟器预览）+ 底部悬浮批注暂存托盘；
  - `war-room`：顶部渲染可缩放的纯 SVG/DOM 交互式 DAG 节点图（展示每个节点状态、负责人、所用 Agent/模型、子工作树分支、门禁状态灯、依赖连线），点击节点在下方展开该节点实时 PTY 终端/门禁日志/回报原文，支持直接操作「停止单节点 / 改派成员 / 审批待定改图」。

### 5. 代码落点

- `src/shared/bots/evidence-bundle.ts` & `src/shared/bots/artifact-annotation.ts`
- `src/main/bots/project-evidence-assembler.ts`（新增：确定性组装、风险评分与本地归档导出）
- `src/main/runtime/rpc/methods/`（注册 `bots.groups.evidence.read`、`bots.groups.evidence.accept`、`bots.groups.evidence.exportHtml`）
- `src/renderer/src/components/messenger/RoomLivingCanvas.tsx`（重构/扩展原 `ConversationInspector.tsx`）
- `src/renderer/src/components/messenger/EvidenceBundleView.tsx` & `EvidenceSummaryCard.tsx`
- `src/renderer/src/components/messenger/AgendaDagWarRoom.tsx`（交互式 DAG 作战图）
- `src/renderer/src/components/messenger/AnnotationTray.tsx`（统一全模态批注托盘与锚点回跳路由）
- `src/main/browser/element-grab/`（复用 Design Mode 抓取并输出 `browser-element` 批注与局部截图）

## Risks / Trade-offs

- **活画布与 DAG 图引入渲染抖动或内存泄漏**：严格遵守现有 `check:whole-hot-map-selector-ratchet`、`check:host-list-render-ratchet`、`check:has-restyle-scope`；切离会话或退回 `focus` 时及时释放不可见大预览/Monaco 实例，复跑 25 PTY 性能回放确保输入 P95 零退化。

## Verification Plan

- 单元测试：`project-evidence-assembler.test.ts`（验证风险文件排序、门禁与对抗摘要聚合、路径 containment）、`artifact-annotation.test.ts`（4 类锚点序列化与解析往返）。
- 隐藏窗口 Electron CDP 验证（`ORCA_BACKGROUND_LAUNCH=1`）：
  1. 在 Focus Chat 点击交付卡展开 Split Living Canvas，确认左侧草稿与滚动位置 0 丢失；
  2. 分别在 Diff 与内置浏览器 Design Mode 添加 2 条批注，批量带回群聊并校验回跳锚点；
  3. 切换至 War Room DAG 图验证 6 节点带依赖与并行状态清晰渲染，保存 1280px 与 1440px 深浅色截图至 `verification.md`。

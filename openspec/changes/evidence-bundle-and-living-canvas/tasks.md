# C5 · 30 秒可信证据包、三态活画布与全模态批注实施清单

前置依赖：C2、C4；可选消费 C3。设计依据见 [design.md](design.md)、[空间工作台与证据包](../../../docs/spatial-workbench-and-evidence.md) 与 [验收记录](verification.md)。

## 1. 证据包与全模态批注领域模型

- [x] 1.1 新增 `src/shared/bots/evidence-bundle.ts`，使用 `lazyZodSchema` 定义 `EvidenceBundle`、`EvidenceRiskFile`、门禁矩阵、对抗审稿摘要与零 AI 假分的确定性 `computeEvidenceVerdict`。
- [x] 1.2 新增 `src/shared/bots/artifact-annotation.ts` 及往返单元测试，定义 `diff-line`、`browser-element`、`document-range`、`visual-point` 四类批注锚点与 UTF-8 base64url 无损编解码器。

## 2. 主机证据包自动装配与 RPC

- [x] 2.1 新增 `src/main/bots/project-evidence-assembler.ts`（含 `risk`、`containment`、`store`、`accept` 模块）：确定性采集 Git/文件夹差异统计、高风险置顶、防符号链接逃逸校验、不可变落盘与安全合并/应用。
- [x] 2.2 新增 `src/main/bots/project-evidence-export.ts` 与 `project-evidence-export-html.ts`：实现 100% 离线严格 CSP、防 XSS 转义、Apple/Linear 风格自包含 HTML 与 Markdown 归档导出。
- [x] 2.3 在 `bots-evidence-methods.ts` 与 `bot-rpc-methods.ts` 注册 `bots.groups.evidence.read`、`accept`、`exportHtml`，并更新 `rpc-params-catalog.generated.ts`。
- [x] 2.4 编写并通过 `artifact-annotation.test.ts`、`project-evidence-assembler.test.ts`、`project-evidence-export.test.ts`（18/18 项测试全绿）。

## 3. 三态空间容器与活画布 UI

- [x] 3.1 新增 `RoomSurfaceModeSwitcher.tsx`、`conversation-inspector-context.ts` 与 `RoomLivingCanvas.tsx`，在同窗内支持 `focus` / `canvas` / `war-room` 三态切换并保留 `Esc` 焦点归还与草稿连续性。
- [x] 3.2 重构 `ConversationInspector.tsx` 为 `RoomLivingCanvas` 轻委托，支持在活画布中承载证据包详情、Diff 查看器、War Room DAG 与批注托盘，并在冷群休眠时提供 `clearRoomLivingCanvasCache` 释放机制。
- [x] 3.3 新增 `EvidenceSummaryCard.tsx`、`EvidenceBundleView.tsx`、`EvidenceGateMatrix.tsx`、`EvidenceRiskSpotlight.tsx`、`EvidenceVisualProof.tsx`（含 Before/After 并排与键盘可用对比滑块）。
- [x] 3.4 新增 `AgendaDagWarRoom.tsx`、`agenda-dag-layout.ts` 与 `AgendaDagNodeDrawer.tsx`：纯 SVG/DOM 拓扑分层贝塞尔有向图 + 点击节点展开门禁回执与详情抽屉。

## 4. 全模态批注托盘与锚点回跳

- [x] 4.1 新增 `src/renderer/src/lib/room-annotation-tray.ts` 及单元测试（按 `(hostId, groupId)` 严格隔离、上限 64 条、Zod 校验）。
- [x] 4.2 新增 `AnnotationTray.tsx` 与 `use-living-canvas-actions.ts`，支持四类批注集中管理、选择目标 `@成员`、批量发送回群聊及锚点解析。
- [ ] 4.3 浏览器 Design Mode（`src/main/browser/element-grab/`）自动抓图写入批注托盘与跨窗口点击锚点实机 E2E 闭环仍待实机联调补齐。

## 5. 视觉、性能与端到端验收

- [x] 5.1 严格通过 `oxlint-design-system.json`、`oxlint-dead-classes.json`、`verify:localization-catalog` 与 `tc:web`。
- [x] 5.2 新增 `LivingCanvasCraft.fixture.tsx`，用 `ORCA_BACKGROUND_LAUNCH=1` 运行 `fixtures:shot` 生成 10 张 2× 深浅色实拍截图并人工逐屏视觉验收，归档至 [verification.md](verification.md)。
- [x] 5.3 全量类型检查、单测与静态 ratchet 全部通过。

# C6 · 跨项目待我决策流、端侧语音指挥与移动指挥官实施清单

前置依赖：C2、C5。设计依据见 [design.md](design.md)、[空间工作台与证据包](../../../docs/spatial-workbench-and-evidence.md) 与 [验收记录](verification.md)。

## 1. 跨项目 Needs You 决策流后端与协议

- [x] 1.1 新增 `src/shared/bots/needs-you-feed.ts`，使用 `lazyZodSchema` 定义 `NeedsYouKind`、`NeedsYouItem`、确定性优先级与排序比较器。
- [x] 1.2 新增 `src/main/bots/project-needs-you-feed.ts`（含 `summaries`、`merge`、`host-collector`）：精准投影四类高价值待决策事项（严格排除普通未读聊天与归档群），支持多主机合并与离线只读快照。
- [x] 1.3 在 `bots-needs-you-methods.ts` 与 `bot-rpc-methods.ts` 注册 `bots.groups.needsYou.list` 并同步更新 `rpc-params-catalog.generated.ts`。
- [x] 1.4 编写并通过 `project-needs-you-feed.test.ts` 验证四类过滤、优先级排序、结算即时消失与离线隔离。

## 2. 桌面端 Needs You 决策视图

- [x] 2.1 在 `MessengerRail.tsx` 新增全局「待我处理（`needs-you`）」导航图标与单色 `tabular-nums` 精确计数徽标。
- [x] 2.2 新增 `NeedsYouInboxView.tsx`（含 `NeedsYouDetailPane`、`NeedsYouDetailActionBar`、`NeedsYouQueueRow`、`NeedsYouKindTabStrip`、`use-needs-you-keyboard-nav`、`use-needs-you-feed`、`use-needs-you-actions`）并接入 `MessagesDesktop.tsx`，支持全键盘 `j/k/Enter` 批复与跨项目直跳原群。

## 3. 端侧本地语音指挥与热词纠偏

- [x] 3.1 新增 `src/shared/bots/voice-hotwords.ts`、`voice-mention-draft.ts` 及单元测试：构建 ≤ 256 token / ≤ 1024 字符受限热词提示与中英混说成员名模糊匹配（强制 `autoSend: false`）。
- [x] 3.2 扩展 `src/main/speech/stt-recognizer.ts`、`stt-session-start.ts`、`stt-transcribe-cpp-recognizer.ts`、`stt-service.ts` 支持传入 `hotwordsPrompt`（仅限本地端侧离线执行，绝不发往云端）。
- [x] 3.3 新增 `VoiceCommandComposer.tsx`（含 `use-voice-command-draft`、`VoiceVadMeter`、`VoiceMentionDraftTray`）：零布局抖动 Push-to-Talk、本地离线徽章与可编辑 `@成员` 胶囊防误发草稿托盘。

## 4. 配对移动端「口袋指挥官」升级

- [x] 4.1 新增 `mobile/src/bots/MobileNeedsYouScreen.tsx` 与 `MobileNeedsYouRow.tsx`，呈现跨项目待处理队列、分类筛选与离线主机只读徽标。
- [x] 4.2 新增 `mobile/src/bots/MobileEvidenceBundleSheet.tsx`、`MobileEvidenceSummarySections.tsx`、`MobileEvidenceVisualProof.tsx` 与 `MobileGuardedActionControl.tsx`（二段防误触确认 + 6 秒自动解武装保护，覆盖合并交付与急停整个根任务）。
- [x] 4.3 同步全量桌面与移动端多语言目录并通过 `verify:localization-catalog`、`verify:mobile-localization`、`mobile/tsconfig.json` 与 `mobile/.oxlintrc.json`。

## 5. 端到端验收

- [x] 5.1 新增 `CommanderCraft.fixture.tsx`，用 `ORCA_BACKGROUND_LAUNCH=1` 渲染并复核 10 张 2× 深浅色桌面与窄屏截图，完成核心单元测试与类型门禁（真机物理手机配对推送仍待真机验收，见 [verification.md](verification.md)）。
- [x] 5.2 全量类型检查、移动端编译与静态门禁全部通过。

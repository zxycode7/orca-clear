## Context

桌面导航位于 `src/renderer/src/components/messenger/MessengerRail.tsx`；端侧语音识别服务位于 `src/main/speech/stt-service.ts`、`stt-transcribe-cpp-recognizer.ts` 与 `stt-vad-pause-segmenter.ts`；移动端群聊与配对逻辑位于 `mobile/src/bots/`。产品设计见 [spatial-workbench-and-evidence.md](../../../docs/spatial-workbench-and-evidence.md)。

## Goals / Non-Goals

**Goals：**

- 用户同时运营 10+ 并行项目群时，只需打开「待我处理」一个队列，即可在数分钟内完成全部澄清、审批、日程确认与证据包拍板。
- 端侧语音识别能准确处理中英混说的成员名与核心文件名，并自动结构化为带真实 `memberId` 的 `@成员` 胶囊，且确认前绝不误发。
- 移动端在离开电脑后能通过现有 E2E 加密配对安全查看 30 秒证据包、批准关键步骤或紧急停止任务。

**Non-Goals：**

- 不做云端语音转写强制上传（仍默认使用本地 `transcribe-cpp`；用户自愿在设置配外部端点除外）。
- 不新增独立于现有配对机制的云端推送账号体系。

## Decisions

### 1. 跨项目 Needs You 决策项契约（`src/shared/bots/needs-you-feed.ts`）

```ts
export type NeedsYouKind =
  | 'clarification-or-approval' // 最高优先级：阻塞在途运行的澄清或工具审批
  | 'agenda-draft' // 日程草案待确认并派工
  | 'decision-required' // 门禁耗尽 / 预算熔断 / 冲突 / 对抗评审升级
  | 'evidence-ready' // 30 秒证据包已就绪待采纳

export type NeedsYouItem = {
  id: string // 确定性稳定 ID: `${hostId}:${groupId}:${kind}:${sourceId}`
  hostId: string
  projectId: string
  projectName: string
  groupId: string
  groupName: string
  threadId?: string
  kind: NeedsYouKind
  priority: 1 | 2 | 3 | 4
  title: string
  summary: string
  actorName?: string
  sourceMessageId: string
  planId?: string
  bundleId?: string
  createdAt: number
}
```

- **主机侧精确聚合（`src/main/bots/project-needs-you-feed.ts`）**：从当前已连接主机的项目群存储中按四类精确状态投影（**绝不混入普通未读聊天消息**），桌面端合并所有已连接主机（本地 + SSH + Paired Server）的流并按 `(priority ASC, createdAt ASC)` 排序；
- 任一端（桌面或手机）完成确认/审批/停止后，该条事项立刻从所有端决策流消失，保证双端幂等一致。

### 2. 本地语音指挥与热词纠偏（`src/main/speech/` + `src/renderer/src/components/messenger/VoiceCommandComposer.tsx`）

- 复用现有 `stt-service.ts` 与 `stt-transcribe-cpp-recognizer.ts`：
  - 新增会话上下文热词提示构建器（`src/shared/bots/voice-hotwords.ts`）：动态提取当前项目群所有成员名（含别名）、项目一级目录/关键文件名与活跃分支名，生成限长（≤ 256 token）的本地 Whisper `initialPrompt` / 识别后纠偏映射表；
  - 语音识别结果经过本地成员名模糊匹配器（支持中文同音与中英混说匹配当前群有限名册，例如 3–8 人名册），在输入框中渲染为可点击切换/删除的真实 `@成员` 胶囊；
  - 严格采用「说即草稿、确认即发」防误触机制：Push-to-Talk 松键后落入输入框并展示真实收件人预览，用户按回车或说显式发送口令（需手动开启）后才提交给主机。

### 3. 移动端「口袋指挥官」（`mobile/src/bots/`）

- 新增 `MobileNeedsYouScreen.tsx`：与桌面共享同一 `bots.groups.needsYou.list` RPC 契约，展示跨项目四类待处理事项与离线主机提示；
- 新增 `MobileEvidenceBundleSheet.tsx`：针对 390px 窄屏设计的 30 秒验货视图（门禁状态灯条、审稿官徽章、改动统计、可双指缩放的视觉对比截图轮播、防误触长按/滑动批准合并与紧急停止按钮）；
- 在 `MobileGroupHeaderActions.tsx` 补齐轻量 DAG 分阶段进度条，复用移动端既有语音输入与 `messageId` 幂等重发保护。

### 4. 代码落点

- `src/shared/bots/needs-you-feed.ts` & `src/shared/bots/voice-hotwords.ts`
- `src/main/bots/project-needs-you-feed.ts`
- `src/main/runtime/rpc/methods/`（注册 `bots.groups.needsYou.list` 与增量订阅事件）
- `src/main/speech/stt-session-start.ts` & `stt-transcribe-cpp-recognizer.ts`（接入可选 `hotwordsPrompt` 参数）
- `src/renderer/src/components/messenger/MessengerRail.tsx`（新增全局「待我处理」入口与精确徽标计数）
- `src/renderer/src/components/messenger/NeedsYouInboxView.tsx`（左列表 + 右精简审批/证据预览 + 键盘快捷键 `j/k/Enter`）
- `src/renderer/src/components/messenger/VoiceCommandComposer.tsx`（Push-to-Talk / VAD 波形条、成员名实时胶囊预览）
- `mobile/src/bots/MobileNeedsYouScreen.tsx` & `MobileEvidenceBundleSheet.tsx`

## Risks / Trade-offs

- **热词词表过大导致端侧 Whisper 解码变慢或复读**：严格限制 `initialPrompt` 仅含当前群活跃成员名与最多 20 个高频文件基名（≤ 256 token），并在 `stt-transcribe-cpp-recognizer` 做长度与空串兜底。
- **跨多主机离线重连时的列表闪烁**：每个主机独立标记连接态，离线主机保留上次已知待处理快照并标注「主机离线 · 仅查看」，重连后原子替换。

## Verification Plan

- 单元测试：`project-needs-you-feed.test.ts`（四类状态精准投影、普通聊天不混入、结算后立即消失）、`voice-hotwords.test.ts`（中英混说成员名纠偏与胶囊映射、超长词表截断）。
- 隐藏窗口 Electron CDP 与配对协议验收：
  1. 在两个不同项目同时制造 1 个待确认日程、1 个澄清问题与 1 个就绪证据包 → 在「待我处理」视图用键盘逐项完成批复 → 核对队列清零与原群时间线一致；
  2. 注入受控语音转录样本验证 `@成员` 胶囊准确生成且未确认前不发送；
  3. 通过真实配对加密协议在移动端客户端拉取 `needsYou` 与 `evidence`，执行审批与急停，验证桌面重连后状态完全一致。

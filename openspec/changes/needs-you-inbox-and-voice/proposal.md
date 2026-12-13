## Why

当用户同时在 3–10 个本地/自备主机项目里并行推进十几个任务群时，逐个切项目找红点、翻聊天记录极其消耗注意力；同时，仓库虽然已内置端侧加速语音引擎（`src/main/speech/` 基于 `transcribe-cpp` Metal/Vulkan 与 VAD 断句）及 E2E 加密配对移动端（`mobile/src/bots/`），但语音仍只是简陋的纯文本听写（无法精准识别群成员 `@人名` 与项目文件名），移动端也尚未完整承接「30 秒证据包验货」与「跨项目集中审批」。

## What Changes

- 新增跨项目、跨已连接主机的「待我决策流（Needs You Feed）」：只汇聚真正需要人类介入的四类高价值事项（待确认日程草案、澄清/高危工具审批、就绪的 30 秒证据包、阻塞/熔断人工裁决），支持全键盘极速批复与一键跳转原群。
- 将既有端侧离线语音引擎升级为「本地语音指挥模式」：自动注入当前群成员名册与项目一级路径/热点分支作为本地热词纠偏，在输入框实时高亮匹配到的 `@成员` 胶囊与意图预览，全程 100% 离线隐私运行，确认后才发出（绝不误派工）。
- 升级本地配对移动 App（`mobile/src/bots/`）：首屏提供跨项目「待我处理」队列，支持窄屏原生审阅 30 秒证据包（门禁灯、审稿结论、改动数与前后截图）、防误触滑动批准/合并、查看轻量 DAG 进度条、移动语音回复以及一键急停整个根任务。

## Capabilities

### New Capabilities

- [cross-project-needs-you-inbox](specs/cross-project-needs-you-inbox/spec.md)：跨项目、跨主机四类待人决策事项的实时汇聚、优先级排序、全键盘批复与幂等结算。
- [local-voice-commander](specs/local-voice-commander/spec.md)：100% 本地端侧语音指挥、动态群名册与项目术语热词纠偏、`@成员` 胶囊预览与确认防误触。
- [mobile-commander-experience](specs/mobile-commander-experience/spec.md)：配对移动端的待我处理队列、30 秒证据包验货、防误触审批/急停与轻量 DAG 进度视图。

### Modified Capabilities

扩展 `MessengerRail.tsx` 导航入口、`src/main/speech/` 本地词表提示与 `mobile/src/bots/` 配对交互。

## Impact

依赖 C2（日程与熔断状态）与 C5（30 秒证据包）。涉及 `src/shared/bots/needs-you-feed.ts`、`src/main/bots/project-needs-you-feed.ts`、`src/main/speech/`、`src/renderer/src/components/messenger/` 与 `mobile/src/bots/`。全程纯本地端侧语音 + 既有配对协议，无任何云端强制依赖。

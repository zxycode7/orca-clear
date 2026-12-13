## Why

当前桌面聊天界面（`ConversationPane.tsx` + `ConversationInspector.tsx`）把硬核产出压缩在 378–650px 的窄抽屉里，或者把用户踢进割裂的传统工作台；更重要的是，当多个 Agent 并行完成复杂改动后，群里只有文字回复和一个 Commit SHA，人类缺乏「30 秒安全验货」的结构化证据视图，且只有代码 Diff 支持行级笔记回流，浏览器预览、文档和手机模拟器无法直接点选批注打回修改。

## What Changes

- 将桌面消息窗升级为「三态渐进式空间台」：默认保持极简干净的 **Focus Chat（L1）**；点击任意产物在同窗平滑展开占屏 55%–65% 的 **Split Living Canvas（L2）**（代码/Diff、内置浏览器 Design Mode、Markdown/PDF/图片预览、移动模拟器）；复杂多任务可一键切换 **War Room 交互式 DAG 作战图（L3）**，三态切换全程保留草稿与阅读位置。
- 引入「30 秒可信证据包（Evidence Bundle）」：任务或日程交付时由主机自动聚合变动统计、确定性门禁通过矩阵（C2）、跨模型对抗审稿结论（C3）、高风险变更置顶与自动化视觉截图对比，在群消息卡片、活画布头部和配对移动端统一呈现，并提供一键合并 / 逐文件应用 / 打回返工入口。
- 将既有 Diff 行评抽象为统一的「全模态批注回流（`ArtifactAnnotation`）」，支持代码 Diff 行选、内置浏览器 DOM/像素框选、文档/图片坐标标注与模拟器画面点选，可连续攒批后一键带版本号与锚点发回群聊并精准 `@` 负责人修改。

## Capabilities

### New Capabilities

- [spatial-living-canvas](specs/spatial-living-canvas/spec.md)：三态渐进式空间布局（Focus Chat / Split Living Canvas / War Room DAG 图）与草稿/焦点连续性。
- [verification-evidence-bundle](specs/verification-evidence-bundle/spec.md)：自动装配的 30 秒可信证据包（变更统计、门禁矩阵、对抗审稿结论、高风险置顶、视觉截图与一键采纳动作）。
- [universal-artifact-annotations](specs/universal-artifact-annotations/spec.md)：覆盖代码 Diff、内置浏览器、文档/图片与移动模拟器的统一批注锚点、批量打包回流与历史精确回跳。

### Modified Capabilities

扩展 `ConversationInspector.tsx` 为可变形的活画布与作战图容器，保留原有键盘可达性与设计系统 Token。

## Impact

依赖 C2（门禁结果）与 C4（子工作树交付与文件夹差异），可选消费 C3（对抗审稿结论）。涉及 `src/shared/bots/evidence-bundle.ts`、`src/shared/bots/artifact-annotation.ts`、`src/main/bots/project-evidence-assembler.ts`、`src/renderer/src/components/messenger/`、`src/main/browser/element-grab/` 与 `mobile/src/bots/`。

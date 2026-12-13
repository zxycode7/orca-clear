# Orca Clear 设计文档

Orca Clear 以项目文件夹组织工作。用户在项目里与 Bot 单聊，或把多个 Bot 拉进群，让主 Agent 分派工作。文件、终端、代码审查和远程执行沿用 Orca 基座，既能从聊天结果打开，也能由用户主动使用。

## 从哪里读起

桌面入口由[项目优先的消息客户端](../openspec/changes/project-first-messenger/design.md)定义。项目聊天的基础 OpenSpec Change 为[个人项目任务群](../openspec/changes/add-project-task-chats/proposal.md)，按[实施任务清单](../openspec/changes/add-project-task-chats/tasks.md)跟踪进度。在仓库根目录运行 `openspec status --change add-project-task-chats` 可查看工件状态。

| 文档                                                          | 回答的问题                                                                       |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| [产品总纲与纯本地演进路线](product-blueprint.md)              | 终极定位、四条铁律、9 个 OpenSpec Changes 的依赖关系、分期排期与实现公约。       |
| [全栈精致感与工程美学宪法](craft-and-aesthetics.md)           | 如何把 Apple / OpenAI / Anthropic 级精密仪器范儿渗透进前端、文案、Agent 与后端？ |
| [ClearGraph 编排与对抗评审](cleargraph-orchestration.md)      | 如何用强类型日程协议、确定性验收门禁和异构跨模型对抗评审替代脆弱正则？           |
| [高并发本地工作区引擎](parallel-sandbox-engine.md)            | 同群如何通过动态子工作树并行写入，以及如何用 Rust BLAKE3 实现大目录亚秒级 CoW？  |
| [空间工作台与 30 秒证据包](spatial-workbench-and-evidence.md) | 如何在极简聊天之上无缝展开活画布、DAG 作战图、全模态批注、决策流与端侧语音？     |
| [本地底座与开放团队包](local-runtime-and-team-packs.md)       | 如何实现 60 秒本地 Agent 探测开箱、Rust 守护进程转正、正式签名与 `.orca-team`？  |
| [项目和聊天体验](chat-experience.md)                          | 用户从哪里开始，消息发给谁，怎样看结果、接手和找回工作？                         |
| [领域模型与协作边界](domain-design.md)                        | 谁拥有项目、人格、消息、任务和工作区？并发或断线时，谁负责恢复？                 |
| [Orca 基座能力与迁移](orca-foundation.md)                     | 现有能力在哪里，新界面如何承接，什么条件下可以切换原入口？                       |
| [桌面技术栈与待议事项](technical-agenda.md)                   | 桌面端沿用哪些技术？如何验证交互性能？哪些服务端和部署问题还需讨论？             |
| [上游 Orca 文档](upstream/README.md)                          | 如何查阅原项目的开发说明、交互规范、文档站点和历史设计？                         |

## 当前共识

- 产品面向单个用户，项目和任务默认由本机负责。同一用户可从桌面端或配对的移动 App 进入项目。所有者、客户端和执行主机分别标识，为将来扩展部署方式留出边界。
- 一个项目容纳多个单聊和任务群，每个群只解决一个问题。群可以指定主 Agent。主 Agent 依本群 SOUL 决定亲自完成哪些工作，也可以通过 `@` 委派。接单成员可以继续委派子任务。
- 每个 Bot 有可配置的人格、模型、思考强度和专属设置。同一 Bot 加入不同群时可以承担不同职责。持续保存的工作记录归会话，Bot 按需取用。
- 不同群独立修改代码。Git 项目为可写会话绑定各自的分支和工作树，成果通过审查、检查和合并汇入目标分支。
- 日常负载按每群 3–5 个 Bot、每个 Bot 持有 3–5 个终端设计。用户在前台输入和阅读进展时，并发负载的测量方法见[验收场景](technical-agenda.md#性能与可用性怎样验收)。
- Windows 和 macOS 桌面端沿用 Electron，使用 React 和 TypeScript 实现项目聊天界面，服务端继续使用 TypeScript。先设计完整交互和领域边界，再分模块实现。

本文档记录目标设计。文中的“现有实现”指仓库里可以定位的代码，“建议”指可在评审时调整的设计，“待议”指尚未决定的方案。产品行为变更写入对应设计页，确认的技术决策写明选择、依据和影响范围。

## 试用与验收

桌面预发布版提供 Apple 芯片、Intel Mac、Windows x64 和 Windows ARM64 安装包。下载页列有签名状态和每个文件的 SHA-256。[macOS 下载](https://github.com/zxycode7/orca-clear/releases/tag/clear-v1.4.215-rc.3-macos) · [Windows 下载](https://github.com/zxycode7/orca-clear/releases/tag/clear-v1.4.215-rc.3-windows)

在开发机配置好项目依赖后，从仓库根目录运行 `pnpm dev`。在桌面先选择自己的 Git 仓库或普通文件夹，再在该项目的消息页新建单聊或群聊。已有的 Bot、终端、编辑器和插件继续从原工作台访问。

[已实现的桌面交互](chat-experience.md#桌面状态与事实来源) · [已验证与待验证的任务](../openspec/changes/add-project-task-chats/tasks.md) · [双平台原始性能数据](performance/project-chat-release.md)

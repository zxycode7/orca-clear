## Why

Orca 已具备 Agent、终端、独立工作树和远程执行能力。用户还需要以项目为入口，用一次群聊完成一个问题，并在桌面窗口关闭后继续跟进同一份工作。

## What Changes

- 在项目下创建单聊和任务群。同一位用户从 PC 或配对 App 进入同一条时间线。
- 为群成员保存独立的 SOUL 和运行配置。主 Agent 可亲自交付，任一成员可按实际名册通过 `@` 逐级委派。
- 只投递触发本轮的消息与必要引用，允许 Agent 从当前会话按需查历史。每个可写会话有自己的工作目录。
- 让执行主机持有任务，覆盖关窗后的交接、重连补读和同主机故障恢复。沿用 Electron、React、TypeScript 与 Orca 现有工作台。
- 在 Windows 和 macOS 上以 9、16、25 个终端衡量用户打字、阅读和切群的体验。达标结论来自后续实测。

## Capabilities

### New Capabilities

- [project-task-chats](specs/project-task-chats/spec.md) 定义项目、单聊、单问题群、成员配置和跨端身份。
- [soul-delegation](specs/soul-delegation/spec.md) 定义定向收件人、逐级委派、去重、结果归属和停止范围。
- [conversation-history](specs/conversation-history/spec.md) 定义单条消息投递、会话检索与出处。
- [conversation-workspaces](specs/conversation-workspaces/spec.md) 定义 Git 与普通文件夹的写入隔离和交付。
- [unattended-execution](specs/unattended-execution/spec.md) 定义运行主机、关窗、休眠与故障后的执行语义。
- [workbench-continuity](specs/workbench-continuity/spec.md) 定义同窗工具、旧数据迁移、回退和能力等价验收。
- [chat-responsiveness](specs/chat-responsiveness/spec.md) 定义前台响应和后台终端负载验收。

### Modified Capabilities

这是本仓库的首份 OpenSpec Change。当前基座行为及复用依据见[迁移清单](../../../docs/orca-foundation.md)。

## Impact

涉及客户端视图、主机 RPC、Bot 配置与 Provider 投递、编排存储、会话索引和工作区管理。[技术设计](design.md)记录所有权和切换顺序，[任务清单](tasks.md)记录实施依赖与验收。多人共享服务、跨机灾备接管属于后续扩展。

# 群聊里的 Agent 协作设计

这次阅读覆盖 8 个项目，每组 8 条，共 64 条。每个源码链接固定到阅读时的提交和具体行。标为「新增」的是此次引入的行为，「扩展」沿用已有实现并补齐本次场景，「复用」则由现有能力满足。产品只保留一份日程、一套消息历史与一条派工路径。

## Pi coding agent · 回合和会话

本地入口见 [bot-task-turn.ts](../src/main/bots/bot-task-turn.ts)。

| 源码中的设计                                                                                                                                                              | 为什么采用                           | 在 Orca Clear 里的行为                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ---------------------------------------------------------------------- |
| [流式输出和回合结算分开](https://github.com/earendil-works/pi/blob/38884a82562f5dade0a86ba838e3c6c32c440462/packages/agent/src/agent-loop.ts#L56)                         | 正在生成的半句不能启动下一项工作     | 复用：群里实时显示输出，完成回调才接收正式回报。                       |
| [执行中可以接收补充意见](https://github.com/earendil-works/pi/blob/38884a82562f5dade0a86ba838e3c6c32c440462/packages/agent/src/agent-loop.ts#L185)                        | 用户问进度时不应排在整条写入队列之后 | 复用：忙碌时给支持只读执行的成员单独创建讨论任务，携带当时的进度快照。 |
| [由宿主决定回合结束后的动作](https://github.com/earendil-works/pi/blob/38884a82562f5dade0a86ba838e3c6c32c440462/packages/agent/src/agent-loop.ts#L261)                    | 正文里一句“请继续”不等于有权派工     | 扩展：宿主读日程阶段和前置条件，决定派下一批、总审或停下来。           |
| [中断及模型错误独立于正常结束](https://github.com/earendil-works/pi/blob/38884a82562f5dade0a86ba838e3c6c32c440462/packages/agent/src/agent-loop.ts#L254)                  | 出错前也可能已经生成了“已交付”       | 新增：带运行错误的总审进入人工决定，即使正文带交付标记。               |
| [用稳定标识连接历史条目](https://github.com/earendil-works/pi/blob/38884a82562f5dade0a86ba838e3c6c32c440462/packages/coding-agent/src/core/session-manager.ts#L57)        | 人从侧栏点进原文时需要找到同一个回合 | 扩展：原回报和首次总审各保留独立入口，返工后仍可查。                   |
| [摘要与来源同时保留](https://github.com/earendil-works/pi/blob/38884a82562f5dade0a86ba838e3c6c32c440462/packages/coding-agent/src/core/session-manager.ts#L106)           | 下游只需关键信息，遇到争议仍要读原文 | 新增：依赖方收到上游回报摘录及来源标识。                               |
| [会话状态可以独立于模型上下文](https://github.com/earendil-works/pi/blob/38884a82562f5dade0a86ba838e3c6c32c440462/packages/coding-agent/src/core/session-manager.ts#L128) | 把所有 UI 字段塞进提示会干扰执行     | 扩展：读取日程快照供人浏览，只挑任务、条件和依赖证据给执行人。         |

| [旧会话仍能参与新的读取投影](https://github.com/earendil-works/pi/blob/38884a82562f5dade0a86ba838e3c6c32c440462/packages/coding-agent/src/core/session-manager.ts#L350) | 升级不能使历史群聊、验收记录无法打开 | 扩展：旧任务无依赖字段就按独立任务处理，无证据摘录仍能打开旧回报。 |

## Hermes Agent · 交接的上下文

本地入口见 [project-agenda-runtime.ts](../src/main/bots/project-agenda-runtime.ts)。

| 源码中的设计                                                                                                                                                      | 为什么采用                           | 在 Orca Clear 里的行为                                                 |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ---------------------------------------------------------------------- |
| [先分解父任务再提交子项](https://github.com/NousResearch/hermes-agent/blob/7fdbad6db5c2a4ccc44018cbf3f5e23b018213c8/hermes_cli/kanban_db_graph.py#L90)            | 半张任务板会让其他成员接到残缺的分工 | 复用：确认信息、已确认日程和首批派工在同一事务落库。                   |
| [派工前验证任务图](https://github.com/NousResearch/hermes-agent/blob/7fdbad6db5c2a4ccc44018cbf3f5e23b018213c8/hermes_cli/kanban_db_graph.py#L54)                  | 错误依赖会让整个群安静地卡住         | 新增：草案解析拒绝自依赖、越界编号和重复前置项。                       |
| [待处理与就绪不同](https://github.com/NousResearch/hermes-agent/blob/7fdbad6db5c2a4ccc44018cbf3f5e23b018213c8/hermes_cli/kanban_db_graph.py#L25)                  | “已派工”容易让人误以为有人正在做     | 新增：无前置阻塞才创建实际派工消息；详情区分别显示等待、排队、进行中。 |
| [把上游产出带到下游](https://github.com/NousResearch/hermes-agent/blob/7fdbad6db5c2a4ccc44018cbf3f5e23b018213c8/hermes_cli/kanban_db_context.py#L157)             | 只转发“已完成”会让接手的人重新调查   | 新增：按依赖编号转发对应上游的实际公开结果。                           |
| [为上下文字段设限](https://github.com/NousResearch/hermes-agent/blob/7fdbad6db5c2a4ccc44018cbf3f5e23b018213c8/hermes_cli/kanban_db_context.py#L50)                | 长日志会挤掉验收条件                 | 新增：每项回报摘录最多 600 个 UTF-16 单元，依赖摘录共享 6000 的额度。  |
| [交接可以查看先前尝试](https://github.com/NousResearch/hermes-agent/blob/7fdbad6db5c2a4ccc44018cbf3f5e23b018213c8/hermes_cli/kanban_db_context.py#L130)           | 修订后的结果单独看不出改对了什么     | 新增：返工项可分别打开首次和最新回报。                                 |
| [下一次领取前检查上一次结果](https://github.com/NousResearch/hermes-agent/blob/7fdbad6db5c2a4ccc44018cbf3f5e23b018213c8/hermes_cli/kanban_db_respawn_guard.py#L7) | 已经做完的任务不应再消耗执行配额     | 扩展：分阶段扫描时同时排除已回报和已派发项；重复送达不会再次派工。     |

| [保留阻塞事实](https://github.com/NousResearch/hermes-agent/blob/7fdbad6db5c2a4ccc44018cbf3f5e23b018213c8/hermes_cli/kanban_db_respawn_guard.py#L60) | 用户需要知道为什么轮到自己作决定 | 新增：日程保存前置失败、成员变化、总审未通过与返工轮次用尽的原因。 |

## DeepSeek Harness · 多人任务图

本地入口见 [project-agenda-protocol.ts](../src/main/bots/project-agenda-protocol.ts)。

| 源码中的设计                                                                                                                                                             | 为什么采用                               | 在 Orca Clear 里的行为                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------- | ---------------------------------------------------------- |
| [任务编号属于任务板](https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/team/agent-team/src/task-board.ts#L64)       | 同名负责人领多项工作时不能按姓名计数     | 扩展：侧栏和手机列出稳定原始序号，筛选后也不重排编号。     |
| [创建时限制任务板规模](https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/team/agent-team/src/task-board.ts#L34)     | 畸形模型输出可能在一次确认中派出过多工作 | 复用：草案最多 64 项，限制在派工前生效。                   |
| [任务字段的边界由宿主检查](https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/team/agent-team/src/task-board.ts#L71) | 空任务、空验收和超长字段都难以执行       | 复用：逐行解析合法负责人、交付内容与可观察的验收条件。     |
| [写入须校验所见状态](https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/team/agent-team/src/task-board.ts#L129)      | 另一设备可能已经确认，或群成员已经变了   | 复用：发送校验群版本，确认同时校验草案阶段和当前成员会话。 |
| [禁止依赖环](https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/team/agent-team/src/task-graph.ts#L26)               | 程序无法通过等待解决 A 等 B、B 等 A      | 新增：只允许引用前序任务，这个日程语法在构造时保证无环。   |
| [把依赖保存在任务自身](https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/team/agent-team/src/task-board.ts#L74)     | 执行器和界面不能各猜一次依赖             | 新增：宿主、桌面、手机读取同一组前置编号。                 |
| [由持久状态生成可读视图](https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/team/agent-team/src/projection.ts#L173)  | 聊天摘要和详情数字不一致会使人失去信任   | 扩展：卡片旁的置顶摘要和详情都从已持久化的逐项回报计数。   |

| [把竞争写入串行化](https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/team/agent-team/src/task-board.ts#L57) | 最后一个上游结束时只能产生一份下游任务 | 扩展：沿用群队列，将回报、就绪项与待送达工作在同一事务写入。 |

## OpenCode · 会话里的待办交互

本地入口见 [ConversationActions.tsx](../src/renderer/src/components/messenger/ConversationActions.tsx)。

| 源码中的设计                                                                                                                                                              | 为什么采用                             | 在 Orca Clear 里的行为                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | -------------------------------------------------------------------------- |
| [选定会话内的一份有效列表](https://github.com/anomalyco/opencode/blob/e243abbfa874e25940e4c83e020c4b7d4cf2ada1/packages/app/src/session/composer/todos.ts#L14)            | 从其他对话或旧计划读出来的进度会误导人 | 扩展：群和话题查询先隔离；默认显示最新未交付日程，仍可切换历史。           |
| [摘要优先显示手头的任务](https://github.com/anomalyco/opencode/blob/e243abbfa874e25940e4c83e020c4b7d4cf2ada1/packages/app/src/session/composer/todos.ts#L34)              | 读者想知道大家具体在做什么             | 新增：群顶部显示当前已派发子项的标题，详情区按真实执行信号区分排队和运行。 |
| [完成数和总数并列](https://github.com/anomalyco/opencode/blob/e243abbfa874e25940e4c83e020c4b7d4cf2ada1/packages/app/src/session/composer/todo-pill.tsx#L23)               | 人需要一眼看出还剩多少，不必数图标     | 扩展：回报计数配合有无障碍名称的进度条，失败回报仍标明失败。               |
| [摘要是打开详情的入口](https://github.com/anomalyco/opencode/blob/e243abbfa874e25940e4c83e020c4b7d4cf2ada1/packages/app/src/session/composer/todo-pill.tsx#L45)           | 切到独立工作台会丢掉刚才的讨论         | 扩展：顶部摘要指向该日程的确切标识，完成后让出聊天空间。                   |
| [关闭浮层时恢复触发控件焦点](https://github.com/anomalyco/opencode/blob/e243abbfa874e25940e4c83e020c4b7d4cf2ada1/packages/app/src/session/composer/todo-pill.tsx#L76)     | 键盘用户不应从窗口开头再找一次入口     | 新增：详情支持 Escape，入口仍存在时恢复焦点。                              |
| [一行一个状态与任务标题](https://github.com/anomalyco/opencode/blob/e243abbfa874e25940e4c83e020c4b7d4cf2ada1/packages/app/src/session/composer/todo-pill.tsx#L95)         | 进展信息必须能扫读                     | 新增：侧栏沿时间线对齐状态、负责人、编号和任务，详情留给展开项。           |
| [长任务名称要给其他控件留下空间](https://github.com/anomalyco/opencode/blob/e243abbfa874e25940e4c83e020c4b7d4cf2ada1/packages/app/src/session/composer/todo-pill.tsx#L59) | 一个很长的标题不应挤走状态计数         | 新增：群顶部标题可截断；展开日程保留完整可换行任务名称。                   |

| [人读摘要和结构化结果共存](https://github.com/anomalyco/opencode/blob/e243abbfa874e25940e4c83e020c4b7d4cf2ada1/packages/core/src/tool/plugin/todo.ts#L29) | 把协议 JSON 贴进聊天会冲淡讨论 | 复用：模型提交结构化日程，群聊显示标题、分工预览和可点的卡片。 |

## Aider · 架构讨论与交付

本地入口见 [bot-task-turn.ts](../src/main/bots/bot-task-turn.ts)。

| 源码中的设计                                                                                                                                        | 为什么采用                           | 在 Orca Clear 里的行为                                         |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | -------------------------------------------------------------- |
| [单独定义架构讨论角色](https://github.com/Aider-AI/aider/blob/5dc9490bb35f9729ef2c95d00a19ccd30c26339c/aider/coders/architect_coder.py#L6)          | 确认设计之前人仍需澄清要求           | 复用：群主 Agent 可先讨论，并显式请求只读拟案。                |
| [在进入编辑前确认](https://github.com/Aider-AI/aider/blob/5dc9490bb35f9729ef2c95d00a19ccd30c26339c/aider/coders/architect_coder.py#L17)             | 把讨论当承诺会让模型过早动手         | 复用：人看到交付项和条件后点击确认，宿主才写入派工。           |
| [分别选择规划和实现模型](https://github.com/Aider-AI/aider/blob/5dc9490bb35f9729ef2c95d00a19ccd30c26339c/aider/coders/architect_coder.py#L23)       | 擅长分析的模型未必适合实现           | 复用：负责人和执行人绑定各自成员配置，可跨模型、跨适配器分工。 |
| [空答复不会触发下一步](https://github.com/Aider-AI/aider/blob/5dc9490bb35f9729ef2c95d00a19ccd30c26339c/aider/coders/architect_coder.py#L14)         | 工具退出成功也可能没有交付结果       | 扩展：空回报不能释放依赖项，持久记录失败。                     |
| [精确控制交给编辑角色的上下文](https://github.com/Aider-AI/aider/blob/5dc9490bb35f9729ef2c95d00a19ccd30c26339c/aider/coders/architect_coder.py#L38) | 照搬整个讨论会带入废弃方案           | 扩展：执行输入取确认目标、分配项、验收、指定上游和返工意见。   |
| [让发起者取得实际变更凭据](https://github.com/Aider-AI/aider/blob/5dc9490bb35f9729ef2c95d00a19ccd30c26339c/aider/coders/architect_coder.py#L48)     | 用户需要看到改了哪些行               | 复用：交付提交在群资料里索引，点击直接打开原生差异阅读器。     |
| [返回具体失败位置和上下文](https://github.com/Aider-AI/aider/blob/5dc9490bb35f9729ef2c95d00a19ccd30c26339c/aider/coders/editblock_coder.py#L98)     | “修一下”无法指导有针对性的第二次执行 | 扩展：总审须按编号给出有证据的缺陷，保存原始总审供复查。       |

| [只重试出错部分](https://github.com/Aider-AI/aider/blob/5dc9490bb35f9729ef2c95d00a19ccd30c26339c/aider/coders/editblock_coder.py#L122) | 重复执行成功工作会新增无关改动 | 扩展：只重置总审指出的子项；有前置关系的修复仍依序开展。 |

## LangGraph · 屏障、重启与重放

本地入口见 [project-agenda-runtime.test.ts](../src/main/bots/project-agenda-runtime.test.ts)。

| 源码中的设计                                                                                                                                                                     | 为什么采用                                       | 在 Orca Clear 里的行为                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------ |
| [预先声明必须等待的集合](https://github.com/langchain-ai/langgraph/blob/c3c96aea56269a2f1c4cc546b5b25547dd27bfaa/libs/langgraph/langgraph/channels/named_barrier_value.py#L21)   | 运行中新增一个名字会让完成条件漂移               | 复用：确认冻结日程成员和子项集合。                                 |
| [同一贡献只算一次](https://github.com/langchain-ai/langgraph/blob/c3c96aea56269a2f1c4cc546b5b25547dd27bfaa/libs/langgraph/langgraph/channels/named_barrier_value.py#L58)         | 网络重试不能凭空补齐两个依赖                     | 扩展：同项需匹配当前派工与成员会话；已有回报不重复计入。           |
| [只接受目标屏障的输入](https://github.com/langchain-ai/langgraph/blob/c3c96aea56269a2f1c4cc546b5b25547dd27bfaa/libs/langgraph/langgraph/channels/named_barrier_value.py#L62)     | 另一组任务的回报不能唤醒这里的总审               | 复用：校验阶段、话题、日程和派工消息标识。                         |
| [等待所有必要输入](https://github.com/langchain-ai/langgraph/blob/c3c96aea56269a2f1c4cc546b5b25547dd27bfaa/libs/langgraph/langgraph/channels/named_barrier_value.py#L72)         | 测试读到半成品会产生大量假问题                   | 新增：逐项判断全部前置成功，多个上游汇合后才派给消费者。           |
| [恢复已经收到的贡献](https://github.com/langchain-ai/langgraph/blob/c3c96aea56269a2f1c4cc546b5b25547dd27bfaa/libs/langgraph/langgraph/channels/named_barrier_value.py#L47)       | 应用重启不应让前半天的任务重做                   | 扩展：SQLite 恢复测试涵盖最后一个前置回报跨重启到达。              |
| [一次就绪信号只能消费一次](https://github.com/langchain-ai/langgraph/blob/c3c96aea56269a2f1c4cc546b5b25547dd27bfaa/libs/langgraph/langgraph/channels/named_barrier_value.py#L75) | 最后一个回报被重放可能造成两次总审               | 复用：回报与审查派工一起提交，旧回报被阶段和标识挡住。             |
| [检查点必须包含它依赖的产出](https://github.com/langchain-ai/langgraph/blob/c3c96aea56269a2f1c4cc546b5b25547dd27bfaa/libs/langgraph/langgraph/pregel/_loop.py#L237)              | 状态显示新阶段，但工作实际没有送达，会形成假进度 | 扩展：就绪计算的待办派工与推进阶段同事务，可由现有待送达队列恢复。 |

| [错误与中断须单独处理](https://github.com/langchain-ai/langgraph/blob/c3c96aea56269a2f1c4cc546b5b25547dd27bfaa/libs/langgraph/langgraph/pregel/_loop.py#L167) | 失败上游不能充当可复用的成功产出 | 新增：独立项仍可完成；剩余项都受失败依赖阻塞时，进入人工决定。 |

## CrewAI · 任务契约与验收

本地入口见 [AgendaAssignments.tsx](../src/renderer/src/components/messenger/AgendaAssignments.tsx)。

| 源码中的设计                                                                                                                                             | 为什么采用                           | 在 Orca Clear 里的行为                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | --------------------------------------------------------------- |
| [任务写清预期结果](https://github.com/crewAIInc/crewAI/blob/4a8b2e56c9d81348f1cfc2eea899eb3e6c079946/lib/crewai/src/crewai/task.py#L184)                 | “做一下导出”无法判断是否完成         | 扩展：确认前逐项展示验收条件；执行后展开任务仍能对照原要求。    |
| [允许任务声明输入来自哪些任务](https://github.com/crewAIInc/crewAI/blob/4a8b2e56c9d81348f1cfc2eea899eb3e6c079946/lib/crewai/src/crewai/task.py#L198)     | 同一组内不必把所有结果都喂给每个模型 | 新增：确认后的有向依赖决定交接哪些前置结果。                    |
| [产出附带执行人](https://github.com/crewAIInc/crewAI/blob/4a8b2e56c9d81348f1cfc2eea899eb3e6c079946/lib/crewai/src/crewai/tasks/task_output.py#L44)       | 用户要知道应当找谁追问               | 扩展：桌面可按负责人查找分工，行内标明执行人，原文保留署名。    |
| [保留未经摘要的结果](https://github.com/crewAIInc/crewAI/blob/4a8b2e56c9d81348f1cfc2eea899eb3e6c079946/lib/crewai/src/crewai/tasks/task_output.py#L37)   | 视觉折叠不能牺牲可追溯性             | 扩展：详情展开看证据摘录，独立按钮打开原始回报。                |
| [文本结果可带独立产物](https://github.com/crewAIInc/crewAI/blob/4a8b2e56c9d81348f1cfc2eea899eb3e6c079946/lib/crewai/src/crewai/tasks/task_output.py#L51) | 文件和文字需要不同的查看方式         | 复用：资料按消息、文件、链接、交付筛选，提交进入 IDE 差异视图。 |
| [验收失败的重试次数有限](https://github.com/crewAIInc/crewAI/blob/4a8b2e56c9d81348f1cfc2eea899eb3e6c079946/lib/crewai/src/crewai/task.py#L317)           | 细节改进很容易演变成无期限返工       | 扩展：自动返工限一轮，耗尽时在群日程说明为什么需要人判断。      |
| [把人纳入执行流程](https://github.com/crewAIInc/crewAI/blob/4a8b2e56c9d81348f1cfc2eea899eb3e6c079946/lib/crewai/src/crewai/task.py#L271)                 | 不确定的交付不能被自动宣布成功       | 扩展：人工决定状态在桌面和移动端显示同一原因。                  |

| [执行失败独立于返回的文字](https://github.com/crewAIInc/crewAI/blob/4a8b2e56c9d81348f1cfc2eea899eb3e6c079946/lib/crewai/src/crewai/tasks/task_output.py#L55) | 一句好看的总结不能抵消执行错误 | 扩展：有错误的子项保留失败状态；失败总审也不能交付。 |

## AutoGen AgentChat · 谁该发言、什么时候停

本地入口见 [project-agenda-runtime.ts](../src/main/bots/project-agenda-runtime.ts)。

| 源码中的设计                                                                                                                                                                                                        | 为什么采用                             | 在 Orca Clear 里的行为                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------ |
| [明确规则可直接选发言人](https://github.com/microsoft/autogen/blob/8390985108cb1e3881f5f7297765758d8ad2540c/python/packages/autogen-agentchat/src/autogen_agentchat/teams/_group_chat/_selector_group_chat.py#L163) | 将选择再交给模型容易产生相互委托       | 复用：日程构造派工时直接选表内成员，收齐回报才点名总审。           |
| [选中者必须属于团队](https://github.com/microsoft/autogen/blob/8390985108cb1e3881f5f7297765758d8ad2540c/python/packages/autogen-agentchat/src/autogen_agentchat/teams/_group_chat/_selector_group_chat.py#L171)     | 近似名称或已退出成员不该获得任务       | 复用：拟案校验成员名唯一，派工再核对成员身份和会话。               |
| [允许约束重复发言](https://github.com/microsoft/autogen/blob/8390985108cb1e3881f5f7297765758d8ad2540c/python/packages/autogen-agentchat/src/autogen_agentchat/teams/_group_chat/_selector_group_chat.py#L196)       | 甲乙重复点名只会消耗预算               | 复用：普通委托检查祖先链，日程回报不通过正文 @ 或私信产生派工。    |
| [唯一候选可直接调用](https://github.com/microsoft/autogen/blob/8390985108cb1e3881f5f7297765758d8ad2540c/python/packages/autogen-agentchat/src/autogen_agentchat/teams/_group_chat/_selector_group_chat.py#L211)     | 只有一个执行人时再问一次“派给谁”是浪费 | 复用：日程每项唯一执行人，同一成员可以承接多项。                   |
| [按来源解释停止文本](https://github.com/microsoft/autogen/blob/8390985108cb1e3881f5f7297765758d8ad2540c/python/packages/autogen-agentchat/src/autogen_agentchat/conditions/_terminations.py#L111)                   | 执行人写“已交付”不应结束整个团队       | 扩展：只有当前主审回合可交付，须有证据文字且结尾是独立标记。       |
| [对自动循环设置硬上限](https://github.com/microsoft/autogen/blob/8390985108cb1e3881f5f7297765758d8ad2540c/python/packages/autogen-agentchat/src/autogen_agentchat/conditions/_terminations.py#L62)                  | 两个模型不能自行决定无限返工           | 复用：宿主看返工轮次并拒绝下一轮自动派工。                         |
| [用户可以从外部终止执行](https://github.com/microsoft/autogen/blob/8390985108cb1e3881f5f7297765758d8ad2540c/python/packages/autogen-agentchat/src/autogen_agentchat/conditions/_terminations.py#L404)               | 群已归档或成员已停用时要能打断工作     | 扩展：停止及成员变化转入人工决定，显示成员状态变更原因。           |
| [恢复时重建发言选择状态](https://github.com/microsoft/autogen/blob/8390985108cb1e3881f5f7297765758d8ad2540c/python/packages/autogen-agentchat/src/autogen_agentchat/teams/_group_chat/_selector_group_chat.py#L124) | 重启后重复开会与首次重复派工一样糟糕   | 扩展：持久化当前总审及首次总审标识，恢复后旧审查无法覆盖当前轮次。 |

## 复现与取舍

运行 [日程持久化用例](../src/main/bots/project-agenda-runtime.test.ts) 可覆盖同成员 20 项、重启、重复回报、定向返工、双前置汇合与失败阻断。桌面验收从群聊打开日程、展开子项、查看原始回报，再用 Escape 回到群里；在资料区筛选文件并清除条件。

日程表按阅读顺序引用前面的编号，支持一对多和多对一。执行人成功回报只说明该项可供下游使用，最终交付仍由主审按原验收条件决定。证据摘录仅用于定位，原文和变更可以独立打开；对模型的质量判断没有百分比分数。

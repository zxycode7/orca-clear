## ADDED Requirements

### Requirement: 强类型日程协议与兼容降级

系统 SHALL 提供受限运行凭证鉴权的 `orca bot agenda` 结构化写入通道（`propose`、`report`、`amend`、`review`），由宿主校验成员资格、无环依赖、字段边界与调用者权限；对未调用结构化通道的老式 Agent，系统 SHALL 保留既有 Markdown 语法解析作为降级兜底。

#### Scenario: 包含特殊符号与长描述的结构化日程提案

- **WHEN** 主 Agent 调用 `orca bot agenda propose` 提交包含管道符 `|`、多行说明、4 个有向依赖任务及验证门禁的 JSON 草案
- **THEN** 宿主准确持久化为处于 `draft` 阶段的日程，完整保留字段且不因 Markdown 排版字符产生解析失败

#### Scenario: 非法越权回报或非法依赖图

- **WHEN** 某成员尝试用自身凭证为另一成员的 `item` 调用 `orca bot agenda report`，或主 Agent 提交含循环依赖/不存在成员的草案
- **THEN** 宿主立即拒绝写入并返回明确错误码，原日程状态与消息记录不被破坏

### Requirement: 结构化产物引用与外部日志落盘

系统 SHALL 允许执行者在结构化回执中附带不限 600 字符的摘要指针与产物引用（Commit SHA、文件路径、日志路径、截图路径），并将长日志存储在运行产物目录，避免 SQLite 消息记录膨胀。

#### Scenario: 提交带多份产物的任务回执

- **WHEN** 开发成员调用 `orca bot agenda report` 附带交付 Commit SHA 与两份验证日志路径
- **THEN** 日程项持久记录全部产物引用，且下游依赖节点与主审可按需读取完整日志与原文引用

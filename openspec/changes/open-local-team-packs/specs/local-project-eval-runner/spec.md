## ADDED Requirements

### Requirement: 纯本地隔离项目评测与批注沉淀为项目文件

系统 SHALL 提供 `orca team eval` 命令在独立隔离工作区中运行 `.orca-team/evals/` 下的本地可复现评测用例，输出客观通过率、门禁失败次数与耗时对照报告；同时支持用户将审阅批注显式沉淀为项目内可读规范或本地 Eval 用例，保持 Bot 自身严格无状态。

#### Scenario: 本地对比两组异构 Agent 配置在同一项目上的表现

- **WHEN** 用户执行 `orca team eval --case export-csv-escaping --matrix compare.json --json`
- **THEN** 系统分别为矩阵中的每组本地 Agent 组合创建干净隔离工作区、注入完全无状态的任务输入、执行固定验证门禁并输出可对比的客观结果报告，不污染项目主工作区

#### Scenario: 将重复出现的人类批注沉淀为项目规范而非 Bot 记忆

- **WHEN** 用户在证据包批注上选择「沉淀为项目规则 / Eval」并确认写入 diff
- **THEN** 变更以显式、可 Git Review 的形式写入项目自身规范文件或 `.orca-team/evals/`，不写入任何 Bot 私人记忆库；后续无状态 Bot 阅读项目文件即可遵守该规则

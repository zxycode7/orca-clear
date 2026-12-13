## ADDED Requirements

### Requirement: `.orca-team/` 纯文本开放规范与零记忆纯净性

系统 SHALL 支持按标准化 `.orca-team/` 目录及本地归档格式导出、校验与读取项目团队包（包含角色 SOUL、能力槽位偏好、读写权限、对抗评审视角、验证门禁预设与可选评测用例），并 MUST 拒绝在团队包中夹带 Bot 长期记忆文件、用户凭据或本机绝对路径。

#### Scenario: 从已调优的项目群导出可共享团队包

- **WHEN** 用户在项目内执行 `orca team export` 或点击「导出团队包」
- **THEN** 系统生成包含 `team.yaml`、`roles/*.md` 与 `gates.yaml` 的纯文本目录或归档，自动剥离所有账号凭据、主机路径与历史聊天记录，且不含任何 `MEMORY.md`

#### Scenario: 拒绝夹带非法路径或记忆文件的团队包

- **WHEN** 外部团队包包含 `../` 路径逃逸、符号链接指向包外或声明 Bot memory 注入字段
- **THEN** `orca team validate` 与导入流程直接拒绝该包并报告具体违规项

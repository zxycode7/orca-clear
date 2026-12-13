## ADDED Requirements

### Requirement: 语义错误码与可执行修复指引

系统 SHALL 为项目消息、Agent 探测、日程编排、验证门禁、工作区与主机连接定义稳定的语义错误码（`OrcaErrorCode`），每个暴露给用户或客户端的失败均包含冷静、具体的人类可读说明与可执行的下一步修复提示，不向主界面直接倾倒未处理的内部调用栈。

#### Scenario: 门禁失败或主机离线时的错误呈现

- **WHEN** 某条确定性门禁命令退出码非零，或目标执行主机处于离线态
- **THEN** 桌面与移动端展示对应语义错误原因与直达动作（查看日志或重连主机），不展示原始未格式化异常堆栈

### Requirement: TTY 精准排版与零污染 `--json` CLI 契约

系统 SHALL 使 `orca` CLI 在 TTY 交互模式下输出等宽列对齐、克制状态符号且尊重 `NO_COLOR` 的终端信息（错误附带 `hint:` 修复建议），并在传入 `--json` 时确保 stdout 仅输出严格合法的单份 JSON。

#### Scenario: 在管道与交互终端分别运行诊断命令

- **WHEN** 用户分别在交互终端（含 `NO_COLOR=1`）和脚本管道中带 `--json` 执行 `orca` 子命令并触发成功与失败两种结果
- **THEN** 交互终端按列精准对齐并在 `NO_COLOR=1` 时无 ANSI 转义码；`--json` 模式下 stdout 始终可被 `JSON.parse` 直接解析且错误诊断信息写入 stderr

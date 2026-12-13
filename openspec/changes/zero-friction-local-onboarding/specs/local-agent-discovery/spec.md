## ADDED Requirements

### Requirement: 本地与远程主机 Agent 并行探测

系统 SHALL 在选定执行主机（本机、SSH 或 WSL）上异步并行探测已支持的 CLI Agent，报告其安装路径、版本、本地凭证状态（`ready` / `needs-auth` / `missing` / `error`）与可用模型目录，且单个探测超时不得阻塞其他 Agent 或主进程交互。

#### Scenario: 本机存在已登录与未登录两种 Agent

- **WHEN** 用户在项目引导页或设置中触发本地 Agent 探测，且本机已安装并登录 Claude Code、已安装未登录 Codex、未安装 Gemini CLI
- **THEN** 界面分别将三者标记为立即可用、需要登录与未安装，为需要登录的项提供一键在内置终端运行对应登录命令的入口，且全程不要求创建云端账号

#### Scenario: 某个外部 CLI 探测挂起

- **WHEN** 某一已安装 CLI 在探测版本或状态时超过 2500ms 未返回
- **THEN** 宿主终止该单次探测并将其标记为 `error` 附可读原因，其余 Agent 的探测结果正常返回，桌面界面输入与导航无卡顿

### Requirement: 命令行健康诊断入口

系统 SHALL 提供 `orca agent doctor [--host <id>] --json` 命令，返回与桌面界面一致的探测结果结构，便于用户和自动化脚本排查本地环境。

#### Scenario: 通过 CLI 检查本机 Agent 就绪度

- **WHEN** 用户在终端执行 `orca agent doctor --json`
- **THEN** 命令输出包含每个已检测 Agent 的 `status`、`binaryPath`、`models` 与 `capabilityTags` 的合法 JSON 并在非零失败时给出明确提示

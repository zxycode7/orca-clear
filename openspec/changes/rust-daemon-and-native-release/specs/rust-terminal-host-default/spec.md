## ADDED Requirements

### Requirement: Rust 持久 PTY 守护进程三平台默认启用与安全回退

系统 SHALL 在 macOS、Linux 与 Windows 上默认使用 `native/orca-terminal-host` 作为持久 PTY 守护进程；在 Unix 平台上升级守护进程时 SHALL 通过 `SCM_RIGHTS` 无缝移交活跃 PTY 与终端状态，并在宿主启动异常时自动安全回退至 Node 宿主并记录诊断事件。

#### Scenario: 升级或重启桌面时活跃终端零中断保持

- **WHEN** 用户在项目任务群中持有 9 个运行中 PTY 进程并重启桌面客户端或触发守护进程热升级（macOS/Linux）
- **THEN** 所有子进程 PID 保持存活不中断，重新打开对应工作详情可完整接回原终端句柄与可回放输出

#### Scenario: 极端环境 Rust 守护进程不可用时的平滑降级

- **WHEN** 某台主机因系统策略阻止启动 `orca-terminal-host` 二进制
- **THEN** 运行时自动降级到 Node 持久终端宿主继续服务，界面在诊断信息中标注降级原因而非崩溃或阻塞用户工作

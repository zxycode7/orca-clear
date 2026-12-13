## ADDED Requirements

### Requirement: Windows 原生后台常驻服务管理

系统 SHALL 在 Windows 平台提供 `orca serve service install / uninstall / status / restart` 命令，以无控制台窗口方式注册并管理常驻后台 `orcad` 服务，使 Windows 设备可与 macOS `launchd` 和 Linux `systemd --user` 一致地作为无人值守自备执行主机。

#### Scenario: Windows 注册常驻服务后无窗口完成多棒任务

- **WHEN** 用户在 Windows 主机执行 `orca serve service install` 并关闭全部桌面窗口，随后通过配对客户端向该主机发送任务群消息
- **THEN** 后台无控制台黑框弹出，任务群在 Windows 后台服务中完成多棒委派与交付，且 `orca serve service status --json` 准确报告运行态与连接状态

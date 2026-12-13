## Why

根据实测报告 [project-chat-release.md](../../../docs/performance/project-chat-release.md) 与 [verification.md](../add-project-task-chats/verification.md)，Orca Clear 当前在底层性能、常驻运行和正式发行上仍存在四项硬债：

1. Rust 原生持久 PTY 守护进程 `native/orca-terminal-host` 虽已支持跨升级 `SCM_RIGHTS` 无缝热移交，但桌面与 Node 服务端默认仍走较重的 Node 终端宿主；
2. 25 PTY 并发压测下 Electron 自身占 1.0–1.3 GiB、Windows 总受管理进程工作集达 4.6–4.9 GiB，且 Windows 25 PTY 突发档的热切群 P95 存在 111.5ms 尾延迟毛刺；
3. Windows 缺乏与 macOS `launchd` / Linux `systemd --user` 对等的内置后台常驻服务安装命令（`src/cli/server/serve-service.ts`），导致 Windows 用户难以把本机或自备台式机变成真正的 7×24 常开主机；
4. macOS 仅 ad-hoc 签名未公证、Windows 安装包未做 Authenticode 签名，且 `add-project-task-chats` 遗留 1.4 / 5.7 / 8.3 三项真机物理验收待收官。

## What Changes

- 将 `native/orca-terminal-host`（Rust）切换为 macOS、Linux、Windows 三端默认持久 PTY 守护进程，验证跨版本升级活跃终端零中断热移交与异常安全降级。
- 补齐 Windows 原生用户级常驻后台服务管理（`orca serve service install / uninstall / status / restart`），实现三平台一致的无窗口常开自托管主机体验。
- 实施定向内存压降与尾延迟清零：冷群视图与重型实例自动休眠回收、消灭 Windows 首次热切群 111.5ms 尾延迟毛刺，建立 CI 性能防回归红线。
- 完善 CI 自动化 macOS Apple 公证（Notarization + Stapling）与 Windows Authenticode 签名流水线，并在真实物理 macOS 与 Windows 设备上完成屏幕输入时延、原生中文输入法候选窗与物理合盖 + 常开独立主机的最终收官验收。

## Capabilities

### New Capabilities

- [rust-terminal-host-default](specs/rust-terminal-host-default/spec.md)：三平台默认启用 Rust 持久 PTY 守护进程、零中断热移交与异常诊断回退。
- [windows-native-serve-service](specs/windows-native-serve-service/spec.md)：Windows 原生后台常驻服务安装、开机自启、停止、卸载与无窗口任务续跑。
- [desktop-memory-and-tail-latency](specs/desktop-memory-and-tail-latency/spec.md)：冷群休眠回收、Windows 切群尾延迟根治与双平台硬性性能回归门禁。
- [signed-release-and-physical-acceptance](specs/signed-release-and-physical-acceptance/spec.md)：macOS 公证签名、Windows EV 代码签名与真实物理设备全项验收闭环。

### Modified Capabilities

收口 `add-project-task-chats` 中尚待实机验收的 1.4、5.7 与 8.3 遗留项。

## Impact

无前置依赖，可与 C3–C6 并行推进。涉及 `native/orca-terminal-host/`、`src/main/startup/pty-startup/`、`src/cli/server/serve-service.ts`、`src/renderer/src/store/`、`tests/tools/benchmarks/project-chat/` 与 `.github/workflows/` 发布签名流水线。

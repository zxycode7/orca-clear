# C7 · Rust 守护进程转正、Windows 后台服务与正式发行实施清单

前置依赖：无。设计依据见 [design.md](design.md)、[本地底座与开放团队包](../../../docs/local-runtime-and-team-packs.md) 与 [验收记录](verification.md)。

## 1. Rust `orca-terminal-host` 全面转正

- [x] 1.1 在 `src/main/pty/rust-pty-host/rust-pty-binary-path.ts` 与 `src/main/startup/pty-startup/main-process-pty-startup.ts` 将 macOS、Linux、Windows 默认持久终端宿主切换为 `native/orca-terminal-host`，保留 `ORCA_USE_NODE_DAEMON=1`（及旧开关）紧急逃生开关。
- [x] 1.2 新增 `rust-terminal-host-policy.ts` 并扩展 `pty-backend.ts`：实现启动前二进制与 `pty-bridge-v1` ping 握手预检、故障熔断、自动无感回退 Node 宿主与低基数诊断事件。
- [x] 1.3 运行 `/opt/homebrew/bin/cargo test --manifest-path native/orca-terminal-host/Cargo.toml --locked`（9/9 全部通过）与 `rust-terminal-host-policy.test.ts` / `rust-pty-host.test.ts` 全绿。

## 2. Windows 原生后台常驻服务

- [x] 2.1 新增 `serve-service-windows.ts`（含 `quoting`、`spec`、`status-parse`、`unix` 模块）并接入 `serve-service.ts`、`handler-group-manifest.ts` 与 `src/cli/specs/serve.ts`：实现 `orca serve service install | uninstall | status | restart | logs`（默认无提权、无黑框 Task Scheduler，`--system` 支持 `sc.exe` Windows Service）。
- [x] 2.2 编写并通过 `serve-service-windows.test.ts`（11 项安全转义、注入拦截、XML 生成、状态解析与全生命周期单测）及 CLI 规格一致性测试；Windows 真实物理机安装服务待 Windows CI/真机执行。

## 3. 内存压降与冷群视图休眠

- [x] 3.1 新增 `src/renderer/src/lib/room-view-hibernation.ts`、`use-room-hibernation.ts` 并接入 `MessagesDesktop.tsx` 与 `RoomLivingCanvas.tsx`：维持 1 活跃 + 2 热群 LRU 与 5 分钟空闲 TTL 自动回收重型缓存同时保留草稿与未读，通过 `room-view-hibernation.test.ts`（5/5 全绿）。
- [ ] 3.2 在双平台真实 9 / 16 / 25 PTY 回放基线上采集冷群休眠 + Rust 默认宿主后的前后内存与 Windows 切群尾延迟对照样本并归档至 `docs/performance/`（需 Windows/macOS CI 托管回放机执行）。

## 4. 正式签名公证校验工具与物理真机验收剧本

- [x] 4.1 新增 `config/scripts/desktop-distribution/verify-release-signatures.mjs` 及测试（macOS `spctl` + `codesign` + `stapler` 拒绝 ad-hoc、Windows `signtool /pa` + 时间戳、SHA-256 清单防篡改校验，自检通过）。
- [x] 4.2 新增 `tests/tools/physical-acceptance/run-physical-acceptance-checklist.mjs` 及测试（标准化实机输入时延、原生 IME 候选窗、真实合盖 + 常开主机验收脚本与报告生成器，自检通过）。
- [ ] 4.3 使用正式 Apple Developer ID 公证凭据与 Windows EV 证书产出发行包，并在真实物理 macOS + Windows 设备执行 `run-physical-acceptance-checklist.mjs` 完成最终物理收口（需正式发布凭据与双物理机硬件）。

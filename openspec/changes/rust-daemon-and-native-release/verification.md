# C7 · 实施与验收记录

## 实测证据

- **Rust 守护进程与安全回退**：
  - `/opt/homebrew/bin/cargo test --manifest-path native/orca-terminal-host/Cargo.toml --locked`：**9/9 通过**（6 单元测试 + 3 PTY 桥接集成测试，含 10 并发 PTY 复用与 EOF 清理）。
  - `rust-terminal-host-policy.test.ts` 与 `rust-pty-host.test.ts`：全部通过，覆盖默认 Rust 选择、`ORCA_USE_NODE_DAEMON=1` 逃生开关、二进制缺失与握手超时熔断回退。
- **Windows 原生后台服务与冷群休眠**：
  - `serve-service-windows.test.ts`（11/11 通过）、`room-view-hibernation.test.ts`（5/5 通过）、`help.test.ts` & `args.test.ts` 全部通过；真机执行 `./node_modules/.bin/tsx src/cli/index.ts serve service logs --lines 5 --json` 输出合法 JSON。
- **签名校验与实机剧本工具**：
  - `run-physical-acceptance-checklist.test.mjs`、`verify-release-signatures.test.mjs` 及两个脚本的 `--self-check --json` 均 Exit 0。
- **如实保留的外部环境依赖项（任务 3.2 与 4.3）**：正式 Apple Developer ID 公证证书 / Windows EV 签名证书流水线签名、双平台 25-PTY 回归回放采数与物理显示器/真实合盖实机操作需在具备正式发布凭据与双物理设备的环境中执行。

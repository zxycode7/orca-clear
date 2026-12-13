## Context

现有 Rust PTY 守护进程说明见 [native/orca-terminal-host/README.md](../../../native/orca-terminal-host/README.md)，服务平台入口位于 [src/cli/server/serve-service.ts](../../../src/cli/server/serve-service.ts)，双平台 9/16/25 PTY 基线数据见 [docs/performance/project-chat-release.md](../../../docs/performance/project-chat-release.md)。任何跨平台变更必须遵循 `docs/upstream/agents-md-refs/cross-platform-support.md`。

## Goals / Non-Goals

**Goals：**

- 将已建好的 Rust 底层能力全面转正默认，让用户零感知享受更低内存、崩溃不掉终端与更稳的跨平台常驻后台能力。
- 把桌面端常驻内存与 Windows 切群尾延迟压到清晰可复现的工程预算之内。
- 让用户下载 macOS DMG 和 Windows 安装包时不再被 Gatekeeper / SmartScreen 拦截警告，并彻底完成真机物理验收。

**Non-Goals：**

- 本 Change 不替换 Electron 桌面壳框架（保持全套 Monaco、xterm、内置浏览器与插件生态连续性）；仅把冷资源回收、PTY 宿主与后台进程彻底做轻做硬。

## Decisions

### 1. Rust `orca-terminal-host` 转正策略（`src/main/startup/pty-startup/`）

- 将桌面端与 Node 服务端默认终端宿主从 Node 切换为 `orca-terminal-host`（保留 `ORCA_USE_NODE_DAEMON=1` 紧急逃生开关供排查对照）；
- 启动预检：核验签名二进制完整性、Unix socket (`0o600`) 或 Windows Named Pipe 握手版本与 `binary-v1` 协议兼容；
- 升级零中断热移交：在 macOS/Linux 上验证 `Node -> Rust` 和 `Rust -> Rust` 的 `SCM_RIGHTS` live fd handover，Windows 上验证 ConPTY/WSL 守护进程隔离保活与重连输出完整；
- 若宿主启动异常，自动原子回退至 Node 宿主并向诊断页与本地日志发出单次低基数事件（绝不导致白屏或无法建终端）。

### 2. Windows 原生后台服务（`src/cli/server/serve-service.ts`）

- 在不要求管理员提权的默认模式下，利用 Windows 用户级 Task Scheduler（`OnLogon` + 崩溃自动重启 + 隐藏无控制台窗口运行 `orcad`，通过 `native/windows-cli-launcher` 防止弹出黑框）；
- 在具备管理员权限并显式传入 `--system` 时，支持注册标准 Windows Service，使机器重启未登录前即可作为自备常开主机响应已配对的桌面与移动客户端；
- 提供统一跨平台 CLI 语义：`orca serve service install | uninstall | status | restart | logs`，并对服务状态、监听地址、配对指纹与最近退出码提供 `--json` 输出。

### 3. 内存压降与 Windows 切群尾延迟根治

1. **Windows 首次热切群 111.5ms 毛刺根因排查与修复**：
   - 使用 `tests/tools/benchmarks/project-chat/measure.mjs` 的 Chrome Tracing / CPU Profile 定位 Windows 25 PTY 突发档首次切群的慢路径（重点审计同步存储读取、大列表首次 mount 布局抖动、暗含的 CSS `:has()` 重排和主线程大 JSON 反序列化）；
   - 预热轻量群元数据索引，确保热切群无需额外目录读取（已从 5 次降至 0 次）且首帧排版控制在单帧以内。
2. **冷群与隐藏面板内存自动回收**：
   - 保持当前活跃群 + 最近访问的 2 个热群的内存视图缓存；对超过空闲阈值（默认 5 分钟）的后台冷群释放已渲染虚拟列表 DOM、Monaco Model 缓冲与非活跃活画布预览，仅保留紧凑索引与未发送草稿；
   - 配合 Rust `orca-terminal-host` 的 `malloc_zone_pressure_relief` 与有界 scrollback 缓冲，避免 25 PTY 长时间突发导致总工作集无限爬升。
3. **硬性 CI 预算门禁**：
   - M3 Pro / 物理机：25 PTY 突发输入 P95 < 16ms、热切群 P95 < 35ms、滚轮偏移 0px；
   - Electron 渲染+主进程合计内存较 `1.4.215-rc.3` 实测基线（约 1160–1300 MiB）压降 ≥ 35%。

### 4. 正式代码签名、公证与物理真机验收闭环

- **macOS**：接入 `ORCA_MAC_RELEASE=1` + Developer ID Application 证书签名 + `notarytool` 公证 + `stapler` 装订，CI 自动化校验 `spctl --assess --type execute` 与 `verify:macos-entitlements`；
- **Windows**：接入 Authenticode 签名（支持云端 HSM / SignPath / 证书环境变量）与时间戳服务器，CI 校验 `signtool verify /pa`；
- **物理真机验收剧本（`tests/tools/physical-acceptance/`）**：提供标准可复现验收脚本与记录模板，覆盖：
  1. 真实显示器上的物理键盘按键到屏幕帧延迟采样；
  2. macOS 原生拼音/双拼与 Windows 微软拼音原生候选窗在 25 PTY 突发输出下的选词零误发验证；
  3. 笔记本真实合盖休眠期间，独立常开自备主机（macOS `launchd` / Windows Service / Linux `systemd`）无人值守完成多棒委派与交付，开盖后零冲突补读验证。

## Risks / Trade-offs

- **Windows ConPTY 跨版本句柄不可热移交**：诚实区分 Unix（支持 `SCM_RIGHTS` 无缝热移交）与 Windows（升级时优雅提示活跃终端或保留独立 `orca-terminal-host` 进程待空闲切换），在文档与界面清晰说明。
- **CI 签名密钥管理**：签名流程仅在受保护 release tag 分支触发，本地开发构建继续支持无证书快速打包。

## Verification Plan

- Rust 与桌面热移交测试：`pnpm run test:rust` + `pnpm run smoke:orcad-terminal` + `Node -> Rust` 与 `Rust -> Rust` 活跃 PTY 跨重启完整性测试。
- Windows 服务验收：在 Windows Server / 物理 Windows 11 上执行 `orca serve service install → status → 断连执行任务 → restart → uninstall` 全链路验证。
- 双平台 9/16/25 PTY 前后对比压测报告归档至 `docs/performance/`，真机验收结果归档至 `verification.md` 并同步收口 `add-project-task-chats` 的 1.4 / 5.7 / 8.3。

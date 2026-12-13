# C4 · 实施与验收记录

## 实测证据

- **Rust `native/orca-sidecar` 基准与测试**：
  - `/opt/homebrew/bin/cargo clippy --manifest-path native/orca-sidecar/Cargo.toml --all-targets --locked -- -D warnings`：0 warnings, 0 errors。
  - `/opt/homebrew/bin/cargo test --manifest-path native/orca-sidecar/Cargo.toml --locked`：**30/30 通过**（23 单元测试含 BLAKE3 官方向量验证 + 5 快照集成测试 + 2 watcher 集成测试）。
  - `/opt/homebrew/bin/cargo build --release --locked --manifest-path native/orca-sidecar/Cargo.toml`：产物 `1.3M` stripped。
  - 2,500 文件 / 50 目录（含忽略的 `.git` 与 `node_modules`）APFS 实测（release）：`create = 210ms` 墙钟（内部 `111ms`，`2500/2500 reflinked`），`clean_diff = 13ms`，`incremental_diff (10 变更 + 1 冲突) = 12ms`。
- **Node 侧桥接与真实 Git 并发子工作树集成测试**：
  - `bot-task-folder-copy.test.ts`、`bot-task-folder-apply.test.ts`、`bot-task-subworktree-merge.test.ts`、`bot-task-workspace.test.ts`：全部通过（4 套件、15 项测试全绿），覆盖真机调用 release `orca-sidecar`、v1/v2 双向兼容、3 并行子工作树自动合入与剪枝、同文件同行冲突中止与保护、模拟崩溃跨 SQLite 重开零重复提交恢复。
- **静态与类型检查**：`tc:node`、`check:zod-prefer-lazy-ratchet`、`check:main-sync-spawn-ratchet`、`check:main-sync-fs-ratchet`、`check:max-lines-ratchet` 全部 Exit 0。

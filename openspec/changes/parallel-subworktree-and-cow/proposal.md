## Why

当前本地隔离引擎在重度并发和大项目场景下存在两个核心性能与吞吐瓶颈：

1. [bot-task-workspace.ts](../../../src/main/bots/bot-task-workspace.ts) 为每个任务群仅分配单一 `taskWorkspace`，导致同一群里多个互不依赖的可写子项被迫串行排队写代码，多 Agent 并行能力被人为锁死为 1×；
2. [bot-task-folder-copy.ts](../../../src/main/bots/bot-task-folder-copy.ts) 使用 Node.js 递归流式逐文件计算 SHA-256，遇到包含数千文件或数 GB 资产的非 Git 项目目录（设计稿、文档集、视频/数据文件夹）时首次拷贝和差异对比耗时极长。

## What Changes

- 为 Git 任务群实现「动态子工作树 + 确定性自动合并队列」：当日程同时就绪 ≥ 2 个可写子项时，从群交付分支自动派生隔离的子工作树并行开发；完成后按确定性顺序自动 Rebase/合并回群交付分支，遇到合并冲突时保留双方提交并自动派发结构化冲突消解轮次或交由人类决策。
- 用 Rust 原生命令（复用 `native/orca-sidecar` 跨平台 Cargo 构建链）重写普通文件夹 CoW 快照与差异比对引擎：结合 OS 原生写时复制（macOS `clonefile` / Linux `FICLONE` / Windows ReFS `FSCTL_DUPLICATE_EXTENTS_TO_FILE`）、多核并行 **BLAKE3** 哈希、`(size, mtimeNs, inode)` 元数据增量快路径与智能缓存忽略规则，将 10GB 级目录隔离压至亚秒级。
- 完整保留并强化安全边界：绝不覆盖外部改写的源目录文件、拒绝逃逸符号链接、支持崩溃/中断恢复与子工作树安全剪枝。

## Capabilities

### New Capabilities

- [parallel-git-subworktrees](specs/parallel-git-subworktrees/spec.md)：同群并行写任务自动派生子工作树、确定性串行合并队列、冲突保留与自动/人工消解及安全剪枝。
- [rust-cow-folder-snapshot](specs/rust-cow-folder-snapshot/spec.md)：跨平台 Rust 原生 Reflink + 并行 BLAKE3 亚秒级目录隔离、增量差异比对、智能忽略规则与原子冲突校验回写。

### Modified Capabilities

扩展 `bot-task-workspace.ts` 与 `bot-task-folder-copy.ts` 底层实现，对外工作区引用与安全语义保持完全向后兼容。

## Impact

依赖 C2（`structured-cleargraph-gates` 的日程写节点并发派发）。涉及 `native/orca-sidecar/`（Rust 新增 `snapshot` / `diff` 子命令）、`src/main/bots/bot-task-workspace.ts`、`src/main/bots/bot-task-subworktree-merge.ts`、`src/main/bots/bot-task-folder-copy.ts` 与 `src/shared/bots/bot-task-workspace.ts`。

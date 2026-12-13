# C4 · 动态子工作树并行写入与 Rust BLAKE3 CoW 沙盒实施清单

前置依赖：C2（`structured-cleargraph-gates`）。设计依据见 [design.md](design.md)、[高并发本地工作区引擎](../../../docs/parallel-sandbox-engine.md) 与 [验收记录](verification.md)。

## 1. Rust 原生快照与增量比对引擎（`native/orca-sidecar`）

- [x] 1.1 在 `native/orca-sidecar/src/blake3_hash.rs` 实现零新增外部 Crate 依赖、官方测试向量逐位对齐的纯 Rust BLAKE3 哈希器（`Cargo.lock` 保持 100% 离线可构建），通过 `cargo clippy --locked --all-targets -- -D warnings`。
- [x] 1.2 新增 `native/orca-sidecar/src/reflink.rs`，封装跨平台写时复制原语（macOS `clonefile(2)` + `CLONE_NOFOLLOW`、Linux `FICLONE` ioctl、Windows 安全流式复制）与单遍 fallback 哈希观察器。
- [x] 1.3 新增 `native/orca-sidecar/src/snapshot.rs` 并挂载到 `main.rs`：实现 `orca-sidecar snapshot create`（互相包含检查、逃逸符号链接拒绝、默认缓存忽略 + `.orcaignore`、多线程并行 BLAKE3、原子 v2 基线与失败清理）。
- [x] 1.4 实现 `orca-sidecar snapshot diff`：基于 `(kind, size, mtimeNs)` 元数据快路径过滤未变文件、并行 BLAKE3 校验变更项、识别源目录并发改写冲突并输出结构化 JSON。
- [x] 1.5 在 `native/orca-sidecar/tests/snapshot_tests.rs` 补充 2,500 文件压测、冲突与安全边界测试，`cargo test --locked` 30/30 全部通过。

## 2. Node 侧普通文件夹隔离对接与降级兼容

- [x] 2.1 更新 `src/main/bots/bot-task-folder-copy.ts`（拆分 `bot-task-folder-baseline.ts`、`bot-task-folder-sidecar.ts`）：优先经 `@orca/process-host` 异步调用 `orca-sidecar snapshot create / diff`，保留精确 `BigInt` `mtimeNs`，无二进制或遇旧版 v1 SHA-256 `baseline.json` 时平滑降级兼容。
- [x] 2.2 更新 `src/main/bots/bot-task-folder-apply.ts`：兼容 v1 SHA-256 与 v2 BLAKE3 `revision` 校验及原子暂存发布与冲突保护。
- [x] 2.3 扩展并通过 `bot-task-folder-copy.test.ts` 与 `bot-task-folder-apply.test.ts`（真实调用 release 版 `orca-sidecar` 二进制跑通 v2 全生命周期 + 降级与旧基线兼容，10/10 全绿）。

## 3. Git 动态子工作树与确定性合并队列

- [x] 3.1 在 `src/shared/bots/bot-task-workspace.ts` 扩展 `SubWorktreeMergeEntrySchema`，并在 `bot-group-store-tables.ts` / `bot-group-store.ts` 新增 `bot_group_subworktree_merges` 表、索引与 CRUD。
- [x] 3.2 新增 `src/main/bots/bot-task-subworktree-merge.ts`（含 `types`、`git`、`checkout`、`allocator`、`drain` 模块）：实现同群多写节点按需派生子工作树（受并发上限保护）、按 `(topologyOrder, createdAt, id)` 串行自动 Rebase/Fast-Forward 合入与合入后安全 `git worktree prune`。
- [x] 3.3 实现冲突保护：中止半成品合并、保留双方不可变 Commit SHA 与 `conflictFiles`、返回 `OrcaDiagnosticError('E_WORKSPACE_CONFLICT')` 供消解或人工决策。
- [x] 3.4 在 `bot-task-workspace.ts` 导出 `ensureParallelItemWorkspace` 并接入 `project-agenda-dispatch.ts`，实现 `recoverPendingSubWorktreeMerges` 崩溃重启幂等核对。

## 4. UI 状态可见性与端到端验收

- [x] 4.1 在 `AgendaAssignments.tsx` 与 `AgendaDagWarRoom.tsx` 展示并行子工作树分支名与合并队列状态徽章。
- [x] 4.2 编写并通过真实临时 Git 仓库 + SQLite 测试 `bot-task-subworktree-merge.test.ts`（3 并行写自动合入与剪枝、同文件同行冲突保留与消解重入队、合入中途崩溃重启幂等无重复提交）。
- [x] 4.3 实测 2,500 文件 APFS CoW 快照耗时（release 内部 `111ms`、2500/2500 reflink、增量 diff `12ms`）归档至 [verification.md](verification.md)，全仓门禁全部通过。

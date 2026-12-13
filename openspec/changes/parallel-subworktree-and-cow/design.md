## Context

现有 Git 工作区分配位于 [bot-task-workspace.ts](../../../src/main/bots/bot-task-workspace.ts)，普通文件夹复制位于 [bot-task-folder-copy.ts](../../../src/main/bots/bot-task-folder-copy.ts)，Rust 文件监听 sidecar 位于 [native/orca-sidecar](../../../native/orca-sidecar/README.md)。整体架构见 [parallel-sandbox-engine.md](../../../docs/parallel-sandbox-engine.md)。

## Goals / Non-Goals

**Goals：**

- 同群 3–5 名可写开发 Agent 在 Git 项目里真正并行修改代码，零文件相互踩踏，完成后自动确定性地汇总到唯一群交付分支 `task-<groupId>`。
- 普通文件夹（10,000 文件 / 多 GB 规模）首次克隆 + 基线与增量差异对比压到亚秒级（APFS / Btrfs / ReFS），无 CoW 的卷平滑降级为多线程并行拷贝且无主线程阻塞。
- 严格遵循 `docs/upstream/agents-md-refs/git-workflow.md` 与 `cross-platform-support.md` 规范。

**Non-Goals：**

- 本 Change 不涉及多人同时向远端 GitHub 推分支或云端对象存储同步；所有隔离与合并均在项目所属执行主机（本地/SSH/WSL）本地完成。

## Decisions

### 1. Git 子工作树与合并队列持久化模型（`src/shared/bots/bot-task-workspace.ts`）

在 `BotTaskWorkspace` 之外新增 `SubWorktreeMergeEntry`（存入 SQLite `bot_group_subworktree_merges` 表）：

```ts
export type SubWorktreeMergeEntry = {
  id: string
  groupId: string
  planId: string
  itemId: string
  operationId: string
  branch: string // task-<groupId>-<itemId>-r<round>
  worktreePath: string
  baseCommit: string
  headCommit?: string
  status: 'active' | 'queued-merge' | 'merging' | 'merged' | 'conflict' | 'abandoned'
  mergedCommit?: string
  conflictFiles?: string[]
  createdAt: number
  updatedAt: number
}
```

### 2. 并行派发与串行合并流程（`src/main/bots/bot-task-subworktree-merge.ts`）

1. **何时派生子工作树**：
   - `assignItems` 检查本次及当前在途的可写任务数；若同一群仅 1 个写任务，直接绑定群主工作树（保持零额外成本）；
   - 若出现 ≥ 2 个同时在途的可写子项，且仓库为 Git，则以群交付分支当前 `HEAD` 为基线，使用现有 `runtime.createManagedWorktree`（`branchIntent: 'create-exact'`、`activate: false`、`runHooks: false`）为每个子项分配独立子工作树并记录 `SubWorktreeMergeEntry`。
2. **合并队列（Keyed Serialized per `groupId`）**：
   - 子项通过自身局部验证门禁并产生交付 Commit 后，将状态置为 `queued-merge` 并入队；
   - 队列按「依赖拓扑序 → 完成时间序」取出队头：
     - 若群主分支仍等于 `baseCommit`，直接 fast-forward 群主分支；
     - 否则在子工作树执行 `git rebase <groupBranch>`（或在独立临时合并目录三方合并），成功后复跑群级整合门禁，通过则快进群主分支并将条目置为 `merged`，记录不可变 `mergedCommit`；
     - 若发生真实合并冲突：中止半成品 rebase/merge 以保持工作区干净，把冲突文件列表、双方 Commit SHA 与任务意图写入 `conflict` 状态，向原执行者（或主 Agent）派发一次受预算约束的「冲突消解子轮次」；若消解后仍失败或超出预算，暂停后续依赖并转入 `decision`（不丢失任一方提交）。
3. **剪枝与崩溃恢复**：
   - 条目进入 `merged` 后保留 `mergedCommit` 与消息引用，异步清理对应子工作树目录及临时分支引用；
   - 宿主重启后扫描未终结的 `merging` / `queued-merge` 条目，核对真实 Git ref 与 `mergedCommit` 实现幂等续跑。

### 3. Rust 原生 CoW 快照与 BLAKE3 增量引擎（`native/orca-sidecar/src/snapshot.rs`）

在 `native/orca-sidecar` 新增两个非阻塞 CLI 子命令（通过 JSON stdout 输出，Node 侧通过现有异步子进程封装调用，严禁同步阻塞主进程）：

- `orca-sidecar snapshot create --source <dir> --dest <dir> --baseline <file> [--ignore-file <path>]`：
  - 安全校验：拒绝源目录与目标目录互相包含、拒绝指向目录外的绝对或逃逸符号链接；
  - 默认智能排除可再生大缓存目录（`.git`、`node_modules`、`.cache`、`target`、`dist`、`build` 等，可由项目根目录 `.orcaignore` 或用户选项覆盖）；
  - 优先使用 OS 原生 Reflink（macOS `clonefile` / Linux `ioctl(FICLONE)` / Windows `FSCTL_DUPLICATE_EXTENTS_TO_FILE`），不支持时用 `rayon` 线程池并行复制；
  - 并发计算每文件 **BLAKE3** 并写入版本化紧凑 JSON/NDJSON 基线文件（含 `schemaVersion: 2`, `relativePath`, `kind`, `size`, `mtimeNs`, `mode`, `blake3`）。
- `orca-sidecar snapshot diff --source <dir> --copy <dir> --baseline <file>`：
  - 先用 `stat` 元数据快路径跳过 `(size, mtimeNs)` 未变文件，仅对变化条目并行校验 BLAKE3，输出与现有 `BotTaskFolderChange` 兼容的变更与冲突分类（含源目录并发改写冲突检测）。
- **平滑降级**：若目标远程主机尚未部署新版 `orca-sidecar` 二进制，自动透明回退到现有 Node.js 实现（并支持读取旧版 SHA-256 `baseline.json`）。

### 4. 代码落点

- `native/orca-sidecar/Cargo.toml`（引入 `blake3`、`rayon`、`ignore` 等最小锁定依赖）
- `native/orca-sidecar/src/snapshot.rs`、`native/orca-sidecar/src/reflink.rs`、`native/orca-sidecar/src/main.rs`
- `src/shared/bots/bot-task-workspace.ts`（扩展 `SubWorktreeMergeEntry` 与子工作树状态字段）
- `src/main/bots/bot-task-workspace.ts` & `src/main/bots/bot-task-subworktree-merge.ts`（新增：动态派生与串行合并队列）
- `src/main/bots/bot-task-folder-copy.ts`（优先调用 `orca-sidecar snapshot`，无二进制或旧基线时透明兼容回退）
- `src/main/bots/project-agenda-runtime.ts`（在并行写节点就绪时分配子工作树，门禁通过后入合并队列再放行下游）

## Risks / Trade-offs

- **子工作树磁盘占用**：大型仓库若同时创建 5 个子工作树可能短暂占磁盘。解法：设置同群最大并发子工作树配额（默认 4，受主机可用空间前置检查），合并成功后即时剪枝。
- **跨卷 Windows/Linux 无法 Reflink**：自动回退多线程拷贝，并通过 `.orcaignore` 跳过 `node_modules`/`target` 等巨型目录确保速度可控。

## Verification Plan

- Rust 单元与集成测试：`cargo test --manifest-path native/orca-sidecar/Cargo.toml --locked`（验证 10,000 文件快照、增量 diff、逃逸符号链接拒绝、外部并发改写冲突检测、Reflink 回退）。
- Git 真实并发与崩溃测试：`bot-task-subworktree-merge.test.ts`（3 个并行写任务互不冲突自动合入、2 个并行写任务改同一文件同一行触发冲突保留与自动消解、合并中途模拟中断后重启幂等恢复）。
- 性能基准脚本：在 `tests/tools/benchmarks/` 新增普通文件夹快照基准，实测 10,000 文件目录建副本 < 500ms、增量 diff < 100ms 并写入 `verification.md`。

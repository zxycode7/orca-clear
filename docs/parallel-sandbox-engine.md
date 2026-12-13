# 高并发本地工作区引擎：动态子工作树与 Rust BLAKE3 亚秒级 CoW 沙盒

本文档定义 Orca Clear 如何彻底打通「同群多 Agent 真正并行写代码」和「超大非 Git 项目亚秒级隔离回写」两大底层硬核能力。对应 OpenSpec Change：[`parallel-subworktree-and-cow`](../openspec/changes/parallel-subworktree-and-cow/proposal.md)。

## 现状瓶颈分析

1. **Git 同群并行写入被迫串行**：当前 [bot-task-workspace.ts](../src/main/bots/bot-task-workspace.ts) 为每个任务群仅创建单一 `taskWorkspace`（一条群分支 + 一份 worktree）。当一个日程里有 3 位开发分别负责前端组件、后端 RPC 和 CLI 命令且互无前置依赖时，写任务仍需排队操作同一目录，并发加速比退化为 1×。
2. **普通文件夹拷贝在大型目录上严重卡顿**：当前 [bot-task-folder-copy.ts](../src/main/bots/bot-task-folder-copy.ts) 使用 Node.js 主线程异步递归遍历目录，并对**每一个文件**流式计算 SHA-256 生成 `baseline.json`。面对包含数千图片/视频/依赖包（如 5–20GB 设计工程、数据科学目录或未建 Git 的代码文件夹）时，首次建副本耗时可达数十秒至数分钟，且易触发磁盘膨胀与 I/O 抖动。

## 一、Git 动态子工作树与确定性合并队列

### 1.1 层级隔离模型

```mermaid
flowchart TD
    Base["项目目标分支 (如 main @ baseCommit)"] --> GroupBranch["群交付分支 task-<groupId> (唯一对外交付面)"]
    GroupBranch --> Sub1["子工作树 #item-1 (分支 task-<groupId>-item-1)"]
    GroupBranch --> Sub2["子工作树 #item-2 (分支 task-<groupId>-item-2)"]
    GroupBranch --> Sub3["子工作树 #item-3 (分支 task-<groupId>-item-3)"]
    Sub1 --> Queue["群内串行自动合并队列 (Rebase + Fast-Forward / 3-Way Merge)"]
    Sub2 --> Queue
    Sub3 --> Queue
    Queue --> GroupBranch
    GroupBranch --> Gate["群级整合验证门禁 + 最终交付 Commit"]
```

### 1.2 核心规则

1. **按需自动分叉**：
   - 当日程仅有一个并发写节点时，直接复用群主工作树，零额外开销；
   - 当同一时刻有 ≥ 2 个可写子项同时就绪（且均非只读），宿主自动从当前群交付分支的最新 `HEAD` 为每个写节点分配独立子工作树（`task-<groupId>-item-<n>-r<round>`），并在 SQLite 事务中绑定到该次 `operationId` 与 `agendaStep`。
2. **确定性串行合并队列（Merge Queue）**：
   - 子节点通过自身局部验证门禁后，向群合并队列登记提交 SHA；
   - 合并队列按「前置拓扑序 → 完成时间序」逐个合入群交付分支：
     - **无冲突路径**：优先 fast-forward，若群分支已前移则自动在子工作树执行 `git rebase` 或三方合并，复跑受影响验证门禁，通过后推进群交付分支并记录合并回执；
     - **语义/文本冲突路径**：保留完整冲突上下文（冲突文件列表、双方提交 SHA、双方任务意图与原始消息引用），**绝不静默丢弃任一方改动**；自动生成一条结构化冲突消解子任务，默认交由后合入者（或指定主 Agent）在独立合并工作树中解决冲突、重跑验证门禁后再合入；若超限仍冲突则暂停合并并转交人类决策。
3. **生命周期与空间回收**：
   - 子工作树在合入群分支且通过校验后，保留其不可变 Commit SHA 引用，磁盘子工作树目录在安全窗口后自动剪枝（`git worktree prune`），只保留群主工作树供用户随时打开审查或编辑；
   - 任何异常中断、关窗或崩溃后重启，宿主通过 SQLite 中的合并队列记录与真实 Git ref 核对状态，避免重复合并或遗留孤儿分支。
4. **跨主机一致**：本地主机、SSH 远程主机与 WSL 主机复用同一套执行主机路由协议，所有 Git 操作均在拥有该仓库的实际主机上执行。

## 二、Rust 原生亚秒级普通文件夹 CoW 沙盒

### 2.1 为什么用 Rust 原生二进制承载快照与比对

复用仓库现有的 Rust 原生组件构建链（[native/orca-sidecar](../native/orca-sidecar/README.md) 与 [native/orca-terminal-host](../native/orca-terminal-host/README.md) 的同一套 Cargo + 跨平台预构建体系），新增原生工具模块（或合并进 `orca-sidecar` 子命令 `orca-sidecar snapshot`）：

1. **OS 原生写时复制（Zero-Copy Reflink）**：
   - **macOS (APFS)**：直接调用 `clonefile(2)` 目录/文件级写时复制，几乎零额外磁盘占用，复制 10GB 文件毫秒级完成；
   - **Linux (Btrfs / XFS / bcachefs)**：使用 `FICLONE` ioctl 写时复制，非 CoW 文件系统自动平滑降级为多线程并行拷贝；
   - **Windows (ReFS / Dev Drive)**：优先使用 `FSCTL_DUPLICATE_EXTENTS_TO_FILE` 块克隆，NTFS 自动降级为并行拷贝并尊重 Windows 瞬态锁重试语义。
2. **并行 BLAKE3 + 元数据快路径（Stat-Indexed Incremental Diff）**：
   - 基线记录保存 `(relativePath, kind, size, mtimeNs, mode, blake3)`；
   - 生成基线与比对差异时使用 Rust `rayon` 多核并行 + **BLAKE3**（速度为单线程 JS SHA-256 的 20–50 倍）；
   - 二次扫描时若 `(size, mtimeNs, inode/fileIndex)` 均未变化则跳过全量重算，仅对变更路径验证 BLAKE3，大目录差异计算从数十秒压至 **< 100ms**。
3. **智能分层忽略与安全护栏**：
   - 自动识别并排除巨型可再生构建缓存/依赖目录（如 `.git`、`node_modules`、`.cache`、`target`、`dist` 等，支持项目自定义 `.orcaignore` 覆盖）；
   - 保持现有全部安全红线：拒绝指向目录外的绝对或逃逸符号链接、支持单文件并发修改冲突检测（源目录在任务期间也被用户改动时保留双方内容并高亮冲突）、原子暂存发布与磁盘空间不足自动清理未发布副本。

### 2.2 性能与可靠性验收预算

| 场景                                      | 改造前基线                     | 改造后目标                                                   |
| :---------------------------------------- | :----------------------------- | :----------------------------------------------------------- |
| 10,000 文件 / 2GB 普通文件夹建副本 + 基线 | ~15–40 秒（主线程 I/O 压力大） | **< 400ms**（APFS / ReFS / Btrfs） / **< 3s**（普通回退）    |
| 副本与源目录差异比对（仅改 10 个文件）    | 数秒全量重哈希                 | **< 80ms**                                                   |
| 同群 3 名开发并行写 3 个模块（Git 仓库）  | 串行执行，耗时 3×              | 独立子工作树全并行，耗时 ~1.1×，自动合入零数据丢失           |
| 冲突与崩溃恢复                            | 无子工作树合并状态             | 模拟进程强杀与双人改同一行，重启 100% 恢复状态、保留双方提交 |

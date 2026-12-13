## ADDED Requirements

### Requirement: Rust 原生 Reflink 与并行 BLAKE3 目录快照

系统 SHALL 优先通过原生 Rust `orca-sidecar snapshot` 命令在项目所属主机执行普通文件夹隔离副本创建与基线生成，在支持写时复制的文件系统上使用 OS 原生 Reflink，并结合多核并行 BLAKE3 与智能缓存忽略规则实现大目录亚秒级隔离。

#### Scenario: 大型普通文件夹亚秒级创建独占副本

- **WHEN** 用户在一个包含 10,000 个文件的非 Git 设计/文档项目文件夹发起首个可写任务
- **THEN** 宿主通过 `orca-sidecar snapshot create` 在 APFS/Btrfs/ReFS 卷上以写时复制生成独占副本与 BLAKE3 基线（耗时显著低于 Node 逐文件 SHA-256），且自动排除 `.git`、`node_modules` 等默认或 `.orcaignore` 指定的缓存目录

#### Scenario: 增量差异比对与外部并发改写保护

- **WHEN** 任务期间副本修改了 5 个文件，同时用户在原项目目录外部修改了其中 1 个文件
- **THEN** `orca-sidecar snapshot diff` 利用元数据快路径在百毫秒内返回精准变更集，将同时被双方修改的文件标记为冲突并阻止静默覆盖

### Requirement: 逃逸符号链接拒绝与向后兼容降级

系统 SHALL 拒绝隔离指向源目录之外的符号链接，并在未部署新版 `orca-sidecar` 二进制的旧远程主机上平滑回退至既有 Node 实现与旧版基线读取。

#### Scenario: 包含目录外符号链接的普通文件夹

- **WHEN** 源文件夹中包含指向 `/etc/hosts` 或上级目录的符号链接
- **THEN** 快照创建显式拒绝该非法链接并清理未发布的临时副本，不向工作区泄漏目录外文件

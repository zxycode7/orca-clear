## Context

仓库已有单 Bot 分享打包基础设施（`src/main/bots/sharing/`）和声明式面板插件体系（`src/shared/plugins/declarative/`）。本变更将其扩展为项目级、纯本地、开源可共享的 `.orca-team/` 标准与本地评测闭环，详细理念见 [local-runtime-and-team-packs.md](../../../docs/local-runtime-and-team-packs.md)。

## Goals / Non-Goals

**Goals：**

- 任何开源仓库放入 `.orca-team/` 后，拉取仓库的用户在 Orca Clear 打开该项目即可一键加载经过作者打磨的多 Agent 协作阵型与项目验证门禁。
- 团队包 100% 透明可读、可 Git diff 审查、零云端依赖、零隐私凭据泄露、零 Bot 记忆文件。
- 严格把「经验积累」放在项目自身可读文件与可复现本地评测里，让任何无状态 Bot 换上来读项目就能直接交出顶级结果。

**Non-Goals：**

- 不做托管式付费应用商店、云端抽成结算系统或强制登录社区账号。
- 严禁团队包携带或注入任何 `MEMORY.md`、个人 API Key、本机绝对路径或隐藏后台脚本。

## Decisions

### 1. `.orca-team/` 开放规范与静态校验（`src/shared/bots/team-pack-schema.ts`）

标准目录布局：

- `team.yaml`：
  ```yaml
  schemaVersion: 1
  id: hardcore-fullstack-squad
  name: 硬核研发战队
  version: 1.0.0
  license: MIT
  leadRole: architect
  roles:
    - id: architect
      file: roles/architect.md
      readOnly: true
      preferredCapabilities: [reasoning]
    - id: implementer
      file: roles/implementer.md
      readOnly: false
      preferredCapabilities: [coding]
    - id: reviewer
      file: roles/reviewer.md
      readOnly: true
      preferredCapabilities: [reasoning]
      preferDifferentProviderFrom: implementer
      adversarialLens: architecture-correctness
  gatePresetsFile: gates.yaml
  evalsDir: evals
  ```
- **导出清洗与导入红线（`src/main/bots/team-packs/team-pack-validator.ts`）**：
  - 导出时自动剥离任何凭据引用、本机用户路径、主机 ID 与历史聊天记录，且拒绝打包任何 `MEMORY.md` 或状态数据库；
  - 导入时校验全部相对路径 containment（防 `../` 逃逸与符号链接逃逸）、禁止未经显式审批自动激活 `gates.yaml` 中的任意 shell 命令或未授权声明式面板。

### 2. 安全导入审阅与跨机异构绑定（`src/main/bots/team-packs/team-pack-importer.ts`）

- 当用户打开包含 `.orca-team/` 的项目目录或导入本地 `.orca-team.zip` 归档时：
  1. 解析并调用 C1 的 `team-preset-slot-binding` 自动把每个角色槽位映射到当前主机已探测就绪的 CLI Agent（优先满足 `preferDifferentProviderFrom` 异构约束）；
  2. 弹出清晰的「团队包导入审查卡」：逐项列出所有角色、读写权限、映射到的本机 Agent、以及 **`gates.yaml` 中每条即将被允许运行的命令原文**；
  3. 仅在用户显式批准后才将该团队模板注册到该项目，并记录命令门禁审批指纹（日后 `gates.yaml` 内容变更时自动要求重新确认，防止 `git pull` 静默引入恶意门禁命令！）。

### 3. 无状态本地项目评测套件（`src/main/bots/team-packs/team-eval-runner.ts`）

- 在 `.orca-team/evals/<case-id>.yaml` 中以纯文本定义可复现本地测试任务：
  ```yaml
  id: export-csv-escaping
  title: CSV 导出正确转义引号与逗号
  prompt: '为导出模块补充 RFC 4180 CSV 转义并保证不破坏现有接口'
  baseRef: HEAD # 可选，固定某次基线提交保证绝对可复现
  gates:
    - kind: command
      label: 单元测试
      command: 'pnpm test src/export/csv.test.ts'
      required: true
  ```
- 提供 CLI `orca team eval [--pack .orca-team] [--case <id>] [--matrix <config.json>] --json` 与桌面轻入口：
  - 每个用例在全新隔离的临时 Git worktree / CoW 目录中启动无状态团队运行，按固定日程与确定性门禁判分；
  - 输出客观量化对照报告：一次门禁通过率、总自愈次数、对抗评审捕获阻塞数、总轮次与总耗时；
  - **批注转项目规范/Eval 一键沉淀**：用户在日常证据包/批注中可点击「沉淀为项目规则或 Eval 用例」，生成可读 Markdown diff 供用户审阅并写入项目自身文档（如 `AGENTS.md` / `docs/`）或 `.orca-team/evals/`，完全透明、可 Git Review、零黑盒 Bot 记忆。

### 4. 代码落点

- `src/shared/bots/team-pack-schema.ts`（Zod Schema、`.orca-team` 清单与审批指纹计算）
- `src/main/bots/team-packs/team-pack-validator.ts`（路径 containment、禁止 memory/密钥夹带检查）
- `src/main/bots/team-packs/team-pack-exporter.ts` & `team-pack-importer.ts`（目录读写、`.zip` 归档导入导出与审批指纹校验）
- `src/main/bots/team-packs/team-eval-runner.ts`（隔离沙盒本地评测调度与对照报告生成）
- `src/cli/bots/bot-team.ts`（挂载 `orca team export | import | validate | eval`）
- `src/main/runtime/rpc/methods/`（注册 `bots.teamPacks.inspect | apply | export | runEval`）
- `src/renderer/src/components/messenger/TeamPackReviewDialog.tsx` & `TeamEvalReportView.tsx`

## Risks / Trade-offs

- **供应链投毒风险（克隆陌生 Git 仓库含恶意 `.orca-team/gates.yaml`）**：强制默认不自动启用任何命令门禁；门禁按 `(repoId, hostId, canonicalCommandHash)` 记录用户显式审批，只要 `git pull` 修改了哪怕一个字符，立即失效并要求用户重新审查批准。
- **评测成本控制**：`orca team eval` 必须显式指定 `--case` 或单次预算上限，防止误跑大批量用例消耗用户本地模型额度。

## Verification Plan

- 单元测试：`team-pack-validator.test.ts`（拦截路径穿越、`MEMORY.md` 夹带、伪造绝对路径、门禁篡改后审批指纹失效）、`team-pack-exporter-importer.test.ts`（导出→剥离私密字段→跨不同已装 Agent 机器导入无损映射）。
- 隔离沙盒评测验证：在受控测试仓库执行 `orca team validate` → `orca team export` → 新配置导入审批 → `orca team eval --case <id> --json` 跑出完整量化对比 JSON，并验证批注一键沉淀写入项目规范文件而非 Bot memory。

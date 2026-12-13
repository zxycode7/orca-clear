# Orca Clear 产品总纲与纯本地演进路线

Orca Clear 的终极目标不是「再做一个 AI IDE」，也不是「套壳云端聊天工具」，而是把人类最直觉的项目协作范式（选项目 → 建群分工 → 验收交付）与工业级分布式 Agent 执行底座融合，打造成**全球第一的纯本地开源异构多 Agent 工作台**。

## 四条不可动摇的产品铁律

1. **绝对的硬核 × 相对的简单使用**
   - **上手简单**：新用户打开本地文件夹即可在 60 秒内探测本机已装 CLI Agent、套用预制团队模板、在类似日常工作群的干净界面里开始协作，无需记忆复杂语法或命令行。
   - **内核硬核**：简单外表之下是航空航天级的工程确定性——结构化 DAG 编排、确定性命令/视觉验收门禁、异构模型红蓝军对抗评审、同群动态子工作树并行写入与自动合并、亚秒级 Rust CoW 隔离、30 秒可信证据包与全模态批注回流。用户不需要被迫学硬核概念，但在每一次任务验收、并发交付和故障恢复里都能直观感受到压倒性的硬核实力。
2. **100% 纯本地开源、BYO Everything**
   - 不依赖托管云算力、不设闭源 SaaS 账单墙、不强迫上传源码到第三方中控服务器。
   - 充分利用用户本机、自备常开主机、SSH 与 WSL 上已经拥有的各类 Agent（Claude Code、Codex、Gemini、DeepSeek、Kimi、OpenCode、本地开源模型等），把所有异构模型变成同一项目群里各显神通的同事。
   - 配对移动 App 继续走现有端到端加密配对链路，作为用户掌控本地/自备主机的随身指挥终端。
3. **Bot 严格无状态、零长期记忆 —— 项目本身即唯一事实来源**
   - Bot 就是一个干活的执行者，不是需要培养感情或私藏记忆的"真人"。**禁止引入 Bot 长期记忆、跨群隐式记忆注入或独立的黑盒向量记忆库。**
   - Bot 每次接单时只接收：本群职责（SOUL）、本轮明确任务与前置产出摘录、以及按需检索当前会话公开历史的能力；需要理解项目时，**直接阅读项目目录里的真实文件**（代码、`README.md`、`AGENTS.md`、`docs/`、测试与配置文件）来建立准确认知，干完活把结果落回项目文件与群时间线。
4. **全栈精密仪器范儿（Apple / OpenAI / Anthropic 级精致度）**
   - 精致感不是最后补的皮肤，而是从第一眼像素贯穿到后端柜背的硬标准：单色克制中性表面、高对比单色主操作、零装饰蓝渐变、零裸露长 UUID、等宽 `tabular-nums` 技术仪表排印、`120–180ms` 光学减速与零抖动、编辑级克制文案、Agent 零废话实证输出、Cargo 级 CLI 排版与显式状态机架构。所有规范与 10 条出厂质检红线见 [全栈精致感与工程美学宪法](craft-and-aesthetics.md)。

## 为什么必须从现状升级（核心短板与演进对照）

| 维度                     | 当前现状（`1.4.215-rc.3`）                                                                                                  | 终极目标形态                                                                                                                                      | 对应设计文档与 OpenSpec Change                                                                                                                                     |
| :----------------------- | :-------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **全栈视觉与质感**       | `project-messenger.css` 大量使用 `--callout-note` 亮蓝与装饰渐变；顶栏直接暴露长 UUID；缺 Agent 输出礼仪与统一错误码        | Apple / OpenAI / Anthropic 级单色精密仪器美学、`tabular-nums` 技术徽章、零裸露 UUID、Agent 零废话输出、Cargo 级 CLI 与双主题视觉质检门禁          | [全栈精致感与工程美学宪法](craft-and-aesthetics.md) · [`precision-craft-design-system`](../openspec/changes/precision-craft-design-system/proposal.md)             |
| **冷启动与配置**         | 需手工配置 Bot 与凭据；联系人编辑仅有单一纯文本框（`ContactRoleEditor`）；无团队模板                                        | 启动自动扫描本机已装 CLI Agent 与健康状态；一键套用预制团队模板；可视化角色/工具/模型配置器                                                       | [本地底座与团队包](local-runtime-and-team-packs.md) · [`zero-friction-local-onboarding`](../openspec/changes/zero-friction-local-onboarding/proposal.md)           |
| **日程与编排内核**       | 依赖严格单行 Markdown 正则解析（`project-agenda-protocol.ts`）；证据硬截断 600 字符；固定 1 轮返工；无确定性门禁            | Schema-First 结构化工具/CLI 日程协议；一等公民「确定性验收门禁（测试/构建/视觉）」；失败日志精准自愈；可配置轮次与预算熔断；执行中动态改图        | [ClearGraph 编排内核](cleargraph-orchestration.md) · [`structured-cleargraph-gates`](../openspec/changes/structured-cleargraph-gates/proposal.md)                  |
| **异构模型协同**         | 虽支持 30+ CLI Agent，但仅停留在人工指定分工，缺乏结构化交叉校验机制                                                        | **跨模型红蓝军对抗评审**：不同 CLI/模型互为实现者与独立只读审稿官，并行多视角审查（架构/安全/测试/视觉），输出可验证缺陷清单                      | [ClearGraph 编排内核](cleargraph-orchestration.md) · [`cross-model-adversarial-review`](../openspec/changes/cross-model-adversarial-review/proposal.md)            |
| **并发工作区与大目录**   | 同群单一 `taskWorkspace` 串行写；普通文件夹用 JS 递归逐文件 SHA-256 拷贝（大目录易卡顿）                                    | Git 同群按写节点动态派生**子工作树 + 自动 Rebase 合并队列**；Rust + OS Reflink + 并行 BLAKE3 重写文件夹隔离，10GB 目录亚秒级就绪                  | [高并发本地工作区引擎](parallel-sandbox-engine.md) · [`parallel-subworktree-and-cow`](../openspec/changes/parallel-subworktree-and-cow/proposal.md)                |
| **交互带宽与信任验收**   | 窄抽屉 `ConversationInspector` 与独立工作台割裂；交付仅展示 Commit SHA，人类需逐文件翻看                                    | **三态渐进空间台**（Focus Chat / Split Living Canvas / War Room DAG 图）+ **30 秒可信证据包** + 全模态批注（Diff/浏览器/文档/模拟器）一键回流群聊 | [空间工作台与证据包](spatial-workbench-and-evidence.md) · [`evidence-bundle-and-living-canvas`](../openspec/changes/evidence-bundle-and-living-canvas/proposal.md) |
| **多项目决策与移动指挥** | 多个项目群并行时需要逐个翻查；语音仅作输入框听写；移动端仅具基础日程查看                                                    | 跨项目**待我决策流（Needs You Feed）**；端侧 `transcribe-cpp` 语音会议室指挥；移动端证据包滑动验货、DAG 实时进度与一键审批/急停                   | [空间工作台与证据包](spatial-workbench-and-evidence.md) · [`needs-you-inbox-and-voice`](../openspec/changes/needs-you-inbox-and-voice/proposal.md)                 |
| **原生性能与正式发布**   | Electron 占 1.0–1.3 GiB、Windows 25 PTY 达 4.7 GiB 且热切群尾延迟 111ms；Rust PTY 宿主未默认；缺签名公证与 Windows 后台服务 | Rust `orca-terminal-host` 转正默认；Windows 原生常驻后台服务；消灭切群尾延迟与压降内存；macOS 公证 + Windows EV 签名 + 物理机全项验收             | [本地底座与团队包](local-runtime-and-team-packs.md) · [`rust-daemon-and-native-release`](../openspec/changes/rust-daemon-and-native-release/proposal.md)           |
| **开放生态与可复现质量** | Bot 配置与团队协作模式难以跨项目/跨人复用与量化验证                                                                         | 开放纯文件规范 `.orca-team/`（Org-as-Code 团队包）本地导入导出与 Git 共享；项目内可复现本地评测套件（无 Bot 记忆，靠项目规范与测试进化）          | [本地底座与团队包](local-runtime-and-team-packs.md) · [`open-local-team-packs`](../openspec/changes/open-local-team-packs/proposal.md)                             |

## 全局系统架构

```mermaid
flowchart TB
    subgraph Client["交互层 (渐进式暴露: 简单上手 -> 硬核作战)"]
        Focus["Focus Chat 极简群聊 + 本地语音指挥"]
        Canvas["Living Canvas 活画布 (Diff / 浏览器Design Mode / 文档 / 模拟器)"]
        WarRoom["War Room 实时 DAG 作战图 + 30秒证据包"]
        Inbox["跨项目 Needs You 决策流 + 本地配对移动指挥官"]
    end

    subgraph Orchestration["ClearGraph 本地编排层 (无状态 Bot, 项目即事实源)"]
        SchemaProto["Schema-First 日程工具/CLI 协议"]
        DAG["DAG 调度器 (动态改图 / 预算与超时熔断)"]
        Gates["确定性验证门禁 (命令 / 测试 / 视觉截图 / Schema)"]
        Adversarial["跨模型红蓝军对抗评审引擎"]
        TeamPack["Org-as-Code .orca-team 本地团队包与探测"]
    end

    subgraph Host["本地/自备主机原生执行层 (100% 开源可控)"]
        RustPTY["Rust 持久 PTY 守护进程 (orca-terminal-host + 热移交)"]
        RustFS["Rust FS 监听 (orca-sidecar) + BLAKE3 CoW 亚秒级快照"]
        SubWT["Git 动态子工作树 + 自动合并队列"]
        BYO["用户自有异构 CLI Agents (Claude / Codex / Gemini / DeepSeek / 本地模型)"]
    end

    Client <--> Orchestration
    Orchestration <--> Host
    BYO --> |"只读项目真实文件 + 当前群公开历史"| Host
```

## 分期排期与 9 个 OpenSpec Changes 依赖图

所有建设拆分为 **5 个里程碑（M0–M4）、9 个独立可验收的 OpenSpec Changes**。`C0` 确立全栈精致感底座并约束所有 UI、Agent 与 CLI 交付；除显式标注依赖关系外，同里程碑下的 Change 可由不同 Agent 团队完全并行开发。

```mermaid
flowchart LR
    C0["C0: precision-craft-design-system (M0 底座)"]
    C1["C1: zero-friction-local-onboarding (M1)"]
    C2["C2: structured-cleargraph-gates (M1)"]
    C3["C3: cross-model-adversarial-review (M2)"]
    C4["C4: parallel-subworktree-and-cow (M2)"]
    C5["C5: evidence-bundle-and-living-canvas (M3)"]
    C6["C6: needs-you-inbox-and-voice (M3)"]
    C7["C7: rust-daemon-and-native-release (M4 / 可并行)"]
    C8["C8: open-local-team-packs (M4)"]

    C0 -. "美学/文案/CLI红线约束" .-> C1
    C0 -. "错误码/输出礼仪" .-> C2
    C0 -. "空间画布视觉令牌" .-> C5
    C2 --> C3
    C2 --> C4
    C2 --> C5
    C4 --> C5
    C2 --> C6
    C5 --> C6
    C1 --> C8
    C2 --> C8
    C3 --> C8
    C5 --> C8
```

### 里程碑与验收总表

| 里程碑                                     | 包含 OpenSpec Change                                                                                                                                                                                       | 核心验收标准（Exit Criteria）                                                                                                                                                                                                                                                   |
| :----------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **M0 · 全栈精密仪器美学底座**              | [C0 · precision-craft-design-system](../openspec/changes/precision-craft-design-system/proposal.md)                                                                                                        | 1. 清除 `project-messenger.css` 全部装饰蓝渐变与非语义蓝选态、主按钮回归单色高对比、移除顶栏裸露 UUID；<br>2. Agent 运行指令固化零废话实证礼仪、CLI 具备 Cargo 级对齐/错误码与零污染 `--json`；<br>3. 建立浅/深色 × 390/720/1280/1440px 视觉样本库与静态设计系统质检门禁。      |
| **M1 · 零阻力入口与硬核调度基座**          | [C1 · zero-friction-local-onboarding](../openspec/changes/zero-friction-local-onboarding/proposal.md)<br>[C2 · structured-cleargraph-gates](../openspec/changes/structured-cleargraph-gates/proposal.md)   | 1. 首次启动自动探测本机 CLI Agent 并可在 60 秒内以预制团队模板跑通首个群任务；<br>2. 日程协议改由强类型 CLI/工具写入，主流模型解析成功率 > 99.9%；<br>3. 任一子项可挂载确定性验证门禁，门禁失败自动携带日志回传执行者自愈，无需打扰人类与主审。                                 |
| **M2 · 异构对抗与亚秒级并发隔离**          | [C3 · cross-model-adversarial-review](../openspec/changes/cross-model-adversarial-review/proposal.md)<br>[C4 · parallel-subworktree-and-cow](../openspec/changes/parallel-subworktree-and-cow/proposal.md) | 1. 同一日程可自动指派不同 Provider/模型作为只读独立红蓝军审稿官，生成结构化缺陷清单并驱动定向返工；<br>2. 同群多个并行写任务各自在独立子工作树同时执行并经自动合并队列收敛；<br>3. 10GB 非 Git 目录的 Rust Reflink+BLAKE3 副本创建耗时 < 500ms。                                |
| **M3 · 活画布、30 秒证据包与指挥官流**     | [C5 · evidence-bundle-and-living-canvas](../openspec/changes/evidence-bundle-and-living-canvas/proposal.md)<br>[C6 · needs-you-inbox-and-voice](../openspec/changes/needs-you-inbox-and-voice/proposal.md) | 1. 桌面单窗支持 Focus Chat / Living Canvas / War Room DAG 三态无缝切换；<br>2. 每次交付自动产出「30 秒可信证据包」，浏览器/Diff/文档/模拟器批注可携带坐标与版本号一键回流群聊；<br>3. 跨项目「待我决策流」、端侧本地语音派工与移动端证据包审批全链路闭环。                      |
| **M4 · Rust 极致性能、正式发行与开放生态** | [C7 · rust-daemon-and-native-release](../openspec/changes/rust-daemon-and-native-release/proposal.md)<br>[C8 · open-local-team-packs](../openspec/changes/open-local-team-packs/proposal.md)               | 1. Rust `orca-terminal-host` 成为三端默认宿主，Windows 原生服务常驻运行，双端 25 PTY 压测切群 P95 < 35ms、内存较基线显著压降，完成 macOS 公证、Windows EV 签名与实机物理验收；<br>2. `.orca-team/` 本地团队包支持导出、Git 共享、跨机异构模型槽位自动映射与本地可复现评测套件。 |

## 面向实现 Agent 的执行规范

任何开发 Agent 在认领上述 OpenSpec Change 时，必须严格遵守以下五条执行公约：

1. **先读规格再写代码**：依次阅读对应 Change 目录下的 `proposal.md` → `design.md` → `specs/*/spec.md` → `tasks.md`，确认数据结构、模块归属与所有 `WHEN / THEN` 验收场景。
2. **严守无状态 Bot 红线**：不得为 Bot 增加跨群/跨项目的长期记忆写入、自动总结记忆库或隐式历史注入；Agent 需要项目背景时必须直接读取当前工作区文件或按权限查询当前会话公开历史。
3. **遵循仓库质量与全栈美学铁律**：
   - UI、文案、Agent 输出、CLI 排版与后端架构改动必须严格遵循 [全栈精致感与工程美学宪法](craft-and-aesthetics.md)（含文末 10 条出厂质检红线）、[STYLEGUIDE.md](upstream/STYLEGUIDE.md) 与 `src/renderer/src/assets/main.css` 中的设计 Token，并复用 `src/renderer/src/components/ui/` 原语；
   - 文件命名必须使用具体领域概念，禁止 `utils`、`helpers`、`common`、`misc`；
   - 跨平台（macOS / Windows / Linux）、远程主机（SSH / WSL / Paired Server）、移动端、普通文件夹四大一等公民必须全部考虑；
   - Electron 自动化验收必须使用 `ORCA_BACKGROUND_LAUNCH=1` 与隐藏窗口 CDP 截图，禁止抢占桌面焦点。
4. **按原子任务逐条勾选并附实证**：每完成一条任务，在对应 Change 的 `verification.md` 留下真实运行证据（命令输出、CDP 截图、黄金 E2E 或性能基准），完成后仅运行一次 `pnpm check:changed`。
5. **用 `openspec` 工具检查状态**：在仓库根目录运行 `openspec list`、`openspec status --change <id>` 和 `openspec validate --all` 核对所有变更状态。

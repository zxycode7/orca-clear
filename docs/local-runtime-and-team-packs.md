# 本地开箱体验、Rust 原生守护进程与开放本地团队包（`.orca-team`）

本文档定义 Orca Clear 如何贯彻「**100% 纯本地开源 + 上手不费劲 + 底层性能硬核 + 生态可分享**」四大特性，覆盖三个 OpenSpec Changes：[`zero-friction-local-onboarding`](../openspec/changes/zero-friction-local-onboarding/proposal.md)、[`rust-daemon-and-native-release`](../openspec/changes/rust-daemon-and-native-release/proposal.md) 和 [`open-local-team-packs`](../openspec/changes/open-local-team-packs/proposal.md)。

## 一、60 秒零阻力本地冷启动（把你已有的所有 Agent 利用起来）

纯本地路线最大的流失点不是「用户没有 Agent」，而是「用户电脑里明明装了 Claude Code、Codex、Gemini CLI、DeepSeek、OpenCode 或 Ollama，打开软件后却不知道怎么配、要手动填一堆路径和黑话」。

### 1.1 自动本地 Agent 探测与健康体检（Local Agent Discovery）

复用现有 `src/main/agent-launch/preflight`、`src/main/acp/discovery` 与 `src/main/usage/`，在首次启动或点击「探测本机 Agent」时自动并行扫描当前执行主机（本地 / SSH / WSL）：

- **一键识别**：检测已安装的 CLI 二进制路径、版本号、登录/认证就绪状态、可用模型目录与推理强度支持（如 reasoning effort）；
- **明确分灯**：
  - 🟢 **立即可用**：CLI 存在且已通过本地凭证认证；
  - 🟡 **需要登录**：CLI 已安装但尚未登录，给出 1 键打开内置终端运行对应登录命令的快捷按钮；
  - ⚪ **未安装**：折叠展示，点击可查看官方本地安装命令（绝不替用户私装不明二进制）。
- **零侵入原则**：完全复用用户本机已有的 CLI 凭据与账号切换，绝不索要云端托管账号，也不要求把 API Key 上传到任何外部服务器。

### 1.2 内置明星团队模板与可视化角色配置器

告别 [ContactDirectory.tsx](../src/renderer/src/components/messenger/ContactDirectory.tsx) 目前只有一块空白 `<textarea>` 的原始配置体验：

- **开箱 6 套中英文预制团队模板**（进入新项目可直接点选「一键组建」，自动把各角色槽位智能映射到本机已探测到的可用 Agent）：
  1. **硬核研发战队**：架构主审 + 前端开发 + 后端开发 + 独立安全/测试审稿官；
  2. **一人全栈闪电队**：全栈主控 + 独立异构代码审稿官；
  3. **产品与设计共创组**：产品策划 + 视觉设计 + 文案编辑（适配普通文件夹与网页设计模式）；
  4. **代码库深度审计队**：架构拆解员 + 性能分析员 + 安全审计员（全只读模式，零改动风险）；
  5. **技术文档与研究组**：资料调研员 + 结构编辑 + 事实验证员；
  6. **极简双人单聊组**：仅启用你本机最常用的一款主力 Agent，随时可扩编成群。
- **结构化成员配置器（双向同步清晰可读的 SOUL）**：
  - 提供清晰卡片项：职责定位、推荐专长标签、绑定执行 Agent / 模型 / 思考强度、写入权限（可写工作区 / 仅只读审查）、允许调用的本地工具与已链接技能；
  - 底部仍支持一键展开原始 `SOUL.md` 文本供极客精调；
  - **严格无状态提示**：界面明确告知「成员不保存跨群长期记忆，每次接单直接阅读本项目文件与当前群公开历史」。

## 二、Rust 原生守护进程转正、性能攻坚与正式发行

根据 [project-chat-release.md](performance/project-chat-release.md) 的真实压测数据，当前存在三大系统工程债必须彻底清零：

1. **内存与宿主割裂**：Electron 自身占用 1.0–1.3 GiB，Windows 25 PTY 总工作集高达 **4.6–4.9 GiB**；虽然 [native/orca-terminal-host](../native/orca-terminal-host/README.md)（Rust 持久 PTY 守护进程，支持 Unix `SCM_RIGHTS` 无缝热移交）已经建成，但桌面与 Node 服务端默认仍走较重的 Node terminal host。
2. **Windows 尾延迟与常驻缺失**：Windows 25 PTY 突发下热切群 P95 出现 111.5ms 毛刺；Windows 尚未提供与 macOS `launchd` / Linux `systemd` 对等的原生后台服务安装命令（`src/cli/server/serve-service.ts`）。
3. **发行信任链与实机遗留项**：macOS 预发布包仅为 ad-hoc 签名未公证，Windows 安装包无 Authenticode 签名；OpenSpec 中 `add-project-task-chats` 的 1.4（物理显示输入基线）、5.7（物理合盖 + 常开主机组合）、8.3（真实主机端到端全项验收）尚未收官。

### 2.1 四大底层攻坚目标

- **Rust PTY 守护进程全面转正**：在 macOS、Linux、Windows 上将 `orca-terminal-host` 切换为默认持久终端宿主，仅在检测到极端环境异常时自动降级并上报明确诊断日志；验证跨版本升级时活跃 PTY 零中断热移交。
- **Windows 原生后台服务（`orca serve service install/uninstall/status`）**：支持在 Windows 以受控用户级计划任务 / 原生 Windows Service 运行无窗口 `orcad`，配合 macOS `launchd` 与 Linux `systemd --user`，让用户自己的台式机、家庭服务器或公司开发机真正成为 7×24 小时无人值守的本地/私有主机。
- **前端内存与切群尾延迟清零**：
  - 引入冷群自动休眠（非活跃群仅保留索引元数据，卸载大型虚拟列表缓存与 Monaco/xterm 残留实例）；
  - 排查并根治 Windows 首次热切群 111.5ms 毛刺（消除同步存储读取与首帧样式重算）；
  - 设定硬性性能回归门禁：双端 25 PTY 突发输入 P95 < 16ms、热切群 P95 < 35ms、Electron 进程常驻内存较 `1.4.215-rc.3` 基线下降 ≥ 35%。
- **完整签名公证与实机物理验收**：打通 CI 自动化 macOS Apple 公证（Notarization + Stapling）、Windows EV Authenticode 签名、SHA-256 校验与签名清单发布，并在真实 Mac 与 Windows 物理机完成屏幕输入延迟、原生输入法候选窗和真实合盖 + 独立常开主机全链路验收。

## 三、开放本地团队包规范（`.orca-team/`）与无状态项目评测

让用户打磨出的顶级多 Agent 协作阵型可以**纯本地、零云锁定、像代码一样用 Git 管理与开源分享**。

### 3.1 `.orca-team/` 目录结构（Org-as-Code，纯文本可审阅）

任何项目根目录（或用户的本地团队库目录）可存放标准化的 `.orca-team/` 包：

```text
.orca-team/
├── team.yaml              # 包名、版本、许可证、说明、默认主 Agent 与推荐槽位
├── roles/
│   ├── architect.md       # 架构师 SOUL（声明角色、交付边界、权限只读/可写、模型能力偏好标签）
│   ├── implementer.md     # 工程师 SOUL
│   └── reviewer.md        # 独立异构审稿官 SOUL（声明 preferDifferentProviderFrom: implementer）
├── gates.yaml             # 项目可复用的确定性验证门禁预设（如 typecheck / test / visual）
├── evals/                 # 可选：项目级本地可复现评测用例（真实输入 + 预期门禁结果）
└── panels/                # 可选：符合现有声明式插件规范的项目专属审阅面板
```

### 3.2 为什么这是「零 Bot 记忆」理念下的终极进化方式

- **跨机异构模型槽位自动映射（Capability Slot Binding）**：团队包不硬编码死某个具体账号或私有模型名，而是声明能力标签（例如 `tier: reasoning-strong`、`tier: fast-coding`、`different-provider-from: implementer`）。A 开发者导出团队包分享到 GitHub，B 开发者导入后，Orca Clear 自动映射到 B 电脑里实际装的 Claude Code / Codex / Gemini / 本地 Ollama 模型！
- **进化沉淀在「项目文件」里，绝不藏在黑盒 Bot 记忆里**：当人类在评审中反复指出某类缺陷时，可以一键将这次缺陷沉淀为一条**项目内显式、可读、可 Git Review 的规则或本地 Eval 测试用例**（写入项目既有规范文件或 `.orca-team/evals/`）。新来的任何无状态 Bot 只要阅读项目自身文件、通过项目门禁与本地 Eval，就能立即达到最高水准。
- **100% 本地安全导入审查**：沿用 [src/main/bots/sharing/](../src/main/bots/sharing/bot-share-service.ts) 与插件授权机制，导入任何外部 `.orca-team` 包前，逐项展示其声明的权限、命令门禁与所需工具，任何可执行门禁命令必须经用户显式审批后才允许运行。

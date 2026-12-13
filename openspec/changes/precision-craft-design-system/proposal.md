## Why

Orca Clear 底层具备事务级编排、Rust 守护进程与工作树隔离等硬核工程实力，但当前人眼第一秒看到的前端视觉、微文案、Agent 输出格式与 CLI 诊断仍残留明显的「企业蓝 IM 原型感」：

1. `src/renderer/src/assets/project-messenger.css` 在 15 处以上使用 `--callout-note` 亮蓝涂抹主按钮、导航选中、列表高亮、用户气泡与背景渐变，违背 [STYLEGUIDE.md](../../../docs/upstream/STYLEGUIDE.md) 的「单色克制（monochrome and quiet）」基因，削弱了 Apple / OpenAI / Anthropic / Linear 式的精密技术质感；
2. 界面头部直接裸露内部机器 UUID（如 `task-a9e4fb7c-7056-...`），缺少精致的等宽技术徽章（7 位 Commit SHA、真实耗时、模型与只读签名）；
3. Agent 运行指令缺少「零废话、零 emoji 堆砌、结论与证据先行」的输出礼仪约束，CLI 与 RPC 错误缺少统一的语义错误码与可执行修复指引；
4. 缺少面向整个项目消息壳层（`components/messenger/`）的自动化精致度门禁与多宽度双主题视觉回归基线。

## What Changes

- **视觉语言重铸（Precision Monochrome Instrument）**：全面重构 `project-messenger.css` 与消息核心界面（项目选择页、左侧导轨、会话列表、消息时间线、交付卡、联系人名片），清除全部装饰性蓝渐变与亮蓝涂抹，改用高对比单色主操作、精细 1px 表面层次、严格语义状态色与 `Geist` + `var(--font-mono)` + `tabular-nums` 技术仪表排印，隐藏裸露机器 UUID 并提供精致可复制短标识。
- **物理级微交互与诚实文案**：统一 `120ms–180ms` 光学减速曲线与 `prefers-reduced-motion` 适配、严格消除按钮/状态切换抖动、全量排查并改写消息壳层中的冗余感叹号/翻译腔/未核实结果措辞。
- **Agent 零废话输出礼仪（Zero-Slop Protocol）**：在 `bot-task-turn.ts` 注入克制、客观、结论与证据先行的技术输出准则，覆盖所有默认内置模板与日程汇报。
- **CLI 与后端结构化错误美学**：在 `src/shared/` 与 `src/cli/output/` 统一语义错误码（`code` / `message` / `remediation`）、对齐清晰的 TTY 排版（遵守 `NO_COLOR`）与零污染 `--json` 输出契约。
- **出厂质检自动化门禁**：为消息界面与新组件建立覆盖 390px / 720px / 1280px / 1440px、浅色与深色双主题的组件 Fixture 截图集与静态设计系统/反装饰色检查，作为后续 `C1–C8` 的强制前置底座。

## Capabilities

### New Capabilities

- [precision-monochrome-ui](specs/precision-monochrome-ui/spec.md)：单色精密仪器视觉令牌、消除装饰蓝与裸露 UUID、等宽技术仪表排印与双主题多宽度一致呈现。
- [zero-slop-agent-etiquette](specs/zero-slop-agent-etiquette/spec.md)：Agent 结论先行、客观实证锚点、禁情绪奉承与装饰 emoji 堆砌的无状态输出准则。
- [technical-cli-and-error-craft](specs/technical-cli-and-error-craft/spec.md)：语义错误码体系、可执行修复建议、TTY 精美对齐排版与零污染 `--json` 输出契约。
- [craft-release-gates](specs/craft-release-gates/spec.md)：覆盖双主题多宽度的视觉回归基线与设计系统静态质检红线。

### Modified Capabilities

收紧并统一现有项目消息界面的视觉与交互呈现，不破坏任何既有功能契约、RPC 兼容或性能预算。

## Impact

作为最高优先级前置底座（M0，可与 C1/C2 同步推进并约束 C1–C8）。涉及 `src/renderer/src/assets/project-messenger.css`、`src/renderer/src/assets/main.css`、`src/renderer/src/components/ui/button.tsx`、`src/renderer/src/components/messenger/`、`src/main/bots/bot-task-turn.ts`、`src/shared/errors/` 与 `src/cli/output/`。

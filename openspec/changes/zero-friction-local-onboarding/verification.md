# C1 · 实施与验收记录

## 实测证据

- **核心单元与 RPC 测试**：
  - `team-preset-slot-binding.test.ts`、`structured-role-soul.test.ts`、`local-agent-probe-runner.test.ts`、`bots-onboarding-methods.test.ts`：全部通过（4 套件、17 项测试全绿），覆盖 0/1/多 Agent 异构映射、手写自定义 SOUL 无损保留、2500ms 超时隔离、无状态零记忆创建及建群失败回滚。
- **真实 CLI 烟测**：
  - `./node_modules/.bin/tsx src/cli/index.ts agent doctor --refresh --json` 实机探测到本机已装 `pi 1.8.0` 为 `ready`，输出标准 JSON 及 `capabilityTags` / `models`。
- **全端静态与类型检查**：`tc:node`、`tc:web`、`tc:cli`、`mobile/tsconfig.json`、`verify:rpc-params-catalog`、`verify:localization-catalog`、`verify:mobile-localization`、`oxlint-design-system`、全部 7 项静态 ratchet 均 Exit 0。

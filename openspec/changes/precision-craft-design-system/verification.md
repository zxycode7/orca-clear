# C0 · 实施与验收记录

## 实测证据

- **视觉与设计系统**：
  - 重构 `src/renderer/src/assets/main.css`、`project-messenger.css`、`button.tsx`，新增 `TechnicalMetaChip.tsx` 与 `MessengerCraft.fixture.tsx`，改造 `ProjectEntry.tsx`、`MessengerRail.tsx`、`ConversationList.tsx`、`ConversationWorkspaceHeader.tsx`、`ContactDirectory.tsx`。
  - 使用 `ORCA_BACKGROUND_LAUNCH=1 ./node_modules/.bin/bun run fixtures:shot "messenger/MessengerCraft:*" --theme both --scale 2` 渲染并人工目视复查 10 张 2× 浅色/深色与桌面/390px 截图，确认零装饰蓝、零裸露长 UUID、单色主操作与等宽技术芯片对齐。
  - `./node_modules/.bin/oxlint --config config/oxlint-design-system.json src/renderer/src/components/messenger`（85 文件）：0 warnings, 0 errors。
  - `./node_modules/.bin/oxlint --config config/oxlint-dead-classes.json src/renderer`（12,842 文件）：0 warnings, 0 errors。
- **错误码、CLI 与 Agent 输出礼仪**：
  - `src/shared/errors/orca-diagnostic-error.test.ts`、`src/cli/output/technical-terminal-format.test.ts`、`src/main/bots/bot-task-turn.test.ts`：全部通过（18/18 项校验通过，验证 11 种语义错误码、零堆栈泄漏、`NO_COLOR` 去色、Cargo 风格错误提示、`--json` 零污染 stdout 及无状态零记忆输出准则）。
- **类型与静态门禁**：`tc:node`、`tc:web`、`tc:cli`、`verify:localization-catalog`、`check:has-restyle-scope` 全部 Exit 0。

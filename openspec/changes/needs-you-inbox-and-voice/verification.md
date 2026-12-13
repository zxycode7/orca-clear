# C6 · 实施与验收记录

## 实测证据

- **核心单元测试**：
  - `src/main/bots/project-needs-you-feed.test.ts` 与 `src/shared/bots/voice-hotwords.test.ts`：全部通过（2 套件、12 项测试全绿），覆盖四类精确投影、普通未读聊天排除、多主机离线快照与重连替换、热词 256 token / 1024 字符边界、中英混说多成员 `@` 胶囊匹配与强制 `autoSend: false`。
- **桌面与移动端视觉及静态验收**：
  - `ORCA_BACKGROUND_LAUNCH=1 ./node_modules/.bin/bun run fixtures:shot "messenger/CommanderCraft:*" --theme both --scale 2`：10/10 张 2× 截图渲染零错误，人工目视验证双栏/窄屏决策流、离线只读提示与 0px-CLS 语音指挥控件。
  - `tc:web`、`tc:node`、`mobile/tsconfig.json`、`oxlint-design-system`、`oxlint-react-doctor`、`mobile/.oxlintrc.json`、`verify:localization-catalog`、`verify:mobile-localization` 全部 Exit 0。
- **真实硬件范围说明**：物理 iOS/Android 设备推送横幅与实体麦克风端侧录音需在真机联调确认。

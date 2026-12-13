## ADDED Requirements

### Requirement: 双主题多宽度视觉样本与设计系统静态门禁

系统 SHALL 为项目选择页、群聊时间线、交付卡与联系人名片维护无 Electron 即可复现的组件 Fixture 视觉样本，并在 CI 静态设计系统检查中拦截消息壳层的非令牌硬编码颜色与违规范式回潮。

#### Scenario: 渲染全套视觉样本并通过静态质检

- **WHEN** 开发者或 CI 执行组件视觉截图命令与 `lint:design-system`
- **THEN** 系统在浅色与深色、390px 与 1280px 下稳定产出无布局溢出、无文字截断的视觉样本，且静态设计系统检查零错误通过

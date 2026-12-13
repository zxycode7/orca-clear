## ADDED Requirements

### Requirement: 正式签名公证发布与物理真机验收闭环

系统 SHALL 为 macOS 发行包完成 Apple Developer 签名与公证装订、为 Windows 安装包完成 Authenticode 代码签名，并在真实 macOS 与 Windows 物理设备上完成原生输入法候选窗、实机输入延迟与合盖休眠期间独立常开主机续跑的全项验收。

#### Scenario: 验证正式签名的双平台安装包

- **WHEN** 发布工作流产出 macOS DMG 与 Windows 安装程序
- **THEN** macOS 安装包通过 `spctl --assess` 与公证校验无 Gatekeeper 拦截，Windows 安装程序通过 `signtool verify /pa` 校验并附完整 SHA-256 清单

#### Scenario: 真实物理设备合盖与原生输入法验收

- **WHEN** 用户在真实 macOS 与 Windows 显示器上使用原生中文输入法候选窗输入，并演练笔记本真实合盖期间由独立常开主机继续推进任务群
- **THEN** 原生候选窗回车仅确认成词不误发消息，合盖期间常开主机独立完成多棒委派与交付，开盖重连后完整补读同一时间线与产物

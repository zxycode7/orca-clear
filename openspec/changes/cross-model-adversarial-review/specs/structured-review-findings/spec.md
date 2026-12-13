## ADDED Requirements

### Requirement: 结构化分级缺陷与防循环去噪

系统 SHALL 要求审稿官通过结构化通道提交带严重度（`blocking` / `warning` / `nit`）与具体观察证据的缺陷项；仅 `blocking` 缺陷可驱动返工，且审稿官之间 MUST NOT 触发相互辩论或绕过日程返工上限。

#### Scenario: 仅存在风格建议（nit）时不阻塞交付

- **WHEN** 两名审稿官均给出 `approve` 或仅提交 `nit` / `warning` 级别建议且无 `blocking` 缺陷
- **THEN** 日程进入主审后可直接交付，所有 `nit` / `warning` 以折叠「可选改进」形式展示给用户，不触发自动返工

#### Scenario: 存在带文件行号证据的阻塞缺陷触发精准返工

- **WHEN** 安全审稿官提交一条指向 `src/foo.ts:42-55` 的 `blocking` 缺陷并说明复现证据，且日程尚未耗尽自动返工轮次
- **THEN** 主审收到结构化阻塞项并触发针对原负责人的定向返工，返工轮次携带精确文件行号与复现证据，修复并重跑门禁后再次完成复核

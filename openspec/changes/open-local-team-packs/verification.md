# C8 · 实施与验收记录

## 实测证据

- **核心安全、导入导出与本地评测测试**：
  - `team-pack-validator.test.ts`、`team-pack-exporter-importer.test.ts`、`team-eval-runner.test.ts`、`annotation-to-project-rule.test.ts`：全部通过（4 套件、15 项测试全绿），覆盖路径穿越/逃逸符号链接/密钥/绝对路径/`MEMORY.md` 拦截、跨机异构模型槽位自动绑定、`git pull` 修改门禁 1 字符立即触发 `E_GATE_APPROVAL_STALE`、独立临时 worktree 无状态评测与清理、以及批注二阶段 diff 显式写入 `AGENTS.md` 或 `.orca-team/evals/` 并拒绝写入 Bot 记忆路径。
- **真实 CLI 与 RPC 烟测**：
  - `./node_modules/.bin/tsx src/cli/index.ts team export --preset hardcore-engineering --out <tmp>/pack.orca-team.zip --json` + `team validate <tmp>/pack.orca-team.zip --json` 全部 Exit 0，输出合法结构化 JSON；`verify:rpc-params-catalog`、`help.test.ts`、`args.test.ts` 全部通过。
- **视觉实拍验收**：
  - `ORCA_BACKGROUND_LAUNCH=1 ./node_modules/.bin/bun run fixtures:shot "messenger/TeamPacksCraft:*" --theme both --scale 2`：8/8 张 2× 截图渲染零报错，人工复查 `TeamPackReviewDialog`（`surface="security"`、陈旧门禁 SHA-256 哈希对比警告）与 `TeamEvalReportView`（3 组异构矩阵 + `AGENTS.md` unified diff 预览）均符合精密仪器美学标准。
- **全端静态与类型门禁**：`tc:node`、`tc:web`、`tc:cli`、`oxlint-design-system`、全部 6 项静态 ratchet 均 Exit 0。

# Multi-Model Expansion & Rename Memo

> 备忘录：已完成正式改名为 `nexus`（执行脚本 `scripts/nexus_exec.mjs`，并保留 `neon-ember` 兼容触发词与 `EMBER_MODEL` 兼容变量）；后续多模型扩展按以下三档路线演进。

## 1. 多模型扩展三档路线

1. **Level 1（零改代码）· `SKILL.md` 任务路由表**
   - `nexus_exec.mjs` 已原生支持 `--model <id>` 与 `NEXUS_MODEL` 环境变量，可直接调用 OpenCode 中接入的任意模型，并保留 OpenCode Desktop 会话面板与 `--session` 续跑。
   - 在 `SKILL.md` 中补充一张简短的「任务类型 → 推荐模型」路由表（轻量高频排版/脚手架 vs 重工程重构 vs 多模态视觉自检）。

2. **Level 2（下一步首选）· `models.json` Profile 别名 + 自动 Fallback**
   - 在 `scripts/` 旁增加轻量配置 `models.json`：
     - 支持 `--profile default|code|vision` 短别名，避免手写长模型 ID。
     - 支持 `fallback` 降级链：主模型限流/超时/报错时自动切备胎模型，并将实际命中的 `model` 写回输出 JSON。
   - Brain 侧 4 阶段循环（Plan → Dispatch → Decision Gate → Delivery）保持不变。

3. **Level 3（跨 CLI 需求出现时再做）· 多后端统一 JSON 契约**
   - 若未来需要同时调度 OpenCode、Claude Code CLI、Codex CLI 等多后端，将脚本抽成统一入口（如 `exec.mjs --backend <name>`），所有后端强制输出同一套 JSON 契约（`ok / model / session_id / summary / git / exit_code / tokens`），100% 复用 Brain 侧协议。

> **落地节奏**：先积累 3–5 个不同类型任务的真实数据（模型、耗时、首轮通过率、返工轮数），再回填到 Level 2 路由表。

---

## 2. 改名记录（已落地）

已正式选用 **`nexus`**（核心枢纽 · 联结中枢），并在 `SKILL.md` 的 `description` 中保留 `neon-ember` 兼容触发词。

| 候选词 | 中文意象 | 特点与适用感 | 示例名 |
| :--- | :--- | :--- | :--- |
| **`cortex`** ⭐ | 大脑皮层 · 决策中枢 | 贴合“主脑规划与 Decision Gate，手脚交由外部模型执行” | `cortex` / `cortex-orchestrator` |
| **`nexus`** ⭐ | 核心枢纽 · 联结中枢 | 贴合“未来接入越来越多模型”的多节点调度感 | `nexus` / `model-nexus` |
| **`synapse`** | 神经突触 · 传导中枢 | 强调主脑向执行器下发指令与回传结果的闭环 | `synapse` |
| **`helm`** | 掌舵中枢 · 指挥台 | 仅 4 个字母，强调主脑掌舵、外部模型执行 | `helm` |
| **`dispatch`** | 调度中心 · 派单中枢 | 务实直白，强调拆单、派发与验收 | `dispatch` / `exec-dispatch` |

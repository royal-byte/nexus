# nexus

一个极简、零依赖、零项目侵入的 **「主脑 × 本地执行器」** 多模型编码编排中枢（原 `neon-ember-orchestrator`）：

- **Brain（大脑）**：当前 Antigravity 主模型（如 Opus / Gemini 4 Neon 等，已完全解耦）——只负责 **Plan、拆任务、写 Brief、Decision Gate 验收**。
- **Executor（执行器）**：本地 OpenCode 无头模型（默认 `opencode-go/muse-ember-1.1-free`，可随时替换）——负责 **读文件、改代码、跑测试与构建**。

> **核心理念**：不堆多角色“开会辩论”，而是通过 **Harness Engineering** 把强脑的判断力集中在规划与门禁上，把高消耗的读文件、试错、刷报错日志隔离到免费高速执行器，并用真实磁盘变更与测试结果兜底。

---

## 工作闭环

```text
Antigravity · Brain（当前主模型）
  1. Plan：只读最小上下文，拆解任务、定 Allowed Scope / Non-goals / 验收标准
  2. Dispatch：将 Brief 写入文件，调用 scripts/nexus_exec.mjs 派发
        │
        ▼  opencode-cli run --model <executor> --format json --auto
OpenCode · Executor（默认 opencode-go/muse-ember-1.1-free）
  3. Execute：在目标 --cwd 改代码、跑命令
        │  nexus_exec.mjs 自动裁剪中间进度噪音，附带真实磁盘变更凭证
        ▼  返回紧凑 JSON（session_id / summary / git / fs / outside_cwd_paths / tokens）
Antigravity · Brain（Decision Gate）
  4. Gate：核查真实 diff / 文件快照 / 单测 / 渲染截图（绝不轻信口头总结）
     - PASS   → 进入下一步或交付
     - REVISE → 带 --session <id> 与精确修改意见原地返工（单步最多 2 次）
     - ABORT  → 停止并向用户上报具体阻塞点
```

---

## 核心特性

1. **截断主脑上下文滚雪球**：包装脚本只取最后一个有文本输出的 step，过滤前面轮次的“正在读取/正在修改…”过程播报，只回传精简结果与变更摘要，实测可大幅节省主脑高配额度。
2. **Git 与非 Git 双轨真实变更核验**：
   - Git 仓库：派发前后快照比对，返回 `git.touched_files`、`git.status`、`git.diff_stat`。
   - 非 Git 目录：自动启用轻量文件系统快照（跳过 `node_modules`/`.venv`/`.cache` 等大目录），返回 `fs.added` / `fs.changed` / `fs.deleted`。
3. **越界写路径检测**：解析 JSONL `tool_use` 事件，过滤只读工具后，将写工具触及 `--cwd` 之外的路径收集进 `outside_cwd_paths`。
4. **Visual / UI 硬门禁**：渲染、出图、卡片、页面 UI 类任务，`lint`/构建通过不等于验收通过——强制由 Brain 亲自 `read_file` 读真实输出图片/截图核验。
5. **结构化 Brief 与汇报**：Brief 显式约束 `Inputs`、`Allowed Scope`、`Non-goals` 与可量化验收标准；执行器最终汇报固定输出 `FILES / COMMANDS / RESULTS / DEVIATIONS / OPEN_ISSUES`。
6. **零侵入、无常驻进程**：仅由 `SKILL.md` + 零第三方依赖的 `scripts/nexus_exec.mjs` 构成，不改动任何业务仓库配置。

---

## 目录结构

```text
nexus/
├── SKILL.md                 # Brain 编排协议、Hard Rules、Brief 模板与 Decision Gate
├── scripts/
│   └── nexus_exec.mjs       # 零依赖 Node.js 执行包装器（自动寻址 CLI、裁剪日志、diff/快照）
├── ROADMAP.md               # 多模型路由、Profile/Fallback 与跨后端演进备忘
└── README.md
```

---

## 快速开始

### 环境要求
- **Node.js** `>= 18`（纯标准库，无需 `npm install`）
- **OpenCode Desktop**（自动扫描 `%APPDATA%\ai.opencode.desktop\cli\*\opencode-cli.exe` 取最新版）或 `PATH` 中可用的 `opencode` CLI（也可通过 `OPENCODE_CLI` 环境变量显式指定）
- **Antigravity**（任意支持全局 Skill 的版本）

### 1. 安装 Skill
将本仓库克隆到 Antigravity 全局 Skill 目录：

```powershell
git clone https://github.com/royal-byte/nexus.git "$env:USERPROFILE\.gemini\config\skills\nexus"
```

### 2. 在对话中使用
新开一个 Antigravity 对话，直接点名启用即可（平时不提则默认休眠，不干扰日常对话）：
- 「本次对话走 nexus，帮我实现 `<你的需求>`」
- 「用 OpenCode 执行 `<你的需求>`」（亦向下兼容旧触发词「本次对话走 neon-ember」）

> **Windows 沙箱提示**：`nexus_exec.mjs` 需要访问本机 OpenCode CLI 与后台服务，须在非沙箱环境下运行（已在 `SKILL.md` Rule 7 中注明）。

### 3. 单独命令行测试 `nexus_exec.mjs`
```powershell
node "$env:USERPROFILE\.gemini\config\skills\nexus\scripts\nexus_exec.mjs" `
  --cwd "D:\path\to\project" `
  --title "Smoke Test" `
  --prompt "Reply with OK"
```

常用参数：
- `--prompt, -p <text>` / `--prompt-file, -f <path>`：任务单（多行/含代码强烈推荐走 `--prompt-file`，避开 PowerShell 引号转义问题）
- `--cwd <dir>`：目标工作目录
- `--session, -s <id>`：复用已有 OpenCode 会话（用于返工或同模块连续迭代）
- `--model, -m <id>`：覆盖默认执行模型
- `--title <text>`：在 OpenCode Desktop 侧边栏显示的会话标题
- `--worktree, -w <name>`：在独立 git worktree 中隔离运行
- `--archived`：隐藏脚本会话，不显示在 OpenCode Desktop 侧边栏
- `--timeout <sec>`：超时秒数（默认 `600`）

---

## 自定义与扩展（Customization & Extension）

### 1. 切换大脑模型（Brain）
直接在 Antigravity 界面切换当前主模型即可（例如需要严苛架构把关时用 Opus，日常轻量编排用 Gemini 4 Neon）。`SKILL.md` 已与具体大脑模型名完全解耦，无需改任何配置。

### 2. 切换执行模型（Executor）
支持三级覆盖优先级（高 → 低）：
1. 单次命令行参数：`--model <provider/model-id>`（任意 `opencode models` 列出的模型）
2. 环境变量：`NEXUS_MODEL`（向下兼容 `EMBER_MODEL`，如设置为 `opencode-go/muse-spark-1.3-contributor`）
3. 脚本默认值：`opencode-go/muse-ember-1.1-free`

### 3. 让执行器遵循其他外部 Skill
在派发的 Brief 的 `## Inputs` 中直接填入目标 Skill 的 `SKILL.md` 绝对路径（例如 `C:\Users\Roy\.agents\skills\<skill-name>\SKILL.md`），让执行器先读规范再干活。
*(注：受限终端沙箱无法读取 `~/.agents/skills`，在非沙箱下调用 `nexus_exec.mjs` 即可正常读取。)*

### 4. 按团队/个人习惯定制协议
直接编辑 `SKILL.md` 即可微调：
- **快慢分流边界**（Hard Rule 1）：定义哪些小活由 Brain 直接做、哪些必须派发。
- **返工与清脑阈值**（Hard Rule 6 & 9）：默认单步最多返工 `2` 次、同会话满 `5–6` 轮自动开新会话清脑。
- **可选：高风险改动单轮盲审**：遇到重大架构或安全/隐私改动时，可在派发前用 `--archived --model <同级异构模型>` 跑一次单向找茬（只列最多 3 条致命硬伤、不来回辩论、主脑终审）。

### 5. 接入其他 Agent Harness（如 `zcode`、`deepseek harness`、Claude Code / Codex CLI 等）
本协议与具体执行后端解耦。只要目标 CLI 满足 3 个条件——**无头运行（自动放行权限）**、**支持指定 `cwd`**、**输出可解析**——即可保持 `SKILL.md` 95% 不变，仅适配 `scripts/nexus_exec.mjs` 中的两小段代码（约 30 行）：
1. CLI 参数拼接（替换 `opencode run ...` 为目标 CLI 命令）；
2. stdout 解析器（将输出归一为相同的 JSON 契约：`ok`、`exit_code`、`session_id`、`summary`、`git`、`fs`、`outside_cwd_paths`、`tokens`、`error`）。

更多多模型路由、Profile 别名与自动 Fallback 规划见 [ROADMAP.md](ROADMAP.md)。

---

## 记忆边界设计：为什么不启用“主脑 × 执行器”共享记忆？

在双模型编排架构中，一个常见诱惑是给主脑（Antigravity）和执行器（OpenCode）接入同一个共享持久记忆池。经过实战权衡，**Nexus 明确反对双向共享记忆，坚持两端记忆物理隔离**：

### 共享记忆的利与弊
- **潜在收益（利）**：理论上可以减少在 Brief 里重复交代项目背景，两端似乎能“自动同步进度”。
- **三大致命风险（弊）**：
  1. **角色指令污染（Role Confusion）**：主脑记忆偏向“全局拆解、派单规则、验收标准”，执行器记忆偏向“改代码、跑命令、局部实现”。若混在同一检索池中，廉价/高速执行模型检索到编排者身份指令时，极易发生角色错乱——不干活反而开始输出拆解计划；反之主脑也会被琐碎改码日志干扰全局判断。
  2. **廉价模型的低质量记忆污染**：执行器的核心价值之一是“允许低成本试错，错两次没关系，门禁兜底就行”。如果开启双向自动写入（Auto-retain），试错过程中的幻觉、废弃变量名、错误假设和报错堆栈会被当成“经验”灌回共享库，反过来污染高智商主脑，直接破坏 Nexus 第一道阀门的上下文隔离红利。
  3. **写冲突与检索噪音膨胀**：高频调度或并发派发时，两端同时写入会导致记忆库堆积大量颗粒度不一的流水账（如“修改了第 42 行”），迅速拉低检索信噪比。

### 推荐的分离式记忆落地（轻量化原则）
- **OpenCode 执行器侧**：仅使用 **`context-mode`**（负责工具输出沙箱脱水，并自带零额外模型的轻量 SQLite FTS 索引与 `ctx_resume` 跨 compact 恢复），只在执行器侧闭环，**绝不回灌主脑**（不叠加本地跑 ONNX 向量模型的重记忆插件，避免阻塞响应）。
- **Antigravity 主脑侧**：**不安装重型第三方记忆插件/后端**（不养常驻数据库或额外蒸馏服务）。仅依靠 Antigravity 原生机制即可保持高纯度、零噪音：
  - 跨项目偏好与流程沉淀 → 原生 **`/learn`**、全局 Rules（`~/.gemini/GEMINI.md`）与按需加载的 `SKILL.md`；
  - 单项目客观事实与红线 → 仓库根目录简短的 `AGENTS.md`（仅写客观架构事实与测试红线，严禁写入角色/编排指令，只由主脑或人工维护）。

---

## 卸载（零残留）

直接删除整个 Skill 文件夹即可 100% 还原，不留任何后台服务或项目配置残留：

```powershell
Remove-Item -Recurse -Force "$env:USERPROFILE\.gemini\config\skills\nexus"
```

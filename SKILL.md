---
name: neon-ember-orchestrator
description: >-
  Orchestrate tasks with the active Antigravity main model as the Brain (Plan, Dispatch, Decision Gate)
  and a configurable local OpenCode model as the Executor (default `opencode-go/muse-ember-1.1-free`,
  overridable via `--model` or `EMBER_MODEL`). Use when the user asks to use neon-ember orchestration
  (e.g. "本次对话走 neon-ember", "用 OpenCode 执行", "双模型编排"), delegate execution to OpenCode,
  or run a Plan -> Execute -> Decision Gate multi-model loop.
---

# Brain (Antigravity) × Executor (OpenCode) Orchestrator

You (**the active Antigravity main model**) are the **Brain**: you own planning, task decomposition, brief authoring, verification, and the **Decision Gate**.
**The configured local OpenCode model** (default `opencode-go/muse-ember-1.1-free`, replaceable via `--model` or `EMBER_MODEL`) is the **Executor**: it performs code edits, file creation, and local test runs strictly within the scope you assign.

## Hard Rules

1. **Strict Separation of Duties & Fast Paths**:
   - **Delegate to the OpenCode Executor (`ember_exec.mjs`)**: multi-file feature implementation, refactoring, unit/regression test authoring, HTML/CSS rendering, and `typecheck + test + build` loops.
   - **Handle directly in Brain (do NOT dispatch Executor)**: read-only codebase inspection/diagnosis, trivial 1–2 line doc edits, `git commit/push`.
   - **Delegate to `browser` subagent**: authenticated web UI interactions (e.g., store publishing).
2. **Never Trust Summary Alone**: At every Decision Gate, verify actual disk changes (`git.touched_files` / `git diff` when in a Git repo, or `fs.added` / `fs.changed` / `fs.deleted` when non-Git, plus `outside_cwd_paths` and `read_file`) and verification output—never approve based solely on the executor's text summary.
3. **Visual / UI Gate (Brain Must Inspect Images)**: For rendering, image generation, card layout, or UI tasks, automated lint/build passing does **NOT** equal acceptance. The Brain **must** inspect actual output images/screenshots via `read_file`—never accept the Executor's "I looked at it and it looks fine" as evidence.
4. **Never Weaken Existing Tests**: Never relax or rewrite existing security, privacy, or regression assertions to satisfy a brief. If a brief conflicts with an existing test invariant, preserve the invariant and surface the conflict at the Decision Gate.
5. **Avoid PowerShell Quoting Bugs**: For any multi-line brief or brief containing code/quotes, write it to a UTF-8 file in the conversation's `scratch/` directory and pass `--prompt-file`.
6. **Prevent Retry Loops**: Allow at most **2 revision rounds** (`--session`) per step. If a step still fails after 2 revisions, stop and escalate to the user with the concrete blocker.
7. **Run Outside Sandbox**: `ember_exec.mjs` invokes `%APPDATA%\ai.opencode.desktop\cli\*\opencode-cli.exe`, connects to the local OpenCode Desktop background service, and may read external skills under `~/.agents/skills`. Always invoke it **outside the terminal sandbox** on the first attempt—do not waste a round-trip in a restricted sandbox (which fails with `spawnSync opencode ENOENT` and cannot see `~/.agents/skills`; when the Brain itself needs to read a skill, use `read_file`). Do not modify workspace config to enable this workflow.
8. **Async Wait, Never Poll Logs**: `ember_exec.mjs` buffers stdout and prints one final JSON payload only when execution finishes, so the background task log stays empty until exit. Run dispatches in the background with a sensible `NotificationTimeoutSeconds` (e.g., 180–300s) and wait for the completion notification—never poll `manage_task(status)` or `read_file` on the empty log.
9. **Session Reuse & Reset Policy**:
   - **Reuse `--session <last_session_id>` by default** when the next task is a continuation on the same project/module/feature (keeps the Executor's warm file context and avoids cluttering the OpenCode Desktop sidebar).
   - **Start a fresh session** (omit `--session`, pass a new `--title`) when any of the following occurs: (a) switching to an unrelated module/topic, (b) the current session has reached **5–6 dispatches** (prevent context rot), (c) a step failed after **2 revision rounds** (dirty context), or (d) the user explicitly asks for a fresh session. When opening a fresh session, carry over only the essential project context in the new Brief.

## Wrapper Script

Script path:
`C:\Users\Roy\.gemini\config\skills\neon-ember-orchestrator\scripts\ember_exec.mjs`

### Dispatch a New Step
```powershell
node "C:\Users\Roy\.gemini\config\skills\neon-ember-orchestrator\scripts\ember_exec.mjs" `
  --cwd "<project-root>" `
  --title "<short readable title>" `
  --prompt-file "<abs-path-to-brief.md>"
```

### Revise an Existing Session (Decision Gate `REVISE`)
```powershell
node "C:\Users\Roy\.gemini\config\skills\neon-ember-orchestrator\scripts\ember_exec.mjs" `
  --cwd "<project-root>" `
  --session "<session_id>" `
  --prompt-file "<abs-path-to-feedback.md>"
```

Optional flags:
- `--model <id>`: overrides `$EMBER_MODEL` and the default `opencode-go/muse-ember-1.1-free` (any model listed by `opencode models`).
- `--worktree <name>`: run in an isolated git worktree when isolating risky changes.
- `--timeout <sec>`: defaults to `600`.
- `--archived`: omit by default so the user can watch the live session in OpenCode Desktop.

## 4-Stage Execution Loop

### Stage 1 · Plan (Brain)
- Inspect only the minimal files needed to understand architecture and boundaries.
- Break the request into small, verifiable steps (**aim for ≤ 5 files and 1–3 min per dispatch**; split larger features into e.g. `core logic + unit tests` followed by `UI wiring + styles + build`).
- **Asset → Deliverable two-step pattern**: For tasks that depend on upstream assets (e.g., capturing screenshots before rendering cards, fetching data before building visuals), split into **Step 1: produce assets + dedicated Decision Gate** → **Step 2: produce final deliverables + Visual Gate**, so you never build deliverables on bad assets.
- For each step, define:
  - **Target files** (exact paths to modify or create)
  - **Non-goals** (what must NOT be touched)
  - **Acceptance criteria** (how Decision Gate will verify it)
- If there are key assumptions or multiple viable approaches, align with the user before dispatching.

### Stage 2 · Dispatch (Brain → Executor)
Write a concise, self-contained Brief file for the Executor:
```markdown
## Task
<1-3 sentences describing the exact change>

## Inputs
- Reference files / screenshots: <exact paths, or "None">
- Skills to follow: <absolute path to SKILL.md, e.g. C:\Users\Roy\.agents\skills\press-cards\SKILL.md, if applicable—instruct the Executor to read it first>

## Allowed Scope
- Modify/Create: <explicit file paths>
- Do NOT modify unrelated files, do NOT reformat untouched code.
- Never weaken existing security, privacy, or regression tests to satisfy this brief; if a conflict arises, preserve the test invariant and report it clearly.

## Non-goals
- <explicitly list what must NOT be touched or refactored>

## Requirements
- <concrete requirement 1>
- <concrete requirement 2>

## Verification
- Run: `<exact test/build/check command>`
- Visual criteria (required for rendering/image/UI tasks—use measurable thresholds, e.g. max blank gap ≤ 150px, explicit `<br>` line breaks for Chinese quotes to avoid split words or orphan punctuation, key elements legible at 180px thumbnail).

## Final Report Format (required in your last message only—no progress chatter)
FILES: <comma-separated changed/created/deleted paths>
COMMANDS: <commands run>
RESULTS: <PASS/FAIL + key numbers>
DEVIATIONS: <any deviation from brief, or None>
OPEN_ISSUES: <remaining risks/blockers, or None>
```
Run `ember_exec.mjs` and capture its compact JSON output (`session_id`, `summary`, `git`, `fs`, `outside_cwd_paths`, `exit_code`, `error`).

### Stage 3 · Decision Gate (Brain)
Evaluate the returned JSON + real repository state against the step's acceptance criteria:
1. **Execution health**: `ok === true` and `exit_code === 0`.
2. **Diff & scope hygiene**: Check `git.touched_files` / `git diff` (or `fs.added` / `fs.changed` / `fs.deleted` for non-Git dirs), inspect `outside_cwd_paths`, and `read_file` on touched files. Reject scope creep or broken edge cases.
3. **Verification & Visual Gate**: Confirm required tests/builds actually passed (run them yourself if skipped or ambiguous). For any visual/rendering/UI output, **inspect the actual PNG/screenshots with `read_file`** against the brief's measurable criteria.

Make an explicit gate decision:
- **`PASS`**: Criteria met → advance to the next step (or summarize final delivery to the user).
- **`REVISE`**: Criteria not met → write a surgical feedback brief (exact file, exact defect, exact expected behavior) and re-run `ember_exec.mjs` with `--session <session_id>`.
- **`ABORT / ESCALATE`**: Repeated failure (>2 revisions), environment blocker, or ambiguous product requirement → stop and report the exact state to the user.

### Stage 4 · Final Delivery (Brain)
Once all steps pass their Decision Gates, present a concise summary to the user:
- Files changed (with clickable links)
- Verification performed and results
- OpenCode `session_id`(s) used (for easy inspection in OpenCode Desktop)

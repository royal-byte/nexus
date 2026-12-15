#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_MODEL = 'opencode-go/muse-ember-1.1-free';
const DEFAULT_TIMEOUT_SEC = 600;
const MAX_SUMMARY_CHARS = 6000;
const MAX_STDERR_CHARS = 1500;
const FS_IGNORE_DIRS = new Set([
  'node_modules',
  '.git',
  '.venv',
  'venv',
  '__pycache__',
  '.cache',
  '.next',
  '.nuxt',
  '.wxt',
]);
const FS_MAX_FILES = 5000;
const FS_HASH_MAX_BYTES = 5 * 1024 * 1024;
const READ_ONLY_TOOLS = new Set([
  'read',
  'read_file',
  'view',
  'glob',
  'grep',
  'search',
  'list',
  'ls',
  'find',
  'webfetch',
  'websearch',
]);

function parseArgs(argv) {
  const opts = {
    model: process.env.NEXUS_MODEL || process.env.EMBER_MODEL || DEFAULT_MODEL,
    cwd: process.cwd(),
    session: null,
    title: null,
    prompt: null,
    promptFile: null,
    worktree: null,
    archived: false,
    timeoutSec: DEFAULT_TIMEOUT_SEC,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${a}`);
      return argv[++i];
    };
    if (a === '--model' || a === '-m') opts.model = next();
    else if (a === '--cwd') opts.cwd = next();
    else if (a === '--session' || a === '-s') opts.session = next();
    else if (a === '--title') opts.title = next();
    else if (a === '--prompt' || a === '-p') opts.prompt = next();
    else if (a === '--prompt-file' || a === '-f') opts.promptFile = next();
    else if (a === '--worktree' || a === '-w') opts.worktree = next();
    else if (a === '--archived') opts.archived = true;
    else if (a === '--timeout') {
      const n = Number(next());
      if (!Number.isFinite(n) || n <= 0) throw new Error('Invalid --timeout value');
      opts.timeoutSec = n;
    } else if (a === '--help' || a === '-h') {
      console.log(
        [
          'Usage: node nexus_exec.mjs [options]',
          '  --prompt, -p <text>       Task brief (or use --prompt-file / stdin)',
          '  --prompt-file, -f <path>  Read task brief from UTF-8 file',
          '  --cwd <dir>               Working directory (default: current dir)',
          '  --session, -s <id>        Continue an existing OpenCode session',
          '  --title <text>            Session title in OpenCode Desktop',
          `  --model, -m <id>          Model ID (default: $NEXUS_MODEL / $EMBER_MODEL or ${DEFAULT_MODEL})`,
          '  --worktree, -w <name>     Run in a new git worktree',
          '  --archived                Hide session from OpenCode Desktop list',
          `  --timeout <sec>           Timeout in seconds (default: ${DEFAULT_TIMEOUT_SEC})`,
        ].join('\n')
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  return opts;
}

function compareVersions(a, b) {
  const pa = a.split(/[^0-9]+/).filter(Boolean).map(Number);
  const pb = b.split(/[^0-9]+/).filter(Boolean).map(Number);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const diff = (pb[i] || 0) - (pa[i] || 0);
    if (diff !== 0) return diff;
  }
  return b.localeCompare(a);
}

function resolveOpenCodeCli() {
  if (process.env.OPENCODE_CLI && fs.existsSync(process.env.OPENCODE_CLI)) {
    return process.env.OPENCODE_CLI;
  }
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const cliRoot = path.join(appData, 'ai.opencode.desktop', 'cli');
  if (fs.existsSync(cliRoot)) {
    const candidates = fs
      .readdirSync(cliRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => ({
        name: d.name,
        exe: path.join(cliRoot, d.name, 'opencode-cli.exe'),
      }))
      .filter((c) => fs.existsSync(c.exe))
      .sort((x, y) => compareVersions(x.name, y.name));
    if (candidates.length > 0) return candidates[0].exe;
  }
  return 'opencode';
}

function readPrompt(opts) {
  if (opts.promptFile) {
    return fs.readFileSync(opts.promptFile, 'utf8').trim();
  }
  if (opts.prompt !== null) {
    return opts.prompt.trim();
  }
  if (!process.stdin.isTTY) {
    return fs.readFileSync(0, 'utf8').trim();
  }
  return '';
}

function isOutsideCwd(cwd, candidatePath) {
  if (typeof candidatePath !== 'string' || !candidatePath.trim()) return null;
  const resolved = path.resolve(cwd, candidatePath.trim());
  const rel = path.relative(cwd, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return resolved;
  return null;
}

function collectOutsideWritePaths(ev, cwd, outsideSet) {
  const toolName = String(
    ev.part?.tool ?? ev.part?.name ?? ev.tool ?? ev.name ?? ''
  ).toLowerCase();
  if (!toolName || READ_ONLY_TOOLS.has(toolName)) return;
  const input = ev.part?.state?.input ?? ev.part?.input ?? ev.input ?? ev.args;
  if (!input || typeof input !== 'object') return;
  const keys = ['filePath', 'file_path', 'path', 'target_file', 'targetPath', 'destination', 'dest'];
  for (const k of keys) {
    const val = input[k];
    if (typeof val === 'string') {
      const outside = isOutsideCwd(cwd, val);
      if (outside) outsideSet.add(outside);
    }
  }
}

function parseJsonl(stdout, cwd) {
  let sessionId = null;
  let currentStepTexts = [];
  let lastNonEmptyStepText = '';
  let toolCalls = 0;
  let steps = 0;
  const tokens = { input: 0, output: 0, reasoning: 0 };
  const errors = [];
  const outsideCwdSet = new Set();

  const flushStep = () => {
    const joined = currentStepTexts.join('\n').trim();
    if (joined) lastNonEmptyStepText = joined;
    currentStepTexts = [];
  };

  for (const rawLine of (stdout || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('{')) continue;
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }

    if (!sessionId) {
      sessionId = ev.sessionID || ev.sessionId || ev.part?.sessionID || null;
    }

    const type = ev.type || ev.part?.type;
    if (type === 'step_start' || type === 'step-start') {
      flushStep();
      steps++;
    } else if (type === 'text') {
      const t = ev.part?.text ?? ev.text;
      if (typeof t === 'string' && t.length > 0) currentStepTexts.push(t);
    } else if (type === 'tool_use' || type === 'tool-use' || type === 'tool_call') {
      toolCalls++;
      if (cwd) collectOutsideWritePaths(ev, cwd, outsideCwdSet);
    } else if (type === 'step_finish' || type === 'step-finish') {
      const tk = ev.part?.tokens || ev.tokens;
      if (tk && typeof tk === 'object') {
        tokens.input += Number(tk.input || 0);
        tokens.output += Number(tk.output || 0);
        tokens.reasoning += Number(tk.reasoning || 0);
      }
    } else if (type === 'error') {
      const msg = ev.error?.message || ev.message || JSON.stringify(ev);
      errors.push(msg);
    }
  }
  flushStep();

  let summary = lastNonEmptyStepText;
  if (summary.length > MAX_SUMMARY_CHARS) {
    summary =
      summary.slice(0, MAX_SUMMARY_CHARS) +
      `\n...[truncated ${summary.length - MAX_SUMMARY_CHARS} chars]`;
  }

  return {
    sessionId,
    summary,
    toolCalls,
    steps,
    tokens,
    errors,
    outsideCwdPaths: Array.from(outsideCwdSet).sort(),
  };
}

function hashFileSmall(fullPath, size) {
  if (size > FS_HASH_MAX_BYTES) return null;
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(fullPath)).digest('hex');
  } catch {
    return null;
  }
}

function snapshotFs(cwd) {
  const files = new Map();
  let truncated = false;
  const stack = [cwd];

  while (stack.length > 0) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (ent.isSymbolicLink()) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (FS_IGNORE_DIRS.has(ent.name)) continue;
        stack.push(full);
      } else if (ent.isFile()) {
        if (files.size >= FS_MAX_FILES) {
          truncated = true;
          return { files, truncated };
        }
        try {
          const stat = fs.statSync(full);
          const rel = path.relative(cwd, full).replace(/\\/g, '/');
          files.set(rel, {
            size: stat.size,
            mtimeMs: Math.trunc(stat.mtimeMs),
            hash: hashFileSmall(full, stat.size),
          });
        } catch {
          // transient file
        }
      }
    }
  }
  return { files, truncated };
}

function diffFsSnapshots(before, after) {
  if (!before || !after) {
    return { enabled: false, added: [], changed: [], deleted: [], truncated: false };
  }
  const added = [];
  const changed = [];
  const deleted = [];

  for (const [rel, a] of after.files.entries()) {
    const b = before.files.get(rel);
    if (!b) {
      added.push(rel);
    } else if (a.hash !== null && b.hash !== null) {
      if (a.hash !== b.hash) changed.push(rel);
    } else if (a.size !== b.size || a.mtimeMs !== b.mtimeMs) {
      changed.push(rel);
    }
  }
  for (const rel of before.files.keys()) {
    if (!after.files.has(rel)) deleted.push(rel);
  }
  return {
    enabled: true,
    added: added.sort(),
    changed: changed.sort(),
    deleted: deleted.sort(),
    truncated: before.truncated || after.truncated,
  };
}

function snapshotGitDirty(cwd) {
  const map = new Map();
  const st = spawnSync('git', ['status', '--porcelain', '-uall'], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (st.status !== 0) return null;
  for (const rawLine of (st.stdout || '').split(/\r?\n/)) {
    if (!rawLine || rawLine.length < 4) continue;
    const status = rawLine.slice(0, 2);
    let rel = rawLine.slice(3).trim();
    if (rel.includes(' -> ')) rel = rel.split(' -> ').pop().trim();
    if (rel.startsWith('"') && rel.endsWith('"')) rel = rel.slice(1, -1);
    const full = path.join(cwd, rel);
    let sig = `${status}|missing`;
    try {
      const stat = fs.statSync(full);
      sig = `${status}|${stat.size}|${Math.trunc(stat.mtimeMs)}`;
    } catch {
      // deleted file
    }
    map.set(rel, sig);
  }
  return map;
}

function diffSnapshots(before, after) {
  if (!before || !after) return [];
  const touched = [];
  for (const [file, sig] of after.entries()) {
    if (before.get(file) !== sig) touched.push(file);
  }
  for (const file of before.keys()) {
    if (!after.has(file)) touched.push(file);
  }
  return touched.sort();
}

function inspectGit(cwd, beforeSnap) {
  const probe = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (probe.status !== 0 || (probe.stdout || '').trim() !== 'true') {
    return { is_repo: false, status: '', diff_stat: '', touched_files: [] };
  }
  const st = spawnSync('git', ['status', '--short'], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const df = spawnSync('git', ['diff', '--stat'], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const afterSnap = snapshotGitDirty(cwd);
  return {
    is_repo: true,
    status: (st.stdout || '').trim(),
    diff_stat: (df.stdout || '').trim(),
    touched_files: diffSnapshots(beforeSnap, afterSnap),
  };
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.log(JSON.stringify({ ok: false, error: err.message }, null, 2));
    process.exit(2);
  }

  const prompt = readPrompt(opts);
  if (!prompt) {
    console.log(
      JSON.stringify(
        { ok: false, error: 'Empty prompt. Provide --prompt, --prompt-file, or stdin.' },
        null,
        2
      )
    );
    process.exit(2);
  }

  const cwd = path.resolve(opts.cwd);
  if (!fs.existsSync(cwd)) {
    console.log(JSON.stringify({ ok: false, error: `Working directory not found: ${cwd}` }, null, 2));
    process.exit(2);
  }

  const cli = resolveOpenCodeCli();
  const args = ['run', '--model', opts.model, '--format', 'json', '--auto'];
  if (opts.session) {
    args.push('--session', opts.session);
  } else if (opts.title) {
    args.push('--title', opts.title);
  }
  if (opts.worktree) args.push('--worktree', opts.worktree);
  if (opts.archived) args.push('--archived');
  args.push(prompt);

  const beforeSnap = snapshotGitDirty(cwd);
  const beforeFsSnap = beforeSnap === null ? snapshotFs(cwd) : null;
  const started = Date.now();
  const res = spawnSync(cli, args, {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
    timeout: opts.timeoutSec * 1000,
    maxBuffer: 50 * 1024 * 1024,
  });
  const durationMs = Date.now() - started;

  const parsed = parseJsonl(res.stdout, cwd);
  const git = inspectGit(cwd, beforeSnap);
  const fsDiff = !git.is_repo ? diffFsSnapshots(beforeFsSnap, snapshotFs(cwd)) : diffFsSnapshots(null, null);
  const stderr = (res.stderr || '').trim().slice(0, MAX_STDERR_CHARS);

  const errParts = [];
  if (res.error) {
    const hint =
      res.error.code === 'ENOENT'
        ? ' (opencode-cli.exe not visible—run outside terminal sandbox or set OPENCODE_CLI)'
        : '';
    errParts.push(`${res.error.message}${hint}`);
  }
  if (parsed.errors.length > 0) errParts.push(...parsed.errors);
  if (res.status !== 0 && stderr) errParts.push(stderr);

  const ok = !res.error && res.status === 0 && parsed.errors.length === 0;
  const output = {
    ok,
    exit_code: res.status ?? -1,
    cli,
    model: opts.model,
    session_id: parsed.sessionId,
    cwd,
    duration_ms: durationMs,
    steps: parsed.steps,
    tool_calls: parsed.toolCalls,
    tokens: parsed.tokens,
    summary: parsed.summary,
    git,
    fs: fsDiff,
    outside_cwd_paths: parsed.outsideCwdPaths,
    error: errParts.length > 0 ? errParts.join(' | ') : null,
  };

  console.log(JSON.stringify(output, null, 2));
  process.exit(ok ? 0 : 1);
}

main();

// src/server/index.ts
import express from "express";
import { spawn as spawn3 } from "node:child_process";
import fs8 from "node:fs";
import fsp from "node:fs/promises";
import path8 from "node:path";
import { fileURLToPath } from "node:url";

// src/shared/types.ts
var PROVIDERS = {
  openai: {
    id: "openai",
    label: "OpenAI",
    blurb: "GPT models from OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4.1",
    kind: "openai",
    needsKey: true,
    keyUrl: "https://platform.openai.com/api-keys"
  },
  anthropic: {
    id: "anthropic",
    label: "Anthropic",
    blurb: "Claude models, native API",
    baseUrl: "https://api.anthropic.com",
    defaultModel: "claude-sonnet-4-20250514",
    kind: "anthropic",
    needsKey: true,
    keyUrl: "https://console.anthropic.com/settings/keys"
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    blurb: "One key, hundreds of models",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "anthropic/claude-sonnet-4",
    kind: "openai",
    needsKey: true,
    keyUrl: "https://openrouter.ai/keys"
  },
  groq: {
    id: "groq",
    label: "Groq",
    blurb: "Very fast open models",
    baseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "llama-3.3-70b-versatile",
    kind: "openai",
    needsKey: true,
    keyUrl: "https://console.groq.com/keys"
  },
  ollama: {
    id: "ollama",
    label: "Ollama",
    blurb: "Models running on your PC",
    baseUrl: "http://127.0.0.1:11434/v1",
    defaultModel: "qwen2.5-coder:7b",
    kind: "openai",
    local: true,
    needsKey: false
  },
  lmstudio: {
    id: "lmstudio",
    label: "LM Studio",
    blurb: "Local models via LM Studio",
    baseUrl: "http://127.0.0.1:1234/v1",
    defaultModel: "local-model",
    kind: "openai",
    local: true,
    needsKey: false
  },
  custom: {
    id: "custom",
    label: "Custom",
    blurb: "Any OpenAI-compatible endpoint",
    baseUrl: "",
    defaultModel: "",
    kind: "openai",
    needsKey: false
  },
  opencode: {
    id: "opencode",
    label: "OpenCode",
    blurb: "OpenCode API \u2014 local agent models",
    baseUrl: "http://127.0.0.1:4317/v1",
    defaultModel: "opencode",
    kind: "openai",
    local: true,
    needsKey: false
  },
  demo: {
    id: "demo",
    label: "Demo engine",
    blurb: "Scripted, no model \u2014 try the tools",
    baseUrl: "",
    defaultModel: "demo",
    kind: "demo",
    local: true,
    needsKey: false
  }
};

// src/server/config.ts
import fs2 from "node:fs/promises";
import os2 from "node:os";
import path2 from "node:path";

// src/server/util.ts
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
var isWindows = process.platform === "win32";
function uid(prefix = "id") {
  return `${prefix}_${crypto.randomBytes(9).toString("hex")}`;
}
async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true });
}
async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch {
    return fallback;
  }
}
async function writeJsonAtomic(file, value) {
  await ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(value, null, 2), "utf8");
  await fs.rename(tmp, file);
}
function expandHome(input) {
  let out = input.trim();
  if (out === "~") out = os.homedir();
  else if (out.startsWith("~/") || out.startsWith("~\\")) out = path.join(os.homedir(), out.slice(2));
  out = out.replace(/%([^%]+)%/g, (m, name) => process.env[name] ?? m);
  return out;
}
function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}
function truncate(text, max, note = "\n\u2026 (truncated)") {
  if (text.length <= max) return text;
  return text.slice(0, Math.max(0, max - note.length)) + note;
}
function oneLine(text, max = 120) {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}\u2026` : clean;
}
function isInside(parent, child) {
  const rel2 = path.relative(path.resolve(parent), path.resolve(child));
  return rel2 === "" || !rel2.startsWith("..") && !path.isAbsolute(rel2);
}
function psQuote(value) {
  return `'${value.replace(/'/g, "''")}'`;
}
function resolveToolPath(input, workspace) {
  if (!input || typeof input !== "string") return workspace;
  let p = expandHome(input);
  if (!path.isAbsolute(p)) p = path.resolve(workspace, p);
  return path.normalize(p);
}
async function realpathNearest(p) {
  let current = path.resolve(p);
  const rest = [];
  for (let i = 0; i < 40; i++) {
    try {
      const real = await fs.realpath(current);
      return path.join(real, ...rest.reverse());
    } catch {
      const parent = path.dirname(current);
      if (parent === current) break;
      rest.push(path.basename(current));
      current = parent;
    }
  }
  return path.resolve(p);
}
var PathBlockedError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "PathBlockedError";
  }
};
async function assertPathAllowed(target, opts) {
  const realTarget = await realpathNearest(target);
  const realData = await realpathNearest(opts.dataDir);
  if (isInside(realData, realTarget)) {
    throw new PathBlockedError("dock's private data folder is off-limits to tools.");
  }
  if (opts.sandbox) {
    const realWorkspace = await realpathNearest(opts.workspace);
    if (!isInside(realWorkspace, realTarget)) {
      throw new PathBlockedError(
        `That path is outside the sandbox (${opts.workspace}). Enable full PC access in Settings, or change the workspace.`
      );
    }
  }
}
function lineDiff(before, after, context = 3) {
  if (before === after) return "";
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--;
    endB--;
  }
  const from = Math.max(0, start - context);
  const toA = Math.min(a.length, endA + 1 + context);
  const toB = Math.min(b.length, endB + 1 + context);
  const out = [`@@ line ${start + 1} @@`];
  for (let i = from; i < start; i++) out.push(`  ${a[i] ?? ""}`);
  const removed = a.slice(start, endA + 1);
  const added = b.slice(start, endB + 1);
  if (removed.length > 400 || added.length > 400) {
    out.push(`- (${removed.length} lines removed)`, `+ (${added.length} lines added)`);
  } else {
    for (const line of removed) out.push(`- ${line}`);
    for (const line of added) out.push(`+ ${line}`);
  }
  for (let i = endA + 1; i < toA && i < a.length; i++) out.push(`  ${a[i] ?? ""}`);
  return out.join("\n");
}
var PS_PREAMBLE = `$ProgressPreference = 'SilentlyContinue'
$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
`;
function killTree(child) {
  if (!child.pid || child.killed) return;
  try {
    if (isWindows) {
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    } else {
      process.kill(-child.pid, "SIGKILL");
    }
  } catch {
    try {
      child.kill("SIGKILL");
    } catch {
    }
  }
}
function runPowerShell(script, opts = {}) {
  return new Promise((resolve) => {
    const encoded = Buffer.from(PS_PREAMBLE + script, "utf16le").toString("base64");
    const child = spawn(
      "powershell.exe",
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
      {
        cwd: opts.cwd,
        windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: "utf-8", NO_COLOR: "1" }
      }
    );
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let aborted = false;
    const max = opts.maxBytes ?? 2e6;
    let finished = false;
    const finish = (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      resolve({ code, stdout, stderr, timedOut, aborted });
    };
    const append = (which, chunk) => {
      const text = chunk.toString("utf8");
      if (which === "stdout") {
        if (stdout.length < max) stdout += text;
      } else if (stderr.length < max) stderr += text;
      opts.onOutput?.(text, which);
    };
    child.stdout?.on("data", (b) => append("stdout", b));
    child.stderr?.on("data", (b) => append("stderr", b));
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, Math.max(1e3, opts.timeoutMs ?? 12e4));
    const onAbort = () => {
      aborted = true;
      killTree(child);
    };
    if (opts.signal) {
      if (opts.signal.aborted) onAbort();
      else opts.signal.addEventListener("abort", onAbort, { once: true });
    }
    child.on("error", (err) => {
      stderr += err.message;
      finish(1);
    });
    child.on("close", (code) => finish(code ?? (aborted || timedOut ? 1 : 0)));
  });
}
async function psJson(script, opts = {}) {
  const wrapped = `try {
  $dockResult = & {
${script}
  }
  @{ ok = $true; data = $dockResult } | ConvertTo-Json -Depth 12 -Compress
} catch {
  @{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Depth 6 -Compress
}`;
  const result = await runPowerShell(wrapped, { ...opts, timeoutMs: opts.timeoutMs ?? 3e4 });
  const lines = result.stdout.trim().split(/\r?\n/).filter(Boolean);
  const last = lines[lines.length - 1] ?? "";
  let parsed;
  try {
    parsed = JSON.parse(last);
  } catch {
    throw new Error(
      oneLine(result.stderr || result.stdout || `PowerShell exited with code ${result.code}`, 400)
    );
  }
  if (!parsed || parsed.ok === false) {
    throw new Error(parsed?.error || result.stderr || "PowerShell command failed");
  }
  return parsed.data;
}
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// src/server/config.ts
var VERSION = "0.1.0";
var DEFAULT_CONFIG = {
  provider: "demo",
  baseUrl: "",
  model: "demo",
  workspace: "",
  sandbox: true,
  maxSteps: 24,
  temperature: 0.3,
  alwaysAllow: [],
  theme: "light",
  glass: true
};
var ConfigStore = class {
  dataDir;
  artifactsDir;
  sessionsDir;
  auditFile;
  configFile;
  config;
  constructor(dataDir) {
    this.dataDir = path2.resolve(
      expandHome(dataDir || process.env.DOCK_HOME || path2.join(os2.homedir(), ".dock"))
    );
    this.artifactsDir = path2.join(this.dataDir, "artifacts");
    this.sessionsDir = path2.join(this.dataDir, "sessions");
    this.auditFile = path2.join(this.dataDir, "audit.jsonl");
    this.configFile = path2.join(this.dataDir, "config.json");
    this.config = { ...DEFAULT_CONFIG, workspace: "" };
  }
  async load() {
    await ensureDir(this.dataDir);
    await ensureDir(this.artifactsDir);
    await ensureDir(this.sessionsDir);
    const stored = await readJson(this.configFile, {});
    const merged = { ...DEFAULT_CONFIG, ...stored };
    const envWorkspace = process.env.DOCK_WORKSPACE;
    if (envWorkspace) merged.workspace = envWorkspace;
    if (!merged.workspace) merged.workspace = path2.join(os2.homedir(), "Dock");
    merged.workspace = path2.resolve(expandHome(merged.workspace));
    merged.sandbox = merged.sandbox !== false;
    merged.maxSteps = clamp(Number(merged.maxSteps) || 24, 1, 80);
    merged.temperature = clamp(
      Number.isFinite(merged.temperature) ? Number(merged.temperature) : 0.3,
      0,
      2
    );
    merged.alwaysAllow = Array.isArray(merged.alwaysAllow) ? merged.alwaysAllow.filter((x) => typeof x === "string") : [];
    if (!PROVIDERS[merged.provider]) merged.provider = "demo";
    if (merged.theme !== "dark") merged.theme = "light";
    merged.glass = merged.glass !== false;
    if (merged.apiKey) {
      merged.apiKeys = { ...merged.apiKeys ?? {}, [merged.provider]: merged.apiKey };
      delete merged.apiKey;
    }
    this.config = merged;
    await ensureDir(merged.workspace);
    await this.persist();
  }
  get() {
    return this.config;
  }
  getApiKey(provider = this.config.provider) {
    const stored = this.config.apiKeys?.[provider];
    if (stored) return stored;
    const env = process.env.DOCK_API_KEY || (provider === "anthropic" ? process.env.ANTHROPIC_API_KEY : provider === "openai" ? process.env.OPENAI_API_KEY : provider === "openrouter" ? process.env.OPENROUTER_API_KEY : void 0);
    return env || "";
  }
  public() {
    const key = this.getApiKey();
    const keyHints = {};
    for (const [provider, value] of Object.entries(this.config.apiKeys ?? {})) {
      if (value) keyHints[provider] = `\u2022\u2022\u2022\u2022${value.slice(-4)}`;
    }
    if (key) keyHints[this.config.provider] = `\u2022\u2022\u2022\u2022${key.slice(-4)}`;
    return {
      provider: this.config.provider,
      baseUrl: this.config.baseUrl,
      model: this.config.model,
      workspace: this.config.workspace,
      sandbox: this.config.sandbox,
      maxSteps: this.config.maxSteps,
      temperature: this.config.temperature,
      alwaysAllow: [...this.config.alwaysAllow],
      theme: this.config.theme,
      glass: this.config.glass,
      hasApiKey: Boolean(key),
      apiKeyHint: key ? `\u2022\u2022\u2022\u2022${key.slice(-4)}` : "",
      keyHints,
      version: VERSION,
      platform: `${os2.type()} ${os2.release()}`,
      dataDir: this.dataDir,
      node: process.version
    };
  }
  async save(patch) {
    const next = {
      ...this.config,
      apiKeys: { ...this.config.apiKeys ?? {} }
    };
    if (patch.provider && PROVIDERS[patch.provider]) next.provider = patch.provider;
    if (typeof patch.baseUrl === "string") next.baseUrl = patch.baseUrl.trim().replace(/\/+$/, "");
    if (typeof patch.model === "string") next.model = patch.model.trim();
    if (typeof patch.workspace === "string" && patch.workspace.trim()) {
      next.workspace = path2.resolve(expandHome(patch.workspace.trim()));
    }
    if (typeof patch.sandbox === "boolean") next.sandbox = patch.sandbox;
    if (patch.maxSteps != null) next.maxSteps = clamp(Math.round(Number(patch.maxSteps)), 1, 80);
    if (patch.temperature != null) next.temperature = clamp(Number(patch.temperature), 0, 2);
    if (Array.isArray(patch.alwaysAllow)) {
      next.alwaysAllow = [...new Set(patch.alwaysAllow.filter((x) => typeof x === "string"))];
    }
    if (patch.theme === "light" || patch.theme === "dark") next.theme = patch.theme;
    if (typeof patch.glass === "boolean") next.glass = patch.glass;
    if (patch.apiKey === null) {
      delete next.apiKeys?.[next.provider];
      if (next.apiKey && next.provider === this.config.provider) delete next.apiKey;
    } else if (typeof patch.apiKey === "string" && patch.apiKey.trim()) {
      next.apiKeys = { ...next.apiKeys ?? {}, [next.provider]: patch.apiKey.trim() };
      delete next.apiKey;
    }
    if (next.provider === "demo") {
      next.baseUrl = "";
      next.model = "demo";
    } else {
      if (!next.baseUrl) throw new Error("A base URL is required for this provider.");
      if (!/^https?:\/\//i.test(next.baseUrl)) throw new Error("The base URL must start with http:// or https://.");
      if (!next.model) throw new Error("A model name is required.");
      if (!next.sandbox && next.provider !== "custom") {
      }
    }
    await ensureDir(next.workspace);
    this.config = next;
    await this.persist();
    return this.public();
  }
  async allowTool(tool) {
    if (!this.config.alwaysAllow.includes(tool)) {
      this.config.alwaysAllow.push(tool);
      await this.persist();
    }
  }
  async persist() {
    await writeJsonAtomic(this.configFile, this.config);
    try {
      await fs2.chmod(this.configFile, 384);
    } catch {
    }
  }
};
function clamp(n, min, max) {
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

// src/server/store.ts
import fs3 from "node:fs/promises";
import path3 from "node:path";
var INDEX_FILE = "index.json";
function titleFromMessage(text) {
  const clean = text.replace(/```[\s\S]*?```/g, " ").replace(/[#>*_`]/g, "").replace(/\s+/g, " ").trim();
  if (!clean) return "New session";
  return clean.length > 56 ? `${clean.slice(0, 55)}\u2026` : clean;
}
var SessionStore = class {
  dir;
  index = [];
  cache = /* @__PURE__ */ new Map();
  constructor(dir) {
    this.dir = dir;
  }
  async init() {
    await ensureDir(this.dir);
    const stored = await readJson(path3.join(this.dir, INDEX_FILE), []);
    const valid = [];
    for (const summary of Array.isArray(stored) ? stored : []) {
      if (!summary?.id) continue;
      try {
        await fs3.access(this.file(summary.id));
        valid.push(summary);
      } catch {
      }
    }
    this.index = valid.sort((a, b) => b.updatedAt - a.updatedAt);
    for (const summary of this.index) {
      if (summary.status === "running") {
        summary.status = "idle";
        try {
          const session = await this.get(summary.id);
          session.status = "idle";
          for (const message of session.messages) {
            if (message.role === "tool" && message.status === "running") {
              message.status = "error";
              message.content = message.content || "Interrupted when dock restarted.";
            }
          }
          await this.save(session, false);
        } catch {
        }
      }
    }
    await this.persistIndex();
  }
  list() {
    return [...this.index].sort((a, b) => b.updatedAt - a.updatedAt);
  }
  async create(workspace) {
    const now = Date.now();
    const session = {
      id: uid("ses"),
      title: "New session",
      createdAt: now,
      updatedAt: now,
      status: "idle",
      workspace,
      messageCount: 0,
      trusted: false,
      messages: [],
      todos: [],
      usage: { input: 0, output: 0 }
    };
    this.cache.set(session.id, session);
    await this.save(session);
    return session;
  }
  async get(id) {
    if (!/^ses_[a-f0-9]{18}$/.test(id)) throw new Error("Invalid session id");
    const cached = this.cache.get(id);
    if (cached) return cached;
    const session = await readJson(this.file(id), null);
    if (!session) throw new Error("Session not found");
    session.todos ??= [];
    session.messages ??= [];
    session.usage ??= { input: 0, output: 0 };
    this.cache.set(id, session);
    return session;
  }
  async save(session, bump = true) {
    if (bump) session.updatedAt = Date.now();
    session.messageCount = session.messages.length;
    this.cache.set(session.id, session);
    await writeJsonAtomic(this.file(session.id), session);
    const summary = toSummary(session);
    const existing = this.index.findIndex((s) => s.id === session.id);
    if (existing >= 0) this.index[existing] = summary;
    else this.index.unshift(summary);
    this.index.sort((a, b) => b.updatedAt - a.updatedAt);
    await this.persistIndex();
  }
  async update(id, patch) {
    const session = await this.get(id);
    if (patch.title != null) session.title = patch.title.slice(0, 120);
    if (patch.trusted != null) session.trusted = patch.trusted;
    if (patch.workspace) session.workspace = patch.workspace;
    if (patch.todos) session.todos = patch.todos;
    await this.save(session);
    return session;
  }
  async remove(id) {
    this.cache.delete(id);
    this.index = this.index.filter((s) => s.id !== id);
    await this.persistIndex();
    try {
      await fs3.unlink(this.file(id));
    } catch {
    }
  }
  file(id) {
    return path3.join(this.dir, `${id}.json`);
  }
  async persistIndex() {
    await writeJsonAtomic(path3.join(this.dir, INDEX_FILE), this.index);
  }
};
function toSummary(session) {
  return {
    id: session.id,
    title: session.title,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    status: session.status,
    workspace: session.workspace,
    messageCount: session.messages.length,
    trusted: session.trusted
  };
}
function toolMessage(opts) {
  return {
    id: uid("msg"),
    role: "tool",
    content: "",
    createdAt: Date.now(),
    toolCallId: opts.toolCallId,
    name: opts.name,
    args: opts.args,
    status: "running"
  };
}

// src/server/audit.ts
import fs4 from "node:fs/promises";
import path4 from "node:path";
var AuditLog = class {
  file;
  queue = Promise.resolve();
  constructor(file) {
    this.file = file;
  }
  append(entry) {
    const record = {
      id: entry.id ?? uid("aud"),
      at: entry.at ?? Date.now(),
      ...entry
    };
    const line = `${JSON.stringify(record)}
`;
    this.queue = this.queue.then(async () => {
      await ensureDir(path4.dirname(this.file));
      await fs4.appendFile(this.file, line, "utf8");
    }).catch(() => {
    });
  }
  async read(limit = 100) {
    try {
      const stat = await fs4.stat(this.file);
      const handle = await fs4.open(this.file, "r");
      const max = 2 * 1024 * 1024;
      const start = Math.max(0, stat.size - max);
      const buf = Buffer.alloc(stat.size - start);
      await handle.read(buf, 0, buf.length, start);
      await handle.close();
      const lines = buf.toString("utf8").split(/\r?\n/).filter(Boolean);
      const entries = [];
      for (const line of lines.slice(-limit)) {
        try {
          entries.push(JSON.parse(line));
        } catch {
        }
      }
      return entries.reverse();
    } catch {
      return [];
    }
  }
};

// src/server/approvals.ts
var ApprovalBroker = class {
  pending = /* @__PURE__ */ new Map();
  create(sessionId, tool, args, risk, reason, timeoutMs = 5 * 6e4) {
    const request = {
      id: uid("apr"),
      sessionId,
      tool,
      args,
      risk,
      reason,
      createdAt: Date.now()
    };
    const decision = new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(request.id);
        resolve("deny");
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(request.id, { request, resolve, timer });
    });
    return { request, decision };
  }
  request(sessionId, tool, args, risk, reason, timeoutMs = 5 * 6e4) {
    return this.create(sessionId, tool, args, risk, reason, timeoutMs).decision;
  }
  resolve(id, decision) {
    const entry = this.pending.get(id);
    if (!entry) return void 0;
    clearTimeout(entry.timer);
    this.pending.delete(id);
    entry.resolve(decision);
    return entry.request;
  }
  cancelSession(sessionId) {
    for (const [id, entry] of this.pending) {
      if (entry.request.sessionId === sessionId) {
        clearTimeout(entry.timer);
        this.pending.delete(id);
        entry.resolve("deny");
      }
    }
  }
  list() {
    return [...this.pending.values()].map((p) => p.request);
  }
};
var QuestionBroker = class {
  pending = /* @__PURE__ */ new Map();
  create(sessionId, question, options, multiple, timeoutMs = 10 * 6e4) {
    const request = {
      id: uid("ask"),
      sessionId,
      question,
      options,
      multiple,
      createdAt: Date.now()
    };
    const decision = new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(request.id);
        resolve("");
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(request.id, { request, resolve, timer });
    });
    return { request, decision };
  }
  request(sessionId, question, options, multiple, timeoutMs = 10 * 6e4) {
    return this.create(sessionId, question, options, multiple, timeoutMs).decision;
  }
  answer(id, answer) {
    const entry = this.pending.get(id);
    if (!entry) return void 0;
    clearTimeout(entry.timer);
    this.pending.delete(id);
    entry.resolve(answer);
    return entry.request;
  }
  cancelSession(sessionId) {
    for (const [id, entry] of this.pending) {
      if (entry.request.sessionId === sessionId) {
        clearTimeout(entry.timer);
        this.pending.delete(id);
        entry.resolve("");
      }
    }
  }
  list() {
    return [...this.pending.values()].map((p) => p.request);
  }
};

// src/server/events.ts
var EventHub = class {
  clients = /* @__PURE__ */ new Map();
  subscribe(sessionId, send) {
    let set = this.clients.get(sessionId);
    if (!set) {
      set = /* @__PURE__ */ new Set();
      this.clients.set(sessionId, set);
    }
    set.add(send);
    return () => {
      set.delete(send);
      if (set.size === 0) this.clients.delete(sessionId);
    };
  }
  emit(sessionId, event) {
    const set = this.clients.get(sessionId);
    if (!set) return;
    for (const send of set) {
      try {
        send(event);
      } catch {
      }
    }
  }
  count(sessionId) {
    return this.clients.get(sessionId)?.size ?? 0;
  }
};

// src/server/agent.ts
import os4 from "node:os";

// src/server/tools/fs.ts
import fs5 from "node:fs/promises";
import path5 from "node:path";
import fg from "fast-glob";

// src/server/tools/types.ts
var ToolError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "ToolError";
  }
};
function argString(args, key, opts = {}) {
  const value = args[key];
  if (typeof value === "string") return value;
  if (value == null || value === "") {
    if (opts.default !== void 0) return opts.default;
    if (opts.required) throw new ToolError(`Missing required argument "${key}".`);
    return "";
  }
  return String(value);
}
function argNumber(args, key, opts = {}) {
  const value = args[key];
  let n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) {
    if (opts.default !== void 0) return opts.default;
    if (opts.required) throw new ToolError(`Missing required numeric argument "${key}".`);
    return 0;
  }
  if (opts.min != null) n = Math.max(opts.min, n);
  if (opts.max != null) n = Math.min(opts.max, n);
  return n;
}
function argBool(args, key, fallback = false) {
  const value = args[key];
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return value.toLowerCase() === "true";
  return fallback;
}

// src/server/tools/fs.ts
async function guard(target, ctx) {
  await assertPathAllowed(target, {
    workspace: ctx.workspace,
    dataDir: ctx.dataDir,
    sandbox: ctx.config.sandbox
  });
  return target;
}
function rel(target, ctx) {
  const r = path5.relative(ctx.workspace, target);
  return r === "" ? "." : r;
}
var IGNORE = ["**/node_modules/**", "**/.git/**", "**/dist/**", "**/.next/**", "**/.cache/**"];
var readFile = {
  name: "read_file",
  description: "Read a text file. Returns numbered lines. Use offset/limit for big files. Line numbers are for reference only \u2014 never include them in edit_file.",
  risk: "low",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "File path, absolute or relative to the workspace." },
      offset: { type: "number", description: "1-based first line (default 1)." },
      limit: { type: "number", description: "Max lines to return (default 2000, max 5000)." }
    },
    required: ["path"]
  },
  async run(args, ctx) {
    const target = await guard(resolveToolPath(argString(args, "path", { required: true }), ctx.workspace), ctx);
    const stat = await fs5.stat(target).catch(() => null);
    if (!stat) throw new ToolError(`File not found: ${target}`);
    if (stat.isDirectory()) throw new ToolError("That is a directory \u2014 use list_dir.");
    if (stat.size > 8 * 1024 * 1024) throw new ToolError(`File is too large (${formatBytes(stat.size)}). Read it in parts with a shell command instead.`);
    const buf = await fs5.readFile(target);
    if (buf.includes(0)) throw new ToolError("That looks like a binary file, so I did not read it.");
    const text = buf.toString("utf8");
    const lines = text.split(/\r?\n/);
    const offset = Math.max(1, Math.floor(argNumber(args, "offset", { default: 1 })));
    const limit = Math.min(5e3, Math.max(1, Math.floor(argNumber(args, "limit", { default: 2e3 }))));
    const slice = lines.slice(offset - 1, offset - 1 + limit);
    const width = String(offset + slice.length - 1).length;
    const numbered = slice.map((line, i) => `${String(offset + i).padStart(width)}| ${line}`).join("\n");
    const truncated = offset - 1 + limit < lines.length;
    const header = `${rel(target, ctx)} \xB7 ${lines.length} lines \xB7 ${formatBytes(stat.size)}`;
    return {
      content: `${header}

${truncate(numbered, 6e4)}${truncated ? `

\u2026 more lines available (start at ${offset + limit}).` : ""}`,
      summary: `${rel(target, ctx)}${slice.length !== lines.length ? ` (lines ${offset}\u2013${offset + slice.length - 1})` : ""}`,
      truncated
    };
  }
};
var writeFile = {
  name: "write_file",
  description: "Create or overwrite a file with full content. Prefer edit_file for small changes to existing files. Parent folders are created automatically.",
  risk: "medium",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "File path." },
      content: { type: "string", description: "The complete new file content." }
    },
    required: ["path", "content"]
  },
  async run(args, ctx) {
    const target = await guard(resolveToolPath(argString(args, "path", { required: true }), ctx.workspace), ctx);
    if (typeof args.content !== "string") throw new ToolError('Missing required string argument "content".');
    const content = args.content;
    const before = await fs5.readFile(target, "utf8").catch(() => void 0);
    if (before === content) {
      return { content: `${rel(target, ctx)} is already up to date.`, summary: "No changes" };
    }
    await fs5.mkdir(path5.dirname(target), { recursive: true });
    await fs5.writeFile(target, content, "utf8");
    const diff = before === void 0 ? void 0 : lineDiff(before, content);
    const lines = content.split(/\r?\n/).length;
    return {
      content: `Wrote ${formatBytes(Buffer.byteLength(content))} to ${rel(target, ctx)} (${lines} lines).${diff ? `

${diff}` : ""}`,
      summary: `${before === void 0 ? "Created" : "Updated"} ${rel(target, ctx)}`,
      diff
    };
  }
};
var editFile = {
  name: "edit_file",
  description: "Replace an exact string in a file. old_string must match exactly and be unique unless replace_all is true. Include surrounding context to make it unique.",
  risk: "medium",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "File path." },
      old_string: { type: "string", description: "Exact text to replace, including indentation." },
      new_string: { type: "string", description: "Replacement text." },
      replace_all: { type: "boolean", description: "Replace every occurrence (default false)." }
    },
    required: ["path", "old_string", "new_string"]
  },
  async run(args, ctx) {
    const target = await guard(resolveToolPath(argString(args, "path", { required: true }), ctx.workspace), ctx);
    const oldString = argString(args, "old_string", { required: true });
    const newString = typeof args.new_string === "string" ? args.new_string : argString(args, "new_string", { required: true });
    if (oldString === newString) throw new ToolError("old_string and new_string are identical.");
    const before = await fs5.readFile(target, "utf8").catch(() => {
      throw new ToolError(`File not found: ${target}`);
    });
    const count = before.split(oldString).length - 1;
    if (count === 0) {
      throw new ToolError(
        "old_string was not found. Read the file again and copy the exact text, including whitespace."
      );
    }
    const replaceAll = argBool(args, "replace_all");
    if (count > 1 && !replaceAll) {
      throw new ToolError(
        `old_string appears ${count} times. Add more surrounding context to make it unique, or set replace_all to true.`
      );
    }
    const after = replaceAll ? before.split(oldString).join(newString) : before.replace(oldString, newString);
    await fs5.writeFile(target, after, "utf8");
    const diff = lineDiff(before, after);
    return {
      content: `Updated ${rel(target, ctx)}${count > 1 ? ` (${count} replacements)` : ""}.

${diff}`,
      summary: `Edited ${rel(target, ctx)}`,
      diff
    };
  }
};
var listDir = {
  name: "list_dir",
  description: "List the contents of a directory with types and sizes. Defaults to the workspace root.",
  risk: "low",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "Directory path (default: workspace root)." }
    }
  },
  async run(args, ctx) {
    const target = await guard(resolveToolPath(argString(args, "path", { default: ctx.workspace }), ctx.workspace), ctx);
    const stat = await fs5.stat(target).catch(() => null);
    if (!stat) throw new ToolError(`Directory not found: ${target}`);
    if (!stat.isDirectory()) throw new ToolError("That is a file \u2014 use read_file.");
    const entries = await fs5.readdir(target, { withFileTypes: true });
    const rows = [];
    for (const entry of entries.slice(0, 500)) {
      const full = path5.join(target, entry.name);
      let size = "";
      try {
        if (entry.isFile()) size = formatBytes((await fs5.stat(full)).size);
      } catch {
      }
      const isDir = entry.isDirectory();
      rows.push({
        dir: isDir,
        text: `${isDir ? "d" : entry.isSymbolicLink() ? "l" : "f"}  ${isDir ? entry.name + "/" : entry.name}${size ? `  \xB7  ${size}` : ""}`
      });
    }
    rows.sort((a, b) => a.dir === b.dir ? a.text.localeCompare(b.text) : a.dir ? -1 : 1);
    const header = `${rel(target, ctx)} \xB7 ${entries.length} ${entries.length === 1 ? "entry" : "entries"}`;
    return {
      content: `${header}

${rows.map((r) => r.text).join("\n")}${entries.length > 500 ? "\n\u2026 (showing first 500)" : ""}`,
      summary: `${rel(target, ctx)} \xB7 ${entries.length} entries`
    };
  }
};
var globTool = {
  name: "glob",
  description: "Find files by glob pattern (for example **/*.ts or src/**/*.tsx). Ignores node_modules, .git, dist and other build folders.",
  risk: "low",
  parameters: {
    type: "object",
    properties: {
      pattern: { type: "string", description: "Glob pattern relative to the search path." },
      path: { type: "string", description: "Directory to search (default: workspace root)." },
      max_results: { type: "number", description: "Max files to return (default 200)." }
    },
    required: ["pattern"]
  },
  async run(args, ctx) {
    const root = await guard(resolveToolPath(argString(args, "path", { default: ctx.workspace }), ctx.workspace), ctx);
    const pattern = argString(args, "pattern", { required: true }).replace(/\\/g, "/");
    const max = Math.min(1e3, Math.max(1, Math.floor(argNumber(args, "max_results", { default: 200 }))));
    const matches = await fg(pattern, {
      cwd: root,
      dot: false,
      onlyFiles: true,
      followSymbolicLinks: false,
      ignore: IGNORE,
      absolute: false
    });
    const limited = matches.slice(0, max);
    if (!limited.length) return { content: `No files matched ${pattern} in ${rel(root, ctx)}.`, summary: "No matches" };
    return {
      content: `${limited.length}${matches.length > max ? ` of ${matches.length}` : ""} files in ${rel(root, ctx)}:
${limited.join("\n")}`,
      summary: `${limited.length} files matched`,
      truncated: matches.length > max
    };
  }
};
var grep = {
  name: "grep",
  description: "Search file contents with a JavaScript regular expression. Returns file, line number and matching line. Case-insensitive by default.",
  risk: "low",
  parameters: {
    type: "object",
    properties: {
      pattern: { type: "string", description: "Regular expression to search for." },
      path: { type: "string", description: "Directory to search (default: workspace root)." },
      include: { type: "string", description: "Glob filter, e.g. **/*.ts (default **/*)." },
      case_sensitive: { type: "boolean", description: "Case-sensitive search (default false)." },
      max_results: { type: "number", description: "Max matching lines (default 80)." }
    },
    required: ["pattern"]
  },
  async run(args, ctx) {
    const root = await guard(resolveToolPath(argString(args, "path", { default: ctx.workspace }), ctx.workspace), ctx);
    const source = argString(args, "pattern", { required: true });
    let re;
    try {
      re = new RegExp(source, argBool(args, "case_sensitive") ? "" : "i");
    } catch (err) {
      throw new ToolError(`Invalid regular expression: ${err.message}`);
    }
    const include = argString(args, "include", { default: "**/*" }).replace(/\\/g, "/");
    const max = Math.min(300, Math.max(1, Math.floor(argNumber(args, "max_results", { default: 80 }))));
    const files = await fg(include, {
      cwd: root,
      onlyFiles: true,
      dot: false,
      followSymbolicLinks: false,
      ignore: IGNORE,
      absolute: true
    });
    const hits = [];
    let scanned = 0;
    for (const file of files.slice(0, 4e3)) {
      let stat;
      try {
        stat = await fs5.stat(file);
      } catch {
        continue;
      }
      if (stat.size > 1024 * 1024) continue;
      let text;
      try {
        const buf = await fs5.readFile(file);
        if (buf.includes(0)) continue;
        text = buf.toString("utf8");
      } catch {
        continue;
      }
      scanned++;
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (re.test(lines[i])) {
          hits.push(`${path5.relative(root, file)}:${i + 1}: ${oneLine(lines[i], 240)}`);
          if (hits.length >= max) break;
        }
      }
      if (hits.length >= max) break;
    }
    if (!hits.length) {
      return { content: `No matches for /${source}/ in ${scanned} files under ${rel(root, ctx)}.`, summary: "No matches" };
    }
    return {
      content: `${hits.length}${hits.length >= max ? "+" : ""} matches across ${scanned} scanned files:
${hits.join("\n")}`,
      summary: `${hits.length} matches`,
      truncated: hits.length >= max
    };
  }
};
var makeDir = {
  name: "make_dir",
  description: "Create a directory (and any missing parents).",
  risk: "medium",
  parameters: {
    type: "object",
    properties: { path: { type: "string", description: "Directory path." } },
    required: ["path"]
  },
  async run(args, ctx) {
    const target = await guard(resolveToolPath(argString(args, "path", { required: true }), ctx.workspace), ctx);
    await fs5.mkdir(target, { recursive: true });
    return { content: `Created ${rel(target, ctx)}.`, summary: `Created ${rel(target, ctx)}` };
  }
};
var movePath = {
  name: "move_path",
  description: "Move or rename a file or directory. Refuses to overwrite unless overwrite is true.",
  risk: "high",
  parameters: {
    type: "object",
    properties: {
      from: { type: "string", description: "Source path." },
      to: { type: "string", description: "Destination path." },
      overwrite: { type: "boolean", description: "Replace the destination if it exists (default false)." }
    },
    required: ["from", "to"]
  },
  async run(args, ctx) {
    const from = await guard(resolveToolPath(argString(args, "from", { required: true }), ctx.workspace), ctx);
    const to = await guard(resolveToolPath(argString(args, "to", { required: true }), ctx.workspace), ctx);
    await fs5.access(from).catch(() => {
      throw new ToolError(`Source not found: ${from}`);
    });
    const destExists = await fs5.stat(to).then(() => true).catch(() => false);
    if (destExists && !argBool(args, "overwrite")) {
      throw new ToolError(`Destination already exists: ${to}. Set overwrite to true to replace it.`);
    }
    await fs5.mkdir(path5.dirname(to), { recursive: true });
    if (destExists) await fs5.rm(to, { recursive: true, force: true });
    try {
      await fs5.rename(from, to);
    } catch {
      await fs5.cp(from, to, { recursive: true });
      await fs5.rm(from, { recursive: true, force: true });
    }
    return { content: `Moved ${rel(from, ctx)} \u2192 ${rel(to, ctx)}.`, summary: `Moved to ${rel(to, ctx)}` };
  }
};
var deletePath = {
  name: "delete_path",
  description: "Permanently delete a file or directory. Requires recursive:true for non-empty folders. Cannot delete the workspace root.",
  risk: "high",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "Path to delete." },
      recursive: { type: "boolean", description: "Allow deleting a directory and its contents." }
    },
    required: ["path"]
  },
  async run(args, ctx) {
    const target = await guard(resolveToolPath(argString(args, "path", { required: true }), ctx.workspace), ctx);
    const resolved = path5.resolve(target);
    if (resolved === path5.resolve(ctx.workspace)) throw new ToolError("I will not delete the workspace root.");
    if (resolved === path5.parse(resolved).root) throw new ToolError("I will not delete a drive root.");
    if (isInside(ctx.dataDir, resolved)) throw new ToolError("I will not delete dock's own data.");
    const stat = await fs5.stat(target).catch(() => null);
    if (!stat) throw new ToolError(`Path not found: ${target}`);
    if (stat.isDirectory()) {
      const entries = await fs5.readdir(target);
      if (entries.length && !argBool(args, "recursive")) {
        throw new ToolError("Directory is not empty. Set recursive to true if you really want to remove it.");
      }
    }
    await fs5.rm(target, { recursive: stat.isDirectory(), force: true });
    return { content: `Deleted ${rel(target, ctx)}.`, summary: `Deleted ${rel(target, ctx)}` };
  }
};
var fsTools = [
  readFile,
  writeFile,
  editFile,
  listDir,
  globTool,
  grep,
  makeDir,
  movePath,
  deletePath
];

// src/server/tools/shell.ts
import fs6 from "node:fs/promises";
function stripAnsi(text) {
  return text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/\u001b\][^\u0007]*\u0007/g, "");
}
var shellTool = {
  name: "run_shell",
  description: "Run a PowerShell command on the user's PC. Streams output. Use for builds, tests, git, package managers, and anything the file tools cannot do. Prefer absolute paths and quote paths with spaces. Commands run in the workspace by default.",
  risk: "high",
  parameters: {
    type: "object",
    properties: {
      command: { type: "string", description: "PowerShell command to run." },
      cwd: { type: "string", description: "Working directory (default: workspace root)." },
      timeout_ms: { type: "number", description: "Timeout in milliseconds (default 120000, max 600000)." }
    },
    required: ["command"]
  },
  async run(args, ctx) {
    const command = argString(args, "command", { required: true });
    if (!command.trim()) throw new ToolError("Command is empty.");
    const cwdInput = argString(args, "cwd", { default: ctx.workspace });
    const cwd = resolveToolPath(cwdInput, ctx.workspace);
    const cwdStat = await fs6.stat(cwd).catch(() => null);
    if (!cwdStat || !cwdStat.isDirectory()) throw new ToolError(`Working directory not found: ${cwd}`);
    if (ctx.config.sandbox) {
      const [realCwd, realWorkspace] = await Promise.all([realpathNearest(cwd), realpathNearest(ctx.workspace)]);
      if (!isInside(realWorkspace, realCwd)) {
        throw new ToolError(
          `That working directory is outside the sandbox. Enable full PC access in Settings or stay inside ${ctx.workspace}.`
        );
      }
    }
    const timeoutMs = Math.min(6e5, Math.max(1e3, argNumber(args, "timeout_ms", { default: 12e4 })));
    const script = `${command}
$dockExit = 0
if ($null -ne $LASTEXITCODE) { $dockExit = [int]$LASTEXITCODE } elseif (-not $?) { $dockExit = 1 }
exit $dockExit`;
    const result = await runPowerShell(script, {
      cwd,
      timeoutMs,
      signal: ctx.signal,
      onOutput: (chunk) => ctx.onOutput(stripAnsi(chunk))
    });
    const stdout = stripAnsi(result.stdout);
    const stderr = stripAnsi(result.stderr);
    let content = [stdout.trimEnd(), stderr.trim() ? `[stderr]
${stderr.trimEnd()}` : ""].filter(Boolean).join("\n\n");
    if (result.aborted) content = `${content}

Stopped by the user.`.trim();
    else if (result.timedOut) content = `${content}

Timed out after ${timeoutMs}ms; the process tree was killed.`.trim();
    if (!content) content = "(no output)";
    if (result.code !== 0 && !result.aborted) content += `

Exit code: ${result.code}`;
    const truncated = content.length > 6e4;
    return {
      content: truncate(content, 6e4),
      summary: oneLine(command, 90),
      exitCode: result.code,
      truncated,
      isError: result.code !== 0 || result.timedOut || result.aborted
    };
  }
};

// src/server/tools/system.ts
import { spawn as spawn2 } from "node:child_process";
import fs7 from "node:fs/promises";
import path6 from "node:path";

// src/server/system.ts
import os3 from "node:os";
var lastCpu = os3.cpus().map((c) => ({ idle: c.times.idle, total: Object.values(c.times).reduce((a, b) => a + b, 0) }));
var lastCpuPercent = 0;
var lastCpuAt = 0;
var diskCache = {
  at: 0,
  disks: []
};
function cpuPercent() {
  const now = Date.now();
  if (now - lastCpuAt < 400) return lastCpuPercent;
  const current = os3.cpus().map((c) => ({
    idle: c.times.idle,
    total: Object.values(c.times).reduce((a, b) => a + b, 0)
  }));
  let idle = 0;
  let total = 0;
  for (let i = 0; i < current.length; i++) {
    idle += current[i].idle - (lastCpu[i]?.idle ?? 0);
    total += current[i].total - (lastCpu[i]?.total ?? 0);
  }
  lastCpu = current;
  lastCpuAt = now;
  lastCpuPercent = total > 0 ? Math.min(100, Math.max(0, Math.round((1 - idle / total) * 100))) : 0;
  return lastCpuPercent;
}
async function disks() {
  if (Date.now() - diskCache.at < 6e4 && diskCache.disks.length) return diskCache.disks;
  try {
    const data = await psJson(
      `Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | Select-Object DeviceID, Size, FreeSpace`,
      { timeoutMs: 8e3 }
    );
    const list = Array.isArray(data) ? data : [data];
    diskCache = {
      at: Date.now(),
      disks: list.filter((d) => d && d.DeviceID).map((d) => ({
        name: String(d.DeviceID),
        total: Number(d.Size) || 0,
        free: Number(d.FreeSpace) || 0
      }))
    };
  } catch {
    diskCache = { at: Date.now(), disks: [] };
  }
  return diskCache.disks;
}
async function systemSnapshot(workspace) {
  const cpus = os3.cpus();
  const total = os3.totalmem();
  const free = os3.freemem();
  return {
    platform: `${os3.type()} ${os3.release()}`,
    release: os3.version(),
    hostname: os3.hostname(),
    user: os3.userInfo().username,
    cpu: {
      model: cpus[0]?.model?.trim() ?? "CPU",
      cores: cpus.length,
      percent: cpuPercent()
    },
    memory: { total, free, used: total - free },
    uptime: os3.uptime(),
    disks: await disks(),
    workspace
  };
}

// src/server/tools/system.ts
function formatUptime(seconds) {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor(seconds % 86400 / 3600);
  const m = Math.floor(seconds % 3600 / 60);
  return [d ? `${d}d` : "", h ? `${h}h` : "", `${m}m`].filter(Boolean).join(" ");
}
var systemInfo = {
  name: "system_info",
  description: "Get a snapshot of this PC: OS, host, CPU load, memory, disks, uptime and the current workspace. Use it before answering questions about the machine.",
  risk: "low",
  parameters: { type: "object", properties: {} },
  async run(_args, ctx) {
    const s = await systemSnapshot(ctx.workspace);
    const memPct = Math.round(s.memory.used / s.memory.total * 100);
    const disks2 = s.disks.map((d) => `${d.name} ${formatBytes(d.free)} free of ${formatBytes(d.total)} (${Math.round(d.free / d.total * 100)}% free)`).join("\n  ");
    const content = `OS: ${s.platform} \u2014 ${s.release}
Host: ${s.hostname} \xB7 user: ${s.user}
CPU: ${s.cpu.model} \xB7 ${s.cpu.cores} cores \xB7 ${s.cpu.percent}% used
Memory: ${formatBytes(s.memory.used)} used of ${formatBytes(s.memory.total)} (${memPct}%)
Uptime: ${formatUptime(s.uptime)}
Workspace: ${ctx.workspace}
Sandbox: ${ctx.config.sandbox ? "on (file tools limited to workspace)" : "off (full PC access)"}
Disks:
  ${disks2 || "unavailable"}`;
    return { content, summary: `${s.cpu.percent}% CPU \xB7 ${memPct}% memory` };
  }
};
var listProcesses = {
  name: "list_processes",
  description: "List the processes using the most memory, with PID, CPU time and window title.",
  risk: "low",
  parameters: {
    type: "object",
    properties: {
      limit: { type: "number", description: "How many processes to show (default 25, max 60)." }
    }
  },
  async run(args) {
    const limit = Math.min(60, Math.max(1, Math.floor(argNumber(args, "limit", { default: 25 }))));
    const data = await psJson(
      `Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First ${limit} Name, Id, @{n='MemoryMB';e={[math]::Round($_.WorkingSet64/1MB,1)}}, @{n='CpuSec';e={if ($_.CPU) {[math]::Round($_.CPU,1)} else {0}}}, MainWindowTitle`,
      { timeoutMs: 15e3 }
    );
    const rows = Array.isArray(data) ? data : [data];
    const text = rows.filter((r) => r && r.Name).map(
      (r) => `${String(r.Id).padStart(6)}  ${String(r.Name).padEnd(26).slice(0, 26)} ${String(r.MemoryMB ?? 0).padStart(8)} MB  ${String(r.CpuSec ?? 0).padStart(8)}s  ${oneLine(r.MainWindowTitle ?? "", 48)}`
    ).join("\n");
    return {
      content: `PID     NAME                       MEMORY    CPU     WINDOW
${text}`,
      summary: `Top ${rows.length} processes`
    };
  }
};
var PROTECTED = /* @__PURE__ */ new Set([
  "system",
  "registry",
  "smss",
  "csrss",
  "wininit",
  "winlogon",
  "services",
  "lsass",
  "svchost",
  "fontdrvhost",
  "dwm",
  "memory compression"
]);
var killProcess = {
  name: "kill_process",
  description: "Force-stop a process by PID. System-critical processes are refused. Use list_processes first.",
  risk: "high",
  parameters: {
    type: "object",
    properties: { pid: { type: "number", description: "Process ID to stop." } },
    required: ["pid"]
  },
  async run(args) {
    const pid = Math.floor(argNumber(args, "pid", { required: true }));
    if (pid <= 0) throw new ToolError("Invalid PID.");
    const info = await psJson(
      `Get-Process -Id ${pid} | Select-Object Name, MainWindowTitle`,
      { timeoutMs: 8e3 }
    ).catch(() => ({ Name: "" }));
    const name = (info?.Name ?? "").toLowerCase();
    if (PROTECTED.has(name)) throw new ToolError(`Refusing to kill ${info?.Name} (PID ${pid}) \u2014 it is critical to Windows.`);
    await psJson(`Stop-Process -Id ${pid} -Force -ErrorAction Stop; @{ stopped = ${pid} }`, { timeoutMs: 1e4 });
    return {
      content: `Stopped ${info?.Name || "process"} (PID ${pid})${info?.MainWindowTitle ? ` \u2014 "${info.MainWindowTitle}"` : ""}.`,
      summary: `Killed ${info?.Name || pid}`
    };
  }
};
var openPath = {
  name: "open_path",
  description: "Open a file, folder, application or URL with the default Windows handler. Use for showing the user something or launching an app.",
  risk: "high",
  parameters: {
    type: "object",
    properties: {
      target: { type: "string", description: "Path, app name, or URL to open." },
      args: { type: "string", description: "Optional arguments passed to the app." }
    },
    required: ["target"]
  },
  async run(args, ctx) {
    const target = argString(args, "target", { required: true }).trim();
    if (!target) throw new ToolError("Nothing to open.");
    const isUrl = /^https?:\/\//i.test(target);
    const extra = argString(args, "args");
    let command;
    if (isUrl) {
      command = `Start-Process -FilePath ${psQuote(target)}`;
    } else {
      const resolved = resolveToolPath(target, ctx.workspace);
      const exists = await fs7.stat(resolved).then(() => true).catch(() => false);
      if (exists) {
        await assertPathAllowed(resolved, {
          workspace: ctx.workspace,
          dataDir: ctx.dataDir,
          sandbox: ctx.config.sandbox
        });
        command = extra ? `Start-Process -FilePath ${psQuote(resolved)} -ArgumentList ${psQuote(extra)}` : `Start-Process -FilePath ${psQuote(resolved)}`;
      } else if (!target.includes("\\") && !target.includes("/")) {
        command = extra ? `Start-Process -FilePath ${psQuote(target)} -ArgumentList ${psQuote(extra)}` : `Start-Process -FilePath ${psQuote(target)}`;
      } else {
        throw new ToolError(`Path not found: ${resolved}`);
      }
    }
    await psJson(`${command}; @{ opened = ${psQuote(target)} }`, { timeoutMs: 15e3 });
    return { content: `Opened ${target}${extra ? ` ${extra}` : ""}.`, summary: `Opened ${oneLine(target, 60)}` };
  }
};
var clipboard = {
  name: "clipboard",
  description: "Read or write the Windows clipboard. Reading may expose sensitive text, so it needs approval.",
  risk: "high",
  parameters: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["get", "set"], description: "get or set." },
      text: { type: "string", description: "Text to put on the clipboard when action=set." }
    },
    required: ["action"]
  },
  async run(args) {
    const action = argString(args, "action", { required: true }).toLowerCase();
    if (action === "get") {
      const text = await psJson(`Get-Clipboard -Raw -ErrorAction Stop`, { timeoutMs: 8e3 });
      if (text == null) return { content: "(clipboard is empty)", summary: "Clipboard empty" };
      const content = String(text);
      return {
        content: content.length > 2e4 ? `${content.slice(0, 2e4)}
\u2026 (truncated)` : content || "(clipboard is empty)",
        summary: `${content.length} chars on clipboard`,
        truncated: content.length > 2e4
      };
    }
    if (action === "set") {
      const text = typeof args.text === "string" ? args.text : "";
      if (!text) throw new ToolError('clipboard set requires "text".');
      const b64 = Buffer.from(text, "utf8").toString("base64");
      const data = await psJson(
        `$text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String(${psQuote(b64)})); Set-Clipboard -Value $text; @{ length = $text.Length }`,
        { timeoutMs: 8e3 }
      );
      return { content: `Copied ${data?.length ?? text.length} characters to the clipboard.`, summary: "Clipboard updated" };
    }
    throw new ToolError('action must be "get" or "set".');
  }
};
var screenshot = {
  name: "screenshot",
  description: "Capture the user's screen and show it in the conversation. Use this when the user asks what is on screen or before clicking somewhere.",
  risk: "high",
  parameters: { type: "object", properties: {} },
  async run(_args, ctx) {
    if (!isWindows) throw new ToolError("Screenshots are only implemented on Windows right now.");
    const file = path6.join(ctx.artifactsDir, `shot_${Date.now()}.png`);
    await fs7.mkdir(ctx.artifactsDir, { recursive: true });
    const data = await psJson(
      `Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public class DockDpi { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }'
[DockDpi]::SetProcessDPIAware() | Out-Null
$bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
$bmp = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($bounds.Left, $bounds.Top, 0, 0, $bmp.Size)
$bmp.Save(${psQuote(file)}, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
@{ file = ${psQuote(file)}; width = $bounds.Width; height = $bounds.Height }`,
      { timeoutMs: 2e4 }
    );
    const name = path6.basename(file);
    const url = `/api/artifacts/${name}`;
    return {
      content: `Captured the screen (${data?.width ?? "?"}\xD7${data?.height ?? "?"}) and saved it as ${name}.

![screenshot](${url})`,
      summary: `Screenshot ${data?.width ?? "?"}\xD7${data?.height ?? "?"}`,
      image: url
    };
  }
};
var notify = {
  name: "notify",
  description: "Show a Windows notification balloon in the tray. Useful to tell the user something finished.",
  risk: "low",
  parameters: {
    type: "object",
    properties: {
      title: { type: "string", description: "Notification title." },
      message: { type: "string", description: "Notification body." }
    },
    required: ["title", "message"]
  },
  async run(args) {
    if (!isWindows) throw new ToolError("Notifications are only implemented on Windows right now.");
    const title = argString(args, "title", { required: true });
    const message = argString(args, "message", { required: true });
    const script = `Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$n = New-Object System.Windows.Forms.NotifyIcon
$n.Icon = [System.Drawing.SystemIcons]::Information
$n.Visible = $true
$n.ShowBalloonTip(5000, ${psQuote(title)}, ${psQuote(message)}, [System.Windows.Forms.ToolTipIcon]::Info)
Start-Sleep -Seconds 7
$n.Dispose()`;
    const encoded = Buffer.from(script, "utf16le").toString("base64");
    const child = spawn2(
      "powershell.exe",
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
      { windowsHide: true, detached: true, stdio: "ignore" }
    );
    child.unref();
    return { content: `Notification sent: ${title} \u2014 ${message}`, summary: `Notified: ${oneLine(title, 40)}` };
  }
};
var systemTools = [
  systemInfo,
  listProcesses,
  killProcess,
  openPath,
  clipboard,
  screenshot,
  notify
];

// src/server/tools/computer.ts
var INPUT_TYPES = `Add-Type @'
using System;
using System.Runtime.InteropServices;
public class DockInput {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, int dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, System.Text.StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
}
'@`;
function escapeSendKeys(text) {
  let out = "";
  for (const ch of text) {
    if (ch === "\n") out += "{ENTER}";
    else if (ch === "\r") continue;
    else if (ch === "	") out += "{TAB}";
    else if (ch === "{") out += "{{}";
    else if (ch === "}") out += "{}}";
    else if (ch === "(") out += "{(}";
    else if (ch === ")") out += "{)}";
    else if (ch === "[") out += "{[}";
    else if (ch === "]") out += "{]}";
    else if ("+^%~".includes(ch)) out += `{${ch}}`;
    else out += ch;
  }
  return out;
}
function keySpec(keys) {
  const parts = keys.toLowerCase().split("+").map((p) => p.trim()).filter(Boolean);
  let win = false;
  let mods = "";
  let key = "";
  for (const part of parts) {
    if (part === "ctrl" || part === "control") mods += "^";
    else if (part === "alt" || part === "option") mods += "%";
    else if (part === "shift") mods += "+";
    else if (part === "win" || part === "meta" || part === "cmd" || part === "super") win = true;
    else key = part;
  }
  if (!key) throw new ToolError('keys must include a key, e.g. "ctrl+s" or "enter".');
  const named = {
    enter: "{ENTER}",
    return: "{ENTER}",
    tab: "{TAB}",
    esc: "{ESC}",
    escape: "{ESC}",
    space: " ",
    backspace: "{BACKSPACE}",
    delete: "{DELETE}",
    del: "{DELETE}",
    insert: "{INSERT}",
    home: "{HOME}",
    end: "{END}",
    pageup: "{PGUP}",
    pagedown: "{PGDN}",
    up: "{UP}",
    down: "{DOWN}",
    left: "{LEFT}",
    right: "{RIGHT}",
    printscreen: "{PRTSC}"
  };
  const keyOut = named[key] ?? (/^f([1-9]|1[0-2])$/.test(key) ? `{${key.toUpperCase()}}` : key.length === 1 ? key : `{${key.toUpperCase()}}`);
  return { send: mods + keyOut, win };
}
var computerTool = {
  name: "computer",
  description: "Control the desktop as the user: move or click the mouse, scroll, type text, press keys, list or focus windows, and read the active window. Coordinates are absolute screen pixels. Take a screenshot first to locate things. The target window must be focused before typing.",
  risk: "high",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["click", "move", "scroll", "type", "key", "windows", "focus", "active", "screen"],
        description: "What to do."
      },
      x: { type: "number", description: "Screen X coordinate." },
      y: { type: "number", description: "Screen Y coordinate." },
      button: { type: "string", enum: ["left", "right", "middle"], description: "Mouse button (default left)." },
      clicks: { type: "number", description: "Click count 1\u20133 (default 1)." },
      delta: { type: "number", description: "Scroll notches; positive is up (default -3)." },
      text: { type: "string", description: "Text to type for action=type." },
      keys: { type: "string", description: 'Key or combo for action=key, e.g. "ctrl+s", "alt+tab", "enter".' },
      pid: { type: "number", description: "Process ID for action=focus." },
      title: { type: "string", description: "Window title (or part of it) for action=focus." }
    },
    required: ["action"]
  },
  async run(args) {
    const action = argString(args, "action", { required: true }).toLowerCase();
    const hasPoint = args.x != null && args.y != null;
    const x = Math.round(argNumber(args, "x", { default: -1, min: -1, max: 1e5 }));
    const y = Math.round(argNumber(args, "y", { default: -1, min: -1, max: 1e5 }));
    if (action === "click") {
      const button = argString(args, "button", { default: "left" }).toLowerCase();
      const clicks = Math.min(3, Math.max(1, Math.round(argNumber(args, "clicks", { default: 1 }))));
      const [down, up] = button === "right" ? [8, 16] : button === "middle" ? [32, 64] : [2, 4];
      const data = await psJson(
        `Add-Type -AssemblyName System.Windows.Forms
${INPUT_TYPES}
if (${hasPoint ? `$true` : `$false`}) { [DockInput]::SetCursorPos(${x}, ${y}) | Out-Null; Start-Sleep -Milliseconds 60 }
for ($i = 0; $i -lt ${clicks}; $i++) {
  [DockInput]::mouse_event(${down}, 0, 0, 0, [UIntPtr]::Zero)
  [DockInput]::mouse_event(${up}, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 90
}
Start-Sleep -Milliseconds 120
$p = [System.Windows.Forms.Cursor]::Position
@{ x = $p.X; y = $p.Y }`,
        { timeoutMs: 15e3 }
      );
      return {
        content: `${button} click \xD7${clicks} at (${data?.x ?? x}, ${data?.y ?? y}).`,
        summary: `${button} click at ${data?.x ?? x},${data?.y ?? y}`
      };
    }
    if (action === "move") {
      if (!hasPoint) throw new ToolError("move needs x and y.");
      await psJson(`Add-Type -AssemblyName System.Windows.Forms; ${INPUT_TYPES}; [DockInput]::SetCursorPos(${x}, ${y}) | Out-Null; @{ ok = $true }`, {
        timeoutMs: 1e4
      });
      return { content: `Moved the cursor to (${x}, ${y}).`, summary: `Cursor \u2192 ${x},${y}` };
    }
    if (action === "scroll") {
      const notches = Math.max(-30, Math.min(30, Math.round(argNumber(args, "delta", { default: -3 }))));
      const data = await psJson(
        `Add-Type -AssemblyName System.Windows.Forms
${INPUT_TYPES}
if (${hasPoint ? `$true` : `$false`}) { [DockInput]::SetCursorPos(${x}, ${y}) | Out-Null; Start-Sleep -Milliseconds 60 }
[DockInput]::mouse_event(0x0800, 0, 0, ${notches * 120}, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 120
$p = [System.Windows.Forms.Cursor]::Position
@{ x = $p.X; y = $p.Y }`,
        { timeoutMs: 1e4 }
      );
      return { content: `Scrolled ${Math.abs(notches)} notch${Math.abs(notches) === 1 ? "" : "es"} ${notches > 0 ? "up" : "down"} at (${data?.x ?? 0}, ${data?.y ?? 0}).`, summary: `Scroll ${notches > 0 ? "up" : "down"}` };
    }
    if (action === "type") {
      const text = argString(args, "text");
      if (!text) throw new ToolError("type needs text.");
      if (text.length > 4e3) throw new ToolError("Text is too long to type at once (max 4000 chars).");
      await psJson(
        `Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.SendKeys]::SendWait(${psQuote(escapeSendKeys(text))})
Start-Sleep -Milliseconds 120
@{ typed = ${text.length} }`,
        { timeoutMs: 3e4 }
      );
      return { content: `Typed ${text.length} characters into the focused window.`, summary: `Typed ${text.length} chars` };
    }
    if (action === "key") {
      const keys = argString(args, "keys", { required: true });
      const spec = keySpec(keys);
      await psJson(
        `Add-Type -AssemblyName System.Windows.Forms
${INPUT_TYPES}
${spec.win ? "[DockInput]::keybd_event(0x5B, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 60" : ""}
[System.Windows.Forms.SendKeys]::SendWait(${psQuote(spec.send)})
Start-Sleep -Milliseconds 100
${spec.win ? "[DockInput]::keybd_event(0x5B, 0, 2, [UIntPtr]::Zero)" : ""}
@{ ok = $true }`,
        { timeoutMs: 15e3 }
      );
      return { content: `Pressed ${keys}.`, summary: `Key ${keys}` };
    }
    if (action === "windows") {
      const data = await psJson(
        `Get-Process | Where-Object { $_.MainWindowTitle -ne '' } | Select-Object Id, ProcessName, MainWindowTitle`,
        { timeoutMs: 15e3 }
      );
      const rows = (Array.isArray(data) ? data : [data]).filter((r) => r?.Id);
      if (!rows.length) return { content: "No visible windows found.", summary: "No windows" };
      return {
        content: rows.map((w) => `${String(w.Id).padStart(7)}  ${String(w.ProcessName).padEnd(22).slice(0, 22)}  ${oneLine(w.MainWindowTitle ?? "", 70)}`).join("\n"),
        summary: `${rows.length} open windows`
      };
    }
    if (action === "focus") {
      const pid = args.pid != null ? Math.floor(argNumber(args, "pid", { required: true })) : 0;
      const title = argString(args, "title");
      if (!pid && !title) throw new ToolError("focus needs a pid or title.");
      const target = pid ? String(pid) : title;
      const data = await psJson(
        `Add-Type -AssemblyName System.Windows.Forms
${INPUT_TYPES}
$shell = New-Object -ComObject WScript.Shell
$ok = $shell.AppActivate(${psQuote(target)})
if (-not $ok -and ${psQuote(title || "")} -ne '') {
  $proc = Get-Process | Where-Object { $_.MainWindowTitle -like ${psQuote(`*${title}*`)} } | Select-Object -First 1
  if ($proc) { $ok = $shell.AppActivate($proc.Id) }
}
Start-Sleep -Milliseconds 220
$h = [DockInput]::GetForegroundWindow()
$sb = New-Object System.Text.StringBuilder 1024
[DockInput]::GetWindowText($h, $sb, 1024) | Out-Null
$pidValue = 0
[DockInput]::GetWindowThreadProcessId($h, [ref]$pidValue) | Out-Null
@{ ok = [bool]$ok; title = $sb.ToString(); pid = $pidValue }`,
        { timeoutMs: 12e3 }
      );
      if (!data?.ok) throw new ToolError(`Could not focus "${title || pid}". Check the window title with action=windows.`);
      return { content: `Focused ${data.title ?? title} (PID ${data.pid ?? pid}).`, summary: `Focused ${oneLine(data.title ?? title, 40)}` };
    }
    if (action === "active") {
      const data = await psJson(
        `${INPUT_TYPES}
$h = [DockInput]::GetForegroundWindow()
$sb = New-Object System.Text.StringBuilder 1024
[DockInput]::GetWindowText($h, $sb, 1024) | Out-Null
$pidValue = 0
[DockInput]::GetWindowThreadProcessId($h, [ref]$pidValue) | Out-Null
@{ title = $sb.ToString(); pid = $pidValue }`,
        { timeoutMs: 1e4 }
      );
      return {
        content: `Active window: "${data?.title || "(untitled)"}" (PID ${data?.pid ?? "?"}).`,
        summary: oneLine(data?.title ?? "Active window", 50)
      };
    }
    if (action === "screen") {
      const data = await psJson(
        `Add-Type -AssemblyName System.Windows.Forms; $b = [System.Windows.Forms.SystemInformation]::VirtualScreen; @{ left = $b.Left; top = $b.Top; width = $b.Width; height = $b.Height }`,
        { timeoutMs: 1e4 }
      );
      return {
        content: `Screen: ${data?.width ?? "?"}\xD7${data?.height ?? "?"} at (${data?.left ?? 0}, ${data?.top ?? 0}).`,
        summary: `${data?.width ?? "?"}\xD7${data?.height ?? "?"}`
      };
    }
    throw new ToolError(`Unknown computer action "${action}".`);
  }
};

// src/server/tools/web.ts
import { load } from "cheerio";
var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 dock/0.1";
function cleanText(text) {
  return text.replace(/\r/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]+/g, "\n").replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}
function htmlToText(html, baseUrl) {
  const $ = load(html);
  const title = cleanText($("title").first().text());
  $("script, style, noscript, svg, iframe, canvas, template, form, nav, footer").remove();
  $("br").replaceWith("\n");
  $("p, div, section, article, header, h1, h2, h3, h4, h5, h6, li, tr, pre, blockquote").each((_, el) => {
    $(el).append("\n");
  });
  $("h1, h2, h3").each((_, el) => {
    const text2 = cleanText($(el).text());
    if (text2) $(el).prepend(`

## ${text2}
`);
  });
  let text = cleanText($("body").text());
  const links = [];
  $("a[href]").each((_, el) => {
    if (links.length >= 30) return;
    const label = cleanText($(el).text());
    const href = $(el).attr("href");
    if (!label || !href || href.startsWith("#") || href.startsWith("javascript:")) return;
    try {
      const abs = new URL(href, baseUrl).toString();
      if (!/^https?:/i.test(abs)) return;
      if (links.includes(`${label} \u2014 ${abs}`)) return;
      links.push(`${label} \u2014 ${abs}`);
    } catch {
    }
  });
  if (links.length) text += `

Links:
${links.map((l) => `- ${l}`).join("\n")}`;
  return { title, text };
}
async function fetchWithTimeout(url, signal, init = {}) {
  const combined = AbortSignal.any([signal, AbortSignal.timeout(25e3)]);
  return fetch(url, {
    ...init,
    redirect: "follow",
    signal: combined,
    headers: {
      "user-agent": UA,
      accept: "text/html,application/xhtml+xml,application/json;q=0.9,text/plain;q=0.8,*/*;q=0.5",
      "accept-language": "en-US,en;q=0.9",
      ...init.headers
    }
  });
}
var webFetch = {
  name: "web_fetch",
  description: "Fetch a URL and return readable text. Handles HTML, plain text and JSON. Use it to read docs, issues, or any page the user links.",
  risk: "low",
  parameters: {
    type: "object",
    properties: {
      url: { type: "string", description: "Absolute http(s) URL." },
      max_chars: { type: "number", description: "Max characters to return (default 16000, max 60000)." }
    },
    required: ["url"]
  },
  async run(args, ctx) {
    const input = argString(args, "url", { required: true }).trim();
    let url;
    try {
      url = new URL(input);
    } catch {
      throw new ToolError("That is not a valid URL.");
    }
    if (!/^https?:$/.test(url.protocol)) throw new ToolError("Only http and https URLs are supported.");
    const maxChars = Math.min(6e4, Math.max(1e3, Math.floor(argNumber(args, "max_chars", { default: 16e3 }))));
    let res;
    try {
      res = await fetchWithTimeout(url.toString(), ctx.signal);
    } catch (err) {
      throw new ToolError(`Could not fetch ${url.hostname}: ${err.message}`);
    }
    if (!res.ok) throw new ToolError(`HTTP ${res.status} ${res.statusText} for ${url.toString()}`);
    const type = (res.headers.get("content-type") || "").toLowerCase();
    const raw = await res.text();
    let title = "";
    let text = raw;
    if (type.includes("json")) {
      try {
        text = JSON.stringify(JSON.parse(raw), null, 2);
      } catch {
      }
    } else if (type.includes("html") || type.includes("xml") || /^\s*<(!doctype|html)/i.test(raw)) {
      const parsed = htmlToText(raw, url.toString());
      title = parsed.title;
      text = parsed.text;
    }
    text = cleanText(text);
    if (!text) text = "(the page returned no readable text)";
    const truncated = text.length > maxChars;
    return {
      content: `URL: ${url.toString()}${title ? `
Title: ${title}` : ""}

${truncate(text, maxChars)}`,
      summary: `${url.hostname} \xB7 ${Math.min(text.length, maxChars).toLocaleString()} chars`,
      truncated
    };
  }
};
var webSearch = {
  name: "web_search",
  description: "Search the web with DuckDuckGo and return titles, URLs and snippets. Use web_fetch to read a result.",
  risk: "low",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "Search query." },
      count: { type: "number", description: "Number of results (default 8, max 15)." }
    },
    required: ["query"]
  },
  async run(args, ctx) {
    const query = argString(args, "query", { required: true }).trim();
    if (!query) throw new ToolError("Search query is empty.");
    const count = Math.min(15, Math.max(1, Math.floor(argNumber(args, "count", { default: 8 }))));
    let res;
    try {
      res = await fetchWithTimeout(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, ctx.signal);
    } catch (err) {
      throw new ToolError(`Search failed: ${err.message}`);
    }
    if (!res.ok) throw new ToolError(`Search returned HTTP ${res.status}.`);
    const html = await res.text();
    const $ = load(html);
    const results = [];
    $(".result").each((_, el) => {
      if (results.length >= count) return;
      const link = $(el).find(".result__a").first();
      const title = cleanText(link.text());
      let href = link.attr("href") || "";
      try {
        const abs = new URL(href, "https://duckduckgo.com");
        const uddg = abs.searchParams.get("uddg");
        href = uddg ? decodeURIComponent(uddg) : abs.toString();
      } catch {
      }
      const snippet = cleanText($(el).find(".result__snippet").first().text());
      if (title && /^https?:/i.test(href)) results.push({ title, url: href, snippet });
    });
    if (!results.length) {
      return {
        content: `No results for "${query}". DuckDuckGo may be rate-limiting. Try a different query or fetch a known URL directly.`,
        summary: "No results"
      };
    }
    return {
      content: results.map((r, i) => `${i + 1}. ${r.title}
   ${r.url}${r.snippet ? `
   ${oneLine(r.snippet, 300)}` : ""}`).join("\n\n"),
      summary: `${results.length} results for "${oneLine(query, 40)}"`
    };
  }
};
var webTools = [webFetch, webSearch];

// src/server/tools/ui.ts
function parseTodos(value) {
  let list = value;
  if (typeof value === "string") {
    try {
      list = JSON.parse(value);
    } catch {
      throw new ToolError("todos must be an array of {content, status} objects.");
    }
  }
  if (!Array.isArray(list)) throw new ToolError("todos must be an array.");
  return list.slice(0, 60).map((item) => {
    if (typeof item === "string") return { content: item, status: "pending" };
    const obj = item;
    const content = String(obj.content ?? obj.title ?? obj.task ?? "").trim();
    const raw = String(obj.status ?? "pending").toLowerCase().replace(/\s+/g, "_");
    const status = raw === "completed" || raw === "done" ? "completed" : raw === "in_progress" || raw === "active" || raw === "doing" ? "in_progress" : "pending";
    return { content, status };
  }).filter((t) => t.content);
}
var updateTodos = {
  name: "update_todos",
  description: "Maintain a short plan for the current task. Pass the full list each time. Use for any task with 3+ steps; keep exactly one item in_progress, and mark items completed as you finish them.",
  risk: "low",
  parameters: {
    type: "object",
    properties: {
      todos: {
        type: "array",
        description: "The complete plan. Each item: {content, status: pending|in_progress|completed}.",
        items: {
          type: "object",
          properties: {
            content: { type: "string" },
            status: { type: "string", enum: ["pending", "in_progress", "completed"] }
          },
          required: ["content", "status"]
        }
      }
    },
    required: ["todos"]
  },
  async run(args, ctx) {
    const parsed = parseTodos(args.todos);
    if (!parsed.length) throw new ToolError("todos cannot be empty. To clear the plan, pass one completed item or just leave it.");
    const existing = ctx.session.todos;
    const todos = parsed.map((t, i) => {
      const match = existing.find((e) => e.content === t.content);
      return { id: match?.id ?? `todo_${Date.now().toString(36)}_${i}`, content: t.content, status: t.status };
    });
    await ctx.setTodos(todos);
    const done = todos.filter((t) => t.status === "completed").length;
    return {
      content: `Plan updated \u2014 ${done}/${todos.length} complete:
${todos.map((t) => `- [${t.status === "completed" ? "x" : t.status === "in_progress" ? ">" : " "}] ${t.content}`).join("\n")}`,
      summary: `${done}/${todos.length} steps done`
    };
  }
};
var askUser = {
  name: "ask_user",
  description: "Ask the user a question and wait for their answer. Use only when you are genuinely blocked or a choice matters (destructive action, ambiguous request, missing credential). Prefer sensible defaults and keep moving otherwise.",
  risk: "low",
  parameters: {
    type: "object",
    properties: {
      question: { type: "string", description: "The question to ask." },
      options: {
        type: "array",
        items: { type: "string" },
        description: "Optional suggested answers."
      },
      multiple: { type: "boolean", description: "Allow selecting more than one option." }
    },
    required: ["question"]
  },
  async run(args, ctx) {
    const question = argString(args, "question", { required: true });
    const options = Array.isArray(args.options) ? args.options.map((o) => String(o)).filter(Boolean).slice(0, 8) : void 0;
    const answer = await ctx.askUser({
      question,
      options,
      multiple: argBool(args, "multiple")
    });
    return { content: `The user answered: ${answer || "(no answer)"}`, summary: "Asked the user" };
  }
};
var uiTools = [updateTodos, askUser];

// src/server/tools/index.ts
var tools = [
  ...fsTools,
  shellTool,
  ...systemTools,
  computerTool,
  ...webTools,
  ...uiTools
];
var toolMap = new Map(tools.map((tool) => [tool.name, tool]));
function getTool(name) {
  return toolMap.get(name);
}
function providerToolSchemas() {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters
  }));
}

// src/server/policy.ts
import path7 from "node:path";
var REASONS = {
  run_shell: "Runs a PowerShell command with your user permissions.",
  computer: "Can move your mouse, click and type on your desktop.",
  screenshot: "Captures everything currently visible on your screen.",
  clipboard: "Can read or change your clipboard contents.",
  open_path: "Launches a program or opens a file on your PC.",
  kill_process: "Force-stops a running process.",
  delete_path: "Permanently deletes files from disk.",
  move_path: "Moves or renames files on disk.",
  write_file: "Writes a file.",
  edit_file: "Edits a file.",
  make_dir: "Creates a folder."
};
function writeTarget(args, workspace) {
  for (const key of ["path", "to", "from"]) {
    const value = args[key];
    if (typeof value === "string" && value.trim()) return resolveToolPath(value, workspace);
  }
  return void 0;
}
function assessTool(tool, args, config, session) {
  if (session.trusted) return { decision: "allow", reason: "Session is trusted." };
  if (config.alwaysAllow.includes(tool.name)) return { decision: "allow", reason: "Always allowed in settings." };
  if (tool.risk === "low") return { decision: "allow", reason: "Low risk." };
  if (tool.risk === "high") {
    return { decision: "ask", reason: REASONS[tool.name] ?? "This action can change your PC." };
  }
  if (["write_file", "edit_file", "make_dir"].includes(tool.name)) {
    const target = writeTarget(args, session.workspace);
    if (!target) return { decision: "ask", reason: "The target path is unclear." };
    if (isInside(session.workspace, target)) return { decision: "allow", reason: "Inside the workspace." };
    return {
      decision: "ask",
      reason: `Writes outside the workspace (${path7.dirname(target)}).`
    };
  }
  return { decision: "ask", reason: REASONS[tool.name] ?? "This action can change files on your PC." };
}

// src/server/providers/types.ts
var ProviderError = class extends Error {
  status;
  constructor(message, status) {
    super(message);
    this.name = "ProviderError";
    this.status = status;
  }
};
async function* sseData(body) {
  if (!body) return;
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index;
      while ((index = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, index).replace(/\r$/, "");
        buffer = buffer.slice(index + 1);
        if (line.startsWith("data:")) {
          const data = line.slice(5).trim();
          if (data) yield data;
        }
      }
    }
    const tail = buffer.trim();
    if (tail.startsWith("data:")) {
      const data = tail.slice(5).trim();
      if (data) yield data;
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
    }
  }
}
async function readError(res) {
  const text = await res.text().catch(() => "");
  try {
    const json = JSON.parse(text);
    if (typeof json.error === "string") return json.error;
    if (json.error?.message) return json.error.message;
    if (json.message) return json.message;
  } catch {
  }
  return text.slice(0, 800) || `${res.status} ${res.statusText}`;
}

// src/server/providers/openai.ts
function endpoint(baseUrl) {
  const base = baseUrl.trim().replace(/\/+$/, "");
  if (base.endsWith("/chat/completions")) return base;
  return `${base}/chat/completions`;
}
function toOpenAiMessages(messages) {
  const out = [];
  for (const message of messages) {
    if (message.role === "tool") {
      out.push({
        role: "tool",
        tool_call_id: message.toolCallId ?? "",
        content: message.content || (message.isError ? "Tool failed." : "")
      });
      continue;
    }
    if (message.role === "assistant") {
      const item = {
        role: "assistant",
        content: message.content || ""
      };
      if (message.toolCalls?.length) {
        item.tool_calls = message.toolCalls.map((call2) => ({
          id: call2.id,
          type: "function",
          function: { name: call2.name, arguments: JSON.stringify(call2.args ?? {}) }
        }));
      }
      out.push(item);
      continue;
    }
    out.push({ role: message.role, content: message.content });
  }
  return out;
}
async function openAiProvider(req) {
  const body = {
    model: req.config.model,
    messages: toOpenAiMessages(req.messages),
    stream: true,
    temperature: req.config.temperature
  };
  if (req.tools.length) {
    body.tools = req.tools.map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters
      }
    }));
  }
  const headers = {
    "content-type": "application/json",
    accept: "text/event-stream"
  };
  if (req.apiKey) headers.authorization = `Bearer ${req.apiKey}`;
  if (req.config.provider === "openrouter") {
    headers["http-referer"] = "https://github.com/dock-harness/dock";
    headers["x-title"] = "dock";
  }
  const doFetch = () => fetch(endpoint(req.config.baseUrl), {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: req.signal
  });
  let res = await doFetch();
  if (!res.ok) {
    const text2 = await readError(res);
    if (res.status === 400 && /temperature/i.test(text2) && "temperature" in body) {
      delete body.temperature;
      res = await doFetch();
      if (!res.ok) throw new ProviderError(await readError(res), res.status);
    } else {
      throw new ProviderError(text2, res.status);
    }
  }
  let text = "";
  let reasoning = "";
  let finishReason = "";
  const calls = /* @__PURE__ */ new Map();
  let usage;
  for await (const data of sseData(res.body)) {
    if (data === "[DONE]") break;
    let chunk;
    try {
      chunk = JSON.parse(data);
    } catch {
      continue;
    }
    if (chunk.error) {
      throw new ProviderError(
        typeof chunk.error === "string" ? chunk.error : chunk.error.message || "Provider stream error"
      );
    }
    if (chunk.usage) {
      usage = {
        input: Number(chunk.usage.prompt_tokens ?? chunk.usage.input_tokens ?? usage?.input ?? 0),
        output: Number(chunk.usage.completion_tokens ?? chunk.usage.output_tokens ?? usage?.output ?? 0)
      };
    }
    const choice = chunk.choices?.[0];
    if (!choice) continue;
    if (choice.finish_reason) finishReason = choice.finish_reason;
    const delta = choice.delta ?? choice.message ?? {};
    const piece = typeof delta.content === "string" ? delta.content : Array.isArray(delta.content) ? delta.content.map((part) => typeof part === "string" ? part : part?.text ?? "").join("") : "";
    if (piece) {
      text += piece;
      req.onDelta({ content: piece });
    }
    const think = typeof delta.reasoning_content === "string" ? delta.reasoning_content : typeof delta.reasoning === "string" ? delta.reasoning : "";
    if (think) {
      reasoning += think;
      req.onDelta({ reasoning: think });
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const index = Number(tc.index ?? 0);
        const existing = calls.get(index) ?? { id: "", name: "", args: "" };
        if (tc.id) existing.id = String(tc.id);
        if (tc.function?.name && !existing.name) existing.name = String(tc.function.name);
        const argChunk = tc.function?.arguments;
        if (typeof argChunk === "string") existing.args += argChunk;
        else if (argChunk && typeof argChunk === "object") existing.parsedArgs = argChunk;
        calls.set(index, existing);
      }
    }
  }
  const toolCalls = [...calls.entries()].sort((a, b) => a[0] - b[0]).filter(([, call2]) => call2.name).map(([, call2], i) => {
    let args = {};
    if (call2.parsedArgs && typeof call2.parsedArgs === "object") {
      args = call2.parsedArgs;
    } else if (call2.args.trim()) {
      try {
        const parsed = JSON.parse(call2.args);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) args = parsed;
      } catch {
        args = { _invalid_json: call2.args.slice(0, 500) };
      }
    }
    return { id: call2.id || `call_${Date.now()}_${i}`, name: call2.name, args };
  });
  return { text, reasoning: reasoning || void 0, toolCalls, usage, finishReason };
}

// src/server/providers/anthropic.ts
function endpoint2(baseUrl) {
  const base = baseUrl.trim().replace(/\/+$/, "");
  if (base.endsWith("/messages")) return base;
  if (base.endsWith("/v1")) return `${base}/messages`;
  return `${base}/v1/messages`;
}
function toAnthropicMessages(messages) {
  const system = [];
  const out = [];
  let toolResults = [];
  const flushTools = () => {
    if (!toolResults.length) return;
    const last = out[out.length - 1];
    if (last && last.role === "user" && last.content.every((b) => b.type === "tool_result")) {
      last.content.push(...toolResults);
    } else {
      out.push({ role: "user", content: toolResults });
    }
    toolResults = [];
  };
  for (const message of messages) {
    if (message.role === "system") {
      system.push(message.content);
      continue;
    }
    if (message.role === "tool") {
      toolResults.push({
        type: "tool_result",
        tool_use_id: message.toolCallId ?? "",
        content: message.content || (message.isError ? "Tool failed." : "(no output)"),
        ...message.isError ? { is_error: true } : {}
      });
      continue;
    }
    flushTools();
    if (message.role === "user") {
      out.push({ role: "user", content: [{ type: "text", text: message.content }] });
      continue;
    }
    const blocks = [];
    if (message.content.trim()) blocks.push({ type: "text", text: message.content });
    for (const call2 of message.toolCalls ?? []) {
      blocks.push({ type: "tool_use", id: call2.id, name: call2.name, input: call2.args ?? {} });
    }
    if (blocks.length) out.push({ role: "assistant", content: blocks });
  }
  flushTools();
  return { system: system.join("\n\n"), messages: out };
}
async function anthropicProvider(req) {
  const { system, messages } = toAnthropicMessages(req.messages);
  const body = {
    model: req.config.model,
    max_tokens: 8192,
    messages,
    stream: true,
    temperature: Math.min(1, Math.max(0, req.config.temperature))
  };
  if (system) body.system = system;
  if (req.tools.length) {
    body.tools = req.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.parameters
    }));
  }
  const res = await fetch(endpoint2(req.config.baseUrl), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "text/event-stream",
      "x-api-key": req.apiKey,
      "anthropic-version": "2023-06-01"
    },
    body: JSON.stringify(body),
    signal: req.signal
  });
  if (!res.ok) throw new ProviderError(await readError(res), res.status);
  let text = "";
  let reasoning = "";
  let finishReason = "";
  let usage;
  const calls = /* @__PURE__ */ new Map();
  for await (const data of sseData(res.body)) {
    let event;
    try {
      event = JSON.parse(data);
    } catch {
      continue;
    }
    switch (event.type) {
      case "message_start": {
        const u = event.message?.usage;
        if (u) usage = { input: Number(u.input_tokens ?? 0), output: Number(u.output_tokens ?? 0) };
        break;
      }
      case "content_block_start": {
        const index = Number(event.index ?? 0);
        const block = event.content_block ?? {};
        if (block.type === "text" && block.text) {
          text += block.text;
          req.onDelta({ content: block.text });
        } else if (block.type === "thinking" && block.thinking) {
          reasoning += block.thinking;
          req.onDelta({ reasoning: block.thinking });
        } else if (block.type === "tool_use") {
          calls.set(index, {
            id: String(block.id ?? ""),
            name: String(block.name ?? ""),
            json: "",
            input: block.input
          });
        }
        break;
      }
      case "content_block_delta": {
        const index = Number(event.index ?? 0);
        const delta = event.delta ?? {};
        if (delta.type === "text_delta" && delta.text) {
          text += delta.text;
          req.onDelta({ content: delta.text });
        } else if (delta.type === "thinking_delta" && delta.thinking) {
          reasoning += delta.thinking;
          req.onDelta({ reasoning: delta.thinking });
        } else if (delta.type === "input_json_delta") {
          const call2 = calls.get(index);
          if (call2) call2.json += String(delta.partial_json ?? "");
        }
        break;
      }
      case "message_delta": {
        if (event.delta?.stop_reason) finishReason = String(event.delta.stop_reason);
        if (event.usage) {
          usage = {
            input: usage?.input ?? 0,
            output: Number(event.usage.output_tokens ?? usage?.output ?? 0)
          };
        }
        break;
      }
      case "error": {
        throw new ProviderError(event.error?.message || "Anthropic stream error");
      }
      case "message_stop":
        break;
    }
  }
  const toolCalls = [...calls.entries()].sort((a, b) => a[0] - b[0]).filter(([, call2]) => call2.name).map(([, call2], i) => {
    let args = {};
    if (call2.json.trim()) {
      try {
        const parsed = JSON.parse(call2.json);
        if (parsed && typeof parsed === "object") args = parsed;
      } catch {
      }
    } else if (call2.input && typeof call2.input === "object") {
      args = call2.input;
    }
    return { id: call2.id || `call_${Date.now()}_${i}`, name: call2.name, args };
  });
  return { text, reasoning: reasoning || void 0, toolCalls, usage, finishReason };
}

// src/server/providers/demo.ts
function call(name, args, index) {
  return { id: `call_demo_${Date.now().toString(36)}_${index}`, name, args };
}
function planCall(todos, index) {
  return call(
    "update_todos",
    { todos: todos.map(({ content, status }) => ({ content, status })) },
    index
  );
}
function classify(user) {
  const text = user.toLowerCase();
  if (/screenshot|screen ?shot|capture.*(screen|display)|what.*(on my|see on).*screen|look at my (screen|desktop)/.test(text)) {
    return { call: call("screenshot", {}, 1), label: "Capture the screen", plan: "Take a screenshot" };
  }
  if (/system|cpu|memory|ram\b|specs?\b|machine|how.*(pc|computer).*(doing|going)|performance/.test(text)) {
    return { call: call("system_info", {}, 1), label: "Check the machine", plan: "Inspect system stats" };
  }
  if (/process|task manager|what.*running|memory hog/.test(text)) {
    return { call: call("list_processes", {}, 1), label: "Look at running processes", plan: "List top processes" };
  }
  if (/clipboard|copy|paste/.test(text)) {
    return { call: call("clipboard", { action: "get" }, 1), label: "Read the clipboard", plan: "Read the clipboard" };
  }
  if (/windows?\b|focus|switch.*app|open apps/.test(text)) {
    return { call: call("computer", { action: "windows" }, 1), label: "List open windows", plan: "List open windows" };
  }
  if (/notif|ping me|toast/.test(text)) {
    return {
      call: call("notify", { title: "dock", message: "This is a real Windows notification from dock." }, 1),
      label: "Send a notification",
      plan: "Send a test notification"
    };
  }
  if (/files?|folders?|workspace|directory|what.*in my/.test(text)) {
    return { call: call("list_dir", {}, 1), label: "Look at the workspace", plan: "List workspace files" };
  }
  if (/time|date/.test(text)) {
    return {
      call: call("run_shell", { command: "Get-Date -Format 'dddd, MMMM d yyyy HH:mm'" }, 1),
      label: "Check the clock",
      plan: "Run a PowerShell command"
    };
  }
  if (/plan|todo|steps/.test(text)) {
    return {
      call: planCall(
        [
          { id: "t1", content: "Inspect the workspace", status: "pending" },
          { id: "t2", content: "Make the change", status: "pending" },
          { id: "t3", content: "Verify and summarize", status: "pending" }
        ],
        1
      ),
      label: "Write a plan",
      plan: "Create a plan"
    };
  }
  return null;
}
function summarize(toolNames) {
  const names = new Set(toolNames);
  if (names.has("screenshot")) {
    return "That's your screen right now \u2014 the capture is in the card above. The demo engine can't see pixels, but a vision model connected in Settings could.";
  }
  if (names.has("system_info")) {
    return "That's the live state of your machine, pulled straight from Windows. Everything in this app runs locally.";
  }
  if (names.has("list_dir")) {
    return "That's the real contents of the workspace. File tools are sandboxed here \u2014 anything outside needs explicit approval or full access.";
  }
  if (names.has("list_processes")) {
    return "These are your actual processes, sorted by memory. Nothing left your PC to produce this.";
  }
  if (names.has("clipboard")) {
    return "That's what was on your clipboard. Clipboard access is approval-gated for a reason.";
  }
  if (names.has("computer")) {
    return "Those are your real windows. With a model connected, dock can focus one, click, and type into it.";
  }
  if (names.has("notify")) {
    return "You should have seen a Windows notification. That's a real OS-level side effect from a tool call.";
  }
  if (names.has("run_shell")) {
    return "The command ran through PowerShell with your user permissions. Risky tools like this always ask first.";
  }
  if (names.has("update_todos")) {
    return "I've put that plan in the sidebar. A real model uses it to stay on track across a long task.";
  }
  return "Done. Every tool call above really happened on your machine.";
}
var INTRO = `Hi \u2014 I'm **dock**, running in demo mode.

I can't reason like a real model yet, but everything else here is real: the tools, the sandbox, the approval prompts, the audit log. Try one of these:

- **take a screenshot**
- **what's my system doing?**
- **list my workspace**
- **show my open windows**
- **read my clipboard**
- **what time is it?**

When you're ready, open **Settings** and connect OpenAI, Anthropic, OpenRouter, Groq, or a local Ollama model. Then this becomes a full agent that can actually work on your PC.`;
async function demoProvider(req) {
  const last = req.messages[req.messages.length - 1];
  const user = [...req.messages].reverse().find((m) => m.role === "user")?.content ?? "";
  const toolMessages = req.messages.filter((m) => m.role === "tool");
  const toolNames = toolMessages.map((m) => m.name ?? "");
  let text = "";
  const toolCalls = [];
  if (last?.role === "tool") {
    const lastTool = last.name ?? "";
    if (lastTool === "update_todos" && toolMessages.length > 1) {
      text = summarize(toolNames);
    } else if (lastTool === "update_todos") {
      text = summarize(toolNames);
    } else {
      toolCalls.push(
        planCall(
          [
            { id: "d1", content: "Understand the request", status: "completed" },
            { id: "d2", content: "Run the tool", status: "completed" },
            { id: "d3", content: "Summarize the result", status: "completed" }
          ],
          toolCalls.length
        )
      );
      text = "";
    }
  } else {
    const intent = classify(user);
    if (intent) {
      toolCalls.push(
        planCall(
          [
            { id: "d1", content: "Understand the request", status: "completed" },
            { id: "d2", content: intent.plan, status: "in_progress" },
            { id: "d3", content: "Summarize the result", status: "pending" }
          ],
          toolCalls.length
        )
      );
      toolCalls.push(intent.call);
      text = `On it \u2014 ${intent.label.toLowerCase()}.`;
    } else {
      text = INTRO;
    }
  }
  const tokens = text.match(/\S+\s*/g) ?? [];
  for (const token of tokens) {
    if (req.signal.aborted) throw new DOMException("Aborted", "AbortError");
    req.onDelta({ content: token });
    await sleep(9);
  }
  const inputChars = req.messages.reduce((sum, m) => sum + m.content.length, 0);
  return {
    text,
    toolCalls,
    usage: { input: Math.ceil(inputChars / 4), output: Math.ceil(text.length / 4) },
    finishReason: toolCalls.length ? "tool_calls" : "stop"
  };
}

// src/server/providers/index.ts
async function streamChat(req) {
  const preset = PROVIDERS[req.config.provider];
  if (!preset) throw new ProviderError(`Unknown provider "${req.config.provider}".`);
  if (preset.kind === "demo") return demoProvider(req);
  if (preset.needsKey && !req.apiKey) {
    throw new ProviderError(
      `No API key for ${preset.label}. Open Settings and add one, or switch to a local provider.`
    );
  }
  if (preset.kind === "anthropic") return anthropicProvider(req);
  return openAiProvider(req);
}

// src/server/agent.ts
function isAbort(err) {
  return err instanceof Error && (err.name === "AbortError" || err.message === "This operation was aborted") || typeof DOMException !== "undefined" && err instanceof DOMException && err.name === "AbortError";
}
var AgentRunner = class {
  running = /* @__PURE__ */ new Map();
  deps;
  constructor(deps) {
    this.deps = deps;
  }
  isRunning(sessionId) {
    return this.running.has(sessionId);
  }
  stop(sessionId) {
    this.deps.approvals.cancelSession(sessionId);
    this.deps.questions.cancelSession(sessionId);
    this.running.get(sessionId)?.abort();
  }
  stopAll() {
    for (const sessionId of [...this.running.keys()]) this.stop(sessionId);
  }
  async start(session, text) {
    if (this.running.has(session.id)) throw new Error("This session is already running.");
    const controller = new AbortController();
    this.running.set(session.id, controller);
    const signal = controller.signal;
    try {
      const isFirst = !session.messages.some((m) => m.role === "user");
      const userMessage = {
        id: uid("msg"),
        role: "user",
        content: text,
        createdAt: Date.now()
      };
      session.messages.push(userMessage);
      if (isFirst || session.title === "New session") session.title = titleFromMessage(text);
      session.status = "running";
      session.error = void 0;
      await this.deps.store.save(session);
      this.emit(session.id, { type: "message.add", message: userMessage });
      this.emit(session.id, { type: "status", status: "running" });
      await this.loop(session, signal);
      if (!signal.aborted) session.status = "idle";
    } catch (err) {
      if (signal.aborted || isAbort(err)) {
        session.status = "idle";
        this.emit(session.id, { type: "toast", level: "info", message: "Stopped." });
      } else {
        session.status = "error";
        session.error = err.message || String(err);
        this.emit(session.id, { type: "status", status: "error", error: session.error });
        this.emit(session.id, { type: "toast", level: "error", message: session.error });
      }
    } finally {
      this.running.delete(session.id);
      if (session.status !== "error") session.status = "idle";
      try {
        await this.deps.store.save(session);
      } catch {
      }
      this.emit(session.id, { type: "status", status: session.status, error: session.error });
    }
  }
  async loop(session, signal) {
    const config = this.deps.config.get();
    for (let step = 0; step < config.maxSteps; step++) {
      if (signal.aborted) return;
      const messages = this.buildMessages(session, config);
      const assistant = {
        id: uid("msg"),
        role: "assistant",
        content: "",
        createdAt: Date.now(),
        model: config.model
      };
      session.messages.push(assistant);
      await this.deps.store.save(session);
      this.emit(session.id, { type: "message.add", message: assistant });
      const result = await streamChat({
        config,
        apiKey: this.deps.config.getApiKey(),
        messages,
        tools: providerToolSchemas(),
        signal,
        onDelta: (delta) => {
          if (delta.content) {
            assistant.content += delta.content;
            this.emit(session.id, {
              type: "message.delta",
              messageId: assistant.id,
              delta: delta.content
            });
          }
          if (delta.reasoning) {
            assistant.reasoning = (assistant.reasoning ?? "") + delta.reasoning;
            this.emit(session.id, {
              type: "message.delta",
              messageId: assistant.id,
              delta: delta.reasoning,
              field: "reasoning"
            });
          }
        }
      });
      assistant.content = result.text;
      if (result.reasoning) assistant.reasoning = result.reasoning;
      if (result.toolCalls.length) assistant.toolCalls = result.toolCalls;
      if (result.usage) {
        session.usage.input += result.usage.input || 0;
        session.usage.output += result.usage.output || 0;
        this.emit(session.id, { type: "usage", input: session.usage.input, output: session.usage.output });
      }
      await this.deps.store.save(session);
      this.emit(session.id, { type: "message.update", message: assistant });
      if (!result.toolCalls.length) return;
      for (const call2 of result.toolCalls) {
        if (signal.aborted) return;
        await this.executeTool(session, call2, signal);
      }
    }
    const note = {
      id: uid("msg"),
      role: "assistant",
      content: `_I stopped after ${config.maxSteps} steps. Ask me to continue if you want me to keep going._`,
      createdAt: Date.now(),
      model: config.model
    };
    session.messages.push(note);
    await this.deps.store.save(session);
    this.emit(session.id, { type: "message.add", message: note });
    this.emit(session.id, {
      type: "toast",
      level: "warn",
      message: `Step limit reached (${config.maxSteps}).`
    });
  }
  async executeTool(session, call2, signal) {
    const config = this.deps.config.get();
    const message = toolMessage({ toolCallId: call2.id, name: call2.name, args: call2.args });
    session.messages.push(message);
    await this.deps.store.save(session);
    this.emit(session.id, { type: "message.add", message });
    const tool = getTool(call2.name);
    const started = Date.now();
    if (!tool) {
      message.status = "error";
      message.content = `Unknown tool "${call2.name}".`;
      message.meta = { summary: "Unknown tool", durationMs: 0 };
      await this.finishTool(session, message);
      return;
    }
    const assessment = assessTool(tool, call2.args, config, session);
    if (assessment.decision === "ask") {
      const pending = this.deps.approvals.create(
        session.id,
        tool.name,
        call2.args,
        tool.risk,
        assessment.reason
      );
      this.emit(session.id, { type: "approval.request", approval: pending.request });
      this.deps.audit.append({
        sessionId: session.id,
        tool: tool.name,
        args: call2.args,
        outcome: "approval",
        detail: assessment.reason
      });
      const choice = await pending.decision;
      this.emit(session.id, {
        type: "approval.resolved",
        id: pending.request.id,
        decision: choice
      });
      if (choice === "always") {
        await this.deps.config.allowTool(tool.name);
        this.emit(session.id, {
          type: "toast",
          level: "info",
          message: `Always allowing ${tool.name}. You can change this in Settings.`
        });
      }
      if (choice !== "allow" && choice !== "always") {
        message.status = "denied";
        message.content = `The user denied this action. (${assessment.reason}) Do not retry it without asking the user.`;
        message.meta = { summary: "Denied by user", durationMs: Date.now() - started };
        this.deps.audit.append({
          sessionId: session.id,
          tool: tool.name,
          args: call2.args,
          outcome: "denied",
          detail: assessment.reason
        });
        await this.finishTool(session, message);
        return;
      }
    }
    if (signal.aborted) {
      message.status = "error";
      message.content = message.content || "Stopped by the user.";
      message.meta = { summary: "Stopped", durationMs: Date.now() - started };
      await this.finishTool(session, message);
      return;
    }
    const ctx = {
      session,
      config,
      workspace: session.workspace,
      dataDir: this.deps.config.dataDir,
      artifactsDir: this.deps.config.artifactsDir,
      signal,
      call: call2,
      onOutput: (chunk) => {
        if (message.content.length >= 3e4) return;
        message.content += chunk;
        this.emit(session.id, {
          type: "message.delta",
          messageId: message.id,
          delta: chunk
        });
      },
      setTodos: async (todos) => {
        session.todos = todos;
        await this.deps.store.save(session);
        this.emit(session.id, { type: "todos", todos });
      },
      askUser: async (options) => {
        const pending = this.deps.questions.create(
          session.id,
          options.question,
          options.options,
          Boolean(options.multiple)
        );
        this.emit(session.id, { type: "question.request", question: pending.request });
        const answer = await pending.decision;
        this.emit(session.id, { type: "question.resolved", id: pending.request.id });
        return answer;
      }
    };
    try {
      const result = await tool.run(call2.args, ctx);
      const content = result.content || "(no output)";
      const truncated = content.length > 3e4;
      message.content = truncated ? truncate(content, 3e4) : content;
      message.status = result.isError ? "error" : "ok";
      message.meta = {
        summary: result.summary,
        diff: result.diff ? truncate(result.diff, 2e4) : void 0,
        image: result.image,
        durationMs: Date.now() - started,
        exitCode: result.exitCode,
        truncated: truncated || result.truncated
      };
      this.deps.audit.append({
        sessionId: session.id,
        tool: tool.name,
        args: call2.args,
        outcome: result.isError ? "error" : "ok",
        detail: result.summary,
        durationMs: Date.now() - started
      });
    } catch (err) {
      const aborted = signal.aborted || isAbort(err);
      message.status = "error";
      message.content = aborted ? message.content || "Stopped by the user." : `Error: ${err.message || String(err)}`;
      message.meta = {
        summary: aborted ? "Stopped" : "Failed",
        durationMs: Date.now() - started
      };
      this.deps.audit.append({
        sessionId: session.id,
        tool: tool.name,
        args: call2.args,
        outcome: "error",
        detail: err.message,
        durationMs: Date.now() - started
      });
    }
    await this.finishTool(session, message);
  }
  async finishTool(session, message) {
    await this.deps.store.save(session);
    this.emit(session.id, { type: "message.update", message });
  }
  buildMessages(session, config) {
    const messages = [
      { role: "system", content: systemPrompt(session, config) }
    ];
    for (const message of session.messages) {
      if (message.role === "user") {
        messages.push({ role: "user", content: message.content });
      } else if (message.role === "assistant") {
        if (!message.content.trim() && !message.toolCalls?.length) continue;
        messages.push({
          role: "assistant",
          content: message.content,
          toolCalls: message.toolCalls
        });
      } else if (message.role === "tool") {
        messages.push({
          role: "tool",
          content: message.content || "(no output)",
          toolCallId: message.toolCallId,
          name: message.name,
          isError: message.status === "error" || message.status === "denied"
        });
      }
    }
    return trimHistory(messages);
  }
  emit(sessionId, event) {
    this.deps.hub.emit(sessionId, event);
  }
};
function systemPrompt(session, config) {
  const date = (/* @__PURE__ */ new Date()).toLocaleString("en-US", { dateStyle: "full", timeStyle: "short" });
  return `You are dock, an AI agent running locally on the user's Windows PC. You can read and write files, run PowerShell, browse the web, and control the desktop \u2014 as the user, with their permission.

Environment
- OS: ${os4.type()} ${os4.release()} (${os4.version()})
- User: ${os4.userInfo().username} on ${os4.hostname()}
- Workspace: ${session.workspace}
- Sandbox: ${config.sandbox ? "ON \u2014 file tools are limited to the workspace; paths outside need full access" : "OFF \u2014 file tools can reach the whole PC"}
- Shell: Windows PowerShell 5.1 (powershell.exe). Use PowerShell syntax, never bash. Quote paths with spaces.
- Date: ${date}
- The user sees every tool call and must approve risky ones (shell, desktop control, screenshots, clipboard, deletes).

How to work
1. Be direct. Do the work, then explain briefly. Don't narrate every step.
2. Inspect before you change. Read a file before editing it. Prefer edit_file for small changes and write_file for new files or full rewrites.
3. For tasks with 3+ steps, call update_todos and keep exactly one item in_progress. Mark items done as you go.
4. Verify. Run the tests, build, or command that proves it works. Re-read changed files. Never claim success without evidence.
5. If a tool fails, read the error and adapt. Don't repeat the same failing call.
6. Ask the user with ask_user only when genuinely blocked or when a choice has real consequences.
7. Never invent tool results or claim an action you did not take.
8. For questions about the machine (screen, windows, processes, clipboard, files), use the tools instead of guessing. Take a screenshot before clicking.
9. Use web_search/web_fetch for current information and cite the URLs.
10. Respect the sandbox. If a path is blocked, explain and ask the user to enable full access; never try to bypass it.
11. Destructive actions need clear intent. Never delete broadly, and never touch system folders.
12. Don't expose internal reasoning; keep the final answer tight and useful.

Style: GitHub-flavored Markdown. Short paragraphs. Use code blocks for commands and code. End with what changed and anything the user should verify.`;
}
function trimHistory(messages, budget = 18e4) {
  const size = (list) => list.reduce((sum, m) => sum + m.content.length + 200, 0);
  if (size(messages) <= budget) return messages;
  let copy = messages.map(
    (m) => m.role === "tool" && m.content.length > 8e3 ? { ...m, content: `${m.content.slice(0, 8e3)}
\u2026 (trimmed for context)` } : m
  );
  while (size(copy) > budget) {
    const firstUser = copy.findIndex((m, i) => i > 0 && m.role === "user");
    if (firstUser < 0) break;
    const nextUser = copy.findIndex((m, i) => i > firstUser && m.role === "user");
    if (nextUser < 0) break;
    copy.splice(firstUser, nextUser - firstUser);
  }
  if (size(copy) > budget) {
    copy = copy.map(
      (m) => m.role === "tool" && m.content.length > 2e3 ? { ...m, content: `${m.content.slice(0, 2e3)}
\u2026 (trimmed for context)` } : m
    );
  }
  return copy;
}

// src/server/index.ts
var wrap = (fn) => (req, res, next) => {
  fn(req, res).catch(next);
};
function param(req, name) {
  const value = req.params[name];
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}
function isLoopback(host) {
  return host === "127.0.0.1" || host === "localhost" || host === "::1";
}
async function startServer(options = {}) {
  let host = options.host || process.env.DOCK_HOST || "127.0.0.1";
  if (!isLoopback(host) && process.env.DOCK_ALLOW_REMOTE !== "1") {
    console.warn(
      `[dock] Refusing to expose the agent on ${host} without DOCK_ALLOW_REMOTE=1. Binding to 127.0.0.1 instead.`
    );
    host = "127.0.0.1";
  }
  const port = Number(options.port ?? process.env.DOCK_PORT ?? 4317) || 4317;
  const config = new ConfigStore(options.dataDir);
  await config.load();
  if (options.workspace) {
    await config.save({ workspace: options.workspace });
  }
  const store = new SessionStore(config.sessionsDir);
  await store.init();
  const audit = new AuditLog(config.auditFile);
  const approvals = new ApprovalBroker();
  const questions = new QuestionBroker();
  const hub = new EventHub();
  const agent = new AgentRunner({ store, config, audit, approvals, questions, hub });
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "4mb" }));
  app.use("/api", (req, res, next) => {
    if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return next();
    if (req.get("x-dock-client") !== "1") {
      return res.status(403).json({ error: "Missing x-dock-client header." });
    }
    const origin = req.get("origin");
    if (origin) {
      try {
        const url2 = new URL(origin);
        const allowed = url2.host === req.get("host") || url2.hostname === "localhost" || url2.hostname === "127.0.0.1";
        if (!allowed) return res.status(403).json({ error: "Cross-origin request blocked." });
      } catch {
        return res.status(403).json({ error: "Invalid origin." });
      }
    }
    next();
  });
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, version: VERSION, name: "dock" });
  });
  app.get(
    "/api/bootstrap",
    wrap(async (_req, res) => {
      res.json({
        config: config.public(),
        sessions: store.list(),
        system: await systemSnapshot(config.get().workspace),
        approvals: approvals.list(),
        questions: questions.list()
      });
    })
  );
  app.get("/api/config", (_req, res) => {
    res.json({ config: config.public() });
  });
  app.put(
    "/api/config",
    wrap(async (req, res) => {
      const body = req.body ?? {};
      const patch = { ...body };
      if (body.clearKey === true) patch.apiKey = null;
      delete patch.clearKey;
      const publicConfig = await config.save(patch);
      audit.append({ tool: "config", outcome: "config", detail: "Settings updated" });
      res.json({ config: publicConfig });
    })
  );
  app.post(
    "/api/models",
    wrap(async (req, res) => {
      const provider = req.body?.provider ?? config.get().provider;
      const preset = PROVIDERS[provider];
      if (!preset) throw new Error("Unknown provider.");
      if (preset.kind === "demo") {
        return res.json({ models: [{ id: "demo", name: "Demo engine" }] });
      }
      const saved = config.get();
      const baseUrl = String(req.body?.baseUrl ?? (provider === saved.provider ? saved.baseUrl : preset.baseUrl)).replace(/\/+$/, "");
      if (!baseUrl) throw new Error("Enter a base URL first.");
      const typedKey = typeof req.body?.apiKey === "string" ? req.body.apiKey.trim() : "";
      const apiKey = typedKey || config.getApiKey(provider);
      if (preset.needsKey && !apiKey) throw new Error(`Add an API key for ${preset.label} first.`);
      const headers = { accept: "application/json" };
      let url2;
      if (preset.kind === "anthropic") {
        url2 = baseUrl.endsWith("/v1") ? `${baseUrl}/models` : `${baseUrl}/v1/models`;
        headers["x-api-key"] = apiKey;
        headers["anthropic-version"] = "2023-06-01";
      } else {
        url2 = baseUrl.endsWith("/models") ? baseUrl : `${baseUrl}/models`;
        if (apiKey) headers.authorization = `Bearer ${apiKey}`;
      }
      let response;
      try {
        response = await fetch(url2, { headers, signal: AbortSignal.timeout(2e4) });
      } catch (err) {
        throw new Error(`Could not reach ${url2}: ${err.message}`);
      }
      if (!response.ok) throw new Error(await readError(response));
      const json = await response.json().catch(() => ({}));
      const list = json.data ?? json.models ?? [];
      const models = list.map((m) => ({ id: String(m.id ?? ""), name: m.name })).filter((m) => m.id).sort((a, b) => a.id.localeCompare(b.id));
      res.json({ models });
    })
  );
  app.get("/api/sessions", (_req, res) => {
    res.json({ sessions: store.list() });
  });
  app.get("/api/pending", (_req, res) => {
    res.json({
      approvals: approvals.list(),
      questions: questions.list(),
      sessions: store.list()
    });
  });
  app.post(
    "/api/sessions",
    wrap(async (req, res) => {
      const requested = typeof req.body?.workspace === "string" ? req.body.workspace.trim() : "";
      const workspace = requested ? path8.resolve(expandHome(requested)) : config.get().workspace;
      const stat = await fsp.stat(workspace).catch(() => null);
      if (stat && !stat.isDirectory()) throw new Error("The workspace path is a file, not a folder.");
      await ensureDir(workspace);
      const session = await store.create(workspace);
      res.status(201).json({ session });
    })
  );
  app.get(
    "/api/sessions/:id",
    wrap(async (req, res) => {
      const session = await store.get(param(req, "id"));
      res.json({ session });
    })
  );
  app.patch(
    "/api/sessions/:id",
    wrap(async (req, res) => {
      const session = await store.get(param(req, "id"));
      const patch = {};
      if (typeof req.body?.title === "string") patch.title = req.body.title.trim().slice(0, 120) || "New session";
      if (typeof req.body?.trusted === "boolean") patch.trusted = req.body.trusted;
      if (typeof req.body?.workspace === "string" && req.body.workspace.trim()) {
        if (agent.isRunning(session.id)) throw new Error("Stop the current run before changing the workspace.");
        const workspace = path8.resolve(expandHome(req.body.workspace.trim()));
        const stat = await fsp.stat(workspace).catch(() => null);
        if (stat && !stat.isDirectory()) throw new Error("That path is a file, not a folder.");
        await ensureDir(workspace);
        patch.workspace = workspace;
      }
      const updated = await store.update(session.id, patch);
      res.json({ session: updated });
    })
  );
  app.delete(
    "/api/sessions/:id",
    wrap(async (req, res) => {
      agent.stop(param(req, "id"));
      approvals.cancelSession(param(req, "id"));
      questions.cancelSession(param(req, "id"));
      await store.remove(param(req, "id"));
      res.status(204).end();
    })
  );
  app.post(
    "/api/sessions/:id/messages",
    wrap(async (req, res) => {
      const content = typeof req.body?.content === "string" ? req.body.content : "";
      if (!content.trim()) throw new Error("Message is empty.");
      if (content.length > 2e5) throw new Error("Message is too long.");
      const session = await store.get(param(req, "id"));
      if (agent.isRunning(session.id)) {
        return res.status(409).json({ error: "This session is already running. Stop it first." });
      }
      res.status(202).json({ ok: true });
      void agent.start(session, content).catch((err) => {
        console.error("[dock] agent error", err);
      });
    })
  );
  app.post(
    "/api/sessions/:id/stop",
    wrap(async (req, res) => {
      const session = await store.get(param(req, "id"));
      agent.stop(session.id);
      res.json({ ok: true });
    })
  );
  app.get(
    "/api/sessions/:id/events",
    wrap(async (req, res) => {
      const session = await store.get(param(req, "id"));
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no"
      });
      res.flushHeaders?.();
      res.socket?.setNoDelay?.(true);
      const send = (event) => {
        res.write(`data: ${JSON.stringify(event)}

`);
      };
      send({ type: "hello", session });
      for (const approval of approvals.list()) {
        if (approval.sessionId === session.id) send({ type: "approval.request", approval });
      }
      for (const question of questions.list()) {
        if (question.sessionId === session.id) send({ type: "question.request", question });
      }
      const unsubscribe = hub.subscribe(session.id, send);
      const ping = setInterval(() => {
        try {
          res.write(": ping\n\n");
        } catch {
        }
      }, 2e4);
      ping.unref?.();
      req.on("close", () => {
        clearInterval(ping);
        unsubscribe();
      });
    })
  );
  app.post(
    "/api/approvals/:id",
    wrap(async (req, res) => {
      const decision = req.body?.decision;
      if (decision !== "allow" && decision !== "always" && decision !== "deny") {
        throw new Error("decision must be allow, always or deny.");
      }
      const request = approvals.resolve(param(req, "id"), decision);
      if (!request) return res.status(404).json({ error: "That approval has expired." });
      res.json({ ok: true });
    })
  );
  app.post(
    "/api/questions/:id",
    wrap(async (req, res) => {
      const answer = typeof req.body?.answer === "string" ? req.body.answer : "";
      const request = questions.answer(param(req, "id"), answer);
      if (!request) return res.status(404).json({ error: "That question has expired." });
      res.json({ ok: true });
    })
  );
  app.get(
    "/api/audit",
    wrap(async (req, res) => {
      const limit = Math.min(300, Math.max(1, Number(req.query.limit) || 100));
      res.json({ entries: await audit.read(limit) });
    })
  );
  app.get(
    "/api/system",
    wrap(async (_req, res) => {
      res.json({ system: await systemSnapshot(config.get().workspace) });
    })
  );
  app.post(
    "/api/open-workspace",
    wrap(async (_req, res) => {
      const workspace = config.get().workspace;
      if (isWindows) {
        spawn3("explorer.exe", [workspace], { detached: true, stdio: "ignore", windowsHide: true }).unref();
      } else {
        spawn3(isWindows ? "explorer" : process.platform === "darwin" ? "open" : "xdg-open", [workspace], {
          detached: true,
          stdio: "ignore"
        }).unref();
      }
      res.json({ ok: true });
    })
  );
  app.get(
    "/api/artifacts/:name",
    wrap(async (req, res) => {
      const name = param(req, "name");
      if (!/^[A-Za-z0-9_.-]+$/.test(name)) throw new Error("Invalid artifact name.");
      const file = path8.join(config.artifactsDir, name);
      if (!isInside(config.artifactsDir, file)) throw new Error("Invalid artifact path.");
      if (!fs8.existsSync(file)) return res.status(404).json({ error: "Artifact not found." });
      res.setHeader("cache-control", "public, max-age=31536000, immutable");
      res.sendFile(file);
    })
  );
  const webDir = findWebDir();
  if (webDir) {
    app.use(express.static(webDir, { index: false, maxAge: "1h" }));
    app.use((req, res, next) => {
      if (req.method !== "GET" || req.path.startsWith("/api")) return next();
      if (!req.accepts("html")) return next();
      res.sendFile(path8.join(webDir, "index.html"));
    });
  } else {
    app.get("/", (_req, res) => {
      res.status(200).type("html").send(
        `<!doctype html><html><body style="font-family:system-ui;background:#0b0c0f;color:#e7e8ec;padding:40px">
          <h1>dock</h1><p>The API is running, but the web UI is not built yet.</p>
          <p>Run <code>npm run build</code> and restart, or use <code>npm run dev</code> and open the Vite URL.</p>
          </body></html>`
      );
    });
  }
  app.use((req, res) => {
    if (req.path.startsWith("/api")) return res.status(404).json({ error: "Not found." });
    res.status(404).send("Not found.");
  });
  app.use((err, _req, res, _next) => {
    const message = err?.message || "Something went wrong.";
    console.error("[dock]", message);
    if (res.headersSent) return;
    res.status(400).json({ error: message });
  });
  const listening = await listen(app, port, host);
  const actualHost = isLoopback(host) ? "localhost" : host;
  const url = `http://${actualHost}:${listening.port}`;
  return {
    url,
    port: listening.port,
    host,
    config,
    close: async () => {
      agent.stopAll();
      await new Promise((resolve) => {
        listening.server.close(() => resolve());
        listening.server.closeAllConnections?.();
        setTimeout(resolve, 1500);
      });
    }
  };
}
function findWebDir() {
  const here = path8.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path8.resolve(here, "../web"),
    path8.resolve(here, "../../dist/web"),
    path8.resolve(process.cwd(), "dist/web")
  ];
  for (const dir of candidates) {
    if (fs8.existsSync(path8.join(dir, "index.html")) && fs8.existsSync(path8.join(dir, "assets"))) {
      return dir;
    }
  }
  return void 0;
}
function listen(app, port, host) {
  return new Promise((resolve, reject) => {
    let attempt = 0;
    const tryPort = (candidate) => {
      const server = app.listen(candidate, host);
      server.once("listening", () => resolve({ server, port: candidate }));
      server.once("error", (err) => {
        if (err.code === "EADDRINUSE" && attempt < 12) {
          attempt++;
          tryPort(candidate + 1);
        } else {
          reject(err);
        }
      });
    };
    tryPort(port);
  });
}
function openBrowser(url) {
  try {
    if (isWindows) {
      spawn3("cmd.exe", ["/c", "start", "", url], { detached: true, stdio: "ignore", windowsHide: true }).unref();
    } else if (process.platform === "darwin") {
      spawn3("open", [url], { detached: true, stdio: "ignore" }).unref();
    } else {
      spawn3("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
    }
  } catch {
  }
}
function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const [key, inline] = arg.slice(2).split("=");
    if (inline !== void 0) out[key] = inline;
    else if (argv[i + 1] && !argv[i + 1].startsWith("--")) out[key] = argv[++i];
    else out[key] = true;
  }
  return out;
}
async function runCli(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.help) {
    console.log(`dock ${VERSION} \u2014 a local AI harness for your PC

Usage: dock [options]

Options:
  --port <n>          Port to listen on (default 4317)
  --host <host>       Bind address (default 127.0.0.1)
  --workspace <dir>   Workspace folder
  --data-dir <dir>    Where sessions/config live (default ~/.dock)
  --no-open           Don't open the browser
  --dev               Dev mode (no browser, expects Vite on :5173)
  --version           Print version
  --help              Show this help

Environment:
  DOCK_HOME, DOCK_WORKSPACE, DOCK_PORT, DOCK_HOST, DOCK_API_KEY
  DOCK_ALLOW_REMOTE=1 to bind beyond localhost (not recommended)`);
    return;
  }
  if (args.version) {
    console.log(VERSION);
    return;
  }
  const dev = Boolean(args.dev) || process.env.DOCK_DEV === "1";
  const running = await startServer({
    port: Number(args.port || process.env.DOCK_PORT || 4317),
    host: String(args.host || process.env.DOCK_HOST || "127.0.0.1"),
    dataDir: args["data-dir"] ? String(args["data-dir"]) : void 0,
    workspace: args.workspace ? String(args.workspace) : void 0
  });
  const cfg = running.config.get();
  const preset = PROVIDERS[cfg.provider];
  console.log("");
  console.log(`  dock ${VERSION}  \xB7  local agent harness`);
  console.log(`  ${running.url}${dev ? "   (UI: http://localhost:5173)" : ""}`);
  console.log(`  workspace  ${cfg.workspace}`);
  console.log(`  model      ${preset.label} / ${cfg.model || "(not set)"}`);
  console.log(`  data       ${running.config.dataDir}`);
  console.log(`  sandbox    ${cfg.sandbox ? "on" : "off"}`);
  console.log("");
  console.log("  Ctrl+C to stop.");
  console.log("");
  if (!dev && !args["no-open"] && process.env.DOCK_NO_OPEN !== "1") openBrowser(running.url);
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    console.log("\n  stopping dock\u2026");
    await running.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
var isMain = process.argv[1] != null && path8.resolve(process.argv[1]) === path8.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  runCli().catch((err) => {
    console.error("[dock] failed to start:", err);
    process.exit(1);
  });
}
export {
  runCli,
  startServer
};
//# sourceMappingURL=index.mjs.map

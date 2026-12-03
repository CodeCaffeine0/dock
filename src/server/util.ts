import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

export const isWindows = process.platform === "win32";

export function uid(prefix = "id"): string {
  return `${prefix}_${crypto.randomBytes(9).toString("hex")}`;
}

export async function ensureDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
}

export async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}

export async function writeJsonAtomic(file: string, value: unknown): Promise<void> {
  await ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(value, null, 2), "utf8");
  await fs.rename(tmp, file);
}

export function expandHome(input: string): string {
  let out = input.trim();
  if (out === "~") out = os.homedir();
  else if (out.startsWith("~/") || out.startsWith("~\\")) out = path.join(os.homedir(), out.slice(2));
  out = out.replace(/%([^%]+)%/g, (m, name: string) => process.env[name] ?? m);
  return out;
}

export function formatBytes(n: number): string {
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

export function truncate(text: string, max: number, note = "\n… (truncated)"): string {
  if (text.length <= max) return text;
  return text.slice(0, Math.max(0, max - note.length)) + note;
}

export function oneLine(text: string, max = 120): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

export function isInside(parent: string, child: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/** Resolve a path the model gave us against the workspace. */
export function resolveToolPath(input: string, workspace: string): string {
  if (!input || typeof input !== "string") return workspace;
  let p = expandHome(input);
  if (!path.isAbsolute(p)) p = path.resolve(workspace, p);
  return path.normalize(p);
}

/** realpath the nearest existing ancestor so junctions/symlinks can't escape the sandbox. */
export async function realpathNearest(p: string): Promise<string> {
  let current = path.resolve(p);
  const rest: string[] = [];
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

export class PathBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PathBlockedError";
  }
}

export async function assertPathAllowed(
  target: string,
  opts: { workspace: string; dataDir: string; sandbox: boolean },
): Promise<void> {
  const realTarget = await realpathNearest(target);
  const realData = await realpathNearest(opts.dataDir);
  if (isInside(realData, realTarget)) {
    throw new PathBlockedError("dock's private data folder is off-limits to tools.");
  }
  if (opts.sandbox) {
    const realWorkspace = await realpathNearest(opts.workspace);
    if (!isInside(realWorkspace, realTarget)) {
      throw new PathBlockedError(
        `That path is outside the sandbox (${opts.workspace}). Enable full PC access in Settings, or change the workspace.`,
      );
    }
  }
}

export function lineDiff(before: string, after: string, context = 3): string {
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
  const out: string[] = [`@@ line ${start + 1} @@`];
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

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const m = Math.floor(ms / 60_000);
  const s = Math.round((ms % 60_000) / 1000);
  return `${m}m ${s}s`;
}

export interface PsResult {
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  aborted: boolean;
}

const PS_PREAMBLE = `$ProgressPreference = 'SilentlyContinue'
$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
`;

export interface PsOptions {
  cwd?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  onOutput?: (chunk: string, stream: "stdout" | "stderr") => void;
  maxBytes?: number;
  /** When false, stdout+stderr are combined in arrival order. Defaults to true. */
  separateStreams?: boolean;
}

export function killTree(child: ChildProcess): void {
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
    } catch {}
  }
}

export function runPowerShell(script: string, opts: PsOptions = {}): Promise<PsResult> {
  return new Promise((resolve) => {
    const encoded = Buffer.from(PS_PREAMBLE + script, "utf16le").toString("base64");
    const child = spawn(
      "powershell.exe",
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
      {
        cwd: opts.cwd,
        windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: "utf-8", NO_COLOR: "1" },
      },
    );
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let aborted = false;
    const max = opts.maxBytes ?? 2_000_000;
    let finished = false;

    const finish = (code: number) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      resolve({ code, stdout, stderr, timedOut, aborted });
    };

    const append = (which: "stdout" | "stderr", chunk: Buffer) => {
      const text = chunk.toString("utf8");
      if (which === "stdout") {
        if (stdout.length < max) stdout += text;
      } else if (stderr.length < max) stderr += text;
      opts.onOutput?.(text, which);
    };

    child.stdout?.on("data", (b: Buffer) => append("stdout", b));
    child.stderr?.on("data", (b: Buffer) => append("stderr", b));

    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, Math.max(1000, opts.timeoutMs ?? 120_000));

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

/** Run a PowerShell snippet and parse the JSON object it returns. */
export async function psJson<T = unknown>(
  script: string,
  opts: Omit<PsOptions, "onOutput"> = {},
): Promise<T> {
  const wrapped = `try {
  $dockResult = & {
${script}
  }
  @{ ok = $true; data = $dockResult } | ConvertTo-Json -Depth 12 -Compress
} catch {
  @{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Depth 6 -Compress
}`;
  const result = await runPowerShell(wrapped, { ...opts, timeoutMs: opts.timeoutMs ?? 30_000 });
  const lines = result.stdout.trim().split(/\r?\n/).filter(Boolean);
  const last = lines[lines.length - 1] ?? "";
  let parsed: { ok?: boolean; data?: T; error?: string } | undefined;
  try {
    parsed = JSON.parse(last);
  } catch {
    throw new Error(
      oneLine(result.stderr || result.stdout || `PowerShell exited with code ${result.code}`, 400),
    );
  }
  if (!parsed || parsed.ok === false) {
    throw new Error(parsed?.error || result.stderr || "PowerShell command failed");
  }
  return parsed.data as T;
}

/** Encode a script that prints one JSON value, for tools that need raw JSON output. */
export function psJsonScript(body: string): string {
  return `$ProgressPreference = 'SilentlyContinue'
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
try {
${body}
} catch {
  @{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Depth 8 -Compress
}`;
}

export function safeJsonParse<T>(text: string): T | undefined {
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export function tailLines(text: string, count: number): string[] {
  const lines = text.split(/\r?\n/);
  return lines.slice(Math.max(0, lines.length - count));
}

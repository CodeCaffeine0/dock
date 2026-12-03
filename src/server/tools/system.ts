import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import type { ToolDefinition } from "./types.js";
import { ToolError, argNumber, argString } from "./types.js";
import {
  assertPathAllowed,
  formatBytes,
  isWindows,
  oneLine,
  psJson,
  psQuote,
  resolveToolPath,
} from "../util.js";
import { systemSnapshot } from "../system.js";

function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return [d ? `${d}d` : "", h ? `${h}h` : "", `${m}m`].filter(Boolean).join(" ");
}

const systemInfo: ToolDefinition = {
  name: "system_info",
  description:
    "Get a snapshot of this PC: OS, host, CPU load, memory, disks, uptime and the current workspace. Use it before answering questions about the machine.",
  risk: "low",
  parameters: { type: "object", properties: {} },
  async run(_args, ctx) {
    const s = await systemSnapshot(ctx.workspace);
    const memPct = Math.round((s.memory.used / s.memory.total) * 100);
    const disks = s.disks
      .map((d) => `${d.name} ${formatBytes(d.free)} free of ${formatBytes(d.total)} (${Math.round((d.free / d.total) * 100)}% free)`)
      .join("\n  ");
    const content = `OS: ${s.platform} — ${s.release}
Host: ${s.hostname} · user: ${s.user}
CPU: ${s.cpu.model} · ${s.cpu.cores} cores · ${s.cpu.percent}% used
Memory: ${formatBytes(s.memory.used)} used of ${formatBytes(s.memory.total)} (${memPct}%)
Uptime: ${formatUptime(s.uptime)}
Workspace: ${ctx.workspace}
Sandbox: ${ctx.config.sandbox ? "on (file tools limited to workspace)" : "off (full PC access)"}
Disks:
  ${disks || "unavailable"}`;
    return { content, summary: `${s.cpu.percent}% CPU · ${memPct}% memory` };
  },
};

const listProcesses: ToolDefinition = {
  name: "list_processes",
  description: "List the processes using the most memory, with PID, CPU time and window title.",
  risk: "low",
  parameters: {
    type: "object",
    properties: {
      limit: { type: "number", description: "How many processes to show (default 25, max 60)." },
    },
  },
  async run(args) {
    const limit = Math.min(60, Math.max(1, Math.floor(argNumber(args, "limit", { default: 25 }))));
    const data = await psJson<
      | { Name?: string; Id?: number; MemoryMB?: number; CpuSec?: number; MainWindowTitle?: string }
      | { Name?: string; Id?: number; MemoryMB?: number; CpuSec?: number; MainWindowTitle?: string }[]
    >(
      `Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First ${limit} Name, Id, @{n='MemoryMB';e={[math]::Round($_.WorkingSet64/1MB,1)}}, @{n='CpuSec';e={if ($_.CPU) {[math]::Round($_.CPU,1)} else {0}}}, MainWindowTitle`,
      { timeoutMs: 15000 },
    );
    const rows = Array.isArray(data) ? data : [data];
    const text = rows
      .filter((r) => r && r.Name)
      .map(
        (r) =>
          `${String(r.Id).padStart(6)}  ${String(r.Name).padEnd(26).slice(0, 26)} ${String(r.MemoryMB ?? 0).padStart(8)} MB  ${String(r.CpuSec ?? 0).padStart(8)}s  ${oneLine(r.MainWindowTitle ?? "", 48)}`,
      )
      .join("\n");
    return {
      content: `PID     NAME                       MEMORY    CPU     WINDOW\n${text}`,
      summary: `Top ${rows.length} processes`,
    };
  },
};

const PROTECTED = new Set([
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
  "memory compression",
]);

const killProcess: ToolDefinition = {
  name: "kill_process",
  description: "Force-stop a process by PID. System-critical processes are refused. Use list_processes first.",
  risk: "high",
  parameters: {
    type: "object",
    properties: { pid: { type: "number", description: "Process ID to stop." } },
    required: ["pid"],
  },
  async run(args) {
    const pid = Math.floor(argNumber(args, "pid", { required: true }));
    if (pid <= 0) throw new ToolError("Invalid PID.");
    const info = await psJson<{ Name?: string; MainWindowTitle?: string }>(
      `Get-Process -Id ${pid} | Select-Object Name, MainWindowTitle`,
      { timeoutMs: 8000 },
    ).catch(() => ({ Name: "" } as { Name?: string; MainWindowTitle?: string }));
    const name = (info?.Name ?? "").toLowerCase();
    if (PROTECTED.has(name)) throw new ToolError(`Refusing to kill ${info?.Name} (PID ${pid}) — it is critical to Windows.`);
    await psJson(`Stop-Process -Id ${pid} -Force -ErrorAction Stop; @{ stopped = ${pid} }`, { timeoutMs: 10000 });
    return {
      content: `Stopped ${info?.Name || "process"} (PID ${pid})${info?.MainWindowTitle ? ` — "${info.MainWindowTitle}"` : ""}.`,
      summary: `Killed ${info?.Name || pid}`,
    };
  },
};

const openPath: ToolDefinition = {
  name: "open_path",
  description:
    "Open a file, folder, application or URL with the default Windows handler. Use for showing the user something or launching an app.",
  risk: "high",
  parameters: {
    type: "object",
    properties: {
      target: { type: "string", description: "Path, app name, or URL to open." },
      args: { type: "string", description: "Optional arguments passed to the app." },
    },
    required: ["target"],
  },
  async run(args, ctx) {
    const target = argString(args, "target", { required: true }).trim();
    if (!target) throw new ToolError("Nothing to open.");
    const isUrl = /^https?:\/\//i.test(target);
    const extra = argString(args, "args");
    let command: string;
    if (isUrl) {
      command = `Start-Process -FilePath ${psQuote(target)}`;
    } else {
      const resolved = resolveToolPath(target, ctx.workspace);
      const exists = await fs.stat(resolved).then(() => true).catch(() => false);
      if (exists) {
        await assertPathAllowed(resolved, {
          workspace: ctx.workspace,
          dataDir: ctx.dataDir,
          sandbox: ctx.config.sandbox,
        });
        command = extra
          ? `Start-Process -FilePath ${psQuote(resolved)} -ArgumentList ${psQuote(extra)}`
          : `Start-Process -FilePath ${psQuote(resolved)}`;
      } else if (!target.includes("\\") && !target.includes("/")) {
        command = extra
          ? `Start-Process -FilePath ${psQuote(target)} -ArgumentList ${psQuote(extra)}`
          : `Start-Process -FilePath ${psQuote(target)}`;
      } else {
        throw new ToolError(`Path not found: ${resolved}`);
      }
    }
    await psJson(`${command}; @{ opened = ${psQuote(target)} }`, { timeoutMs: 15000 });
    return { content: `Opened ${target}${extra ? ` ${extra}` : ""}.`, summary: `Opened ${oneLine(target, 60)}` };
  },
};

const clipboard: ToolDefinition = {
  name: "clipboard",
  description: "Read or write the Windows clipboard. Reading may expose sensitive text, so it needs approval.",
  risk: "high",
  parameters: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["get", "set"], description: "get or set." },
      text: { type: "string", description: "Text to put on the clipboard when action=set." },
    },
    required: ["action"],
  },
  async run(args) {
    const action = argString(args, "action", { required: true }).toLowerCase();
    if (action === "get") {
      const text = await psJson<string | null>(`Get-Clipboard -Raw -ErrorAction Stop`, { timeoutMs: 8000 });
      if (text == null) return { content: "(clipboard is empty)", summary: "Clipboard empty" };
      const content = String(text);
      return {
        content: content.length > 20_000 ? `${content.slice(0, 20_000)}\n… (truncated)` : content || "(clipboard is empty)",
        summary: `${content.length} chars on clipboard`,
        truncated: content.length > 20_000,
      };
    }
    if (action === "set") {
      const text = typeof args.text === "string" ? args.text : "";
      if (!text) throw new ToolError('clipboard set requires "text".');
      const b64 = Buffer.from(text, "utf8").toString("base64");
      const data = await psJson<{ length?: number }>(
        `$text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String(${psQuote(b64)})); Set-Clipboard -Value $text; @{ length = $text.Length }`,
        { timeoutMs: 8000 },
      );
      return { content: `Copied ${data?.length ?? text.length} characters to the clipboard.`, summary: "Clipboard updated" };
    }
    throw new ToolError('action must be "get" or "set".');
  },
};

const screenshot: ToolDefinition = {
  name: "screenshot",
  description:
    "Capture the user's screen and show it in the conversation. Use this when the user asks what is on screen or before clicking somewhere.",
  risk: "high",
  parameters: { type: "object", properties: {} },
  async run(_args, ctx) {
    if (!isWindows) throw new ToolError("Screenshots are only implemented on Windows right now.");
    const file = path.join(ctx.artifactsDir, `shot_${Date.now()}.png`);
    await fs.mkdir(ctx.artifactsDir, { recursive: true });
    const data = await psJson<{ width?: number; height?: number; file?: string }>(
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
      { timeoutMs: 20000 },
    );
    const name = path.basename(file);
    const url = `/api/artifacts/${name}`;
    return {
      content: `Captured the screen (${data?.width ?? "?"}×${data?.height ?? "?"}) and saved it as ${name}.\n\n![screenshot](${url})`,
      summary: `Screenshot ${data?.width ?? "?"}×${data?.height ?? "?"}`,
      image: url,
    };
  },
};

const notify: ToolDefinition = {
  name: "notify",
  description: "Show a Windows notification balloon in the tray. Useful to tell the user something finished.",
  risk: "low",
  parameters: {
    type: "object",
    properties: {
      title: { type: "string", description: "Notification title." },
      message: { type: "string", description: "Notification body." },
    },
    required: ["title", "message"],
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
    const child = spawn(
      "powershell.exe",
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
      { windowsHide: true, detached: true, stdio: "ignore" },
    );
    child.unref();
    return { content: `Notification sent: ${title} — ${message}`, summary: `Notified: ${oneLine(title, 40)}` };
  },
};

export const systemTools: ToolDefinition[] = [
  systemInfo,
  listProcesses,
  killProcess,
  openPath,
  clipboard,
  screenshot,
  notify,
];

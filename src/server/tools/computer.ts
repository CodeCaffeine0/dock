import type { ToolDefinition } from "./types.js";
import { ToolError, argNumber, argString } from "./types.js";
import { oneLine, psJson, psQuote } from "../util.js";

const INPUT_TYPES = `Add-Type @'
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

function escapeSendKeys(text: string): string {
  let out = "";
  for (const ch of text) {
    if (ch === "\n") out += "{ENTER}";
    else if (ch === "\r") continue;
    else if (ch === "\t") out += "{TAB}";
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

function keySpec(keys: string): { send: string; win: boolean } {
  const parts = keys
    .toLowerCase()
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);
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
  const named: Record<string, string> = {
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
    printscreen: "{PRTSC}",
  };
  const keyOut = named[key] ?? (/^f([1-9]|1[0-2])$/.test(key) ? `{${key.toUpperCase()}}` : key.length === 1 ? key : `{${key.toUpperCase()}}`);
  return { send: mods + keyOut, win };
}

export const computerTool: ToolDefinition = {
  name: "computer",
  description:
    "Control the desktop as the user: move or click the mouse, scroll, type text, press keys, list or focus windows, and read the active window. Coordinates are absolute screen pixels. Take a screenshot first to locate things. The target window must be focused before typing.",
  risk: "high",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["click", "move", "scroll", "type", "key", "windows", "focus", "active", "screen"],
        description: "What to do.",
      },
      x: { type: "number", description: "Screen X coordinate." },
      y: { type: "number", description: "Screen Y coordinate." },
      button: { type: "string", enum: ["left", "right", "middle"], description: "Mouse button (default left)." },
      clicks: { type: "number", description: "Click count 1–3 (default 1)." },
      delta: { type: "number", description: "Scroll notches; positive is up (default -3)." },
      text: { type: "string", description: "Text to type for action=type." },
      keys: { type: "string", description: 'Key or combo for action=key, e.g. "ctrl+s", "alt+tab", "enter".' },
      pid: { type: "number", description: "Process ID for action=focus." },
      title: { type: "string", description: "Window title (or part of it) for action=focus." },
    },
    required: ["action"],
  },
  async run(args) {
    const action = argString(args, "action", { required: true }).toLowerCase();
    const hasPoint = args.x != null && args.y != null;
    const x = Math.round(argNumber(args, "x", { default: -1, min: -1, max: 100000 }));
    const y = Math.round(argNumber(args, "y", { default: -1, min: -1, max: 100000 }));

    if (action === "click") {
      const button = argString(args, "button", { default: "left" }).toLowerCase();
      const clicks = Math.min(3, Math.max(1, Math.round(argNumber(args, "clicks", { default: 1 }))));
      const [down, up] =
        button === "right" ? [0x08, 0x10] : button === "middle" ? [0x20, 0x40] : [0x02, 0x04];
      const data = await psJson<{ x: number; y: number }>(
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
        { timeoutMs: 15000 },
      );
      return {
        content: `${button} click ×${clicks} at (${data?.x ?? x}, ${data?.y ?? y}).`,
        summary: `${button} click at ${data?.x ?? x},${data?.y ?? y}`,
      };
    }

    if (action === "move") {
      if (!hasPoint) throw new ToolError("move needs x and y.");
      await psJson(`Add-Type -AssemblyName System.Windows.Forms; ${INPUT_TYPES}; [DockInput]::SetCursorPos(${x}, ${y}) | Out-Null; @{ ok = $true }`, {
        timeoutMs: 10000,
      });
      return { content: `Moved the cursor to (${x}, ${y}).`, summary: `Cursor → ${x},${y}` };
    }

    if (action === "scroll") {
      const notches = Math.max(-30, Math.min(30, Math.round(argNumber(args, "delta", { default: -3 }))));
      const data = await psJson<{ x: number; y: number }>(
        `Add-Type -AssemblyName System.Windows.Forms
${INPUT_TYPES}
if (${hasPoint ? `$true` : `$false`}) { [DockInput]::SetCursorPos(${x}, ${y}) | Out-Null; Start-Sleep -Milliseconds 60 }
[DockInput]::mouse_event(0x0800, 0, 0, ${notches * 120}, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 120
$p = [System.Windows.Forms.Cursor]::Position
@{ x = $p.X; y = $p.Y }`,
        { timeoutMs: 10000 },
      );
      return { content: `Scrolled ${Math.abs(notches)} notch${Math.abs(notches) === 1 ? "" : "es"} ${notches > 0 ? "up" : "down"} at (${data?.x ?? 0}, ${data?.y ?? 0}).`, summary: `Scroll ${notches > 0 ? "up" : "down"}` };
    }

    if (action === "type") {
      const text = argString(args, "text");
      if (!text) throw new ToolError("type needs text.");
      if (text.length > 4000) throw new ToolError("Text is too long to type at once (max 4000 chars).");
      await psJson(
        `Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.SendKeys]::SendWait(${psQuote(escapeSendKeys(text))})
Start-Sleep -Milliseconds 120
@{ typed = ${text.length} }`,
        { timeoutMs: 30000 },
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
        { timeoutMs: 15000 },
      );
      return { content: `Pressed ${keys}.`, summary: `Key ${keys}` };
    }

    if (action === "windows") {
      const data = await psJson<
        { Id?: number; ProcessName?: string; MainWindowTitle?: string }[] | { Id?: number; ProcessName?: string; MainWindowTitle?: string }
      >(
        `Get-Process | Where-Object { $_.MainWindowTitle -ne '' } | Select-Object Id, ProcessName, MainWindowTitle`,
        { timeoutMs: 15000 },
      );
      const rows = (Array.isArray(data) ? data : [data]).filter((r) => r?.Id);
      if (!rows.length) return { content: "No visible windows found.", summary: "No windows" };
      return {
        content: rows
          .map((w) => `${String(w.Id).padStart(7)}  ${String(w.ProcessName).padEnd(22).slice(0, 22)}  ${oneLine(w.MainWindowTitle ?? "", 70)}`)
          .join("\n"),
        summary: `${rows.length} open windows`,
      };
    }

    if (action === "focus") {
      const pid = args.pid != null ? Math.floor(argNumber(args, "pid", { required: true })) : 0;
      const title = argString(args, "title");
      if (!pid && !title) throw new ToolError("focus needs a pid or title.");
      const target = pid ? String(pid) : title;
      const data = await psJson<{ ok?: boolean; title?: string; pid?: number }>(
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
        { timeoutMs: 12000 },
      );
      if (!data?.ok) throw new ToolError(`Could not focus "${title || pid}". Check the window title with action=windows.`);
      return { content: `Focused ${data.title ?? title} (PID ${data.pid ?? pid}).`, summary: `Focused ${oneLine(data.title ?? title, 40)}` };
    }

    if (action === "active") {
      const data = await psJson<{ title?: string; pid?: number }>(
        `${INPUT_TYPES}
$h = [DockInput]::GetForegroundWindow()
$sb = New-Object System.Text.StringBuilder 1024
[DockInput]::GetWindowText($h, $sb, 1024) | Out-Null
$pidValue = 0
[DockInput]::GetWindowThreadProcessId($h, [ref]$pidValue) | Out-Null
@{ title = $sb.ToString(); pid = $pidValue }`,
        { timeoutMs: 10000 },
      );
      return {
        content: `Active window: "${data?.title || "(untitled)"}" (PID ${data?.pid ?? "?"}).`,
        summary: oneLine(data?.title ?? "Active window", 50),
      };
    }

    if (action === "screen") {
      const data = await psJson<{ left?: number; top?: number; width?: number; height?: number }>(
        `Add-Type -AssemblyName System.Windows.Forms; $b = [System.Windows.Forms.SystemInformation]::VirtualScreen; @{ left = $b.Left; top = $b.Top; width = $b.Width; height = $b.Height }`,
        { timeoutMs: 10000 },
      );
      return {
        content: `Screen: ${data?.width ?? "?"}×${data?.height ?? "?"} at (${data?.left ?? 0}, ${data?.top ?? 0}).`,
        summary: `${data?.width ?? "?"}×${data?.height ?? "?"}`,
      };
    }

    throw new ToolError(`Unknown computer action "${action}".`);
  },
};

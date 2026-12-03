import fs from "node:fs/promises";
import type { ToolDefinition } from "./types.js";
import { ToolError, argNumber, argString } from "./types.js";
import {
  isInside,
  oneLine,
  realpathNearest,
  resolveToolPath,
  runPowerShell,
  truncate,
} from "../util.js";

function stripAnsi(text: string): string {
  return text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/\u001b\][^\u0007]*\u0007/g, "");
}

export const shellTool: ToolDefinition = {
  name: "run_shell",
  description:
    "Run a PowerShell command on the user's PC. Streams output. Use for builds, tests, git, package managers, and anything the file tools cannot do. Prefer absolute paths and quote paths with spaces. Commands run in the workspace by default.",
  risk: "high",
  parameters: {
    type: "object",
    properties: {
      command: { type: "string", description: "PowerShell command to run." },
      cwd: { type: "string", description: "Working directory (default: workspace root)." },
      timeout_ms: { type: "number", description: "Timeout in milliseconds (default 120000, max 600000)." },
    },
    required: ["command"],
  },
  async run(args, ctx) {
    const command = argString(args, "command", { required: true });
    if (!command.trim()) throw new ToolError("Command is empty.");
    const cwdInput = argString(args, "cwd", { default: ctx.workspace });
    const cwd = resolveToolPath(cwdInput, ctx.workspace);
    const cwdStat = await fs.stat(cwd).catch(() => null);
    if (!cwdStat || !cwdStat.isDirectory()) throw new ToolError(`Working directory not found: ${cwd}`);
    if (ctx.config.sandbox) {
      const [realCwd, realWorkspace] = await Promise.all([realpathNearest(cwd), realpathNearest(ctx.workspace)]);
      if (!isInside(realWorkspace, realCwd)) {
        throw new ToolError(
          `That working directory is outside the sandbox. Enable full PC access in Settings or stay inside ${ctx.workspace}.`,
        );
      }
    }
    const timeoutMs = Math.min(600_000, Math.max(1000, argNumber(args, "timeout_ms", { default: 120_000 })));
    const script = `${command}
$dockExit = 0
if ($null -ne $LASTEXITCODE) { $dockExit = [int]$LASTEXITCODE } elseif (-not $?) { $dockExit = 1 }
exit $dockExit`;

    const result = await runPowerShell(script, {
      cwd,
      timeoutMs,
      signal: ctx.signal,
      onOutput: (chunk) => ctx.onOutput(stripAnsi(chunk)),
    });

    const stdout = stripAnsi(result.stdout);
    const stderr = stripAnsi(result.stderr);
    let content = [stdout.trimEnd(), stderr.trim() ? `[stderr]\n${stderr.trimEnd()}` : ""]
      .filter(Boolean)
      .join("\n\n");
    if (result.aborted) content = `${content}\n\nStopped by the user.`.trim();
    else if (result.timedOut) content = `${content}\n\nTimed out after ${timeoutMs}ms; the process tree was killed.`.trim();
    if (!content) content = "(no output)";
    if (result.code !== 0 && !result.aborted) content += `\n\nExit code: ${result.code}`;

    const truncated = content.length > 60_000;
    return {
      content: truncate(content, 60_000),
      summary: oneLine(command, 90),
      exitCode: result.code,
      truncated,
      isError: result.code !== 0 || result.timedOut || result.aborted,
    };
  },
};

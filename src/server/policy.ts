import path from "node:path";
import type { Session } from "../shared/types.js";
import type { StoredConfig } from "./config.js";
import type { ToolDefinition } from "./tools/types.js";
import { isInside, resolveToolPath } from "./util.js";

export interface Assessment {
  decision: "allow" | "ask";
  reason: string;
}

const REASONS: Record<string, string> = {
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
  make_dir: "Creates a folder.",
};

function writeTarget(args: Record<string, unknown>, workspace: string): string | undefined {
  for (const key of ["path", "to", "from"]) {
    const value = args[key];
    if (typeof value === "string" && value.trim()) return resolveToolPath(value, workspace);
  }
  return undefined;
}

export function assessTool(
  tool: ToolDefinition,
  args: Record<string, unknown>,
  config: StoredConfig,
  session: Session,
): Assessment {
  if (session.trusted) return { decision: "allow", reason: "Session is trusted." };
  if (config.alwaysAllow.includes(tool.name)) return { decision: "allow", reason: "Always allowed in settings." };
  if (tool.risk === "low") return { decision: "allow", reason: "Low risk." };

  if (tool.risk === "high") {
    return { decision: "ask", reason: REASONS[tool.name] ?? "This action can change your PC." };
  }

  // medium: writes are fine inside the workspace, but ask before touching anything outside it.
  if (["write_file", "edit_file", "make_dir"].includes(tool.name)) {
    const target = writeTarget(args, session.workspace);
    if (!target) return { decision: "ask", reason: "The target path is unclear." };
    if (isInside(session.workspace, target)) return { decision: "allow", reason: "Inside the workspace." };
    return {
      decision: "ask",
      reason: `Writes outside the workspace (${path.dirname(target)}).`,
    };
  }

  return { decision: "ask", reason: REASONS[tool.name] ?? "This action can change files on your PC." };
}

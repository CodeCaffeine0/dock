import { PROVIDERS, type ProviderId, type Session, type SessionSummary } from "../shared/types";

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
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

export function formatNumber(n: number): string {
  return new Intl.NumberFormat("en-US").format(n);
}

export function formatDuration(ms?: number): string {
  if (!ms || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const m = Math.floor(ms / 60_000);
  const s = Math.round((ms % 60_000) / 1000);
  return `${m}m ${s}s`;
}

export function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}

export function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 45_000) return "just now";
  if (diff < 3_600_000) return `${Math.max(1, Math.round(diff / 60_000))}m ago`;
  if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)}h ago`;
  if (diff < 172_800_000) return "yesterday";
  if (diff < 604_800_000) return `${Math.round(diff / 86_400_000)}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function clockTime(ts: number): string {
  return new Date(ts).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

export function shortPath(path: string, segments = 2): string {
  if (!path) return "";
  const parts = path.split(/[\\/]/).filter(Boolean);
  if (parts.length <= segments) return path;
  const joined = parts.slice(-segments).join("\\");
  return path.startsWith("/") ? `…/${parts.slice(-segments).join("/")}` : `…\\${joined}`;
}

export function toSummary(session: Session): SessionSummary {
  return {
    id: session.id,
    title: session.title,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    status: session.status,
    workspace: session.workspace,
    messageCount: session.messages.length,
    trusted: session.trusted,
  };
}

export function providerLabel(id: ProviderId): string {
  return PROVIDERS[id]?.label ?? id;
}

export function modelLabel(provider: ProviderId, model: string): string {
  if (provider === "demo") return "Demo engine";
  const short = model.includes("/") ? model.split("/").pop()! : model;
  return short || providerLabel(provider);
}

const TOOL_LABELS: Record<string, string> = {
  read_file: "Read file",
  write_file: "Write file",
  edit_file: "Edit file",
  list_dir: "List folder",
  glob: "Find files",
  grep: "Search files",
  make_dir: "Create folder",
  move_path: "Move",
  delete_path: "Delete",
  run_shell: "PowerShell",
  system_info: "System info",
  list_processes: "Processes",
  kill_process: "Stop process",
  open_path: "Open",
  clipboard: "Clipboard",
  screenshot: "Screenshot",
  computer: "Desktop control",
  notify: "Notification",
  web_fetch: "Fetch page",
  web_search: "Web search",
  update_todos: "Update plan",
  ask_user: "Ask user",
};

export function toolLabel(name?: string): string {
  if (!name) return "Tool";
  return TOOL_LABELS[name] ?? name.replace(/_/g, " ");
}

export function argsPreview(args?: Record<string, unknown>): string {
  if (!args) return "";
  const value =
    args.command ??
    args.path ??
    args.url ??
    args.query ??
    args.target ??
    args.question ??
    args.pattern ??
    args.title ??
    args.action;
  if (typeof value === "string") return value;
  const entries = Object.entries(args);
  if (!entries.length) return "";
  return entries
    .slice(0, 3)
    .map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`)
    .join(" · ");
}

export function relativeGroup(ts: number): "Today" | "Yesterday" | "Earlier" {
  const now = new Date();
  const date = new Date(ts);
  if (date.toDateString() === now.toDateString()) return "Today";
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return "Earlier";
}

export function riskLabel(risk: string): string {
  if (risk === "high") return "High risk";
  if (risk === "medium") return "Medium risk";
  return "Low risk";
}

export function copyText(text: string): Promise<void> {
  return navigator.clipboard.writeText(text);
}

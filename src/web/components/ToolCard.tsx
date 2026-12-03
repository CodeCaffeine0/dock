import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  AppWindow,
  ArrowRight,
  Bell,
  Camera,
  Check,
  ChevronDown,
  Clipboard,
  Copy,
  Cpu,
  FileCode2,
  FileText,
  Folder,
  FolderOpen,
  Gauge,
  Globe,
  ListTodo,
  Loader2,
  MessageSquare,
  MousePointer2,
  Search,
  Terminal,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import type { ChatMessage } from "../../shared/types";
import { argsPreview, cx, formatDuration, toolLabel } from "../lib";

const ICONS: Record<string, LucideIcon> = {
  run_shell: Terminal,
  read_file: FileText,
  write_file: FileCode2,
  edit_file: FileCode2,
  list_dir: Folder,
  glob: Search,
  grep: Search,
  make_dir: Folder,
  move_path: ArrowRight,
  delete_path: Trash2,
  system_info: Cpu,
  list_processes: Gauge,
  kill_process: X,
  open_path: FolderOpen,
  clipboard: Clipboard,
  screenshot: Camera,
  computer: MousePointer2,
  notify: Bell,
  web_fetch: Globe,
  web_search: Search,
  update_todos: ListTodo,
  ask_user: MessageSquare,
  default: AppWindow,
};

function ArgsView({ args }: { args?: Record<string, unknown> }) {
  if (!args) return null;
  if (Array.isArray(args.todos)) {
    return (
      <div className="tool-section">
        <div className="tool-section-label">Plan</div>
        <div className="tool-plan">
          {(args.todos as { content?: string; status?: string }[]).map((todo, index) => (
            <div key={index} className={cx("tool-plan-row", `todo-${todo.status ?? "pending"}`)}>
              <span className="tool-plan-check">
                {todo.status === "completed" ? "✓" : todo.status === "in_progress" ? "›" : "○"}
              </span>
              <span>{String(todo.content ?? "")}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }
  const command = typeof args.command === "string" ? args.command : null;
  if (command) {
    return (
      <div className="tool-section">
        <div className="tool-section-label">Command</div>
        <pre className="tool-command">
          <span className="prompt">$</span> {command}
        </pre>
      </div>
    );
  }
  const entries = Object.entries(args);
  if (!entries.length) return null;
  return (
    <div className="tool-section">
      <div className="tool-section-label">Request</div>
      <pre className="tool-args-json">{JSON.stringify(args, null, 2)}</pre>
    </div>
  );
}

export function ToolCard({ message }: { message: ChatMessage }) {
  const status = message.status ?? "ok";
  const hasDiff = Boolean(message.meta?.diff);
  const hasImage = Boolean(message.meta?.image);
  const [open, setOpen] = useState(
    status === "running" || status === "error" || status === "denied" || hasDiff || hasImage,
  );
  const autoOpen = useRef(open);
  const [copied, setCopied] = useState(false);
  const Icon = ICONS[message.name ?? ""] ?? ICONS.default;
  const duration = formatDuration(message.meta?.durationMs);

  useEffect(() => {
    if (status === "running" || status === "error") {
      setOpen(true);
      autoOpen.current = true;
    } else if (status === "ok" && autoOpen.current && !hasDiff && !hasImage) {
      setOpen(false);
      autoOpen.current = false;
    }
  }, [status, hasDiff, hasImage]);

  const copyOutput = () => {
    navigator.clipboard.writeText(message.content || "").then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
  };

  const output = message.content || "";
  const showContent = !hasDiff && !hasImage;
  const hasBody = Boolean(
    (message.args && Object.keys(message.args).length) ||
      hasDiff ||
      hasImage ||
      output ||
      status === "denied" ||
      message.meta?.truncated,
  );

  return (
    <div className={cx("tool-card", `tool-${status}`, open && "is-open")}>
      <button className="tool-head" type="button" onClick={() => hasBody && setOpen((v) => !v)}>
        <span className="tool-icon">
          <Icon size={15} strokeWidth={1.9} />
        </span>
        <span className="tool-name">{toolLabel(message.name)}</span>
        <span className="tool-summary">
          {message.meta?.summary || argsPreview(message.args) || (status === "running" ? "Working…" : "")}
        </span>
        <span className="tool-meta">
          {duration && <span className="tool-duration">{duration}</span>}
          <span className={cx("tool-status", `status-${status}`)}>
            {status === "running" ? (
              <Loader2 size={13} className="spin" />
            ) : status === "ok" ? (
              <Check size={13} />
            ) : status === "denied" ? (
              <X size={13} />
            ) : (
              <AlertTriangle size={13} />
            )}
          </span>
          <ChevronDown size={14} className="tool-chevron" />
        </span>
      </button>

      {open && hasBody && (
        <div className="tool-body">
          <ArgsView args={message.args} />

          {hasDiff && (
            <div className="tool-section">
              <div className="tool-section-label">Changes</div>
              <pre className="tool-diff">
                {message.meta!.diff!.split("\n").map((line, i) => {
                  const cls = line.startsWith("+")
                    ? "diff-add"
                    : line.startsWith("-")
                      ? "diff-del"
                      : line.startsWith("@@")
                        ? "diff-hunk"
                        : "diff-ctx";
                  return (
                    <div key={i} className={cls}>
                      {line || " "}
                    </div>
                  );
                })}
              </pre>
            </div>
          )}

          {hasImage && (
            <a
              className="tool-image-wrap"
              href={message.meta!.image}
              target="_blank"
              rel="noreferrer"
              title="Open screenshot"
            >
              <img className="tool-image" src={message.meta!.image} alt="Screenshot captured by dock" />
            </a>
          )}

          {showContent && output && (
            <div className="tool-section">
              <div className="tool-section-label">
                <span>Output</span>
                <button className="mini-btn" type="button" onClick={copyOutput}>
                  {copied ? <Check size={12} /> : <Copy size={12} />}
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
              <pre className="tool-output">{output}</pre>
            </div>
          )}

          {status === "denied" && (
            <div className="tool-note">You denied this action. dock will not retry it without asking.</div>
          )}
          {message.meta?.truncated && <div className="tool-note">Output was truncated.</div>}
        </div>
      )}
    </div>
  );
}

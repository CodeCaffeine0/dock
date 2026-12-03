import { useMemo, useState } from "react";
import {
  Activity,
  Loader2,
  Plus,
  Search,
  Settings,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { PROVIDERS, type PublicConfig, type SessionSummary } from "../../shared/types";
import { cx, providerLabel, relativeGroup, shortPath, timeAgo } from "../lib";
import { Logo } from "./Logo";

export function Sidebar({
  sessions,
  activeId,
  config,
  pendingApprovals,
  onSelect,
  onNew,
  onDelete,
  onSettings,
  onAudit,
  onClose,
}: {
  sessions: SessionSummary[];
  activeId: string | null;
  config: PublicConfig;
  pendingApprovals: Set<string>;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onSettings: () => void;
  onAudit: () => void;
  onClose: () => void;
}) {
  const [filter, setFilter] = useState("");
  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter(
      (s) => s.title.toLowerCase().includes(q) || s.workspace.toLowerCase().includes(q),
    );
  }, [sessions, filter]);

  const groups = useMemo(() => {
    const map = new Map<string, SessionSummary[]>();
    for (const session of filtered) {
      const group = relativeGroup(session.updatedAt);
      const list = map.get(group) ?? [];
      list.push(session);
      map.set(group, list);
    }
    return [...map.entries()];
  }, [filtered]);

  const preset = PROVIDERS[config.provider];

  return (
    <aside className="sidebar">
      <div className="sidebar-head">
        <div className="brand">
          <Logo size={28} />
          <div className="brand-text">
            <span className="brand-name">dock</span>
            <span className="brand-sub">local agent harness</span>
          </div>
        </div>
        <button className="icon-btn sidebar-close" type="button" onClick={onClose} title="Close menu">
          <X size={17} />
        </button>
      </div>

      <button className="new-session" type="button" onClick={onNew}>
        <Plus size={16} />
        <span>New session</span>
      </button>

      {sessions.length > 0 && (
        <div className="session-search">
          <Search size={13} />
          <input
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Filter sessions"
            spellCheck={false}
          />
        </div>
      )}

      <div className="session-list">
        {groups.map(([group, list]) => (
          <div className="session-group" key={group}>
            <div className="session-group-label">{group}</div>
            {list.map((session) => {
              const active = session.id === activeId;
              const needsApproval = pendingApprovals.has(session.id);
              return (
                <div
                  key={session.id}
                  className={cx("session-item", active && "active")}
                  onClick={() => onSelect(session.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") onSelect(session.id);
                  }}
                >
                  <span className={cx("session-dot", `dot-${session.status}`)}>
                    {session.status === "running" && <Loader2 size={10} className="spin" />}
                  </span>
                  <div className="session-text">
                    <span className="session-title">{session.title}</span>
                    <span className="session-time">
                      {timeAgo(session.updatedAt)}
                      {session.trusted && <span className="trusted-tick">trusted</span>}
                    </span>
                  </div>
                  {needsApproval && (
                    <span className="session-alert" title="Approval needed">
                      !
                    </span>
                  )}
                  <button
                    className="session-delete"
                    type="button"
                    title="Delete session"
                    onClick={(event) => {
                      event.stopPropagation();
                      onDelete(session.id);
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              );
            })}
          </div>
        ))}
        {!filtered.length && sessions.length > 0 && (
          <div className="session-empty">No sessions match “{filter}”.</div>
        )}
        {!sessions.length && (
          <div className="session-empty">
            No sessions yet.
            <br />
            Start one below.
          </div>
        )}
      </div>

      <div className="sidebar-foot">
        <button className="model-card" type="button" onClick={onSettings}>
          <span className="model-orb">
            <Sparkles size={14} />
          </span>
          <span className="model-copy">
            <span className="model-name">{providerLabel(config.provider)}</span>
            <span className="model-sub">{config.provider === "demo" ? "Demo engine · scripted" : config.model || "No model set"}</span>
          </span>
          {config.provider === "demo" && <span className="model-badge">Demo</span>}
        </button>

        <div className="workspace-row" title={config.workspace}>
          <span className="workspace-label">Workspace</span>
          <span className="workspace-path">{shortPath(config.workspace, 2)}</span>
        </div>

        <div className="sidebar-actions">
          <button type="button" className="foot-btn" onClick={onSettings}>
            <Settings size={14} />
            Settings
          </button>
          <button type="button" className="foot-btn" onClick={onAudit}>
            <Activity size={14} />
            Activity
          </button>
        </div>
        <div className="sidebar-version">
          v{config.version} · {preset?.local ? "local" : "cloud"} · {config.sandbox ? "sandboxed" : "full access"}
        </div>
      </div>
    </aside>
  );
}

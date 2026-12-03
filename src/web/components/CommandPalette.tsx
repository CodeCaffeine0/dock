import { useEffect, useMemo, useRef, useState } from "react";
import { CornerDownLeft, Search } from "lucide-react";
import type { SessionSummary } from "../../shared/types";
import { cx, shortPath, timeAgo } from "../lib";

export interface PaletteAction {
  id: string;
  label: string;
  hint?: string;
  icon: React.ReactNode;
  run: () => void;
}

export function CommandPalette({
  open,
  onClose,
  actions,
  sessions,
  onSelectSession,
}: {
  open: boolean;
  onClose: () => void;
  actions: PaletteAction[];
  sessions: SessionSummary[];
  onSelectSession: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setIndex(0);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  const filteredActions = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? actions.filter((a) => a.label.toLowerCase().includes(q)) : actions;
  }, [actions, query]);

  const filteredSessions = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (q ? sessions.filter((s) => s.title.toLowerCase().includes(q)) : sessions).slice(0, 8);
  }, [sessions, query]);

  const total = filteredActions.length + filteredSessions.length;

  useEffect(() => {
    setIndex((current) => Math.min(current, Math.max(0, total - 1)));
  }, [total]);

  if (!open) return null;

  const choose = (i: number) => {
    if (i < filteredActions.length) {
      filteredActions[i]?.run();
    } else {
      const session = filteredSessions[i - filteredActions.length];
      if (session) onSelectSession(session.id);
    }
    onClose();
  };

  return (
    <div className="palette-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onClose();
          } else if (event.key === "ArrowDown") {
            event.preventDefault();
            setIndex((current) => (total ? (current + 1) % total : 0));
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setIndex((current) => (total ? (current - 1 + total) % total : 0));
          } else if (event.key === "Enter") {
            event.preventDefault();
            choose(index);
          }
        }}
      >
        <div className="palette-input">
          <Search size={16} />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Jump to a session or run a command…"
            spellCheck={false}
          />
          <kbd>esc</kbd>
        </div>
        <div className="palette-list">
          {filteredActions.length > 0 && <div className="palette-group-label">Actions</div>}
          {filteredActions.map((action, i) => (
            <button
              key={action.id}
              type="button"
              className={cx("palette-item", index === i && "active")}
              onMouseEnter={() => setIndex(i)}
              onClick={() => choose(i)}
            >
              <span className="palette-icon">{action.icon}</span>
              <span className="palette-label">{action.label}</span>
              {action.hint && <span className="palette-hint">{action.hint}</span>}
            </button>
          ))}

          {filteredSessions.length > 0 && <div className="palette-group-label">Sessions</div>}
          {filteredSessions.map((session, i) => {
            const itemIndex = filteredActions.length + i;
            return (
              <button
                key={session.id}
                type="button"
                className={cx("palette-item", index === itemIndex && "active")}
                onMouseEnter={() => setIndex(itemIndex)}
                onClick={() => choose(itemIndex)}
              >
                <span className={cx("palette-session-dot", `dot-${session.status}`)} />
                <span className="palette-label">{session.title}</span>
                <span className="palette-hint">
                  {shortPath(session.workspace, 1)} · {timeAgo(session.updatedAt)}
                </span>
              </button>
            );
          })}

          {!total && <div className="palette-empty">Nothing matches “{query}”.</div>}
        </div>
        <div className="palette-foot">
          <span>
            <CornerDownLeft size={11} /> open
          </span>
          <span>↑ ↓ navigate</span>
          <span>esc close</span>
        </div>
      </div>
    </div>
  );
}

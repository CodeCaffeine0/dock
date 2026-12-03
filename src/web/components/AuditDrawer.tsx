import { useEffect } from "react";
import { Activity, Clock, RefreshCw, X } from "lucide-react";
import type { AuditEntry } from "../../shared/types";
import { clockTime, cx, formatDuration, toolLabel } from "../lib";

export function AuditDrawer({
  open,
  entries,
  loading,
  onClose,
  onRefresh,
}: {
  open: boolean;
  entries: AuditEntry[];
  loading: boolean;
  onClose: () => void;
  onRefresh: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="drawer-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-label="Activity log">
        <div className="drawer-head">
          <div className="drawer-title">
            <span className="drawer-icon">
              <Activity size={16} />
            </span>
            <div>
              <h2>Activity</h2>
              <p>Every tool call, approval and settings change.</p>
            </div>
          </div>
          <div className="drawer-actions">
            <button className="icon-btn" type="button" onClick={onRefresh} title="Refresh">
              <RefreshCw size={15} className={loading ? "spin" : ""} />
            </button>
            <button className="icon-btn" type="button" onClick={onClose} title="Close">
              <X size={17} />
            </button>
          </div>
        </div>

        <div className="audit-list">
          {entries.map((entry) => (
            <div className="audit-row" key={entry.id}>
              <div className="audit-top">
                <span className={cx("audit-outcome", `outcome-${entry.outcome}`)}>{entry.outcome}</span>
                <span className="audit-tool">{toolLabel(entry.tool)}</span>
                <span className="audit-time">
                  <Clock size={11} /> {clockTime(entry.at)}
                </span>
                {entry.durationMs != null && <span className="audit-duration">{formatDuration(entry.durationMs)}</span>}
              </div>
              {entry.detail && <div className="audit-detail">{entry.detail}</div>}
              {entry.args && Object.keys(entry.args).length > 0 && (
                <pre className="audit-args">{JSON.stringify(entry.args, null, 2).slice(0, 700)}</pre>
              )}
            </div>
          ))}
          {!entries.length && (
            <div className="audit-empty">
              <Activity size={22} />
              <p>No activity yet.</p>
              <span>Tool calls will show up here with their outcome.</span>
            </div>
          )}
        </div>

        <div className="drawer-foot">
          Local audit log · newest first · {entries.length} entries
        </div>
      </aside>
    </div>
  );
}

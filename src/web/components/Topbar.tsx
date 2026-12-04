import {
  Activity,
  Loader2,
  Menu,
  Moon,
  PanelRight,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  Sun,
  Wifi,
  WifiOff,
} from "lucide-react";
import type { PublicConfig, Session, SessionStatus } from "../../shared/types";
import { cx, providerLabel, shortPath } from "../lib";

export function Topbar({
  session,
  status,
  config,
  connected,
  rightOpen,
  onMenu,
  onSettings,
  onPalette,
  onAudit,
  onToggleTrust,
  onToggleTheme,
  onToggleRight,
  onRename,
}: {
  session: Session | null;
  status: SessionStatus;
  config: PublicConfig;
  connected: boolean;
  rightOpen: boolean;
  onMenu: () => void;
  onSettings: () => void;
  onPalette: () => void;
  onAudit: () => void;
  onToggleTrust: () => void;
  onToggleTheme: () => void;
  onToggleRight: () => void;
  onRename: () => void;
}) {
  return (
    <header className="topbar">
      <div className="topbar-left">
        <button className="icon-btn topbar-menu" type="button" onClick={onMenu} title="Sessions">
          <Menu size={18} />
        </button>
        <div className="topbar-title">
          <div className="topbar-title-row">
            <h2 onDoubleClick={onRename} title="Double-click to rename">
              {session?.title ?? "New session"}
            </h2>
            <span className={cx("status-pill", `status-${status}`)}>
              {status === "running" ? (
                <Loader2 size={11} className="spin" />
              ) : (
                <span className="status-dot" />
              )}
              {status === "running" ? "Working" : status === "error" ? "Error" : "Ready"}
            </span>
          </div>
          <div className="topbar-sub">
            <span>{shortPath(session?.workspace ?? config.workspace, 2)}</span>
            <span className="topbar-sep">/</span>
            <span>{providerLabel(config.provider)}</span>
            <span className="topbar-sep">/</span>
            <span>{config.sandbox ? "sandbox" : "full access"}</span>
            {session && (
              <span
                className={cx("conn", connected ? "on" : "off")}
                title={connected ? "Live connection" : "Reconnecting"}
              >
                {connected ? <Wifi size={11} /> : <WifiOff size={11} />}
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="topbar-actions">
        <button
          className={cx("trust-btn", session?.trusted && "trusted")}
          type="button"
          onClick={onToggleTrust}
          disabled={!session}
          title={
            session?.trusted
              ? "This session skips approvals. Click to ask again."
              : "Skip approval prompts for this session"
          }
        >
          {session?.trusted ? <ShieldCheck size={14} /> : <Shield size={14} />}
          <span>{session?.trusted ? "Trusted" : "Ask first"}</span>
        </button>
        <button className="icon-btn palette-btn" type="button" onClick={onPalette} title="Command palette (Ctrl+K)">
          <Search size={16} />
          <kbd>⌘K</kbd>
        </button>
        <button className="icon-btn" type="button" onClick={onAudit} title="Activity log">
          <Activity size={16} />
        </button>
        <button
          className="icon-btn theme-btn"
          type="button"
          onClick={onToggleTheme}
          title={config.theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
        >
          {config.theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
        </button>
        <button className="icon-btn" type="button" onClick={onSettings} title="Settings">
          <Settings size={16} />
        </button>
        <button
          className={cx("icon-btn right-toggle", rightOpen && "active")}
          type="button"
          onClick={onToggleRight}
          title="Toggle side panel"
        >
          <PanelRight size={16} />
        </button>
      </div>
    </header>
  );
}

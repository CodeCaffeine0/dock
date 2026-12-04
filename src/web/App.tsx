import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  FolderOpen,
  Moon,
  Plus,
  Settings,
  Shield,
  Sparkles,
  Sun,
} from "lucide-react";
import type {
  ApprovalRequest,
  AskRequest,
  ChatMessage,
  DockEvent,
  PublicConfig,
  Session,
  SessionStatus,
  SessionSummary,
  SystemSnapshot,
} from "../shared/types";
import { api } from "./api";
import { toSummary } from "./lib";
import { ApprovalCard } from "./components/ApprovalCard";
import { AuditDrawer } from "./components/AuditDrawer";
import { Chat } from "./components/Chat";
import { CommandPalette, type PaletteAction } from "./components/CommandPalette";
import { Composer } from "./components/Composer";
import { PlanPanel } from "./components/PlanPanel";
import { QuestionCard } from "./components/QuestionCard";
import { SettingsModal } from "./components/SettingsModal";
import { Sidebar } from "./components/Sidebar";
import { SystemPanel } from "./components/SystemPanel";
import { Toasts, useToastAutoDismiss, type ToastItem } from "./components/Toasts";
import { Topbar } from "./components/Topbar";

const DEFAULT_PLACEHOLDER = "Ask dock to do something on your PC…";

export default function App() {
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [system, setSystem] = useState<SystemSnapshot | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState<SessionStatus>("idle");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [connected, setConnected] = useState(false);
  const [booting, setBooting] = useState(true);
  const [bootError, setBootError] = useState("");

  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [questions, setQuestions] = useState<AskRequest[]>([]);
  const [pendingSessions, setPendingSessions] = useState<Set<string>>(new Set());

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [rightOpen, setRightOpen] = useState(() => (typeof window === "undefined" ? true : window.innerWidth > 1240));
  const [seed, setSeed] = useState("");
  const [seedNonce, setSeedNonce] = useState(0);

  const [auditEntries, setAuditEntries] = useState<Awaited<ReturnType<typeof api.audit>>["entries"]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastId = useRef(1);

  const toast = useCallback((level: ToastItem["level"], message: string) => {
    const id = toastId.current++;
    setToasts((current) => [...current.slice(-4), { id, level, message }]);
  }, []);
  const dismissToast = useCallback((id: number) => {
    setToasts((current) => current.filter((t) => t.id !== id));
  }, []);
  useToastAutoDismiss(toasts, dismissToast);

  const refreshSessions = useCallback(async () => {
    try {
      const result = await api.pending();
      setSessions(result.sessions);
      setPendingSessions(new Set(result.approvals.map((a) => a.sessionId)));
    } catch {}
  }, []);

  useEffect(() => {
    let cancelled = false;
    api
      .bootstrap()
      .then((boot) => {
        if (cancelled) return;
        setConfig(boot.config);
        setSessions(boot.sessions);
        setSystem(boot.system);
        setApprovals(boot.approvals);
        setQuestions(boot.questions);
        setPendingSessions(new Set(boot.approvals.map((a) => a.sessionId)));
        setBooting(false);
        if (boot.sessions[0]) setActiveId(boot.sessions[0].id);
      })
      .catch((err) => {
        if (cancelled) return;
        setBootError((err as Error).message);
        setBooting(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (booting) return;
    const timer = setInterval(() => {
      void refreshSessions();
    }, 6000);
    return () => clearInterval(timer);
  }, [booting, refreshSessions]);

  useEffect(() => {
    const timer = setInterval(() => {
      api
        .system()
        .then((result) => setSystem(result.system))
        .catch(() => {});
    }, 15_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (config?.theme === "dark") document.documentElement.dataset.theme = "dark";
    else document.documentElement.dataset.theme = "light";
  }, [config?.theme]);

  useEffect(() => {
    document.documentElement.dataset.glass = config?.glass === false ? "off" : "on";
  }, [config?.glass]);

  useEffect(() => {
    if (!activeId) {
      setSession(null);
      setStatus("idle");
      setApprovals([]);
      setQuestions([]);
      return;
    }
    let closed = false;
    setLoading(true);
    setConnected(false);
    const source = new EventSource(`/api/sessions/${activeId}/events`);

    const apply = (event: DockEvent) => {
      switch (event.type) {
        case "hello": {
          setSession(event.session);
          setStatus(event.session.status);
          setLoading(false);
          const summary = toSummary(event.session);
          setSessions((prev) =>
            prev.some((s) => s.id === summary.id)
              ? prev.map((s) => (s.id === summary.id ? summary : s))
              : [summary, ...prev],
          );
          break;
        }
        case "message.add":
          setSession((prev) => {
            if (!prev || prev.id !== activeId) return prev;
            if (prev.messages.some((m) => m.id === event.message.id)) return prev;
            if (event.message.role === "user") {
              const index = prev.messages.findIndex(
                (m) => m.id.startsWith("local_") && m.content === event.message.content,
              );
              if (index >= 0) {
                const messages = prev.messages.slice();
                messages[index] = event.message;
                return { ...prev, messages };
              }
            }
            return { ...prev, messages: [...prev.messages, event.message] };
          });
          if (event.message.role === "user") void refreshSessions();
          break;
        case "message.delta":
          setSession((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              messages: prev.messages.map((message) => {
                if (message.id !== event.messageId) return message;
                if (event.field === "reasoning") {
                  return { ...message, reasoning: (message.reasoning ?? "") + event.delta };
                }
                return { ...message, content: message.content + event.delta };
              }),
            };
          });
          break;
        case "message.update":
          setSession((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              messages: prev.messages.map((message) =>
                message.id === event.message.id ? event.message : message,
              ),
            };
          });
          break;
        case "approval.request":
          setApprovals((prev) =>
            prev.some((a) => a.id === event.approval.id) ? prev : [...prev, event.approval],
          );
          setPendingSessions((prev) => new Set(prev).add(event.approval.sessionId));
          break;
        case "approval.resolved":
          setApprovals((prev) => prev.filter((a) => a.id !== event.id));
          break;
        case "question.request":
          setQuestions((prev) =>
            prev.some((q) => q.id === event.question.id) ? prev : [...prev, event.question],
          );
          break;
        case "question.resolved":
          setQuestions((prev) => prev.filter((q) => q.id !== event.id));
          break;
        case "todos":
          setSession((prev) => (prev ? { ...prev, todos: event.todos } : prev));
          break;
        case "status":
          setStatus(event.status);
          setSession((prev) =>
            prev ? { ...prev, status: event.status, error: event.error ?? prev.error } : prev,
          );
          if (event.status !== "running") void refreshSessions();
          break;
        case "usage":
          setSession((prev) =>
            prev ? { ...prev, usage: { input: event.input, output: event.output } } : prev,
          );
          break;
        case "toast":
          toast(event.level, event.message);
          break;
      }
    };

    source.onopen = () => {
      if (closed) return;
      setConnected(true);
      setLoading(false);
    };
    source.onerror = () => {
      if (!closed) setConnected(false);
    };
    source.onmessage = (message) => {
      try {
        apply(JSON.parse(message.data) as DockEvent);
      } catch {}
    };

    return () => {
      closed = true;
      source.close();
    };
  }, [activeId, refreshSessions, toast]);

  const selectSession = useCallback((id: string) => {
    setActiveId(id);
    setSidebarOpen(false);
    setPaletteOpen(false);
  }, []);

  const createSession = useCallback(async (): Promise<Session | null> => {
    try {
      const { session: created } = await api.createSession();
      setSessions((prev) => [toSummary(created), ...prev.filter((s) => s.id !== created.id)]);
      setActiveId(created.id);
      setSession(created);
      setStatus("idle");
      setApprovals([]);
      setQuestions([]);
      setSidebarOpen(false);
      return created;
    } catch (err) {
      toast("error", (err as Error).message);
      return null;
    }
  }, [toast]);

  const send = useCallback(
    async (text: string): Promise<boolean> => {
      let id = activeId;
      try {
        if (!id) {
          const created = await createSession();
          if (!created) return false;
          id = created.id;
        }
        const local: ChatMessage = {
          id: `local_${Date.now()}`,
          role: "user",
          content: text,
          createdAt: Date.now(),
        };
        setSession((prev) => (prev && prev.id === id ? { ...prev, messages: [...prev.messages, local] } : prev));
        setStatus("running");
        await api.sendMessage(id, text);
        window.setTimeout(() => void refreshSessions(), 700);
        return true;
      } catch (err) {
        toast("error", (err as Error).message);
        void refreshSessions();
        return false;
      }
    },
    [activeId, createSession, refreshSessions, toast],
  );

  const stop = useCallback(() => {
    if (!activeId) return;
    api.stop(activeId).catch((err) => toast("error", (err as Error).message));
  }, [activeId, toast]);

  const decide = useCallback(
    async (approval: ApprovalRequest, decision: "allow" | "always" | "deny") => {
      try {
        await api.approve(approval.id, decision);
        setApprovals((prev) => prev.filter((a) => a.id !== approval.id));
      } catch (err) {
        toast("error", (err as Error).message);
      }
    },
    [toast],
  );

  const answer = useCallback(
    async (question: AskRequest, text: string) => {
      try {
        await api.answer(question.id, text);
        setQuestions((prev) => prev.filter((q) => q.id !== question.id));
      } catch (err) {
        toast("error", (err as Error).message);
      }
    },
    [toast],
  );

  const toggleTrust = useCallback(async () => {
    if (!session) return;
    try {
      const { session: updated } = await api.updateSession(session.id, { trusted: !session.trusted });
      setSession((prev) => (prev ? { ...prev, trusted: updated.trusted } : prev));
      setSessions((prev) =>
        prev.map((s) => (s.id === updated.id ? { ...s, trusted: updated.trusted } : s)),
      );
      toast("info", updated.trusted ? "This session will skip approvals." : "Approvals are back on.");
    } catch (err) {
      toast("error", (err as Error).message);
    }
  }, [session, toast]);

  const renameSession = useCallback(async () => {
    if (!session) return;
    const title = window.prompt("Rename session", session.title);
    if (!title || title.trim() === session.title) return;
    try {
      const { session: updated } = await api.updateSession(session.id, { title: title.trim() });
      setSession((prev) => (prev ? { ...prev, title: updated.title } : prev));
      setSessions((prev) => prev.map((s) => (s.id === updated.id ? { ...s, title: updated.title } : s)));
    } catch (err) {
      toast("error", (err as Error).message);
    }
  }, [session, toast]);

  const deleteSession = useCallback(
    async (id: string) => {
      const target = sessions.find((s) => s.id === id);
      if (!window.confirm(`Delete “${target?.title ?? "this session"}”? This cannot be undone.`)) return;
      try {
        await api.deleteSession(id);
        setSessions((prev) => prev.filter((s) => s.id !== id));
        if (activeId === id) {
          setActiveId(null);
          setSession(null);
          setApprovals([]);
          setQuestions([]);
          setStatus("idle");
        }
        toast("info", "Session deleted.");
      } catch (err) {
        toast("error", (err as Error).message);
      }
    },
    [activeId, sessions, toast],
  );

  const loadAudit = useCallback(async () => {
    setAuditLoading(true);
    try {
      const result = await api.audit(200);
      setAuditEntries(result.entries);
    } catch (err) {
      toast("error", (err as Error).message);
    } finally {
      setAuditLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    if (auditOpen) void loadAudit();
  }, [auditOpen, loadAudit]);

  const openWorkspace = useCallback(() => {
    api
      .openWorkspace()
      .then(() => toast("info", "Opened the workspace in Explorer."))
      .catch((err) => toast("error", (err as Error).message));
  }, [toast]);

  const seedPrompt = useCallback((text: string) => {
    setSeed(text);
    setSeedNonce((n) => n + 1);
  }, []);

  const toggleTheme = useCallback(async () => {
    if (!config) return;
    const next = config.theme === "dark" ? "light" : "dark";
    setConfig({ ...config, theme: next });
    try {
      await api.saveConfig({ theme: next });
    } catch (err) {
      toast("error", (err as Error).message);
    }
  }, [config, toast]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (mod && event.key === ",") {
        event.preventDefault();
        setSettingsOpen(true);
      } else if (event.key === "Escape") {
        setPaletteOpen(false);
        setSidebarOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const paletteActions: PaletteAction[] = [
    {
      id: "new",
      label: "New session",
      hint: "Ctrl+N",
      icon: <Plus size={15} />,
      run: () => void createSession(),
    },
    {
      id: "settings",
      label: "Open settings",
      hint: "Ctrl+,",
      icon: <Settings size={15} />,
      run: () => setSettingsOpen(true),
    },
    {
      id: "activity",
      label: "Open activity log",
      icon: <Activity size={15} />,
      run: () => setAuditOpen(true),
    },
    {
      id: "workspace",
      label: "Open workspace in Explorer",
      icon: <FolderOpen size={15} />,
      run: openWorkspace,
    },
    {
      id: "theme",
      label: config?.theme === "dark" ? "Switch to light theme" : "Switch to dark theme",
      icon: config?.theme === "dark" ? <Sun size={15} /> : <Moon size={15} />,
      run: () => void toggleTheme(),
    },
    {
      id: "trust",
      label: session?.trusted ? "Stop trusting this session" : "Trust this session",
      icon: <Shield size={15} />,
      run: () => void toggleTrust(),
    },
  ];

  if (booting) {
    return (
      <div className="boot-screen">
        <div className="boot-logo">
          <span />
          <span />
          <span />
        </div>
        <p>Starting dock…</p>
      </div>
    );
  }

  if (bootError || !config) {
    return (
      <div className="boot-screen boot-error">
        <h1>dock could not start</h1>
        <p>{bootError || "The server did not return a configuration."}</p>
        <button className="btn btn-primary" type="button" onClick={() => window.location.reload()}>
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="app">
      {sidebarOpen && <div className="mobile-backdrop" onClick={() => setSidebarOpen(false)} />}

      <div className={`sidebar-shell${sidebarOpen ? " open" : ""}`}>
        <Sidebar
          sessions={sessions}
          activeId={activeId}
          config={config}
          pendingApprovals={pendingSessions}
          onSelect={selectSession}
          onNew={() => void createSession()}
          onDelete={(id) => void deleteSession(id)}
          onSettings={() => {
            setSettingsOpen(true);
            setSidebarOpen(false);
          }}
          onAudit={() => {
            setAuditOpen(true);
            setSidebarOpen(false);
          }}
          onClose={() => setSidebarOpen(false)}
        />
      </div>

      <main className="main">
        <Topbar
          session={session}
          status={status}
          config={config}
          connected={connected}
          rightOpen={rightOpen}
          onMenu={() => setSidebarOpen(true)}
          onSettings={() => setSettingsOpen(true)}
          onPalette={() => setPaletteOpen(true)}
          onAudit={() => setAuditOpen(true)}
          onToggleTrust={() => void toggleTrust()}
          onToggleTheme={() => void toggleTheme()}
          onToggleRight={() => setRightOpen((v) => !v)}
          onRename={() => void renameSession()}
        />

        <div className={`workspace${rightOpen ? " with-panel" : ""}`}>
          <div className="chat-column">
            <Chat
              session={session}
              loading={loading}
              status={status}
              config={config}
              onPick={seedPrompt}
              onOpenSettings={() => setSettingsOpen(true)}
            />

            {(approvals.length > 0 || questions.length > 0) && (
              <div className="interaction-stack">
                {questions.map((question) => (
                  <QuestionCard
                    key={question.id}
                    question={question}
                    onSubmit={(text) => answer(question, text)}
                  />
                ))}
                {approvals.map((approval) => (
                  <ApprovalCard
                    key={approval.id}
                    approval={approval}
                    onDecide={(decision) => decide(approval, decision)}
                  />
                ))}
              </div>
            )}

            <Composer
              config={config}
              running={status === "running"}
              seed={seed}
              seedNonce={seedNonce}
              onSend={send}
              onStop={stop}
              onOpenSettings={() => setSettingsOpen(true)}
              placeholder={DEFAULT_PLACEHOLDER}
            />
          </div>

          {rightOpen && (
            <aside className="right-panel">
              <PlanPanel
                todos={session?.todos ?? []}
                usage={session?.usage ?? { input: 0, output: 0 }}
                messageCount={session?.messages.length ?? 0}
                running={status === "running"}
              />
              <SystemPanel system={system} onOpenWorkspace={openWorkspace} onOpenAudit={() => setAuditOpen(true)} />
              <div className="panel tips-panel">
                <div className="tips-title">
                  <Sparkles size={14} />
                  Shortcuts
                </div>
                <div className="tips-row">
                  <span>Command palette</span>
                  <kbd>Ctrl K</kbd>
                </div>
                <div className="tips-row">
                  <span>Settings</span>
                  <kbd>Ctrl ,</kbd>
                </div>
                <div className="tips-row">
                  <span>New line</span>
                  <kbd>Shift Enter</kbd>
                </div>
              </div>
            </aside>
          )}
        </div>
      </main>

      <SettingsModal
        open={settingsOpen}
        config={config}
        onClose={() => setSettingsOpen(false)}
        onSaved={(next) => setConfig(next)}
        onToast={toast}
      />

      <AuditDrawer
        open={auditOpen}
        entries={auditEntries}
        loading={auditLoading}
        onClose={() => setAuditOpen(false)}
        onRefresh={() => void loadAudit()}
      />

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        actions={paletteActions}
        sessions={sessions}
        onSelectSession={selectSession}
      />

      <Toasts toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

import { AppWindow, Camera, Cpu, Folder, Plug, ShieldCheck, Sparkles, Terminal } from "lucide-react";
import { PROVIDERS, type PublicConfig } from "../../shared/types";
import { Logo } from "./Logo";

const SUGGESTIONS = [
  {
    icon: Camera,
    title: "Take a screenshot",
    subtitle: "See what's on my screen",
    prompt: "Take a screenshot of my desktop and tell me what's going on.",
  },
  {
    icon: Cpu,
    title: "Check my machine",
    subtitle: "CPU, memory and disks",
    prompt: "What's my system doing right now?",
  },
  {
    icon: Folder,
    title: "List my workspace",
    subtitle: "See the sandbox files",
    prompt: "List the files in my workspace.",
  },
  {
    icon: AppWindow,
    title: "Show my windows",
    subtitle: "What's open right now",
    prompt: "Show me my open windows.",
  },
];

export function EmptyState({
  config,
  onPick,
  onOpenSettings,
}: {
  config: PublicConfig;
  onPick: (text: string) => void;
  onOpenSettings: () => void;
}) {
  const preset = PROVIDERS[config.provider];
  const needsSetup = config.provider === "demo" || (preset?.needsKey && !config.hasApiKey);

  return (
    <div className="empty-state">
      <div className="empty-glow" aria-hidden="true" />
      <div className="empty-hero">
        <div className="empty-logo">
          <Logo size={54} />
        </div>
        <h1>
          Your machine,
          <br />
          with a copilot.
        </h1>
        <p>
          dock is a local AI harness. It reads files, runs PowerShell, sees your screen, and clicks
          around — inside a sandbox, with your approval.
        </p>
        <div className="empty-badges">
          <span>
            <Terminal size={13} /> Runs locally
          </span>
          <span>
            <ShieldCheck size={13} /> Approval-gated
          </span>
          <span>
            <Sparkles size={13} /> Real tools
          </span>
        </div>
      </div>

      {needsSetup && (
        <button className="setup-banner" type="button" onClick={onOpenSettings}>
          <span className="setup-icon">
            <Plug size={18} />
          </span>
          <span className="setup-copy">
            <strong>{config.provider === "demo" ? "You're in demo mode" : "Connect a model"}</strong>
            <span>
              {config.provider === "demo"
                ? "The tools are real, the brain is scripted. Add a model to unlock the full agent."
                : `${preset.label} needs an API key before dock can think.`}
            </span>
          </span>
          <span className="setup-cta">Set up →</span>
        </button>
      )}

      <div className="suggestion-grid">
        {SUGGESTIONS.map(({ icon: Icon, title, subtitle, prompt }) => (
          <button key={title} className="suggestion-card" type="button" onClick={() => onPick(prompt)}>
            <span className="suggestion-icon">
              <Icon size={18} />
            </span>
            <span className="suggestion-copy">
              <strong>{title}</strong>
              <span>{subtitle}</span>
            </span>
          </button>
        ))}
      </div>

      <p className="empty-foot">
        Working directory: <code>{config.workspace}</code>
      </p>
    </div>
  );
}

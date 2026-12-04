import { useEffect, useMemo, useState } from "react";
import {
  Check,
  ChevronRight,
  Eye,
  EyeOff,
  Folder,
  FolderOpen,
  Info,
  KeyRound,
  Lock,
  Moon,
  RefreshCw,
  Shield,
  Sparkles,
  Sun,
  Trash2,
  Unlock,
  X,
} from "lucide-react";
import {
  PROVIDERS,
  type ProviderId,
  type ProviderPreset,
  type PublicConfig,
  type ModelInfo,
} from "../../shared/types";
import { api } from "../api";
import { cx } from "../lib";

type Tab = "model" | "workspace" | "safety" | "about";

const TABS: { id: Tab; label: string }[] = [
  { id: "model", label: "Model" },
  { id: "workspace", label: "Workspace" },
  { id: "safety", label: "Safety" },
  { id: "about", label: "About" },
];

const PROVIDER_ORDER: ProviderId[] = [
  "openai",
  "anthropic",
  "openrouter",
  "opencode",
  "groq",
  "ollama",
  "lmstudio",
  "custom",
  "demo",
];

function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      className={cx("switch", checked && "on")}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  );
}

export function SettingsModal({
  open,
  config,
  onClose,
  onSaved,
  onToast,
}: {
  open: boolean;
  config: PublicConfig;
  onClose: () => void;
  onSaved: (config: PublicConfig) => void;
  onToast: (level: "info" | "warn" | "error", message: string) => void;
}) {
  const [tab, setTab] = useState<Tab>("model");
  const [provider, setProvider] = useState<ProviderId>(config.provider);
  const [baseUrl, setBaseUrl] = useState(config.baseUrl);
  const [model, setModel] = useState(config.model);
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [clearKey, setClearKey] = useState(false);
  const [workspace, setWorkspace] = useState(config.workspace);
  const [sandbox, setSandbox] = useState(config.sandbox);
  const [maxSteps, setMaxSteps] = useState(config.maxSteps);
  const [temperature, setTemperature] = useState(config.temperature);
  const [alwaysAllow, setAlwaysAllow] = useState<string[]>(config.alwaysAllow);
  const [theme, setTheme] = useState<"dark" | "light">(config.theme);
  const [glass, setGlass] = useState(config.glass);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  useEffect(() => {
    if (!open) return;
    setTab("model");
    setProvider(config.provider);
    setBaseUrl(config.baseUrl);
    setModel(config.model);
    setApiKey("");
    setShowKey(false);
    setClearKey(false);
    setWorkspace(config.workspace);
    setSandbox(config.sandbox);
    setMaxSteps(config.maxSteps);
    setTemperature(config.temperature);
    setAlwaysAllow(config.alwaysAllow);
    setTheme(config.theme);
    setGlass(config.glass);
    setModels([]);
    setFetchError("");
    setSaveError("");
  }, [open, config]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  const preset = PROVIDERS[provider];
  const keyHint = config.keyHints[provider] || (provider === config.provider ? config.apiKeyHint : "");
  const hasKey = Boolean(keyHint);
  const modelOptions = useMemo(() => {
    const list = models
      .map((m) => m.id)
      .filter((id) => !/(embed|whisper|tts|dall-e|moderation|audio|image)/i.test(id));
    return [...new Set(list)];
  }, [models]);

  if (!open) return null;

  const selectProvider = (next: ProviderPreset) => {
    if (next.id === provider) return;
    setProvider(next.id);
    setModels([]);
    setFetchError("");
    setSaveError("");
    setApiKey("");
    setClearKey(false);
    if (next.id === "demo") {
      setBaseUrl("");
      setModel("demo");
    } else if (next.id === "custom") {
      setBaseUrl("");
      setModel("");
    } else {
      setBaseUrl(next.baseUrl);
      setModel(next.defaultModel);
    }
  };

  const fetchModels = async () => {
    setFetching(true);
    setFetchError("");
    try {
      const result = await api.models({ provider, baseUrl, apiKey: apiKey.trim() || undefined });
      setModels(result.models);
      if (!model && result.models[0]) setModel(result.models[0].id);
      onToast("info", `${result.models.length} models available.`);
    } catch (err) {
      setFetchError((err as Error).message);
    } finally {
      setFetching(false);
    }
  };

  const save = async () => {
    setSaveError("");
    if (provider !== "demo") {
      if (!baseUrl.trim()) return setSaveError("Enter a base URL for this provider.");
      if (!/^https?:\/\//i.test(baseUrl.trim())) return setSaveError("The base URL must start with http:// or https://.");
      if (!model.trim()) return setSaveError("Enter a model name, or fetch the list from the provider.");
    }
    if (!workspace.trim()) return setSaveError("Enter a workspace folder.");
    setSaving(true);
    try {
      const result = await api.saveConfig({
        provider,
        baseUrl: provider === "demo" ? "" : baseUrl.trim(),
        model: provider === "demo" ? "demo" : model.trim(),
        workspace: workspace.trim(),
        sandbox,
        maxSteps,
        temperature,
        alwaysAllow,
        theme,
        glass,
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        ...(clearKey && !apiKey.trim() ? { clearKey: true } : {}),
      });
      onSaved(result.config);
      onToast("info", "Settings saved.");
      onClose();
    } catch (err) {
      setSaveError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="modal settings-modal" role="dialog" aria-modal="true" aria-label="Settings">
        <div className="modal-head">
          <div>
            <h2>Settings</h2>
            <p>Model, workspace and how much dock is allowed to do.</p>
          </div>
          <button className="icon-btn" type="button" onClick={onClose} title="Close">
            <X size={18} />
          </button>
        </div>

        <div className="settings-tabs" role="tablist">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              className={cx("settings-tab", tab === item.id && "active")}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="settings-body">
          {tab === "model" && (
            <div className="settings-section">
              <div className="field-label">
                <span>Provider</span>
                <span className="field-hint">dock stores a separate key for each provider.</span>
              </div>
              <div className="provider-grid">
                {PROVIDER_ORDER.map((id) => {
                  const item = PROVIDERS[id];
                  const selected = provider === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      className={cx("provider-card", selected && "selected")}
                      onClick={() => selectProvider(item)}
                    >
                      <span className="provider-top">
                        <span className="provider-name">{item.label}</span>
                        {selected && <Check size={14} />}
                      </span>
                      <span className="provider-blurb">{item.blurb}</span>
                      <span className="provider-tags">
                        {item.local && <span className="tag">local</span>}
                        {id === "demo" && <span className="tag tag-accent">scripted</span>}
                        {config.keyHints[id] && <span className="tag tag-key">key saved</span>}
                      </span>
                    </button>
                  );
                })}
              </div>

              {provider === "demo" ? (
                <div className="inline-note">
                  <Info size={15} />
                  <span>
                    The demo engine is scripted — no model, no key, no network. It still runs real
                    tools, so you can try approvals, screenshots and PowerShell without paying for tokens.
                  </span>
                </div>
              ) : (
                <>
                  <label className="field">
                    <span className="field-label">
                      <span>Base URL</span>
                      {preset.keyUrl && (
                        <a href={preset.keyUrl} target="_blank" rel="noreferrer" className="field-link">
                          Get a key ↗
                        </a>
                      )}
                    </span>
                    <input
                      value={baseUrl}
                      onChange={(event) => setBaseUrl(event.target.value)}
                      placeholder={preset.baseUrl || "https://api.example.com/v1"}
                      spellCheck={false}
                    />
                  </label>

                  <label className="field">
                    <span className="field-label">
                      <span>API key</span>
                      {hasKey && (
                        <button
                          type="button"
                          className="field-link danger"
                          onClick={() => {
                            setClearKey(true);
                            setApiKey("");
                          }}
                        >
                          {clearKey ? "Will be removed" : "Remove saved key"}
                        </button>
                      )}
                    </span>
                    <span className="input-with-icon">
                      <KeyRound size={14} />
                      <input
                        type={showKey ? "text" : "password"}
                        value={apiKey}
                        onChange={(event) => {
                          setApiKey(event.target.value);
                          if (event.target.value) setClearKey(false);
                        }}
                        placeholder={
                          hasKey && !clearKey ? `Saved ${keyHint} — leave blank to keep` : preset.local ? "Not needed for local models" : "sk-…"
                        }
                        spellCheck={false}
                        autoComplete="off"
                      />
                      <button
                        type="button"
                        className="input-icon-btn"
                        onClick={() => setShowKey((v) => !v)}
                        title={showKey ? "Hide key" : "Show key"}
                      >
                        {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                      </button>
                    </span>
                    {preset.local && (
                      <span className="field-hint">No key needed. Make sure {preset.label} is running locally.</span>
                    )}
                  </label>

                  <label className="field">
                    <span className="field-label">
                      <span>Model</span>
                      <button
                        type="button"
                        className="field-link"
                        onClick={() => void fetchModels()}
                        disabled={fetching}
                      >
                        <RefreshCw size={12} className={fetching ? "spin" : ""} />
                        {fetching ? "Fetching…" : "Fetch models"}
                      </button>
                    </span>
                    <input
                      value={model}
                      onChange={(event) => setModel(event.target.value)}
                      placeholder={preset.defaultModel || "model-name"}
                      list="dock-model-options"
                      spellCheck={false}
                    />
                    <datalist id="dock-model-options">
                      {modelOptions.map((id) => (
                        <option key={id} value={id} />
                      ))}
                    </datalist>
                    {fetchError && <span className="field-error">{fetchError}</span>}
                    {modelOptions.length > 0 && (
                      <div className="model-picker">
                        {modelOptions.slice(0, 40).map((id) => (
                          <button
                            key={id}
                            type="button"
                            className={cx("model-option", model === id && "selected")}
                            onClick={() => setModel(id)}
                          >
                            {id}
                          </button>
                        ))}
                      </div>
                    )}
                    {!hasKey && !preset.needsKey && !preset.local && (
                      <span className="field-hint">This endpoint does not require a key.</span>
                    )}
                  </label>
                </>
              )}
            </div>
          )}

          {tab === "workspace" && (
            <div className="settings-section">
              <label className="field">
                <span className="field-label">
                  <span>Workspace folder</span>
                  <button
                    type="button"
                    className="field-link"
                    onClick={() => void api.openWorkspace().then(() => onToast("info", "Opened the workspace in Explorer."))}
                  >
                    <FolderOpen size={12} /> Open
                  </button>
                </span>
                <span className="input-with-icon">
                  <Folder size={14} />
                  <input
                    value={workspace}
                    onChange={(event) => setWorkspace(event.target.value)}
                    placeholder="C:\\Users\\you\\Dock"
                    spellCheck={false}
                  />
                </span>
                <span className="field-hint">
                  New sessions use this folder. Existing sessions keep their own workspace.
                </span>
              </label>

              <div className="toggle-row">
                <div className="toggle-copy">
                  <span className="toggle-title">
                    {sandbox ? <Lock size={15} /> : <Unlock size={15} />}
                    Sandbox file tools
                  </span>
                  <span className="toggle-desc">
                    When on, read/write tools can only touch the workspace. Shell and desktop tools
                    still ask for approval every time.
                  </span>
                </div>
                <Switch checked={sandbox} onChange={setSandbox} label="Sandbox file tools" />
              </div>

              <div className="inline-note">
                <Shield size={15} />
                <span>
                  Turning the sandbox off gives file tools full PC access. Approvals still apply to
                  anything outside the workspace, and dock can never read its own key folder.
                </span>
              </div>
            </div>
          )}

          {tab === "safety" && (
            <div className="settings-section">
              <div className="field-grid">
                <label className="field">
                  <span className="field-label">
                    <span>Max steps per run</span>
                    <span className="field-hint">{maxSteps}</span>
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={80}
                    value={maxSteps}
                    onChange={(event) => setMaxSteps(Math.max(1, Math.min(80, Number(event.target.value) || 1)))}
                  />
                  <span className="field-hint">How many model turns before dock stops and asks you to continue.</span>
                </label>

                <label className="field">
                  <span className="field-label">
                    <span>Temperature</span>
                    <span className="field-hint">{temperature.toFixed(1)}</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.1}
                    value={temperature}
                    onChange={(event) => setTemperature(Number(event.target.value))}
                  />
                  <span className="field-hint">Lower is more deterministic. 0.3 is a good default for tools.</span>
                </label>
              </div>

              <div className="field">
                <span className="field-label">
                  <span>Always allowed tools</span>
                  <span className="field-hint">{alwaysAllow.length} rules</span>
                </span>
                {alwaysAllow.length ? (
                  <div className="rule-chips">
                    {alwaysAllow.map((tool) => (
                      <span className="rule-chip" key={tool}>
                        {tool}
                        <button
                          type="button"
                          onClick={() => setAlwaysAllow((current) => current.filter((t) => t !== tool))}
                          title={`Stop always allowing ${tool}`}
                        >
                          <X size={12} />
                        </button>
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="field-hint">No tools are always allowed. Every risky action asks first.</span>
                )}
                <span className="field-hint">
                  “Always allow” is added when you choose it in an approval card. Removing it makes dock
                  ask again.
                </span>
              </div>

              <div className="inline-note warn">
                <Shield size={15} />
                <span>
                  “Trust this session” in the top bar skips approvals for one session only. Use it when
                  you are watching dock work.
                </span>
              </div>
            </div>
          )}

          {tab === "about" && (
            <div className="settings-section">
              <div className="about-hero">
                <div className="about-mark">dock</div>
                <div>
                  <strong>Local agent harness</strong>
                  <span>
                    Version {config.version} · {config.platform}
                  </span>
                </div>
              </div>

              <div className="about-grid">
                <div>
                  <span>Data folder</span>
                  <code>{config.dataDir}</code>
                </div>
                <div>
                  <span>Node</span>
                  <code>{config.node}</code>
                </div>
                <div>
                  <span>Transport</span>
                  <code>localhost only</code>
                </div>
                <div>
                  <span>Session storage</span>
                  <code>plain JSON on disk</code>
                </div>
              </div>

              <div className="toggle-row">
                <div className="toggle-copy">
                  <span className="toggle-title">
                    {theme === "dark" ? <Moon size={15} /> : <Sun size={15} />}
                    Appearance
                  </span>
                  <span className="toggle-desc">Dark is easier on the eyes at 2am. Light is there too.</span>
                </div>
                <div className="segmented">
                  <button
                    type="button"
                    className={cx(theme === "dark" && "active")}
                    onClick={() => setTheme("dark")}
                  >
                    <Moon size={13} /> Dark
                  </button>
                  <button
                    type="button"
                    className={cx(theme === "light" && "active")}
                    onClick={() => setTheme("light")}
                  >
                    <Sun size={13} /> Light
                  </button>
                </div>
              </div>

              <div className="toggle-row">
                <div className="toggle-copy">
                  <span className="toggle-title">
                    <Sparkles size={15} />
                    Liquid glass
                  </span>
                  <span className="toggle-desc">
                    Frosted, translucent surfaces on the sidebar, top bar and composer.
                  </span>
                </div>
                <Switch checked={glass} onChange={setGlass} label="Liquid glass" />
              </div>

              <div className="inline-note">
                <Info size={15} />
                <span>
                  dock binds to 127.0.0.1 and requires a client header for mutations. Your sessions,
                  keys and audit log never leave this machine unless a model provider receives the
                  conversation you send it.
                </span>
              </div>

              <div className="about-links">
                <a href="https://github.com" target="_blank" rel="noreferrer">
                  Documentation <ChevronRight size={12} />
                </a>
                <button
                  type="button"
                  className="about-danger"
                  onClick={() => {
                    setAlwaysAllow([]);
                    onToast("warn", "Cleared always-allow rules. Save to apply.");
                  }}
                >
                  <Trash2 size={12} /> Clear always-allow rules
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="modal-foot">
          {saveError && <span className="save-error">{saveError}</span>}
          <span className="modal-foot-spacer" />
          <button className="btn btn-ghost" type="button" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button className="btn btn-primary" type="button" onClick={() => void save()} disabled={saving}>
            {saving ? <span className="btn-spinner" /> : <Check size={15} />}
            Save changes
          </button>
        </div>
      </div>
    </div>
  );
}

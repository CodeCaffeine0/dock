import { useEffect, useRef, useState } from "react";
import { ArrowUp, Folder, Lock, Sparkles, Square, Unlock } from "lucide-react";
import type { PublicConfig } from "../../shared/types";
import { modelLabel, shortPath } from "../lib";

export function Composer({
  config,
  running,
  seed,
  seedNonce,
  onSend,
  onStop,
  onOpenSettings,
  placeholder,
}: {
  config: PublicConfig;
  running: boolean;
  seed: string;
  seedNonce: number;
  onSend: (text: string) => Promise<boolean>;
  onStop: () => void;
  onOpenSettings: () => void;
  placeholder: string;
}) {
  const [value, setValue] = useState("");
  const [sending, setSending] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(220, Math.max(24, el.scrollHeight))}px`;
  }, [value]);

  useEffect(() => {
    if (!seed) return;
    setValue(seed);
    requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  }, [seed, seedNonce]);

  useEffect(() => {
    if (!running) ref.current?.focus();
  }, [running]);

  const submit = async () => {
    const text = value.trim();
    if (!text || running || sending) return;
    if (text === "/settings") {
      setValue("");
      onOpenSettings();
      return;
    }
    setSending(true);
    try {
      const ok = await onSend(text);
      if (ok) setValue("");
    } finally {
      setSending(false);
    }
  };

  const disabled = running || sending;

  return (
    <div className="composer-wrap">
      <div className={`composer${running ? " is-running" : ""}`}>
        <textarea
          ref={ref}
          className="composer-input"
          value={value}
          rows={1}
          placeholder={running ? "dock is working…" : placeholder}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void submit();
            }
          }}
          disabled={sending}
          spellCheck={false}
          aria-label="Message dock"
        />
        <div className="composer-bar">
          <div className="composer-left">
            <button className="chip chip-button" type="button" onClick={onOpenSettings} title="Change model">
              <Sparkles size={13} />
              <span className="chip-text">{modelLabel(config.provider, config.model)}</span>
            </button>
            <span className="chip" title={config.sandbox ? "File tools stay inside the workspace" : "File tools can reach the whole PC"}>
              {config.sandbox ? <Lock size={12} /> : <Unlock size={12} />}
              <span className="chip-text">{config.sandbox ? "Sandbox" : "Full access"}</span>
            </span>
            <span className="chip chip-muted" title={config.workspace}>
              <Folder size={12} />
              <span className="chip-text">{shortPath(config.workspace)}</span>
            </span>
          </div>
          <div className="composer-right">
            {!running && <span className="composer-hint">Enter to send · Shift+Enter for a new line</span>}
            {running ? (
              <button className="send-btn stop" type="button" onClick={onStop} title="Stop">
                <Square size={14} fill="currentColor" />
              </button>
            ) : (
              <button
                className="send-btn"
                type="button"
                onClick={() => void submit()}
                disabled={!value.trim() || sending}
                title="Send"
              >
                {sending ? <span className="btn-spinner" /> : <ArrowUp size={17} />}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

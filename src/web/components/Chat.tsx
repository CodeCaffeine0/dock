import { useEffect, useRef, useState } from "react";
import { ArrowDown, Check, Copy, Sparkles, User } from "lucide-react";
import type { ChatMessage, PublicConfig, Session, SessionStatus } from "../../shared/types";
import { clockTime, cx } from "../lib";
import { EmptyState } from "./EmptyState";
import { Logo } from "./Logo";
import { Markdown } from "./Markdown";
import { ToolCard } from "./ToolCard";

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="msg-copy"
      title="Copy message"
      onClick={() => {
        navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1400);
        });
      }}
    >
      {copied ? <Check size={13} /> : <Copy size={13} />}
    </button>
  );
}

function Reasoning({ text }: { text: string }) {
  return (
    <details className="reasoning">
      <summary>
        <Sparkles size={12} />
        Reasoning
      </summary>
      <pre>{text}</pre>
    </details>
  );
}

function AssistantMessage({ message, streaming }: { message: ChatMessage; streaming: boolean }) {
  return (
    <div className="message assistant-message">
      <div className="msg-avatar assistant-avatar">
        <Logo size={20} />
      </div>
      <div className="msg-content">
        <div className="msg-head">
          <span className="msg-author">dock</span>
          <span className="msg-time">{clockTime(message.createdAt)}</span>
          {message.content && <CopyButton text={message.content} />}
        </div>
        {message.reasoning && <Reasoning text={message.reasoning} />}
        {message.content && (
          <div className={cx("msg-text", streaming && "is-streaming")}>
            <Markdown content={message.content} />
            {streaming && <span className="stream-caret" />}
          </div>
        )}
      </div>
    </div>
  );
}

function UserMessage({ message }: { message: ChatMessage }) {
  return (
    <div className="message user-message">
      <div className="msg-avatar user-avatar">
        <User size={15} />
      </div>
      <div className="msg-content">
        <div className="msg-head">
          <span className="msg-author">you</span>
          <span className="msg-time">{clockTime(message.createdAt)}</span>
        </div>
        <div className="msg-text user-text">{message.content}</div>
      </div>
    </div>
  );
}

export function Chat({
  session,
  loading,
  status,
  config,
  onPick,
  onOpenSettings,
}: {
  session: Session | null;
  loading: boolean;
  status: SessionStatus;
  config: PublicConfig;
  onPick: (text: string) => void;
  onOpenSettings: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const [atBottom, setAtBottom] = useState(true);

  const messages = session?.messages ?? [];
  const last = messages[messages.length - 1];
  const thinking =
    status === "running" &&
    (!last ||
      last.role === "user" ||
      (last.role === "assistant" && !last.content && !last.reasoning) ||
      (last.role === "tool" && last.status === "running" && !last.content));

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (!messages.length) return;
    if (stickRef.current) el.scrollTop = el.scrollHeight;
  }, [messages, status]);

  useEffect(() => {
    stickRef.current = true;
    setAtBottom(true);
    const el = scrollRef.current;
    if (el && (session?.messages.length ?? 0) > 0) el.scrollTop = el.scrollHeight;
  }, [session?.id]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
    stickRef.current = near;
    setAtBottom(near);
  };

  const jump = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickRef.current = true;
    setAtBottom(true);
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  return (
    <div className="chat-scroll" ref={scrollRef} onScroll={onScroll}>
      <div className="chat-inner">
        {session?.error && status === "error" && (
          <div className="error-banner">
            <strong>dock hit an error</strong>
            <span>{session.error}</span>
          </div>
        )}

        {loading && !session && (
          <div className="chat-loading">
            <span className="skeleton-line wide" />
            <span className="skeleton-line" />
            <span className="skeleton-line short" />
          </div>
        )}

        {!loading && (!session || messages.length === 0) && (
          <EmptyState config={config} onPick={onPick} onOpenSettings={onOpenSettings} />
        )}

        {session &&
          messages.map((message, index) => {
            if (message.role === "tool") return <ToolCard key={message.id} message={message} />;
            if (message.role === "user") return <UserMessage key={message.id} message={message} />;
            if (!message.content.trim() && !message.reasoning) return null;
            return (
              <AssistantMessage
                key={message.id}
                message={message}
                streaming={
                  status === "running" &&
                  index === messages.length - 1 &&
                  Boolean(message.content)
                }
              />
            );
          })}

        {thinking && (
          <div className="thinking-row">
            <span className="msg-avatar assistant-avatar">
              <Logo size={20} />
            </span>
            <span className="thinking-bubble">
              <span className="thinking-dot" />
              <span className="thinking-dot" />
              <span className="thinking-dot" />
            </span>
          </div>
        )}
      </div>

      {!atBottom && messages.length > 0 && (
        <button className="jump-bottom" type="button" onClick={jump} title="Jump to latest">
          <ArrowDown size={15} />
        </button>
      )}
    </div>
  );
}

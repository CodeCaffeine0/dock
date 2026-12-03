import { useState } from "react";
import { CornerDownLeft, MessageSquare, Send } from "lucide-react";
import type { AskRequest } from "../../shared/types";

export function QuestionCard({
  question,
  onSubmit,
}: {
  question: AskRequest;
  onSubmit: (answer: string) => Promise<void>;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  const send = async (answer: string) => {
    if (!answer.trim() || busy) return;
    setBusy(true);
    try {
      await onSubmit(answer);
      setText("");
      setSelected([]);
    } finally {
      setBusy(false);
    }
  };

  const toggle = (option: string) => {
    if (question.multiple) {
      setSelected((current) =>
        current.includes(option) ? current.filter((o) => o !== option) : [...current, option],
      );
    } else {
      void send(option);
    }
  };

  return (
    <div className="question-card">
      <div className="question-head">
        <span className="question-icon">
          <MessageSquare size={17} />
        </span>
        <div>
          <strong>dock has a question</strong>
          <span>It paused the run and is waiting for you.</span>
        </div>
      </div>
      <p className="question-text">{question.question}</p>
      {question.options && question.options.length > 0 && (
        <div className="question-options">
          {question.options.map((option) => {
            const active = selected.includes(option);
            return (
              <button
                key={option}
                type="button"
                className={`option-chip${active ? " selected" : ""}`}
                disabled={busy}
                onClick={() => toggle(option)}
              >
                {active && <span className="option-check">✓</span>}
                {option}
              </button>
            );
          })}
          {question.multiple && (
            <button
              type="button"
              className="btn btn-primary btn-small"
              disabled={!selected.length || busy}
              onClick={() => send(selected.join(", "))}
            >
              Send selection
            </button>
          )}
        </div>
      )}
      <form
        className="question-input"
        onSubmit={(event) => {
          event.preventDefault();
          void send(text);
        }}
      >
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="Or type an answer…"
          disabled={busy}
          autoFocus
        />
        <button type="submit" className="icon-btn" disabled={!text.trim() || busy} title="Send answer">
          {busy ? <span className="btn-spinner" /> : <Send size={15} />}
        </button>
      </form>
      <div className="question-hint">
        <CornerDownLeft size={11} /> Enter to send
      </div>
    </div>
  );
}

import { Check, Circle, ListTodo, Loader2 } from "lucide-react";
import type { Todo } from "../../shared/types";
import { formatNumber } from "../lib";

export function PlanPanel({
  todos,
  usage,
  messageCount,
  running,
}: {
  todos: Todo[];
  usage: { input: number; output: number };
  messageCount: number;
  running: boolean;
}) {
  const done = todos.filter((todo) => todo.status === "completed").length;
  const percent = todos.length ? Math.round((done / todos.length) * 100) : 0;

  return (
    <section className="panel plan-panel">
      <div className="panel-head">
        <div className="panel-title">
          <ListTodo size={15} />
          <span>Plan</span>
        </div>
        {todos.length > 0 && (
          <span className="panel-count">
            {done}/{todos.length}
          </span>
        )}
      </div>

      {todos.length > 0 ? (
        <>
          <div className="plan-progress">
            <span style={{ width: `${percent}%` }} />
          </div>
          <div className="plan-list">
            {todos.map((todo) => (
              <div key={todo.id} className={`plan-item plan-${todo.status}`}>
                <span className="plan-icon">
                  {todo.status === "completed" ? (
                    <Check size={13} />
                  ) : todo.status === "in_progress" ? (
                    <Loader2 size={13} className={running ? "spin" : ""} />
                  ) : (
                    <Circle size={11} />
                  )}
                </span>
                <span className="plan-text">{todo.content}</span>
              </div>
            ))}
          </div>
        </>
      ) : (
        <div className="panel-empty">
          <span className="panel-empty-icon">
            <ListTodo size={18} />
          </span>
          <p>No plan yet.</p>
          <span>dock writes one for multi-step tasks and updates it as it works.</span>
        </div>
      )}

      <div className="panel-foot">
        <span>{formatNumber(messageCount)} messages</span>
        <span>
          {formatNumber(usage.input + usage.output)} tokens
        </span>
      </div>
    </section>
  );
}

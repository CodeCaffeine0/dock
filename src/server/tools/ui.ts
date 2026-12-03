import type { Todo, TodoStatus } from "../../shared/types.js";
import type { ToolDefinition } from "./types.js";
import { ToolError, argBool, argString } from "./types.js";

function parseTodos(value: unknown): { content: string; status: TodoStatus }[] {
  let list: unknown = value;
  if (typeof value === "string") {
    try {
      list = JSON.parse(value);
    } catch {
      throw new ToolError("todos must be an array of {content, status} objects.");
    }
  }
  if (!Array.isArray(list)) throw new ToolError("todos must be an array.");
  return list.slice(0, 60).map((item) => {
    if (typeof item === "string") return { content: item, status: "pending" as TodoStatus };
    const obj = item as Record<string, unknown>;
    const content = String(obj.content ?? obj.title ?? obj.task ?? "").trim();
    const raw = String(obj.status ?? "pending").toLowerCase().replace(/\s+/g, "_");
    const status: TodoStatus =
      raw === "completed" || raw === "done" ? "completed" : raw === "in_progress" || raw === "active" || raw === "doing" ? "in_progress" : "pending";
    return { content, status };
  }).filter((t) => t.content);
}

const updateTodos: ToolDefinition = {
  name: "update_todos",
  description:
    "Maintain a short plan for the current task. Pass the full list each time. Use for any task with 3+ steps; keep exactly one item in_progress, and mark items completed as you finish them.",
  risk: "low",
  parameters: {
    type: "object",
    properties: {
      todos: {
        type: "array",
        description: "The complete plan. Each item: {content, status: pending|in_progress|completed}.",
        items: {
          type: "object",
          properties: {
            content: { type: "string" },
            status: { type: "string", enum: ["pending", "in_progress", "completed"] },
          },
          required: ["content", "status"],
        },
      },
    },
    required: ["todos"],
  },
  async run(args, ctx) {
    const parsed = parseTodos(args.todos);
    if (!parsed.length) throw new ToolError("todos cannot be empty. To clear the plan, pass one completed item or just leave it.");
    const existing = ctx.session.todos;
    const todos: Todo[] = parsed.map((t, i) => {
      const match = existing.find((e) => e.content === t.content);
      return { id: match?.id ?? `todo_${Date.now().toString(36)}_${i}`, content: t.content, status: t.status };
    });
    await ctx.setTodos(todos);
    const done = todos.filter((t) => t.status === "completed").length;
    return {
      content: `Plan updated — ${done}/${todos.length} complete:\n${todos
        .map((t) => `- [${t.status === "completed" ? "x" : t.status === "in_progress" ? ">" : " "}] ${t.content}`)
        .join("\n")}`,
      summary: `${done}/${todos.length} steps done`,
    };
  },
};

const askUser: ToolDefinition = {
  name: "ask_user",
  description:
    "Ask the user a question and wait for their answer. Use only when you are genuinely blocked or a choice matters (destructive action, ambiguous request, missing credential). Prefer sensible defaults and keep moving otherwise.",
  risk: "low",
  parameters: {
    type: "object",
    properties: {
      question: { type: "string", description: "The question to ask." },
      options: {
        type: "array",
        items: { type: "string" },
        description: "Optional suggested answers.",
      },
      multiple: { type: "boolean", description: "Allow selecting more than one option." },
    },
    required: ["question"],
  },
  async run(args, ctx) {
    const question = argString(args, "question", { required: true });
    const options = Array.isArray(args.options)
      ? args.options.map((o) => String(o)).filter(Boolean).slice(0, 8)
      : undefined;
    const answer = await ctx.askUser({
      question,
      options,
      multiple: argBool(args, "multiple"),
    });
    return { content: `The user answered: ${answer || "(no answer)"}`, summary: "Asked the user" };
  },
};

export const uiTools: ToolDefinition[] = [updateTodos, askUser];

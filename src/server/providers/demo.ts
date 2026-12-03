import type { ToolCall, Todo } from "../../shared/types.js";
import type { StreamRequest, StreamResult } from "./types.js";
import { sleep } from "../util.js";

function call(name: string, args: Record<string, unknown>, index: number): ToolCall {
  return { id: `call_demo_${Date.now().toString(36)}_${index}`, name, args };
}

function planCall(todos: Todo[], index: number): ToolCall {
  return call(
    "update_todos",
    { todos: todos.map(({ content, status }) => ({ content, status })) },
    index,
  );
}

interface Intent {
  call: ToolCall;
  label: string;
  plan: string;
}

function classify(user: string): Intent | null {
  const text = user.toLowerCase();
  if (/screenshot|screen ?shot|capture.*(screen|display)|what.*(on my|see on).*screen|look at my (screen|desktop)/.test(text)) {
    return { call: call("screenshot", {}, 1), label: "Capture the screen", plan: "Take a screenshot" };
  }
  if (/system|cpu|memory|ram\b|specs?\b|machine|how.*(pc|computer).*(doing|going)|performance/.test(text)) {
    return { call: call("system_info", {}, 1), label: "Check the machine", plan: "Inspect system stats" };
  }
  if (/process|task manager|what.*running|memory hog/.test(text)) {
    return { call: call("list_processes", {}, 1), label: "Look at running processes", plan: "List top processes" };
  }
  if (/clipboard|copy|paste/.test(text)) {
    return { call: call("clipboard", { action: "get" }, 1), label: "Read the clipboard", plan: "Read the clipboard" };
  }
  if (/windows?\b|focus|switch.*app|open apps/.test(text)) {
    return { call: call("computer", { action: "windows" }, 1), label: "List open windows", plan: "List open windows" };
  }
  if (/notif|ping me|toast/.test(text)) {
    return {
      call: call("notify", { title: "dock", message: "This is a real Windows notification from dock." }, 1),
      label: "Send a notification",
      plan: "Send a test notification",
    };
  }
  if (/files?|folders?|workspace|directory|what.*in my/.test(text)) {
    return { call: call("list_dir", {}, 1), label: "Look at the workspace", plan: "List workspace files" };
  }
  if (/time|date/.test(text)) {
    return {
      call: call("run_shell", { command: "Get-Date -Format 'dddd, MMMM d yyyy HH:mm'" }, 1),
      label: "Check the clock",
      plan: "Run a PowerShell command",
    };
  }
  if (/plan|todo|steps/.test(text)) {
    return {
      call: planCall(
        [
          { id: "t1", content: "Inspect the workspace", status: "pending" },
          { id: "t2", content: "Make the change", status: "pending" },
          { id: "t3", content: "Verify and summarize", status: "pending" },
        ],
        1,
      ),
      label: "Write a plan",
      plan: "Create a plan",
    };
  }
  return null;
}

function summarize(toolNames: string[]): string {
  const names = new Set(toolNames);
  if (names.has("screenshot")) {
    return "That's your screen right now — the capture is in the card above. The demo engine can't see pixels, but a vision model connected in Settings could.";
  }
  if (names.has("system_info")) {
    return "That's the live state of your machine, pulled straight from Windows. Everything in this app runs locally.";
  }
  if (names.has("list_dir")) {
    return "That's the real contents of the workspace. File tools are sandboxed here — anything outside needs explicit approval or full access.";
  }
  if (names.has("list_processes")) {
    return "These are your actual processes, sorted by memory. Nothing left your PC to produce this.";
  }
  if (names.has("clipboard")) {
    return "That's what was on your clipboard. Clipboard access is approval-gated for a reason.";
  }
  if (names.has("computer")) {
    return "Those are your real windows. With a model connected, dock can focus one, click, and type into it.";
  }
  if (names.has("notify")) {
    return "You should have seen a Windows notification. That's a real OS-level side effect from a tool call.";
  }
  if (names.has("run_shell")) {
    return "The command ran through PowerShell with your user permissions. Risky tools like this always ask first.";
  }
  if (names.has("update_todos")) {
    return "I've put that plan in the sidebar. A real model uses it to stay on track across a long task.";
  }
  return "Done. Every tool call above really happened on your machine.";
}

const INTRO = `Hi — I'm **dock**, running in demo mode.

I can't reason like a real model yet, but everything else here is real: the tools, the sandbox, the approval prompts, the audit log. Try one of these:

- **take a screenshot**
- **what's my system doing?**
- **list my workspace**
- **show my open windows**
- **read my clipboard**
- **what time is it?**

When you're ready, open **Settings** and connect OpenAI, Anthropic, OpenRouter, Groq, or a local Ollama model. Then this becomes a full agent that can actually work on your PC.`;

export async function demoProvider(req: StreamRequest): Promise<StreamResult> {
  const last = req.messages[req.messages.length - 1];
  const user = [...req.messages].reverse().find((m) => m.role === "user")?.content ?? "";
  const toolMessages = req.messages.filter((m) => m.role === "tool");
  const toolNames = toolMessages.map((m) => m.name ?? "");

  let text = "";
  const toolCalls: ToolCall[] = [];

  if (last?.role === "tool") {
    const lastTool = last.name ?? "";
    if (lastTool === "update_todos" && toolMessages.length > 1) {
      // Plan was completed after the real work; wrap up.
      text = summarize(toolNames);
    } else if (lastTool === "update_todos") {
      text = summarize(toolNames);
    } else {
      toolCalls.push(
        planCall(
          [
            { id: "d1", content: "Understand the request", status: "completed" },
            { id: "d2", content: "Run the tool", status: "completed" },
            { id: "d3", content: "Summarize the result", status: "completed" },
          ],
          toolCalls.length,
        ),
      );
      text = "";
    }
  } else {
    const intent = classify(user);
    if (intent) {
      toolCalls.push(
        planCall(
          [
            { id: "d1", content: "Understand the request", status: "completed" },
            { id: "d2", content: intent.plan, status: "in_progress" },
            { id: "d3", content: "Summarize the result", status: "pending" },
          ],
          toolCalls.length,
        ),
      );
      toolCalls.push(intent.call);
      text = `On it — ${intent.label.toLowerCase()}.`;
    } else {
      text = INTRO;
    }
  }

  const tokens = text.match(/\S+\s*/g) ?? [];
  for (const token of tokens) {
    if (req.signal.aborted) throw new DOMException("Aborted", "AbortError");
    req.onDelta({ content: token });
    await sleep(9);
  }

  const inputChars = req.messages.reduce((sum, m) => sum + m.content.length, 0);
  return {
    text,
    toolCalls,
    usage: { input: Math.ceil(inputChars / 4), output: Math.ceil(text.length / 4) },
    finishReason: toolCalls.length ? "tool_calls" : "stop",
  };
}

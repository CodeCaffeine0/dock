import os from "node:os";
import type { ChatMessage, DockEvent, Session, Todo, ToolCall } from "../shared/types.js";
import type { StoredConfig } from "./config.js";
import type { ConfigStore } from "./config.js";
import type { SessionStore } from "./store.js";
import type { AuditLog } from "./audit.js";
import type { ApprovalBroker, QuestionBroker } from "./approvals.js";
import type { EventHub } from "./events.js";
import type { ProviderMessage } from "./providers/types.js";
import type { ToolContext } from "./tools/types.js";
import { providerToolSchemas, getTool } from "./tools/index.js";
import { assessTool } from "./policy.js";
import { streamChat } from "./providers/index.js";
import { toolMessage, titleFromMessage } from "./store.js";
import { truncate, uid } from "./util.js";

interface AgentDeps {
  store: SessionStore;
  config: ConfigStore;
  audit: AuditLog;
  approvals: ApprovalBroker;
  questions: QuestionBroker;
  hub: EventHub;
}

function isAbort(err: unknown): boolean {
  return (
    (err instanceof Error && (err.name === "AbortError" || err.message === "This operation was aborted")) ||
    (typeof DOMException !== "undefined" && err instanceof DOMException && err.name === "AbortError")
  );
}

export class AgentRunner {
  private running = new Map<string, AbortController>();
  private deps: AgentDeps;

  constructor(deps: AgentDeps) {
    this.deps = deps;
  }

  isRunning(sessionId: string): boolean {
    return this.running.has(sessionId);
  }

  stop(sessionId: string): void {
    this.deps.approvals.cancelSession(sessionId);
    this.deps.questions.cancelSession(sessionId);
    this.running.get(sessionId)?.abort();
  }

  stopAll(): void {
    for (const sessionId of [...this.running.keys()]) this.stop(sessionId);
  }

  async start(session: Session, text: string): Promise<void> {
    if (this.running.has(session.id)) throw new Error("This session is already running.");
    const controller = new AbortController();
    this.running.set(session.id, controller);
    const signal = controller.signal;

    try {
      const isFirst = !session.messages.some((m) => m.role === "user");
      const userMessage: ChatMessage = {
        id: uid("msg"),
        role: "user",
        content: text,
        createdAt: Date.now(),
      };
      session.messages.push(userMessage);
      if (isFirst || session.title === "New session") session.title = titleFromMessage(text);
      session.status = "running";
      session.error = undefined;
      await this.deps.store.save(session);
      this.emit(session.id, { type: "message.add", message: userMessage });
      this.emit(session.id, { type: "status", status: "running" });

      await this.loop(session, signal);
      if (!signal.aborted) session.status = "idle";
    } catch (err) {
      if (signal.aborted || isAbort(err)) {
        session.status = "idle";
        this.emit(session.id, { type: "toast", level: "info", message: "Stopped." });
      } else {
        session.status = "error";
        session.error = (err as Error).message || String(err);
        this.emit(session.id, { type: "status", status: "error", error: session.error });
        this.emit(session.id, { type: "toast", level: "error", message: session.error });
      }
    } finally {
      this.running.delete(session.id);
      if (session.status !== "error") session.status = "idle";
      try {
        await this.deps.store.save(session);
      } catch {}
      this.emit(session.id, { type: "status", status: session.status, error: session.error });
    }
  }

  private async loop(session: Session, signal: AbortSignal): Promise<void> {
    const config = this.deps.config.get();
    for (let step = 0; step < config.maxSteps; step++) {
      if (signal.aborted) return;
      const messages = this.buildMessages(session, config);
      const assistant: ChatMessage = {
        id: uid("msg"),
        role: "assistant",
        content: "",
        createdAt: Date.now(),
        model: config.model,
      };
      session.messages.push(assistant);
      await this.deps.store.save(session);
      this.emit(session.id, { type: "message.add", message: assistant });

      const result = await streamChat({
        config,
        apiKey: this.deps.config.getApiKey(),
        messages,
        tools: providerToolSchemas(),
        signal,
        onDelta: (delta) => {
          if (delta.content) {
            assistant.content += delta.content;
            this.emit(session.id, {
              type: "message.delta",
              messageId: assistant.id,
              delta: delta.content,
            });
          }
          if (delta.reasoning) {
            assistant.reasoning = (assistant.reasoning ?? "") + delta.reasoning;
            this.emit(session.id, {
              type: "message.delta",
              messageId: assistant.id,
              delta: delta.reasoning,
              field: "reasoning",
            });
          }
        },
      });

      assistant.content = result.text;
      if (result.reasoning) assistant.reasoning = result.reasoning;
      if (result.toolCalls.length) assistant.toolCalls = result.toolCalls;
      if (result.usage) {
        session.usage.input += result.usage.input || 0;
        session.usage.output += result.usage.output || 0;
        this.emit(session.id, { type: "usage", input: session.usage.input, output: session.usage.output });
      }
      await this.deps.store.save(session);
      this.emit(session.id, { type: "message.update", message: assistant });

      if (!result.toolCalls.length) return;

      for (const call of result.toolCalls) {
        if (signal.aborted) return;
        await this.executeTool(session, call, signal);
      }
    }

    const note: ChatMessage = {
      id: uid("msg"),
      role: "assistant",
      content: `_I stopped after ${config.maxSteps} steps. Ask me to continue if you want me to keep going._`,
      createdAt: Date.now(),
      model: config.model,
    };
    session.messages.push(note);
    await this.deps.store.save(session);
    this.emit(session.id, { type: "message.add", message: note });
    this.emit(session.id, {
      type: "toast",
      level: "warn",
      message: `Step limit reached (${config.maxSteps}).`,
    });
  }

  private async executeTool(session: Session, call: ToolCall, signal: AbortSignal): Promise<void> {
    const config = this.deps.config.get();
    const message = toolMessage({ toolCallId: call.id, name: call.name, args: call.args });
    session.messages.push(message);
    await this.deps.store.save(session);
    this.emit(session.id, { type: "message.add", message });

    const tool = getTool(call.name);
    const started = Date.now();
    if (!tool) {
      message.status = "error";
      message.content = `Unknown tool "${call.name}".`;
      message.meta = { summary: "Unknown tool", durationMs: 0 };
      await this.finishTool(session, message);
      return;
    }

    const assessment = assessTool(tool, call.args, config, session);
    if (assessment.decision === "ask") {
      const pending = this.deps.approvals.create(
        session.id,
        tool.name,
        call.args,
        tool.risk,
        assessment.reason,
      );
      this.emit(session.id, { type: "approval.request", approval: pending.request });
      this.deps.audit.append({
        sessionId: session.id,
        tool: tool.name,
        args: call.args,
        outcome: "approval",
        detail: assessment.reason,
      });
      const choice = await pending.decision;
      this.emit(session.id, {
        type: "approval.resolved",
        id: pending.request.id,
        decision: choice,
      });
      if (choice === "always") {
        await this.deps.config.allowTool(tool.name);
        this.emit(session.id, {
          type: "toast",
          level: "info",
          message: `Always allowing ${tool.name}. You can change this in Settings.`,
        });
      }
      if (choice !== "allow" && choice !== "always") {
        message.status = "denied";
        message.content = `The user denied this action. (${assessment.reason}) Do not retry it without asking the user.`;
        message.meta = { summary: "Denied by user", durationMs: Date.now() - started };
        this.deps.audit.append({
          sessionId: session.id,
          tool: tool.name,
          args: call.args,
          outcome: "denied",
          detail: assessment.reason,
        });
        await this.finishTool(session, message);
        return;
      }
    }

    if (signal.aborted) {
      message.status = "error";
      message.content = message.content || "Stopped by the user.";
      message.meta = { summary: "Stopped", durationMs: Date.now() - started };
      await this.finishTool(session, message);
      return;
    }

    const ctx: ToolContext = {
      session,
      config,
      workspace: session.workspace,
      dataDir: this.deps.config.dataDir,
      artifactsDir: this.deps.config.artifactsDir,
      signal,
      call,
      onOutput: (chunk) => {
        if (message.content.length >= 30_000) return;
        message.content += chunk;
        this.emit(session.id, {
          type: "message.delta",
          messageId: message.id,
          delta: chunk,
        });
      },
      setTodos: async (todos: Todo[]) => {
        session.todos = todos;
        await this.deps.store.save(session);
        this.emit(session.id, { type: "todos", todos });
      },
      askUser: async (options) => {
        const pending = this.deps.questions.create(
          session.id,
          options.question,
          options.options,
          Boolean(options.multiple),
        );
        this.emit(session.id, { type: "question.request", question: pending.request });
        const answer = await pending.decision;
        this.emit(session.id, { type: "question.resolved", id: pending.request.id });
        return answer;
      },
    };

    try {
      const result = await tool.run(call.args, ctx);
      const content = result.content || "(no output)";
      const truncated = content.length > 30_000;
      message.content = truncated ? truncate(content, 30_000) : content;
      message.status = result.isError ? "error" : "ok";
      message.meta = {
        summary: result.summary,
        diff: result.diff ? truncate(result.diff, 20_000) : undefined,
        image: result.image,
        durationMs: Date.now() - started,
        exitCode: result.exitCode,
        truncated: truncated || result.truncated,
      };
      this.deps.audit.append({
        sessionId: session.id,
        tool: tool.name,
        args: call.args,
        outcome: result.isError ? "error" : "ok",
        detail: result.summary,
        durationMs: Date.now() - started,
      });
    } catch (err) {
      const aborted = signal.aborted || isAbort(err);
      message.status = "error";
      message.content = aborted
        ? message.content || "Stopped by the user."
        : `Error: ${(err as Error).message || String(err)}`;
      message.meta = {
        summary: aborted ? "Stopped" : "Failed",
        durationMs: Date.now() - started,
      };
      this.deps.audit.append({
        sessionId: session.id,
        tool: tool.name,
        args: call.args,
        outcome: "error",
        detail: (err as Error).message,
        durationMs: Date.now() - started,
      });
    }
    await this.finishTool(session, message);
  }

  private async finishTool(session: Session, message: ChatMessage): Promise<void> {
    await this.deps.store.save(session);
    this.emit(session.id, { type: "message.update", message });
  }

  private buildMessages(session: Session, config: StoredConfig): ProviderMessage[] {
    const messages: ProviderMessage[] = [
      { role: "system", content: systemPrompt(session, config) },
    ];
    for (const message of session.messages) {
      if (message.role === "user") {
        messages.push({ role: "user", content: message.content });
      } else if (message.role === "assistant") {
        if (!message.content.trim() && !message.toolCalls?.length) continue;
        messages.push({
          role: "assistant",
          content: message.content,
          toolCalls: message.toolCalls,
        });
      } else if (message.role === "tool") {
        messages.push({
          role: "tool",
          content: message.content || "(no output)",
          toolCallId: message.toolCallId,
          name: message.name,
          isError: message.status === "error" || message.status === "denied",
        });
      }
    }
    return trimHistory(messages);
  }

  private emit(sessionId: string, event: DockEvent): void {
    this.deps.hub.emit(sessionId, event);
  }
}

function systemPrompt(session: Session, config: StoredConfig): string {
  const date = new Date().toLocaleString("en-US", { dateStyle: "full", timeStyle: "short" });
  return `You are dock, an AI agent running locally on the user's Windows PC. You can read and write files, run PowerShell, browse the web, and control the desktop — as the user, with their permission.

Environment
- OS: ${os.type()} ${os.release()} (${os.version()})
- User: ${os.userInfo().username} on ${os.hostname()}
- Workspace: ${session.workspace}
- Sandbox: ${config.sandbox ? "ON — file tools are limited to the workspace; paths outside need full access" : "OFF — file tools can reach the whole PC"}
- Shell: Windows PowerShell 5.1 (powershell.exe). Use PowerShell syntax, never bash. Quote paths with spaces.
- Date: ${date}
- The user sees every tool call and must approve risky ones (shell, desktop control, screenshots, clipboard, deletes).

How to work
1. Be direct. Do the work, then explain briefly. Don't narrate every step.
2. Inspect before you change. Read a file before editing it. Prefer edit_file for small changes and write_file for new files or full rewrites.
3. For tasks with 3+ steps, call update_todos and keep exactly one item in_progress. Mark items done as you go.
4. Verify. Run the tests, build, or command that proves it works. Re-read changed files. Never claim success without evidence.
5. If a tool fails, read the error and adapt. Don't repeat the same failing call.
6. Ask the user with ask_user only when genuinely blocked or when a choice has real consequences.
7. Never invent tool results or claim an action you did not take.
8. For questions about the machine (screen, windows, processes, clipboard, files), use the tools instead of guessing. Take a screenshot before clicking.
9. Use web_search/web_fetch for current information and cite the URLs.
10. Respect the sandbox. If a path is blocked, explain and ask the user to enable full access; never try to bypass it.
11. Destructive actions need clear intent. Never delete broadly, and never touch system folders.
12. Don't expose internal reasoning; keep the final answer tight and useful.

Style: GitHub-flavored Markdown. Short paragraphs. Use code blocks for commands and code. End with what changed and anything the user should verify.`;
}

function trimHistory(messages: ProviderMessage[], budget = 180_000): ProviderMessage[] {
  const size = (list: ProviderMessage[]) => list.reduce((sum, m) => sum + m.content.length + 200, 0);
  if (size(messages) <= budget) return messages;
  let copy = messages.map((m) =>
    m.role === "tool" && m.content.length > 8000
      ? { ...m, content: `${m.content.slice(0, 8000)}\n… (trimmed for context)` }
      : m,
  );
  while (size(copy) > budget) {
    const firstUser = copy.findIndex((m, i) => i > 0 && m.role === "user");
    if (firstUser < 0) break;
    const nextUser = copy.findIndex((m, i) => i > firstUser && m.role === "user");
    if (nextUser < 0) break;
    copy.splice(firstUser, nextUser - firstUser);
  }
  if (size(copy) > budget) {
    copy = copy.map((m) =>
      m.role === "tool" && m.content.length > 2000
        ? { ...m, content: `${m.content.slice(0, 2000)}\n… (trimmed for context)` }
        : m,
    );
  }
  return copy;
}

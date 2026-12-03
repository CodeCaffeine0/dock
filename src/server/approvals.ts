import type { ApprovalRequest, AskRequest, ToolRisk } from "../shared/types.js";
import { uid } from "./util.js";

interface PendingApproval {
  request: ApprovalRequest;
  resolve: (decision: "allow" | "always" | "deny") => void;
  timer: NodeJS.Timeout;
}

interface PendingQuestion {
  request: AskRequest;
  resolve: (answer: string) => void;
  timer: NodeJS.Timeout;
}

export class ApprovalBroker {
  private pending = new Map<string, PendingApproval>();

  create(
    sessionId: string,
    tool: string,
    args: Record<string, unknown>,
    risk: ToolRisk,
    reason: string,
    timeoutMs = 5 * 60_000,
  ): { request: ApprovalRequest; decision: Promise<"allow" | "always" | "deny"> } {
    const request: ApprovalRequest = {
      id: uid("apr"),
      sessionId,
      tool,
      args,
      risk,
      reason,
      createdAt: Date.now(),
    };
    const decision = new Promise<"allow" | "always" | "deny">((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(request.id);
        resolve("deny");
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(request.id, { request, resolve, timer });
    });
    return { request, decision };
  }

  request(
    sessionId: string,
    tool: string,
    args: Record<string, unknown>,
    risk: ToolRisk,
    reason: string,
    timeoutMs = 5 * 60_000,
  ): Promise<"allow" | "always" | "deny"> {
    return this.create(sessionId, tool, args, risk, reason, timeoutMs).decision;
  }

  resolve(id: string, decision: "allow" | "always" | "deny"): ApprovalRequest | undefined {
    const entry = this.pending.get(id);
    if (!entry) return undefined;
    clearTimeout(entry.timer);
    this.pending.delete(id);
    entry.resolve(decision);
    return entry.request;
  }

  cancelSession(sessionId: string): void {
    for (const [id, entry] of this.pending) {
      if (entry.request.sessionId === sessionId) {
        clearTimeout(entry.timer);
        this.pending.delete(id);
        entry.resolve("deny");
      }
    }
  }

  list(): ApprovalRequest[] {
    return [...this.pending.values()].map((p) => p.request);
  }
}

export class QuestionBroker {
  private pending = new Map<string, PendingQuestion>();

  create(
    sessionId: string,
    question: string,
    options: string[] | undefined,
    multiple: boolean,
    timeoutMs = 10 * 60_000,
  ): { request: AskRequest; decision: Promise<string> } {
    const request: AskRequest = {
      id: uid("ask"),
      sessionId,
      question,
      options,
      multiple,
      createdAt: Date.now(),
    };
    const decision = new Promise<string>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(request.id);
        resolve("");
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(request.id, { request, resolve, timer });
    });
    return { request, decision };
  }

  request(
    sessionId: string,
    question: string,
    options: string[] | undefined,
    multiple: boolean,
    timeoutMs = 10 * 60_000,
  ): Promise<string> {
    return this.create(sessionId, question, options, multiple, timeoutMs).decision;
  }

  answer(id: string, answer: string): AskRequest | undefined {
    const entry = this.pending.get(id);
    if (!entry) return undefined;
    clearTimeout(entry.timer);
    this.pending.delete(id);
    entry.resolve(answer);
    return entry.request;
  }

  cancelSession(sessionId: string): void {
    for (const [id, entry] of this.pending) {
      if (entry.request.sessionId === sessionId) {
        clearTimeout(entry.timer);
        this.pending.delete(id);
        entry.resolve("");
      }
    }
  }

  list(): AskRequest[] {
    return [...this.pending.values()].map((p) => p.request);
  }
}

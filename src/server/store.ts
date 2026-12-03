import fs from "node:fs/promises";
import path from "node:path";
import type { ChatMessage, Session, SessionSummary, Todo } from "../shared/types.js";
import { ensureDir, readJson, uid, writeJsonAtomic } from "./util.js";

const INDEX_FILE = "index.json";

export function titleFromMessage(text: string): string {
  const clean = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*_`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "New session";
  return clean.length > 56 ? `${clean.slice(0, 55)}…` : clean;
}

export class SessionStore {
  readonly dir: string;
  private index: SessionSummary[] = [];
  private cache = new Map<string, Session>();

  constructor(dir: string) {
    this.dir = dir;
  }

  async init(): Promise<void> {
    await ensureDir(this.dir);
    const stored = await readJson<SessionSummary[]>(path.join(this.dir, INDEX_FILE), []);
    const valid: SessionSummary[] = [];
    for (const summary of Array.isArray(stored) ? stored : []) {
      if (!summary?.id) continue;
      try {
        await fs.access(this.file(summary.id));
        valid.push(summary);
      } catch {
        // session file was deleted by hand
      }
    }
    this.index = valid.sort((a, b) => b.updatedAt - a.updatedAt);
    for (const summary of this.index) {
      if (summary.status === "running") {
        summary.status = "idle";
        try {
          const session = await this.get(summary.id);
          session.status = "idle";
          for (const message of session.messages) {
            if (message.role === "tool" && message.status === "running") {
              message.status = "error";
              message.content = message.content || "Interrupted when dock restarted.";
            }
          }
          await this.save(session, false);
        } catch {}
      }
    }
    await this.persistIndex();
  }

  list(): SessionSummary[] {
    return [...this.index].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async create(workspace: string): Promise<Session> {
    const now = Date.now();
    const session: Session = {
      id: uid("ses"),
      title: "New session",
      createdAt: now,
      updatedAt: now,
      status: "idle",
      workspace,
      messageCount: 0,
      trusted: false,
      messages: [],
      todos: [],
      usage: { input: 0, output: 0 },
    };
    this.cache.set(session.id, session);
    await this.save(session);
    return session;
  }

  async get(id: string): Promise<Session> {
    if (!/^ses_[a-f0-9]{18}$/.test(id)) throw new Error("Invalid session id");
    const cached = this.cache.get(id);
    if (cached) return cached;
    const session = await readJson<Session | null>(this.file(id), null);
    if (!session) throw new Error("Session not found");
    session.todos ??= [];
    session.messages ??= [];
    session.usage ??= { input: 0, output: 0 };
    this.cache.set(id, session);
    return session;
  }

  async save(session: Session, bump = true): Promise<void> {
    if (bump) session.updatedAt = Date.now();
    session.messageCount = session.messages.length;
    this.cache.set(session.id, session);
    await writeJsonAtomic(this.file(session.id), session);
    const summary = toSummary(session);
    const existing = this.index.findIndex((s) => s.id === session.id);
    if (existing >= 0) this.index[existing] = summary;
    else this.index.unshift(summary);
    this.index.sort((a, b) => b.updatedAt - a.updatedAt);
    await this.persistIndex();
  }

  async update(
    id: string,
    patch: { title?: string; trusted?: boolean; workspace?: string; todos?: Todo[] },
  ): Promise<Session> {
    const session = await this.get(id);
    if (patch.title != null) session.title = patch.title.slice(0, 120);
    if (patch.trusted != null) session.trusted = patch.trusted;
    if (patch.workspace) session.workspace = patch.workspace;
    if (patch.todos) session.todos = patch.todos;
    await this.save(session);
    return session;
  }

  async remove(id: string): Promise<void> {
    this.cache.delete(id);
    this.index = this.index.filter((s) => s.id !== id);
    await this.persistIndex();
    try {
      await fs.unlink(this.file(id));
    } catch {}
  }

  private file(id: string): string {
    return path.join(this.dir, `${id}.json`);
  }

  private async persistIndex(): Promise<void> {
    await writeJsonAtomic(path.join(this.dir, INDEX_FILE), this.index);
  }
}

export function toSummary(session: Session): SessionSummary {
  return {
    id: session.id,
    title: session.title,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    status: session.status,
    workspace: session.workspace,
    messageCount: session.messages.length,
    trusted: session.trusted,
  };
}

export function toolMessage(opts: {
  toolCallId: string;
  name: string;
  args: Record<string, unknown>;
}): ChatMessage {
  return {
    id: uid("msg"),
    role: "tool",
    content: "",
    createdAt: Date.now(),
    toolCallId: opts.toolCallId,
    name: opts.name,
    args: opts.args,
    status: "running",
  };
}

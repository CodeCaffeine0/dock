import fs from "node:fs/promises";
import path from "node:path";
import type { AuditEntry } from "../shared/types.js";
import { ensureDir, uid } from "./util.js";

export class AuditLog {
  private file: string;
  private queue: Promise<void> = Promise.resolve();

  constructor(file: string) {
    this.file = file;
  }

  append(entry: Omit<AuditEntry, "id" | "at"> & { id?: string; at?: number }): void {
    const record: AuditEntry = {
      id: entry.id ?? uid("aud"),
      at: entry.at ?? Date.now(),
      ...entry,
    };
    const line = `${JSON.stringify(record)}\n`;
    this.queue = this.queue
      .then(async () => {
        await ensureDir(path.dirname(this.file));
        await fs.appendFile(this.file, line, "utf8");
      })
      .catch(() => {});
  }

  async read(limit = 100): Promise<AuditEntry[]> {
    try {
      const stat = await fs.stat(this.file);
      const handle = await fs.open(this.file, "r");
      const max = 2 * 1024 * 1024;
      const start = Math.max(0, stat.size - max);
      const buf = Buffer.alloc(stat.size - start);
      await handle.read(buf, 0, buf.length, start);
      await handle.close();
      const lines = buf
        .toString("utf8")
        .split(/\r?\n/)
        .filter(Boolean);
      const entries: AuditEntry[] = [];
      for (const line of lines.slice(-limit)) {
        try {
          entries.push(JSON.parse(line) as AuditEntry);
        } catch {}
      }
      return entries.reverse();
    } catch {
      return [];
    }
  }
}

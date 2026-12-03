import type { DockEvent } from "../shared/types.js";

type Send = (event: DockEvent) => void;

export class EventHub {
  private clients = new Map<string, Set<Send>>();

  subscribe(sessionId: string, send: Send): () => void {
    let set = this.clients.get(sessionId);
    if (!set) {
      set = new Set();
      this.clients.set(sessionId, set);
    }
    set.add(send);
    return () => {
      set!.delete(send);
      if (set!.size === 0) this.clients.delete(sessionId);
    };
  }

  emit(sessionId: string, event: DockEvent): void {
    const set = this.clients.get(sessionId);
    if (!set) return;
    for (const send of set) {
      try {
        send(event);
      } catch {}
    }
  }

  count(sessionId: string): number {
    return this.clients.get(sessionId)?.size ?? 0;
  }
}

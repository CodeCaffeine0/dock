import type {
  AuditEntry,
  ApprovalRequest,
  AskRequest,
  Bootstrap,
  DockConfig,
  ModelInfo,
  PublicConfig,
  Session,
  SessionSummary,
  SystemSnapshot,
} from "../shared/types";

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    cache: "no-store",
    headers: {
      "content-type": "application/json",
      "x-dock-client": "1",
      ...(init.headers ?? {}),
    },
  });
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) message = data.error;
    } catch {}
    throw new Error(message);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  bootstrap: () => request<Bootstrap>("/api/bootstrap"),
  listSessions: () => request<{ sessions: SessionSummary[] }>("/api/sessions"),
  pending: () =>
    request<{ approvals: ApprovalRequest[]; questions: AskRequest[]; sessions: SessionSummary[] }>(
      "/api/pending",
    ),
  createSession: (workspace?: string) =>
    request<{ session: Session }>("/api/sessions", {
      method: "POST",
      body: JSON.stringify(workspace ? { workspace } : {}),
    }),
  getSession: (id: string) => request<{ session: Session }>(`/api/sessions/${id}`),
  updateSession: (id: string, patch: { title?: string; trusted?: boolean; workspace?: string }) =>
    request<{ session: Session }>(`/api/sessions/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  deleteSession: (id: string) => request<void>(`/api/sessions/${id}`, { method: "DELETE" }),
  sendMessage: (id: string, content: string) =>
    request<{ ok: boolean }>(`/api/sessions/${id}/messages`, {
      method: "POST",
      body: JSON.stringify({ content }),
    }),
  stop: (id: string) => request<{ ok: boolean }>(`/api/sessions/${id}/stop`, { method: "POST" }),
  getConfig: () => request<{ config: PublicConfig }>("/api/config"),
  saveConfig: (patch: Partial<DockConfig> & { apiKey?: string | null; clearKey?: boolean }) =>
    request<{ config: PublicConfig }>("/api/config", {
      method: "PUT",
      body: JSON.stringify(patch),
    }),
  models: (payload: { provider: string; baseUrl?: string; apiKey?: string }) =>
    request<{ models: ModelInfo[] }>("/api/models", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  audit: (limit = 100) => request<{ entries: AuditEntry[] }>(`/api/audit?limit=${limit}`),
  system: () => request<{ system: SystemSnapshot }>("/api/system"),
  openWorkspace: () => request<{ ok: boolean }>("/api/open-workspace", { method: "POST" }),
  approve: (id: string, decision: "allow" | "always" | "deny") =>
    request<{ ok: boolean }>(`/api/approvals/${id}`, {
      method: "POST",
      body: JSON.stringify({ decision }),
    }),
  answer: (id: string, answer: string) =>
    request<{ ok: boolean }>(`/api/questions/${id}`, {
      method: "POST",
      body: JSON.stringify({ answer }),
    }),
};

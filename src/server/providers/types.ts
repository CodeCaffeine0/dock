import type { ToolCall } from "../../shared/types.js";
import type { StoredConfig } from "../config.js";
import type { ProviderToolSchema } from "../tools/index.js";

export interface ProviderMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  toolCalls?: ToolCall[];
  toolCallId?: string;
  name?: string;
  isError?: boolean;
}

export interface StreamRequest {
  config: StoredConfig;
  apiKey: string;
  messages: ProviderMessage[];
  tools: ProviderToolSchema[];
  signal: AbortSignal;
  onDelta: (delta: { content?: string; reasoning?: string }) => void;
}

export interface StreamResult {
  text: string;
  reasoning?: string;
  toolCalls: ToolCall[];
  usage?: { input: number; output: number };
  finishReason?: string;
}

export class ProviderError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "ProviderError";
    this.status = status;
  }
}

export async function* sseData(body: ReadableStream<Uint8Array> | null): AsyncGenerator<string> {
  if (!body) return;
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index: number;
      while ((index = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, index).replace(/\r$/, "");
        buffer = buffer.slice(index + 1);
        if (line.startsWith("data:")) {
          const data = line.slice(5).trim();
          if (data) yield data;
        }
      }
    }
    const tail = buffer.trim();
    if (tail.startsWith("data:")) {
      const data = tail.slice(5).trim();
      if (data) yield data;
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {}
  }
}

export async function readError(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  try {
    const json = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
    if (typeof json.error === "string") return json.error;
    if (json.error?.message) return json.error.message;
    if (json.message) return json.message;
  } catch {}
  return text.slice(0, 800) || `${res.status} ${res.statusText}`;
}

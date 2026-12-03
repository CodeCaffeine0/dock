import type { ToolCall } from "../../shared/types.js";
import type { ProviderMessage, StreamRequest, StreamResult } from "./types.js";
import { ProviderError, readError, sseData } from "./types.js";

function endpoint(baseUrl: string): string {
  const base = baseUrl.trim().replace(/\/+$/, "");
  if (base.endsWith("/messages")) return base;
  if (base.endsWith("/v1")) return `${base}/messages`;
  return `${base}/v1/messages`;
}

interface AnthropicBlock {
  type: string;
  [key: string]: unknown;
}

function toAnthropicMessages(messages: ProviderMessage[]): {
  system: string;
  messages: { role: "user" | "assistant"; content: AnthropicBlock[] }[];
} {
  const system: string[] = [];
  const out: { role: "user" | "assistant"; content: AnthropicBlock[] }[] = [];
  let toolResults: AnthropicBlock[] = [];

  const flushTools = () => {
    if (!toolResults.length) return;
    const last = out[out.length - 1];
    if (last && last.role === "user" && last.content.every((b) => b.type === "tool_result")) {
      last.content.push(...toolResults);
    } else {
      out.push({ role: "user", content: toolResults });
    }
    toolResults = [];
  };

  for (const message of messages) {
    if (message.role === "system") {
      system.push(message.content);
      continue;
    }
    if (message.role === "tool") {
      toolResults.push({
        type: "tool_result",
        tool_use_id: message.toolCallId ?? "",
        content: message.content || (message.isError ? "Tool failed." : "(no output)"),
        ...(message.isError ? { is_error: true } : {}),
      });
      continue;
    }
    flushTools();
    if (message.role === "user") {
      out.push({ role: "user", content: [{ type: "text", text: message.content }] });
      continue;
    }
    const blocks: AnthropicBlock[] = [];
    if (message.content.trim()) blocks.push({ type: "text", text: message.content });
    for (const call of message.toolCalls ?? []) {
      blocks.push({ type: "tool_use", id: call.id, name: call.name, input: call.args ?? {} });
    }
    if (blocks.length) out.push({ role: "assistant", content: blocks });
  }
  flushTools();
  return { system: system.join("\n\n"), messages: out };
}

export async function anthropicProvider(req: StreamRequest): Promise<StreamResult> {
  const { system, messages } = toAnthropicMessages(req.messages);
  const body: Record<string, unknown> = {
    model: req.config.model,
    max_tokens: 8192,
    messages,
    stream: true,
    temperature: Math.min(1, Math.max(0, req.config.temperature)),
  };
  if (system) body.system = system;
  if (req.tools.length) {
    body.tools = req.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.parameters,
    }));
  }

  const res = await fetch(endpoint(req.config.baseUrl), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "text/event-stream",
      "x-api-key": req.apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify(body),
    signal: req.signal,
  });
  if (!res.ok) throw new ProviderError(await readError(res), res.status);

  let text = "";
  let reasoning = "";
  let finishReason = "";
  let usage: { input: number; output: number } | undefined;
  const calls = new Map<number, { id: string; name: string; json: string; input?: unknown }>();

  for await (const data of sseData(res.body)) {
    let event: any;
    try {
      event = JSON.parse(data);
    } catch {
      continue;
    }
    switch (event.type) {
      case "message_start": {
        const u = event.message?.usage;
        if (u) usage = { input: Number(u.input_tokens ?? 0), output: Number(u.output_tokens ?? 0) };
        break;
      }
      case "content_block_start": {
        const index = Number(event.index ?? 0);
        const block = event.content_block ?? {};
        if (block.type === "text" && block.text) {
          text += block.text;
          req.onDelta({ content: block.text });
        } else if (block.type === "thinking" && block.thinking) {
          reasoning += block.thinking;
          req.onDelta({ reasoning: block.thinking });
        } else if (block.type === "tool_use") {
          calls.set(index, {
            id: String(block.id ?? ""),
            name: String(block.name ?? ""),
            json: "",
            input: block.input,
          });
        }
        break;
      }
      case "content_block_delta": {
        const index = Number(event.index ?? 0);
        const delta = event.delta ?? {};
        if (delta.type === "text_delta" && delta.text) {
          text += delta.text;
          req.onDelta({ content: delta.text });
        } else if (delta.type === "thinking_delta" && delta.thinking) {
          reasoning += delta.thinking;
          req.onDelta({ reasoning: delta.thinking });
        } else if (delta.type === "input_json_delta") {
          const call = calls.get(index);
          if (call) call.json += String(delta.partial_json ?? "");
        }
        break;
      }
      case "message_delta": {
        if (event.delta?.stop_reason) finishReason = String(event.delta.stop_reason);
        if (event.usage) {
          usage = {
            input: usage?.input ?? 0,
            output: Number(event.usage.output_tokens ?? usage?.output ?? 0),
          };
        }
        break;
      }
      case "error": {
        throw new ProviderError(event.error?.message || "Anthropic stream error");
      }
      case "message_stop":
        break;
    }
  }

  const toolCalls: ToolCall[] = [...calls.entries()]
    .sort((a, b) => a[0] - b[0])
    .filter(([, call]) => call.name)
    .map(([, call], i) => {
      let args: Record<string, unknown> = {};
      if (call.json.trim()) {
        try {
          const parsed = JSON.parse(call.json);
          if (parsed && typeof parsed === "object") args = parsed as Record<string, unknown>;
        } catch {}
      } else if (call.input && typeof call.input === "object") {
        args = call.input as Record<string, unknown>;
      }
      return { id: call.id || `call_${Date.now()}_${i}`, name: call.name, args };
    });

  return { text, reasoning: reasoning || undefined, toolCalls, usage, finishReason };
}

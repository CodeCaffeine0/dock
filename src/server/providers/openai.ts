import type { ToolCall } from "../../shared/types.js";
import type { ProviderMessage, StreamRequest, StreamResult } from "./types.js";
import { ProviderError, readError, sseData } from "./types.js";

function endpoint(baseUrl: string): string {
  const base = baseUrl.trim().replace(/\/+$/, "");
  if (base.endsWith("/chat/completions")) return base;
  return `${base}/chat/completions`;
}

function toOpenAiMessages(messages: ProviderMessage[]): unknown[] {
  const out: unknown[] = [];
  for (const message of messages) {
    if (message.role === "tool") {
      out.push({
        role: "tool",
        tool_call_id: message.toolCallId ?? "",
        content: message.content || (message.isError ? "Tool failed." : ""),
      });
      continue;
    }
    if (message.role === "assistant") {
      const item: Record<string, unknown> = {
        role: "assistant",
        content: message.content || "",
      };
      if (message.toolCalls?.length) {
        item.tool_calls = message.toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: JSON.stringify(call.args ?? {}) },
        }));
      }
      out.push(item);
      continue;
    }
    out.push({ role: message.role, content: message.content });
  }
  return out;
}

export async function openAiProvider(req: StreamRequest): Promise<StreamResult> {
  const body: Record<string, unknown> = {
    model: req.config.model,
    messages: toOpenAiMessages(req.messages),
    stream: true,
    temperature: req.config.temperature,
  };
  if (req.tools.length) {
    body.tools = req.tools.map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    }));
  }
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "text/event-stream",
  };
  if (req.apiKey) headers.authorization = `Bearer ${req.apiKey}`;
  if (req.config.provider === "openrouter") {
    headers["http-referer"] = "https://github.com/dock-harness/dock";
    headers["x-title"] = "dock";
  }

  const doFetch = () =>
    fetch(endpoint(req.config.baseUrl), {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: req.signal,
    });

  let res = await doFetch();
  if (!res.ok) {
    const text = await readError(res);
    // Reasoning models often reject a custom temperature. Retry without it.
    if (res.status === 400 && /temperature/i.test(text) && "temperature" in body) {
      delete body.temperature;
      res = await doFetch();
      if (!res.ok) throw new ProviderError(await readError(res), res.status);
    } else {
      throw new ProviderError(text, res.status);
    }
  }

  let text = "";
  let reasoning = "";
  let finishReason = "";
  const calls = new Map<number, { id: string; name: string; args: string; parsedArgs?: unknown }>();
  let usage: { input: number; output: number } | undefined;

  for await (const data of sseData(res.body)) {
    if (data === "[DONE]") break;
    let chunk: any;
    try {
      chunk = JSON.parse(data);
    } catch {
      continue;
    }
    if (chunk.error) {
      throw new ProviderError(
        typeof chunk.error === "string" ? chunk.error : chunk.error.message || "Provider stream error",
      );
    }
    if (chunk.usage) {
      usage = {
        input: Number(chunk.usage.prompt_tokens ?? chunk.usage.input_tokens ?? usage?.input ?? 0),
        output: Number(chunk.usage.completion_tokens ?? chunk.usage.output_tokens ?? usage?.output ?? 0),
      };
    }
    const choice = chunk.choices?.[0];
    if (!choice) continue;
    if (choice.finish_reason) finishReason = choice.finish_reason;
    const delta = choice.delta ?? choice.message ?? {};
    const piece =
      typeof delta.content === "string"
        ? delta.content
        : Array.isArray(delta.content)
          ? delta.content.map((part: any) => (typeof part === "string" ? part : part?.text ?? "")).join("")
          : "";
    if (piece) {
      text += piece;
      req.onDelta({ content: piece });
    }
    const think =
      typeof delta.reasoning_content === "string"
        ? delta.reasoning_content
        : typeof delta.reasoning === "string"
          ? delta.reasoning
          : "";
    if (think) {
      reasoning += think;
      req.onDelta({ reasoning: think });
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const index = Number(tc.index ?? 0);
        const existing = calls.get(index) ?? { id: "", name: "", args: "" };
        if (tc.id) existing.id = String(tc.id);
        if (tc.function?.name && !existing.name) existing.name = String(tc.function.name);
        const argChunk = tc.function?.arguments;
        if (typeof argChunk === "string") existing.args += argChunk;
        else if (argChunk && typeof argChunk === "object") existing.parsedArgs = argChunk;
        calls.set(index, existing);
      }
    }
  }

  const toolCalls: ToolCall[] = [...calls.entries()]
    .sort((a, b) => a[0] - b[0])
    .filter(([, call]) => call.name)
    .map(([, call], i) => {
      let args: Record<string, unknown> = {};
      if (call.parsedArgs && typeof call.parsedArgs === "object") {
        args = call.parsedArgs as Record<string, unknown>;
      } else if (call.args.trim()) {
        try {
          const parsed = JSON.parse(call.args);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) args = parsed;
        } catch {
          args = { _invalid_json: call.args.slice(0, 500) };
        }
      }
      return { id: call.id || `call_${Date.now()}_${i}`, name: call.name, args };
    });

  return { text, reasoning: reasoning || undefined, toolCalls, usage, finishReason };
}

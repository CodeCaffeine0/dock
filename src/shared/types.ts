export type ProviderId =
  | "openai"
  | "anthropic"
  | "openrouter"
  | "opencode"
  | "groq"
  | "ollama"
  | "lmstudio"
  | "custom"
  | "demo";

export interface ProviderPreset {
  id: ProviderId;
  label: string;
  blurb: string;
  baseUrl: string;
  defaultModel: string;
  kind: "openai" | "anthropic" | "demo";
  local?: boolean;
  needsKey: boolean;
  keyUrl?: string;
}

export const PROVIDERS: Record<ProviderId, ProviderPreset> = {
  openai: {
    id: "openai",
    label: "OpenAI",
    blurb: "GPT models from OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4.1",
    kind: "openai",
    needsKey: true,
    keyUrl: "https://platform.openai.com/api-keys",
  },
  anthropic: {
    id: "anthropic",
    label: "Anthropic",
    blurb: "Claude models, native API",
    baseUrl: "https://api.anthropic.com",
    defaultModel: "claude-sonnet-4-20250514",
    kind: "anthropic",
    needsKey: true,
    keyUrl: "https://console.anthropic.com/settings/keys",
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    blurb: "One key, hundreds of models",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "anthropic/claude-sonnet-4",
    kind: "openai",
    needsKey: true,
    keyUrl: "https://openrouter.ai/keys",
  },
  groq: {
    id: "groq",
    label: "Groq",
    blurb: "Very fast open models",
    baseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "llama-3.3-70b-versatile",
    kind: "openai",
    needsKey: true,
    keyUrl: "https://console.groq.com/keys",
  },
  ollama: {
    id: "ollama",
    label: "Ollama",
    blurb: "Models running on your PC",
    baseUrl: "http://127.0.0.1:11434/v1",
    defaultModel: "qwen2.5-coder:7b",
    kind: "openai",
    local: true,
    needsKey: false,
  },
  lmstudio: {
    id: "lmstudio",
    label: "LM Studio",
    blurb: "Local models via LM Studio",
    baseUrl: "http://127.0.0.1:1234/v1",
    defaultModel: "local-model",
    kind: "openai",
    local: true,
    needsKey: false,
  },
  custom: {
    id: "custom",
    label: "Custom",
    blurb: "Any OpenAI-compatible endpoint",
    baseUrl: "",
    defaultModel: "",
    kind: "openai",
    needsKey: false,
  },
  opencode: {
    id: "opencode",
    label: "OpenCode",
    blurb: "OpenCode API — local agent models",
    baseUrl: "http://127.0.0.1:4317/v1",
    defaultModel: "opencode",
    kind: "openai",
    local: true,
    needsKey: false,
  },
  demo: {
    id: "demo",
    label: "Demo engine",
    blurb: "Scripted, no model — try the tools",
    baseUrl: "",
    defaultModel: "demo",
    kind: "demo",
    local: true,
    needsKey: false,
  },
};

export interface DockConfig {
  provider: ProviderId;
  baseUrl: string;
  model: string;
  workspace: string;
  sandbox: boolean;
  maxSteps: number;
  temperature: number;
  alwaysAllow: string[];
  theme: "dark" | "light";
  glass: boolean;
}

export interface PublicConfig extends Omit<DockConfig, "alwaysAllow"> {
  alwaysAllow: string[];
  hasApiKey: boolean;
  apiKeyHint: string;
  keyHints: Partial<Record<ProviderId, string>>;
  version: string;
  platform: string;
  dataDir: string;
  node: string;
}

export type ToolRisk = "low" | "medium" | "high";

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export type TodoStatus = "pending" | "in_progress" | "completed";

export interface Todo {
  id: string;
  content: string;
  status: TodoStatus;
}

export type MessageRole = "user" | "assistant" | "tool";

export interface ToolMeta {
  summary?: string;
  diff?: string;
  image?: string;
  durationMs?: number;
  exitCode?: number;
  truncated?: boolean;
  title?: string;
}

export interface ChatMessage {
  id: string;
  role: MessageRole;
  content: string;
  createdAt: number;
  /** assistant */
  reasoning?: string;
  toolCalls?: ToolCall[];
  model?: string;
  /** tool */
  toolCallId?: string;
  name?: string;
  args?: Record<string, unknown>;
  status?: "running" | "ok" | "error" | "denied";
  meta?: ToolMeta;
}

export type SessionStatus = "idle" | "running" | "error";

export interface SessionSummary {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  status: SessionStatus;
  workspace: string;
  messageCount: number;
  trusted: boolean;
}

export interface Session extends SessionSummary {
  messages: ChatMessage[];
  todos: Todo[];
  error?: string;
  usage: { input: number; output: number };
}

export interface ApprovalRequest {
  id: string;
  sessionId: string;
  tool: string;
  args: Record<string, unknown>;
  risk: ToolRisk;
  reason: string;
  createdAt: number;
}

export interface AskRequest {
  id: string;
  sessionId: string;
  question: string;
  options?: string[];
  multiple?: boolean;
  createdAt: number;
}

export interface SystemSnapshot {
  platform: string;
  release: string;
  hostname: string;
  user: string;
  cpu: { model: string; cores: number; percent: number };
  memory: { total: number; free: number; used: number };
  uptime: number;
  disks: { name: string; total: number; free: number }[];
  workspace: string;
}

export interface AuditEntry {
  id: string;
  at: number;
  sessionId?: string;
  tool: string;
  args?: Record<string, unknown>;
  outcome: "ok" | "error" | "denied" | "approval" | "config";
  detail?: string;
  durationMs?: number;
}

export type DockEvent =
  | { type: "hello"; session: Session }
  | { type: "message.add"; message: ChatMessage }
  | { type: "message.delta"; messageId: string; delta: string; field?: "content" | "reasoning" }
  | { type: "message.update"; message: ChatMessage }
  | { type: "approval.request"; approval: ApprovalRequest }
  | { type: "approval.resolved"; id: string; decision: "allow" | "always" | "deny" }
  | { type: "question.request"; question: AskRequest }
  | { type: "question.resolved"; id: string }
  | { type: "todos"; todos: Todo[] }
  | { type: "status"; status: SessionStatus; error?: string }
  | { type: "usage"; input: number; output: number }
  | { type: "toast"; level: "info" | "warn" | "error"; message: string };

export interface Bootstrap {
  config: PublicConfig;
  sessions: SessionSummary[];
  system: SystemSnapshot;
  approvals: ApprovalRequest[];
  questions: AskRequest[];
}

export interface ModelInfo {
  id: string;
  name?: string;
}

import type { Session, Todo, ToolCall, ToolRisk } from "../../shared/types.js";
import type { StoredConfig } from "../config.js";

export interface JsonSchema {
  type: "object";
  properties: Record<string, Record<string, unknown>>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface ToolResult {
  content: string;
  summary?: string;
  diff?: string;
  image?: string;
  exitCode?: number;
  truncated?: boolean;
  isError?: boolean;
}

export interface AskOptions {
  question: string;
  options?: string[];
  multiple?: boolean;
}

export interface ToolContext {
  session: Session;
  config: StoredConfig;
  workspace: string;
  dataDir: string;
  artifactsDir: string;
  signal: AbortSignal;
  call: ToolCall;
  onOutput: (chunk: string) => void;
  setTodos: (todos: Todo[]) => Promise<void>;
  askUser: (options: AskOptions) => Promise<string>;
}

export interface ToolDefinition {
  name: string;
  description: string;
  risk: ToolRisk;
  parameters: JsonSchema;
  run: (args: Record<string, unknown>, ctx: ToolContext) => Promise<ToolResult>;
}

export class ToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolError";
  }
}

export function argString(
  args: Record<string, unknown>,
  key: string,
  opts: { required?: boolean; default?: string } = {},
): string {
  const value = args[key];
  if (typeof value === "string") return value;
  if (value == null || value === "") {
    if (opts.default !== undefined) return opts.default;
    if (opts.required) throw new ToolError(`Missing required argument "${key}".`);
    return "";
  }
  return String(value);
}

export function argNumber(
  args: Record<string, unknown>,
  key: string,
  opts: { required?: boolean; default?: number; min?: number; max?: number } = {},
): number {
  const value = args[key];
  let n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) {
    if (opts.default !== undefined) return opts.default;
    if (opts.required) throw new ToolError(`Missing required numeric argument "${key}".`);
    return 0;
  }
  if (opts.min != null) n = Math.max(opts.min, n);
  if (opts.max != null) n = Math.min(opts.max, n);
  return n;
}

export function argBool(
  args: Record<string, unknown>,
  key: string,
  fallback = false,
): boolean {
  const value = args[key];
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return value.toLowerCase() === "true";
  return fallback;
}

export function argStringArray(args: Record<string, unknown>, key: string): string[] {
  const value = args[key];
  if (Array.isArray(value)) return value.map((x) => String(x));
  if (typeof value === "string" && value.trim()) return [value];
  return [];
}

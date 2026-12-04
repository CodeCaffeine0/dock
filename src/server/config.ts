import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  PROVIDERS,
  type DockConfig,
  type ProviderId,
  type PublicConfig,
} from "../shared/types.js";
import { ensureDir, expandHome, readJson, writeJsonAtomic } from "./util.js";

export const VERSION = "0.1.0";

export interface StoredConfig extends DockConfig {
  apiKey?: string;
  apiKeys?: Partial<Record<ProviderId, string>>;
}

const DEFAULT_CONFIG: DockConfig = {
  provider: "demo",
  baseUrl: "",
  model: "demo",
  workspace: "",
  sandbox: true,
  maxSteps: 24,
  temperature: 0.3,
  alwaysAllow: [],
  theme: "light",
  glass: true,
};

export class ConfigStore {
  readonly dataDir: string;
  readonly artifactsDir: string;
  readonly sessionsDir: string;
  readonly auditFile: string;
  readonly configFile: string;
  private config: StoredConfig;

  constructor(dataDir?: string) {
    this.dataDir = path.resolve(
      expandHome(dataDir || process.env.DOCK_HOME || path.join(os.homedir(), ".dock")),
    );
    this.artifactsDir = path.join(this.dataDir, "artifacts");
    this.sessionsDir = path.join(this.dataDir, "sessions");
    this.auditFile = path.join(this.dataDir, "audit.jsonl");
    this.configFile = path.join(this.dataDir, "config.json");
    this.config = { ...DEFAULT_CONFIG, workspace: "" };
  }

  async load(): Promise<void> {
    await ensureDir(this.dataDir);
    await ensureDir(this.artifactsDir);
    await ensureDir(this.sessionsDir);
    const stored = await readJson<Partial<StoredConfig>>(this.configFile, {});
    const merged: StoredConfig = { ...DEFAULT_CONFIG, ...stored };
    const envWorkspace = process.env.DOCK_WORKSPACE;
    if (envWorkspace) merged.workspace = envWorkspace;
    if (!merged.workspace) merged.workspace = path.join(os.homedir(), "Dock");
    merged.workspace = path.resolve(expandHome(merged.workspace));
    merged.sandbox = merged.sandbox !== false;
    merged.maxSteps = clamp(Number(merged.maxSteps) || 24, 1, 80);
    merged.temperature = clamp(
      Number.isFinite(merged.temperature) ? Number(merged.temperature) : 0.3,
      0,
      2,
    );
    merged.alwaysAllow = Array.isArray(merged.alwaysAllow)
      ? merged.alwaysAllow.filter((x): x is string => typeof x === "string")
      : [];
    if (!PROVIDERS[merged.provider]) merged.provider = "demo";
    if (merged.theme !== "dark") merged.theme = "light";
    merged.glass = merged.glass !== false;
    if (merged.apiKey) {
      merged.apiKeys = { ...(merged.apiKeys ?? {}), [merged.provider]: merged.apiKey };
      delete merged.apiKey;
    }
    this.config = merged;
    await ensureDir(merged.workspace);
    await this.persist();
  }

  get(): StoredConfig {
    return this.config;
  }

  getApiKey(provider: ProviderId = this.config.provider): string {
    const stored = this.config.apiKeys?.[provider];
    if (stored) return stored;
    const env =
      process.env.DOCK_API_KEY ||
      (provider === "anthropic"
        ? process.env.ANTHROPIC_API_KEY
        : provider === "openai"
          ? process.env.OPENAI_API_KEY
          : provider === "openrouter"
            ? process.env.OPENROUTER_API_KEY
            : undefined);
    return env || "";
  }

  public(): PublicConfig {
    const key = this.getApiKey();
    const keyHints: Partial<Record<ProviderId, string>> = {};
    for (const [provider, value] of Object.entries(this.config.apiKeys ?? {})) {
      if (value) keyHints[provider as ProviderId] = `••••${value.slice(-4)}`;
    }
    if (key) keyHints[this.config.provider] = `••••${key.slice(-4)}`;
    return {
      provider: this.config.provider,
      baseUrl: this.config.baseUrl,
      model: this.config.model,
      workspace: this.config.workspace,
      sandbox: this.config.sandbox,
      maxSteps: this.config.maxSteps,
      temperature: this.config.temperature,
      alwaysAllow: [...this.config.alwaysAllow],
      theme: this.config.theme,
      glass: this.config.glass,
      hasApiKey: Boolean(key),
      apiKeyHint: key ? `••••${key.slice(-4)}` : "",
      keyHints,
      version: VERSION,
      platform: `${os.type()} ${os.release()}`,
      dataDir: this.dataDir,
      node: process.version,
    };
  }

  async save(
    patch: Partial<DockConfig> & { apiKey?: string | null },
  ): Promise<PublicConfig> {
    const next: StoredConfig = {
      ...this.config,
      apiKeys: { ...(this.config.apiKeys ?? {}) },
    };
    if (patch.provider && PROVIDERS[patch.provider]) next.provider = patch.provider;
    if (typeof patch.baseUrl === "string") next.baseUrl = patch.baseUrl.trim().replace(/\/+$/, "");
    if (typeof patch.model === "string") next.model = patch.model.trim();
    if (typeof patch.workspace === "string" && patch.workspace.trim()) {
      next.workspace = path.resolve(expandHome(patch.workspace.trim()));
    }
    if (typeof patch.sandbox === "boolean") next.sandbox = patch.sandbox;
    if (patch.maxSteps != null) next.maxSteps = clamp(Math.round(Number(patch.maxSteps)), 1, 80);
    if (patch.temperature != null) next.temperature = clamp(Number(patch.temperature), 0, 2);
    if (Array.isArray(patch.alwaysAllow)) {
      next.alwaysAllow = [...new Set(patch.alwaysAllow.filter((x) => typeof x === "string"))];
    }
    if (patch.theme === "light" || patch.theme === "dark") next.theme = patch.theme;
    if (typeof patch.glass === "boolean") next.glass = patch.glass;
    if (patch.apiKey === null) {
      delete next.apiKeys?.[next.provider];
      if (next.apiKey && next.provider === this.config.provider) delete next.apiKey;
    } else if (typeof patch.apiKey === "string" && patch.apiKey.trim()) {
      next.apiKeys = { ...(next.apiKeys ?? {}), [next.provider]: patch.apiKey.trim() };
      delete next.apiKey;
    }

    if (next.provider === "demo") {
      next.baseUrl = "";
      next.model = "demo";
    } else {
      if (!next.baseUrl) throw new Error("A base URL is required for this provider.");
      if (!/^https?:\/\//i.test(next.baseUrl)) throw new Error("The base URL must start with http:// or https://.");
      if (!next.model) throw new Error("A model name is required.");
      if (!next.sandbox && next.provider !== "custom") {
        // allowed, just making the intent explicit
      }
    }

    await ensureDir(next.workspace);
    this.config = next;
    await this.persist();
    return this.public();
  }

  async allowTool(tool: string): Promise<void> {
    if (!this.config.alwaysAllow.includes(tool)) {
      this.config.alwaysAllow.push(tool);
      await this.persist();
    }
  }

  private async persist(): Promise<void> {
    await writeJsonAtomic(this.configFile, this.config);
    try {
      await fs.chmod(this.configFile, 0o600);
    } catch {}
  }
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

export function providerKind(id: ProviderId): "openai" | "anthropic" | "demo" {
  return PROVIDERS[id]?.kind ?? "openai";
}

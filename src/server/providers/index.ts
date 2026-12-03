import { PROVIDERS } from "../../shared/types.js";
import type { StreamRequest, StreamResult } from "./types.js";
import { ProviderError } from "./types.js";
import { openAiProvider } from "./openai.js";
import { anthropicProvider } from "./anthropic.js";
import { demoProvider } from "./demo.js";

export async function streamChat(req: StreamRequest): Promise<StreamResult> {
  const preset = PROVIDERS[req.config.provider];
  if (!preset) throw new ProviderError(`Unknown provider "${req.config.provider}".`);
  if (preset.kind === "demo") return demoProvider(req);
  if (preset.needsKey && !req.apiKey) {
    throw new ProviderError(
      `No API key for ${preset.label}. Open Settings and add one, or switch to a local provider.`,
    );
  }
  if (preset.kind === "anthropic") return anthropicProvider(req);
  return openAiProvider(req);
}

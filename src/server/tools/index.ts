import type { JsonSchema, ToolDefinition } from "./types.js";
import { fsTools } from "./fs.js";
import { shellTool } from "./shell.js";
import { systemTools } from "./system.js";
import { computerTool } from "./computer.js";
import { webTools } from "./web.js";
import { uiTools } from "./ui.js";

export const tools: ToolDefinition[] = [
  ...fsTools,
  shellTool,
  ...systemTools,
  computerTool,
  ...webTools,
  ...uiTools,
];

export const toolMap = new Map(tools.map((tool) => [tool.name, tool]));

export function getTool(name: string): ToolDefinition | undefined {
  return toolMap.get(name);
}

export interface ProviderToolSchema {
  name: string;
  description: string;
  parameters: JsonSchema;
}

export function providerToolSchemas(): ProviderToolSchema[] {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
  }));
}

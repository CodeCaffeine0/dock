#!/usr/bin/env node
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const entry = path.join(root, "dist", "server", "index.mjs");

if (!existsSync(entry)) {
  console.error("dock is not built yet.\n\n  Run:  npm install && npm run build\n  Then: dock\n");
  process.exit(1);
}

const mod = await import(pathToFileURL(entry).href);
await mod.runCli(process.argv.slice(2));

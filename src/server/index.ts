import express, { type NextFunction, type Request, type Response } from "express";
import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PROVIDERS, type ProviderId } from "../shared/types.js";
import { ConfigStore, VERSION } from "./config.js";
import { SessionStore } from "./store.js";
import { AuditLog } from "./audit.js";
import { ApprovalBroker, QuestionBroker } from "./approvals.js";
import { EventHub } from "./events.js";
import { AgentRunner } from "./agent.js";
import { systemSnapshot } from "./system.js";
import { ensureDir, expandHome, isInside, isWindows } from "./util.js";
import { readError } from "./providers/types.js";

export interface StartOptions {
  port?: number;
  host?: string;
  dataDir?: string;
  workspace?: string;
}

export interface RunningServer {
  url: string;
  port: number;
  host: string;
  config: ConfigStore;
  close: () => Promise<void>;
}

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => {
    fn(req, res).catch(next);
  };

function param(req: Request, name: string): string {
  const value = req.params[name];
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function isLoopback(host: string): boolean {
  return host === "127.0.0.1" || host === "localhost" || host === "::1";
}

export async function startServer(options: StartOptions = {}): Promise<RunningServer> {
  let host = options.host || process.env.DOCK_HOST || "127.0.0.1";
  if (!isLoopback(host) && process.env.DOCK_ALLOW_REMOTE !== "1") {
    console.warn(
      `[dock] Refusing to expose the agent on ${host} without DOCK_ALLOW_REMOTE=1. Binding to 127.0.0.1 instead.`,
    );
    host = "127.0.0.1";
  }
  const port = Number(options.port ?? process.env.DOCK_PORT ?? 4317) || 4317;

  const config = new ConfigStore(options.dataDir);
  await config.load();
  if (options.workspace) {
    await config.save({ workspace: options.workspace });
  }
  const store = new SessionStore(config.sessionsDir);
  await store.init();
  const audit = new AuditLog(config.auditFile);
  const approvals = new ApprovalBroker();
  const questions = new QuestionBroker();
  const hub = new EventHub();
  const agent = new AgentRunner({ store, config, audit, approvals, questions, hub });

  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "4mb" }));

  // A custom header forces a CORS preflight for cross-site callers, and the origin
  // check stops a random website from driving the local agent.
  app.use("/api", (req, res, next) => {
    if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return next();
    if (req.get("x-dock-client") !== "1") {
      return res.status(403).json({ error: "Missing x-dock-client header." });
    }
    const origin = req.get("origin");
    if (origin) {
      try {
        const url = new URL(origin);
        const allowed =
          url.host === req.get("host") ||
          url.hostname === "localhost" ||
          url.hostname === "127.0.0.1";
        if (!allowed) return res.status(403).json({ error: "Cross-origin request blocked." });
      } catch {
        return res.status(403).json({ error: "Invalid origin." });
      }
    }
    next();
  });

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, version: VERSION, name: "dock" });
  });

  app.get(
    "/api/bootstrap",
    wrap(async (_req, res) => {
      res.json({
        config: config.public(),
        sessions: store.list(),
        system: await systemSnapshot(config.get().workspace),
        approvals: approvals.list(),
        questions: questions.list(),
      });
    }),
  );

  app.get("/api/config", (_req, res) => {
    res.json({ config: config.public() });
  });

  app.put(
    "/api/config",
    wrap(async (req, res) => {
      const body = req.body ?? {};
      const patch = { ...body } as Record<string, unknown>;
      if (body.clearKey === true) patch.apiKey = null;
      delete patch.clearKey;
      const publicConfig = await config.save(patch as never);
      audit.append({ tool: "config", outcome: "config", detail: "Settings updated" });
      res.json({ config: publicConfig });
    }),
  );

  app.post(
    "/api/models",
    wrap(async (req, res) => {
      const provider = (req.body?.provider ?? config.get().provider) as ProviderId;
      const preset = PROVIDERS[provider];
      if (!preset) throw new Error("Unknown provider.");
      if (preset.kind === "demo") {
        return res.json({ models: [{ id: "demo", name: "Demo engine" }] });
      }
      const saved = config.get();
      const baseUrl = String(req.body?.baseUrl ?? (provider === saved.provider ? saved.baseUrl : preset.baseUrl)).replace(/\/+$/, "");
      if (!baseUrl) throw new Error("Enter a base URL first.");
      const typedKey = typeof req.body?.apiKey === "string" ? req.body.apiKey.trim() : "";
      const apiKey = typedKey || config.getApiKey(provider);
      if (preset.needsKey && !apiKey) throw new Error(`Add an API key for ${preset.label} first.`);

      const headers: Record<string, string> = { accept: "application/json" };
      let url: string;
      if (preset.kind === "anthropic") {
        url = baseUrl.endsWith("/v1") ? `${baseUrl}/models` : `${baseUrl}/v1/models`;
        headers["x-api-key"] = apiKey;
        headers["anthropic-version"] = "2023-06-01";
      } else {
        url = baseUrl.endsWith("/models") ? baseUrl : `${baseUrl}/models`;
        if (apiKey) headers.authorization = `Bearer ${apiKey}`;
      }
      let response: Response2;
      try {
        response = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
      } catch (err) {
        throw new Error(`Could not reach ${url}: ${(err as Error).message}`);
      }
      if (!response.ok) throw new Error(await readError(response));
      const json = (await response.json().catch(() => ({}))) as {
        data?: { id?: string; name?: string }[];
        models?: { id?: string; name?: string }[];
      };
      const list = json.data ?? json.models ?? [];
      const models = list
        .map((m) => ({ id: String(m.id ?? ""), name: m.name }))
        .filter((m) => m.id)
        .sort((a, b) => a.id.localeCompare(b.id));
      res.json({ models });
    }),
  );

  app.get("/api/sessions", (_req, res) => {
    res.json({ sessions: store.list() });
  });

  app.get("/api/pending", (_req, res) => {
    res.json({
      approvals: approvals.list(),
      questions: questions.list(),
      sessions: store.list(),
    });
  });

  app.post(
    "/api/sessions",
    wrap(async (req, res) => {
      const requested = typeof req.body?.workspace === "string" ? req.body.workspace.trim() : "";
      const workspace = requested ? path.resolve(expandHome(requested)) : config.get().workspace;
      const stat = await fsp.stat(workspace).catch(() => null);
      if (stat && !stat.isDirectory()) throw new Error("The workspace path is a file, not a folder.");
      await ensureDir(workspace);
      const session = await store.create(workspace);
      res.status(201).json({ session });
    }),
  );

  app.get(
    "/api/sessions/:id",
    wrap(async (req, res) => {
      const session = await store.get(param(req, "id"));
      res.json({ session });
    }),
  );

  app.patch(
    "/api/sessions/:id",
    wrap(async (req, res) => {
      const session = await store.get(param(req, "id"));
      const patch: { title?: string; trusted?: boolean; workspace?: string } = {};
      if (typeof req.body?.title === "string") patch.title = req.body.title.trim().slice(0, 120) || "New session";
      if (typeof req.body?.trusted === "boolean") patch.trusted = req.body.trusted;
      if (typeof req.body?.workspace === "string" && req.body.workspace.trim()) {
        if (agent.isRunning(session.id)) throw new Error("Stop the current run before changing the workspace.");
        const workspace = path.resolve(expandHome(req.body.workspace.trim()));
        const stat = await fsp.stat(workspace).catch(() => null);
        if (stat && !stat.isDirectory()) throw new Error("That path is a file, not a folder.");
        await ensureDir(workspace);
        patch.workspace = workspace;
      }
      const updated = await store.update(session.id, patch);
      res.json({ session: updated });
    }),
  );

  app.delete(
    "/api/sessions/:id",
    wrap(async (req, res) => {
      agent.stop(param(req, "id"));
      approvals.cancelSession(param(req, "id"));
      questions.cancelSession(param(req, "id"));
      await store.remove(param(req, "id"));
      res.status(204).end();
    }),
  );

  app.post(
    "/api/sessions/:id/messages",
    wrap(async (req, res) => {
      const content = typeof req.body?.content === "string" ? req.body.content : "";
      if (!content.trim()) throw new Error("Message is empty.");
      if (content.length > 200_000) throw new Error("Message is too long.");
      const session = await store.get(param(req, "id"));
      if (agent.isRunning(session.id)) {
        return res.status(409).json({ error: "This session is already running. Stop it first." });
      }
      res.status(202).json({ ok: true });
      void agent.start(session, content).catch((err) => {
        console.error("[dock] agent error", err);
      });
    }),
  );

  app.post(
    "/api/sessions/:id/stop",
    wrap(async (req, res) => {
      const session = await store.get(param(req, "id"));
      agent.stop(session.id);
      res.json({ ok: true });
    }),
  );

  app.get(
    "/api/sessions/:id/events",
    wrap(async (req, res) => {
      const session = await store.get(param(req, "id"));
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no",
      });
      res.flushHeaders?.();
      (res as unknown as { socket?: { setNoDelay?: (v: boolean) => void } }).socket?.setNoDelay?.(true);
      const send = (event: unknown) => {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      };
      send({ type: "hello", session });
      for (const approval of approvals.list()) {
        if (approval.sessionId === session.id) send({ type: "approval.request", approval });
      }
      for (const question of questions.list()) {
        if (question.sessionId === session.id) send({ type: "question.request", question });
      }
      const unsubscribe = hub.subscribe(session.id, send);
      const ping = setInterval(() => {
        try {
          res.write(": ping\n\n");
        } catch {}
      }, 20_000);
      ping.unref?.();
      req.on("close", () => {
        clearInterval(ping);
        unsubscribe();
      });
    }),
  );

  app.post(
    "/api/approvals/:id",
    wrap(async (req, res) => {
      const decision = req.body?.decision;
      if (decision !== "allow" && decision !== "always" && decision !== "deny") {
        throw new Error("decision must be allow, always or deny.");
      }
      const request = approvals.resolve(param(req, "id"), decision);
      if (!request) return res.status(404).json({ error: "That approval has expired." });
      res.json({ ok: true });
    }),
  );

  app.post(
    "/api/questions/:id",
    wrap(async (req, res) => {
      const answer = typeof req.body?.answer === "string" ? req.body.answer : "";
      const request = questions.answer(param(req, "id"), answer);
      if (!request) return res.status(404).json({ error: "That question has expired." });
      res.json({ ok: true });
    }),
  );

  app.get(
    "/api/audit",
    wrap(async (req, res) => {
      const limit = Math.min(300, Math.max(1, Number(req.query.limit) || 100));
      res.json({ entries: await audit.read(limit) });
    }),
  );

  app.get(
    "/api/system",
    wrap(async (_req, res) => {
      res.json({ system: await systemSnapshot(config.get().workspace) });
    }),
  );

  app.post(
    "/api/open-workspace",
    wrap(async (_req, res) => {
      const workspace = config.get().workspace;
      if (isWindows) {
        spawn("explorer.exe", [workspace], { detached: true, stdio: "ignore", windowsHide: true }).unref();
      } else {
        spawn(isWindows ? "explorer" : process.platform === "darwin" ? "open" : "xdg-open", [workspace], {
          detached: true,
          stdio: "ignore",
        }).unref();
      }
      res.json({ ok: true });
    }),
  );

  app.get(
    "/api/artifacts/:name",
    wrap(async (req, res) => {
      const name = param(req, "name");
      if (!/^[A-Za-z0-9_.-]+$/.test(name)) throw new Error("Invalid artifact name.");
      const file = path.join(config.artifactsDir, name);
      if (!isInside(config.artifactsDir, file)) throw new Error("Invalid artifact path.");
      if (!fs.existsSync(file)) return res.status(404).json({ error: "Artifact not found." });
      res.setHeader("cache-control", "public, max-age=31536000, immutable");
      res.sendFile(file);
    }),
  );

  const webDir = findWebDir();
  if (webDir) {
    app.use(express.static(webDir, { index: false, maxAge: "1h" }));
    app.use((req, res, next) => {
      if (req.method !== "GET" || req.path.startsWith("/api")) return next();
      if (!req.accepts("html")) return next();
      res.sendFile(path.join(webDir, "index.html"));
    });
  } else {
    app.get("/", (_req, res) => {
      res
        .status(200)
        .type("html")
        .send(
          `<!doctype html><html><body style="font-family:system-ui;background:#0b0c0f;color:#e7e8ec;padding:40px">
          <h1>dock</h1><p>The API is running, but the web UI is not built yet.</p>
          <p>Run <code>npm run build</code> and restart, or use <code>npm run dev</code> and open the Vite URL.</p>
          </body></html>`,
        );
    });
  }

  app.use((req, res) => {
    if (req.path.startsWith("/api")) return res.status(404).json({ error: "Not found." });
    res.status(404).send("Not found.");
  });

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    const message = err?.message || "Something went wrong.";
    console.error("[dock]", message);
    if (res.headersSent) return;
    res.status(400).json({ error: message });
  });

  const listening = await listen(app, port, host);
  const actualHost = isLoopback(host) ? "localhost" : host;
  const url = `http://${actualHost}:${listening.port}`;

  return {
    url,
    port: listening.port,
    host,
    config,
    close: async () => {
      agent.stopAll();
      await new Promise<void>((resolve) => {
        listening.server.close(() => resolve());
        listening.server.closeAllConnections?.();
        setTimeout(resolve, 1500);
      });
    },
  };
}

function findWebDir(): string | undefined {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "../web"),
    path.resolve(here, "../../dist/web"),
    path.resolve(process.cwd(), "dist/web"),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "index.html")) && fs.existsSync(path.join(dir, "assets"))) {
      return dir;
    }
  }
  return undefined;
}

function listen(app: express.Express, port: number, host: string): Promise<{ server: import("node:http").Server; port: number }> {
  return new Promise((resolve, reject) => {
    let attempt = 0;
    const tryPort = (candidate: number) => {
      const server = app.listen(candidate, host);
      server.once("listening", () => resolve({ server, port: candidate }));
      server.once("error", (err: NodeJS.ErrnoException) => {
        if (err.code === "EADDRINUSE" && attempt < 12) {
          attempt++;
          tryPort(candidate + 1);
        } else {
          reject(err);
        }
      });
    };
    tryPort(port);
  });
}

// Type helper to avoid importing DOM Response twice (express uses its own).
type Response2 = Awaited<ReturnType<typeof fetch>>;

function openBrowser(url: string): void {
  try {
    if (isWindows) {
      spawn("cmd.exe", ["/c", "start", "", url], { detached: true, stdio: "ignore", windowsHide: true }).unref();
    } else if (process.platform === "darwin") {
      spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
    } else {
      spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
    }
  } catch {}
}

interface CliArgs {
  port?: string;
  host?: string;
  "data-dir"?: string;
  workspace?: string;
  "no-open"?: boolean;
  dev?: boolean;
  help?: boolean;
  version?: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  const out: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const [key, inline] = arg.slice(2).split("=");
    if (inline !== undefined) out[key] = inline;
    else if (argv[i + 1] && !argv[i + 1].startsWith("--")) out[key] = argv[++i];
    else out[key] = true;
  }
  return out as CliArgs;
}

export async function runCli(argv = process.argv.slice(2)): Promise<void> {
  const args = parseArgs(argv);
  if (args.help) {
    console.log(`dock ${VERSION} — a local AI harness for your PC

Usage: dock [options]

Options:
  --port <n>          Port to listen on (default 4317)
  --host <host>       Bind address (default 127.0.0.1)
  --workspace <dir>   Workspace folder
  --data-dir <dir>    Where sessions/config live (default ~/.dock)
  --no-open           Don't open the browser
  --dev               Dev mode (no browser, expects Vite on :5173)
  --version           Print version
  --help              Show this help

Environment:
  DOCK_HOME, DOCK_WORKSPACE, DOCK_PORT, DOCK_HOST, DOCK_API_KEY
  DOCK_ALLOW_REMOTE=1 to bind beyond localhost (not recommended)`);
    return;
  }
  if (args.version) {
    console.log(VERSION);
    return;
  }
  const dev = Boolean(args.dev) || process.env.DOCK_DEV === "1";
  const running = await startServer({
    port: Number(args.port || process.env.DOCK_PORT || 4317),
    host: String(args.host || process.env.DOCK_HOST || "127.0.0.1"),
    dataDir: args["data-dir"] ? String(args["data-dir"]) : undefined,
    workspace: args.workspace ? String(args.workspace) : undefined,
  });
  const cfg = running.config.get();
  const preset = PROVIDERS[cfg.provider];
  console.log("");
  console.log(`  dock ${VERSION}  ·  local agent harness`);
  console.log(`  ${running.url}${dev ? "   (UI: http://localhost:5173)" : ""}`);
  console.log(`  workspace  ${cfg.workspace}`);
  console.log(`  model      ${preset.label} / ${cfg.model || "(not set)"}`);
  console.log(`  data       ${running.config.dataDir}`);
  console.log(`  sandbox    ${cfg.sandbox ? "on" : "off"}`);
  console.log("");
  console.log("  Ctrl+C to stop.");
  console.log("");

  if (!dev && !args["no-open"] && process.env.DOCK_NO_OPEN !== "1") openBrowser(running.url);

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    console.log("\n  stopping dock…");
    await running.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

const isMain =
  process.argv[1] != null &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  runCli().catch((err) => {
    console.error("[dock] failed to start:", err);
    process.exit(1);
  });
}

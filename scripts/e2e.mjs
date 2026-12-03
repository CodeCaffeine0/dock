// e2e test against the built server with demo engine
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs/promises";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const bin = path.join(root, "bin", "dock.mjs");

const testWorkspace = path.join(process.env.TEMP || "/tmp", "dock-e2e-ws");
const testHome = path.join(process.env.TEMP || "/tmp", "dock-e2e-home");

async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true });
}

async function request(url, init = {}) {
  const res = await fetch(url, {
    ...init,
    headers: {
      "content-type": "application/json",
      "x-dock-client": "1",
      ...(init.headers ?? {}),
    },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`${res.status} ${res.statusText}: ${text}`);
  }
  if (res.status === 204) return undefined;
  return (await res.json());
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  console.log("[e2e] Setting up test dirs...");
  await ensureDir(testWorkspace);
  await ensureDir(testHome);

  console.log("[e2e] Starting server...");
  const server = spawn("node", [bin, "--port", "4318", "--no-open", "--data-dir", testHome, "--workspace", testWorkspace], {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, DOCK_HOME: testHome, DOCK_WORKSPACE: testWorkspace },
  });

  let output = "";
  server.stdout.on("data", (d) => (output += d.toString()));
  server.stderr.on("data", (d) => (output += d.toString()));

  // Wait for server to be ready
  let ready = false;
  for (let i = 0; i < 30; i++) {
    await sleep(500);
    try {
      const health = await request("http://127.0.0.1:4318/api/health");
      if (health.ok) {
        ready = true;
        break;
      }
    } catch {}
  }
  if (!ready) {
    console.error("[e2e] Server failed to start:\n", output);
    server.kill();
    process.exit(1);
  }
  console.log("[e2e] Server ready");

  try {
    // Bootstrap
    const boot = await request("http://127.0.0.1:4318/api/bootstrap");
    console.log("[e2e] Bootstrap:", boot.config.provider, boot.config.model);

    // Create session
    const { session } = await request("http://127.0.0.1:4318/api/sessions", {
      method: "POST",
      body: JSON.stringify({}),
    });
    console.log("[e2e] Created session:", session.id);

    // Send message via SSE
    const sseUrl = `http://127.0.0.1:4318/api/sessions/${session.id}/events`;
    const messages = [];
    let approvalId = null;
    let done = false;

    const controller = new AbortController();
    const response = await fetch(sseUrl, { signal: controller.signal });
    const reader = response.body.getReader();
    const decoder = new TextDecoder();

    // Send message
    await request("http://127.0.0.1:4318/api/sessions/" + session.id + "/messages", {
      method: "POST",
      body: JSON.stringify({ content: "what's my system doing?" }),
    });

    // Read SSE events
    while (!done) {
      const { done: streamDone, value } = await reader.read();
      if (streamDone) break;
      const chunk = decoder.decode(value, { stream: true });
      for (const line of chunk.split("\n")) {
        if (line.startsWith("data: ")) {
          try {
            const event = JSON.parse(line.slice(6));
            messages.push(event);
            if (event.type === "approval.request") {
              approvalId = event.approval.id;
            }
            if (event.type === "status" && event.status === "idle") {
              done = true;
            }
            if (event.type === "status" && event.status === "error") {
              throw new Error("Agent error: " + event.error);
            }
          } catch (e) {
            if (e instanceof Error && !e.message.includes("Agent error")) console.warn("[e2e] parse error", e);
          }
        }
      }
    }

    controller.abort();

    // Check for approval (screenshot would need approval)
    if (approvalId) {
      console.log("[e2e] Approval needed:", approvalId);
      await request(`http://127.0.0.1:4318/api/approvals/${approvalId}`, {
        method: "POST",
        body: JSON.stringify({ decision: "allow" }),
      });
      // Wait a bit more for completion
      await sleep(3000);
    }

    // Verify session has messages
    const { session: final } = await request(`http://127.0.0.1:4318/api/sessions/${session.id}`);
    console.log("[e2e] Final status:", final.status);
    console.log("[e2e] Message count:", final.messages.length);
    console.log("[e2e] Todos:", final.todos?.length ?? 0);

    const hasToolCall = final.messages.some((m) => m.role === "tool");
    const hasAssistant = final.messages.some((m) => m.role === "assistant" && m.content);
    console.log("[e2e] Has tool call:", hasToolCall);
    console.log("[e2e] Has assistant response:", hasAssistant);

    if (!hasToolCall || !hasAssistant) {
      throw new Error("Expected tool call and assistant response");
    }

    console.log("[e2e] ✓ All checks passed");
  } finally {
    server.kill();
    await sleep(200);
  }
}

main().catch((err) => {
  console.error("[e2e] FAILED:", err);
  process.exit(1);
});

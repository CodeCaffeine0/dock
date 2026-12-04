# dock

A local AI harness that can work on your machine — with a sandbox, real tools, and your approval.

## Features

- **Local-first** — Runs entirely on your PC. Your code, files, and conversations never leave your machine unless you connect a cloud model.
- **Real tools** — File operations, PowerShell, system info, processes, clipboard, screenshots, desktop control (mouse/keyboard/window), web fetch/search, notifications, todos, and ask-user.
- **Approval-gated** — Low-risk tools run automatically. Risky actions (shell, desktop, screenshot, clipboard, delete, move outside workspace) ask for your approval. Per-session "trust" toggle and persistent "always allow" rules.
- **Sandboxed by default** — File tools are confined to your workspace. Turn off sandbox for full access (still approval-gated).
- **Multiple providers** — OpenAI, Anthropic, OpenRouter, Groq, Ollama, LM Studio, OpenCode, custom OpenAI-compatible endpoints, plus a scripted **Demo engine** that works with no API key.
- **Persistent sessions** — Conversations saved as JSON in `~/.dock/sessions/`. Resume where you left off.
- **Audit log** — Every tool call, approval, and config change logged to `~/.dock/audit.jsonl`.
- **Web UI** — A clean, neutral black-and-white interface with light and dark themes, an optional liquid-glass finish, and a quick theme toggle in the top bar. Sidebar with sessions, chat with streaming, tool cards with diffs/images, inline approvals, plan panel, system panel, command palette, settings modal, audit drawer.

## Quick Start

```bash
# Install dependencies
npm install

# Build the UI and server
npm run build

# Start dock (opens browser automatically)
npm start

# Or run in dev mode (Vite + tsx watch)
npm run dev
```

The server binds to `127.0.0.1:4317` by default. The web UI is served from the same port.

### Demo Engine (no API key required)

By default, dock uses the **Demo engine** — a scripted agent that demonstrates the tool system without any model. It can:
- Run `system_info` to show CPU, memory, disks
- Take screenshots
- Execute PowerShell commands
- List files in the workspace
- Show open windows
- Create and update todo plans

This lets you try approvals, the sandbox, and all tools immediately.

### Connect a Real Model

1. Open **Settings** (Ctrl+,)
2. Choose a provider (OpenAI, Anthropic, OpenRouter, Groq, Ollama, LM Studio, OpenCode, Custom)
3. Enter your API key (if required) and model name
4. Click **Fetch models** to see available models
5. Save

For local providers (Ollama, LM Studio, OpenCode), make sure the service is running locally — no API key needed.

## Configuration

Config lives in `~/.dock/config.json`:

```json
{
  "provider": "openrouter",
  "baseUrl": "https://openrouter.ai/api/v1",
  "model": "anthropic/claude-sonnet-4",
  "workspace": "C:\\Users\\you\\Dock",
  "sandbox": true,
  "maxSteps": 24,
  "temperature": 0.3,
  "alwaysAllow": ["read_file", "list_dir"],
  "theme": "light",
  "glass": true
}
```

API keys are stored per-provider in the same file (not committed). You can also set `DOCK_API_KEY` or provider-specific env vars (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`).

### Theme and glass

`theme` is `"light"` or `"dark"`; use the sun/moon button in the top bar to switch instantly. `glass` turns the optional liquid-glass surfaces (translucent sidebar, top bar, composer and modal) on or off. Both can also be changed in **Settings → About**.

## CLI Options

```bash
dock [options]

Options:
  --port <n>          Port to listen on (default 4317)
  --host <host>       Bind address (default 127.0.0.1)
  --workspace <dir>   Workspace folder
  --data-dir <dir>    Where sessions/config live (default ~/.dock)
  --no-open           Don't open the browser
  --dev               Dev mode (expects Vite on :5173)
  --version           Print version
  --help              Show this help
```

Environment variables: `DOCK_HOME`, `DOCK_WORKSPACE`, `DOCK_PORT`, `DOCK_HOST`, `DOCK_API_KEY`, `DOCK_ALLOW_REMOTE=1` (to bind beyond localhost — not recommended).

## Security

- **Loopback only** — Binds to `127.0.0.1` by default. Remote access requires `DOCK_ALLOW_REMOTE=1`.
- **Client header** — Mutating API requests require `x-dock-client: 1` header + same-origin check.
- **Sandbox** — File tools resolve paths with `realpath` and verify they're inside the workspace (when sandbox is on).
- **Private data protected** — Tools cannot read `~/.dock` (keys, sessions, audit).
- **Audit trail** — Every tool execution logged with args, outcome, duration.
- **PowerShell** — Runs via `-EncodedCommand` (UTF-16LE), streams output, kills process tree on timeout/abort.

## Project Structure

```
dock/
├── bin/dock.mjs              # CLI entry point
├── src/
│   ├── server/
│   │   ├── index.ts          # Express server, API routes, SSE, CLI
│   │   ├── agent.ts          # Agent loop, streaming, tool execution
│   │   ├── config.ts         # Config store, persistence, API keys
│   │   ├── store.ts          # Session persistence (JSON + index)
│   │   ├── audit.ts          # Audit log (JSONL)
│   │   ├── events.ts         # SSE event hub
│   │   ├── approvals.ts      # Approval/question brokers
│   │   ├── policy.ts         # Risk decisions
│   │   ├── system.ts         # System snapshot (CPU, mem, disks, processes)
│   │   ├── util.ts           # Path helpers, UID, JSON atomic write
│   │   ├── providers/
│   │   │   ├── types.ts      # Provider interfaces
│   │   │   ├── openai.ts     # OpenAI-compatible streaming
│   │   │   ├── anthropic.ts  # Native Anthropic streaming
│   │   │   ├── demo.ts       # Scripted demo engine
│   │   │   └── index.ts      # Provider factory
│   │   └── tools/
│   │       ├── types.ts      # Tool schemas, registry
│   │       ├── fs.ts         # File tools (sandboxed)
│   │       ├── shell.ts      # PowerShell
│   │       ├── system.ts     # System info, processes, clipboard, screenshot, notify
│   │       ├── computer.ts   # Desktop control (mouse, keyboard, window)
│   │       ├── web.ts        # Fetch, search
│   │       ├── ui.ts         # Todos, ask-user
│   │       └── index.ts      # Tool registry
│   ├── shared/
│   │   └── types.ts          # Shared types, provider presets
│   └── web/
│       ├── index.html
│       ├── main.tsx
│       ├── App.tsx           # Main app shell
│       ├── api.ts            # API client + SSE hook
│       ├── lib.ts            # Formatters, utilities
│       ├── styles.css        # All styles (light/dark, glass, responsive)
│       └── components/       # React components
│           ├── Sidebar.tsx
│           ├── Topbar.tsx
│           ├── Chat.tsx
│           ├── Composer.tsx
│           ├── ToolCard.tsx
│           ├── ApprovalCard.tsx
│           ├── QuestionCard.tsx
│           ├── PlanPanel.tsx
│           ├── SystemPanel.tsx
│           ├── SettingsModal.tsx
│           ├── AuditDrawer.tsx
│           ├── CommandPalette.tsx
│           ├── Toasts.tsx
│           ├── EmptyState.tsx
│           ├── Logo.tsx
│           └── Markdown.tsx
├── package.json
├── tsconfig.json
├── vite.config.ts
└── .gitignore
```

## Tool Reference

| Tool | Risk | Description |
|------|------|-------------|
| `read_file` | low | Read a file (sandboxed) |
| `write_file` | med* | Write a file (sandboxed) |
| `edit_file` | med* | Edit a file with diff (sandboxed) |
| `list_dir` | low | List directory (sandboxed) |
| `glob` | low | Find files by pattern (sandboxed) |
| `grep` | low | Search file contents (sandboxed) |
| `make_dir` | low | Create directory (sandboxed) |
| `move_path` | high | Move/rename path |
| `delete_path` | high | Delete file or folder |
| `run_shell` | high | Execute PowerShell command |
| `system_info` | low | CPU, memory, disks, uptime |
| `list_processes` | low | Running processes |
| `kill_process` | high | Stop a process by PID |
| `open_path` | high | Open file/folder/URL in default app |
| `clipboard` | high | Read/write clipboard |
| `screenshot` | high | Capture screen |
| `computer` | high | Mouse, keyboard, window control |
| `notify` | low | Desktop notification |
| `web_fetch` | low | Fetch web page |
| `web_search` | low | Web search |
| `update_todos` | low | Manage task list |
| `ask_user` | low | Ask the user a question |

*Medium risk inside workspace (auto-allowed), high outside (asks).

## Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Ctrl+K` | Command palette |
| `Ctrl+,` | Settings |
| `Ctrl+N` | New session |
| `Enter` | Send message |
| `Shift+Enter` | New line in composer |
| `Escape` | Close palette/sidebar/modals |
| `↑/↓` | Navigate palette |

## Screenshots

Screenshots are saved to `~/.dock/artifacts/` and served at `/api/artifacts/<name>`.

## Development

```bash
# Type-check
npm run typecheck

# Dev server (Vite on :5173, API on :4317)
npm run dev

# Build for production
npm run build

# Run built version
npm start
```

## License

MIT
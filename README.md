<div align="center">

# mcp-lens

**Real-time local proxy CLI & web dashboard to inspect, debug, and profile MCP (Model Context Protocol) servers — including Context Bloat analysis.**

[![CI](https://github.com/isaquegozzi/mcp-lens/actions/workflows/ci.yml/badge.svg)](https://github.com/isaquegozzi/mcp-lens/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178c6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-38bdf8?style=flat-square)](./LICENSE)

<br />

![mcp-lens live dashboard demo](./docs/assets/demo.gif)

</div>

---

## Why `mcp-lens`?

Developers using **Claude Code**, **Codex**, **Cursor**, and **Antigravity** routinely connect multiple MCP servers (`stdio`, **Streamable HTTP**, and legacy **HTTP+SSE**), yet have almost no visibility into what happens on the wire:

- **Blind JSON-RPC traffic:** hard to see exact `tools/list`, `tools/call`, `resources/*`, `prompts/*`, notifications, and server `stderr` logs in real time.
- **Hidden Context Bloat:** verbose tool descriptions, deep JSON Schemas, unpaginated responses, and inline base64 images silently burn thousands of tokens from your context window before you even type a prompt.
- **Slow or flaky tools:** hard to spot latency spikes, silent `isError: true` tool failures, or iterate quickly on tool arguments without restarting your entire agent session.

**`mcp-lens`** sits transparently between your AI client and any MCP server with sub-millisecond overhead, streaming live telemetry to a lightweight local web dashboard.

---

## Features

- **Stdio & Streamable HTTP / SSE Proxy:** wraps any `stdio` MCP binary (`mcp-lens -- <cmd>`) or proxies remote/local HTTP MCP endpoints (`mcp-lens proxy --target <url>`), supporting `application/json`, `text/event-stream` (SSE tee without buffering), legacy HTTP+SSE `endpoint` rewriting, and MCP 2024–2026 protocol headers.
- **Zero `stdout` Pollution:** in `stdio` mode, `stdout` stays 100% pure JSON-RPC while all `mcp-lens` diagnostics go to `stderr` and child `stderr` logs stream directly into the dashboard.
- **Context Bloat & Token Profiler:** accurate `o200k_base` token counting (with cached schema analysis and fast fallback for huge payloads) breaking down **per-tool schema cost** (`description` vs `inputSchema`), **heaviest responses**, **base64 blob detection**, and **context window budget %** with actionable alerts.
- **Live Inspector, Diff & Isolated Replay:** filterable timeline with keyboard shortcuts (`/` search, `j`/`k` navigate, `Esc` close), collapsible JSON tree with search highlighting, structural **JSON Diff** (including token & latency deltas), and **live Replay** with editable JSON params — safely intercepted in `stdio` mode so replay responses never leak to your IDE client.
- **Offline Trace Sharing:** export/import complete sessions as portable `mcp-lens-trace-v1` JSON files (`mcp-lens inspect trace.json`) with automatic redaction of `Authorization`, cookies, API keys, and secret fields.
- **Multi-Server Friendly:** automatic UI/proxy port fallback (`4820`, `4821`, …) so wrapping multiple MCP servers simultaneously never crashes with `EADDRINUSE`.
- **Clean Dark & Light UI:** respects system `color-scheme` with instant manual toggle and zero FOUC.

---

## Quick Start

### Try the interactive demo right now (no external MCP server needed)

```bash
npx mcp-lens demo --open
```

This launches a built-in realistic Streamable HTTP MCP server, proxies live traffic (including normal calls, bloated schemas/responses, inline base64 images, `isError` failures, and SSE progress streams), and opens the local dashboard where you can inspect, replay, and diff calls immediately.

### Wrap a `stdio` MCP server

```bash
npx mcp-lens -- npx -y @modelcontextprotocol/server-filesystem /path/to/dir
```

Every argument after `--` is passed verbatim to your MCP server. The local dashboard URL is printed to `stderr` (default `http://127.0.0.1:4820`).

### Proxy an HTTP / Streamable HTTP / SSE MCP server

```bash
npx mcp-lens proxy --target https://mcp.example.com/mcp --proxy-port 4821 --ui-port 4820
```

Then point your MCP client to `http://127.0.0.1:4821/mcp` (or `http://127.0.0.1:4821/sse` for legacy HTTP+SSE servers) and open the dashboard at `http://127.0.0.1:4820`.

### Inspect an exported trace offline

```bash
npx mcp-lens inspect ./mcp-lens-trace.json --open
```

---

## IDE & Agent Configuration Examples

### Claude Code (`.mcp.json` or `claude mcp add`)

```json
{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "mcp-lens", "--", "npx", "-y", "@modelcontextprotocol/server-filesystem", "."]
    }
  }
}
```

### Cursor (`.cursor/mcp.json`) & Antigravity (`mcp_config.json`)

```json
{
  "mcpServers": {
    "my-server": {
      "command": "npx",
      "args": ["-y", "mcp-lens", "--", "node", "./dist/mcp-server.js"]
    }
  }
}
```

### Codex (`~/.codex/config.toml`)

```toml
[mcp_servers.filesystem]
command = "npx"
args = ["-y", "mcp-lens", "--", "npx", "-y", "@modelcontextprotocol/server-filesystem", "."]
```

> **Tip:** Wrapping 3+ MCP servers at once works automatically — each `mcp-lens` instance auto-increments its dashboard port (`4820`, `4821`, `4822`, …) and logs the URL to `stderr`.

---

## Architecture

```mermaid
flowchart LR
    Client["MCP Client (Claude Code / Cursor / Codex / Antigravity)"]

    subgraph Lens["mcp-lens"]
        Proxy["Transparent Proxy (Stdio NDJSON / Streamable HTTP + SSE Tee)"]
        Core["Core Engine (JSON-RPC 2.0 Correlator + o200k Token & Bloat Profiler)"]
        Replay["Isolated Replay Interceptor"]
        Store["Ring Buffer Store + Trace v1 Export/Import"]
        Server["Fastify Local Server (REST API + WebSocket + Static Web UI)"]
    end

    Upstream["Target MCP Server (Child Process or Remote HTTP/SSE)"]
    Browser["Web Dashboard (Vite + React + Tailwind)"]

    Client <--> Proxy
    Proxy <--> Upstream
    Proxy -.-> Core
    Core --> Store
    Replay -.-> Proxy
    Store --> Server
    Server <--> Replay
    Server <--> Browser
```

---

## Screenshots

| Timeline, Payload Inspector & Live Bloat Banner (Dark) | Context Bloat & Per-Tool Schema Profiler |
| :---: | :---: |
| ![Timeline & Inspector](./docs/assets/dashboard-timeline.png) | ![Context Bloat Profiler](./docs/assets/dashboard-bloat.png) |

<details>
<summary>Light Theme Preview</summary>

![Context Bloat Light Theme](./docs/assets/dashboard-light.png)

</details>

---

## Context Bloat Alerts

| Alert Code | Default Threshold | What It Detects |
| :--- | :--- | :--- |
| `TOOL_SCHEMA_BLOAT` | `≥ 500` warn / `≥ 1,200` critical tokens | Single tool in `tools/list` with overly verbose description or complex JSON Schema |
| `TOTAL_SCHEMA_OVERHEAD` | `≥ 8,000` warn / `≥ 20,000` critical tokens | Cumulative static token footprint of all registered tools before the first prompt |
| `RESPONSE_PAYLOAD_BLOAT` | `≥ 2,000` warn / `≥ 8,000` critical tokens | Oversized tool/resource response (e.g. unpaginated logs or full raw dumps) |
| `BASE64_BLOB_IN_CONTEXT` | Any inline image/audio or `≥ 4 KB` base64 | Binary/base64 payloads returned inline inside MCP content |
| `HIGH_LATENCY` | `≥ 2,000 ms` warn / `≥ 10,000 ms` critical | Slow MCP tool calls bottlenecking agent turns |
| `REPEATED_ERRORS` | `≥ 2` errors per tool | Tools failing repeatedly (`error` or MCP `result.isError: true`) |

All thresholds and the reference context window (`128k`, `200k`, `1M`) can be configured via CLI flags or adjusted live from the dashboard.

---

## CLI Reference

| Command | Description |
| :--- | :--- |
| `mcp-lens [options] -- <cmd> [args...]` | Wrap a `stdio` MCP server (default shorthand) |
| `mcp-lens stdio [options] -- <cmd> [args...]` | Explicit `stdio` proxy subcommand |
| `mcp-lens proxy --target <url> [options]` | Proxy an HTTP / Streamable HTTP / legacy SSE MCP server |
| `mcp-lens inspect <trace.json> [options]` | Open an exported `mcp-lens-trace-v1` file offline |
| `mcp-lens demo [options]` | Start an interactive demo server with realistic traffic |

### Common Options

| Flag | Default | Description |
| :--- | :--- | :--- |
| `--ui-port <port>` | `4820` | Dashboard HTTP/WebSocket port (auto-increments if busy) |
| `--proxy-port <port>` | `4821` | Local proxy port for `proxy` / `demo` modes |
| `--host <host>` | `127.0.0.1` | Bind host for local servers |
| `--strict-port` | `false` | Fail instead of auto-incrementing when port is occupied |
| `-H, --header "K: V"` | — | Extra upstream header in `proxy` mode (repeatable) |
| `--open` | `false` | Open the dashboard automatically in your default browser |
| `-q, --quiet` | `false` | Suppress startup banner on `stderr` |
| `--export <file>` | — | Auto-export trace JSON on shutdown |
| `--max-events <n>` | `2000` | Maximum exchanges retained in the ring buffer |
| `--bloat-tool-tokens <n>` | `500` | Warning threshold for individual tool schema tokens |
| `--bloat-response-tokens <n>` | `2000` | Warning threshold for single response payload tokens |
| `--bloat-total-tokens <n>` | `8000` | Warning threshold for total `tools/list` schema tokens |
| `--heuristic` | `false` | Use lightweight heuristic token estimator instead of `o200k_base` |
| `--no-redact` | `false` | Disable automatic redaction of auth headers and secret JSON keys |

---

## Security & Privacy

- **100% local:** binds to `127.0.0.1` by default — zero telemetry, zero cloud calls.
- **Secret redaction by default:** `Authorization`, `Cookie`, `X-Api-Key`, and secret JSON fields (`api_key`, `access_token`, `password`, `client_secret`, etc.) are redacted in the dashboard and JSON trace exports while still being forwarded transparently to your upstream server.

---

## Development

```bash
git clone https://github.com/isaquegozzi/mcp-lens.git
cd mcp-lens
npm install

npm run typecheck   # TypeScript check (CLI + Web)
npm run lint        # ESLint
npm test            # Unit + E2E integration tests (stdio, Streamable HTTP/SSE, Dashboard WS)
npm run build       # Build CLI (tsup) + Web UI (Vite)
```

---

## License

MIT © [Isaque Gozzi Duarte](./LICENSE)

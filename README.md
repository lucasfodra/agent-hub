# Agent Hub

**Agent Hub** is a zero-dependency local multi-agent orchestrator for AI coding CLIs (**OpenAI Codex**, **Claude Code**, **Antigravity**, and **DeepSeek**). It coordinates multiple coding agents on the same repository using isolated `git worktree` sandboxes, quota-aware routing, MCP-based delegation, automated PR review workflows, and a mobile-ready PWA dashboard.

Built to run directly on **Node.js 22.6+ / 24** using native TypeScript type stripping — no build step or third-party runtime dependencies required.

---

## Key Features

- **Multi-Agent Orchestration & Routing**: Configure multiple providers and accounts in `hub.config.json`, probe live model catalogs directly from installed CLIs, and route tasks by capability (`plan`, `implement`, `review`, `ui`, `bulk`) with automatic failover when quota windows are exhausted.
- **Git Worktree Isolation**: Each task executes in its own isolated `git worktree` and branch, preventing concurrent agents from colliding on the working tree. Includes diff inspection, merge gates, and pull-request review queues.
- **Maestro Mode & Role-Based Delegation**: Define agent roles in `roles/<id>/ROLE.md`, expose hub tools via the built-in MCP server (`apps/mcp-hub/src/server.ts`), and enforce recursion depth, fan-out, run count, wall-time, and daily USD budget caps (`packages/core/src/limits.ts`).
- **Quota & Budget Guardrails**: Tracks rolling 5-hour/7-day quota windows, cooling states, and estimated USD spend across runs, comparisons, agent reviews, and watchers.
- **Local-First Web & Mobile PWA**: Real-time SSE streaming UI (`apps/web`), file search/editor, optional PTY terminal (`node-pty` with pipe fallback), diagnostics panel with secret redaction, and opt-in token-authenticated remote access (with read-only mode).
- **Hardened Local HTTP Server**: Loopback binding by default, strict `Host`/`Origin` allowlists, path traversal protection (`safePath`), constant-time token checks, rate-limited auth, and atomic state writes. See [`SECURITY.md`](./SECURITY.md).

---

## Architecture

```text
apps/
  hubd/src/server.ts        # Local HTTP/SSE daemon, auth, worktree & task API
  cli/src/main.ts           # CLI entrypoint (agents, run, usage)
  mcp-hub/src/server.ts     # MCP server for inter-agent delegation & recruitment
  web/                      # Zero-build PWA frontend (SSE streaming, diffs, shell, diagnostics)
packages/
  core/src/                 # Auth, config, catalog, quota, router, limits, workspace, proc
  adapters/src/             # Provider adapters (codex, claude, antigravity, deepseek)
roles/
  builder/ROLE.md           # Builder role definition
  reviewer/ROLE.md          # Reviewer role definition
ops/                        # Automated security, quota, routing, role, PTY, and UI test suites
```

---

## Quick Start

### Requirements
- **Node.js >= 22.6** (tested on Node 24 in CI)
- **Git** (for isolated `git worktree` execution)
- One or more supported agent CLIs installed and authenticated locally (`codex`, `claude`, etc.)

### Run the Hub
```bash
git clone https://github.com/lucasfodra/agent-hub.git
cd agent-hub

# Start the local daemon on http://127.0.0.1:4310
npm run hub
```

Or use the CLI directly:
```bash
npm run agents    # Inspect configured agents and status
npm run usage     # View quota and estimated cost summary
```

### Configuration
Edit `hub.config.json` (or layer local overrides via `hub.local.json`) to register your projects, agent accounts, routing priorities, delegation limits, and daily USD budget.

---

## Testing & Verification

The repository includes an automated verification suite that runs without external `node_modules` (mirrored in `.github/workflows/ci.yml`):

```bash
# Unit & static checks
node ops/test-limits.mjs       # Delegation depth, fan-out, budget & quota policies
node ops/scan-encoding.mjs     # UTF-8 BOM & mojibake guard
node ops/test-imports.mjs      # Native Node import verification
node ops/test-quota.mjs        # Quota cooling & window exhaustion rules
node ops/test-models.mjs       # Dynamic CLI model catalog resolution

# Integration checks (against a running hubd on 127.0.0.1:4310)
node ops/test-security.mjs     # Host/Origin checks, path traversal, body limits, shell guardrails
node ops/test-diagnostics.mjs  # Rotating logs, secret redaction, global error handlers
node ops/test-roles.mjs        # Role definitions, maestro recruitment & caps
node ops/test-team.mjs         # Project team selection & measured capabilities
node ops/test-pty.mjs          # Optional PTY wiring using ops/fake-pty.mjs
```

---

## Security

Agent Hub runs locally with your user permissions. By default it binds strictly to `127.0.0.1` and enforces `Host`/`Origin` validation, path confinement, constant-time token comparison for opt-in remote access, and log redaction. See [`SECURITY.md`](./SECURITY.md) for the full threat model, verified defenses, and known limitations.

---

## License

MIT © 2026 Lucas Fodra. See [`LICENSE`](./LICENSE).

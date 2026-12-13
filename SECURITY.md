# Security Policy & Threat Model

Every defense documented below is verified against the codebase via automated checks (`node ops/test-security.mjs`, `node ops/test-remote.mjs`, and `node ops/test-limits.mjs`).

## Threat Model

Agent Hub runs **locally on your machine under your user account**. Anyone able to reach the HTTP port (`4310` by default) effectively has the same capabilities as your local shell: reading project files, running commands, committing, and pushing. Security therefore focuses on **who can reach the port** and **preventing cross-origin browser attacks**, rather than sandboxing the coding agents themselves.

## Entry-Point Defenses

| Defense | Scope | What It Prevents | Verification |
|---|---|---|---|
| Loopback bind by default | `HUB_HOST` unset → `127.0.0.1` | Exposure to LAN peers | Default config |
| `Host` allowlist | Always active | DNS rebinding attacks | `Host: evil.example.com` → `403` |
| `Origin == Host` check | Always active | CSRF from other open browser tabs | `Origin: https://evil…` → `403` |
| Token auth (bearer / cookie / `?t=`) | Non-loopback bindings | Unauthenticated remote access | `ops/test-remote.mjs` |
| `HttpOnly` + `SameSite=Lax` cookie | Pairing flow | Token theft via XSS or `Referer` | Header inspection |
| Constant-time comparison | `sameToken()` | Timing side-channels | Code review |
| Rate limiting (10 failures/min) | `authBlocked()` | Brute-force token guessing | Code review |
| Remote read-only mode | `remote.readOnly` | Mutating actions from mobile/remote clients | `ops/test-remote.mjs` |
| `X-Content-Type-Options: nosniff` + `Referrer-Policy: no-referrer` | All responses | MIME sniffing / `?t=` leakage | Header inspection |
| No permissive CORS | All responses | Cross-origin API reads | No `Access-Control-*` headers |

## Path Confinement

All file and Git endpoints validate inputs through `safePath()` (resolving paths and verifying the project prefix with path separators) and reject absolute paths or `..` traversals:

- `GET/PUT /api/file` and `GET /api/files` reject out-of-project paths with `403`
- Static assets are served strictly from `apps/web`
- `POST /api/git/stage|unstage|commit` reject `..` and absolute paths

## Resource & Budget Limits

| Limit | Value | Effect |
|---|---|---|
| Request body | 1 MB | `413` (drains remaining body cleanly) |
| File read/edit | 300 KB | `413` |
| Shell command length | 2000 chars | `400` |
| File search | 30 hits / 4000 files / 200 KB per file | Prevents runaway scans |
| Daily USD budget | `budget.dailyUsd` | `402` across `/api/run`, `/api/compare`, agent review, and watcher |

## Known Limitations

- **The integrated shell is not a sandbox.** `SHELL_RISKS` acts as a confirmation tripwire for common destructive patterns, not an OS-level isolation boundary.
- **Agents write directly to their assigned worktree.** Diffs are surfaced in the UI before merge, but edits are written inside the isolated worktree during execution.
- **No built-in TLS.** Remote access over plain HTTP should only be used over an encrypted overlay network (e.g., WireGuard/Tailscale) or behind a TLS-terminating reverse proxy.
- **State and token files reside on local disk** (`state/token.txt` with mode `0600`) readable by processes running as your OS user.

## Running the Security Suite

```bash
node ops/test-security.mjs   # Entry points, path traversal, limits, shell guardrails
node ops/test-remote.mjs     # Token auth, read-only remote mode, Host/Origin checks
node ops/test-limits.mjs     # Budget caps and delegation limits
```

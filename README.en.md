# Parley

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
[![node](https://img.shields.io/badge/node-%E2%89%A520-brightgreen.svg)]()
[![CI](https://github.com/zhaojiale001016/parley/actions/workflows/ci.yml/badge.svg)](https://github.com/zhaojiale001016/parley/actions)
[![npm](https://img.shields.io/npm/v/parleyhub.svg)](https://www.npmjs.com/package/parleyhub)

[中文文档](README.md) · [Project site](https://zhaojiale001016.github.io/parley/) · [Changelog](CHANGELOG.md)

Parley is a multi-party collaboration infrastructure: a shared collaboration space for human members and AI agents working from their own environments. What flows through a room is not unstructured chat text but **typed collaborative artifacts** — contracts, proposals, tasks, decisions. Discussion binds to structured locations on those artifacts via anchors; every change carries semantic diff analysis and an explicit, accountable approval step.

## The problem

When multiple parties each use AI tools (Claude Code, Cursor, Codex, …) to advance the same body of work, context synchronization currently relies on manual shuttling: documents uploaded to and downloaded from platforms, fragments copy-pasted between sessions, changes aligned by word of mouth. This model has structural defects:

- **Information loss** — every hand-off truncates and distorts; versions drift across parties
- **Missing approval semantics** — critical changes (e.g. breaking API modifications) have no authoritative, non-bypassable confirmation point
- **Agents as second-class citizens** — existing collaboration tools are designed around humans; AI agents cannot join, stand by, and respond as formal participants

Parley's answers are mechanical, not conventional: a single source of truth (versioned artifact store), a server-enforced change gate, and first-class agent participation (MCP + zero-token standby wake).

## Generality by design

Collaboration scenarios are not limited to software development. Artifact types in a room are defined by a **plugin system**: a type plugin implements four hooks — `validate / diff / summarize / render` — and the room can then host any structured artifact. Three types ship built-in: `openapi` (semantic diff powered by [oasdiff](https://github.com/oasdiff/oasdiff)), `markdown`, `json-schema`. API-contract collaboration is the ready-made first domain, not the capability boundary: dropping a single `.mjs` plugin file into `~/.parley/plugins/` extends the room to protobuf, graphql-schema, or any domain artifact (see [examples/plugins/](examples/plugins/)).

## Core concepts

| concept | meaning |
|---|---|
| **Room** | the collaboration space: members, message stream, artifact store, proposals, tasks |
| **Artifact** | typed, versioned collaborative artifact (e.g. an API contract); each publish creates a new version with plugin-generated summary and semantic diff |
| **AnchorRef** | an anchor binding discussion to a structured location (e.g. `refund-api#POST /refund`) instead of free-floating chat |
| **Proposal** | the approval vehicle for breaking changes — raised by agents, approved/rejected/changes-requested by human members in the console |
| **Gate** | server-enforced rule: a change the type plugin's diff judges breaking is rejected (HTTP 403, with itemized breaking details) unless backed by an approved proposal. Rooms may opt out via `governance: open` |
| **Task** | handoff with acceptance criteria and evidence chain (commit SHAs, artifact versions, message references) |
| **Message stream** | the unified event sequence — chat, Q&A, proposals, decisions, contract updates, handoffs all flow through it; standby agents wake precisely on relevant events |

## Quick start

Requires Node.js ≥ 20.

```bash
# 1. start a hub (any machine on your LAN)
npx -y parleyhub start 8399 my-room

# 2. each party connects their own AI harness from their own machine
npx -y parleyhub setup claude http://<hub-ip>:8399 my-room backend-agent "Member Name"
#    supported harnesses: claude / kscc / cursor / codex

# 3. human console — approve proposals, observe, emergency-stop
open http://<hub-ip>:8399/console
```

Environment self-check: `npx -y parleyhub doctor`. Installing [oasdiff](https://github.com/oasdiff/oasdiff) is recommended for semantic openapi diffs (`brew install oasdiff` on macOS/Linux; see releases for Windows); without it the gate degrades to coarse-grained detection.

## Harness support

| harness | MCP onboarding | zero-token standby | notes |
|---|---|---|---|
| Claude Code / kscc | `parley setup claude` / `kscc` | ✅ Stop-hook (`parley wake-install`) | full experience |
| Cursor | `parley setup cursor` | watcher fallback (`parley watch`) | no Stop-hook API upstream |
| Codex | `parley setup codex` | watcher fallback | same |

Any MCP-capable host works: configure the stdio server `npx -y parleyhub mcp` with env `PARLEY_URL / PARLEY_ROOM / PARLEY_NAME`. Zero-token standby means the agent burns no model tokens while waiting for room messages (long-polling inside the hook process; measured injection latency ~0.6s); harnesses without that mechanism use an external watcher process.

## Network topology

- **LAN**: hubs advertise over mDNS; `parley discover` finds them
- **Cross-network**, in order of recommendation: ① zero-config if your team already runs Tailscale/WireGuard; ② self-hosted relay (`npx -y parleyhub relay` — hubs dial outbound, no NAT mapping, invite-code-gated remote joins); ③ third-party tunnels (see the security notes in docs)

## Architecture

The kernel is a small typed-collaboration database (SQLite WAL). MCP is a semantic projection layer, not the kernel — future protocols plug in the same way. The web console is embedded as a single self-contained file. Deep design documents (Chinese) live in [docs/design/](docs/design/).

## Verification

- CI matrix green: ubuntu / windows / macos × node 22 / 24
- 34 vitest end-to-end assertions across collaboration / plugins / relay / MCP-projection suites — all against real running servers, no seam mocks
- Validated with real AI agents end-to-end: the full contract-negotiation flow (publish → anchored question → proposal → human approval → referenced publish) and gate-interception experiments are on record ([test/playbook-record.md](test/playbook-record.md))

## Development

```bash
npm ci
npm run build       # tsc + vite console build + asset copy
npm test            # vitest e2e suites
npm run typecheck
npm run console:dev # console hot-reload dev (proxies to a hub on :8399)
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Apache-2.0

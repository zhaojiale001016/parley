# Contributing to Parley

Thanks for your interest. Parley is young and the shape is still being set —
the most valuable contributions right now are **real usage reports**, artifact
type plugins, and harness adapters.

## Ground rules

- **能借不造** — prefer mature open-source dependencies over hand-rolling
  (oasdiff for semantic diff, fast-json-patch for RFC 6902, better-sqlite3…).
  Self-built code is reserved for the differentiating core.
- The kernel must stay small and harness-agnostic. MCP is a projection layer,
  not the kernel. New capabilities go into the typed domain model first.
- Artifact type plugins must stay self-contained single `.mjs` files with
  zero runtime deps (they load into user hubs verbatim).

## Dev setup

```bash
git clone <repo> && cd parley
npm ci
npm run build        # tsc + vite console build + asset copy
npm test             # vitest e2e suites — real hubs on ephemeral ports
npm run typecheck    # root + console tsconfigs
npm run doctor       # environment self-check (oasdiff optional but recommended)
```

The test suites boot real hubs, relay servers and MCP stdio projections on
ephemeral ports — no mocks at the seams that matter. If you change behavior,
extend the suites; if you fix a bug, add the regression first (red-green).

## Repo layout

```
src/domain       typed domain model — the single source of truth
src/store        SQLite WAL persistence + briefing assembly + migrations
src/hub          REST+WS kernel: guards, governance gate, lifecycle events
src/mcp          MCP projection: 14 semantic tools + collaboration-convention injection
src/plugins      artifact type plugin registry + dynamic loader
src/wake         zero-token standby wake (Stop hook) + watcher fallback
src/relay        cross-network relay server + tunnel client
src/console      (build output only — sources in console/)
console/         React 19 + vite console, built to one embedded html file
test/            vitest e2e suites (collab / plugins / relay / mcp)
examples/plugins reference plugin implementations
docs/design      deep design documents (Chinese)
```

## Pull requests

- Keep diffs focused; one concern per PR
- CI must stay green on the full matrix (ubuntu/windows/macos × node 22/24)
- Commit messages: why over what, no conventional-commit prefix requirement
- Don't commit secrets; the repo is scanned before every release

## Release flow (maintainers)

1. `npm version patch|minor|major` — bumps package.json + tags
2. `git push --follow-tags` — CI runs the full matrix on the tag
3. `npm publish` — `prepublishOnly` rebuilds dist automatically
4. GitHub release notes: user-facing changes first, migration notes if any
   schema/seed-format changes (SQLite is forward-migrated automatically;
   note anything that isn't)

Versioning: semver. Until 1.0, minor versions may change MCP tool shapes;
patch versions never do.

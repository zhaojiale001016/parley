/**
 * `parley setup <harness>` — one-command onboarding per AI coding harness.
 * Writes the MCP server entry into the harness's own config file (idempotent,
 * backup first, never touches other entries), then prints next steps.
 *
 * Harness config shapes (verified against real installations):
 *   claude/kscc: ~/.claude.json / ~/.kscc.json   → top-level "mcpServers" object
 *   cursor:      ~/.cursor/mcp.json              → top-level "mcpServers" object
 *   codex:       ~/.codex/config.toml            → [mcp_servers.NAME] tables
 */
import { readFileSync, writeFileSync, existsSync, copyFileSync, mkdirSync } from "node:fs";
import { homedir, platform } from "node:os";
import { join, dirname } from "node:path";

export type Harness = "claude" | "kscc" | "cursor" | "codex";

export interface SetupOpts {
  harness: Harness;
  hubUrl: string;
  room: string;
  name: string;
  owner?: string;
  profile?: Record<string, unknown>;
}

function backup(file: string): void {
  if (existsSync(file)) copyFileSync(file, `${file}.parley-bak`);
}

function serverEntry(opts: SetupOpts): { command: string; args: string[]; env: Record<string, string> } {
  const env: Record<string, string> = {
    PARLEY_URL: opts.hubUrl,
    PARLEY_ROOM: opts.room,
    PARLEY_NAME: opts.name,
  };
  if (opts.owner) env.PARLEY_OWNER = opts.owner;
  env.PARLEY_HARNESS = opts.harness;
  if (opts.profile) env.PARLEY_PROFILE_JSON = JSON.stringify(opts.profile);
  return { command: "npx", args: ["-y", "parleyhub", "mcp"], env };
}

function installJsonMcp(file: string, opts: SetupOpts): string {
  mkdirSync(dirname(file), { recursive: true });
  const cfg = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  cfg.mcpServers ??= {};
  const key = `parley-${opts.room}`;
  const already = JSON.stringify(cfg.mcpServers[key] ?? null) === JSON.stringify(serverEntry(opts));
  if (already) return "already configured";
  backup(file);
  cfg.mcpServers[key] = serverEntry(opts);
  writeFileSync(file, JSON.stringify(cfg, null, 2));
  return "configured";
}

function installCodexMcp(file: string, opts: SetupOpts): string {
  mkdirSync(dirname(file), { recursive: true });
  const entry = serverEntry(opts);
  const key = `parley-${opts.room}`;
  // surgical splice: drop any existing [mcp_servers.parley-*] block for this
  // room, append a fresh one. everything else in the file is preserved
  // byte-for-byte (comments included — a full TOML re-serialize would lose them).
  let text = existsSync(file) ? readFileSync(file, "utf8") : "";
  const header = `[mcp_servers.${key}]`;
  const lines = text.split("\n");
  const out: string[] = [];
  let skipping = false;
  for (const line of lines) {
    if (line.trim() === header || line.trim() === `[mcp_servers.${key}.env]`) { skipping = true; continue; }
    if (skipping && /^\s*\[/.test(line)) skipping = false;
    if (!skipping) out.push(line);
  }
  const envLines = Object.entries(entry.env).map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join("\n");
  const block = [
    "",
    header,
    `command = ${JSON.stringify(entry.command)}`,
    `args = [${entry.args.map((a) => JSON.stringify(a)).join(", ")}]`,
    "",
    `[mcp_servers.${key}.env]`,
    envLines,
    "",
  ].join("\n");
  const next = out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n" + block;
  const already = existsSync(file) && readFileSync(file, "utf8") === next;
  if (already) return "already configured";
  backup(file);
  writeFileSync(file, next);
  return "configured";
}

export function setupHarness(opts: SetupOpts): { file: string; action: string; notes: string[] } {
  const home = homedir();
  const notes: string[] = [];
  let file: string, action: string;
  switch (opts.harness) {
    case "claude":
    case "kscc": {
      file = join(home, `.${opts.harness}.json`);
      action = installJsonMcp(file, opts);
      notes.push(`零 token 值守: parley wake-install ${opts.harness} ${opts.hubUrl} ${opts.room} ${opts.name}`);
      break;
    }
    case "cursor": {
      file = join(home, ".cursor", "mcp.json");
      action = installJsonMcp(file, opts);
      notes.push("cursor 无 Stop hook 机制——值守用兜底 watcher: parley watch（见 docs）");
      break;
    }
    case "codex": {
      file = join(home, ".codex", "config.toml");
      action = installCodexMcp(file, opts);
      notes.push("codex 无 Stop hook 机制——值守用兜底 watcher: parley watch（见 docs）");
      break;
    }
  }
  notes.push(`重启/刷新 ${opts.harness} 后 agent 自动入房 "${opts.room}"`);
  return { file, action, notes };
}

/** `parley doctor` — cross-platform environment self-check. */
export async function doctor(): Promise<void> {
  const { execFile } = await import("node:child_process");
  const rows: Array<[string, string, string]> = []; // [check, status, detail]
  const ok = (name: string, detail: string) => rows.push([name, "✅", detail]);
  const warn = (name: string, detail: string) => rows.push([name, "⚠️ ", detail]);
  const bad = (name: string, detail: string) => rows.push([name, "❌", detail]);

  rows.push(["platform", "✅", `${platform()} ${process.arch}`]);
  const nodeMajor = parseInt(process.version.slice(1), 10);
  if (nodeMajor >= 20) ok("node", process.version);
  else bad("node", `${process.version} — need >= 20`);

  try {
    const { openDb } = await import("./store/db.js");
    const db = openDb(":memory:");
    db.close();
    ok("better-sqlite3", "native module loads");
  } catch (e) {
    bad("better-sqlite3", `${(e as Error).message} — reinstall or use a node version with prebuilds`);
  }

  await new Promise<void>((resolve) => {
    execFile("oasdiff", ["--version"], (err, stdout) => {
      if (err) warn("oasdiff", "not on PATH — openapi semantic diff degrades to incompatible-only. mac/linux: brew install oasdiff — windows/other: https://github.com/oasdiff/oasdiff/releases");
      else ok("oasdiff", (stdout ?? "").toString().split("\n")[0].trim() || "present");
      resolve();
    });
  });

  const dir = join(homedir(), ".parley");
  try {
    mkdirSync(dir, { recursive: true });
    const probe = join(dir, ".doctor-probe");
    writeFileSync(probe, "x");
    const { rmSync } = await import("node:fs");
    rmSync(probe);
    ok("~/.parley writable", dir);
  } catch (e) {
    bad("~/.parley writable", (e as Error).message);
  }

  console.log("\n  parley doctor\n");
  const w = Math.max(...rows.map(([n]) => n.length));
  for (const [name, status, detail] of rows) console.log(`  ${status} ${name.padEnd(w)}  ${detail}`);
  console.log();
}

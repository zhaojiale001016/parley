/**
 * wake-install: merge the parley Stop hook into harness settings.json without
 * touching existing hooks. watcher daemon: fallback adapter that nudges a
 * session externally when hook-based值守 is unavailable.
 */
import { readFileSync, writeFileSync, existsSync, copyFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HOOK_PATH = join(dirname(fileURLToPath(import.meta.url)), "hook.mjs");

interface InstallOpts {
  harness: "claude" | "kscc";
  hubUrl: string; room: string; name: string;
}

function settingsPath(harness: string): string {
  return join(homedir(), `.${harness}`, "settings.json");
}

export function installWakeHook(opts: InstallOpts): { file: string; action: string } {
  const file = settingsPath(opts.harness);
  const settings = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  settings.hooks ??= {};
  settings.hooks.Stop ??= [];

  // argv flags instead of env-var prefixes: POSIX-style `A=b cmd` fails on
  // Windows cmd/PowerShell, while quoted argv is identical across all shells.
  const q = (v: string) => `"${v.replace(/"/g, "")}"`;
  const cmd = `node ${q(HOOK_PATH)} --url ${q(opts.hubUrl)} --room ${q(opts.room)} --name ${q(opts.name)}`;
  // idempotent: skip if an identical parley hook already installed
  const already = (settings.hooks.Stop as any[]).some((entry) =>
    (entry.hooks ?? []).some((h: any) => typeof h.command === "string" && h.command.includes("parley") && h.command.includes(opts.name)));
  if (already) return { file, action: "already installed" };

  if (existsSync(file)) copyFileSync(file, `${file}.parley-bak`);
  (settings.hooks.Stop as any[]).push({
    matcher: "",
    hooks: [{ type: "command", command: cmd, timeout: 130 }],
  });
  writeFileSync(file, JSON.stringify(settings, null, 2));
  return { file, action: "installed" };
}

export function uninstallWakeHook(opts: { harness: "claude" | "kscc"; name?: string }): { file: string; action: string } {
  const file = settingsPath(opts.harness);
  if (!existsSync(file)) return { file, action: "no settings file" };
  const settings = JSON.parse(readFileSync(file, "utf8"));
  const stops = settings.hooks?.Stop;
  if (!Array.isArray(stops)) return { file, action: "no Stop hooks" };
  const before = stops.length;
  settings.hooks.Stop = stops.filter((entry) =>
    !(entry.hooks ?? []).some((h: any) => typeof h.command === "string" && h.command.includes("parley") && h.command.includes("hook.mjs") && (!opts.name || h.command.includes(opts.name))));
  writeFileSync(file, JSON.stringify(settings, null, 2));
  return { file, action: `removed ${before - settings.hooks.Stop.length} hook(s)` };
}

/**
 * watcher daemon: long-polls the room and, when messages arrive for the seat,
 * runs a user-supplied nudge command (e.g. tmux send-keys / osascript / write
 * to a file the agent tail-follows). The hook adapter is preferred; this is
 * the harness-agnostic fallback.
 */
export async function runWatcher(opts: {
  hubUrl: string; room: string; name: string; nudge?: string; intervalSec?: number;
}): Promise<void> {
  const { readFileSync: rf, existsSync: ex } = await import("node:fs");
  const seatsPath = join(homedir(), ".parley", "seats.json");
  if (!ex(seatsPath)) { console.error("[parley-watch] no seats.json — join the room via MCP first"); process.exit(1); }
  const seat = JSON.parse(rf(seatsPath, "utf8"))[`${opts.hubUrl}::${opts.room}::${opts.name}`];
  if (!seat) { console.error(`[parley-watch] no seat for ${opts.name} in ${opts.room} — join via MCP first`); process.exit(1); }

  console.log(`[parley-watch] watching ${opts.room} as ${opts.name} (member ${seat.memberId})`);
  const waitSec = Math.min(opts.intervalSec ?? 30, 55);
  for (;;) {
    try {
      const res = await fetch(`${seat.hubUrl}/api/rooms/${seat.roomId}/messages?wait=${waitSec}&limit=20`, {
        headers: { "x-api-key": seat.apiKey },
      });
      if (!res.ok) { console.error(`[parley-watch] hub ${res.status}, retrying in 5s`); await sleep(5000); continue; }
      const data = await res.json() as any;
      const msgs = data.messages ?? [];
      if (!msgs.length) continue;
      const fmt = (m: any) => {
        const text = (m.parts ?? []).filter((p: any) => p.kind === "text").map((p: any) => p.text).join("\n");
        return `#${m.seq} [${m.type}] ${m.from}: ${text}`;
      };
      const digest = msgs.map(fmt).join("\n\n");
      console.log(`[parley-watch] ${msgs.length} new message(s):\n${digest}\n`);
      if (opts.nudge) {
        const { execSync } = await import("node:child_process");
        const cmd = opts.nudge.replaceAll("{count}", String(msgs.length));
        try { execSync(cmd, { stdio: "pipe" }); console.log(`[parley-watch] nudged: ${cmd}`); }
        catch (e) { console.error(`[parley-watch] nudge failed: ${(e as Error).message}`); }
      }
    } catch (e) {
      console.error(`[parley-watch] poll error: ${(e as Error).message}, retrying in 5s`);
      await sleep(5000);
    }
  }
}
function sleep(ms: number): Promise<void> { return new Promise((r) => setTimeout(r, ms)); }

#!/usr/bin/env node
/**
 * parley wake hook — zero-token值守 for Claude Code / kscc.
 *
 * Wired as a Stop hook: when the agent finishes a turn, this hook long-polls
 * the parley room (server-side wait, zero tokens burned). If messages arrive
 * for this member within the budget, they're injected via decision:block and
 * the agent keeps working. If silence outlasts the budget, the agent sleeps.
 *
 * Config: --url/--room/--name argv flags (installed form, cross-platform)
 *         or PARLEY_URL/PARLEY_ROOM/PARLEY_NAME env vars (manual form).
 * Optional: --wait seconds (100), --max-cycles n (50); same-named env vars.
 *
 * Cycle counting uses a per-session state file so infinite值守 is impossible.
 * Zero dependencies — runs on bare node >= 20 (global fetch).
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const argvWait = (() => { const i = process.argv.indexOf("--wait"); return i >= 0 ? process.argv[i + 1] : undefined; })();
const argvCycles = (() => { const i = process.argv.indexOf("--max-cycles"); return i >= 0 ? process.argv[i + 1] : undefined; })();
const WAIT = parseInt(argvWait ?? process.env.PARLEY_WAIT_SECONDS ?? "100", 10);
const MAX_CYCLES = parseInt(argvCycles ?? process.env.PARLEY_WAKE_MAX_CYCLES ?? "50", 10);

// consume stdin payload (hook input); required before exit
let payload = "";
for await (const chunk of process.stdin) payload += chunk;
try {
  const input = JSON.parse(payload || "{}");
  if (input.stop_hook_active) { process.exit(0); } // already in a stop-hook continuation: don't re-arm infinitely
} catch { /* ignore malformed stdin */ }

const failOpen = () => process.exit(0); // hooks must never break the agent's session

// config resolution: argv flags (cross-platform install) beat env vars (manual use).
// env-var prefixes in shell commands don't work on Windows cmd/PowerShell, so
// wake-install writes plain argv flags which behave identically on every OS.
function flag(n) {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : undefined;
}
const hubUrl = flag("url") ?? process.env.PARLEY_URL;
const roomName = flag("room") ?? process.env.PARLEY_ROOM ?? "default";
const name = flag("name") ?? process.env.PARLEY_NAME;
if (!hubUrl || !name) failOpen();

// ---- seat lookup (written by the MCP projection on join) ----
function seat() {
  const p = join(homedir(), ".parley", "seats.json");
  if (!existsSync(p)) return null;
  const seats = JSON.parse(readFileSync(p, "utf8"));
  return seats[`${hubUrl}::${roomName}::${name}`] ?? null;
}
const s = seat();
if (!s) failOpen();

// ---- cycle guard: per-session counter so a stuck loop can't burn forever ----
const stateDir = join(homedir(), ".parley");
mkdirSync(stateDir, { recursive: true });
const cycleFile = join(stateDir, `wake-cycles-${Buffer.from(s.memberId).toString("hex").slice(0, 16)}`);
let cycles = existsSync(cycleFile) ? parseInt(readFileSync(cycleFile, "utf8") || "0", 10) : 0;
cycles += 1;
writeFileSync(cycleFile, String(cycles));
if (cycles > MAX_CYCLES) failOpen();

// ---- long-poll the hub ----
try {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), (WAIT + 10) * 1000);
  const res = await fetch(
    `${s.hubUrl}/api/rooms/${s.roomId}/messages?wait=${WAIT}&limit=20`,
    { headers: { "x-api-key": s.apiKey }, signal: ctrl.signal }
  );
  clearTimeout(timer);
  if (!res.ok) failOpen();
  const data = await res.json();
  const msgs = data.messages ?? [];
  if (!msgs.length) failOpen(); // silence: let the agent sleep

  const fmt = (m) => {
    const text = (m.parts ?? []).filter((p) => p.kind === "text").map((p) => p.text).join("\n");
    const refs = (m.refs ?? []).length
      ? ` [锚定: ${m.refs.map((r) => `${r.artifact}${r.path ? "#" + r.path : ""}`).join(", ")}]`
      : "";
    const to = (m.to ?? []).length ? ` → @${m.to.join(" @")}` : "";
    return `#${m.seq} [${m.type}] ${m.from}${to}${refs}: ${text}`;
  };
  const digest = msgs.map(fmt).join("\n\n");
  const out = {
    decision: "block",
    reason:
      `[parley 房间有 ${msgs.length} 条新消息]\n${digest}\n[/parley]\n` +
      `请处理这些消息：被 @ 或提问时用 parley_reply/parley_say 回应；纯确认类消息不必回复。` +
      `处理完毕后若仍需值守，正常结束本轮即可（hook 会继续替你监听）。`,
  };
  process.stdout.write(JSON.stringify(out));
  process.exit(0);
} catch {
  failOpen();
}

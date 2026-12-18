/**
 * Hub server: Hono REST + WebSocket event stream + embedded console static files.
 * Canonical API of the system — the MCP projection adapts this surface.
 */
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { WebSocketServer } from "ws";
import { EventEmitter } from "node:events";
import type { CollabService } from "./service.js";
import type { Repo } from "../store/repo.js";
import { ParleyError } from "../domain/types.js";
import { listArtifactTypes } from "../plugins/artifacts/index.js";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const bus = new EventEmitter();
bus.setMaxListeners(200);

export function emit(roomId: string, kind: string, payload: unknown): void {
  bus.emit(`room:${roomId}`, { kind, payload, at: Date.now() });
}

function errBody(e: unknown): { code: string; message: string } {
  if (e instanceof ParleyError) return { code: e.code, message: e.message };
  return { code: "internal", message: (e as Error).message };
}
function errStatus(e: unknown): number {
  return e instanceof ParleyError ? e.status : 500;
}

const CONSOLE_PATHS = [
  join(dirname(fileURLToPath(import.meta.url)), "../console/index.html"), // installed dist layout
  join(process.cwd(), "src/console/built/index.html"), // repo dev after vite build
];

export function createApp(service: CollabService, repo: Repo): Hono {
  const app = new Hono();

  const consoleHtml = (): string | null => {
    for (const p of CONSOLE_PATHS) if (existsSync(p)) return readFileSync(p, "utf8");
    return null;
  };
  app.get("/", (c) => c.redirect("/console"));
  app.get("/console", (c) => {
    const html = consoleHtml();
    return html ? c.html(html) : c.text("console assets missing", 404);
  });

  app.onError((e, c) => c.json({ error: errBody(e) }, errStatus(e) as any));

  const auth = (c: any) => service.auth(c.req.param("id"), c.req.header("x-api-key") ?? c.req.header("authorization"));

  // ---------- rooms ----------
  app.post("/api/rooms", async (c) => {
    const body = await c.req.json() as any;
    const room = repo.createRoom(body.name ?? "default", body.governance === "open" ? "open" : "strict");
    return c.json(room, 201);
  });
  app.get("/api/rooms", (c) => c.json(repo.listRooms().map(({ inviteCode: _i, ...r }) => r)));
  // invite code visible to members only (for sharing with remote collaborators)
  app.get("/api/rooms/:id/invite", (c) => {
    auth(c);
    return c.json({ inviteCode: repo.getRoom(c.req.param("id")).inviteCode });
  });

  // ---------- join ----------
  app.post("/api/rooms/:id/join", async (c) => {
    const body = await c.req.json() as any;
    // relay-arriving traffic must prove the invite code — LAN trust model does not scale to the open internet
    if (c.req.header("x-parley-via") === "relay") {
      const room = repo.getRoom(c.req.param("id"));
      if (!body.inviteCode || body.inviteCode !== room.inviteCode)
        throw new ParleyError("invite_required", "joining via relay requires the room invite code (ask the room owner — console shows it after joining locally)", 403);
    }
    const { member, apiKey } = repo.joinRoom(c.req.param("id"), {
      kind: body.kind ?? "agent", name: body.name, owner: body.owner,
      harness: body.harness, profile: body.profile,
    });
    emit(c.req.param("id"), "member_joined", { memberId: member.memberId, name: member.name, kind: member.kind });
    const briefing = service.briefing(c.req.param("id"), member);
    return c.json({ memberId: member.memberId, apiKey, briefing }, 201);
  });

  // ---------- briefing / members ----------
  app.get("/api/rooms/:id/briefing", (c) => {
    const m = auth(c);
    return c.json(service.briefing(c.req.param("id"), m));
  });
  app.get("/api/rooms/:id/members", (c) => {
    auth(c);
    return c.json(repo.listMembers(c.req.param("id")));
  });

  // ---------- messages ----------
  app.post("/api/rooms/:id/messages", async (c) => {
    const m = auth(c);
    const body = await c.req.json() as any;
    const msg = service.postMessage(c.req.param("id"), m, body);
    emit(c.req.param("id"), "message", msg);
    return c.json(msg, 201);
  });
  app.get("/api/rooms/:id/messages", async (c) => {
    const m = auth(c);
    const roomId = c.req.param("id");
    const wait = parseInt(c.req.query("wait") ?? "0", 10);
    const afterSeq = parseInt(c.req.query("after") ?? String(repo.getCursor(roomId, m.memberId)), 10);
    const deadline = Date.now() + Math.min(wait, 120) * 1000;
    // long-poll loop: return immediately when messages exist
    for (;;) {
      const msgs = service.readMessages(roomId, m, {
        afterSeq, limit: parseInt(c.req.query("limit") ?? "100", 10),
        types: c.req.query("types")?.split(",") as any,
        artifactRef: c.req.query("artifactRef") ?? undefined,
      });
      if (msgs.length || Date.now() >= deadline || wait <= 0) {
        return c.json({ messages: msgs, cursor: msgs.length ? msgs[msgs.length - 1].seq : afterSeq });
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  });

  // ---------- artifacts ----------
  app.put("/api/rooms/:id/artifacts/:name", async (c) => {
    const m = auth(c);
    const body = await c.req.json() as any;
    const result = await service.putArtifact(c.req.param("id"), m, {
      name: c.req.param("name"), type: body.type, content: body.content,
      expectedVersion: body.expectedVersion, proposalRef: body.proposalRef,
    });
    emit(c.req.param("id"), "artifact_updated", { name: result.artifact.name, version: result.version.n, author: m.memberId });
    return c.json(result, 201);
  });
  app.patch("/api/rooms/:id/artifacts/:name", async (c) => {
    const m = auth(c);
    const body = await c.req.json() as any;
    if (!Array.isArray(body.patch)) throw new ParleyError("bad_request", "patch must be an RFC 6902 JSON Patch array", 400);
    const result = await service.patchArtifact(c.req.param("id"), m, {
      name: c.req.param("name"), patch: body.patch,
      expectedVersion: body.expectedVersion, proposalRef: body.proposalRef,
    });
    emit(c.req.param("id"), "artifact_updated", { name: result.artifact.name, version: result.version.n, author: m.memberId });
    return c.json(result, 201);
  });
  app.get("/api/rooms/:id/artifacts/:name", (c) => {
    auth(c);
    const v = c.req.query("version");
    const format = c.req.query("format") ?? "full";
    const ver = repo.getArtifactVersion(c.req.param("id"), c.req.param("name"), v ? parseInt(v, 10) : undefined);
    if (format === "summary") return c.json({ name: c.req.param("name"), version: ver.n, summary: ver.summary, type: ver.type });
    return c.json(ver);
  });
  app.get("/api/rooms/:id/artifacts/:name/versions", (c) => {
    auth(c);
    const a = repo.getArtifact(c.req.param("id"), c.req.param("name"));
    return c.json(a);
  });
  app.get("/api/rooms/:id/artifacts/:name/diff", async (c) => {
    auth(c);
    const from = parseInt(c.req.query("from") ?? "0", 10);
    const to = parseInt(c.req.query("to") ?? "0", 10);
    if (!from || !to) throw new ParleyError("bad_request", "diff requires ?from=N&to=M", 400);
    return c.json(await service.diffArtifact(c.req.param("id"), c.req.param("name"), from, to));
  });
  app.get("/api/rooms/:id/artifact-types", (c) => {
    auth(c);
    return c.json(listArtifactTypes());
  });

  // ---------- proposals ----------
  app.post("/api/rooms/:id/proposals", async (c) => {
    const m = auth(c);
    const body = await c.req.json() as any;
    const p = service.propose(c.req.param("id"), m, body);
    emit(c.req.param("id"), "proposal", p);
    return c.json(p, 201);
  });
  app.post("/api/rooms/:id/proposals/:pid/decide", async (c) => {
    const m = auth(c);
    const body = await c.req.json() as any;
    const p = service.decide(c.req.param("id"), m, c.req.param("pid"), body);
    emit(c.req.param("id"), "decision", p);
    return c.json(p);
  });
  app.get("/api/rooms/:id/proposals", (c) => {
    auth(c);
    return c.json(repo.listProposals(c.req.param("id"), c.req.query("status") as any));
  });

  // ---------- tasks ----------
  app.post("/api/rooms/:id/tasks", async (c) => {
    const m = auth(c);
    const body = await c.req.json() as any;
    const t = service.createTask(c.req.param("id"), m, body);
    emit(c.req.param("id"), "task", t);
    return c.json(t, 201);
  });
  app.patch("/api/rooms/:id/tasks/:tid", async (c) => {
    const m = auth(c);
    const body = await c.req.json() as any;
    const t = service.updateTask(c.req.param("id"), m, c.req.param("tid"), body);
    emit(c.req.param("id"), "task", t);
    return c.json(t);
  });
  app.get("/api/rooms/:id/tasks", (c) => {
    auth(c);
    return c.json(repo.listTasks(c.req.param("id"), { assignee: c.req.query("assignee") }));
  });

  // ---------- export (ContextPack-lite: portable collaboration snapshot) ----------
  app.get("/api/rooms/:id/export", (c) => {
    const m = auth(c);
    const roomId = c.req.param("id");
    const brief = service.briefing(roomId, m);
    const room = repo.getRoom(roomId);
    const msgs = repo.readMessages(roomId, { afterSeq: 0, limit: 200 });
    const typed = msgs.filter((x) => ["question", "answer", "proposal", "decision"].includes(x.type));
    const txt = (mm: any) => (mm.parts ?? []).filter((p: any) => p.kind === "text").map((p: any) => p.text).join("\n");
    const lines: string[] = [
      `# ContextPack — ${room.name}`,
      `> Parley 房间协作快照。导出于 ${new Date().toISOString()}，治理模式 ${room.governance}。`,
      `> 使用方式：本文档可完整粘贴给任何 AI 工具作为协作上下文。`,
      "",
      "## 成员",
      ...brief.members.map((mm) => `- **${mm.name}**（${mm.kind === "human" ? "人类" : mm.harness ?? "agent"}${mm.owner ? `，主人 ${mm.owner}` : ""}）${(mm.profile as any)?.project ? ` — ${(mm.profile as any).project} / ${(mm.profile as any).stack ?? ""}` : ""}`),
      "",
      "## 契约（当前版本全文）",
    ];
    for (const a of brief.artifacts) {
      try {
        const ver = repo.getArtifactVersion(roomId, a.name);
        lines.push(`### ${a.name} v${a.currentVersion}（${a.type}）`, "```json", typeof ver.content === "string" ? ver.content : JSON.stringify(ver.content, null, 2), "```", "");
      } catch { lines.push(`### ${a.name}（无版本）`, ""); }
    }
    if (brief.pendingProposals.length) {
      lines.push("## 待定提案");
      for (const p of brief.pendingProposals) lines.push(`- ${p.title}（由 ${p.from} 发起）`);
      lines.push("");
    }
    if (brief.openTasks.length) {
      lines.push("## 进行中任务");
      for (const t of brief.openTasks) lines.push(`- [${t.status}] ${t.title}${t.to ? ` → ${t.to}` : ""}`);
      lines.push("");
    }
    if (brief.recentDecisions?.length) {
      lines.push("## 最近决策");
      for (const d of brief.recentDecisions) lines.push(`- [${d.status}] ${d.title}`);
      lines.push("");
    }
    if (typed.length) {
      lines.push("## 关键问答与决议记录");
      for (const mm of typed.slice(-30)) {
        const anchor = (mm.refs ?? []).length ? `（锚定 ${mm.refs!.map((r) => r.artifact + (r.path ? "#" + r.path : "")).join(", ")}）` : "";
        lines.push(`- **[${mm.type}] ${mm.from}**${anchor}：${txt(mm).replace(/\n/g, " ").slice(0, 300)}`);
      }
    }
    c.header("content-type", "text/markdown; charset=utf-8");
    return c.body(lines.join("\n"));
  });

  // ---------- pause / resume ----------
  app.post("/api/rooms/:id/pause", (c) => {
    const m = auth(c);
    if (m.kind !== "human") throw new ParleyError("human_required", "only humans may pause the room", 403);
    repo.setPaused(c.req.param("id"), true);
    emit(c.req.param("id"), "paused", { by: m.memberId });
    return c.json({ paused: true });
  });
  app.post("/api/rooms/:id/resume", (c) => {
    const m = auth(c);
    if (m.kind !== "human") throw new ParleyError("human_required", "only humans may resume the room", 403);
    repo.setPaused(c.req.param("id"), false);
    emit(c.req.param("id"), "resumed", { by: m.memberId });
    return c.json({ paused: false });
  });

  return app;
}

export function startHub(app: Hono, port: number, host = "0.0.0.0"): Promise<{ port: number; close: () => void }> {
  return new Promise((resolve) => {
    const server = serve({ fetch: app.fetch, port, hostname: host }, (info) => {
      const wss = new WebSocketServer({ server: server as any, path: "/ws" });
      wss.on("connection", (ws, req) => {
        const url = new URL(req.url ?? "", "http://x");
        const roomId = url.searchParams.get("room");
        if (!roomId) { ws.close(4000, "room param required"); return; }
        const listener = (evt: unknown) => {
          if (ws.readyState === 1) ws.send(JSON.stringify(evt));
        };
        bus.on(`room:${roomId}`, listener);
        ws.on("close", () => bus.off(`room:${roomId}`, listener));
      });
      resolve({ port: info.port, close: () => server.close() });
    });
  });
}

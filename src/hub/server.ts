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
  join(dirname(fileURLToPath(import.meta.url)), "../console/index.html"),
  join(process.cwd(), "src/console/index.html"),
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
    const { name } = await c.req.json() as any;
    const room = repo.createRoom(name ?? "default");
    return c.json(room, 201);
  });
  app.get("/api/rooms", (c) => c.json(repo.listRooms()));

  // ---------- join ----------
  app.post("/api/rooms/:id/join", async (c) => {
    const body = await c.req.json() as any;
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
    const result = service.putArtifact(c.req.param("id"), m, {
      name: c.req.param("name"), type: body.type, content: body.content,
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
    const t = repo.createTask(c.req.param("id"), { ...body, from: m.memberId });
    emit(c.req.param("id"), "task", t);
    return c.json(t, 201);
  });
  app.patch("/api/rooms/:id/tasks/:tid", async (c) => {
    auth(c);
    const body = await c.req.json() as any;
    return c.json(repo.updateTask(c.req.param("id"), c.req.param("tid"), body));
  });
  app.get("/api/rooms/:id/tasks", (c) => {
    auth(c);
    return c.json(repo.listTasks(c.req.param("id"), { assignee: c.req.query("assignee") }));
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

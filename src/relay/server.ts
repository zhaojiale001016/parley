/**
 * parley relay — self-hostable public endpoint for cross-network collaboration.
 *
 * Hubs outbound-dial /tunnel (WS) and authenticate with a hub token minted by
 * the relay operator (PARLEY_RELAY_TOKENS env, or open registration when unset —
 * self-hosted convenience). Public traffic hitting /h/<hubId>/* is forwarded
 * over the tunnel and responses proxied back. The relay is a dumb transport:
 * room API keys still gate everything end-to-end.
 */
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { WebSocketServer, WebSocket } from "ws";
import { randomUUID } from "node:crypto";
import { decode, encode, safeCloseCode, type TunnelFrame } from "./protocol.js";

interface HubConn {
  ws: WebSocket;
  hubId: string;
  pending: Map<string, { resolve: (f: TunnelFrame) => void; timer: NodeJS.Timeout }>;
  wsClients: Map<string, WebSocket>; // tunnel-side id → public client socket
}

export interface RelayOptions {
  port: number;
  tokens?: string[]; // when empty: open registration (self-hosted convenience)
}

export function startRelay(opts: RelayOptions): Promise<{ port: number; close: () => void }> {
  const hubs = new Map<string, HubConn>();
  const app = new Hono();

  app.get("/healthz", (c) => c.json({ ok: true, hubs: hubs.size }));

  // public HTTP proxy: /h/<hubId>/* → tunnel
  app.all("/h/:hubId/*", async (c) => {
    const hubId = c.req.param("hubId");
    const hub = hubs.get(hubId);
    if (!hub) return c.json({ error: "hub offline or unknown" }, 502);
    const id = randomUUID();
    const path = "/" + (c.req.path.split(`/h/${hubId}/`)[1] ?? "") + (new URL(c.req.url).search || "");
    const bodyBuf = c.req.method !== "GET" && c.req.method !== "HEAD" ? Buffer.from(await c.req.arrayBuffer()) : null;
    const headers: Record<string, string> = {};
    c.req.raw.headers.forEach((v, k) => {
      if (!["host", "connection", "content-length"].includes(k.toLowerCase())) headers[k] = v;
    });
    headers["x-parley-via"] = "relay"; // hub uses this to enforce invite-code join
    return await new Promise<Response>((resolve) => {
      const timer = setTimeout(() => {
        hub.pending.delete(id);
        resolve(c.json({ error: "tunnel timeout" }, 504) as unknown as Response);
      }, 60_000);
      hub.pending.set(id, {
        resolve: (frame) => {
          clearTimeout(timer);
          if (frame.type !== "http-res") return;
          const resHeaders = new Headers();
          for (const [k, v] of Object.entries(frame.headers ?? {})) {
            if (!["content-length", "transfer-encoding", "connection"].includes(k.toLowerCase())) resHeaders.set(k, v);
          }
          const bodyBytes = frame.body ? Buffer.from(frame.body, "base64") : null;
          resolve(new Response(bodyBytes, { status: frame.status, headers: resHeaders }));
        },
        timer,
      });
      hub.ws.send(encode({
        type: "http", id, method: c.req.method, path, headers,
        body: bodyBuf ? bodyBuf.toString("base64") : undefined,
      }));
    });
  });
  // console convenience redirect
  app.get("/h/:hubId", (c) => c.redirect(`/h/${c.req.param("hubId")}/console`));

  return new Promise((resolvePromise) => {
    const server = serve({ fetch: app.fetch, port: opts.port, hostname: "0.0.0.0" }, (info) => {
      const wssTunnel = new WebSocketServer({ noServer: true });
      const wssPublic = new WebSocketServer({ noServer: true });

      (server as any).on("upgrade", (req: any, socket: any, head: any) => {
        const url = new URL(req.url ?? "", "http://x");
        if (url.pathname === "/tunnel") wssTunnel.handleUpgrade(req, socket, head, (ws) => wssTunnel.emit("connection", ws, req));
        else if (url.pathname.match(/^\/h\/[^/]+\/ws/)) {
          const hubId = url.pathname.split("/")[2];
          (req as any).hubId = hubId;
          wssPublic.handleUpgrade(req, socket, head, (ws) => wssPublic.emit("connection", ws, req));
        } else socket.destroy();
      });

      // ---- hub tunnel connections ----
      wssTunnel.on("connection", (ws: WebSocket) => {
        let hub: HubConn | null = null;
        ws.on("message", (raw: Buffer) => {
          const frame = decode(raw.toString());
          if (!frame) return;
          if (frame.type === "hello") {
            if (opts.tokens?.length && !opts.tokens.includes(frame.token)) {
              ws.send(encode({ type: "error", message: "invalid hub token" }));
              ws.close();
              return;
            }
            hub = { ws, hubId: frame.hubId, pending: new Map(), wsClients: new Map() };
            hubs.set(frame.hubId, hub);
            ws.send(encode({ type: "welcome", hubId: frame.hubId, publicPath: `/h/${frame.hubId}` }));
            console.log(`[relay] hub connected: ${frame.hubId} → /h/${frame.hubId}`);
            return;
          }
          if (!hub) return;
          if (frame.type === "http-res") {
            const p = hub.pending.get(frame.id);
            if (p) { hub.pending.delete(frame.id); p.resolve(frame); }
          } else if (frame.type === "ws-frame") {
            const client = hub.wsClients.get(frame.id);
            if (client?.readyState === 1) client.send(Buffer.from(frame.data, "base64").toString());
          } else if (frame.type === "ws-close") {
            const client = hub.wsClients.get(frame.id);
            client?.close(safeCloseCode(frame.code));
            hub.wsClients.delete(frame.id);
          } else if (frame.type === "pong") { /* keepalive */ }
        });
        ws.on("close", () => {
          if (hub) {
            for (const client of hub.wsClients.values()) client.close(1012, "hub disconnected");
            hubs.delete(hub.hubId);
            console.log(`[relay] hub disconnected: ${hub.hubId}`);
          }
        });
      });

      // ---- public WS clients (console live stream etc.) ----
      wssPublic.on("connection", (clientWs: WebSocket, req: any) => {
        const hubId = req.hubId as string;
        const hub = hubs.get(hubId);
        if (!hub) { clientWs.close(1013, "hub offline"); return; }
        const id = randomUUID();
        hub.wsClients.set(id, clientWs);
        const url = new URL(req.url ?? "", "http://x");
        const innerPath = url.pathname.replace(`/h/${hubId}`, "") + (url.search || "");
        hub.ws.send(encode({ type: "ws-open", id, path: innerPath }));
        clientWs.on("message", (data: Buffer) => {
          hub.ws.send(encode({ type: "ws-frame", id, data: data.toString("base64") }));
        });
        clientWs.on("close", (code) => {
          hub.wsClients.delete(id);
          if (hub.ws.readyState === 1) hub.ws.send(encode({ type: "ws-close", id, code }));
        });
      });

      console.log(`[relay] up on :${info.port}${opts.tokens?.length ? " (token-gated)" : " (open registration — set PARLEY_RELAY_TOKENS to gate)"}`);
      resolvePromise({ port: info.port, close: () => server.close() });
    });
  });
}

/**
 * Tunnel client: hub side. Outbound-dials the relay and serves proxied
 * traffic against the local hub. Reconnects with backoff — transient network
 * loss must never require human intervention.
 */
import WebSocket from "ws";
import { decode, encode, safeCloseCode, type TunnelFrame } from "./protocol.js";

export interface TunnelOptions {
  relayUrl: string;    // ws(s)://relay.host  or http(s)://
  hubId: string;
  token: string;
  localPort: number;
  onReady?: (publicUrl: string) => void;
}

export function connectTunnel(opts: TunnelOptions): { close: () => void } {
  const wsUrl = opts.relayUrl.replace(/^http/, "ws").replace(/\/$/, "") + "/tunnel";
  let ws: WebSocket | null = null;
  let closed = false;
  let backoff = 1000;
  const proxiedSockets = new Map<string, WebSocket>();

  const connect = () => {
    if (closed) return;
    ws = new WebSocket(wsUrl);
    ws.on("open", () => {
      backoff = 1000;
      ws!.send(encode({ type: "hello", hubId: opts.hubId, token: opts.token }));
    });
    ws.on("message", async (raw: Buffer) => {
      const frame = decode(raw.toString());
      if (!frame) return;
      if (frame.type === "welcome") {
        const publicBase = opts.relayUrl.replace(/\/$/, "") + frame.publicPath;
        console.log(`[tunnel] exposed at ${publicBase}`);
        console.log(`[tunnel] console: ${publicBase}/console`);
        opts.onReady?.(publicBase);
        return;
      }
      if (frame.type === "error") { console.error(`[tunnel] relay error: ${frame.message}`); return; }
      if (frame.type === "ping") { ws?.send(encode({ type: "pong" })); return; }

      if (frame.type === "http") {
        void (async () => {
          try {
            const res = await fetch(`http://127.0.0.1:${opts.localPort}${frame.path}`, {
              method: frame.method,
              headers: frame.headers,
              body: frame.body ? Buffer.from(frame.body, "base64") : undefined,
            });
            const buf = Buffer.from(await res.arrayBuffer());
            const headers: Record<string, string> = {};
            res.headers.forEach((v, k) => { headers[k] = v; });
            ws?.send(encode({
              type: "http-res", id: frame.id, status: res.status, headers,
              body: buf.length ? buf.toString("base64") : undefined,
            }));
          } catch (e) {
            ws?.send(encode({ type: "http-res", id: frame.id, status: 502, headers: { "content-type": "application/json" }, body: Buffer.from(JSON.stringify({ error: `local hub unreachable: ${(e as Error).message}` })).toString("base64") }));
          }
        })();
        return;
      }

      if (frame.type === "ws-open") {
        const inner = new WebSocket(`ws://127.0.0.1:${opts.localPort}${frame.path}`);
        proxiedSockets.set(frame.id, inner);
        inner.on("message", (data: Buffer) => {
          ws?.send(encode({ type: "ws-frame", id: frame.id, data: data.toString("base64") }));
        });
        inner.on("close", (code) => {
          proxiedSockets.delete(frame.id);
          ws?.send(encode({ type: "ws-close", id: frame.id, code }));
        });
        inner.on("error", () => {
          proxiedSockets.delete(frame.id);
          ws?.send(encode({ type: "ws-close", id: frame.id, code: 1011 }));
        });
        return;
      }
      if (frame.type === "ws-frame") {
        const inner = proxiedSockets.get(frame.id);
        if (inner?.readyState === 1) inner.send(Buffer.from(frame.data, "base64").toString());
        return;
      }
      if (frame.type === "ws-close") {
        const inner = proxiedSockets.get(frame.id);
        inner?.close(safeCloseCode(frame.code));
        proxiedSockets.delete(frame.id);
        return;
      }
    });
    ws.on("close", () => {
      for (const inner of proxiedSockets.values()) inner.close(1012, "tunnel restarting");
      proxiedSockets.clear();
      if (!closed) {
        console.log(`[tunnel] disconnected, reconnecting in ${backoff / 1000}s…`);
        setTimeout(connect, backoff);
        backoff = Math.min(backoff * 2, 30_000);
      }
    });
    ws.on("error", (e) => {
      if ((e as any).code === "ECONNREFUSED") console.error(`[tunnel] relay unreachable at ${wsUrl}`);
    });
  };
  connect();
  return { close: () => { closed = true; ws?.close(); } };
}

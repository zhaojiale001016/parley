/**
 * Tunnel protocol: JSON frames over a single persistent WebSocket (hub → relay).
 * Byte bodies are base64. HTTP is request/response paired by id; WS proxied
 * connections are frame-forwarded by id.
 */
export type TunnelFrame =
  | { type: "hello"; hubId: string; token: string }
  | { type: "welcome"; hubId: string; publicPath: string }
  | { type: "error"; message: string }
  | { type: "http"; id: string; method: string; path: string; headers: Record<string, string>; body?: string }
  | { type: "http-res"; id: string; status: number; headers: Record<string, string>; body?: string }
  | { type: "ws-open"; id: string; path: string }
  | { type: "ws-frame"; id: string; data: string }
  | { type: "ws-close"; id: string; code?: number }
  | { type: "ping" }
  | { type: "pong" };

export function encode(frame: TunnelFrame): string {
  return JSON.stringify(frame);
}
export function decode(raw: string): TunnelFrame | null {
  try { return JSON.parse(raw) as TunnelFrame; } catch { return null; }
}

/** ws close codes 1005/1006/1015 are reserved — sending them throws. normalize for relay forwarding. */
export function safeCloseCode(code?: number): number {
  if (code === undefined) return 1000;
  if ([1005, 1006, 1015].includes(code) || code < 1000 || code >= 5000) return 1000;
  return code;
}

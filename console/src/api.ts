import type { Briefing, Message, Seat, WsEvent } from "./types";

const seatKey = (roomId: string) => `parley-seat-${roomId}`;

export function loadSeat(roomId: string): Seat | null {
  try {
    const raw = localStorage.getItem(seatKey(roomId));
    if (!raw) return null;
    return JSON.parse(raw) as Seat;
  } catch { return null; }
}
export function saveSeat(seat: Seat): void {
  localStorage.setItem(seatKey(seat.roomId), JSON.stringify(seat));
}

export class Api {
  constructor(public roomId: string, public key: string) {}
  async call<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`/api/rooms/${this.roomId}${path}`, {
      method,
      headers: { "content-type": "application/json", "x-api-key": this.key },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      let detail = res.statusText;
      try { detail = ((await res.json()) as { error?: { message?: string } }).error?.message ?? detail; } catch { /* ignore */ }
      throw new Error(`${res.status}: ${detail}`);
    }
    const text = await res.text();
    try { return JSON.parse(text) as T; } catch { return text as unknown as T; }
  }
  briefing() { return this.call<Briefing>("GET", "/briefing"); }
  messages(after = 0, limit = 200) {
    return this.call<{ messages: Message[] }>("GET", `/messages?after=${after}&limit=${limit}`);
  }
}

export async function listRooms(): Promise<Array<{ id: string; name: string }>> {
  const res = await fetch("/api/rooms");
  return (await res.json()) as Array<{ id: string; name: string }>;
}

export async function joinRoom(roomId: string, name: string, inviteCode?: string): Promise<Seat> {
  const res = await fetch(`/api/rooms/${roomId}/join`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind: "human", name, inviteCode }),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new Error(data.error?.message ?? `join failed (${res.status})`);
  }
  const data = (await res.json()) as { apiKey: string; memberId: string };
  const seat: Seat = { apiKey: data.apiKey, memberId: data.memberId, roomId, name };
  saveSeat(seat);
  return seat;
}

export function connectWs(roomId: string, onEvent: (e: WsEvent) => void, onState: (up: boolean) => void): () => void {
  let closed = false;
  let ws: WebSocket | null = null;
  let retry = 0;
  const connect = () => {
    if (closed) return;
    const proto = location.protocol === "https:" ? "wss" : "ws";
    ws = new WebSocket(`${proto}://${location.host}/ws?room=${encodeURIComponent(roomId)}`);
    ws.onopen = () => { retry = 0; onState(true); };
    ws.onmessage = (ev) => {
      try { onEvent(JSON.parse(ev.data as string) as WsEvent); } catch { /* ignore */ }
    };
    ws.onclose = () => {
      onState(false);
      if (!closed) setTimeout(connect, Math.min(1000 * 2 ** retry++, 10000));
    };
    ws.onerror = () => ws?.close();
  };
  connect();
  return () => { closed = true; ws?.close(); };
}

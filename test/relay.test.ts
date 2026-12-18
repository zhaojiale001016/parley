/** cross-network relay + tunnel + invite gate — conversion of relay-smoke.ts. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { bootHub, type TestHub } from "./helpers.js";
import { startRelay } from "../src/relay/server.js";
import { connectTunnel } from "../src/relay/client.js";
import WebSocket from "ws";

let relay: { port: number; close: () => void };
let hub: TestHub;
let publicBase: string;
let relayUrl: string;

beforeAll(async () => {
  relay = await startRelay({ port: 0, tokens: ["secret-token"] });
  relayUrl = `http://127.0.0.1:${relay.port}`;
  hub = await bootHub("remote-room");
}, 15000);

afterAll(() => relay?.close());

describe("隧道建立与鉴权", () => {
  it("错误 token 被拒，正确 token 建立隧道并分配公网路径", async () => {
    let welcomed = false;
    const bad = connectTunnel({ relayUrl, hubId: "badhub", token: "wrong", localPort: parseInt(hub.baseUrl.split(":")[2]), onReady: () => { welcomed = true; } });
    await new Promise((r) => setTimeout(r, 1200));
    expect(welcomed).toBe(false);
    bad.close();
    publicBase = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("tunnel welcome timeout")), 5000);
      connectTunnel({
        relayUrl, hubId: "testhub", token: "secret-token",
        localPort: parseInt(hub.baseUrl.split(":")[2]),
        onReady: (u) => { clearTimeout(timer); resolve(u); },
      });
    });
    expect(publicBase).toContain("/h/testhub");
  });
});

describe("经隧道的完整访问面", () => {
  it("HTTP 代理 + 房间列表不泄漏邀请码", async () => {
    const res = await fetch(`${publicBase}/api/rooms`);
    const rooms = await res.json() as any[];
    expect(res.status).toBe(200);
    expect(rooms[0].name).toBe("remote-room");
    expect(rooms[0].inviteCode).toBeUndefined();
  });
  it("邀请码门禁：无码/错码 403，正码入房，LAN 直连仍免码", async () => {
    const room = hub.repo.getRoom(hub.roomId);
    const mk = (invite?: string) => fetch(`${publicBase}/api/rooms/${hub.roomId}/join`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "agent", name: "r-agent-" + (invite ?? "none"), harness: "test", inviteCode: invite }),
    });
    expect((await mk()).status).toBe(403);
    expect((await mk("xxxxxx")).status).toBe(403);
    expect((await mk(room.inviteCode)).status).toBe(201);
    const lan = await fetch(`${hub.baseUrl}/api/rooms/${hub.roomId}/join`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "agent", name: "lan-agent", harness: "test" }),
    });
    expect(lan.status).toBe(201);
  });
  it("远程 agent 发言 + 成员可查邀请码", async () => {
    const room = hub.repo.getRoom(hub.roomId);
    const j = await (await fetch(`${publicBase}/api/rooms/${hub.roomId}/join`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "agent", name: "speaker", harness: "test", inviteCode: room.inviteCode }),
    })).json() as any;
    const say = await fetch(`${publicBase}/api/rooms/${hub.roomId}/messages`, {
      method: "POST", headers: { "content-type": "application/json", "x-api-key": j.apiKey },
      body: JSON.stringify({ type: "chat", text: "远程报到" }),
    });
    expect(say.status).toBe(201);
    const inv = await fetch(`${publicBase}/api/rooms/${hub.roomId}/invite`, { headers: { "x-api-key": j.apiKey } });
    expect((await inv.json() as any).inviteCode).toBe(room.inviteCode);
  });
  it("WS 事件流经隧道送达", async () => {
    const room = hub.repo.getRoom(hub.roomId);
    const j = await (await fetch(`${publicBase}/api/rooms/${hub.roomId}/join`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "agent", name: "wsbot", harness: "test", inviteCode: room.inviteCode }),
    })).json() as any;
    const result = await new Promise<string>((resolve) => {
      const ws = new WebSocket(`${publicBase.replace("http", "ws")}/ws?room=${hub.roomId}`);
      const timer = setTimeout(() => resolve("timeout"), 5000);
      ws.on("open", () => {
        void fetch(`${publicBase}/api/rooms/${hub.roomId}/messages`, {
          method: "POST", headers: { "content-type": "application/json", "x-api-key": j.apiKey },
          body: JSON.stringify({ type: "chat", text: "ws trigger" }),
        });
      });
      ws.on("message", (data) => {
        clearTimeout(timer); ws.close();
        resolve(data.toString().includes("ws trigger") ? "got-event" : "wrong-event");
      });
      ws.on("error", () => { clearTimeout(timer); resolve("error"); });
    });
    expect(result).toBe("got-event");
  });
  it("控制台 HTML 经隧道可访问", async () => {
    const res = await fetch(`${publicBase}/console`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Parley");
  });
});

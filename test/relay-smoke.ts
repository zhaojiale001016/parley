/**
 * Cross-network smoke: relay + tunnel + invite-gate, all loopback but through
 * the real tunnel path (relay → WS tunnel → hub — same code path as internet).
 */
import { openDb } from "../src/store/db.js";
import { Repo } from "../src/store/repo.js";
import { CollabService } from "../src/hub/service.js";
import { createApp, startHub } from "../src/hub/server.js";
import { registerBuiltinPlugins } from "../src/plugins/artifacts/index.js";
import { startRelay } from "../src/relay/server.js";
import { connectTunnel } from "../src/relay/client.js";
import WebSocket from "ws";

let pass = 0, fail = 0;
const check = (n: string, c: boolean, d?: string) => {
  if (c) { pass++; console.log(`  ✅ ${n}`); } else { fail++; console.log(`  ❌ ${n}${d ? " — " + d.slice(0, 130) : ""}`); }
};

async function main() {
  // relay with token gate
  const relay = await startRelay({ port: 0, tokens: ["secret-token"] });
  const relayUrl = `http://127.0.0.1:${relay.port}`;
  console.log(`relay up on :${relay.port}`);

  // hub
  registerBuiltinPlugins();
  const db = openDb(":memory:");
  const repo = new Repo(db);
  const room = repo.createRoom("remote-room");
  const service = new CollabService(repo);
  const app = createApp(service, repo);
  const hub = await startHub(app, 0, "127.0.0.1");
  console.log(`hub up on :${hub.port}, invite=${room.inviteCode}`);

  // wrong token first — expect no welcome
  let welcomed = false;
  const badTunnel = connectTunnel({ relayUrl, hubId: "badhub", token: "wrong", localPort: hub.port, onReady: () => { welcomed = true; } });
  await new Promise((r) => setTimeout(r, 1500));
  check("错误 token 被 relay 拒绝", !welcomed);
  badTunnel.close();

  // correct tunnel
  const readyPromise = new Promise<string>((r) => { (globalThis as any).__onReady = r; });
  connectTunnel({ relayUrl, hubId: "testhub", token: "secret-token", localPort: hub.port, onReady: (u) => (globalThis as any).__onReady(u) });
  const publicBase = await Promise.race([readyPromise, new Promise<string>((_, rej) => setTimeout(() => rej(new Error("tunnel timeout")), 5000))]);
  check("隧道建立，relay 分配公网路径", publicBase.includes("/h/testhub"), publicBase);

  // HTTP through tunnel
  const roomsRes = await fetch(`${publicBase}/api/rooms`);
  const rooms = await roomsRes.json() as any[];
  check("HTTP 经隧道代理成功", roomsRes.status === 200 && rooms[0]?.name === "remote-room");
  check("房间列表不泄漏邀请码", rooms[0]?.inviteCode === undefined);

  // invite gate
  const noInvite = await fetch(`${publicBase}/api/rooms/${room.id}/join`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "agent", name: "remote-agent", harness: "test" }) });
  check("relay 路径无邀请码入房被拒 403", noInvite.status === 403, `got ${noInvite.status}`);
  const wrongInvite = await fetch(`${publicBase}/api/rooms/${room.id}/join`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "agent", name: "remote-agent", harness: "test", inviteCode: "xxxxxx" }) });
  check("错误邀请码同样被拒", wrongInvite.status === 403);
  const goodJoin = await fetch(`${publicBase}/api/rooms/${room.id}/join`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "agent", name: "remote-agent", harness: "test", inviteCode: room.inviteCode }) });
  const joinData = await goodJoin.json() as any;
  check("正确邀请码远程入房成功", goodJoin.status === 201 && !!joinData.apiKey, `got ${goodJoin.status}`);

  // remote agent can fully collaborate through tunnel
  const say = await fetch(`${publicBase}/api/rooms/${room.id}/messages`, { method: "POST", headers: { "content-type": "application/json", "x-api-key": joinData.apiKey }, body: JSON.stringify({ type: "chat", text: "远程 agent 经隧道报到" }) });
  check("远程 agent 发言成功", say.status === 201, `got ${say.status}`);
  const inv = await fetch(`${publicBase}/api/rooms/${room.id}/invite`, { headers: { "x-api-key": joinData.apiKey } });
  check("成员可查邀请码（用于分享）", inv.status === 200 && (await inv.json() as any).inviteCode === room.inviteCode);

  // LAN path stays frictionless (no x-parley-via header locally)
  const lanJoin = await fetch(`http://127.0.0.1:${hub.port}/api/rooms/${room.id}/join`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "agent", name: "lan-agent", harness: "test" }) });
  check("本地直连入房仍免邀请码", lanJoin.status === 201, `got ${lanJoin.status}`);

  // WS through tunnel
  const wsResult = await new Promise<string>((resolve) => {
    const ws = new WebSocket(`${publicBase.replace("http", "ws")}/ws?room=${room.id}`);
    const timer = setTimeout(() => resolve("timeout"), 5000);
    ws.on("open", async () => {
      await fetch(`${publicBase}/api/rooms/${room.id}/messages`, { method: "POST", headers: { "content-type": "application/json", "x-api-key": joinData.apiKey }, body: JSON.stringify({ type: "chat", text: "ws test trigger" }) });
    });
    ws.on("message", (data) => {
      clearTimeout(timer);
      ws.close();
      resolve(data.toString().includes("ws test trigger") ? "got-event" : "wrong-event");
    });
    ws.on("error", () => { clearTimeout(timer); resolve("error"); });
  });
  check("WS 事件流经隧道送达（控制台实时流命脉）", wsResult === "got-event", wsResult);

  // console html through tunnel
  const consoleRes = await fetch(`${publicBase}/console`);
  check("控制台经隧道可访问", consoleRes.status === 200 && (await consoleRes.text()).includes("Parley"));

  console.log(`\nrelay smoke: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error("crashed:", e); process.exit(1); });

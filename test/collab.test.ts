/** core collaboration e2e — conversion of smoke.ts into vitest form. */
import { describe, it, expect, beforeAll } from "vitest";
import { bootHub, joinAs, SPEC_V1, specV2Breaking, type Client, type TestHub } from "./helpers.js";

let hub: TestHub;
let be: Client, fe: Client, human: Client;
let specV2: string;
let proposalId: string;
let taskId: string;

beforeAll(async () => {
  hub = await bootHub();
  be = await joinAs(hub.baseUrl, hub.roomId, {
    kind: "agent", name: "backend-agent", owner: "张三", harness: "claude-code",
    profile: { project: "order-service", stack: "Java 17 / Spring Boot 3", branch: "feat/refund-v2", localEndpoint: "http://192.168.1.25:8080" },
  });
  fe = await joinAs(hub.baseUrl, hub.roomId, {
    kind: "agent", name: "frontend-agent", owner: "李四", harness: "cursor",
    profile: { project: "mall-web", stack: "Vue 3 / TS" },
  });
  human = await joinAs(hub.baseUrl, hub.roomId, { kind: "human", name: "张三" });
  specV2 = specV2Breaking();
});

describe("入房与简报", () => {
  it("入房即返回简报与成员名片", async () => {
    const res = await fetch(`${hub.baseUrl}/api/rooms/${hub.roomId}/join`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "agent", name: "probe", harness: "test" }),
    });
    const data = await res.json() as any;
    expect(res.status).toBe(201);
    expect(data.briefing?.room).toBeTruthy();
    expect(data.briefing.members.length).toBeGreaterThanOrEqual(3);
  });
  it("who 看到全部名片含 profile", async () => {
    const r = await fe.call("GET", "/members");
    expect(r.data.length).toBeGreaterThanOrEqual(3);
    expect(r.data.some((m: any) => m.profile?.stack?.includes("Spring"))).toBe(true);
  });
});

describe("契约生命周期", () => {
  it("v1 发布+自动摘要", async () => {
    const r = await be.call("PUT", "/artifacts/refund-api", { type: "openapi", content: SPEC_V1 });
    expect(r.status).toBe(201);
    expect(r.data.version.n).toBe(1);
    expect(r.data.version.summary).toContain("POST /refund");
  });
  it("乐观锁冲突 409", async () => {
    const r = await fe.call("PUT", "/artifacts/refund-api", { type: "openapi", content: SPEC_V1, expectedVersion: 99 });
    expect(r.status).toBe(409);
    expect(r.data.error.code).toBe("version_conflict");
  });
  it("锚定问答消息流转", async () => {
    await fe.call("POST", "/messages", {
      type: "question", to: [be.memberId], text: "refundStatus 枚举？",
      refs: [{ artifact: "refund-api", path: "POST /refund" }],
    });
    const inbox = await be.call("GET", "/messages?wait=1");
    const q = inbox.data.messages.find((m: any) => m.type === "question");
    expect(q.refs[0].artifact).toBe("refund-api");
    await be.call("POST", "/messages", { type: "answer", to: [fe.memberId], text: "pending/success/failed" });
    const feInbox = await fe.call("GET", "/messages?wait=1");
    expect(feInbox.data.messages.some((m: any) => m.type === "answer")).toBe(true);
  });
});

describe("治理门禁矩阵", () => {
  it("破坏性变更无提案被拒 403+明细", async () => {
    const r = await be.call("PUT", "/artifacts/refund-api", { type: "openapi", content: specV2, expectedVersion: 1 });
    expect(r.status).toBe(403);
    expect(r.data.error.code).toBe("breaking_gate");
    expect(r.data.error.message).toContain("detected");
    const cur = await fe.call("GET", "/artifacts/refund-api?format=summary");
    expect(cur.data.version).toBe(1);
  });
  it("提案→agent审批被拒→pending引用仍拒→人类批准→携带引用放行", async () => {
    const prop = await be.call("POST", "/proposals", { title: "amount 改字符串+必填", text: "动机：精度" });
    expect(prop.data.status).toBe("pending");
    proposalId = prop.data.id;
    const byAgent = await fe.call("POST", `/proposals/${proposalId}/decide`, { status: "approved" });
    expect(byAgent.status).toBe(403);
    const premature = await be.call("PUT", "/artifacts/refund-api", { type: "openapi", content: specV2, expectedVersion: 1, proposalRef: proposalId });
    expect(premature.status).toBe(403);
    const decide = await human.call("POST", `/proposals/${proposalId}/decide`, { status: "approved", note: "兼容一个版本" });
    expect(decide.data.status).toBe("approved");
    const put2 = await be.call("PUT", "/artifacts/refund-api", { type: "openapi", content: specV2, expectedVersion: 1, proposalRef: proposalId });
    expect(put2.status).toBe(201);
    expect(put2.data.version.n).toBe(2);
  });
  it("提案人收到 decision 消息", async () => {
    const inbox = await be.call("GET", "/messages?wait=1");
    expect(inbox.data.messages.some((m: any) => m.type === "decision" && m.to?.includes(be.memberId))).toBe(true);
  });
  it("语义 diff 检出破坏性", async () => {
    const d = await fe.call("GET", "/artifacts/refund-api/diff?from=1&to=2");
    expect(d.data.breaking.length).toBeGreaterThan(0);
  });
  it("兼容变更免提案", async () => {
    const compat = JSON.parse(specV2);
    compat.components.schemas.Req.properties.note = { type: "string" };
    const r = await be.call("PUT", "/artifacts/refund-api", { type: "openapi", content: JSON.stringify(compat), expectedVersion: 2 });
    expect(r.status).toBe(201);
  });
});

describe("JSON Patch 增量编辑", () => {
  it("合法 patch 生效", async () => {
    const r = await be.call("PATCH", "/artifacts/refund-api", {
      patch: [{ op: "replace", path: "/info/version", value: "1.1.0" }], expectedVersion: 3,
    });
    expect(r.status).toBe(201);
    const cur = await fe.call("GET", "/artifacts/refund-api");
    expect(JSON.stringify(cur.data.content)).toContain("1.1.0");
  });
  it("非法路径 422 / 过期版本 409", async () => {
    const bad = await be.call("PATCH", "/artifacts/refund-api", { patch: [{ op: "replace", path: "/x/y/z", value: 1 }], expectedVersion: 4 });
    expect(bad.status).toBe(422);
    const stale = await be.call("PATCH", "/artifacts/refund-api", { patch: [{ op: "replace", path: "/info/version", value: "x" }], expectedVersion: 99 });
    expect(stale.status).toBe(409);
  });
});

describe("任务闭环与生命周期消息", () => {
  it("任务创建→接单→汇报（证据链）", async () => {
    const t = await be.call("POST", "/tasks", {
      title: "前端联调沙箱用例", to: fe.memberId,
      acceptanceCriteria: ["调通创建退款", "错误码有 UI 态"],
    });
    expect(t.data.status).toBe("open");
    taskId = t.data.id;
    await fe.call("PATCH", `/tasks/${taskId}`, { status: "in_progress" });
    const rep = await fe.call("PATCH", `/tasks/${taskId}`, {
      status: "review", evidence: [{ kind: "commit", ref: "a1b2c3d", note: "联调提交" }],
    });
    expect(rep.data.status).toBe("review");
    expect(rep.data.evidence[0].ref).toBe("a1b2c3d");
  });
  it("未指派广播任务不崩溃（schema NOT NULL 兼容）", async () => {
    const t = await be.call("POST", "/tasks", { title: "广播任务", acceptanceCriteria: ["谁接都行"] });
    expect(t.status).toBe(201);
    expect(t.data.to).toBeUndefined();
  });
  it("生命周期事件全部进入消息流（唤醒依赖）", async () => {
    const all = await human.call("GET", "/messages?after=0&limit=300");
    const msgs = all.data.messages;
    expect(msgs.some((m: any) => m.type === "notice" && m.refs?.[0]?.artifact === "refund-api")).toBe(true);
    const v2n = msgs.find((m: any) => m.type === "notice" && JSON.stringify(m.parts).includes("v2"));
    expect(JSON.stringify(v2n?.parts ?? "")).toContain("破坏性");
    const ho = msgs.find((m: any) => m.type === "handoff");
    expect(ho?.to).toContain(fe.memberId);
    expect(JSON.stringify(ho?.parts)).toContain("验收标准");
    const rep = msgs.find((m: any) => m.type === "report");
    expect(rep?.to).toContain(be.memberId);
    expect(JSON.stringify(rep?.parts)).toContain("a1b2c3d");
  });
});

describe("守卫", () => {
  it("凭证拦截", async () => {
    const r = await be.call("POST", "/messages", { type: "chat", text: "key: sk-abcdefghij0123456789abcdef" });
    expect(r.status).toBe(400);
    expect(r.data.error.code).toBe("credential_detected");
  });
  it("急停 423 但人类可发言", async () => {
    await human.call("POST", "/pause");
    const paused = await be.call("POST", "/messages", { type: "chat", text: "hi" });
    expect(paused.status).toBe(423);
    const humanSpeaks = await human.call("POST", "/messages", { type: "chat", text: "暂停一下" });
    expect(humanSpeaks.status).toBe(201);
    await human.call("POST", "/resume");
  });
});

describe("导出与终态", () => {
  it("ContextPack 导出含契约与成员", async () => {
    const r = await fe.call("GET", "/export");
    expect(String(r.data)).toContain("ContextPack");
    expect(String(r.data)).toContain("refund-api");
    expect(String(r.data)).toContain("backend-agent");
  });
  it("open 治理房间无门禁", async () => {
    const res = await fetch(`${hub.baseUrl}/api/rooms`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "open-r", governance: "open" }),
    });
    const openRoom = await res.json() as any;
    const rogueJoin = await fetch(`${hub.baseUrl}/api/rooms/${openRoom.id}/join`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "agent", name: "rogue", harness: "test" }),
    });
    const rogue = await rogueJoin.json() as any;
    const put1 = await fetch(`${hub.baseUrl}/api/rooms/${openRoom.id}/artifacts/x`, {
      method: "PUT", headers: { "content-type": "application/json", "x-api-key": rogue.apiKey },
      body: JSON.stringify({ type: "openapi", content: SPEC_V1 }),
    });
    expect(put1.status).toBe(201);
    const putB = await fetch(`${hub.baseUrl}/api/rooms/${openRoom.id}/artifacts/x`, {
      method: "PUT", headers: { "content-type": "application/json", "x-api-key": rogue.apiKey },
      body: JSON.stringify({ type: "openapi", content: specV2, expectedVersion: 1 }),
    });
    expect(putB.status).toBe(201);
  });
  it("终态简报聚合正确", async () => {
    const brief = await fe.call("GET", "/briefing");
    const art = brief.data.artifacts.find((a: any) => a.name === "refund-api");
    expect(art.currentVersion).toBe(4);
    expect(brief.data.openTasks.some((t: any) => t.id === taskId)).toBe(true);
    expect(brief.data.recentDecisions.some((d: any) => d.id === proposalId)).toBe(true);
  });
});

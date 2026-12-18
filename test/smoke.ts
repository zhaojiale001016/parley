/**
 * End-to-end smoke test: boots a real hub on a random port and plays out a
 * compressed version of scenario A (design doc §8.1) over HTTP.
 */
import { openDb } from "../src/store/db.js";
import { Repo } from "../src/store/repo.js";
import { CollabService } from "../src/hub/service.js";
import { createApp, startHub } from "../src/hub/server.js";
import { registerBuiltinPlugins } from "../src/plugins/artifacts/index.js";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; console.log(`  ❌ ${name}${detail ? " — " + detail : ""}`); }
}

const SPEC_V1 = JSON.stringify({
  openapi: "3.0.3",
  info: { title: "Refund API", version: "1.0.0" },
  paths: {
    "/refund": {
      post: {
        summary: "创建退款",
        requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/Req" } } } },
        responses: { "200": { description: "ok", content: { "application/json": { schema: { $ref: "#/components/schemas/Refund" } } } } },
      },
    },
  },
  components: { schemas: {
    Req: { type: "object", required: ["orderId"], properties: { orderId: { type: "string" }, amount: { type: "number" } } },
    Refund: { type: "object", required: ["id", "refundStatus"], properties: {
      id: { type: "string" }, refundStatus: { type: "string", enum: ["pending", "success", "failed"] }, amount: { type: "number" } } },
  } },
});

async function main(): Promise<void> {
  registerBuiltinPlugins();
  const db = openDb(":memory:");
  const repo = new Repo(db);
  repo.createRoom("default");
  const service = new CollabService(repo);
  const app = createApp(service, repo);
  const { port } = await startHub(app, 0, "127.0.0.1");
  const base = `http://127.0.0.1:${port}`;
  console.log(`hub up on ${base}\n`);

  const api = async (key: string | null, method: string, path: string, body?: unknown) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { "content-type": "application/json", ...(key ? { "x-api-key": key } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: await res.json().catch(() => ({})) as any };
  };

  const rooms = await (await fetch(`${base}/api/rooms`)).json() as any[];
  const roomId = rooms[0].id;
  const R = `/api/rooms/${roomId}`;

  // ---- 1. members join ----
  const be = await api(null, "POST", `${R}/join`, {
    kind: "agent", name: "backend-agent", owner: "张三", harness: "claude-code",
    profile: { project: "order-service", stack: "Java 17 / Spring Boot 3", branch: "feat/refund-v2", localEndpoint: "http://192.168.1.25:8080", capabilities: ["read-code", "swagger"] },
  });
  const fe = await api(null, "POST", `${R}/join`, {
    kind: "agent", name: "frontend-agent", owner: "李四", harness: "cursor",
    profile: { project: "mall-web", stack: "Vue 3 / TS", capabilities: ["read-code"] },
  });
  const human = await api(null, "POST", `${R}/join`, { kind: "human", name: "张三" });
  check("三方入房成功", be.status === 201 && fe.status === 201 && human.status === 201);
  check("入房即返回简报", !!be.data.briefing?.room, JSON.stringify(be.data).slice(0, 120));
  check("简报含成员名片", be.data.briefing?.members?.length >= 1);

  const BE = be.data.apiKey, FE = fe.data.apiKey, HUMAN = human.data.apiKey;

  // ---- 2. who ----
  const who = await api(FE, "GET", `${R}/members`);
  check("parley_who 看到全部三方名片", who.data.length === 3 && who.data.some((m: any) => m.profile?.stack?.includes("Spring")));

  // ---- 3. backend publishes contract v1 ----
  const put1 = await api(BE, "PUT", `${R}/artifacts/refund-api`, { type: "openapi", content: SPEC_V1 });
  check("契约 v1 发布成功", put1.status === 201 && put1.data.version?.n === 1, JSON.stringify(put1.data).slice(0, 150));
  check("自动生成摘要", !!put1.data.version?.summary?.includes("POST /refund"));

  // ---- 4. frontend asks anchored question; backend reads & answers ----
  await api(FE, "POST", `${R}/messages`, {
    type: "question", to: [be.data.memberId],
    text: "refundStatus 的枚举和失败错误码有哪些？",
    refs: [{ artifact: "refund-api", path: "POST /refund" }],
  });
  const beInbox = await api(BE, "GET", `${R}/messages?wait=1`);
  check("后端读到提问（带锚定）", beInbox.data.messages?.some((m: any) => m.type === "question" && m.refs?.[0]?.artifact === "refund-api"));
  await api(BE, "POST", `${R}/messages`, {
    type: "answer", to: [fe.data.memberId],
    text: "枚举 pending/success/failed；失败错误码 40001=余额不足 40002=订单状态非法",
    refs: [{ artifact: "refund-api", path: "POST /refund" }],
  });
  const feInbox = await api(FE, "GET", `${R}/messages?wait=1`);
  check("前端收到回答", feInbox.data.messages?.some((m: any) => m.type === "answer"));

  // ---- 5. optimistic lock ----
  const conflict = await api(FE, "PUT", `${R}/artifacts/refund-api`, { type: "openapi", content: SPEC_V1, expectedVersion: 99 });
  check("乐观锁冲突返回 409", conflict.status === 409 && conflict.data.error?.code === "version_conflict");

  // ---- 6. v2 with breaking change + diff ----
  const specV2Obj = JSON.parse(SPEC_V1);
  specV2Obj.components.schemas.Refund.properties.amount.type = "string"; // breaking type change
  specV2Obj.components.schemas.Req.required.push("amount"); // breaking new required
  const put2 = await api(BE, "PUT", `${R}/artifacts/refund-api`, {
    type: "openapi", content: JSON.stringify(specV2Obj), expectedVersion: 1,
  });
  check("契约 v2（乐观锁正确版本）发布成功", put2.status === 201 && put2.data.version?.n === 2);
  const diff = await api(FE, "GET", `${R}/artifacts/refund-api/diff?from=1&to=2`);
  const breakingCount = diff.data.breaking?.length ?? 0;
  check("语义 diff 检出破坏性变更", breakingCount > 0, `breaking=${breakingCount} ${diff.data.summary ?? diff.data.error?.message ?? ""}`);

  // ---- 7. proposal → human decides → decision message ----
  const prop = await api(BE, "POST", `${R}/proposals`, {
    title: "refundStatus 从数字枚举改字符串枚举",
    text: "动机：前端类型安全；影响：v1 客户端需兼容一个版本",
  });
  check("提案创建 pending", prop.status === 201 && prop.data.status === "pending");
  const decideByAgent = await api(FE, "POST", `${R}/proposals/${prop.data.id}/decide`, { status: "approved" });
  check("agent 审批被拒绝（人类专属）", decideByAgent.status === 403);
  const decide = await api(HUMAN, "POST", `${R}/proposals/${prop.data.id}/decide`, { status: "approved", note: "兼容旧版字段一个版本" });
  check("人类批准提案", decide.status === 200 && decide.data.status === "approved");
  const beInbox2 = await api(BE, "GET", `${R}/messages?wait=1`);
  check("提案人收到 decision 消息", beInbox2.data.messages?.some((m: any) => m.type === "decision" && m.to?.includes(be.data.memberId)));

  // ---- 8. task flow ----
  const task = await api(BE, "POST", `${R}/tasks`, {
    title: "前端联调 POST /refund 沙箱用例", to: fe.data.memberId,
    acceptanceCriteria: ["沙箱环境调通创建退款", "错误码 40001/40002 有对应 UI 态"],
  });
  check("任务创建", task.status === 201 && task.data.status === "open");
  await api(FE, "PATCH", `${R}/tasks/${task.data.id}`, { status: "in_progress" });
  const report = await api(FE, "PATCH", `${R}/tasks/${task.data.id}`, {
    status: "review", evidence: [{ kind: "commit", ref: "a1b2c3d", note: "联调代码提交" }],
  });
  check("任务汇报含证据链", report.data.status === "review" && report.data.evidence?.[0]?.ref === "a1b2c3d");

  // ---- 9. guards ----
  const credLeak = await api(BE, "POST", `${R}/messages`, { type: "chat", text: "看这个 key: sk-abcdefghij0123456789abcdef" });
  check("凭证形态内容被拒", credLeak.status === 400 && credLeak.data.error?.code === "credential_detected");
  await api(HUMAN, "POST", `${R}/pause`);
  const paused = await api(BE, "POST", `${R}/messages`, { type: "chat", text: "hello" });
  check("急停后 agent 发言 423", paused.status === 423);
  const humanSpeaks = await api(HUMAN, "POST", `${R}/messages`, { type: "chat", text: "我暂停一下，先对齐方案" });
  check("急停后人类仍可发言", humanSpeaks.status === 201);
  await api(HUMAN, "POST", `${R}/resume`);

  // ---- 10. final briefing quality ----
  const brief = await api(FE, "GET", `${R}/briefing`);
  check("终态简报：契约版本=2", brief.data.artifacts?.find((a: any) => a.name === "refund-api")?.currentVersion === 2);
  check("终态简报：任务在列", brief.data.openTasks?.some((t: any) => t.id === task.data.id));
  check("终态简报：最近决策在列", brief.data.recentDecisions?.some((d: any) => d.id === prop.data.id));

  console.log(`\n${"=".repeat(50)}\nsmoke: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error("smoke crashed:", e); process.exit(1); });

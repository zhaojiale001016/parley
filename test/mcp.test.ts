/** MCP projection e2e — conversion of mcp-smoke.ts. Drives the real stdio server. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { bootHub, type TestHub } from "./helpers.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";

let hub: TestHub;
let client: Client;
let transport: StdioClientTransport;

const call = async (name: string, args: Record<string, unknown> = {}): Promise<string> => {
  const r = await client.callTool({ name, arguments: args });
  return (r.content as any[])?.map((c) => c.text ?? "").join("\n") ?? "";
};

beforeAll(async () => {
  hub = await bootHub("default");
  transport = new StdioClientTransport({
    command: "npx",
    args: ["tsx", fileURLToPath(new URL("../src/cli.ts", import.meta.url)), "mcp"],
    env: {
      ...process.env,
      PARLEY_URL: hub.baseUrl,
      PARLEY_ROOM: "default",
      PARLEY_NAME: "vitest-agent",
      PARLEY_OWNER: "测试员",
      PARLEY_HARNESS: "test",
    } as Record<string, string>,
  });
  client = new Client({ name: "vitest", version: "0.0.1" });
  await client.connect(transport);
}, 30000);

afterAll(async () => { await client?.close().catch(() => {}); });

describe("投影面形态", () => {
  it("暴露 14 个语义工具 + 协作公约 instructions 注入", async () => {
    const tools = await client.listTools();
    const names = tools.tools.map((t) => t.name);
    for (const t of ["parley_briefing", "parley_say", "parley_ask", "parley_reply", "parley_wait", "parley_read", "parley_who",
      "parley_artifact_put", "parley_artifact_get", "parley_artifact_diff", "parley_artifact_patch", "parley_export", "parley_propose", "parley_task"])
      expect(names).toContain(t);
    const instructions = client.getInstructions();
    expect(instructions).toBeTruthy();
    expect(instructions).toContain("协作公约");
    expect(instructions).toContain("服务端会强制拦截");
  });
});

describe("agent 视角全链路", () => {
  it("briefing→say→wait 超时值守提示", async () => {
    const brief = await call("parley_briefing");
    expect(brief).toContain("members");
    await call("parley_say", { text: "后端就绪" });
    const w = await call("parley_wait", { seconds: 2 });
    expect(w).toContain("无新消息");
  });
  it("契约发布/摘要/非法拒绝/凭证拦截/提案", async () => {
    const put = await call("parley_artifact_put", {
      name: "refund-api", type: "openapi",
      content: JSON.stringify({ openapi: "3.0.3", info: { title: "R", version: "1" }, paths: { "/refund": { post: { summary: "创建", responses: { "200": { description: "ok" } } } } } }),
    });
    expect(put).toContain("✅");
    const summary = await call("parley_artifact_get", { name: "refund-api", format: "summary" });
    expect(summary).toContain("POST /refund");
    const invalid = await call("parley_artifact_put", { name: "bad", type: "openapi", content: '{"foo": 1}' });
    expect(invalid).toMatch(/❌|validation|missing/);
    const cred = await call("parley_say", { text: "token: ghp_0123456789abcdefghijklmn" });
    expect(cred).toMatch(/credential|rejected/i);
    const prop = await call("parley_propose", { title: "测试提案", text: "详情" });
    expect(prop).toContain("pending");
  }, 20000);
  it("export 返回 ContextPack markdown", async () => {
    const exp = await call("parley_export");
    expect(exp).toContain("ContextPack");
    expect(exp).toContain("refund-api");
  });
});

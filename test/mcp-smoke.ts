/**
 * MCP-level smoke: boot hub + stdio projection, connect with MCP client SDK,
 * drive the agent-facing tool surface end to end.
 */
import { openDb } from "../src/store/db.js";
import { Repo } from "../src/store/repo.js";
import { CollabService } from "../src/hub/service.js";
import { createApp, startHub } from "../src/hub/server.js";
import { registerBuiltinPlugins } from "../src/plugins/artifacts/index.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

async function main(): Promise<void> {
  registerBuiltinPlugins();
  const db = openDb(":memory:");
  const repo = new Repo(db);
  repo.createRoom("default");
  const service = new CollabService(repo);
  const app = createApp(service, repo);
  const { port } = await startHub(app, 0, "127.0.0.1");
  console.log(`hub up on :${port}`);

  // isolate seat storage for the test
  const seatDir = join(homedir(), ".parley");
  mkdirSync(seatDir, { recursive: true });

  const transport = new StdioClientTransport({
    command: "npx",
    args: ["tsx", "src/cli.ts", "mcp"],
    env: {
      ...process.env,
      PARLEY_URL: `http://127.0.0.1:${port}`,
      PARLEY_ROOM: "default",
      PARLEY_NAME: "smoke-agent",
      PARLEY_OWNER: "测试员",
      PARLEY_HARNESS: "test",
    } as Record<string, string>,
  });
  const client = new Client({ name: "smoke", version: "0.0.1" });
  await client.connect(transport);
  console.log("mcp projection connected");

  const tools = await client.listTools();
  const names = tools.tools.map((t) => t.name).sort();
  console.log(`tools exposed (${names.length}): ${names.join(", ")}`);

  const instructions = client.getInstructions();
  console.log(`instructions injected: ${instructions ? "yes (" + instructions.length + " chars)" : "NO"}`);

  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return (r.content as any[])?.map((c) => c.text ?? "").join("\n") ?? "";
  };

  let pass = 0, fail = 0;
  const check = (n: string, c: boolean, d?: string) => {
    if (c) { pass++; console.log(`  ✅ ${n}`); } else { fail++; console.log(`  ❌ ${n}${d ? " — " + d.slice(0, 140) : ""}`); }
  };

  const briefing = await call("parley_briefing");
  check("briefing 返回房间简报", briefing.includes("smoke-agent") || briefing.includes("members"));

  await call("parley_say", { text: "后端已就绪，订单服务在 feat/refund-v2 分支" });
  const waitResult = await call("parley_wait", { seconds: 2 });
  check("wait 超时返回值守提示", waitResult.includes("无新消息"));

  await call("parley_artifact_put", {
    name: "refund-api", type: "openapi",
    content: JSON.stringify({ openapi: "3.0.3", info: { title: "R", version: "1" }, paths: { "/refund": { post: { summary: "创建", responses: { "200": { description: "ok" } } } } } }),
  });
  const artGet = await call("parley_artifact_get", { name: "refund-api", format: "summary" });
  check("契约发布并读取摘要", artGet.includes("POST /refund") || artGet.includes("openapi"));

  const invalid = await call("parley_artifact_put", { name: "bad", type: "openapi", content: "{\"foo\": 1}" });
  check("非法契约被校验拒绝", invalid.includes("❌") || invalid.includes("validation") || invalid.includes("missing"));

  const credCheck = await call("parley_say", { text: "token: ghp_0123456789abcdefghijklmn" });
  check("凭证卫生在 MCP 面同样生效", credCheck.includes("credential") || credCheck.includes("rejected"));

  const prop = await call("parley_propose", { title: "测试提案", text: "详情" });
  check("MCP 发起提案", prop.includes("pending") || prop.includes("测试提案"));

  console.log(`\nmcp smoke: ${pass} passed, ${fail} failed`);
  await client.close();
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error("crashed:", e); process.exit(1); });

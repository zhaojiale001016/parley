import { openDb } from "../src/store/db.js";
import { Repo } from "../src/store/repo.js";
import { CollabService } from "../src/hub/service.js";
import { createApp, startHub } from "../src/hub/server.js";
import { registerBuiltinPlugins, listArtifactTypes } from "../src/plugins/artifacts/index.js";
import { loadExternalPlugins } from "../src/plugins/loader.js";
import { writeFileSync, rmSync } from "node:fs";

let pass = 0, fail = 0;
const check = (n: string, c: boolean, d?: string) => {
  if (c) { pass++; console.log(`  ✅ ${n}`); } else { fail++; console.log(`  ❌ ${n}${d ? " — " + d.slice(0, 120) : ""}`); }
};

async function main() {
  registerBuiltinPlugins();
  const loadResult = await loadExternalPlugins("/tmp/parley-plug-test/.parley/plugins");
  check("外部插件加载成功", loadResult.loaded.some((l) => l.includes("graphql-schema")), JSON.stringify(loadResult));
  check("类型注册表含 graphql-schema", listArtifactTypes().includes("graphql-schema"));
  check("内置类型不受影响", ["openapi", "markdown", "json-schema"].every((t) => listArtifactTypes().includes(t)));

  const db = openDb(":memory:");
  const repo = new Repo(db);
  repo.createRoom("default");
  const service = new CollabService(repo);
  const app = createApp(service, repo);
  const { port } = await startHub(app, 0, "127.0.0.1");
  const base = `http://127.0.0.1:${port}`;
  const rooms = await (await fetch(`${base}/api/rooms`)).json() as any[];
  const R = `${base}/api/rooms/${rooms[0].id}`;
  const j = await (await fetch(`${R}/join`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "agent", name: "plug-tester", harness: "test" }) })).json() as any;
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${R}${path}`, { method, headers: { "content-type": "application/json", "x-api-key": j.apiKey }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json().catch(() => ({})) as any };
  };

  const types = await api("GET", "/artifact-types");
  check("REST 面可见外部类型", types.data.includes("graphql-schema"));

  const schema = "type Query { refund(id: ID!): Refund }\ntype Mutation { createRefund(orderId: ID!): Refund }\ntype Refund { id: ID! amount: Float status: String }";
  const put = await api("PUT", "/artifacts/pay-graphql", { type: "graphql-schema", content: schema });
  check("graphql 契约发布+摘要生成", put.status === 201 && put.data.version?.summary?.includes("Mutation"), JSON.stringify(put.data).slice(0, 130));

  const invalid = await api("PUT", "/artifacts/bad-graphql", { type: "graphql-schema", content: "type Refund { id: ID }" });
  check("插件 validate 生效（缺 Query 被拒）", invalid.status === 422, `got ${invalid.status}`);

  // fault isolation: broken/nonconforming plugins are skipped+reported, never crash the hub
  writeFileSync("/tmp/parley-plug-test/.parley/plugins/evil.mjs", 'throw new Error("crash at load");');
  writeFileSync("/tmp/parley-plug-test/.parley/plugins/nonconform.mjs", 'export default { type: 42, validate: "nope" };');
  const iso = await loadExternalPlugins("/tmp/parley-plug-test/.parley/plugins");
  check("坏插件被隔离（throw at load）", iso.failed.some((f) => f.file === "evil.mjs"));
  check("不合规插件被隔离（接口不符）", iso.failed.some((f) => f.file === "nonconform.mjs"));
  check("好插件在坏插件存在时仍加载", iso.loaded.some((l) => l.includes("graphql-schema")));
  check("隔离后注册表仍健康", listArtifactTypes().includes("openapi"));
  rmSync("/tmp/parley-plug-test/.parley/plugins/evil.mjs");
  rmSync("/tmp/parley-plug-test/.parley/plugins/nonconform.mjs");

  console.log(`\nplugin smoke: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });

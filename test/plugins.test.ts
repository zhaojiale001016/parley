/** dynamic artifact-type plugin loading — conversion of plugin-smoke.ts. */
import { describe, it, expect, beforeAll } from "vitest";
import { mkdtempSync, writeFileSync, copyFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { bootHub, joinAs } from "./helpers.js";
import { loadExternalPlugins } from "../src/plugins/loader.js";
import { registerBuiltinPlugins, listArtifactTypes, getArtifactType } from "../src/plugins/artifacts/index.js";

let pluginDir: string;

beforeAll(() => {
  pluginDir = mkdtempSync(join(tmpdir(), "parley-plugtest-"));
  copyFileSync(fileURLToPath(new URL("../examples/plugins/graphql-schema.mjs", import.meta.url)), join(pluginDir, "graphql-schema.mjs"));
});

describe("动态加载与注册", () => {
  it("外部插件加载并注册，内置类型不受影响", async () => {
    registerBuiltinPlugins();
    const r = await loadExternalPlugins(pluginDir);
    expect(r.loaded.some((l) => l.includes("graphql-schema"))).toBe(true);
    expect(listArtifactTypes()).toContain("graphql-schema");
    for (const t of ["openapi", "markdown", "json-schema"]) expect(listArtifactTypes()).toContain(t);
  });
  it("故障隔离：坏插件/不合规插件被跳过，好插件仍加载", async () => {
    writeFileSync(join(pluginDir, "evil.mjs"), 'throw new Error("crash at load");');
    writeFileSync(join(pluginDir, "nonconform.mjs"), 'export default { type: 42, validate: "nope" };');
    const r = await loadExternalPlugins(pluginDir);
    expect(r.failed.some((f) => f.file === "evil.mjs")).toBe(true);
    expect(r.failed.some((f) => f.file === "nonconform.mjs")).toBe(true);
    expect(r.loaded.some((l) => l.includes("graphql-schema"))).toBe(true);
    expect(listArtifactTypes()).toContain("openapi");
    rmSync(join(pluginDir, "evil.mjs"));
    rmSync(join(pluginDir, "nonconform.mjs"));
  });
});

describe("插件类型走完整契约流程", () => {
  it("graphql 契约发布+摘要+validate 强制", async () => {
    const hub = await bootHub();
    const agent = await joinAs(hub.baseUrl, hub.roomId, { kind: "agent", name: "pg", harness: "test" });
    const types = await agent.call("GET", "/artifact-types");
    expect(types.data).toContain("graphql-schema");
    const schema = "type Query { refund(id: ID!): Refund }\ntype Mutation { createRefund(orderId: ID!): Refund }\ntype Refund { id: ID! amount: Float }";
    const put = await agent.call("PUT", "/artifacts/pay-gql", { type: "graphql-schema", content: schema });
    expect(put.status).toBe(201);
    expect(put.data.version.summary).toContain("Mutation");
    const bad = await agent.call("PUT", "/artifacts/bad-gql", { type: "graphql-schema", content: "type Refund { id: ID }" });
    expect(bad.status).toBe(422);
  });
  it("resolveAnchor 按类型名定位 schema 块", async () => {
    const plugin = getArtifactType("graphql-schema");
    const content = "type Query { refund: Refund }\ntype Refund { id: ID! amount: Float }";
    const anchor = plugin.resolveAnchor?.(content, "Refund");
    expect(anchor).toContain("amount: Float");
  });
});

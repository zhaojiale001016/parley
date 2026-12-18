/** shared e2e harness: boot an in-memory hub on an ephemeral port, disposable clients. */
import { openDb } from "../src/store/db.js";
import { Repo } from "../src/store/repo.js";
import { CollabService } from "../src/hub/service.js";
import { createApp, startHub } from "../src/hub/server.js";
import { registerBuiltinPlugins } from "../src/plugins/artifacts/index.js";

export interface TestHub {
  baseUrl: string;
  repo: Repo;
  roomId: string;
  close: () => void;
}

export async function bootHub(roomName = "test-room", governance: "strict" | "open" = "strict"): Promise<TestHub> {
  registerBuiltinPlugins();
  const db = openDb(":memory:");
  const repo = new Repo(db);
  const room = repo.createRoom(roomName, governance);
  const service = new CollabService(repo);
  const app = createApp(service, repo);
  const { port, close } = await startHub(app, 0, "127.0.0.1");
  return { baseUrl: `http://127.0.0.1:${port}`, repo, roomId: room.id, close };
}

export interface Client {
  key: string;
  memberId: string;
  call: (method: string, path: string, body?: unknown) => Promise<{ status: number; data: any }>;
}

export function makeClient(baseUrl: string, roomId: string, key: string, memberId: string): Client {
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${baseUrl}/api/rooms/${roomId}${path}`, {
      method,
      headers: { "content-type": "application/json", ...(key ? { "x-api-key": key } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data: any = text;
    try { data = JSON.parse(text); } catch { /* text/markdown responses */ }
    return { status: res.status, data };
  };
  return { key, memberId, call };
}

export async function joinAs(baseUrl: string, roomId: string, info: {
  kind: "agent" | "human"; name: string; owner?: string; harness?: string; profile?: Record<string, unknown>;
}): Promise<Client> {
  const res = await fetch(`${baseUrl}/api/rooms/${roomId}/join`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(info),
  });
  const data = await res.json() as any;
  if (!res.ok) throw new Error(`join failed: ${res.status} ${JSON.stringify(data)}`);
  return makeClient(baseUrl, roomId, data.apiKey, data.memberId);
}

export const SPEC_V1 = JSON.stringify({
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

export function specV2Breaking(): string {
  const obj = JSON.parse(SPEC_V1);
  obj.components.schemas.Refund.properties.amount.type = "string"; // breaking type change
  obj.components.schemas.Req.required.push("amount"); // breaking new required
  return JSON.stringify(obj);
}

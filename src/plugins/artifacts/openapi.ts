/**
 * openapi artifact type — REST interface contracts.
 * diff engine: oasdiff binary (Apache-2.0, E4-validated). NOT self-built (能借不造).
 * Degrades gracefully when the binary is missing: validate/summarize still work,
 * diff returns an explanatory error.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { writeFileSync, mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ArtifactTypePlugin, SemanticDiff, SemanticDiffItem } from "../../domain/types.js";

const execFileP = promisify(execFile);
const LEVEL_MAP: Record<number, SemanticDiffItem["level"]> = { 3: "error", 2: "warning", 1: "info" };

async function hasOasdiff(): Promise<boolean> {
  try { await execFileP("oasdiff", ["--version"]); return true; } catch { return false; }
}

export const openapiPlugin: ArtifactTypePlugin = {
  type: "openapi",

  validate(content) {
    let doc: any;
    try { doc = JSON.parse(content); } catch (e) {
      return { ok: false, errors: [`invalid JSON: ${(e as Error).message}`] };
    }
    if (!doc.openapi && !doc.swagger) return { ok: false, errors: ["missing openapi/swagger version field"] };
    if (!doc.paths || typeof doc.paths !== "object") return { ok: false, errors: ["missing paths object"] };
    return { ok: true };
  },

  summarize(content, tokenBudget) {
    try {
      const doc = JSON.parse(content);
      const ops: string[] = [];
      for (const [p, methods] of Object.entries<any>(doc.paths ?? {})) {
        for (const m of Object.keys(methods)) {
          if (["get", "post", "put", "delete", "patch"].includes(m)) ops.push(`${m.toUpperCase()} ${p}`);
        }
      }
      const schemas = Object.keys(doc.components?.schemas ?? doc.definitions ?? {});
      const out = `[openapi ${doc.openapi ?? doc.swagger}] ${ops.length} operations, ${schemas.length} schemas\n` +
        ops.slice(0, 30).join("\n") + (schemas.length ? `\nschemas: ${schemas.slice(0, 20).join(", ")}` : "");
      return out.slice(0, Math.floor(tokenBudget * 3.5));
    } catch {
      return "[openapi] (unparseable)";
    }
  },

  async diff(v1, v2): Promise<SemanticDiff> {
    if (!(await hasOasdiff())) {
      throw new Error("oasdiff binary not found — install via `brew install oasdiff` or see https://github.com/oasdiff/oasdiff (semantic diff unavailable; validate/summarize still work)");
    }
    const dir = mkdtempSync(join(tmpdir(), "parley-oasdiff-"));
    try {
      const f1 = join(dir, "base.json");
      const f2 = join(dir, "rev.json");
      writeFileSync(f1, v1);
      writeFileSync(f2, v2);
      const args = ["changelog", f1, f2, "--format", "json"];
      // Parley conservative severity config, if present next to the binary config dir
      if (existsSync("parley-severity.txt")) args.push("--severity-levels", "parley-severity.txt");
      const { stdout } = await execFileP("oasdiff", args, { maxBuffer: 32 * 1024 * 1024 });
      const entries = stdout.trim() ? JSON.parse(stdout) : [];
      const breaking: SemanticDiffItem[] = [];
      const compatible: SemanticDiffItem[] = [];
      for (const e of Array.isArray(entries) ? entries : []) {
        const item: SemanticDiffItem = {
          rule: e.id ?? "unknown",
          level: LEVEL_MAP[e.level] ?? "info",
          path: e.path ?? undefined,
          operation: e.operation ?? undefined,
          text: e.text ?? "",
        };
        if (e.level === 3 || e.level === 2) breaking.push(item);
        else compatible.push(item);
      }
      return {
        breaking, compatible,
        summary: `${breaking.length} breaking-attention change(s), ${compatible.length} compatible change(s)`,
      };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },

  resolveAnchor(content, path) {
    // path convention: "METHOD /path" e.g. "POST /refund" — returns that operation's JSON
    try {
      const doc = JSON.parse(content);
      const [method, p] = path.split(/\s+/, 2);
      const op = doc.paths?.[p]?.[method.toLowerCase()];
      return op ? JSON.stringify(op, null, 2) : null;
    } catch {
      return null;
    }
  },
};

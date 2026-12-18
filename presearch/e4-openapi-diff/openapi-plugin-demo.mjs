// E4 integration demo: Node plugin layer wrapping oasdiff binary → SemanticDiff structure
// This is the exact glue the Parley openapi artifact type plugin will use.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const execFileP = promisify(execFile);

const LEVEL_MAP = { 3: "error", 2: "warning", 1: "info" };

export async function diffOpenApi(basePath, revPath) {
  const { stdout } = await execFileP("oasdiff", ["changelog", basePath, revPath, "--format", "json", "--severity-levels", "parley-severity.txt"]);
  const entries = stdout.trim() ? JSON.parse(stdout) : [];
  const list = Array.isArray(entries) ? entries : [];
  const breaking = [], compatible = [];
  for (const e of list) {
    const item = {
      rule: e.id ?? e.rule,
      level: LEVEL_MAP[e.level] ?? String(e.level),
      path: e.path ?? null,
      operation: e.operation ?? null,
      text: e.text ?? e.message ?? "",
    };
    if (e.level === 3 || e.level === 2) breaking.push(item);  // parley conservative stance: WARN counts as breaking-attention
    else compatible.push(item);
  }
  return { breaking, compatible, summary: `${breaking.length} breaking-attention, ${compatible.length} compatible` };
}

// demo run: base vs case 20 (field rename — the hardest semantic case)
const result = await diffOpenApi("cases/base.json", "cases/20-field-rename.json");
console.log(JSON.stringify(result, null, 2).slice(0, 800));

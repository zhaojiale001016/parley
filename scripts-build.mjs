// post-tsc asset copy: hook.mjs + console html ship verbatim (not compiled)
import { copyFileSync, mkdirSync, chmodSync } from "node:fs";
mkdirSync("dist/console", { recursive: true });
mkdirSync("dist/wake", { recursive: true });
// react console: vite single-file output; fall back to the legacy vanilla
// page only if the vite build hasn't run (dev convenience, never in CI).
import { existsSync } from "node:fs";
const builtConsole = "src/console/built/index.html";
if (!existsSync(builtConsole)) throw new Error("console build missing — run `vite build` first (npm run build does)");
copyFileSync(builtConsole, "dist/console/index.html");
copyFileSync("src/wake/hook.mjs", "dist/wake/hook.mjs");
chmodSync("dist/cli.js", 0o755);
chmodSync("dist/wake/hook.mjs", 0o755);
console.log("[build] assets copied, cli marked executable");

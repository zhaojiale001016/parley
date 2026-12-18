// post-tsc asset copy: hook.mjs + console html ship verbatim (not compiled)
import { copyFileSync, mkdirSync, chmodSync } from "node:fs";
mkdirSync("dist/console", { recursive: true });
mkdirSync("dist/wake", { recursive: true });
copyFileSync("src/console/index.html", "dist/console/index.html");
copyFileSync("src/wake/hook.mjs", "dist/wake/hook.mjs");
chmodSync("dist/cli.js", 0o755);
chmodSync("dist/wake/hook.mjs", 0o755);
console.log("[build] assets copied, cli marked executable");

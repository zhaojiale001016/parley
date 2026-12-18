import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// the console ships inside the npm package as ONE self-contained html file —
// the hub serves it verbatim, so end users never run a frontend toolchain.
export default defineConfig({
  root: "console",
  esbuild: { jsx: "automatic" },
  plugins: [viteSingleFile()],
  build: {
    outDir: "../src/console/built",
    emptyOutDir: true,
    assetsInlineLimit: 100000000,
    chunkSizeWarningLimit: 100000000,
  },
  server: {
    // dev: `npm run console:dev` alongside a running hub on :8399
    proxy: { "/api": "http://localhost:8399", "/ws": { target: "ws://localhost:8399", ws: true } },
  },
});

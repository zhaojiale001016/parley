import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 30_000,
    // suites spin up real servers on ephemeral ports — run sequentially to keep output sane
    pool: "forks",
    maxWorkers: 1,
  },
});

import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^@upi\/core\/testing$/,
        replacement: fileURLToPath(new URL("./packages/core/src/testing.ts", import.meta.url)),
      },
      {
        find: /^@upi\/core$/,
        replacement: fileURLToPath(new URL("./packages/core/src/index.ts", import.meta.url)),
      },
    ],
  },
  test: {
    environment: "node",
    include: ["packages/frontend/src/perf.budget.ts"],
  },
});

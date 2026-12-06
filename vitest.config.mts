import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
  },
  resolve: {
    alias: {
      // .mts is ESM, so __dirname is gone; import.meta.dirname is the
      // same directory (Node 20.11+).
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
});

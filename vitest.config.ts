import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

// Test runner config. Scoped to pure unit tests (no jsdom, no React) so it stays
// fast and cannot interfere with the Next.js build. The `@` alias mirrors the
// tsconfig path mapping so tests import modules the same way app code does.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
  resolve: {
    alias: {
      "@": resolve(__dirname, "./src"),
    },
  },
});

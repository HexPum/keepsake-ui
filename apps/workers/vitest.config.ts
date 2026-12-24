/// <reference types="vitest" />

import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const local = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// The workers import their own modules by the bare names that tsconfig's
// `baseUrl` allows.
export default defineConfig({
  resolve: {
    alias: ["metrics", "network", "trpc", "workerTracing", "workerUtils"].map(
      (name) => ({
        find: new RegExp(`^${name}$`),
        replacement: local(`./${name}.ts`),
      }),
    ),
  },
});

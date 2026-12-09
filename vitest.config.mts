import path from "node:path"
import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"

const root = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  test: {
    include: ["**/*.test.{ts,tsx}"],
    // The repository and migration tests talk to Dexie directly, so IndexedDB has to exist
    // before any test module imports `lib/db.ts`.
    setupFiles: [path.join(root, "lib/__tests__/indexeddb-setup.ts")],
  },
  resolve: {
    alias: {
      "@": root,
    },
  },
})

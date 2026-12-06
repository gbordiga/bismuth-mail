import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, externalizeDepsPlugin } from "electron-vite"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL(".", import.meta.url))

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: { "@": root } },
    build: {
      rollupOptions: {
        input: fileURLToPath(new URL("./electron/main/index.ts", import.meta.url)),
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: fileURLToPath(new URL("./electron/preload/index.ts", import.meta.url)),
      },
    },
  },
  renderer: {
    root: fileURLToPath(new URL("./src", import.meta.url)),
    publicDir: fileURLToPath(new URL("./public", import.meta.url)),
    plugins: [react(), tailwindcss()],
    resolve: { alias: { "@": root } },
    build: {
      rollupOptions: {
        input: fileURLToPath(new URL("./src/index.html", import.meta.url)),
      },
    },
  },
})

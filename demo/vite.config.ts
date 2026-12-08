import { fileURLToPath } from "node:url"
import { defineConfig } from "vite"
import solid from "vite-plugin-solid"

/** Browser preview of the real side panel with fixture data (`npm run preview:panel`). */
export default defineConfig({
  root: "demo",
  plugins: [solid()],
  resolve: {
    alias: {
      // The desktop app provides this module; the preview stands in a stub.
      "@opencode/plugin/gui": fileURLToPath(new URL("./mock-gui.ts", import.meta.url)),
    },
  },
  build: { outDir: "../demo-dist", emptyOutDir: true },
})

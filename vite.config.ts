import { gui } from "@opencode/plugin/gui/vite"
import { defineConfig } from "vite"

/**
 * Builds the desktop/web part: one CommonJS bundle the OpenCode app loads
 * through the `./gui-experimental` export.
 */
export default defineConfig({
  plugins: [gui({ entry: "src/gui.tsx", outFile: "dist/gui-experimental.cjs" })],
  build: { sourcemap: false },
})

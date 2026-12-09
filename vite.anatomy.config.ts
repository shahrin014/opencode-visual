import { defineConfig } from "vite"

/**
 * The token-anatomy page (`src/page/anatomy.js`) bundles the reusable element
 * and its page bootstrap into one IIFE, `dist/anatomy.js`, which the page
 * inlines. `dist/` also holds the other bundles, so it is never emptied here.
 */
export default defineConfig({
  build: {
    outDir: "dist",
    emptyOutDir: false,
    sourcemap: false,
    target: "es2022",
    lib: {
      entry: "src/page/anatomy.js",
      formats: ["iife"],
      name: "VisualAnatomyPage",
      fileName: () => "anatomy.js",
    },
  },
})

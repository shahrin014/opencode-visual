import { defineConfig } from "vite"

/**
 * The browser page (`src/page/main.js`), bundled with d3 into one IIFE that
 * `renderHtml` inlines, so an export works offline. `dist/` also holds the
 * desktop bundle, so the output directory is never emptied here.
 */
export default defineConfig({
  build: {
    outDir: "dist",
    emptyOutDir: false,
    sourcemap: false,
    target: "es2022",
    lib: {
      entry: "src/page/main.js",
      formats: ["iife"],
      name: "VisualPage",
      fileName: () => "page.js",
    },
  },
})

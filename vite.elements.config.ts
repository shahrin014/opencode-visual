import { defineConfig } from "vite"

/**
 * The reusable custom elements on their own (`src/components/index.js`), for
 * dropping `<visual-token-anatomy>` into another page with a plain script tag.
 */
export default defineConfig({
  build: {
    outDir: "dist",
    emptyOutDir: false,
    sourcemap: false,
    target: "es2022",
    lib: {
      entry: "src/components/index.js",
      formats: ["iife"],
      name: "VisualElements",
      fileName: () => "elements.js",
    },
  },
})

import { defineConfig } from "vite";

// Capacitor reads web assets from `dist` (see capacitor.config.ts / T-17).
// base must be relative so the bundle works inside an Android WebView (file://).
export default defineConfig({
  base: "./",
  build: {
    outDir: "dist",
    target: "es2021",
    sourcemap: true,
  },
  server: {
    host: true,
    port: 6180,
  },
  preview: {
    host: true,
    port: 6180,
  },
});

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Served from GitHub Pages under /parachute/
export default defineConfig({
  base: "/parachute/",
  plugins: [react()],
  define: { global: "globalThis" },
  build: { target: "es2022", sourcemap: false, esbuild: { legalComments: "none" } },
  optimizeDeps: { esbuildOptions: { define: { global: "globalThis" } } },
});

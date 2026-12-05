import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Served from GitHub Pages under /parachute/
export default defineConfig({
  base: "/parachute/",
  plugins: [react()],
  define: { global: "globalThis" },
  build: { target: "es2020", sourcemap: false },
  optimizeDeps: { esbuildOptions: { define: { global: "globalThis" } } },
});

import { defineConfig } from "vite";
// Dev-only: serves the export benchmark (bench/videoBench.html) with the studio's real modules.
export default defineConfig({
  root: ".",
  server: { port: 5199, strictPort: true },
  optimizeDeps: { entries: ["bench/videoBench.html"] },
});

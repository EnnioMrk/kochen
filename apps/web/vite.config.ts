import { defineConfig } from "vite";
import type { Plugin } from "vite";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { buildServiceWorker } from "../../scripts/sw-precache";

/**
 * The finished `dist/` names every hashed client file. This plugin lists
 * them, hashes the shell, and writes that list into `dist/sw.js`, so the
 * installed app can start without the network.
 */
function offlineShell(): Plugin {
  return {
    name: "rezeptor:offline-shell",
    apply: "build",
    async closeBundle() {
      const build = await buildServiceWorker(
        fileURLToPath(new URL("./dist", import.meta.url)),
        fileURLToPath(new URL("./public/sw.js", import.meta.url)),
      );
      console.log(`offline shell: ${build.files.length} files, build ${build.version}`);
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), offlineShell()],
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:3000",
      "/healthz": "http://localhost:3000",
    },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return;
          if (id.includes("/node_modules/lucide-react/")) return "vendor-icons";
          if (
            id.includes("/node_modules/react/") ||
            id.includes("/node_modules/react-dom/") ||
            id.includes("/node_modules/scheduler/") ||
            id.includes("/node_modules/react-router/") ||
            id.includes("/node_modules/react-router-dom/")
          ) {
            return "vendor-react";
          }
          if (id.includes("/node_modules/@tanstack/")) return "vendor-query";
        },
      },
    },
  },
});

import { fileURLToPath } from "node:url";

import { devPort } from "@shared/dev-urls";
import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

export default defineConfig({
  plugins: [tailwindcss(), solid()],
  resolve: { dedupe: ["solid-js", "@solidjs/web"] },
  optimizeDeps: { exclude: ["@ui-sdk/core"] },
  clearScreen: false,
  server: {
    port: devPort(4400),
    strictPort: true,
    fs: { allow: [repoRoot] },
  },
  preview: { port: devPort(4400), strictPort: true },
  build: { sourcemap: true, minify: false },
});

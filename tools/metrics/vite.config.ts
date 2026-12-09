import { fileURLToPath } from "node:url";

import { devPort } from "@shared/dev-urls";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import solid from "vite-plugin-solid";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

export default defineConfig({
  plugins: [tailwindcss(), solid()],
  resolve: { dedupe: ["solid-js", "solid-js/web", "solid-js/store"] },
  clearScreen: false,
  server: {
    port: devPort(4401),
    strictPort: true,
    fs: { allow: [repoRoot] },
  },
  preview: { port: devPort(4401), strictPort: true },
  build: { sourcemap: true, minify: false },
});

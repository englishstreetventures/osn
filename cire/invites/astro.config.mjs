import cloudflare from "@astrojs/cloudflare";
import solidJs from "@astrojs/solid-js";
import { devPort } from "@shared/dev-urls";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

import { scanPageExports } from "./src/lib/scan-page-exports.ts";
import { stubSolidServerComponents } from "./src/lib/stub-solid-server-components.ts";
import tierHeaders from "./src/lib/tier-headers.ts";

function minifySsrBuild() {
  return {
    name: "cire-invites:minify-ssr-build",
    hooks: {
      "astro:build:setup"({ updateConfig }) {
        updateConfig({ build: { minify: true, sourcemap: true } });
      },
    },
  };
}

export default defineConfig({
  server: { port: devPort(4321) },

  compressHTML: true,
  output: "server",
  adapter: cloudflare({
    imageService: "passthrough",
  }),
  session: false,
  integrations: [solidJs(), minifySsrBuild(), tierHeaders()],
  vite: {
    plugins: [tailwindcss(), stubSolidServerComponents()],
    ssr: {
      optimizeDeps: {
        include: ["astro/assets/services/noop", "astro/app/manifest"],
        rolldownOptions: { plugins: [scanPageExports()] },
      },
    },
    optimizeDeps: { include: ["@cire/envelope > three", "@cire/envelope > web-haptics"] },
  },
});

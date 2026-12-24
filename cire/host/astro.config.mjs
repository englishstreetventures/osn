import solidJs from "@astrojs/solid-js";
import { devPort } from "@shared/dev-urls";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, fontProviders } from "astro/config";

import lazySheets from "./src/lib/lazy-sheets";
import { portalChunks } from "./src/lib/portal-chunk";
import tierHeaders from "./src/lib/tier-headers";

export default defineConfig({
  server: { port: devPort(4322) },

  compressHTML: true,
  output: "static",
  outDir: process.env.CIRE_HOST_OUT_DIR ?? "./dist",
  integrations: [solidJs(), tierHeaders(), lazySheets("Setup")],

  fonts: [
    {
      name: "Schibsted Grotesk",
      cssVariable: "--font-ui",
      provider: fontProviders.google(),
      weights: ["400 700"],
      styles: ["normal"],
      subsets: ["latin", "latin-ext"],
      fallbacks: ["system-ui", "-apple-system", "Segoe UI", "sans-serif"],
      optimizedFallbacks: true,
    },
    {
      name: "Cormorant Garamond",
      cssVariable: "--font-flair",
      provider: fontProviders.google(),
      weights: ["300 700"],
      styles: ["normal", "italic"],
      subsets: ["latin", "latin-ext"],
      fallbacks: ["Iowan Old Style", "Palatino", "Georgia", "serif"],
      optimizedFallbacks: true,
    },
  ],

  vite: {
    plugins: [tailwindcss()],
    optimizeDeps: { exclude: ["@ui-sdk/core"] },
    environments: {
      client: {
        build: {
          rolldownOptions: { output: { codeSplitting: { groups: portalChunks } } },
        },
      },
    },
  },
});

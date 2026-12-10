import solidJs from "@astrojs/solid-js";
import { devPort } from "@shared/dev-urls";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, fontProviders } from "astro/config";

export default defineConfig({
  server: { port: devPort(4323) },

  compressHTML: true,
  output: "static",
  site: process.env.SITE ?? "https://cireweddings.com",
  integrations: [solidJs()],

  fonts: [
    {
      name: "Cormorant Garamond",
      cssVariable: "--font-cormorant",
      provider: fontProviders.google(),
      weights: [300, 400, 600],
      styles: ["normal", "italic"],
      subsets: ["latin", "latin-ext"],
      fallbacks: ["Georgia", "serif"],
      optimizedFallbacks: true,
    },
    {
      name: "Lato",
      cssVariable: "--font-lato",
      provider: fontProviders.google(),
      weights: [300, 400, 700],
      styles: ["normal"],
      subsets: ["latin", "latin-ext"],
      fallbacks: ["system-ui", "sans-serif"],
      optimizedFallbacks: true,
    },
  ],

  vite: {
    plugins: [tailwindcss()],
    ssr: { noExternal: [/^@(?:cire|shared)\//] },
  },
});

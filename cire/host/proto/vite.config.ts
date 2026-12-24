import { resolve } from "node:path";

import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

const here = import.meta.dirname;

export default defineConfig({
  root: resolve(here, ".."),
  publicDir: false,
  base: "./",
  define: {
    "import.meta.env.PUBLIC_CIRE_API_URL": JSON.stringify(""),
    "import.meta.env.PUBLIC_CIRE_WEB_URL": JSON.stringify("https://guests.example"),
    "import.meta.env.PUBLIC_MARKETING_URL": JSON.stringify("https://cire.example"),
    "import.meta.env.PUBLIC_OSN_ACCOUNT_URL": JSON.stringify("https://account.example"),
  },
  resolve: { alias: { "@shared/rp-auth/solid": resolve(here, "auth.ts") } },
  plugins: [solid(), tailwindcss()],
  build: {
    outDir: process.env.PROTO_OUT ?? resolve(here, "out"),
    emptyOutDir: true,
    modulePreload: false,
    rollupOptions: {
      input: resolve(here, "index.html"),
      output: {
        format: "iife",
        inlineDynamicImports: true,
        entryFileNames: "app.js",
        assetFileNames: "app.[ext]",
      },
    },
  },
});

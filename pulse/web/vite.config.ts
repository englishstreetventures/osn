import { devPort } from "@shared/dev-urls";
import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  // WARNING: no `ssr` keeps client mode: a server render cannot forward the visitor's session cookie, so every signed-in page would render signed out.
  plugins: [tailwindcss(), solid({ start: true })],
  optimizeDeps: { exclude: ["@ui-sdk/core"] },

  clearScreen: false,
  server: {
    port: devPort(1420),
    strictPort: true,
  },
});

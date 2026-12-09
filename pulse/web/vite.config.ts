import { devPort } from "@shared/dev-urls";
import { solidStart } from "@solidjs/start/config";
import tailwindcss from "@tailwindcss/vite";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [tailwindcss(), solidStart({ ssr: false }), nitro()],

  clearScreen: false,
  server: {
    port: devPort(1420),
    strictPort: true,
  },
});

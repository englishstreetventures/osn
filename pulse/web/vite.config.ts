import { devPort } from "@shared/dev-urls";
import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [tailwindcss(), solid({ start: true })],

  clearScreen: false,
  server: {
    port: devPort(1420),
    strictPort: true,
  },
});

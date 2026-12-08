import { devPort } from "@shared/dev-urls";
import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

// https://vite.dev/config/
export default defineConfig({
  // Start mode with no `ssr` is client mode: the plugin serves a document shell
  // and the app renders in the browser. Pulse stays client-rendered because
  // server rendering needs the issuer session cookie forwarded from the
  // request — `@osn/client`'s `authFetch` silently refreshes from an HttpOnly
  // cookie on `id.musubi.social`, which a server-side fetch does not carry — so
  // every authed page would render signed-out. That forwarding lands
  // separately.
  plugins: [tailwindcss(), solid({ start: true })],

  clearScreen: false,
  // Portless assigns the port and passes it as `PORT`; the literal is the
  // fallback for a devloop without portless (`PORTLESS=0`, or running
  // `dev:app` directly). `strictPort` keeps the old promise that the app
  // fails rather than silently moving to another port.
  server: {
    port: devPort(1420),
    strictPort: true,
  },
});

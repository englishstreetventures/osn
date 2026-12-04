import solidJs from "@astrojs/solid-js";
import { devPort } from "@shared/dev-urls";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, fontProviders } from "astro/config";

import tierHeaders from "./src/lib/tier-headers";

export default defineConfig({
  // Portless assigns the port and passes it as `PORT`; the literal is the
  // fallback for a devloop without portless (`PORTLESS=0`, or running
  // `dev:app` directly), where every Astro app would otherwise fight over the
  // default 4321.
  server: { port: devPort(4322) },

  // Astro 7 changed the default to JSX-style whitespace stripping; pin the
  // Astro 6 behaviour so the upgrade does not change rendered markup.
  compressHTML: true,
  output: "static",
  // `dist` unless the guests-speed timing run (`tools/e2e/src/perf-launcher.ts`)
  // builds and previews its own copy beside it; `astro preview` has no flag
  // for the directory it serves.
  outDir: process.env.CIRE_HOST_OUT_DIR ?? "./dist",
  // Points the CSP in `dist/_headers` at this build's cire-api (and its CSP
  // report collector) — see `src/lib/tier-headers.ts`.
  integrations: [solidJs(), tierHeaders()],

  // Both faces are downloaded at build time and served from our own origin.
  // The portal used to link fonts.googleapis.com, which cost a DNS lookup, a
  // TLS handshake and a render-blocking round trip to a third party before a
  // single word of a signed-in dashboard could paint — and told Google about
  // every host who opened it. Astro's pipeline also emits the preload links and
  // the fallback metrics (`optimizedFallbacks`), so the swap from fallback face
  // to real face doesn't shift the layout.
  fonts: [
    {
      // The portal's whole voice. A tool is read as data — long guest tables,
      // budget columns, RSVP counts — so the UI face is a grotesque with real
      // tabular numerals, not the invite's stationery serif. This is a
      // deliberate split from the guest site (`cire/invites`), which is
      // Cormorant + Lato throughout: the invite is a printed thing, and the
      // portal is the desk it was made on.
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
      // Flair only, and rationed: the wordmark, a wedding's name, an account's
      // initial, and the invite preview. Italics ship because the preview uses them; the portal
      // chrome never does (see the `h1..h4` rule in `styles/global.css`).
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
  },
});

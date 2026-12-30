import { fileURLToPath } from "node:url";

import solidJs from "@astrojs/solid-js";
import { getViteConfig } from "astro/config";
import { experimental_AstroContainer } from "astro/container";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createViteServer } from "vitest/node";

import { stubSolidServerComponents } from "../../src/lib/stub-solid-server-components";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const CODE_IN_LOWER_CASE = "sharma-widget-ab3k9-x7qpm";

type Server = Awaited<ReturnType<typeof createViteServer>>;
type Container = Awaited<ReturnType<typeof experimental_AstroContainer.create>>;

let server: Server;
let container: Container;

beforeAll(async () => {
  const config = await getViteConfig(
    {},
    { root: ROOT, configFile: false, integrations: [solidJs()], logLevel: "error" },
  )({ mode: "development", command: "serve" });
  server = await createViteServer({
    ...config,
    plugins: [...(config.plugins ?? []), stubSolidServerComponents()],
    configFile: false,
    appType: "custom",
    server: { middlewareMode: true, hmr: false, ws: false },
  });
  const solid = await server.ssrLoadModule("@astrojs/solid-js/server.js");
  container = await experimental_AstroContainer.create();
  container.addServerRenderer({ renderer: solid.default });
  container.addClientRenderer({
    name: solid.default.name,
    entrypoint: "@astrojs/solid-js/client.js",
  });
  await loadEveryPage();
}, 120_000);

afterAll(() => server.close());

afterEach(() => {
  vi.unstubAllGlobals();
});

async function open(page: string, address: string): Promise<string> {
  const route = await server.ssrLoadModule(`${ROOT}src/pages/${page}.astro`);
  return container.renderToString(route.default, {
    params: { slug: CODE_IN_LOWER_CASE },
    request: new Request(`https://invite.example.test${address}`),
    partial: false,
  });
}

const bannerCounts = (html: string) => {
  const island = /<astro-island[^>]*component-export="ConsentBanner"[^>]*>/.exec(html)?.[0];
  expect(island).toBeDefined();
  return !/countVisits&quot;:\[0,false\]/.test(island!);
};

const PAGES = [
  ["the invitation by its old address", "[slug]", `/${CODE_IN_LOWER_CASE}`],
  ["the gift list by its old address", "[slug]/registry", `/${CODE_IN_LOWER_CASE}/registry`],
  ["the invitation", "cire/invite", `/cire/invite?slug=${CODE_IN_LOWER_CASE}`],
  ["the gift list", "cire/registry", `/cire/registry?slug=${CODE_IN_LOWER_CASE}`],
  ["the gala invitation", "[slug]", `/${CODE_IN_LOWER_CASE}?frame=gala`],
  ["the atelier invitation", "[slug]", `/${CODE_IN_LOWER_CASE}?frame=atelier`],
] as const;

async function loadEveryPage(): Promise<void> {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 500 })),
  );
  await Promise.all(PAGES.map(([, page, address]) => open(page, address)));
  vi.unstubAllGlobals();
}

const WEDDING = {
  hero: { imageUrl: null, title: "Ana & Ben", subtitle: null },
  story: { eyebrow: null, heading: null, body: null, imageUrl: null },
  heroDisplay: { blur: 0, titleBackdrop: { opacity: 0, blur: 0 } },
};

describe.each(PAGES)(
  "%s, where a lower-case code stands for the wedding's name",
  (_name, page, address) => {
    it.each([
      ["the API does not answer", async () => Promise.reject(new TypeError("fetch failed"))],
      ["the API answers 500", async () => new Response(null, { status: 500 })],
      ["no wedding has that name", async () => new Response(null, { status: 404 })],
    ])("counts nothing, and tells the next page no address, when %s", async (_what, answer) => {
      vi.stubGlobal("fetch", vi.fn(answer));
      const html = await open(page, address);
      expect(bannerCounts(html)).toBe(false);
      expect(html).toContain('<meta name="referrer" content="no-referrer">');
      expect(html).not.toContain("strict-origin-when-cross-origin");
    });

    it("counts, and names itself to the next page, once the wedding is found", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => Response.json(WEDDING)),
      );
      const html = await open(page, address);
      expect(bannerCounts(html)).toBe(true);
      expect(html).toContain('<meta name="referrer" content="strict-origin-when-cross-origin">');
    });
  },
);

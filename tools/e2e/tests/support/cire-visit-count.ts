import type { BrowserContext, Page } from "@playwright/test";

import { expect } from "./fixtures";

const TOKEN_READ = "import.meta.env.PUBLIC_CLOUDFLARE_WEB_ANALYTICS_TOKEN";
const TOKEN = "e2e-stand-in-token";
const POST_DEADLINE_MS = 15_000;

const STAND_IN = `(function () {
  var element = document.currentScript;
  var settings = element && element.getAttribute("data-cf-beacon");
  if (!settings) return;
  window.__cfBeacon = JSON.parse(settings);
  function send(event) {
    fetch("https://cloudflareinsights.com/cdn-cgi/rum", {
      method: "POST",
      keepalive: true,
      mode: "no-cors",
      body: JSON.stringify({ event: event, token: window.__cfBeacon.token }),
    });
  }
  send("load");
  document.addEventListener("visibilitychange", function () {
    if (!window.__e2eHiding) return;
    window.__e2eHides = (window.__e2eHides || 0) + 1;
    if (window.__cfBeacon) send("hide");
  });
})();`;

/** What one context's stand-in for Cloudflare Web Analytics has served and been sent. */
export interface VisitCountLog {
  /** Times the script was fetched. */
  scripts: number;
  /** Each post, as `<event> <token>`. */
  readonly posts: string[];
  /** Waits until `count` posts have arrived. Fails, saying how many did, when they do not. */
  postsReach(count: number): Promise<void>;
  /** Times the guest site's `visit-count.ts` was served holding a token. */
  tokens: number;
}

function visitCountLog(): VisitCountLog & { readonly posted: (post: string) => void } {
  const waiting = new Map<number, ReturnType<typeof Promise.withResolvers<void>>>();
  const posts: string[] = [];
  return {
    scripts: 0,
    tokens: 0,
    posts,
    posted(post) {
      posts.push(post);
      waiting.get(posts.length)?.resolve();
    },
    async postsReach(count) {
      if (posts.length >= count) return;
      const reached = Promise.withResolvers<void>();
      waiting.set(count, reached);
      const deadline = setTimeout(() => {
        reached.reject(
          new Error(
            `the visit count's script sent ${posts.length} of ${count} posts in ${POST_DEADLINE_MS} ms`,
          ),
        );
      }, POST_DEADLINE_MS);
      await reached.promise.finally(() => clearTimeout(deadline));
    },
  };
}

/**
 * Give the guest site a visit-count token in this context, and answer for
 * Cloudflare's script and its collector. The stack runs with no token, so every
 * other context counts nothing. Claims are refused here (see `withCode`).
 * The stand-in posts on hiding only when `hideFromScript` asks for it: a post
 * sent as a page unloads gets past Playwright's routes.
 * Throws when the module does not read the token by the name the release sets.
 */
export async function countVisitsIn(context: BrowserContext): Promise<VisitCountLog> {
  const log = visitCountLog();
  await context.route("**/src/lib/consent/visit-count.ts*", async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    if (!source.includes(TOKEN_READ)) throw new Error(`visit-count.ts does not read ${TOKEN_READ}`);
    log.tokens += 1;
    await route.fulfill({
      response,
      body: source.replaceAll(TOKEN_READ, JSON.stringify(TOKEN)),
    });
  });
  await context.route("https://static.cloudflareinsights.com/**", async (route) => {
    log.scripts += 1;
    await route.fulfill({
      contentType: "text/javascript",
      headers: { "access-control-allow-origin": "*" },
      body: STAND_IN,
    });
  });
  await context.route("https://cloudflareinsights.com/**", async (route) => {
    const sent = route.request().postDataJSON() as { event: string; token: string };
    log.posted(`${sent.event} ${sent.token === TOKEN ? "with the token" : "without it"}`);
    await route.fulfill({ status: 204 });
  });
  await context.route("**/api/claim", (route) => route.fulfill({ status: 401, json: {} }));
  return log;
}

/**
 * `address` with a made-up claim code after it, joined by `separator`. A page
 * that would claim it gets a refusal from `countVisitsIn`, so it uses none of
 * the claims cire-api allows in a minute.
 */
export function withCode(address: string, separator: "?" | "&"): string {
  return `${address}${separator}${new URLSearchParams({ code: "E2E-0000" }).toString()}`;
}

/**
 * Load `url` and wait until the consent banner, which holds the visit count, has
 * hydrated and the token has been served to the page. An invitation has other
 * islands that wait to be scrolled to.
 */
export async function openCounting(page: Page, url: string, log: VisitCountLog): Promise<void> {
  const before = log.tokens;
  await page.goto(url);
  await expect(
    page.locator('astro-island[component-export="ConsentBanner"]:not([ssr])'),
    "the consent banner, which holds the visit count, has not hydrated",
  ).toHaveCount(1, { timeout: 60_000 });
  await expect
    .poll(() => log.tokens, {
      message: "the page has not asked for visit-count.ts, which carries the token",
    })
    .toBeGreaterThan(before);
}

/** Hide the page as a tab switch does, and wait until the script's own handler has run. */
export async function hideFromScript(page: Page): Promise<void> {
  const hides = () => page.evaluate(() => Number(Reflect.get(window, "__e2eHides") ?? 0));
  const before = await hides();
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    Reflect.set(window, "__e2eHiding", true);
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    Reflect.deleteProperty(window, "__e2eHiding");
  });
  await expect
    .poll(hides, { message: "the visit count's script has no handler on the page for it hiding" })
    .toBe(before + 1);
}

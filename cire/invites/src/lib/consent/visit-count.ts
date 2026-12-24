const SCRIPT_URL = "https://static.cloudflareinsights.com/beacon.min.js";
const SETTINGS_ATTRIBUTE = "data-cf-beacon";
const SETTINGS_GLOBAL = "__cfBeacon";

function visitCountScript(): HTMLScriptElement | null {
  return document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT_URL}"]`);
}

/**
 * The site's Cloudflare Web Analytics token, or `undefined` when the build has
 * none: then no script is added and no request is made. Public, and baked in at
 * build time. Only the production release sets it.
 */
export function visitCountToken(): string | undefined {
  return import.meta.env.PUBLIC_CLOUDFLARE_WEB_ANALYTICS_TOKEN?.trim() || undefined;
}

const WEDDING = /^[a-z0-9-]+$/;
const GIFT_RETURN = /^(?:thanks|cancelled)$/;

interface CountedPage {
  readonly path: RegExp;
  readonly parameters: ReadonlyMap<string, RegExp>;
}

const COUNTED_PAGES: readonly CountedPage[] = [
  { path: /^\/(?:privacy|terms)\/?$/, parameters: new Map() },
  { path: /^\/[a-z0-9-]+(?:\/registry)?\/?$/, parameters: new Map() },
  { path: /^\/cire\/invite\/?$/, parameters: new Map([["slug", WEDDING]]) },
  {
    path: /^\/cire\/registry\/?$/,
    parameters: new Map([
      ["slug", WEDDING],
      ["gift", GIFT_RETURN],
    ]),
  },
];

function isPublicPageAddress(url: URL): boolean {
  if (url.origin !== window.location.origin) return false;
  if (url.username !== "" || url.password !== "" || url.hash !== "") return false;
  const names = [...url.searchParams.keys()];
  if (new Set(names).size !== names.length) return false;
  return COUNTED_PAGES.some(
    ({ path, parameters }) =>
      path.test(url.pathname) &&
      [...url.searchParams].every(([name, value]) => parameters.get(name)?.test(value) === true),
  );
}

function isBareOriginElsewhere(url: URL): boolean {
  if (url.origin === window.location.origin) return false;
  return url.pathname.length <= 1 && url.search === "" && url.hash === "";
}

function parseAddress(address: string): URL | null {
  try {
    return new URL(address);
  } catch {
    return null;
  }
}

function isPublicEntry(entry: { readonly url: string | null }): boolean {
  const url = entry.url === null ? null : parseAddress(entry.url);
  return url !== null && isPublicPageAddress(url);
}

function tabHistoryIsPublic(): boolean {
  if (typeof navigation === "undefined") return true;
  const from = navigation.activation?.from;
  return navigation.entries().every(isPublicEntry) && (!from || isPublicEntry(from));
}

/**
 * May a third party's script run in this page view, given the addresses it
 * could read? An invitation link can carry the household's claim code, and
 * code in the page can read the address now showing, the one the page was
 * opened at, the one the guest came from, and, where the browser has the
 * Navigation API, every page of this site in the tab's history. All of them are
 * checked. An invitation takes the code out of its address, and so out of the
 * tab's history, but not out of the address the browser says it was opened at:
 * that page is not counted, and the next one can be. A page that leaves the code
 * where it is, such as a legal page, stops the count for every page reached from
 * it in that tab. What the guest types into the page is not an address, and this
 * does not cover it.
 *
 * An allowlist of whole addresses, not a ban on `code`, so neither a new secret
 * nor a mangled link gets through: the path must be one of the site's own page
 * shapes; a parameter must be one that page takes, given once, with a value it
 * can hold; and there must be no fragment, since no page here writes one. An
 * address that misses only means the visit is not counted.
 *
 * A claim code in lower case has the shape of a wedding's slug, which no
 * address check can tell apart. A page shell that did not find the wedding
 * therefore passes `countVisits={false}` to the banner.
 *
 * A referrer on this site meets the same rule. One on another site must be a
 * bare origin, which is what browsers send unless that site asks for more. A
 * browser that does not say how the page was opened refuses too, and so does a
 * history entry whose address the browser holds back.
 */
export function pageMayBeCounted(): boolean {
  const [opened] = performance.getEntriesByType("navigation");
  if (!opened || !tabHistoryIsPublic()) return false;
  const addresses = [parseAddress(opened.name), parseAddress(window.location.href)];
  if (!addresses.every((url) => url !== null && isPublicPageAddress(url))) return false;
  if (document.referrer === "") return true;
  const from = parseAddress(document.referrer);
  return from !== null && (isPublicPageAddress(from) || isBareOriginElsewhere(from));
}

/**
 * Add Cloudflare's visit-counting script to the page, once per page. Call it
 * only under a `ConsentGate` for `visits`, and only where
 * {@link pageMayBeCounted}.
 *
 * A page whose count was stopped is not counted a second time when the guest
 * switches counting on again: the next page is.
 *
 * `spa: false` turns off the script's hooks on the History API. No subresource
 * integrity hash: Cloudflare changes the file in place, and a hash would stop
 * the count at the next change.
 */
export function startVisitCount(token: string): void {
  if (visitCountScript()) return;
  const script = document.createElement("script");
  script.setAttribute(SETTINGS_ATTRIBUTE, JSON.stringify({ token, spa: false }));
  script.async = true;
  script.crossOrigin = "anonymous";
  script.referrerPolicy = "no-referrer";
  script.src = SCRIPT_URL;
  document.head.append(script);
}

/**
 * Stop a script that is already in the page. Cloudflare's script reads its
 * token from its own element as it starts, and does nothing without one; once
 * running, it sends only while its settings are on `window`. Taking both away
 * covers a script still downloading and one already running.
 *
 * Safe to call when nothing was started.
 */
export function stopVisitCount(): void {
  visitCountScript()?.removeAttribute(SETTINGS_ATTRIBUTE);
  Reflect.deleteProperty(window, SETTINGS_GLOBAL);
}

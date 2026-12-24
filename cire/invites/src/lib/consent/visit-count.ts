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

/**
 * May a third party's script run in this page view, given the addresses it
 * could read? An invitation link can carry the household's claim code, and
 * code in the page can read three addresses: the one now showing, the one the
 * page was opened at, and the one the guest came from. Taking the code out of
 * the address bar changes only the first, so all three are checked, and a page
 * opened with a code is not counted at all.
 *
 * An allowlist of whole addresses, not a ban on `code`, so neither a new secret
 * nor a mangled link gets through: the path must be one of the site's own page
 * shapes; a parameter must be one that page takes, given once, with a value it
 * can hold; and there must be no fragment, since no page here writes one. An
 * address that misses only means the visit is not counted.
 *
 * A referrer on this site meets the same rule. One on another site must be a
 * bare origin, which is what browsers send unless that site asks for more. A
 * browser that does not say how the page was opened refuses too.
 */
export function pageMayBeCounted(): boolean {
  const [opened] = performance.getEntriesByType("navigation");
  if (!opened) return false;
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

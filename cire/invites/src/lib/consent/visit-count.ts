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

/**
 * Add Cloudflare's visit-counting script to the page, once per page. Call it
 * only under a `ConsentGate` for `visits`.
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

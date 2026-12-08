// All cire/api calls go through useAuth().authFetch so the cire session
// cookie rides along on every request. Components call useAuth() directly
// (they all render under the single AuthProvider root in OrganiserApp)
// rather than importing a fetch singleton — authFetch lives in the
// AuthProvider context.
import { CIRE_API_URL } from "./osn";

export const apiUrl = (path: string) => `${CIRE_API_URL}${path}`;

/**
 * The organiser API path for one wedding, with `rest` appended as written.
 *
 * The id is percent-encoded, so a `/`, `?` or `#` in it stays inside its path
 * segment rather than starting a new one. Encoding leaves `.` and `..` as they
 * are, and the URL parser resolves those as dot segments, so they are refused
 * where an id is read from a URL (`isDotSegment` in `dashboard-route.ts`, used
 * there and in `upgrade-return.ts`). This stays a pure string builder so a
 * call during render can never throw.
 */
export const weddingPath = (weddingId: string, rest = "") =>
  `/api/organiser/weddings/${encodeURIComponent(weddingId)}${rest}`;

/**
 * The tag as an error NAME at the head of the printout — bare, or behind an
 * optional `(FiberFailure)` prefix, which the pattern accepts. Anchored, not a
 * substring scan:
 * errors reaching this predicate include `EnquiryApiError`, whose message is
 * the server's `error` code verbatim, so an unanchored match would let a
 * server-supplied string decide to sign the organiser out.
 */
const FIBER_FAILURE_PRINTOUT = /^(?:\(FiberFailure\)\s*)?AuthExpiredError\b/;

/**
 * `authFetch` rejects with `AuthExpiredError` (from `@shared/rp-auth`) when
 * cire/api answers 401 — the session cookie is gone or expired. The check reads
 * the error's `_tag` first, then its printout, anchored at the head.
 * Callers should redirect to sign-in when this returns true.
 */
export function isAuthExpired(err: unknown): boolean {
  if (typeof err === "object" && err !== null && "_tag" in err) {
    if ((err as { _tag: unknown })._tag === "AuthExpiredError") return true;
  }
  // `String(x)` throws on a null-prototype object (no `toString` to reach).
  // This runs inside `catch` blocks, so a throw here would swap a recoverable
  // expiry for an unhandled rejection.
  try {
    return FIBER_FAILURE_PRINTOUT.test(String(err));
  } catch {
    return false;
  }
}

/**
 * The login page's path with any trailing slashes. Start-anchored, so a run of
 * slashes elsewhere in a crafted address is read once, not once per slash; and
 * free of a quoted `/login`, so the bundle names the page only as it is linked.
 */
const LOGIN_PAGE = /^\/login\/*$/;

/**
 * Bounce to the login page on an expired session, remembering where the user
 * was so the post-login resume can send them back instead of always dumping
 * them on the dashboard. Only the same-origin path+query+hash is carried (as a
 * `returnTo` param) — never an absolute URL — so this can never become an open
 * redirect. The login page itself is never remembered (it would just loop),
 * at `/login/`, where it is served, or `/login`, which the dev server answers
 * too. It is linked as `/login/`: the asset server redirects `/login` there.
 */
export function redirectToLogin(): void {
  if (signingOut) {
    window.location.href = "/login/";
    return;
  }
  const here = window.location.pathname + window.location.search + window.location.hash;
  const target = LOGIN_PAGE.test(window.location.pathname)
    ? "/login/"
    : `/login/?returnTo=${encodeURIComponent(here)}`;
  window.location.href = target;
}

/** Set from the moment a sign-out starts: see {@link signOutToLogin}. */
let signingOut = false;

/**
 * Sign out, then the login page with nothing to resume, so the next person to
 * sign in on this device does not land on the last one's page. Signing out
 * clears the session before the request returns, which sets off the app's
 * own expired-session redirect; while a sign-out runs, that redirect carries
 * nothing either.
 */
export async function signOutToLogin(logout: () => Promise<void>): Promise<void> {
  signingOut = true;
  try {
    await logout();
  } finally {
    window.location.href = "/login/";
  }
}

/**
 * Leave the app for an external URL.
 *
 * A one-line wrapper, and it earns its place for the same reason
 * `redirectToLogin` lives here: navigation is this module's job, so a component
 * that hands off to a payment provider has one seam to name rather than
 * reaching for `window.location` itself. It is also the only form a test can
 * observe — overriding `window.location` wholesale is what hangs happy-dom.
 */
export function navigateTo(url: string): void {
  // Scheme-checked before assignment. Assigning a `javascript:` URL to
  // `location.href` from same-origin script EXECUTES it in this origin, so an
  // unchecked version is a script-execution sink whose safety depends on every
  // present and future caller having sanitised its input. Today the only caller
  // passes a Stripe Checkout URL that our API validated as `typeof === "string"`
  // and nothing more. Refusing here makes the function safe by construction
  // instead.
  let parsed: URL;
  try {
    // Parsed with NO base, so a relative string is refused rather than
    // resolved against the current page. This function exists to LEAVE the app
    // for a payment provider; anything that is not an absolute URL is not that,
    // and silently navigating somewhere same-origin would hide the mistake.
    parsed = new URL(url);
  } catch {
    return;
  }
  // `http:` stays admissible for local dev, where the portal is not on HTTPS.
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return;
  window.location.href = parsed.href;
}

/**
 * `Promise.all` for calls whose rejections are not equally important.
 *
 * `Promise.all` adopts whichever rejection settles FIRST, and that is decided
 * by timing rather than by what the caller needs to hear about. Every caller
 * here loads several slices at once and handles exactly one failure specially:
 * an expired session, which must reach `redirectToLogin()` rather than a
 * "couldn't load" banner the organiser can do nothing about. If any other
 * slice rejects a tick earlier — because a generation-discarded load left it
 * unusable, say — `Promise.all` hands that reason to the catch, `isAuthExpired`
 * returns false, and the redirect is silently lost.
 *
 * This settles all of them and rethrows an expired session in preference to
 * anything else, so the reason is chosen by severity. With no auth failure
 * among them it behaves exactly as `Promise.all` does: the first rejection,
 * or the resolved values in order.
 */
export async function allAuthFirst<T extends readonly Promise<unknown>[]>(
  promises: readonly [...T],
): Promise<{ -readonly [K in keyof T]: Awaited<T[K]> }> {
  const results = await Promise.allSettled(promises);
  // An expired session wins over any other reason; failing that, the first
  // rejection, which is what `Promise.all` would have thrown anyway.
  let chosen: { readonly reason: unknown } | undefined;
  for (const result of results) {
    if (result.status !== "rejected") continue;
    if (isAuthExpired(result.reason)) {
      chosen = result;
      break;
    }
    chosen ??= result;
  }
  if (chosen) throw chosen.reason;
  // Nothing rejected, so every promise is already settled and this resolves on
  // the next tick with the values in order. Deferring to `Promise.all` here
  // rather than collecting them by hand is what lets the return type be its
  // type: no assertion, and no chance of the two drifting apart.
  return Promise.all(promises);
}

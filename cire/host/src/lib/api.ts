import { addressToResume } from "./entry-state";
import { CIRE_API_URL } from "./osn";
import { forgetRemoval } from "./removal-storage";
import { settlePendingDeletes } from "./undo-delete";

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
  try {
    return FIBER_FAILURE_PRINTOUT.test(String(err));
  } catch {
    return false;
  }
}

/** The `fetch` the auth context hands out: a request that carries the session. */
export type AuthFetch = (input: string, init?: RequestInit) => Promise<Response>;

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
  const target = LOGIN_PAGE.test(window.location.pathname)
    ? "/login/"
    : `/login/?returnTo=${encodeURIComponent(addressToResume())}`;
  window.location.href = target;
}

let signingOut = false;

/**
 * Throws away what this tab keeps of the person who was signed in, for the
 * next one to use it: the answers and the code of a removal, and the address
 * they were at, which {@link redirectToLogin} carries no more. For a sign-out,
 * here or in another tab, and for a session that is someone else's by now.
 */
export function forgetPerson(): void {
  signingOut = true;
  forgetRemoval();
}

const DELETE_WAIT_MS = 3000;

/**
 * Sign out, then the login page with nothing to resume, so the next person to
 * sign in on this device does not land on the last one's page. Signing out
 * clears the session before the request returns, which sets off the app's
 * own expired-session redirect; while a sign-out runs, that redirect carries
 * nothing either. A delete still waiting on its undo toast goes first, while
 * the session it needs is there, and is waited for {@link DELETE_WAIT_MS} at
 * the longest. A page closed during that wait signs out as it goes.
 */
export async function signOutToLogin(logout: () => Promise<void>): Promise<void> {
  forgetPerson();
  let ended: Promise<void> | undefined;
  const end = () => (ended ??= logout());
  window.addEventListener("pagehide", end, { once: true });
  await settlePendingDeletes(DELETE_WAIT_MS);
  window.removeEventListener("pagehide", end);
  try {
    await end();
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
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }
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
  return Promise.all(promises);
}

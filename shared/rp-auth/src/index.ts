import { epochMilliseconds } from "@shared/temporal/now";

/** What `GET {basePath}/session` reports about the signed-in user. */
export interface RpSession {
  /** The real OSN profile id (`usr_*`) — what the app's own rows are keyed on. */
  osnProfileId: string;
  email: string | null;
  handle: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  /** ISO 8601. The cookie dies at the same moment. */
  expiresAt: string;
}

export interface RpAuthConfig {
  /** Origin of the app's own API, e.g. `https://api.cireweddings.com`. */
  apiBase: string;
  /** Where the auth routes are mounted on that API. */
  basePath?: string;
  /** Test seam: injectable `fetch`. */
  fetch?: typeof fetch;
}

/**
 * Thrown by `authFetch` when the API answers 401.
 *
 * The `_tag` is load-bearing: callers match on it to decide "bounce to
 * sign-in" versus "show an error". A 401 means the session cookie is gone or
 * elapsed. An authenticated caller who simply lacks permission must get 403
 * from the API — answering 401 there would log them out mid-task.
 */
export class AuthExpiredError extends Error {
  readonly _tag = "AuthExpiredError";

  constructor(message = "Your session has expired. Sign in again.") {
    super(message);
    this.name = "AuthExpiredError";
  }
}

/** True when `err` is (or stringifies as) an `AuthExpiredError`. */
export function isAuthExpired(err: unknown): boolean {
  if (err instanceof AuthExpiredError) return true;
  if (typeof err === "object" && err !== null && "_tag" in err) {
    return (err as { _tag: unknown })._tag === "AuthExpiredError";
  }
  return false;
}

const DEFAULT_BASE_PATH = "/api/auth";

const authBase = (config: RpAuthConfig): string =>
  `${config.apiBase.replace(/\/+$/, "")}${config.basePath ?? DEFAULT_BASE_PATH}`;

const doFetch = (config: RpAuthConfig): typeof fetch => config.fetch ?? fetch;

export interface SignInOptions {
  /**
   * `create` asks the issuer to lead with the sign-up screen rather than the
   * sign-in one — "Initiating User Registration via OpenID Connect 1.0".
   * `select_account` asks it to show a signed-in person which account that is,
   * with a way to use another, even when consent is on file — so a sign-in on a
   * shared browser never comes back silently as the last person to use it.
   * Someone signed out picks the account by signing in.
   * Only these two are passed through; the API drops anything else, so an
   * app cannot smuggle `none` (silent authentication) through this seam.
   */
  prompt?: "create" | "select_account";
}

/**
 * Where to send the browser to sign in. `returnTo` is an absolute URL the API
 * re-validates against its own CORS allowlist, so an attacker-supplied value
 * cannot turn this into an open redirect.
 */
export function signInUrl(
  config: RpAuthConfig,
  returnTo: string,
  options: SignInOptions = {},
): string {
  const url = new URL(`${authBase(config)}/oidc/start`);
  url.searchParams.set("return_to", returnTo);
  if (options.prompt) url.searchParams.set("prompt", options.prompt);
  return url.toString();
}

/**
 * Leave for the issuer. A full-page navigation, not `fetch` — the OIDC legs
 * are top-level navigations by design, and `window.open` would land the
 * session cookie in a popup the app cannot see.
 */
export function startSignIn(
  config: RpAuthConfig,
  returnTo?: string,
  options: SignInOptions = {},
): void {
  if (wantsAccountSelection()) keep(tabStorage(), ANSWERING_KEY, "1");
  window.location.assign(signInUrl(config, returnTo ?? window.location.href, options));
}

/**
 * The same journey, opened on the sign-up screen. Someone with no OSN account
 * still ends up signed in to this app at the end of it, so there is one flow
 * here, not two — only the first screen differs.
 */
export function startCreateAccount(config: RpAuthConfig, returnTo?: string): void {
  startSignIn(config, returnTo, { prompt: "create" });
}

/** Why a session probe could not determine whether the visitor is signed in. */
export type SessionFailureReason = "network" | "server" | "rate_limited";

/** Result of probing `GET {basePath}/session`. */
export type SessionProbe =
  | { readonly status: "signed_in"; readonly session: RpSession }
  | { readonly status: "signed_out" }
  | { readonly status: "unavailable"; readonly reason: SessionFailureReason };

const SELECT_ACCOUNT_KEY = "rp-auth.select-account";

const SIGNED_OUT_KEY = "rp-auth.signed-out-at";

const ANSWERING_KEY = "rp-auth.selecting-account";

const expiredListeners = new WeakMap<RpAuthConfig, Set<() => void>>();

/**
 * Subscribe to 401 expiry events raised by any `authFetch` created with the
 * same `config` object. Returns an unsubscribe function.
 */
export function onAuthExpired(config: RpAuthConfig, listener: () => void): () => void {
  let set = expiredListeners.get(config);
  if (!set) {
    set = new Set();
    expiredListeners.set(config, set);
  }
  set.add(listener);
  return () => {
    set.delete(listener);
  };
}

function notifyAuthExpired(config: RpAuthConfig): void {
  const set = expiredListeners.get(config);
  if (!set) return;
  for (const listener of set) {
    try {
      listener();
    } catch {}
  }
}

function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Whether this browser signed out of the app since it last had a live session.
 * Kept in `localStorage`, so a tab opened after the sign-out asks which
 * account to use too, not only the tab that signed out.
 */
export function wantsAccountSelection(): boolean {
  try {
    return browserStorage()?.getItem(SELECT_ACCOUNT_KEY) === "1";
  } catch {
    return false;
  }
}

/** Clears the post-sign-out account-selection flag for this browser. */
export function clearAccountSelection(): void {
  try {
    browserStorage()?.removeItem(SELECT_ACCOUNT_KEY);
    tabStorage()?.removeItem(ANSWERING_KEY);
  } catch {}
}

function keep(storage: Pick<Storage, "setItem"> | null, key: string, value: string): void {
  try {
    storage?.setItem(key, value);
  } catch {}
}

/**
 * Calls `listener` when another tab of this browser signs out, once the server
 * has confirmed it. The tab that signed out never hears of itself, and neither
 * does one where storage is blocked. Answers with what stops it.
 */
export function onSignedOutElsewhere(listener: () => void): () => void {
  const heard = (event: StorageEvent) => {
    if (event.key === SIGNED_OUT_KEY && event.newValue !== null) listener();
  };
  window.addEventListener("storage", heard);
  return () => window.removeEventListener("storage", heard);
}

/**
 * Probes `GET {basePath}/session`, distinguishing a genuine signed-out answer
 * (`401` or `{ signedIn: false }`) from a transient network, rate-limit, or
 * server outage so protected routes can offer retry instead of bouncing to
 * sign-in and dropping unsaved work.
 *
 * A live session clears the account-selection flag in the tab that signed in
 * since, when the flag was there as the probe was sent: one set while it was
 * out belongs to a later sign-out, and any other tab may only be seeing the
 * session that a sign-out on its way is about to end.
 */
export async function probeSession(config: RpAuthConfig): Promise<SessionProbe> {
  const asksForAccount = wantsAccountSelection() && Boolean(tabStorage()?.getItem(ANSWERING_KEY));
  let res: Response;
  try {
    res = await doFetch(config)(`${authBase(config)}/session`, {
      credentials: "include",
      headers: { accept: "application/json" },
    });
  } catch {
    return { status: "unavailable", reason: "network" };
  }
  if (res.status === 401) return { status: "signed_out" };
  if (res.status === 429) return { status: "unavailable", reason: "rate_limited" };
  if (!res.ok) return { status: "unavailable", reason: "server" };

  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return { status: "unavailable", reason: "server" };
  }
  if (typeof body !== "object" || body === null) {
    return { status: "unavailable", reason: "server" };
  }

  const payload = body as Partial<RpSession> & { signedIn?: unknown };
  if (payload.signedIn === false) return { status: "signed_out" };
  if (payload.signedIn !== true) return { status: "unavailable", reason: "server" };
  if (typeof payload.osnProfileId !== "string" || typeof payload.expiresAt !== "string") {
    return { status: "unavailable", reason: "server" };
  }

  if (asksForAccount) clearAccountSelection();
  return {
    status: "signed_in",
    session: {
      osnProfileId: payload.osnProfileId,
      email: payload.email ?? null,
      handle: payload.handle ?? null,
      displayName: payload.displayName ?? null,
      avatarUrl: payload.avatarUrl ?? null,
      expiresAt: payload.expiresAt,
    },
  };
}

/**
 * Who is signed in, or `null`. A signed-out visitor is not an error, so this
 * resolves `null` rather than throwing — including when the API is
 * unreachable, which public callers treat the same way: show the sign-in button.
 */
export async function fetchSession(config: RpAuthConfig): Promise<RpSession | null> {
  const result = await probeSession(config);
  return result.status === "signed_in" ? result.session : null;
}

export interface ResumeSessionOptions {
  /** Where a signed-in visitor belongs. Defaults to the site root. */
  home?: string;
  /**
   * Test seam. Defaults to `sessionStorage` — per-tab, and dies with the tab,
   * which is the right lifetime for a guard about a single navigation. Pass
   * `null` to run without a guard.
   */
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  /**
   * Test seam. Defaults to `location.replace`, so the sign-in page leaves no
   * history entry: `Back` from the app would otherwise land on a page that
   * bounces forward again.
   */
  navigate?: (url: string) => void;
}

const RESUME_GUARD_KEY = "rp-auth.resumed-at";

const RESUME_COOLDOWN_MS = 5_000;

function tabStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Carry a visitor who is already signed in through to the app, instead of
 * asking them for a session they have got.
 *
 * This is deliberately not the old "redirect to the issuer on mount". It asks
 * *this* app's own API over a first-party cookie, so it is a question the
 * browser will actually answer; and it runs behind the rendered page, so a
 * signed-out visitor — the usual visitor here — waits for nothing and is never
 * navigated away unasked.
 *
 * It cannot see a session at the issuer. That cookie is `SameSite=Lax`, so no
 * background request from a relying party's origin will ever carry it; asking
 * needs a top-level redirect, which is the thing this replaces.
 *
 * Resolves `true` when it navigated.
 */
export async function resumeSession(
  config: RpAuthConfig,
  options: ResumeSessionOptions = {},
): Promise<boolean> {
  const store = options.storage === undefined ? tabStorage() : options.storage;
  const session = await fetchSession(config);
  if (!session) {
    store?.removeItem(RESUME_GUARD_KEY);
    return false;
  }

  const last = Number(store?.getItem(RESUME_GUARD_KEY) ?? 0);
  const now = epochMilliseconds();
  if (Number.isFinite(last) && now - last < RESUME_COOLDOWN_MS) return false;
  store?.setItem(RESUME_GUARD_KEY, String(now));

  const target = options.home ?? new URL("/", window.location.origin).toString();
  (options.navigate ?? ((url: string) => window.location.replace(url)))(target);
  return true;
}

export interface SignOutOptions {
  /** Drop every session for this profile, not just this browser's. */
  allDevices?: boolean;
}

/**
 * Drop the session. Idempotent and never throws — a sign-out that fails on
 * the network still has to leave the UI signed out, and most callers have no
 * useful recovery. Resolves true when the server confirmed it (a 2xx), false
 * on a network failure or any other status, for a caller that must not show
 * a signed-out state the server does not share. The browser's other tabs hear
 * of it then too ({@link onSignedOutElsewhere}), and not of one that failed:
 * their session still lives. The request outlives the page.
 */
export async function signOut(
  config: RpAuthConfig,
  options: SignOutOptions = {},
): Promise<boolean> {
  keep(browserStorage(), SELECT_ACCOUNT_KEY, "1");
  const url = `${authBase(config)}/signout${options.allDevices ? "?all=1" : ""}`;
  try {
    const res = await doFetch(config)(url, {
      method: "POST",
      credentials: "include",
      keepalive: true,
    });
    if (res.ok) keep(browserStorage(), SIGNED_OUT_KEY, String(epochMilliseconds()));
    return res.ok;
  } catch {
    return false;
  }
}

export type AuthFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/**
 * `fetch` that carries the session cookie and turns a 401 into
 * `AuthExpiredError`.
 *
 * `credentials: "include"` is forced rather than defaulted — the API is on a
 * different host from the app in every deployed tier, and the browser omits
 * cookies cross-origin without it.
 *
 * The transport is resolved per call, not captured here: apps build their
 * `authFetch` once at module load, and anything that replaces `globalThis.fetch`
 * afterwards — instrumentation, a test double — must still be seen.
 */
export function createAuthFetch(config: RpAuthConfig): AuthFetch {
  return async (input, init) => {
    const res = await doFetch(config)(input, { ...init, credentials: "include" });
    if (res.status === 401) {
      notifyAuthExpired(config);
      throw new AuthExpiredError();
    }
    return res;
  };
}

/**
 * The failure marker the API appends to `return_to` when sign-in did not
 * happen (`sign_in_declined`, `sign_in_failed`, `sign_in_unavailable`). Read
 * once on page load.
 */
export function readAuthError(search: string = window.location.search): string | null {
  return new URLSearchParams(search).get("auth_error");
}

/**
 * Strip `auth_error` from the address bar so a reload does not re-show the
 * message. Replaces rather than pushes: the failed attempt is not a step the
 * back button should return to.
 */
export function clearAuthError(): void {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("auth_error")) return;
  url.searchParams.delete("auth_error");
  window.history.replaceState(null, "", url.toString());
}

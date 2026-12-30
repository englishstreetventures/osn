import type { SigningAlgorithm } from "@shared/crypto/jwk";
import { timingSafeEqualString } from "@shared/crypto/timing-safe";
import { generateToken, sha256Base64Url } from "@shared/crypto/tokens";
import { Temporal } from "@shared/temporal";

import { verifyIdToken } from "./verify-id-token";

const SCOPE = "openid profile email";

const TX_TTL_SECONDS = 10 * 60;

/**
 * Who the ID token says signed in. A relying party hangs its own session on
 * this — `osnProfileId` is the only field its rows may be keyed on.
 */
export interface OsnIdentity {
  /** The real `usr_*` profile id, from the first-party `osn_profile_id` claim. */
  osnProfileId: string;
  /** The pairwise `sub`. Kept for audit; never a foreign key. */
  osnSub: string;
  /** The account's address, or null when the token has none its issuer says is proven. */
  email: string | null;
  handle: string | null;
  displayName: string | null;
  avatarUrl: string | null;
}

/**
 * The one call shape the back-channel token exchange makes. Deliberately
 * narrower than `typeof fetch`, which under bun-types also carries
 * `fetch.preconnect` — a test stub is a plain function and could never satisfy
 * that. The real global `fetch` still slots in.
 */
export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface OidcConfig {
  /** Issuer origin, e.g. `https://id.musubi.social`. No trailing slash. */
  issuer: string;
  /** JWKS endpoint of that issuer (ID-token signature verification). */
  jwksUrl: string;
  clientId: string;
  clientSecret: string;
  /** The ONE registered redirect URI. Must match byte-for-byte at both legs. */
  redirectUri: string;
  /** Origins a `return_to` may point at — the same allowlist CORS echoes. */
  allowedReturnOrigins: readonly string[];
  /**
   * HKDF `info` string for the transaction-cookie MAC key — **distinct per
   * product** (`cire-oidc-tx-hmac-v1`, `pulse-oidc-tx-hmac-v1`, …). Required
   * rather than defaulted: two products that shared a client secret would
   * otherwise silently share a MAC key, and one's transaction cookie would
   * verify at the other. Changing it invalidates only in-flight transactions,
   * which live ten minutes.
   */
  txHmacInfo: string;
  /** Allowed JWS algorithms for ID-token verification. Defaults to `["ES256"]`. */
  algorithms?: readonly SigningAlgorithm[];
  /** Test seam: skip the JWKS fetch and verify with this key. */
  _testKey?: CryptoKey;
  /** Test seam: injectable `fetch` for the back-channel token exchange. */
  _fetch?: FetchLike;
}

/** What `/start` hands the route: where to send the browser, and what to remember. */
export interface OidcStart {
  authorizeUrl: string;
  /** Opaque cookie value — `<b64url payload>.<b64url HMAC>`, Set-Cookie safe. */
  tx: string;
  txMaxAgeSeconds: number;
}

export type OidcFailureReason =
  | "bad_request"
  | "state_mismatch"
  | "exchange_failed"
  | "token_invalid";

export type OidcComplete =
  | { ok: true; identity: OsnIdentity; returnTo: string }
  | { ok: false; reason: OidcFailureReason; returnTo: string | null };

interface TxState {
  /**
   * Schema version, raised for a shape the last release must not read. An
   * optional field that release can ignore, like `a`, does not raise it.
   */
  v: 1;
  /** CSRF binding: echoed by the issuer as `state`, matched against the cookie. */
  s: string;
  /** Replay binding: must come back inside the ID token. */
  n: string;
  /** PKCE code verifier. */
  cv: string;
  /** Where to send the browser once the session cookie is set. */
  r: string;
  /** Absolute expiry, ms since epoch. */
  x: number;
  /**
   * The earliest `auth_time` this sign-in takes, seconds since epoch: its start
   * less the `max_age` it asked for. Absent when it asked for none.
   */
  a?: number;
}

const bytesToB64url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const b64urlToBytes = (raw: string): Uint8Array =>
  Uint8Array.from(atob(raw.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function deriveTxHmacKey(secret: string, info: string): Promise<CryptoKey> {
  const ikm = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    "HKDF",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(0),
      info: new TextEncoder().encode(info),
    },
    ikm,
    { name: "HMAC", hash: "SHA-256", length: 256 },
    false,
    ["sign"],
  );
}

async function txMac(payload: string, secret: string, info: string): Promise<string> {
  const key = await deriveTxHmacKey(secret, info);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return bytesToB64url(new Uint8Array(sig));
}

export const encodeTx = async (state: TxState, secret: string, info: string): Promise<string> => {
  const payload = bytesToB64url(new TextEncoder().encode(JSON.stringify(state)));
  const mac = await txMac(payload, secret, info);
  return `${payload}.${mac}`;
};

export const decodeTx = async (
  raw: string,
  secret: string,
  info: string,
): Promise<TxState | null> => {
  const dot = raw.indexOf(".");
  if (dot <= 0 || dot === raw.length - 1) return null;
  const payload = raw.slice(0, dot);
  const presentedMac = raw.slice(dot + 1);

  let expectedMac: string;
  try {
    expectedMac = await txMac(payload, secret, info);
  } catch {
    return null;
  }
  if (!timingSafeEqualString(expectedMac, presentedMac)) return null;

  try {
    const json = new TextDecoder().decode(b64urlToBytes(payload));
    const parsed: unknown = JSON.parse(json);
    if (typeof parsed !== "object" || parsed === null) return null;
    const tx = parsed as Partial<TxState>;
    if (tx.v !== 1) return null;
    if (
      typeof tx.s !== "string" ||
      typeof tx.n !== "string" ||
      typeof tx.cv !== "string" ||
      typeof tx.r !== "string" ||
      typeof tx.x !== "number" ||
      (tx.a !== undefined && typeof tx.a !== "number")
    ) {
      return null;
    }
    const state: TxState = { v: 1, s: tx.s, n: tx.n, cv: tx.cv, r: tx.r, x: tx.x };
    if (tx.a !== undefined) state.a = tx.a;
    return state;
  } catch {
    return null;
  }
};

/**
 * Open-redirect guard. A `return_to` is only honoured when its ORIGIN is one we
 * already trust enough to echo in `Access-Control-Allow-Origin`. Checked on the
 * way in (so a bad link fails fast) AND on the way out — the MAC proves the
 * cookie is ours, not that the allowlist still holds, and an origin dropped
 * from the allowlist mid-transaction must stop being a destination.
 */
export function isAllowedReturnTo(returnTo: string, allowed: readonly string[]): boolean {
  let url: URL;
  try {
    url = new URL(returnTo);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  return allowed.some((origin) => {
    try {
      return new URL(origin).origin === url.origin;
    } catch {
      return false;
    }
  });
}

export interface BeginLoginOptions {
  /**
   * Passed through as the `prompt` parameter. Two values only:
   *  - `create` — "Initiating User Registration via OpenID Connect 1.0", which
   *    asks the issuer to lead with its sign-up screen;
   *  - `select_account` — the issuer shows a signed-in person which account
   *    that is and offers another, even when consent is on file, so a sign-in
   *    never comes back silently as whoever last used the browser. Someone
   *    signed out picks the account by signing in.
   * The caller allowlists the value before it reaches here; nothing else, and
   * `none` in particular, may cross this seam from a query string.
   */
  prompt?: "create" | "select_account";
  /**
   * The oldest sign-in to take, in seconds, sent as `max_age`: the issuer asks
   * someone whose sign-in is older to sign in again, and {@link completeLogin}
   * refuses an ID token whose `auth_time` is older or missing. The caller sets
   * it in code, never from a query string.
   */
  maxAge?: number;
}

/**
 * Leg 1: mint PKCE + CSRF material, remember it in a cookie, and build the
 * `/authorize` URL. Returns `null` when `returnTo` is not an allowed origin —
 * the caller answers 400 rather than redirecting anywhere.
 */
export async function beginLogin(
  config: OidcConfig,
  returnTo: string,
  options: BeginLoginOptions = {},
): Promise<OidcStart | null> {
  if (!isAllowedReturnTo(returnTo, config.allowedReturnOrigins)) return null;

  const state = generateToken();
  const nonce = generateToken();
  const codeVerifier = generateToken();
  const codeChallenge = await sha256Base64Url(codeVerifier);

  const authorizeUrl = new URL("/authorize", config.issuer);
  authorizeUrl.searchParams.set("client_id", config.clientId);
  authorizeUrl.searchParams.set("redirect_uri", config.redirectUri);
  authorizeUrl.searchParams.set("response_type", "code");
  authorizeUrl.searchParams.set("scope", SCOPE);
  authorizeUrl.searchParams.set("state", state);
  authorizeUrl.searchParams.set("nonce", nonce);
  authorizeUrl.searchParams.set("code_challenge", codeChallenge);
  authorizeUrl.searchParams.set("code_challenge_method", "S256");
  if (options.prompt) authorizeUrl.searchParams.set("prompt", options.prompt);

  const startedMs = Temporal.Now.instant().epochMilliseconds;
  const tx: TxState = {
    v: 1,
    s: state,
    n: nonce,
    cv: codeVerifier,
    r: returnTo,
    x: startedMs + TX_TTL_SECONDS * 1000,
  };
  if (options.maxAge !== undefined) {
    authorizeUrl.searchParams.set("max_age", String(options.maxAge));
    tx.a = Math.floor(startedMs / 1000) - options.maxAge;
  }

  return {
    authorizeUrl: authorizeUrl.toString(),
    tx: await encodeTx(tx, config.clientSecret, config.txHmacInfo),
    txMaxAgeSeconds: TX_TTL_SECONDS,
  };
}

/**
 * The destination remembered in a transaction cookie, or `null` if the cookie
 * is missing, malformed, or names an origin we no longer allow. Used on the
 * issuer-said-no path, where there is no code to exchange but the browser
 * still has to land somewhere.
 */
export async function readReturnTo(config: OidcConfig, tx: string | null): Promise<string | null> {
  const state = tx ? await decodeTx(tx, config.clientSecret, config.txHmacInfo) : null;
  if (!state) return null;
  return isAllowedReturnTo(state.r, config.allowedReturnOrigins) ? state.r : null;
}

export interface CallbackInput {
  code: string | null;
  state: string | null;
  /** Raw transaction cookie value. */
  tx: string | null;
}

/**
 * Leg 2: match `state`, exchange the code, verify the ID token, and hand back
 * the identity to hang the product's own session on. The age of the sign-in is
 * counted back from leg 1, so time spent on the issuer's screens never makes
 * one the issuer took too old here.
 */
export async function completeLogin(
  config: OidcConfig,
  input: CallbackInput,
): Promise<OidcComplete> {
  const tx = input.tx ? await decodeTx(input.tx, config.clientSecret, config.txHmacInfo) : null;
  const returnTo = tx && isAllowedReturnTo(tx.r, config.allowedReturnOrigins) ? tx.r : null;

  if (!tx || !input.state) return { ok: false, reason: "state_mismatch", returnTo };
  if (tx.x <= Temporal.Now.instant().epochMilliseconds)
    return { ok: false, reason: "state_mismatch", returnTo };
  if (!timingSafeEqualString(tx.s, input.state)) {
    return { ok: false, reason: "state_mismatch", returnTo };
  }
  if (!input.code) return { ok: false, reason: "bad_request", returnTo };
  if (!returnTo) return { ok: false, reason: "bad_request", returnTo: null };

  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: config.redirectUri,
    code_verifier: tx.cv,
    client_id: config.clientId,
    client_secret: config.clientSecret,
  });

  const doFetch = config._fetch ?? fetch;
  let response: Response;
  try {
    response = await doFetch(new URL("/oidc/token", config.issuer).toString(), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
  } catch {
    return { ok: false, reason: "exchange_failed", returnTo };
  }
  if (!response.ok) return { ok: false, reason: "exchange_failed", returnTo };

  let payload: { id_token?: unknown };
  try {
    payload = (await response.json()) as { id_token?: unknown };
  } catch {
    return { ok: false, reason: "exchange_failed", returnTo };
  }
  const idToken = payload.id_token;
  if (typeof idToken !== "string") return { ok: false, reason: "exchange_failed", returnTo };

  const claims = await verifyIdToken(idToken, config.jwksUrl, {
    issuer: config.issuer,
    audience: config.clientId,
    nonce: tx.n,
    earliestAuthTime: tx.a,
    algorithms: config.algorithms,
    testKey: config._testKey,
  });
  if (!claims) return { ok: false, reason: "token_invalid", returnTo };

  if (!claims.osnProfileId) return { ok: false, reason: "token_invalid", returnTo };

  return {
    ok: true,
    returnTo,
    identity: {
      osnProfileId: claims.osnProfileId,
      osnSub: claims.sub,
      email: claims.emailVerified ? claims.email : null,
      handle: claims.handle,
      displayName: claims.displayName,
      avatarUrl: claims.avatarUrl,
    },
  };
}

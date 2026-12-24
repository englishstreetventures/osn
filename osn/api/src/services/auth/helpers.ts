import { createHash } from "node:crypto";

import { isMldsaAlgorithm, type MldsaAlgorithm } from "@shared/crypto/jwk";
import { Temporal } from "@shared/temporal";
import { Effect, Schema } from "effect";
import { SignJWT, jwtVerify } from "jose";

import { now, toEpochSeconds } from "../../lib/clock";

export function genId(prefix: string): string {
  return prefix + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
}

/**
 * A per-request random sentinel `accountId` for the enumeration-probe
 * burn-in SELECTs. A fixed literal (`acc_enum_probe`, `__nonexistent__`) is a
 * stable, attacker-knowable key: an adversary who pre-seeds a row with that id
 * (or just observes the constant in a leaked query log) could turn the
 * latency-equalising probe back into an oracle. A fresh 128-bit random id per
 * request is, with overwhelming probability, absent from `accounts` — so the
 * probe SELECT still returns zero rows and pays the same indexed-lookup cost,
 * but the key carries no information and cannot be made to match.
 */
export function probeAccountId(): string {
  return genId("acc_probe_");
}

/**
 * The two halves of a disown token, plus the joined form that goes in the mail.
 * `lookupId` keys the store; `secret` is what is compared, in constant time,
 * against the stored hash.
 */
interface DisownToken {
  readonly lookupId: string;
  readonly secret: string;
  readonly token: string;
}

/**
 * Mint a "this wasn't me" token for the recovery notice: a public lookup id and
 * a secret half, joined by a dot.
 *
 * Two halves rather than one opaque string because the store needs a key it can
 * look up and a value it can compare in constant time. Hashing the whole token
 * and keying on the hash would make the lookup itself the comparison, and a
 * store's key equality is not constant-time.
 *
 * The lookup id carries no information about the account, the recovery or the
 * secret — nothing in the email predicts either half.
 */
export function genDisownToken(secretBytes: number): DisownToken {
  const lookupId = genId("rdt_");
  const raw = new Uint8Array(secretBytes);
  crypto.getRandomValues(raw);
  const secret = Buffer.from(raw).toString("base64url");
  return { lookupId, secret, token: `${lookupId}.${secret}` };
}

/**
 * Split a presented disown token back into its halves.
 *
 * Returns `null` on anything that is not exactly one dot-separated pair with
 * both halves non-empty. A malformed token must reach the store lookup as a
 * miss rather than as a crash or a wildcard.
 */
export function parseDisownToken(
  token: string,
): { readonly lookupId: string; readonly secret: string } | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [lookupId, secret] = parts;
  if (!lookupId || !secret || !DISOWN_LOOKUP_ID.test(lookupId)) return null;
  return { lookupId, secret };
}

const DISOWN_LOOKUP_ID = /^rdt_[0-9a-f]{12}$/;

/**
 * The longest identifier — a handle or an email address — any account can
 * hold: an address is at most 255 characters (`EmailSchema`), a handle far
 * fewer. A longer one names no account, and a store keyed by it would refuse
 * it, so the ceremonies that key by an identifier refuse it first, as bad
 * input.
 */
export const MAX_IDENTIFIER_LENGTH = 255;

/**
 * A user access token (`aud: "osn-access"`). P6 invariant: `accountId` is
 * deliberately NOT a claim — see `issueAccessToken` in `tokens.ts` for why.
 * `displayName` is absent when the profile has none; `osn_sid` is absent when
 * the token is minted outside a session.
 */
export type AccessTokenClaims = {
  sub: string;
  aud: string;
  email: string;
  handle: string;
  scope: string;
  displayName?: string;
  osn_sid?: string;
};

/**
 * A step-up (sudo) token (`aud: "osn-step-up"`). `sub` is the ACCOUNT id here,
 * not a profile id — step-up authorises account-level operations. `jti` backs
 * the single-use guard; `purpose` is absent on tokens minted for the verifiers
 * that don't require one.
 */
export type StepUpTokenClaims = {
  sub: string;
  aud: string;
  amr: string[];
  jti: string;
  purpose?: string;
  /**
   * The provenance of the passkey that was asserted to mint this token, and
   * that credential's `created_at` in unix seconds. Present together or not at
   * all, and only when the ceremony was a passkey assertion.
   *
   * `amr: ["webauthn"]` says a WebAuthn ceremony happened; it does not say
   * whether the credential behind it was the user's own or one registered a
   * minute ago under an emailed code. These two carry that difference to the
   * gates that turn on it — passkey delete/rename and email change — which is
   * why `verifyStepUpToken` refuses a `webauthn` token that omits them rather
   * than reading the omission as "unrestricted".
   */
  pk_id?: string;
  pk_provenance?: string;
  pk_created_at?: number;
  /**
   * The family of the session that minted this token: the one the mint
   * route's live-session check resolved. `verifyStepUpToken` refuses the
   * token once that family has no live, unrestricted, unexpired session, so a
   * token outlives neither the sign-out nor the revocation of the device that
   * minted it, whoever presents it. Required: a mint that cannot name the
   * family mints nothing.
   */
  osn_fam: string;
};

/**
 * An OIDC ID token. `sub` is the pairwise subject, `aud` the relying party's
 * client id. Everything past `auth_time` depends on what the authorization
 * carried: `nonce` on request, `osn_profile_id` for first-party clients only,
 * the profile claims under the `profile` scope, the email pair under `email`.
 */
export type IdTokenClaims = {
  sub: string;
  aud: string;
  auth_time: number;
  nonce?: string;
  osn_profile_id?: string;
  preferred_username?: string;
  name?: string;
  picture?: string;
  email?: string;
  email_verified?: boolean;
};

/**
 * The OIDC access token issued alongside an ID token (RFC 9068, `typ:
 * "at+jwt"`). It names the granted scope and nothing else — it is not an
 * `osn-access` token and never authenticates a first-party route.
 */
type OidcAccessTokenClaims = {
  sub: string;
  aud: string;
  scope: string;
};

/** Every claim set {@link signJwt} accepts. */
type SignedJwtClaims =
  | AccessTokenClaims
  | StepUpTokenClaims
  | IdTokenClaims
  | OidcAccessTokenClaims;

/**
 * What a token carries once its signature, issuer and expiry check out.
 *
 * Signature-verified is not shape-verified: one key signs all four claim sets
 * above, plus whatever older deploys minted, so each value stays `unknown` and
 * every caller narrows the claims it needs — starting with `aud`, which is
 * what separates the token kinds.
 */
type VerifiedJwtClaims = {
  readonly iss?: unknown;
  readonly sub?: unknown;
  readonly aud?: unknown;
  readonly iat?: unknown;
  readonly exp?: unknown;
  readonly jti?: unknown;
  readonly amr?: unknown;
  readonly purpose?: unknown;
  readonly email?: unknown;
  readonly handle?: unknown;
  readonly scope?: unknown;
  readonly displayName?: unknown;
  readonly osn_sid?: unknown;
  readonly pk_id?: unknown;
  readonly pk_provenance?: unknown;
  readonly pk_created_at?: unknown;
  readonly osn_fam?: unknown;
};

export type JwtAlgorithm = "ES256" | "EdDSA" | MldsaAlgorithm;

/** Derives the JWS `alg` identifier for a signing or verifying `CryptoKey`. */
export function jwtAlgorithmOf(key: CryptoKey): JwtAlgorithm {
  const algorithm = key.algorithm as { readonly name: string; readonly namedCurve?: string };
  if (algorithm.name === "ECDSA" && algorithm.namedCurve === "P-256") return "ES256";
  if (algorithm.name === "Ed25519") return "EdDSA";
  if (isMldsaAlgorithm(algorithm.name)) return algorithm.name;
  throw new TypeError(`No JWT algorithm for a ${algorithm.name} key`);
}

export async function signJwt(
  payload: SignedJwtClaims,
  privateKey: CryptoKey,
  kid: string,
  ttl: number,
  issuer: string,
  typ?: string,
): Promise<string> {
  const alg = jwtAlgorithmOf(privateKey);
  const issuedAt = toEpochSeconds(now());

  return new SignJWT(payload)
    .setProtectedHeader(typ ? { alg, kid, typ } : { alg, kid })
    .setIssuedAt(issuedAt)
    .setIssuer(issuer)
    .setExpirationTime(issuedAt + ttl)
    .sign(privateKey);
}

/**
 * How many seconds past its `exp` (and before its `nbf`) {@link verifyJwt}
 * still accepts a token. Anything that must outlast every moment a token
 * verifies — the step-up token's single-use claim — adds this to the token's
 * life.
 */
export const JWT_CLOCK_TOLERANCE_S = 30;

/**
 * `issuer` is pinned to `AuthConfig.issuerUrl` so a token minted by a
 * different OSN deployment (or any other ES256 issuer sharing nothing but the
 * curve) is rejected. A {@link JWT_CLOCK_TOLERANCE_S} `clockTolerance` absorbs
 * benign clock skew between the signer and verifier without materially
 * widening the effective TTL.
 *
 * Each verifier pins one issuer value, so changing the issuer is safe in
 * neither deploy order: until no token minted under the old value is live,
 * downstream verifiers must skip the check (`@shared/osn-auth-client` skips it
 * when no `issuer` is passed), and only then pin the new value.
 */
export async function verifyJwt(
  token: string,
  publicKey: CryptoKey,
  issuer: string,
): Promise<VerifiedJwtClaims> {
  const { payload } = await jwtVerify(token, publicKey, {
    algorithms: [jwtAlgorithmOf(publicKey)],
    issuer,
    clockTolerance: JWT_CLOCK_TOLERANCE_S,
    requiredClaims: ["exp"],
  });
  return payload;
}

let isLocalEnvCached: boolean | undefined;

let runtimeTier: string | undefined;
export const setRuntimeTier = (tier: string | undefined): void => {
  runtimeTier = tier ?? "unknown";
  isLocalEnvCached = undefined;
};

const isLocalEnv = (): boolean => {
  if (runtimeTier !== undefined) return runtimeTier === "local";
  return (isLocalEnvCached ??= !process.env.OSN_ENV || process.env.OSN_ENV === "local");
};

/**
 * The emailed link, secret included, as a local-only debug line — so a local
 * stack with no mail provider can still be signed up through. Gated strictly
 * on a local environment, so a secret is never logged in staging or
 * production, and emitted at debug, the level only local dev shows by
 * default. It names no recipient: the operator knows which address they typed.
 */
export function logDevLink(purpose: string, url: string): Effect.Effect<void> {
  if (!isLocalEnv()) return Effect.void;
  return Effect.logDebug(`[dev-link] ${purpose} ${url}`);
}

/**
 * The origin of the web app that serves pages an email links to — the recovery
 * notice's "this wasn't me" page and an emailed link's confirm page.
 *
 * Derived, not configured: `authorizeUiUrl`'s origin, falling back to the first
 * configured WebAuthn origin, the same precedence `buildInteractionRedirect`
 * uses in `routes/auth/oidc.ts`. One answer to "where does the frontend live"
 * rather than two that can disagree, and no `Env` key that would have to be set
 * in every wrangler environment before it was right anywhere. A malformed value
 * is returned as given: the mail that carries the link is already committed,
 * and it still sends with a link that does not work.
 */
export function frontendOrigin(config: {
  readonly authorizeUiUrl?: string;
  readonly origin: string | string[];
}): string {
  const fallback = Array.isArray(config.origin) ? config.origin[0] : config.origin;
  const base = config.authorizeUiUrl ?? fallback ?? "";
  try {
    return new URL(base).origin;
  } catch {
    return base;
  }
}

/**
 * Generates an opaque session token: 32 random bytes (256-bit entropy),
 * hex-encoded with a `ses_` prefix for developer ergonomics.
 * The raw token is held by the client; the server stores only its SHA-256 hash.
 */
export function generateSessionToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return "ses_" + Buffer.from(bytes).toString("hex");
}

/**
 * SHA-256 hash of the raw session token. This is what gets stored in the
 * sessions table as the primary key. A DB leak does not expose valid tokens
 * because the token has 256 bits of entropy — brute-forcing the preimage
 * of SHA-256 is infeasible.
 */
export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Session binding for an access token (the `osn_sid` claim). Ties a minted
 * access token back to the session row it came from, so a Bearer-only
 * caller (no cookie — cross-origin fetch, a proxy that strips it, a native
 * client) can still be recognised as "this session" server-side.
 *
 * Two properties matter:
 *
 * 1. **One-way.** `sessionHash` is itself the SHA-256 of a 256-bit random
 *    token, so a leaked `osn_sid` yields nothing usable — it can't be turned
 *    back into a session id, let alone the token.
 * 2. **Per-profile.** The profile id is mixed in, so the same session seen
 *    through two profiles of one account produces two unrelated values.
 *    Without that, `osn_sid` would re-introduce exactly the cross-profile
 *    correlation the P6 invariant keeps `accountId` out of the token for.
 *
 * The server recognises a `osn_sid` by recomputing it over the account's
 * session rows (bounded by MAX_SESSIONS_PER_ACCOUNT) — no reverse lookup.
 * 128 bits is ample for matching within one account's session list.
 */
export function deriveSessionBinding(sessionHash: string, profileId: string): string {
  return createHash("sha256").update(`${sessionHash}:${profileId}`).digest("hex").slice(0, 32);
}

/**
 * Public revocation handle for a session — first 16 hex chars of the
 * SHA-256 hash. 64 bits of collision resistance within a single account's
 * session list is more than enough; exposing the full hash would let a
 * log-capturing attacker DELETE sessions by guessing the URL.
 */
export function sessionHandleFromHash(sessionHash: string): string {
  return sessionHash.slice(0, 16);
}

export const EmailSchema = Schema.String.check(
  Schema.makeFilter((s) =>
    s.length <= 255 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? undefined : "Invalid email",
  ),
);

export const HandleSchema = Schema.String.check(
  Schema.makeFilter((s) =>
    /^[a-z0-9_]{1,30}$/.test(s)
      ? undefined
      : "Handle must be 1–30 characters: lowercase letters, numbers, underscores only",
  ),
);

const utcToday = (at: Temporal.Instant): Temporal.PlainDate =>
  at.toZonedDateTimeISO("UTC").toPlainDate();

/**
 * Registration birthdate. Accepts a strict `YYYY-MM-DD` calendar date
 * that round-trips (rejecting non-dates like `2021-02-30`) and is not in the
 * future. This is a FORMAT gate only — the under-13 age check is applied
 * separately in `beginRegistration` so a valid-but-too-young date returns the
 * COPPA-specific 422 rather than a generic 400. The value is never persisted.
 * See wiki/compliance/coppa.md.
 */
export const BirthdateSchema = Schema.String.check(
  Schema.makeFilter((s) => {
    const invalid = "Invalid birthdate";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return invalid;
    let date: Temporal.PlainDate;
    try {
      date = Temporal.PlainDate.from(s, { overflow: "reject" });
    } catch {
      return invalid;
    }
    if (date.toString() !== s) return invalid;
    return Temporal.PlainDate.compare(date, utcToday(now())) <= 0 ? undefined : invalid;
  }),
);

/**
 * Whole years elapsed from a `YYYY-MM-DD` birthdate to `at` (UTC), the way a
 * person counts their age: the birthday must have already passed this year.
 * Used only for the registration age gate; the input is expected to have
 * already passed `BirthdateSchema`.
 */
export function ageInYears(birthdate: string, at: Temporal.Instant = now()): number {
  return Temporal.PlainDate.from(birthdate).until(utcToday(at), { largestUnit: "years" }).years;
}

/**
 * User-chosen free-text nickname for a passkey. Trimmed client-side and here;
 * upper-bounded at 64 chars so a stored label fits inside any reasonable
 * settings-row display without having to `LIKE …%` truncate at read time.
 * Empty strings aren't valid — the caller should PATCH `null` to clear.
 */
export const PasskeyLabelSchema = Schema.String.check(
  Schema.makeFilter((s) =>
    s.trim().length > 0 && s.length <= 64 ? undefined : "Passkey label must be 1–64 characters",
  ),
);

/**
 * An identifier as the caller meant it, case kept: surrounding space trimmed and
 * any leading `@` sigils stripped, so "@alice" names the handle "alice".
 */
export function identifierAsTyped(identifier: string): string {
  return identifier.trim().replace(/^@+/, "");
}

/**
 * An identifier as stored: {@link identifierAsTyped}, lower-cased. Handles are
 * lower case only, and every email is written lower-cased, so a phone that
 * capitalises the first letter still names the same account. Every lookup and
 * every store key a sign-in or recovery ceremony derives from an identifier
 * starts from this one string, so a ceremony begun in one case and finished in
 * another meets its own entries. The same result as `normaliseHandleQuery` in
 * `@shared/db-utils/search`.
 */
export function normaliseIdentifier(identifier: string): string {
  return identifierAsTyped(identifier).toLowerCase();
}

/** Returns true if the (already-normalised) identifier looks like an email address. */
export function looksLikeEmail(identifier: string): boolean {
  return identifier.includes("@");
}

const ONE_MAILBOX_PROVIDERS = new Map([
  ["gmail.com", { domain: "gmail.com" }],
  ["googlemail.com", { domain: "gmail.com" }],
]);

/**
 * `address` as the Resend caps' key (sign-up, step-up, email change), and for
 * nothing else:
 * lowercased, the local part cut at its first `+` (when one follows the first
 * character) on every domain, and at a provider in
 * {@link ONE_MAILBOX_PROVIDERS} its dots dropped and the domain read as that
 * provider's. Every `+tag` variant of a local part then shares one cap. On a
 * domain where `+` names a different mailbox, one cap covers both. Never
 * stored, mailed or shown, and never the key an account is looked up by: the
 * strike counter, the account, the pending sign-up and the mail keep the
 * address as typed, lowercased. A value with no `@` comes back lowercased and
 * otherwise as given.
 */
export function mailboxKey(address: string): string {
  const lower = address.toLowerCase();
  const at = lower.lastIndexOf("@");
  if (at < 0) return lower;
  let local = lower.slice(0, at);
  let domain = lower.slice(at + 1);
  const plus = local.indexOf("+");
  if (plus > 0) local = local.slice(0, plus);
  const provider = ONE_MAILBOX_PROVIDERS.get(domain);
  if (provider) {
    local = local.replaceAll(".", "");
    domain = provider.domain;
  }
  return `${local}@${domain}`;
}

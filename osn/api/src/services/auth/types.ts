/**
 * Public DTO shapes returned across the auth service surface. Pure types —
 * no runtime dependencies beyond the profile row shape.
 */

import type { Profile } from "@osn/db/schema";
import type { SecurityEventKind } from "@shared/observability/metrics";

/**
 * A session token envelope — the shape returned by `issueTokens` and consumed
 * by clients. Exposed as a named type so the first-party `/login/*` endpoints
 * can type their return shapes precisely.
 */
export interface TokenSet {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

/**
 * The RFC 8176 `amr` value of a factor that can precede a restricted recovery
 * session. `issueRecoverySession` takes one and refuses anything
 * `passkeyRegisterAllowedAmr` does not admit, because that session enrols a
 * passkey past the step-up gate: the bypass is only as strong as the ceremony
 * behind it, and the ceremony is named here rather than assumed.
 */
export type RecoveryFactorAmr = "webauthn" | "otp" | "totp";

/**
 * What a restricted session records on `sessions.restricted_amr`: the factor
 * behind a recovery session, or `signup` for the session a sign-up hands the
 * tab that began it before the new account has a passkey. `signup` names no
 * ceremony of an existing account's, so `passkeyRegisterAllowedAmr` never
 * admits it and it takes nobody past the step-up gate; it only says the
 * session's first passkey is the account's own root credential.
 */
export type RestrictedSessionFactor = RecoveryFactorAmr | "signup";

/**
 * How a passkey came to exist — the **effective** strength of the ceremony
 * chain behind it, stored on `passkeys.provenance_amr`.
 *
 * `recovery` is not "enrolled during a recovery" but the wider "no ceremony of
 * the account's own stood behind this": the restricted-recovery-session bypass,
 * and a registration challenge parked by a deploy older than the column.
 *
 * A NULL column reads as `webauthn`. Every such row predates this rule and was
 * created on a path the narrow AMR allow-lists already governed.
 */
export type PasskeyProvenance = "webauthn" | "otp" | "totp" | "recovery";

/**
 * The provenance of the credential that minted a step-up token, carried on the
 * token itself so the two gates that care can decide without re-reading the
 * asserted row.
 *
 * Present only when the ceremony was a passkey assertion. A direct `otp` or
 * `totp` step-up has no asserting credential, and the AMR allow-lists are what
 * govern those — see `verifyStepUpToken`.
 */
export interface AssertingCredential {
  /** `passkeys.id` — what lets a credential still delete itself. */
  readonly id: string;
  readonly provenance: PasskeyProvenance;
  /** Unix seconds — `passkeys.created_at` of the asserted credential. */
  readonly createdAt: number;
}

/**
 * Per-session metadata captured at issuance. `uaLabel` is a coarse
 * "Firefox on macOS"-style string — never the raw User-Agent — and the session
 * row keeps it. `ip` is the caller's IP. The session row does not keep it; a
 * security event the same request records keeps an HMAC-peppered SHA-256 of it
 * (`security_events.ip_hash`), and nothing stores it raw.
 */
export interface SessionMeta {
  uaLabel?: string | null;
  ip?: string | null;
}

/**
 * Public shape returned by `listAccountSessions`. The revocation handle
 * (`id`) is the first 16 hex chars of the session-token SHA-256 — enough
 * to uniquely identify a row in practice (well below any collision risk
 * for a single account) without exposing the full token hash.
 */
export interface SessionSummary {
  id: string;
  uaLabel: string | null;
  /** When the device signed in, kept across every renewal. Unix seconds. */
  signedInAt: number;
  lastUsedAt: number | null;
  expiresAt: number;
  isCurrent: boolean;
}

/**
 * Public shape returned by `listUnacknowledgedSecurityEvents`. Surfaces the
 * kind, when it happened, and the coarse device context so the client banner
 * can render "your recovery codes were regenerated on Firefox on macOS —
 * was this you?" without ever exposing the raw IP or User-Agent.
 */
export interface SecurityEventSummary {
  id: string;
  kind: SecurityEventKind;
  createdAt: number;
  uaLabel: string | null;
  ipHash: string | null;
}

/**
 * Public-safe shape returned by `listPasskeys`. Deliberately omits
 * `publicKey` + `counter` (internal to the WebAuthn ceremony) and
 * `credentialId` (not needed by the Settings UI; reduces the
 * supply-chain-attack surface for targeted-phishing exfiltration of
 * authenticator-model fingerprints). The opaque `pk_<hex>` `id` is the
 * only handle the management surface needs.
 */
export interface PasskeySummary {
  id: string;
  label: string | null;
  aaguid: string | null;
  transports: string[] | null;
  backupEligible: boolean | null;
  backupState: boolean | null;
  /** Unix seconds. */
  createdAt: number;
  /** Unix seconds — null if the credential has never been used for auth. */
  lastUsedAt: number | null;
}

/**
 * A profile row enriched with the fields the auth service needs from the linked
 * `accounts` row. The profiles table carries neither.
 *
 * `lastRecoveredAt` rides along rather than being fetched where it is used, and
 * that is a security property rather than a convenience: the recovery routes pin
 * a fixed number of store and database round trips on every branch, so a read
 * placed inside the resolving branch alone would make "did that identifier name
 * an account" timeable again. The finders already select the whole `accounts`
 * row, so carrying it costs nothing at all.
 */
export type ProfileWithEmail = Profile & {
  email: string;
  /** Unix seconds of the account's most recent recovery; null if never. */
  lastRecoveredAt: number | null;
  /**
   * Unix seconds at which the account was soft-deleted; null while it is
   * live. Set by the finders that read the whole `accounts` row, so a caller
   * that mints a session can choose its audience without reading the account
   * again. Absent from `findProfileById`, which returns no deleted account.
   */
  accountDeletedAt?: number | null;
};

/**
 * The publicly-safe subset of a profile returned alongside a fresh session on
 * first-party login. Strips timestamps so clients don't accidentally depend
 * on them for anything display-related.
 */
export interface PublicProfile {
  id: string;
  handle: string;
  email: string;
  displayName: string | null;
  avatarUrl: string | null;
}

export function toPublicProfile(u: Profile, email: string): PublicProfile {
  return {
    id: u.id,
    handle: u.handle,
    email,
    displayName: u.displayName,
    avatarUrl: u.avatarUrl,
  };
}

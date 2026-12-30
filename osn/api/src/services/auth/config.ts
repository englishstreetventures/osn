import type { COSEAlgorithmIdentifier } from "@simplewebauthn/server";
import type { JWK } from "jose";

import type { RecoveryLockoutStore } from "../../lib/recovery-lockout-store";
import type { TotpKeyRing } from "../../lib/totp-secret-crypto";
import type { AppStepUpReturnConfig } from "./app-step-up";
import type { IssuerNetwork } from "./email-verification-network";
import type {
  AccountCapLimiter,
  CeremonyStores,
  ChallengeClaimStore,
  StepUpJtiStore,
} from "./stores";

export interface AuthConfig {
  /** RP ID for WebAuthn (e.g. "localhost" or "example.com") */
  rpId: string;
  /** Human-readable RP name */
  rpName: string;
  /**
   * The identity instance's name as its users know it — e.g. "Musubi". Account
   * emails and the account-export filename name it; osn-api itself names no
   * product.
   */
  instanceName: string;
  /**
   * Accepted WebAuthn origin(s) — a single origin or several (e.g. one per dev
   * frontend). Passed straight to @simplewebauthn's `expectedOrigin`, which
   * matches the ceremony's origin against the string or any member of the array.
   */
  origin: string | string[];
  /** Issuer URL (JWT issuer) */
  issuerUrl: string;
  /** Signing private key (`ES256` or `ML-DSA-*`) for access, ID, and step-up tokens */
  jwtPrivateKey: CryptoKey;
  /** Public key for verifying the above */
  jwtPublicKey: CryptoKey;
  /** Key ID (RFC 7638 thumbprint) — included in JWT headers and JWKS */
  jwtKid: string;
  /**
   * Public key as JWK object — served at /.well-known/jwks.json. Typed as
   * jose's `JWK` rather than `Record<string, unknown>` so the JWKS route can
   * declare a response schema: an `unknown` value satisfies no TypeBox type.
   */
  jwtPublicKeyJwk: JWK;
  /**
   * Access token TTL in seconds. Default: 300 (5 minutes).
   *
   * Short TTL caps the XSS blast radius on the access token — the one
   * auth secret that lives in localStorage. The refresh
   * token is in an HttpOnly cookie so transparent silent-refresh works
   * without the user noticing the rotation.
   */
  accessTokenTtl?: number;
  /** Refresh token TTL in seconds (default: 2592000 = 30 days) */
  refreshTokenTtl?: number;
  /** Emailed-link TTL in seconds (default: 600 = 10 min). Applies to sign-up, email change and step-up links. */
  otpTtl?: number;
  /**
   * Step-up (sudo) token TTL in seconds. Default: 300 (5 min). Short enough
   * that a stolen step-up JWT grants only a narrow window for sensitive
   * actions — same ceiling as an access token, same threat model.
   */
  stepUpTokenTtl?: number;
  /**
   * Server secret (`OSN_SESSION_IP_PEPPER`). Keys the HMAC of a request's IP
   * in `security_events.ip_hash`, every digest in `server-mac.ts` (probe keys,
   * discoverable passkey challenges, emailed-link pairing, email verification
   * nonces), the `handle_holds` digest (`lib/handle-hold.ts`), and the
   * domain-separated HMAC of stored `recovery_codes.code_hash` rows. Must be at
   * least 32 bytes of unguessable material in non-local envs. Rotating it
   * leaves sessions valid, ends every handle hold early, voids what
   * `server-mac.ts` has in flight, stops older security events' IP hashes
   * matching newer ones, and invalidates peppered recovery codes unless the
   * retiring secret is kept in `sessionIpPepperPrevious` (`OSN_SESSION_IP_PEPPER_PREVIOUS`).
   * When unset (local dev), IP hashes are omitted and recovery codes use plain SHA-256.
   */
  sessionIpPepper?: string;
  /**
   * Retiring `OSN_SESSION_IP_PEPPER` (`OSN_SESSION_IP_PEPPER_PREVIOUS`) kept
   * during a rotation so recovery codes hashed under the previous pepper still
   * verify until accounts regenerate. Never used to hash newly generated codes.
   */
  sessionIpPepperPrevious?: string;
  /**
   * Permitted AMR ("authentication method reference") values for the
   * `/recovery/generate` step-up gate.
   *
   * The name understates its reach: this one set is read by four verifiers —
   * `verifyStepUpForRecoveryGenerate`, `verifyStepUpForAccountDelete`
   * (`DELETE /account`), `verifyStepUpForAccountExport` (the DSAR export) and
   * `verifyStepUpForAccountRestore` (`POST /account/restore`) — and by both
   * security-event acknowledge paths. Widening it widens all of them. Removing
   * an app's data does not read it: that is `appDeleteAllowedAmr`, fixed in
   * `context.ts`. Defaults to passkey, OTP or TOTP.
   */
  recoveryGenerateAllowedAmr?: readonly ("webauthn" | "otp" | "totp")[];
  /**
   * Permitted AMR values for `DELETE /passkeys/:id` step-up. Defaults to
   * passkey-only (`["webauthn"]`) — by construction the caller already
   * has at least one passkey (the last-passkey guard fires otherwise),
   * so accepting OTP would weaken the gate without UX gain.
   *
   * TOTP is deliberately NOT admitted here, and the type permits it only so
   * this array is assignable from the same literals as its two siblings.
   *
   * What this narrows is the **direct** path, and only that. A passkey
   * registered a minute ago mints a `webauthn` AMR exactly like one the user
   * has held for a year, so any factor admitted at
   * {@link passkeyRegisterAllowedAmr} would otherwise reach passkey deletion in
   * two hops: step up with that factor, register a credential of your own, then
   * assert **it** to mint the `webauthn` step-up this list accepts.
   *
   * That second hop is closed by `passkeys.provenance_amr` rather than by this
   * list. The verifier refuses a `passkey_delete` or `email_change` step-up
   * asserted by a credential whose own registration ran under a weaker AMR,
   * against anything older than itself, for 72 hours — so widening this list
   * still does not buy a caller the deletion of a credential they did not
   * already control. The rule and both its windows are in `step-up.ts`
   * (`provenanceRefusal`).
   *
   * @see wiki/osn/step-up.md
   * @see wiki/osn/account-recovery-factors.md
   */
  passkeyDeleteAllowedAmr?: readonly ("webauthn" | "otp" | "totp")[];
  /**
   * Permitted AMR values for `/passkey/register/{begin,complete}` step-up
   * when the account already has ≥1 passkey. First-passkey
   * enrollment bypasses the gate entirely — no step-up ceremony is
   * reachable before the account has any credentials. Defaults to
   * `["webauthn", "otp"]` because a user who legitimately wants to add a
   * second device may be doing so precisely because the original is hard
   * to reach; forcing passkey-only step-up would create a chicken-and-
   * egg. TOTP is admitted for the same reason, and this set also gates TOTP's
   * own enrol / disable ceremonies.
   */
  passkeyRegisterAllowedAmr?: readonly ("webauthn" | "otp" | "totp")[];
  /**
   * Single-use guard for step-up token jtis. A deployed Worker passes the
   * coordination store's, shared by every isolate; the in-memory default
   * would let a captured token replay once per isolate.
   */
  stepUpJtiStore?: StepUpJtiStore;
  /**
   * Single-use claims on discoverable passkey challenges. A deployed Worker
   * passes the coordination store's, shared by every isolate; the in-memory
   * default would let one challenge sign in once per isolate.
   */
  passkeyChallengeClaims?: ChallengeClaimStore;
  /**
   * Single-use claims on browser Email Verification API nonces, so a token is
   * accepted for one sign-up. A deployed Worker passes the coordination
   * store's; the in-memory default holds in one process only.
   */
  emailVerificationNonceClaims?: ChallengeClaimStore;
  /**
   * Per-account recovery-code lockout counter. Defaults to in-memory; a
   * deployed Worker passes the coordination store's, so the threshold holds
   * across isolates. Keyed on the resolved accountId — see
   * `recovery-lockout-store.ts`.
   */
  recoveryLockoutStore?: RecoveryLockoutStore;
  /**
   * Per-account TOTP failed-code lockout. Same shape and outage posture as the
   * recovery counter — a counter that cannot be reached refuses. See
   * `lib/recovery-lockout-store.ts`.
   *
   * Its keys are scoped by ceremony: `checkTotpCode` takes a `scope` and keys
   * `recovery:<accountId>` for `POST /login/recovery/totp/complete`, so failures
   * at that unauthenticated route cannot lock the authenticated step-up.
   */
  totpLockoutStore?: RecoveryLockoutStore;
  /**
   * Per-account lockout for email recovery: wrong numbers typed on the
   * account's recovery links. Its own instance rather than a share of
   * {@link recoveryLockoutStore}: an attacker grinding 128-bit recovery codes
   * must not deny the owner the email path, nor the reverse — the whole point
   * of a second recovery factor is that it is independent of the first.
   */
  recoveryOtpLockoutStore?: RecoveryLockoutStore;
  /**
   * Per address as typed (lowercased): wrong picks on sign-up links
   * ({@link REGISTRATION_LINK_LOCKOUT_THRESHOLD} in
   * {@link REGISTRATION_LINK_LOCKOUT}). Read before every sign-up link is
   * mailed; past the threshold, none is.
   */
  registrationLinkLockoutStore?: RecoveryLockoutStore;
  /**
   * Per account: wrong typed numbers on step-up links (recovery's numbers:
   * five in 15 minutes). While it holds, no step-up link is mailed and a right
   * number is refused. Its own counter, so a step-up never locks anyone out of
   * a recovery factor.
   */
  stepUpLinkLockoutStore?: RecoveryLockoutStore;
  /**
   * The AES-GCM keys TOTP shared secrets are encrypted under at rest, by the
   * version stamped on a row. `buildAppDeps` builds it at boot from
   * `OSN_TOTP_ENCRYPTION_KEY` and the optional `OSN_TOTP_ENCRYPTION_KEY_PREVIOUS`
   * — the real secrets in a deployed tier, one ephemeral key in local dev.
   *
   * A ring rather than a lone key is what makes the secret rotatable: new
   * ciphertext goes under the highest version, a row written under the outgoing
   * key still verifies, and each verify re-encrypts its own row so the old key
   * drains. See `lib/totp-secret-crypto.ts`.
   *
   * Optional here so every existing `AuthConfig` literal still type-checks, and
   * an EMPTY ring counts the same as an absent one. Neither means "store the
   * secret in plain text": the TOTP service has no plaintext path and fails
   * closed when it cannot resolve a key.
   */
  totpEncryptionKeys?: TotpKeyRing;
  /**
   * Ceremony / pending-state stores. When omitted each falls back to an
   * in-memory `Map` (single-process only). A deployed Worker passes the
   * coordination store's, so a ceremony `begin` served by one isolate can be
   * `complete`d by another.
   */
  ceremonyStores?: CeremonyStores;
  /**
   * Per-account caps, built as rate limiters. `check(accountId)` returns
   * `true` while under the cap, `false` once exceeded (fixed window). Defaults
   * to in-memory limiters with the `OSN_RATE_LIMITS` bounds (profile-switch
   * 20/hr, email-change begin 3/24h); a deployed Worker passes the
   * coordination store's, so the window is shared across isolates.
   */
  profileSwitchCap?: AccountCapLimiter;
  emailChangeBeginCap?: AccountCapLimiter;
  /**
   * Recovery links per (account, client address): 3 per 24 h, keyed on
   * `serverMac.recoverySendKey(accountId, ip)` and checked only where a link
   * goes out. Each client address has its own allowance for an account, so
   * requests from one address never use another's. See
   * {@link RECOVERY_LINKS_PER_ADDRESS_MAX}.
   */
  recoveryLinkAddressCap?: AccountCapLimiter;
  /**
   * Resent recovery links per account, from every address together: 3 per
   * 24 h, keyed on the resolved accountId. A begin's first link never counts.
   * See {@link RECOVERY_RESENDS_PER_ACCOUNT_MAX}.
   */
  recoveryResendCap?: AccountCapLimiter;
  /**
   * Every recovery link to one account in 24 hours, first links and Resends
   * together (20), keyed on `serverMac.probeKey(accountId)` and checked only
   * where a link would go out. See {@link RECOVERY_LINKS_PER_ACCOUNT_CEILING}.
   */
  recoveryLinkCeiling?: AccountCapLimiter;
  /**
   * Per mailbox: first sign-up links, {@link REGISTRATION_FIRST_LINKS_MAX} an
   * hour, keyed on the probe key of `mailboxKey(address)`. Checked only inside
   * the send, after the answer.
   */
  registrationFirstLinkCap?: AccountCapLimiter;
  registrationSendCap?: AccountCapLimiter;
  /**
   * Every step-up link to one account in 24 hours, first links and Resends
   * together (10), keyed on the account id and checked only where a link would
   * go out. See {@link STEP_UP_LINKS_PER_ACCOUNT_CEILING}.
   */
  stepUpLinkCeiling?: AccountCapLimiter;
  /**
   * Resent step-up and email-change links per mailbox (3 a day), keyed on the
   * probe key of `mailboxKey(address)`. A first link never counts. See
   * {@link LINK_RESENDS_PER_MAILBOX_MAX}.
   */
  linkResendCap?: AccountCapLimiter;
  /**
   * HMAC key for pairwise subject identifiers. Every relying party sees a
   * different `sub` for the same profile, derived from this key plus the
   * client's sector — so two relying parties comparing notes cannot tell they
   * are looking at the same person. Must be at least 32 bytes of unguessable
   * material outside local dev.
   *
   * Rotating it changes every `sub` we have ever issued, which every relying
   * party reads as "all my users are new people". Treat it as permanent.
   */
  pairwiseSalt?: string;
  /**
   * Where to send the browser when a `/authorize` request needs the user —
   * sign-in, profile choice, or consent. The UI is handed an opaque request
   * id and reads the request back over `/authorize/context`; it never sees or
   * echoes the raw OAuth parameters. Defaults to the first configured origin.
   */
  authorizeUiUrl?: string;
  /**
   * Sign-up accepts a browser Email Verification API token when this is set,
   * and ignores one entirely when it is not. `buildAppDeps` sets it from
   * `OSN_EMAIL_VERIFICATION_API`, off unless that reads true; nothing else
   * reads the variable. `network` is every outbound request the verifier
   * makes: DNS-over-HTTPS and the issuer's metadata and keys.
   */
  emailVerification?: { readonly network: IssuerNetwork };
  /**
   * Where an app's step-up request may send the person back to, by purpose
   * (`services/auth/app-step-up.ts`). `buildAppDeps` sets it from
   * `CIRE_ORGANISER_ORIGIN` through `appStepUpReturnConfig`. Absent: a local
   * run, admitting any loopback origin.
   */
  appStepUpReturn?: AppStepUpReturnConfig;
  /**
   * The app origin this deployment pins to each OIDC client id, besides the
   * client's redirect URIs: a stored manage-your-data link on it is answered
   * (`services/auth/client-links.ts`). `buildAppDeps` sets it from
   * `CIRE_OIDC_CLIENT_ID` and `CIRE_ORGANISER_ORIGIN` through
   * `clientAppOrigins`. Absent: none, so a link must sit on a redirect URI's
   * origin.
   */
  clientAppOrigins?: ReadonlyMap<string, string>;
  /**
   * The OIDC client id of cire (`CIRE_OIDC_CLIENT_ID`), which a person signs in
   * to as their main profile. A client row whose `app` is `cire` is held to that
   * without it; this covers one that names no app. Absent: only the row's
   * `app` says so.
   */
  cireOidcClientId?: string;
  /**
   * Allowed WebAuthn COSE algorithm identifiers passed to passkey registration
   * (`generateRegistrationOptions` and `verifyRegistrationResponse`). When
   * omitted, `@simplewebauthn/server` uses its default set (ES384, EdDSA, ES256 and RS256, after ML-DSA-44 where the runtime has it).
   */
  supportedAlgorithmIDs?: readonly COSEAlgorithmIdentifier[];
}

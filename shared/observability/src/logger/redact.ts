/**
 * Deny-list based redaction for log annotations and error causes.
 *
 * # Goal
 *
 * Stop secret-bearing values from leaving the process via the logger. Every
 * `Effect.log*` call routes annotations and `cause` payloads through this
 * scrubber before serialization (see `./layer.ts`), so any object key listed
 * here is replaced with `[REDACTED]` regardless of where it appears in the
 * tree.
 *
 * # When to add a key
 *
 * Add a key here when **all** of the following are true:
 *
 *   1. The name is used as an actual object property somewhere in the
 *      codebase — a DB column, a request body field, a response field, an
 *      Effect tagged-error field, an HTTP header name, etc. We do not pad
 *      this list with hypothetical secret names; if a field doesn't exist,
 *      don't pre-emptively guard it. The `osn:lint:redact-coverage` mental
 *      model is "every entry should have a `grep` hit outside this file".
 *
 *   2. Logging the value would be a security or privacy regression — auth
 *      credentials (tokens, passkey assertions), private keys, or PII that
 *      we have a policy commitment to keep out of operator-readable logs
 *      (per CLAUDE.md: `profileId` is OK; `email` and `handle` are not).
 *
 *   3. There is no safer alternative on the call site. If the call site is
 *      `Effect.annotateLogs({ email })`, prefer fixing the call site to use
 *      `profileId` instead. The deny-list is the *second* line of defence,
 *      not the first.
 *
 * Add **both** the camelCase and snake_case spelling if the field is reached
 * in both forms (Drizzle returns camelCase from the TS layer but raw column
 * names — and OAuth wire format — surface snake_case).
 *
 * # When to remove a key
 *
 * Remove a key only when the underlying field is gone from the codebase
 * (schema column dropped, route body removed, type deleted). When that
 * happens, drop the entry from this list and the matching assertion in
 * `redact.test.ts` in the same commit so the deny-list never drifts.
 *
 * # What does NOT belong here
 *
 *   - Generic identifiers like `code` or `id` — too broad, would scrub PKCE
 *     codes, event IDs, etc. The right fix is to never log the whole
 *     in-memory store entry, not to redact the field name.
 *
 *   - Speculative entries for features that haven't been built. When the
 *     Signal/E2E messaging code lands in `@zap/api`, the PR that adds
 *     `ciphertext` / `ratchetKey` / `senderKey` to a schema also adds
 *     them here. Until then, they aren't fields, so they aren't on the list.
 *
 *   - Fields whose values are public by design — `publicKey`, `credentialId`
 *     (the WebAuthn handle, not the credential bytes), avatar URLs.
 *
 * # Matching rules
 *
 * Case-insensitive on the key name. No regex — exact key match only — to
 * keep the rule auditable and avoid surprising over-redaction.
 */

export const REDACTION_PLACEHOLDER = "[REDACTED]";

/**
 * Stand-in for a value the walk has already visited on the way down.
 *
 * `redact` runs inside the logger on every tier (see `./layer.ts`), so it is
 * not a place that may throw: `Effect.logError("...", err)` on an error whose
 * `cause` chain loops back on itself would take out the fiber that logged it,
 * turning a diagnostic into an outage. A marker in the output is strictly more
 * useful than that, and it still makes the cycle visible to whoever reads the
 * line.
 *
 * The `seen` set is an ancestor set that is never pruned, so a value reached
 * twice by different paths — a DAG, not a cycle — also renders as
 * `[Circular]`. That is deliberate: pruning would make the walk re-enter shared
 * subtrees, and a log payload is not worth an exponential blow-up.
 */
export const CIRCULAR_PLACEHOLDER = "[Circular]";

/**
 * Case-insensitive deny-list of object keys. Each entry maps to a real
 * field that exists somewhere in the codebase as of this commit; see the
 * file header for the criteria.
 *
 * Grouped by theme; sorted within group. Each group includes a brief note
 * pointing at the call site so reviewers can confirm the entry is earning
 * its keep.
 */
export const REDACT_KEYS: ReadonlySet<string> = new Set(
  [
    // --- HTTP headers ---
    // `headers.authorization` is read in osn/core routes (graph, auth) and
    // in the shared Elysia plugin. Anything that logs a `headers` object —
    // an error log that includes the inbound request, an outbound fetch
    // trace event — must not leak the bearer token.
    "authorization",
    // `cookie` header may carry the session token in HttpOnly cookies (C3).
    "cookie",

    // --- Session cookies (C3) ---
    // The HttpOnly session cookie names — if someone logs a parsed cookie
    // object or a Set-Cookie header, the raw session token must not appear.
    "__host-osn_session",
    "osn_session",

    // --- OAuth / first-party token responses ---
    // Both spellings exist: snake_case is the OAuth wire format
    // (osn/client/src/tokens.ts → tokenResponseSchema), camelCase is the
    // post-parse `Session` type and what auth.ts response bodies return.
    "accessToken",
    "access_token",
    "refreshToken",
    "refresh_token",
    "idToken",
    "id_token",
    // Enrollment token — a single-use bearer for passkey enrollment, sent as
    // `Authorization: Bearer <token>`. Same secrecy profile as accessToken.
    "enrollmentToken",
    "enrollment_token",
    // Recovery codes (Copenhagen Book M2). Raw codes are returned once by
    // /recovery/generate and POSTed by /login/recovery/complete; hashed codes
    // live in the recovery_codes table (osn/db/src/schema/index.ts). Both
    // plaintext and the hash are session-granting and must never appear in
    // operator logs.
    "recoveryCode",
    "recovery_code",
    "recoveryCodes",
    "recovery_codes",
    "codeHash",
    "code_hash",
    // A cire unlock code: the body field an owner POSTs to redeem one
    // (cire/api/src/schemas/unlock-code.ts). A recovery code in form, stored
    // as `unlock_codes.code_hash` (covered above); the raw code moves a
    // wedding to a paid tier, so it never appears in operator logs.
    "unlockCode",

    // --- Email transport credentials ---
    // The bearer secrets in `@shared/email`'s transport configs:
    // `ResendEmailConfig.apiKey` (shared/email/src/resend.ts) and
    // `CloudflareEmailConfig.apiToken` (shared/email/src/cloudflare.ts).
    // cire-api's `ResendEmailSetup` (cire/api/src/lib/resend-email.ts) holds the
    // config beside the reason it logs, so a call site that logs the whole
    // object must still not write the key.
    "apiKey",
    "apiToken",

    // --- Step-up (sudo) tokens ---
    // Short-lived bearer tokens minted by /step-up/*/complete and required
    // by sensitive endpoints (/recovery/generate, /account/email/*). Same
    // secrecy profile as accessToken — anyone who holds one can execute the
    // gated action inside the 5-minute window.
    "stepUpToken",
    "step_up_token",

    // --- TOTP shared secrets (RFC 6238) ---
    // Unlike recovery codes and session tokens, a TOTP secret cannot be stored
    // as a hash — verification needs the raw HMAC key — so the plaintext exists
    // in the process on every enrolment and every verify. `totpSecret` and
    // `otpauthUri` are the wire fields of POST /totp/enroll/begin, which is the
    // one response that carries either; the URI is the worse of the two,
    // because it embeds the whole secret in the shape most likely to be logged.
    // `secretCiphertext` is the column, redacted with them: it is useless
    // without OSN_TOTP_ENCRYPTION_KEY, but the point of encrypting at rest is
    // that the Worker's secrets and its database stay separate trust domains,
    // and a log sink holding both collapses them.
    "totpSecret",
    "totp_secret",
    "otpauthUri",
    "otpauth_uri",
    "secretCiphertext",
    "secret_ciphertext",

    // --- Session metadata ---
    // `ipHash` is HMAC-peppered but still a privacy signal — operators
    // shouldn't routinely see which IP issued which session. `uaLabel` is
    // coarse ("Firefox on macOS") and not secret in itself, but listing raw
    // user-agent strings under this key would be, so we redact both spellings
    // defensively.
    "ipHash",
    "ip_hash",
    "uaLabel",
    "ua_label",

    // --- Security events (M-PK1b) ---
    // `securityEventId` is the public row id for security_events audit rows
    // (osn/db/src/schema/index.ts → securityEvents). It's low-entropy and
    // scoped to the owning account, but pairing it with `accountId` in a
    // log line would let an operator fingerprint which accounts have
    // unacknowledged events. Defensive both-spellings.
    "securityEventId",
    "security_event_id",

    // --- WebAuthn ---
    // `assertion` is the AuthenticationResponseJSON body posted to
    // /passkey/login/complete (osn/core/src/routes/auth.ts:476,607). It
    // carries clientDataJSON + signature material that should never be
    // mirrored back into logs verbatim.
    "assertion",
    // `attestation` is the RegistrationResponseJSON body posted to
    // /passkey/register/complete. Same shape / same rationale as assertion —
    // clientDataJSON + attestationObject should not land in a log line.
    "attestation",
    // User-chosen free-text nickname for a passkey
    // (osn/db/src/schema/index.ts → passkeys.label; PATCH /passkeys/:id body).
    // Labels default to the enrolling device's kind or browser ("Safari on
    // iOS") but are editable; an operator-readable log of "Mom's old iPad" is
    // a privacy regression.
    "passkeyLabel",
    "passkey_label",

    // --- Cross-device login ---
    // `cdlSecret` is the 256-bit random value shared via QR code between
    // device A and device B during cross-device login. SHA-256 hashed at
    // rest — the plaintext must never appear in operator logs.
    "cdlSecret",
    "cdl_secret",

    // --- Emailed links ---
    // `linkSecret` is the 256-bit secret in an emailed link's fragment, posted
    // to /email-link/:requestId/{candidates,confirm}. `claimSecret` is the
    // 256-bit secret the tab that began a flow holds, posted to its status and
    // resend routes; whoever holds it receives the session the flow mints.
    // `retireSecret` is the 256-bit secret a sign-up's begin answers beside
    // it, sent as a later begin's `previous`; it can end the request. All
    // three are stored only as SHA-256 hashes. `pairingCode` is the number
    // the tab that began shows, `pairingCandidates` the list the confirm page
    // offers, `pairingPick` the reader's choice: together they say which
    // candidate is right, which only the tab that began may know. camelCase
    // only: no snake_case spelling exists.
    "linkSecret",
    "claimSecret",
    "retireSecret",
    "pairingCode",
    "pairingCandidates",
    "pairingPick",

    // --- Browser Email Verification API ---
    // `emailVerificationToken` is the issuer-signed token a browser puts in
    // the sign-up form; it names the address and proves the mailbox.
    // `nonceSecret` is what the sign-up tab holds to bind that token to
    // itself. camelCase only: no snake_case spelling exists.
    "emailVerificationToken",
    "nonceSecret",

    // --- ARC token signing keys ---
    // `privateKey` is the parameter name on createArcToken /
    // getOrCreateArcToken (osn/crypto/src/arc.ts). If a service ever logs
    // its config object or an Effect cause referencing the key handle,
    // the key material must not show up.
    "privateKey",
    "private_key",

    // --- PII (per CLAUDE.md observability rules) ---
    // The users table (osn/db/src/schema/index.ts) holds these as actual
    // columns. Policy: log `profileId`, never `email` / `handle` /
    // `displayName`. The deny-list backstops accidental annotations.
    // (Previously `userId`; renamed to `profileId` for multi-account.)
    //
    // `accountId` is the internal auth principal. Leaking it in logs would
    // let an operator correlate two profiles belonging to the same account,
    // breaking the multi-account privacy invariant (P6 audit).
    "accountId",
    "account_id",
    // `familyId` is the session family identifier — all rotated tokens in a
    // refresh chain share this value (Copenhagen Book C2). Leaking it would
    // let an operator correlate sessions across rotation events.
    "familyId",
    "family_id",
    "email",
    "handle",
    "displayName",
    "display_name",

    // --- Cire guest PII + session credential ---
    // Cire (wedding invites) runs its own Cloudflare D1 / R2 and a guest
    // session class entirely separate from OSN auth (see
    // wiki/cire/cire-auth.md). cire/api does not yet carry
    // @shared/observability (no redacted logger) — these entries are the
    // interim guard for the day it adopts the shared logger, and for any
    // cross-service log line that mirrors a cire payload.
    //
    // `cire_session` is the guest claim-code session token (256-bit, the
    // raw value lives in the HttpOnly cookie of the same name; SHA-256
    // hashed in cire's `sessions` table). Same secrecy profile as a refresh
    // token — anyone holding it is the family.
    "cire_session",
    // Guest names — cire `guests.first_name` / `last_name` columns and the
    // RSVP request bodies. Drizzle surfaces camelCase, raw D1 columns are
    // snake_case; both spellings guarded.
    "firstName",
    "first_name",
    "lastName",
    "last_name",
    // `families.family_name` — guest household name.
    "familyName",
    "family_name",
    // `families.public_id` — the family claim CODE (e.g. SHARMA-IVY-QM42).
    // It is a credential, not a public identifier: exchanged at
    // POST /api/claim for a session. Must never appear in operator logs.
    "publicId",
    "public_id",
    // `rsvps.dietary` — free-text dietary requirements. Art. 9
    // special-category: reveals religion (halal/kosher) and health
    // (allergies/coeliac). Highest-sensitivity PII in cire.
    "dietary",
    // `rsvps.dietary_presets` — the same requirements as keys from a closed
    // vocabulary. A key is no less revealing than the sentence it replaced:
    // `halal` and `kosher` name a religious practice outright, `nuts` and
    // `shellfish` a health condition. Structured is not anonymous.
    "dietaryPresets",
    "dietary_presets",
    // `guest_account_links.osn_account_id` — the OSN account principal a cire
    // guest optionally links to (resolved S2S over ARC, never sent to clients).
    // Same secrecy profile as `accountId`: pairing it with a cire household
    // (`family_name`, `public_id`) in a log line is a new cross-system privacy
    // linkage. The plain `accountId` entry above does NOT cover this — matching
    // is exact-key, not substring. `osnProfileId` is intentionally absent:
    // policy treats profile ids as loggable (see the PII note above).
    "osnAccountId",
    "osn_account_id",

    // --- Billing provider credentials and Stripe customer data ---
    // `secretKey` and `webhookSecret` are the Stripe secret key and the
    // endpoint signing secret in `@shared/billing`'s provider config
    // (shared/billing/src/stripe/http.ts, src/stripe/provider.ts), so a logged
    // config never carries either.
    "secretKey",
    "webhookSecret",
    // Stripe objects that reach the Worker carry the paying customer's
    // details, read by nothing (shared/billing/src/stripe/schemas.ts names
    // each): an invoice in an `invoice.paid` body or a reconcile fetch carries
    // the `customer_*` fields; a Checkout session in a
    // `checkout.session.completed` body carries the buyer's whole
    // `customer_details` block; a customer object carries `address`, `email`
    // (covered above) and, when expanded, `tax_ids`. A customer object's bare
    // `name`, `phone` and `shipping` are not on the list: `name` is too broad
    // a key to deny, and the one customer object the package receives is the
    // reply to its own create call, which sets none of them. Matching is
    // exact-key, so `address` also scrubs any other object's `address` key in
    // a log line, such as a venue's — the safe direction.
    "customer_details",
    "customer_address",
    "customer_email",
    "customer_name",
    "customer_phone",
    "customer_shipping",
    "customer_tax_ids",
    "address",
    "tax_ids",
  ].map((k) => k.toLowerCase()),
);

/**
 * A scrubbed log payload — what {@link redact} hands back.
 *
 * The walk below is total, so this enumerates every shape that can come out of
 * it rather than shrugging with `unknown`:
 *
 * - scalars and functions pass through untouched (`typeof !== "object"`),
 * - `Date` is preserved by identity so serializers keep its fidelity,
 * - `Error` becomes a *new* `Error` carrying the original's name, message and
 *   stack, with its own enumerable fields scrubbed,
 * - arrays become arrays of scrubbed values,
 * - everything else becomes a plain record whose denied keys hold
 *   {@link REDACTION_PLACEHOLDER}.
 *
 * `RedactedFunction` is here because a function reaching a log annotation is
 * returned as-is; it is not a shape worth encouraging, just one the walk does
 * not alter.
 */
export type RedactedFunction = (...args: never[]) => void;

export type RedactedValue =
  | string
  | number
  | boolean
  | bigint
  | symbol
  | null
  | undefined
  | Date
  | Error
  | RedactedFunction
  | readonly RedactedValue[]
  | { readonly [key: string]: RedactedValue };

/**
 * Narrow a non-object log value to the scalar half of {@link RedactedValue}.
 *
 * `typeof value !== "object"` leaves TypeScript holding `unknown`, so the
 * branches have to be spelled out. Every `typeof` result is covered, so the
 * final `return` is only reached for a value JavaScript has no type name for —
 * i.e. never.
 */
const isFunction = (value: unknown): value is RedactedFunction => typeof value === "function";

const asScalar = (value: unknown): RedactedValue => {
  // A predicate rather than a `case "function"` arm: `typeof` narrows to the
  // bare `Function` type, which carries no call signature to match on.
  if (isFunction(value)) return value;
  switch (typeof value) {
    case "string":
    case "number":
    case "boolean":
    case "bigint":
    case "symbol":
    case "undefined": {
      return value;
    }
    default: {
      return String(value);
    }
  }
};

/**
 * Returns a deep-copy of `value` with any keys matching the deny-list
 * replaced by `REDACTION_PLACEHOLDER`. Handles nested objects and arrays.
 * Primitives and non-object values pass through unchanged.
 *
 * Does not follow cycles: a value already on the path down is replaced with
 * {@link CIRCULAR_PLACEHOLDER} rather than walked again. It does not throw —
 * a cyclic log entry is a bug, but this function runs *inside the logger*,
 * where a throw kills the fiber that was only trying to log. Marking the
 * cycle reports the same bug without the outage.
 *
 * Fast path: a primitive returns immediately, allocating no WeakSet and
 * walking nothing, so the hot per-request and per-metric log paths stay
 * allocation-free for scalar messages and annotations.
 */
export const redact = (value: unknown): RedactedValue => {
  // Primitive fast path — no allocation, no walk.
  if (value === null) return null;
  if (value === undefined) return undefined;
  if (typeof value !== "object") return asScalar(value);
  if (value instanceof Date) return value;
  return redactInner(value, new WeakSet());
};

const redactInner = (value: unknown, seen: WeakSet<object>): RedactedValue => {
  if (value === null) return null;
  if (value === undefined) return undefined;
  if (typeof value !== "object") return asScalar(value);

  if (seen.has(value as object)) {
    return CIRCULAR_PLACEHOLDER;
  }
  seen.add(value as object);

  if (Array.isArray(value)) {
    return value.map((v) => redactInner(v, seen));
  }

  // Preserve certain well-known objects as-is (they don't have secrets and
  // deep-copying them would lose fidelity).
  if (value instanceof Date) return value;
  if (value instanceof Error) {
    // A real `Error` back, not a record of its fields. The pretty logger prints
    // an Error with its stack, and local stack traces are most of what that
    // logger is wanted for; a `{ name, message }` record loses every frame.
    // Nothing serialized changes: on the JSON path `Logger.formatStructured`
    // has already flattened the value through Effect's own `structuredMessage`
    // before `redact` ever sees it, and the Elysia plugin only reads `.name` /
    // `.message`, which a real Error still answers.
    const out = new Error(value.message);
    // `name` and `stack` are non-enumerable on a native Error. Defining them
    // the same way keeps the clone out of its own `Object.entries` walk, and
    // stops console output growing a spurious `{ name: "Error" }` field.
    Object.defineProperty(out, "name", {
      value: value.name,
      writable: true,
      enumerable: false,
      configurable: true,
    });
    out.stack = value.stack;
    // Own enumerable fields only — the same keys the old `Object.keys` +
    // index-read walked, and what covers an Effect tagged error's `{ _tag, … }`
    // payload. `Object.assign` writes through `[[Set]]`, so a field that
    // shadows `message` lands on the clone's existing non-enumerable slot
    // rather than being printed twice. A `cause` passed as
    // `new Error(msg, { cause })` is non-enumerable and is dropped here,
    // exactly as it always has been.
    const fields: Record<string, RedactedValue> = {};
    for (const [k, v] of Object.entries(value)) {
      if (REDACT_KEYS.has(k.toLowerCase())) {
        fields[k] = REDACTION_PLACEHOLDER;
      } else {
        fields[k] = redactInner(v, seen);
      }
    }
    return Object.assign(out, fields);
  }

  const out: Record<string, RedactedValue> = {};
  // Same own-enumerable-keys walk as the `Error` branch above, and read the
  // same way: `value` is already narrowed to a non-null, non-array object here,
  // so `Object.entries` needs nothing asserted about it.
  for (const [key, val] of Object.entries(value)) {
    if (REDACT_KEYS.has(key.toLowerCase())) {
      out[key] = REDACTION_PLACEHOLDER;
    } else {
      out[key] = redactInner(val, seen);
    }
  }
  return out;
};

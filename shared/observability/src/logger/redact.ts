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
    "authorization",
    "cookie",

    "__host-osn_session",
    "osn_session",

    "accessToken",
    "access_token",
    "refreshToken",
    "refresh_token",
    "idToken",
    "id_token",
    "enrollmentToken",
    "enrollment_token",
    "recoveryCode",
    "recovery_code",
    "recoveryCodes",
    "recovery_codes",
    "codeHash",
    "code_hash",
    "unlockCode",

    "apiKey",
    "apiToken",

    "stepUpToken",
    "step_up_token",

    "totpSecret",
    "totp_secret",
    "otpauthUri",
    "otpauth_uri",
    "secretCiphertext",
    "secret_ciphertext",

    "ipHash",
    "ip_hash",
    "uaLabel",
    "ua_label",

    "securityEventId",
    "security_event_id",

    "assertion",
    "attestation",
    "passkeyLabel",
    "passkey_label",

    "cdlSecret",
    "cdl_secret",

    "linkSecret",
    "claimSecret",
    "retireSecret",
    "pairingCode",
    "pairingCandidates",
    "pairingPick",

    "emailVerificationToken",
    "nonceSecret",

    "privateKey",
    "private_key",

    "accountId",
    "account_id",
    "familyId",
    "family_id",
    "email",
    "handle",
    "displayName",
    "display_name",

    "__Host-cire_session",
    "cire_session",
    "__Host-cire_org_session",
    "cire_org_session",
    "__Host-cire_oidc_tx",
    "cire_oidc_tx",
    "__Host-cire_removal",
    "cire_removal",
    "__Host-pulse_web_session",
    "pulse_web_session",
    "__Host-pulse_oidc_tx",
    "pulse_oidc_tx",
    "firstName",
    "first_name",
    "lastName",
    "last_name",
    "familyName",
    "family_name",
    "publicId",
    "public_id",
    "dietary",
    "dietaryPresets",
    "dietary_presets",
    "textValue",
    "text_value",
    "sharedEvents",
    "shared_events",
    "sharedArea",
    "shared_area",
    "osnAccountId",
    "osn_account_id",

    "replyTo",
    "reply_to",
    "operatorEmail",
    "subjectName",
    "subject_name",

    "secretKey",
    "webhookSecret",
    "anthropicKey",
    "walletId",
    "wallet_id",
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

const isFunction = (value: unknown): value is RedactedFunction => typeof value === "function";

const asScalar = (value: unknown): RedactedValue => {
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

  if (value instanceof Date) return value;
  if (value instanceof Error) {
    const out = new Error(value.message);
    Object.defineProperty(out, "name", {
      value: value.name,
      writable: true,
      enumerable: false,
      configurable: true,
    });
    out.stack = value.stack;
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
  for (const [key, val] of Object.entries(value)) {
    if (REDACT_KEYS.has(key.toLowerCase())) {
      out[key] = REDACTION_PLACEHOLDER;
    } else {
      out[key] = redactInner(val, seen);
    }
  }
  return out;
};

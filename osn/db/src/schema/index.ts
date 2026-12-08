import { sql } from "drizzle-orm";
import {
  sqliteTable,
  text,
  integer,
  index,
  unique,
  uniqueIndex,
  blob,
  check,
} from "drizzle-orm/sqlite-core";

// ---------------------------------------------------------------------------
// Accounts (authentication principal — invisible externally)
// ---------------------------------------------------------------------------

export const accounts = sqliteTable("accounts", {
  id: text("id").primaryKey(), // "acc_" prefix
  // Stored lower case. Two triggers refuse a capital letter A to Z on insert
  // and update. A migration creates them; `src/triggers.ts` copies them for
  // test and local databases.
  email: text("email").notNull().unique(),
  passkeyUserId: text("passkey_user_id").notNull().unique(), // random UUID, opaque WebAuthn user.id (never correlates to accountId)
  maxProfiles: integer("max_profiles").notNull().default(5),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  /**
   * Unix seconds. Non-null when the account is in the soft-deleted (tombstoned)
   * state — Art. 17 erasure has been requested and the row is awaiting
   * hard-delete by the deletion sweeper after the 7-day grace window.
   * Tombstoned accounts cannot mint or refresh access tokens.
   */
  deletedAt: integer("deleted_at"),
  /**
   * Unix seconds. Non-null when the account is under Art. 18 processing
   * restriction (e.g. pending dispute). The account cannot mutate state
   * but data is preserved.
   */
  processingRestrictedAt: integer("processing_restricted_at"),
  /**
   * Unix seconds of the most recent account recovery, written by all three
   * recovery paths — the recovery code, the emailed link and the authenticator
   * code. NULL on an account that has never been recovered.
   *
   * It opens a 72-hour window in which two things are refused: changing the
   * email on a step-up whose factor was the emailed link, and completing a
   * SECOND email or TOTP recovery. The first is the point — the reason
   * `emailChangeAllowedAmr` admits `otp` at all is that the emailed link proves
   * control of the CURRENT mailbox, and after a recovery that mailbox may be
   * the attacker's. The second stops a mailbox holder simply running recovery
   * again once the owner has cleaned up.
   *
   * The recovery-CODE path writes this column but is never refused by the
   * window it opens. A recovery code is a 64-bit secret handed to the user
   * once; capping that path would shut the owner's only unauthenticated door
   * for three days, and it is the one door a mailbox holder cannot open.
   *
   * Cleared by an accepted `POST /recovery/disown`: "this wasn't me" is a
   * statement that the recovery was illegitimate, which is by definition a
   * request to be allowed to recover again. Without that, anyone who reads the
   * mailbox turns one click into a 72-hour lockout of an owner who has just
   * legitimately recovered.
   */
  lastRecoveredAt: integer("last_recovered_at"),
});

export type Account = typeof accounts.$inferSelect;
export type NewAccount = typeof accounts.$inferInsert;

// ---------------------------------------------------------------------------
// Users / Profiles (public-facing identity — the canonical entity everywhere)
// ---------------------------------------------------------------------------

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(), // "usr_" prefix
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id),
    // @handle — immutable social identity. Unique through the named index
    // below, not `.unique()`: drizzle-kit 1.0 drops a column's `.unique()`
    // from what it generates whenever the column has any single-column index
    // as well, so the plain lookup index beside it would erase the constraint.
    handle: text("handle").notNull(),
    displayName: text("display_name"),
    avatarUrl: text("avatar_url"),
    isDefault: integer("is_default", { mode: "boolean" }).notNull().default(false),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    index("users_account_idx").on(t.accountId),
    // B-tree index on handle for prefix search (`handle LIKE 'pre%'`). The
    // UNIQUE constraint already creates an index that SQLite can use for a
    // left-anchored LIKE range scan, but it relies on the column's BINARY
    // collation; declaring the index explicitly documents the access pattern
    // the internal `/graph/internal/profile-search` endpoint depends on and
    // keeps it stable if the unique constraint ever changes shape.
    index("users_handle_idx").on(t.handle),
    uniqueIndex("users_handle_unique").on(t.handle),
    // At most one default profile per account. A writer that makes a profile
    // the default clears the old one in the same batch, or does so only
    // where the account has none.
    uniqueIndex("users_one_default_per_account")
      .on(t.accountId)
      .where(sql`${t.isDefault} = 1`),
  ],
);

export const passkeys = sqliteTable(
  "passkeys",
  {
    id: text("id").primaryKey(), // "pk_" prefix
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id),
    credentialId: text("credential_id").notNull().unique(), // Base64URL from WebAuthn
    publicKey: text("public_key").notNull(), // base64 of Uint8Array
    counter: integer("counter").notNull().default(0),
    transports: text("transports"), // JSON of AuthenticatorTransport[]
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    /**
     * User-editable friendly name for this passkey, editable from Settings →
     * Passkeys. Set at enrolment to a default from fixed words: the kind of
     * an authenticator off the device ("Security key", "Phone or tablet"),
     * else the enrolling browser and system ("Safari on iOS"), else
     * "Passkey", numbered when the account already holds that name ("… #2");
     * `defaultPasskeyLabel` in `@osn/api`. Null on rows written before the
     * default existed.
     */
    label: text("label"),
    /**
     * Unix seconds of the most recent successful authentication or step-up
     * ceremony. Drives the "last used" column in Settings → Passkeys so the
     * user can spot a stale credential at a glance.
     */
    lastUsedAt: integer("last_used_at"),
    /**
     * Authenticator-model UUID from WebAuthn attestation. Not a secret; the
     * FIDO MDS publishes the full list. We keep it so a future migration can
     * name the rows whose `label` is still null from the MDS name map without
     * re-prompting the user.
     */
    aaguid: text("aaguid"),
    /** WebAuthn `backupEligible` bit — does this authenticator support sync? */
    backupEligible: integer("backup_eligible", { mode: "boolean" }),
    /** WebAuthn `backupState` bit — has this credential been synced yet? */
    backupState: integer("backup_state", { mode: "boolean" }),
    /**
     * Unix seconds for the most recent metadata change (rename, counter
     * update, sync-state flip). `createdAt` stays immutable. Indexing
     * `last_used_at` alone would miss renames; a dedicated updatedAt is
     * cleaner than over-reading the hot last_used_at column.
     */
    updatedAt: integer("updated_at"),
    /**
     * How this credential came to exist — the **effective** strength of the
     * ceremony chain behind it, not the raw AMR of one step. One of
     * `webauthn`, `otp`, `totp`, `recovery`; NULL on rows written before this
     * column existed, which read as `webauthn`.
     *
     * `recovery` means no ceremony of the account's own stood behind the
     * enrolment: the restricted-recovery-session bypass, or a registration
     * challenge parked by a deploy older than this column.
     *
     * It exists because a passkey registered a minute ago mints an
     * `amr: ["webauthn"]` step-up indistinguishable from one the user has held
     * for a year. Without this column, any factor `passkeyRegisterAllowedAmr`
     * admits reaches passkey deletion and email change in two hops: step up
     * with that factor, register a credential of your own, then assert IT.
     * `verifyStepUpToken` refuses those two purposes to a credential whose
     * provenance is weaker than the credential it would act on, inside 72
     * hours of its own registration.
     *
     * **Inheritance is effective.** A credential registered under a `webauthn`
     * step-up takes the asserting credential's provenance, so the pivot is not
     * laundered by one more hop — but only while the asserting credential is
     * still inside its own window. Past it the child is stamped `webauthn`,
     * because a parent free to perform the deletion itself cannot be made
     * safer by restricting its children. Raw inheritance would restrict every
     * device in a lineage for the life of the account.
     *
     * @see wiki/osn/step-up.md
     * @see wiki/osn/account-recovery-factors.md
     */
    provenanceAmr: text("provenance_amr"),
  },
  (t) => [index("passkeys_account_id_idx").on(t.accountId)],
);

export type Profile = typeof users.$inferSelect;
export type NewProfile = typeof users.$inferInsert;
export type Passkey = typeof passkeys.$inferSelect;
export type NewPasskey = typeof passkeys.$inferInsert;

// ---------------------------------------------------------------------------
// Social graph
// ---------------------------------------------------------------------------

export const connections = sqliteTable(
  "connections",
  {
    id: text("id").primaryKey(), // "conn_" prefix
    requesterId: text("requester_id")
      .notNull()
      .references(() => users.id),
    addresseeId: text("addressee_id")
      .notNull()
      .references(() => users.id),
    /** pending → accepted | pending → rejected (rejected rows are deleted) */
    status: text("status", { enum: ["pending", "accepted"] })
      .notNull()
      .default("pending"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    unique("connections_pair_idx").on(t.requesterId, t.addresseeId),
    index("connections_requester_idx").on(t.requesterId),
    index("connections_addressee_idx").on(t.addresseeId),
  ],
);

export const blocks = sqliteTable(
  "blocks",
  {
    id: text("id").primaryKey(), // "blk_" prefix
    blockerId: text("blocker_id")
      .notNull()
      .references(() => users.id),
    blockedId: text("blocked_id")
      .notNull()
      .references(() => users.id),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    unique("blocks_pair_idx").on(t.blockerId, t.blockedId),
    index("blocks_blocker_idx").on(t.blockerId),
    index("blocks_blocked_idx").on(t.blockedId),
  ],
);

export type Connection = typeof connections.$inferSelect;
export type NewConnection = typeof connections.$inferInsert;
export type Block = typeof blocks.$inferSelect;
export type NewBlock = typeof blocks.$inferInsert;

// ---------------------------------------------------------------------------
// Service accounts (ARC token S2S auth)
// ---------------------------------------------------------------------------

export const serviceAccounts = sqliteTable("service_accounts", {
  serviceId: text("service_id").primaryKey(), // e.g. "pulse-api", "messaging"
  allowedScopes: text("allowed_scopes").notNull(), // comma-separated: "graph:read,graph:write"
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

export type ServiceAccount = typeof serviceAccounts.$inferSelect;
export type NewServiceAccount = typeof serviceAccounts.$inferInsert;

/**
 * Per-key rows for a service account. Supports multiple active keys during
 * rotation (zero-downtime key roll). Public key material lives here;
 * allowed scopes live in service_accounts.
 *
 * Rotation flow:
 *   1. Register new key row (expiresAt = now + TTL)
 *   2. Service starts signing with new key
 *   3. Old key row expires naturally after tokens bearing it have expired (≤5 min TTL)
 *   4. Optionally revoke old key early by setting revokedAt
 */
export const serviceAccountKeys = sqliteTable(
  "service_account_keys",
  {
    keyId: text("key_id").primaryKey(), // UUID, becomes `kid` in JWT header
    serviceId: text("service_id")
      .notNull()
      .references(() => serviceAccounts.serviceId),
    publicKeyJwk: text("public_key_jwk").notNull(), // JSON-serialised JWK (ES256)
    registeredAt: integer("registered_at", { mode: "timestamp" }).notNull(),
    /** Unix seconds. NULL = key does not expire (pre-distributed stable keys). */
    expiresAt: integer("expires_at"), // nullable — plain seconds, no timestamp mode
    /** Unix seconds. Non-null when the key has been explicitly revoked. */
    revokedAt: integer("revoked_at"), // nullable — plain seconds
  },
  (t) => [index("service_account_keys_service_idx").on(t.serviceId)],
);

export type ServiceAccountKey = typeof serviceAccountKeys.$inferSelect;
export type NewServiceAccountKey = typeof serviceAccountKeys.$inferInsert;

// ---------------------------------------------------------------------------
// Sessions (server-side session store — Copenhagen Book C1)
//
// Refresh tokens are opaque (20 random bytes, hex-encoded, `ses_` prefix).
// The raw token is held by the client; the server stores only the SHA-256
// hash as the primary key. A database leak therefore does not expose valid
// session tokens (same principle as password hashing, but SHA-256 suffices
// because the token already has 160 bits of entropy).
//
// Sliding-window expiry: when less than half the TTL remains, `expiresAt`
// is extended to `now + TTL` on the next verification.
// ---------------------------------------------------------------------------

export const sessions = sqliteTable(
  "sessions",
  {
    /** SHA-256(raw session token), hex-encoded */
    id: text("id").primaryKey(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id),
    /**
     * Session family identifier — all rotated tokens in a refresh chain
     * share this value. Enables reuse detection: if a revoked token's
     * family is seen again, revoke the entire family. Generated once at
     * login (`sfam_` prefix); propagated on rotation.
     */
    familyId: text("family_id").notNull(),
    /** Unix seconds */
    expiresAt: integer("expires_at").notNull(),
    /** Unix seconds */
    createdAt: integer("created_at").notNull(),
    /**
     * Unix seconds — the moment the user actually authenticated on this device
     * (passkey/OTP ceremony). Unlike `createdAt`, this is copied forward across
     * every refresh rotation, so it survives the silent token rotation that
     * `authFetch` performs roughly every access-token expiry. It is the honest
     * `auth_time` for the OIDC provider and the basis for `max_age`/`prompt=login`
     * freshness: a background refresh must not make a weeks-old passkey ceremony
     * read as "just signed in". Nullable for rows created before this column
     * existed — read paths fall back to `createdAt`.
     */
    authenticatedAt: integer("authenticated_at"),
    /**
     * Coarse UA label, e.g. "Firefox on macOS". Derived from the User-Agent
     * header at session-issue time and never stored raw — we keep
     * cardinality bounded to ~browser × OS so Settings UI can render a
     * recognisable device list without turning this into a fingerprint.
     */
    uaLabel: text("ua_label"),
    // The database also holds `ip_hash`, which nothing writes or reads. It is
    // left out here so that no statement names it, and
    // englishstreetventures/osn#2431 drops it (`UNDECLARED_COLUMNS` in
    // tests/ddl-lockstep.test.ts).
    /** Unix seconds. Updated on every successful refresh/verify hit. */
    lastUsedAt: integer("last_used_at"),
    /**
     * Unix seconds, non-null only on a **restricted session** — one that may
     * enrol a passkey and do nothing else: the session account recovery hands
     * out, and the one a sign-up hands the tab that began it before the new
     * account has a passkey.
     *
     * It is the source of truth for **rotation**, not for request-time
     * authorisation. Request-time restriction is carried by the access token's
     * `aud: "osn-recovery"`, which every verifier — including the three
     * services outside this repo that check the token over JWKS — already
     * rejects. This column exists because `refreshTokens` inserts a new row and
     * deletes the old one: without it the restriction would die on the first
     * silent refresh, five minutes in. `refreshTokens` copies it forward from
     * the old row and re-mints with the recovery audience while it is set.
     *
     * It also pins the session's absolute expiry: a restricted row is inserted
     * with `expiresAt === restrictedUntil` and never slides, so a credential
     * with exactly one purpose cannot outlive the window in which that purpose
     * is plausible. `completePasskeyRegistration` clears it, which is what
     * lifts the restriction. NULL on every ordinary session.
     */
    restrictedUntil: integer("restricted_until"),
    /**
     * What a restricted session records: on a recovery session, the RFC 8176
     * `amr` value of the factor that proved the user's identity before it was
     * minted — `otp`, `totp` or `webauthn`; on a sign-up's session before its
     * first passkey, `signup`, which names no ceremony. NULL on every ordinary
     * session, and cleared alongside `restrictedUntil` when the restriction
     * lifts.
     *
     * A recovery session enrols a passkey **past the step-up gate**, and this
     * column is what that bypass rests on: the enrolment path admits it only
     * when the recorded factor is one `passkeyRegisterAllowedAmr` accepts, so
     * the strength of the ceremony behind the session is checked rather than
     * assumed. `signup` is never on that list, and a restricted row with no
     * recorded value admits nothing. `signup` also stamps the new account's
     * first passkey `webauthn`, its own root credential; every other restricted
     * caller's first passkey is `recovery`.
     */
    restrictedAmr: text("restricted_amr"),
    /**
     * Unix seconds when a sign-in on this device's browser replaced the
     * cookie of this session's family and left the family live: only the
     * cancel handle of a deletion job that predates the restore record
     * (`osn/api/src/services/deletion-job-shape.ts`), whose account has no
     * credential left to sign in with. Every other family a sign-in replaces
     * ends. Marked, it renews only for a profile its own account owns, and
     * `GET /authorize` sees no session in it. Copied forward on every
     * rotation, never cleared, so cancelling the deletion does not lift it.
     * NULL on every other session.
     */
    replacedAt: integer("replaced_at"),
  },
  (t) => [
    index("sessions_account_idx").on(t.accountId),
    index("sessions_family_idx").on(t.familyId),
    // Composite index serves ORDER BY last_used_at DESC for
    // listAccountSessions + LRU eviction scan in issueTokens.
    index("sessions_account_last_used_idx").on(t.accountId, t.lastUsedAt),
  ],
);

export type Session = typeof sessions.$inferSelect;
export type NewSession = typeof sessions.$inferInsert;

// ---------------------------------------------------------------------------
// Rotated sessions (Copenhagen Book C2 reuse detection)
//
// One row per session token that `refreshTokens` rotated out, written in the
// same batch as the session that replaces it. A replayed token whose hash is
// here and still live revokes its whole family, unless it arrives within the
// rotation grace window, where it is a concurrent refresh of the same token.
//
// Security state, not account data: never exported, swept by the 6-hourly
// cron once expired, and deleted with the account at hard delete.
// ---------------------------------------------------------------------------

export const rotatedSessions = sqliteTable(
  "rotated_sessions",
  {
    /** SHA-256 of the rotated-out session token, hex: the `sessions.id` it had. */
    tokenHash: text("token_hash").primaryKey(),
    /** The family the token belonged to, which a replay revokes. */
    familyId: text("family_id").notNull(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id),
    /**
     * Unix MILLISECONDS, unlike the seconds the rest of this schema uses: the
     * rotation grace window is 10 s, and whole seconds would shorten it by up
     * to one.
     */
    rotatedAt: integer("rotated_at").notNull(),
    /** Unix milliseconds. Past it the row proves nothing and the sweep deletes it. */
    expiresAt: integer("expires_at").notNull(),
  },
  (t) => [
    index("rotated_sessions_expires_idx").on(t.expiresAt),
    // Account erasure deletes by `account_id`, and a detected reuse deletes
    // the family's rows by `account_id` and `family_id`: one index serves both.
    index("rotated_sessions_account_family_idx").on(t.accountId, t.familyId),
  ],
);

export type RotatedSession = typeof rotatedSessions.$inferSelect;

// ---------------------------------------------------------------------------
// Recovery codes (Copenhagen Book M2)
//
// Single-use account-recovery tokens. Only the SHA-256 hash of the code is
// stored; the raw codes are shown to the user exactly once at generation
// time. Regenerating wipes the previous set (see service.generateRecoveryCodes).
// A successful `consume` revokes all active sessions (the recovery ceremony
// establishes a fresh session anyway).
// ---------------------------------------------------------------------------

export const recoveryCodes = sqliteTable(
  "recovery_codes",
  {
    id: text("id").primaryKey(), // "rec_" prefix
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id),
    /** SHA-256(normalised raw code), hex-encoded */
    codeHash: text("code_hash").notNull().unique(),
    /** Unix seconds. Set when the code is consumed; remains for audit purposes. */
    usedAt: integer("used_at"),
    /** Unix seconds. */
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("recovery_codes_account_idx").on(t.accountId)],
);

export type RecoveryCode = typeof recoveryCodes.$inferSelect;
export type NewRecoveryCode = typeof recoveryCodes.$inferInsert;

// ---------------------------------------------------------------------------
// TOTP credentials (RFC 6238)
//
// The one credential in this schema stored as recoverable ciphertext rather
// than a hash. HMAC verification needs the raw key back, so "store only the
// hash" — what `recovery_codes`, `sessions` and the OIDC codes all do — is not
// available. The secret is therefore AES-GCM encrypted under
// OSN_TOTP_ENCRYPTION_KEY, a Worker secret: the Worker's secrets and its
// database are separate trust domains, so a database dump alone yields no
// working second factor.
//
// See `[[wiki/osn/totp]]`.
// ---------------------------------------------------------------------------

export const totpCredentials = sqliteTable(
  "totp_credentials",
  {
    id: text("id").primaryKey(), // "totp_" prefix
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    /**
     * AES-GCM ciphertext of the raw 20-byte shared secret, with the accountId
     * as additional authenticated data — so a row moved to another account
     * fails to decrypt rather than authenticating the wrong person.
     */
    secretCiphertext: blob("secret_ciphertext", { mode: "buffer" }).notNull(),
    /** The 96-bit nonce for the ciphertext above. Fresh per encryption. */
    iv: blob("iv", { mode: "buffer" }).notNull(),
    /**
     * Which of osn-api's configured encryption keys the ciphertext was written
     * under, as a slot number: 1 when one key is configured, and 1 (previous) /
     * 2 (current) while a rotation is draining.
     *
     * A HINT, not a lookup key. Decryption tries every configured key and takes
     * whichever opens the row, because a rotation stages its two Worker secrets
     * some time apart and in that window a row's stamp and the key it is really
     * under disagree. Nothing reads this column to make a decision, so a stale
     * value costs nothing — and the slot numbers are reused by the next
     * rotation, so it cannot measure a drain either. `last_used_at` does that.
     */
    keyVersion: integer("key_version").notNull().default(1),
    /** User-supplied name for the authenticator. Never used as a secret. */
    label: text("label"),
    /**
     * Unix seconds. NULL until the user proves possession with a first code —
     * an unconfirmed row is not a credential and every read filters on this.
     */
    confirmedAt: integer("confirmed_at"),
    /** Unix seconds. */
    lastUsedAt: integer("last_used_at"),
    /**
     * The RFC 6238 step counter of the last accepted code. §5.2 requires a code
     * to be single use, and a stateless verifier cannot enforce that, so the
     * step lives here: a code is accepted only when its step is strictly
     * greater than this value, and the check and the write are one conditional
     * UPDATE so two concurrent submissions of the same code cannot both pass.
     * Set at enrolment too — the code typed into the enrolment form is a real
     * code and would otherwise stay replayable for the rest of its window.
     */
    lastUsedStep: integer("last_used_step"),
    /** Unix seconds. */
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    index("totp_credentials_account_idx").on(t.accountId),
    // One CONFIRMED credential per account, at the dialect level. Unconfirmed
    // rows are not covered: an abandoned enrolment must not block a retry.
    // The service checks first so the user meets a 409 rather than a
    // constraint violation; this is what holds when two requests race.
    uniqueIndex("totp_credentials_account_confirmed_idx")
      .on(t.accountId)
      .where(sql`${t.confirmedAt} is not null`),
  ],
);

export type TotpCredential = typeof totpCredentials.$inferSelect;
export type NewTotpCredential = typeof totpCredentials.$inferInsert;

// ---------------------------------------------------------------------------
// Email change audit log
//
// Captures completed email-address changes so we can enforce a "max 2 changes
// per 7 days" cap (a soft anti-abuse guard — low enough to curb account-stuff
// churn, high enough to forgive a legitimate typo + correction). Rows stay
// after the window expires for audit purposes; the cap only counts rows
// completed inside the trailing 7-day window.
// ---------------------------------------------------------------------------

export const emailChanges = sqliteTable(
  "email_changes",
  {
    id: text("id").primaryKey(), // "ech_" prefix
    // No `.references(accounts.id)`, deliberately. `hardDeleteAccount`
    // (`osn/api/src/services/account-erasure.ts`) removes the `accounts` row
    // and keeps these rows under Art. 6(1)(c), so the column outlives its
    // parent: a foreign key to it would fail that delete, and with it the
    // whole erasure batch, on a database that enforces foreign keys. The
    // retention sweep (`osn/api/src/services/retention.ts`, on the six-hourly
    // cron) deletes rows 90 days after `completed_at`.
    accountId: text("account_id").notNull(),
    previousEmail: text("previous_email").notNull(),
    newEmail: text("new_email").notNull(),
    /** Unix seconds */
    completedAt: integer("completed_at").notNull(),
  },
  (t) => [
    // Serves the 2-per-7-days cap predicate (accountId filter + completedAt
    // range) as a single index scan instead of an accountId-only scan
    // followed by a filter.
    index("email_changes_account_completed_at_idx").on(t.accountId, t.completedAt),
    // The retention sweep's range: rows past the 90-day window, whatever
    // the account (`osn/api/src/services/retention.ts`).
    index("email_changes_completed_at_idx").on(t.completedAt),
  ],
);

export type EmailChange = typeof emailChanges.$inferSelect;
export type NewEmailChange = typeof emailChanges.$inferInsert;

// ---------------------------------------------------------------------------
// Security events
//
// Out-of-band audit trail for account-level security actions. Every row is
// created alongside the primary action (e.g. recovery-code regeneration) so
// a UI banner can surface "did you do this?" to the account holder even if
// the attacker suppressed the confirmation email.
//
// `kind` is a bounded string enum — see SecurityEventKind in
// @shared/observability/metrics. New kinds get added there first so the
// metric attribute union stays in sync with the schema column.
//
// Rows are created per-event; `acknowledged_at` goes from NULL → unix seconds
// when the user dismisses the banner. We keep acknowledged rows for audit
// (the banner just stops surfacing them).
// ---------------------------------------------------------------------------

export const securityEvents = sqliteTable(
  "security_events",
  {
    id: text("id").primaryKey(), // "sev_" prefix
    // No `.references(accounts.id)`, deliberately. `hardDeleteAccount`
    // (`osn/api/src/services/account-erasure.ts`) removes the `accounts` row
    // and keeps these rows under Art. 6(1)(c), so the column outlives its
    // parent: a foreign key to it would fail that delete, and with it the
    // whole erasure batch, on a database that enforces foreign keys. The
    // retention sweep (`osn/api/src/services/retention.ts`, on the six-hourly
    // cron) deletes rows 12 months after `created_at`.
    accountId: text("account_id").notNull(),
    /**
     * Bounded kind enum — see SecurityEventKind in @shared/observability.
     * Enforced at the service boundary, not the column level, so adding
     * a new kind doesn't require a schema migration.
     */
    kind: text("kind").notNull(),
    /** Unix seconds */
    createdAt: integer("created_at").notNull(),
    /** Unix seconds — NULL while the banner is still surfacing. */
    acknowledgedAt: integer("acknowledged_at"),
    /** HMAC-peppered IP hash of the request that triggered the event (optional). */
    ipHash: text("ip_hash"),
    /** Coarse UA label captured at event time ("Firefox on macOS"). */
    uaLabel: text("ua_label"),
  },
  (t) => [
    // Partial index over the hot "unacknowledged" slice. Acked rows
    // are kept for audit but grow unbounded over time; the Settings banner
    // only reads unacked rows, so excluding acked rows from the index keeps
    // it tiny regardless of history. Column order (account_id, created_at DESC)
    // also satisfies the `ORDER BY created_at DESC` on the list query so
    // SQLite serves the sort from the index instead of materialising it.
    index("security_events_unacked_idx")
      .on(t.accountId, t.createdAt)
      .where(sql`${t.acknowledgedAt} IS NULL`),
    // The retention sweep's range: rows older than the 12-month window,
    // whatever the account (`osn/api/src/services/retention.ts`).
    index("security_events_created_at_idx").on(t.createdAt),
  ],
);

export type SecurityEvent = typeof securityEvents.$inferSelect;
export type NewSecurityEvent = typeof securityEvents.$inferInsert;

// ---------------------------------------------------------------------------
// Organisations
// ---------------------------------------------------------------------------

export const organisations = sqliteTable(
  "organisations",
  {
    id: text("id").primaryKey(), // "org_" prefix
    handle: text("handle").notNull().unique(), // shared namespace with user handles
    name: text("name").notNull(),
    description: text("description"),
    avatarUrl: text("avatar_url"),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id),
    /**
     * Unix seconds when the owner received the organisation by succession —
     * the hard delete of the previous owner's account, or a decline by the
     * member it passed to before — and so may decline it for 30 days. NULL
     * for an owner who created it. Written only with `owner_id`, by those two.
     */
    ownerInheritedAt: integer("owner_inherited_at"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [index("organisations_owner_idx").on(t.ownerId)],
);

export const organisationMembers = sqliteTable(
  "organisation_members",
  {
    id: text("id").primaryKey(), // "orgm_" prefix
    organisationId: text("organisation_id")
      .notNull()
      .references(() => organisations.id),
    profileId: text("profile_id")
      .notNull()
      .references(() => users.id),
    // Two triggers refuse any other value on insert and update. A migration
    // creates them; `src/triggers.ts` copies them for test and local databases.
    role: text("role", { enum: ["admin", "member"] }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    unique("org_members_pair_idx").on(t.organisationId, t.profileId),
    // An organisation's members in succession order: admins first ('admin'
    // sorts before 'member'), then the longest-standing, then by id. The
    // hard delete's successor read walks it and stops at the first member
    // from another account; a read on the organisation alone uses its prefix.
    index("org_members_succession_idx").on(t.organisationId, t.role, t.createdAt, t.id),
    index("org_members_profile_idx").on(t.profileId),
  ],
);

/**
 * An organisation whose billing the billing Worker has still to forget. The
 * statement that queues a row runs in the same batch as the one that deletes
 * the organisation — the owner's delete, a decline that leaves no member from
 * another account, and the hard delete of the owner's account — so an
 * organisation is gone only with its row queued. `osn/api`'s
 * `services/organisation-billing.ts` calls the Worker's `forget` for each row
 * whose organisation no longer exists, and deletes a row only when the Worker
 * answers `ok: true`. No foreign key: the row outlives the organisation.
 */
export const organisationBillingForgets = sqliteTable(
  "organisation_billing_forgets",
  {
    organisationId: text("organisation_id").primaryKey(),
    /** Unix seconds: when the deletion queued it. */
    queuedAt: integer("queued_at").notNull(),
    /** Unix seconds: the last call that did not answer `ok: true`. NULL until one fails. */
    failedAt: integer("failed_at"),
  },
  // The drain's read, two ranges: never-failed rows by `queued_at`, and failed
  // rows by `failed_at`.
  (t) => [index("organisation_billing_forgets_order_idx").on(t.failedAt, t.queuedAt)],
);

export type Organisation = typeof organisations.$inferSelect;
export type NewOrganisation = typeof organisations.$inferInsert;
export type OrganisationMember = typeof organisationMembers.$inferSelect;
export type NewOrganisationMember = typeof organisationMembers.$inferInsert;

// ---------------------------------------------------------------------------
// App enrollments (modular platform opt-in tracking)
//
// One row per (account, app, joined-at). `leftAt` stays NULL while the user
// is currently enrolled. When a user "leaves Pulse" (Flow B) we set leftAt
// rather than deleting the row, preserving an audit trail of join/leave
// history. A re-join writes a new row with a fresh joined_at.
//
// Read pattern: `WHERE account_id = ? AND app = ? AND left_at IS NULL`
// returns at most one row — used by the OSN-level deletion fan-out to know
// which apps to ARC-call and by Pulse to know whether to provision a
// pulse_users row.
// ---------------------------------------------------------------------------

export const appEnrollments = sqliteTable(
  "app_enrollments",
  {
    id: text("id").primaryKey(), // "aenr_" prefix
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id),
    /** App identifier — "pulse" | "zap" (kept loose at the column to allow new apps without migration). */
    app: text("app").notNull(),
    /** Unix seconds — first authenticated interaction with the app. */
    joinedAt: integer("joined_at").notNull(),
    /** Unix seconds. NULL = currently enrolled. Set on app-scoped delete. */
    leftAt: integer("left_at"),
  },
  (t) => [
    index("app_enrollments_account_idx").on(t.accountId),
    index("app_enrollments_active_idx")
      .on(t.accountId, t.app)
      .where(sql`${t.leftAt} IS NULL`),
  ],
);

export type AppEnrollment = typeof appEnrollments.$inferSelect;
export type NewAppEnrollment = typeof appEnrollments.$inferInsert;

// ---------------------------------------------------------------------------
// Deletion jobs (Art. 17 right-to-erasure tombstones)
//
// One row per soft-delete. Row exists for the full 7-day grace window and
// for the post-grace fan-out window until the hard-delete sweeper removes
// the underlying account rows and this job. Idempotent re-requests return
// the existing scheduledFor without inserting a duplicate.
//
// `*_done_at` columns track the fan-out to each app; every account goes to
// every app. The hard-delete sweeper refuses to fire until each is positive
// AND `now >= hard_delete_at`.
// ---------------------------------------------------------------------------

export const deletionJobs = sqliteTable(
  "deletion_jobs",
  {
    /** PK = accountId (one in-flight deletion per account at a time). */
    accountId: text("account_id")
      .primaryKey()
      .references(() => accounts.id),
    /** Unix seconds. */
    softDeletedAt: integer("soft_deleted_at").notNull(),
    /** Unix seconds. softDeletedAt + 7 days. */
    hardDeleteAt: integer("hard_delete_at").notNull(),
    /**
     * Unix seconds when the fan-out finished with Pulse: it answered, or the
     * tier has no Pulse. A positive value is done; NULL is pending, and so is
     * `-1`, which a row written before every account went to every app holds
     * for an app the account was not enrolled in.
     */
    pulseDoneAt: integer("pulse_done_at"),
    /** As `pulseDoneAt`, for Zap. */
    zapDoneAt: integer("zap_done_at"),
    /**
     * As `pulseDoneAt`, for cire. NULL on every row written before the column
     * existed, which reads as pending, so such a job is sent to cire too.
     */
    cireDoneAt: integer("cire_done_at"),
    /** Trigger source — "user_request" | "minor_detected" | "admin". */
    reason: text("reason").notNull().default("user_request"),
    /**
     * The session id (hashed) that requested the deletion. Kept alive
     * during the grace window as the cancellation handle — the user can
     * cancel by re-authenticating with this session. All other sessions
     * for the account are revoked at soft-delete time.
     */
    cancelSessionId: text("cancel_session_id"),
    /**
     * Unix seconds. The moment a sweep began purging the account — the
     * fan-out's first bridge call, or the hard delete — written before it
     * purges anything, and only while this row exists. Once it is set the
     * account cannot be restored: a cancel deletes this row only while it is
     * NULL. Nothing clears it; the row's own delete removes it.
     */
    purgeStartedAt: integer("purge_started_at"),
    /**
     * What a cancel puts back, as JSON written by the soft delete in the
     * statement that inserts this row: `{ "profiles": [{ "id", "handle",
     * "displayName", "avatarUrl" }], "enrollments": ["aenr_…"] }` — each
     * profile as it stood before redaction, and the app enrolments the soft
     * delete closed. NULL on a row written before the column existed; such a
     * row cancels without restoring profiles or enrolments.
     */
    restore: text("restore"),
    /**
     * The person's answers to the deletion's open actions, as JSON keyed by
     * action id: `{ "<action id>": { "choice": string, "successorProfileId"?:
     * string } }`. Only choices the person made are stored; an action with a
     * default and no answer takes its default when the hard delete runs. NULL
     * when there were none.
     */
    choices: text("choices"),
    /**
     * Unix seconds. The last time a hard delete of this account failed. The
     * sweep reads rows with no failure first, then the least recently failed,
     * so a job that keeps failing never stands in front of the rest.
     */
    hardDeleteFailedAt: integer("hard_delete_failed_at"),
    /**
     * A random id the soft delete writes with the row: names this one job, so
     * a cancel that read it removes it and no later job of the account, even
     * one requested in the same second. NULL on a row written before the
     * column existed.
     */
    jobId: text("job_id"),
    /**
     * What each app reported when the fan-out finished with it, as JSON keyed
     * by app: `{ "<app>": { "status": "done", "kept": [{ "what", "erasedOn",
     * "requestUrl" }] } | { "status": "skipped" } }`. `kept` is the app's data
     * that outlives the account, for the email after the hard delete. NULL
     * until the first app finishes.
     */
    appOutcomes: text("app_outcomes"),
    /**
     * The person chose to delete everything: each app takes, for every action
     * it has, the choice that erases their data soonest, and no organisation
     * has a stored answer, so each passes to a successor where one exists.
     */
    deleteEverything: integer("delete_everything", { mode: "boolean" }).notNull().default(false),
    /**
     * Unix seconds. The last time the fan-out failed to finish with an app of
     * this job. The fan-out reads rows with no failure first, then the least
     * recently failed, so a job that keeps failing never stands in front of
     * the rest.
     */
    fanoutFailedAt: integer("fanout_failed_at"),
    /**
     * The hold a replay of the deletion records after a database restore put
     * on this job: a random 32-hex key naming the hold in the operator's list.
     * While it is set, neither deletion sweep reads or claims the job, so a job
     * whose withdrawal the restore may have undone is never purged until the
     * operator releases it, by this key (`services/deletion-replay.ts`). NULL:
     * no hold. A cancel or the hard delete removes the row, and the hold with it.
     */
    replayHold: text("replay_hold"),
    /**
     * Unix milliseconds: the restore point of the replay that last put a hold
     * on this job or wrote it from a record. A rerun of the same replay leaves
     * such a job alone, held or released; a replay of a later restore holds it
     * again. NULL on a job no replay has touched.
     */
    replaySince: integer("replay_since"),
  },
  (t) => [
    // Sweeper scan: rows ready for hard-delete.
    index("deletion_jobs_hard_delete_idx").on(t.hardDeleteAt),
    // The fan-out's read order: never-failed jobs first, then by due date.
    index("deletion_jobs_fanout_order_idx").on(t.fanoutFailedAt, t.hardDeleteAt),
  ],
);

/**
 * osn-api's outbound ARC public keys. Each isolate mints its own key pair and
 * writes the public half here after its first request, whatever the route, and
 * always before it signs anything; `GET /.well-known/arc-jwks.json` serves the
 * newest unexpired rows, and apps verify osn-api's tokens against that set.
 * Deleting a row revokes the key within the apps' five-minute key cache.
 */
export const arcOutboundKeys = sqliteTable(
  "arc_outbound_keys",
  {
    /**
     * The key id, `<uuid>.<expiry>` and, when osn-api holds a kid secret,
     * its MAC (`@shared/crypto/arc-kid`), as the token header carries it.
     */
    keyId: text("key_id").primaryKey(),
    /** The public key, as a JWK JSON string. */
    publicKeyJwk: text("public_key_jwk").notNull(),
    /** Unix seconds. */
    createdAt: integer("created_at").notNull(),
    /**
     * Unix seconds. From this time the key is not served, and apps
     * refuse it once their cached copy lapses.
     */
    expiresAt: integer("expires_at").notNull(),
  },
  (t) => [index("arc_outbound_keys_expires_idx").on(t.expiresAt)],
);

export type ArcOutboundKey = typeof arcOutboundKeys.$inferSelect;

export type DeletionJob = typeof deletionJobs.$inferSelect;
export type NewDeletionJob = typeof deletionJobs.$inferInsert;

// ---------------------------------------------------------------------------
// Handle holds
//
// A deleted account's handles cannot be taken while its deletion is pending
// or for 30 days after the hard delete. One row per held handle. `handle` is
// a keyed hash of the handle (`osn/api/src/lib/handle-hold.ts`), never the
// handle itself: the plain value lives only on the profile and, during the
// window, in the job's restore record. Registration, profile creation and
// organisation creation refuse a handle whose hash has a live row here.
// ---------------------------------------------------------------------------

export const handleHolds = sqliteTable(
  "handle_holds",
  {
    /** Keyed hash of the normalised handle, 64 hex digits. */
    handle: text("handle").primaryKey(),
    /**
     * The account whose deletion holds the handle, while that deletion is
     * pending. A cancel deletes the account's rows; the hard delete clears this
     * and starts the 30 days.
     */
    accountId: text("account_id").references(() => accounts.id),
    /** Unix seconds. NULL while the deletion is pending; the hold ends here. */
    releaseAt: integer("release_at"),
    /** Unix seconds. */
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    index("handle_holds_account_idx").on(t.accountId),
    // The retention sweep's range: holds past their release.
    index("handle_holds_release_idx").on(t.releaseAt),
    // Pending (an account, no release) or released (a release, no account):
    // a row with neither would hold its handle for ever.
    check("handle_holds_state_ck", sql`(account_id IS NULL) <> (release_at IS NULL)`),
    check("handle_holds_handle_ck", sql`length(handle) = 64`),
  ],
);

export type HandleHold = typeof handleHolds.$inferSelect;
export type NewHandleHold = typeof handleHolds.$inferInsert;

// ---------------------------------------------------------------------------
// OIDC relying parties (OAuth 2.1 authorization-code clients)
//
// OSN is the identity provider for every product in the family and for any
// third party that wants to sign users in. Relying parties never call
// `navigator.credentials` themselves — they redirect to `/authorize`, where the
// passkey ceremony runs on the issuer's own origin and the WebAuthn RP ID
// natively matches. That is what lets the provider carry an unbounded number
// of relying parties: Related Origin Requests are capped at five registrable
// labels by client policy, the redirect flow is capped by nothing.
//
// See [[wiki/osn/oidc-provider]].
// ---------------------------------------------------------------------------

export const oauthClients = sqliteTable(
  "oauth_clients",
  {
    id: text("id").primaryKey(), // "oc_" prefix
    /** Public identifier the relying party sends as `client_id`. "cid_" prefix. */
    clientId: text("client_id").notNull().unique(),
    /** Shown on the consent screen. */
    name: text("name").notNull(),
    logoUrl: text("logo_url"),
    /**
     * JSON array of redirect URIs. Matched by exact string equality — no
     * wildcards, no prefix matching, no scheme coercion. An open redirect here
     * hands an attacker every authorization code the client can obtain.
     */
    redirectUris: text("redirect_uris", { mode: "json" }).$type<string[]>().notNull(),
    /**
     * SHA-256(client secret), hex. NULL marks a PUBLIC client (native app or
     * browser SPA) whose only proof of possession is PKCE. Secrets are 256-bit
     * random strings, so a plain SHA-256 is the right hash — the same reasoning
     * that governs session tokens in `sessions.id`. Never store the plaintext.
     */
    clientSecretHash: text("client_secret_hash"),
    /**
     * Sector for pairwise subject derivation. Every client sharing a sector
     * sees the same `sub` for a given profile; clients in different sectors
     * cannot correlate their users against each other. Defaults to the host of
     * the first redirect URI at registration time.
     */
    sectorIdentifier: text("sector_identifier").notNull(),
    /** Space-separated scopes this client may request. Requests beyond it are trimmed. */
    allowedScopes: text("allowed_scopes").notNull().default("openid profile email"),
    /**
     * First-party clients skip the consent screen — the user still picks which
     * profile to present, but is not asked to approve a company they already
     * have an account with. Third-party clients always see consent on first
     * authorization: that screen IS the "choose to link" step.
     */
    isFirstParty: integer("is_first_party", { mode: "boolean" }).notNull().default(false),
    /**
     * The account that registered this client via `POST /oidc/clients`, and
     * the only account allowed to list or disable it. NULL for hand-seeded
     * rows and for clients whose owner was erased (erasure disables the
     * client and severs the link — the row carries no personal data once
     * unlinked).
     */
    ownerAccountId: text("owner_account_id").references(() => accounts.id),
    /** Unix seconds. */
    createdAt: integer("created_at").notNull(),
    /** Unix seconds. Non-null = client is disabled; every request is rejected. */
    disabledAt: integer("disabled_at"),
    /**
     * Where a person removes their data from this app: its own leave screen,
     * which Musubi's Connected apps links as "Remove my data from <name>".
     * Only an operator sets it (the seeds, or a hand step in production); no
     * route writes it. osn-api returns it only while it passes the read rule in
     * `osn/api/src/services/auth/client-links.ts`, so a value that fails the
     * rule is absent, never shown. NULL: the app has no such screen.
     */
    manageDataUrl: text("manage_data_url"),
  },
  (t) => [
    index("oauth_clients_sector_idx").on(t.sectorIdentifier),
    // Serves the owner's "my clients" list and the erasure unlink pass.
    index("oauth_clients_owner_idx").on(t.ownerAccountId),
  ],
);

export type OauthClient = typeof oauthClients.$inferSelect;
export type NewOauthClient = typeof oauthClients.$inferInsert;

// ---------------------------------------------------------------------------
// Authorization codes
//
// Single-use, 60-second, PKCE-bound. Only the SHA-256 of the code is stored,
// so a leaked database row cannot be redeemed. Consumption is a single
// `DELETE ... RETURNING`, which is atomic in SQLite and D1 alike — a
// read-then-delete pair would let two concurrent redemptions both win.
// ---------------------------------------------------------------------------

export const oauthAuthorizationCodes = sqliteTable(
  "oauth_authorization_codes",
  {
    /** SHA-256(raw code), hex. */
    id: text("id").primaryKey(),
    clientId: text("client_id").notNull(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id),
    /** The profile the user chose to present. Drives the pairwise `sub`. */
    profileId: text("profile_id")
      .notNull()
      .references(() => users.id),
    /** Bound at issue; the token exchange must present the identical value. */
    redirectUri: text("redirect_uri").notNull(),
    scope: text("scope").notNull(),
    /** PKCE S256 challenge. `plain` is not accepted, so no method column. */
    codeChallenge: text("code_challenge").notNull(),
    /** Echoed into the id_token. Replay defence owned by the relying party. */
    nonce: text("nonce"),
    /** Unix seconds — when the underlying session was established. */
    authTime: integer("auth_time").notNull(),
    /** Unix seconds. */
    expiresAt: integer("expires_at").notNull(),
    /** Unix seconds. */
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("oauth_codes_expires_idx").on(t.expiresAt)],
);

export type OauthAuthorizationCode = typeof oauthAuthorizationCodes.$inferSelect;
export type NewOauthAuthorizationCode = typeof oauthAuthorizationCodes.$inferInsert;

// ---------------------------------------------------------------------------
// Consent grants
//
// One row per (account, client). Records that the user chose to link this
// account to this relying party, and which profile they present to it. The row
// is what makes `prompt=none` seamless on later visits: the profile is already
// decided, so the redirect resolves without a single interaction.
//
// Auto-recognition, never auto-link — no row is ever written without the user
// approving it on the consent screen.
// ---------------------------------------------------------------------------

export const oauthConsents = sqliteTable(
  "oauth_consents",
  {
    id: text("id").primaryKey(), // "ocs_" prefix
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id),
    clientId: text("client_id").notNull(),
    /** The profile presented to this client. Stable across re-authorizations. */
    profileId: text("profile_id")
      .notNull()
      .references(() => users.id),
    /** Space-separated scopes granted so far. */
    scope: text("scope").notNull(),
    /** Unix seconds. */
    grantedAt: integer("granted_at").notNull(),
    /** Unix seconds. Non-null = the user unlinked; treated as no consent. */
    revokedAt: integer("revoked_at"),
  },
  // The unique `(account_id, client_id)` index already serves every lookup keyed
  // on `account_id` alone via its leftmost prefix, so no separate account index.
  (t) => [unique("oauth_consents_account_client_uq").on(t.accountId, t.clientId)],
);

export type OauthConsent = typeof oauthConsents.$inferSelect;
export type NewOauthConsent = typeof oauthConsents.$inferInsert;

// ---------------------------------------------------------------------------
// Change-notice runs
//
// One row per change notice osn-api has started to send (`POST
// /internal/change-notices/:noticeId/send`). The run walks `accounts` in id
// order, one batch at a time, and this row is how a run that stopped half way
// resumes without skipping anyone or mailing anyone twice: `cursor` is the
// last account a confirmed batch covered, and the `pending_*` columns hold the
// batch in hand under the idempotency key the mail provider dedupes on. No
// address is stored. The finished row is kept as the record that the notice
// went out. See [[change-notices]].
// ---------------------------------------------------------------------------

export const changeNoticeRuns = sqliteTable(
  "change_notice_runs",
  {
    /** The notice's id in osn-api's change-notice registry. */
    noticeId: text("notice_id").primaryKey(),
    /** Unix seconds. The audience is the accounts created at or before it. */
    startedAt: integer("started_at").notNull(),
    /** The highest account id a confirmed batch covered. NULL before the first, and once finished. */
    cursor: text("cursor"),
    /** Addresses the provider accepted. */
    sent: integer("sent").notNull().default(0),
    /** Addresses the provider refused on their own (not deliverable). */
    failed: integer("failed").notNull().default(0),
    /** Unix seconds. Set once no account is left. */
    finishedAt: integer("finished_at"),
    /** Idempotency key of the batch in hand; NULL with every other `pending_*` when none is. */
    pendingKey: text("pending_key"),
    /** The highest account id in that batch. */
    pendingLast: text("pending_last"),
    /** Addresses in it when it was claimed. */
    pendingCount: integer("pending_count"),
    /** Unix seconds. When the key was made; the provider keeps a key 24 hours. */
    pendingSince: integer("pending_since"),
    /** Sends begun under the key. */
    pendingAttempts: integer("pending_attempts"),
    /** Of those, answered with a refusal that sent nothing. */
    pendingRefused: integer("pending_refused"),
    /** `open`, or `unconfirmed`: the outcome cannot be known, and an operator decides. */
    pendingState: text("pending_state"),
  },
  () => [
    // The batch in hand is written and cleared whole.
    check(
      "change_notice_runs_pending_ck",
      sql`(pending_key IS NULL AND pending_last IS NULL AND pending_count IS NULL AND pending_since IS NULL AND pending_attempts IS NULL AND pending_refused IS NULL AND pending_state IS NULL) OR (pending_key IS NOT NULL AND pending_last IS NOT NULL AND pending_count IS NOT NULL AND pending_since IS NOT NULL AND pending_attempts IS NOT NULL AND pending_refused IS NOT NULL AND pending_state IS NOT NULL)`,
    ),
    check(
      "change_notice_runs_state_ck",
      sql`pending_state IS NULL OR pending_state IN ('open', 'unconfirmed')`,
    ),
    check(
      "change_notice_runs_attempts_ck",
      sql`pending_refused IS NULL OR (pending_refused >= 0 AND pending_refused <= pending_attempts)`,
    ),
    // A finished run holds no account id and no batch.
    check(
      "change_notice_runs_finished_ck",
      sql`finished_at IS NULL OR (cursor IS NULL AND pending_key IS NULL)`,
    ),
  ],
);

export type ChangeNoticeRun = typeof changeNoticeRuns.$inferSelect;
export type NewChangeNoticeRun = typeof changeNoticeRuns.$inferInsert;

// ---------------------------------------------------------------------------
// Display-name runs
//
// One row per run of the operator's display-name normalisation (`POST
// /internal/display-names/normalise`), which walks `users` in id order and
// applies the rule of `../display-name.ts` to names stored before it. A run
// starts by deleting every row, which ends every earlier run; `cursor` is the
// last profile a call covered, `''` before the first, and NULL once the run
// has passed every profile. No name is stored. See [[identity-model]].
// ---------------------------------------------------------------------------

export const displayNameSweeps = sqliteTable(
  "display_name_sweeps",
  {
    /** A random UUID osn-api makes when the run starts; it names no one. */
    runId: text("run_id").primaryKey(),
    /** A dry run counts and writes no name. */
    dryRun: integer("dry_run", { mode: "boolean" }).notNull(),
    /** The highest `users.id` a call of this run covered; `''` before the first, NULL once finished. */
    cursor: text("cursor"),
  },
  () => [check("display_name_sweeps_dry_run_ck", sql`dry_run IN (0, 1)`)],
);

export type DisplayNameSweep = typeof displayNameSweeps.$inferSelect;

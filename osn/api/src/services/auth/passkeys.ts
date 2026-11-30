/**
 * Passkey ceremonies: registration begin/complete (step-up gated past the
 * first credential) and login begin/complete, including the discoverable
 * (conditional-UI) flow and the shared assertion verifier.
 */

import { accounts, passkeys, securityEvents, sessions, users } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { commitBatch, jsonEachIn } from "@shared/db-utils";
import { EmailService } from "@shared/email";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { and, eq, inArray } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Effect } from "effect";

import { forkBackground } from "../../lib/background";
import {
  classifyError,
  metricAuthRegisterStep,
  metricPasskeyLoginDiscoverable,
  metricRecoveryPasskeyReclaim,
  metricSecurityEventRecorded,
  metricSessionSecurityInvalidation,
  withAuthLogin,
} from "../../metrics";
import {
  CHALLENGE_CLAIM_MARGIN_MS,
  CHALLENGE_TTL_MS,
  DELETED_HANDLE_PREFIX,
  MAX_PASSKEYS_PER_ACCOUNT,
  RECOVERY_COOLDOWN_MS,
  RECOVERY_ENROLMENT_PASSKEY_CEILING,
} from "./constants";
import type { AuthContext } from "./context";
import { AuthError, type CoordinationError, DatabaseError } from "./errors";
import { genId, MAX_IDENTIFIER_LENGTH, normaliseIdentifier, now, probeAccountId } from "./helpers";
import { recordAssertion } from "./passkey-counter";
import { defaultPasskeyLabel } from "./passkey-label";
import type { ProfilesModule } from "./profiles";
import type { SecurityEventsModule } from "./security-events";
import type { SessionsModule } from "./sessions";
import type { StepUpModule } from "./step-up";
import { storeCall } from "./store-call";
import type { TokensModule } from "./tokens";
import type {
  PasskeyProvenance,
  ProfileWithEmail,
  PublicProfile,
  SessionMeta,
  TokenSet,
} from "./types";
import { toPublicProfile } from "./types";
import {
  creationOptions,
  type CreationOptions,
  requestOptions,
  type RequestOptions,
  storedTransports,
} from "./webauthn-options";

// Hoisted — a TextEncoder is stateless, so one module-level instance
// serves every registration ceremony instead of allocating per call.
const textEncoder = new TextEncoder();

/**
 * The challenge the authenticator signed, from the assertion's
 * `clientDataJSON` (base64url JSON with a `challenge` field), or null when it
 * cannot be read. Read here only to find which challenge to check; the
 * verifier then holds the signature to it.
 */
function signedChallenge(assertion: AuthenticationResponseJSON): string | null {
  const encoded: unknown = assertion.response?.clientDataJSON;
  if (typeof encoded !== "string") return null;
  try {
    const clientData: unknown = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    const challenge =
      typeof clientData === "object" && clientData !== null
        ? (clientData as { challenge?: unknown }).challenge
        : undefined;
    return typeof challenge === "string" ? challenge : null;
  } catch {
    return null;
  }
}

export function createPasskeysModule(
  ctx: AuthContext,
  profiles: ProfilesModule,
  tokens: TokensModule,
  sessions_: SessionsModule,
  stepUp: StepUpModule,
  securityEventsModule: SecurityEventsModule,
) {
  const { config, stores, hashIp, serverMac, challengeClaims, passkeyRegisterAllowedAmr } = ctx;
  const { resolveIdentifier, findDefaultProfile } = profiles;
  const { issueTokens, liftSessionRestriction } = tokens;
  const { invalidateOtherAccountSessions } = sessions_;
  const { verifyStepUpForPasskeyRegister } = stepUp;
  /** See {@link SecurityEventsModule.notifySecurityEventByAccountId}. */
  const notifyPasskeyRegisteredByAccountId = (accountId: string) =>
    securityEventsModule.notifySecurityEventByAccountId(
      accountId,
      "passkey_register",
      "passkey-added",
      {},
    );

  /**
   * What the caller's own restricted session lets this enrolment do, from one
   * read of its row: the row must be this account's, restricted and inside its
   * deadline (checked here because `liveSessionRows`, which is how the route
   * names this session, has no expiry term of its own), or it lets nothing.
   *
   * - `bypass`: a restricted **recovery** session may enrol past the step-up
   *   gate. The bypass rests on the ceremony that minted the session — an
   *   email OTP or a TOTP code at a strength `passkeyRegisterAllowedAmr`
   *   admits — so it is decided by the factor recorded on the row, never by
   *   the token's audience. A row with no factor, a factor outside the
   *   allow-list, or a sign-up's `signup`, admits nothing.
   * - `signUp`: the row is a sign-up's session before its first passkey, which
   *   records `signup` and nothing else does. Read positively, so a row with
   *   no factor never counts as one.
   */
  const callerRestriction = (
    accountId: string,
    sessionHash: string,
  ): Effect.Effect<{ bypass: boolean; signUp: boolean }, DatabaseError, Db> =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({
              restrictedUntil: sessions.restrictedUntil,
              restrictedAmr: sessions.restrictedAmr,
            })
            .from(sessions)
            .where(and(eq(sessions.id, sessionHash), eq(sessions.accountId, accountId)))
            .limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      const row = rows[0];
      const none = { bypass: false, signUp: false };
      if (!row || row.restrictedUntil === null || row.restrictedAmr === null) return none;
      if (row.restrictedUntil <= Math.floor(Date.now() / 1000)) return none;
      return {
        bypass: passkeyRegisterAllowedAmr.has(row.restrictedAmr),
        signUp: row.restrictedAmr === "signup",
      };
    });

  const beginPasskeyRegistration = (
    accountId: string,
    /**
     * Required unless the caller enrols with no step-up: a restricted session
     * enrolling the account's first passkey (a sign-up's, or a recovery's), a
     * restricted recovery session the bypass admits, or an ordinary session
     * enrolling the first passkey within 72 hours of a recovery (a recovery
     * code's). An ordinary session on an account with no passkey otherwise
     * steps up by email or authenticator app, as for any other passkey.
     * Verified below after the existingPasskeys read.
     */
    stepUpToken?: string,
    /**
     * The hashed id of the caller's own **restricted session** — a recovery's,
     * or a sign-up's before its first passkey — set only when
     * `resolvePasskeyEnrollPrincipal` accepted the `osn-recovery` audience and
     * the route could name the session behind it (from the cookie or the
     * token's `osn_sid`). A recovery session can take the caller past the
     * step-up gate below, deliberately: losing a phone does not delete its
     * passkey row, so the account almost always still has ≥1 credential and
     * the gate would make recovery impossible in exactly the case recovery is
     * for. A sign-up's session never can; its first passkey needs no gate.
     *
     * A hash is a request, not a grant. `callerRestriction` decides, on what
     * the session row records — so the bypass is worth
     * exactly what the ceremony behind the session was worth, and an
     * unresolvable or inadmissible session simply falls back to needing a
     * step-up token.
     *
     * The alternative — letting a restricted session mint step-up tokens —
     * would open `/recovery/generate`, `DELETE /account`, `GET /account/export`
     * and `/account/email/:requestId/complete` along with it.
     *
     * The per-account passkey cap does NOT refuse this enrolment — a refusal
     * here is an account nobody can reach again. `complete` reclaims what this
     * recovery episode itself lent instead, which is what keeps the count from
     * ratcheting; see `RECOVERY_ENROLMENT_PASSKEY_CEILING`. Every other caller
     * is refused at the cap unchanged.
     */
    caller?: { readonly recoverySessionHash: string },
  ): Effect.Effect<
    { options: CreationOptions },
    AuthError | DatabaseError | CoordinationError,
    Db
  > =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      // Look up the account row (for passkeyUserId) and default profile (for display name)
      const [accountResult, profileResult, existingPasskeys] = yield* Effect.all(
        [
          Effect.tryPromise({
            try: () => db.select().from(accounts).where(eq(accounts.id, accountId)).limit(1),
            catch: (cause) => new DatabaseError({ cause }),
          }),
          Effect.tryPromise({
            try: () => db.select().from(users).where(eq(users.accountId, accountId)).limit(1),
            catch: (cause) => new DatabaseError({ cause }),
          }),
          Effect.tryPromise({
            try: () => db.select().from(passkeys).where(eq(passkeys.accountId, accountId)),
            catch: (cause) => new DatabaseError({ cause }),
          }),
        ],
        { concurrency: "unbounded" },
      );
      const account = accountResult[0];
      const profile = profileResult[0];
      if (!account || !profile) {
        return yield* Effect.fail(new AuthError({ message: "Account not found" }));
      }

      // Whether the restricted-recovery-session bypass applies. Resolved BEFORE
      // the cap check, because whether the cap applies at all depends on it —
      // and resolving it costs one indexed read of the caller's own session row,
      // never a single-use token, so hoisting it above the cap preserves the
      // property the ordering exists for: a capped user must not burn a step-up
      // for nothing.
      const restriction = caller
        ? yield* callerRestriction(accountId, caller.recoverySessionHash)
        : { bypass: false, signUp: false };
      const recoveryEnrolment = existingPasskeys.length > 0 && restriction.bypass;
      // A sign-up's session enrolling the new account's first passkey: the
      // account's own root credential, with no recovery behind it.
      const signUpEnrolment = existingPasskeys.length === 0 && restriction.signUp;

      // Refuse to mint options past the per-account cap. Checked
      // BEFORE the step-up gate so a user who's already at the cap
      // doesn't burn a single-use step-up token for nothing.
      //
      // A recovery-session enrolment is not held to the cap at all, and is not
      // refused at any count. An account that has lost every device cannot enrol
      // past the cap and cannot delete to make room — `passkeyDeleteAllowedAmr`
      // is WebAuthn-only and a restricted session cannot mint a step-up — so a
      // count-based refusal here is an account nobody can reach again. What
      // bounds the count instead is the reclaim in `complete`, which takes back
      // the slots THIS recovery episode lent; and what bounds the growth when
      // there is nothing of its own to take back is the recovery cooldown, one
      // episode per RECOVERY_COOLDOWN_MS.
      if (!recoveryEnrolment && existingPasskeys.length >= MAX_PASSKEYS_PER_ACCOUNT) {
        return yield* Effect.fail(
          new AuthError({ message: "Passkey limit reached for this account" }),
        );
      }

      // Who may enrol without a fresh step-up token, and what the credential
      // this ceremony produces will be stamped with. A stolen access token
      // alone must never bind a new authenticator, so everyone else needs one.
      //
      // - Sign-up's bootstrap: a restricted row marked `signup` enrolling an
      //   account with no passkey. `webauthn`: the account's root of trust,
      //   with nothing older for it to be weaker than and no recovery behind
      //   it. Stamping it from the sign-up link would taint every credential
      //   the account ever derives from it, because provenance is inherited.
      // - A restricted recovery session: on an account with no passkey, or
      //   with one when its recorded factor the register allow-list admits
      //   (`caller.recoverySessionHash` above). `recovery`: no ceremony of the
      //   account's own stands behind it.
      // - An ordinary session on an account with no passkey, inside the 72
      //   hours a recovery stamped on the account: the session a recovery code
      //   signs in with, which spent the code and is the account's only way to
      //   a first passkey when it has no mailbox or authenticator app left.
      //   `recovery`, for the same reason.
      //
      // Any other caller steps up, on an account with no passkey as on one
      // with some, and its credential is stamped by the step-up that let it
      // in. An ordinary session on an account with no passkey and no recent
      // recovery was not handed out by sign-up or recovery (an earlier osn-api
      // wrote it, or a deletion was cancelled), so its first passkey is never
      // `webauthn` on its own say. A `recovery` stamp keeps the hold on
      // removing an app's data, changing the email and removing an older
      // passkey: none of them may start from such a credential at full
      // strength.
      const recentlyRecovered =
        account.lastRecoveredAt !== null &&
        Date.now() - account.lastRecoveredAt * 1000 < RECOVERY_COOLDOWN_MS;
      const firstPasskey = existingPasskeys.length === 0;
      const bypass = caller ? firstPasskey || recoveryEnrolment : firstPasskey && recentlyRecovered;
      let provenanceAmr: PasskeyProvenance =
        (caller && !signUpEnrolment) || recentlyRecovered ? "recovery" : "webauthn";
      if (!bypass) {
        if (!stepUpToken) {
          return yield* Effect.fail(new AuthError({ message: "Step-up required" }));
        }
        provenanceAmr = yield* verifyStepUpForPasskeyRegister(accountId, stepUpToken);
      }

      // The authenticator keeps this label for the credential's life, so a
      // profile the soft delete renamed (`deleted_…`) is labelled with the
      // account's email rather than a name a cancel would replace.
      const label = profile.handle.startsWith(DELETED_HANDLE_PREFIX)
        ? account.email
        : `@${profile.handle}`;

      const options = yield* Effect.tryPromise({
        try: () =>
          generateRegistrationOptions({
            rpName: config.rpName,
            rpID: config.rpId,
            // A copy, so the bytes sit on a plain ArrayBuffer whichever runtime
            // typed the encoder.
            userID: new Uint8Array(textEncoder.encode(account.passkeyUserId)),
            userName: label,
            userDisplayName: profile.displayName ?? label,
            attestationType: "none",
            excludeCredentials: existingPasskeys.map((pk) => ({
              id: pk.credentialId,
              transports: storedTransports(pk.transports),
            })),
            // `residentKey: "preferred"` admits FIDO2 security keys without
            // a resident-key slot (they register as non-discoverable and
            // still work for identified login). `userVerification: "required"`
            // keeps the factor strength at "something you have + something
            // you are/know" — obsolete UP-only U2F tokens cannot register,
            // which is intentional: they would subsequently fail the
            // verifier's `requireUserVerification: true` anyway (options
            // and verify must agree).
            authenticatorSelection: {
              residentKey: "preferred",
              userVerification: "required",
            },
          }).then(creationOptions),
        catch: (cause) => new AuthError({ message: String(cause) }),
      });

      yield* storeCall(stores.registrationChallenges, "set", () =>
        stores.registrationChallenges.set(
          accountId,
          {
            challenge: options.challenge,
            expiresAt: Date.now() + CHALLENGE_TTL_MS,
            // Decided here because this is where the step-up is verified and
            // where the recovery bypass is granted; written at `complete`,
            // where the row exists. The entry is how it travels.
            provenanceAmr,
            // Which cap `complete` holds the ceremony to. Trusted there without
            // re-reading the session row, and bounded by the two deadlines that
            // already bracket this ceremony: the challenge's own CHALLENGE_TTL_MS
            // and the restricted session's 15-minute absolute expiry.
            recoveryEnrolment,
            signUpEnrolment,
          },
          CHALLENGE_TTL_MS,
        ),
      );

      return { options };
    });

  // -------------------------------------------------------------------------
  // Passkey: complete registration
  // -------------------------------------------------------------------------

  const completePasskeyRegistration = (
    accountId: string,
    attestation: RegistrationResponseJSON,
    /**
     * Hashed session id of the caller, so all OTHER sessions for this
     * account can be revoked (H1) while the caller survives. The route
     * resolves it via `classifyCallerSession` — from the HttpOnly cookie
     * when one names a live row, otherwise from the access token's
     * `osn_sid` binding. Either way it is server-derived, never
     * user-supplied body input, so an attacker holding only an access
     * token cannot skip H1 invalidation by omitting a field.
     */
    callerSessionHash: string | null,
    /** IP + UA for the security_events row. Best-effort; omitted in tests. */
    eventMeta?: SessionMeta,
  ): Effect.Effect<
    { passkeyId: string },
    AuthError | DatabaseError | CoordinationError,
    Db | EmailService
  > =>
    Effect.gen(function* () {
      // Read and removed in one call, so of two presentations of one
      // attestation at once only one reaches verification.
      const entry = yield* storeCall(stores.registrationChallenges, "take", () =>
        stores.registrationChallenges.take(accountId),
      );
      if (!entry || Date.now() > entry.expiresAt) {
        return yield* Effect.fail(new AuthError({ message: "Challenge expired or not found" }));
      }

      const verification = yield* Effect.tryPromise({
        try: () =>
          verifyRegistrationResponse({
            response: attestation,
            expectedChallenge: entry.challenge,
            expectedOrigin: config.origin,
            expectedRPID: config.rpId,
          }),
        catch: (cause) => new AuthError({ message: String(cause) }),
      });

      if (!verification.verified || !verification.registrationInfo) {
        return yield* Effect.fail(new AuthError({ message: "Passkey registration not verified" }));
      }

      // Library-version-tolerant read of the optional WebAuthn fields. The
      // bounded fields (id/publicKey/counter/transports) are stable across
      // @simplewebauthn/server versions; aaguid + backup flags moved around
      // between majors and we don't want the build to pin to a point release.
      const info = verification.registrationInfo as typeof verification.registrationInfo & {
        aaguid?: string;
        credentialBackedUp?: boolean;
        credentialDeviceType?: "singleDevice" | "multiDevice";
      };
      const aaguid = typeof info.aaguid === "string" ? info.aaguid : null;
      const backedUp = info.credentialBackedUp ?? null;
      const eligible = info.credentialDeviceType === "multiDevice";
      const { db } = yield* Db;
      const id = genId("pk_");
      const ts = now();
      const nowSec = Math.floor(ts.getTime() / 1000);

      // Write the audit row in the SAME transaction as the passkey
      // insert so a signed-out attacker who skips the notification path
      // still leaves a row in security_events for the user to discover.
      const securityEventRow: typeof securityEvents.$inferInsert = {
        id: genId("sev_"),
        accountId,
        kind: "passkey_register",
        createdAt: nowSec,
        acknowledgedAt: null,
        ipHash: eventMeta?.ip ? hashIp(eventMeta.ip) : null,
        uaLabel: eventMeta?.uaLabel ?? null,
      };

      // An entry parked by a deploy older than the flag carries no answer.
      // Read it as `false` — the ordinary cap, which is the restrictive one.
      const recoveryEnrolment = entry.recoveryEnrolment ?? false;

      // Cap enforcement. `beginPasskeyRegistration` already refuses
      // past the limit; this is the belt-and-braces check. D1 has no interactive
      // transaction, so the count read runs first and the passkey + audit insert
      // commit as one atomic batch. A pair of completes racing the cap could
      // exceed it by one — a benign over-count, not a security exposure (the
      // begin-side check is the primary guard).
      const passkeyCount = yield* Effect.tryPromise({
        try: () =>
          db
            .select({
              id: passkeys.id,
              createdAt: passkeys.createdAt,
              provenanceAmr: passkeys.provenanceAmr,
              label: passkeys.label,
            })
            .from(passkeys)
            .where(eq(passkeys.accountId, accountId)),
        catch: (cause) => new DatabaseError({ cause }),
      });

      // Which credentials, if any, this enrolment pays for its slot with.
      //
      // Decided HERE rather than replayed from `begin`: the two reads are up to
      // CHALLENGE_TTL_MS apart, and in between the account can gain or lose
      // credentials on paths this ceremony knows nothing about. The counter is
      // emitted from this decision alone, so one ceremony counts once.
      //
      // A candidate is a credential THIS RECOVERY EPISODE lent: `recovery`
      // provenance AND created at or after `accounts.last_recovered_at`, which
      // the recovery that minted this session stamped. Nothing that predates the
      // recovery is ever taken, and that is the whole rule.
      //
      // Provenance alone is not enough, and the difference is the security
      // property. `provenance_amr` is stamped at insert and never updated, so a
      // `recovery` row keeps that value for the life of the account — long after
      // the restriction it names has expired and the credential has become the
      // owner's real, daily device. Worse, the cooldown puts the earliest second
      // recovery at the moment the first lent credential matures, so a
      // provenance-only filter meets exactly one candidate in the case that
      // actually occurs: the matured one. Deleting it hands a mailbox-only
      // attacker the owner's last working credential, with no step-up presented
      // anywhere. The episode bound is what refuses that, and it mirrors W2 in
      // `step-up.ts`: a recovery may act on what it produced, not on what it
      // found.
      //
      // A NULL `last_recovered_at` yields no candidates at all. That is the
      // fail-closed answer: with no recorded recovery there is nothing this
      // episode can prove it lent.
      let reclaimIds: readonly string[] = [];
      if (recoveryEnrolment) {
        const surplus = passkeyCount.length + 1 - RECOVERY_ENROLMENT_PASSKEY_CEILING;
        if (surplus > 0) {
          const [account] = yield* Effect.tryPromise({
            try: () =>
              db
                .select({ lastRecoveredAt: accounts.lastRecoveredAt })
                .from(accounts)
                .where(eq(accounts.id, accountId))
                .limit(1),
            catch: (cause) => new DatabaseError({ cause }),
          });
          const recoveredAt = account?.lastRecoveredAt ?? null;
          const candidates =
            recoveredAt === null
              ? []
              : passkeyCount
                  .filter(
                    (pk) =>
                      pk.provenanceAmr === "recovery" &&
                      Math.floor(pk.createdAt.getTime() / 1000) >= recoveredAt,
                  )
                  // `created_at` is unix seconds, so rows written in the same
                  // second tie. `id` breaks the tie deterministically — it is
                  // random, not monotonic, so it orders nothing by time; two tied
                  // rows are from the same instant and either is equally safe to
                  // take. Newest first among what is left, which are all rows
                  // this one episode lent.
                  .toSorted(
                    (a, b) =>
                      b.createdAt.getTime() - a.createdAt.getTime() ||
                      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
                  );
          reclaimIds = candidates.slice(0, surplus).map((pk) => pk.id);
        }
        // Never a refusal. Where the surplus cannot be paid for, the threshold
        // gives way and the account ends above it — because the alternative is
        // taking a credential that may be the only one the owner can still use,
        // and the alternative to THAT is an account nobody can reach, which is
        // the failure this whole path exists to remove. What bounds the growth
        // is the cooldown: one episode, and so at most one unpaid credential,
        // per RECOVERY_COOLDOWN_MS.
        metricRecoveryPasskeyReclaim(
          surplus <= 0
            ? "headroom_used"
            : reclaimIds.length === surplus
              ? "reclaimed"
              : "ceiling_yielded",
        );
      } else if (passkeyCount.length >= MAX_PASSKEYS_PER_ACCOUNT) {
        return yield* Effect.fail(
          new AuthError({ message: "Passkey limit reached for this account" }),
        );
      }

      // The reclaim rides in the SAME batch as the insert that pays for it, so
      // no interleaving leaves the account one credential down. No survivor-count
      // guard is needed the way `revokeDisownedRecovery` needs one: this deletes
      // n and inserts 1 together, n never exceeds the surplus over the ceiling,
      // and it fires only when there IS a surplus — so the account lands on the
      // ceiling at worst, and the "≥1 passkey" invariant holds by construction
      // rather than by check.
      // The default name, kept apart from every passkey the account keeps:
      // one reclaimed in this batch frees its name.
      // The route takes the attestation as any JSON and the library passes
      // these two fields through unchecked: a shape other than a string and
      // a list of strings names nothing and stores nothing, so the User-Agent
      // names the passkey and no later ceremony reads a broken row.
      const reportedAttachment: unknown = attestation.authenticatorAttachment;
      const reportedTransports: unknown = info.credential.transports;
      const transports = Array.isArray(reportedTransports)
        ? reportedTransports.filter((t): t is string => typeof t === "string")
        : null;
      const label = defaultPasskeyLabel(
        {
          attachment: typeof reportedAttachment === "string" ? reportedAttachment : null,
          transports,
          uaLabel: eventMeta?.uaLabel,
        },
        new Set(
          passkeyCount
            .filter((pk) => !reclaimIds.includes(pk.id))
            .flatMap((pk) => (pk.label === null ? [] : [pk.label])),
        ),
      );

      const reclaimStatements: BatchItem<"sqlite">[] =
        reclaimIds.length > 0
          ? [
              db
                .delete(passkeys)
                .where(
                  and(
                    eq(passkeys.accountId, accountId),
                    inArray(passkeys.id, jsonEachIn(reclaimIds)),
                  ),
                ),
              db.insert(securityEvents).values({
                id: genId("sev_"),
                accountId,
                kind: "passkey_reclaimed",
                createdAt: nowSec,
                acknowledgedAt: null,
                ipHash: eventMeta?.ip ? hashIp(eventMeta.ip) : null,
                uaLabel: eventMeta?.uaLabel ?? null,
              }),
            ]
          : [];

      yield* Effect.tryPromise({
        try: () =>
          commitBatch(db, [
            ...reclaimStatements,
            db.insert(passkeys).values({
              id,
              accountId,
              credentialId: info.credential.id,
              publicKey: Buffer.from(info.credential.publicKey).toString("base64"),
              counter: info.credential.counter,
              transports: transports && transports.length > 0 ? JSON.stringify(transports) : null,
              createdAt: ts,
              label,
              // An entry parked before this column existed carries no
              // provenance. Stamp the most restrictive value rather than
              // failing a ceremony the user is halfway through: a credential
              // that waits 72 hours is a nuisance, one that cannot be
              // registered at all during a rolling deploy is an outage.
              provenanceAmr: entry.provenanceAmr ?? "recovery",
              lastUsedAt: null,
              aaguid,
              backupEligible: eligible,
              backupState: backedUp,
              updatedAt: nowSec,
            }),
            db.insert(securityEvents).values(securityEventRow),
            // Enrolling a passkey is the one thing a restricted session can
            // do, and the user has just done it, so the caller's session
            // becomes an ordinary one here; from its next `/token` grant the
            // access token carries the ordinary audience. In this batch, after
            // the insert, so on D1 the passkey and the lift commit together:
            // no account is left with a passkey beside a session still
            // restricted. Matches nothing for an ordinary caller; with no
            // caller session there is nothing to keep, and the branch below
            // ends every session instead.
            ...(callerSessionHash
              ? [liftSessionRestriction(db, accountId, callerSessionHash, nowSec)]
              : []),
          ]),
        catch: (cause) => new DatabaseError({ cause }),
      });

      metricSecurityEventRecorded("passkey_register");
      // The sign-up funnel's last step: a new account's first passkey, so
      // `complete` minus this counts the sign-ups that never got one.
      if (entry.signUpEnrolment === true) metricAuthRegisterStep("passkey_enroll");
      if (reclaimIds.length > 0) {
        metricSecurityEventRecorded("passkey_reclaimed");
      }

      // Invalidate all other sessions on passkey registration.
      // An attacker who stole a session token cannot persist after the
      // legitimate user adds a passkey.
      //
      // The caller's own session comes from the cookie when one names a live
      // row, and otherwise from the access token's `osn_sid` binding — a
      // cross-origin Bearer call, a cookie-stripping proxy or a native client
      // all land on the second path and must NOT be treated as sessionless.
      if (callerSessionHash) {
        yield* invalidateOtherAccountSessions(accountId, callerSessionHash);
      } else {
        // The caller has no identifiable session at all — no cookie, and
        // either no `osn_sid` in the access token or one that matches no live
        // session row. Previously this branch was a silent no-op — H1
        // invalidation was skipped entirely, so a stolen session survived the
        // very enrolment that is supposed to evict it. Nuke EVERY session on
        // the account (there is genuinely no "self" to preserve), log the
        // anomaly out-of-band, and emit the canonical invalidation metric so
        // the H1 dashboard still records the event.
        yield* Effect.logWarning("auth.passkey.register: nuking all sessions (no caller session)");
        yield* Effect.tryPromise({
          try: () => db.delete(sessions).where(eq(sessions.accountId, accountId)),
          catch: (cause) => new DatabaseError({ cause }),
        });
        metricSessionSecurityInvalidation("passkey_register");
      }

      // Best-effort email notification. Forked daemon — failure
      // logged but never rolls back the enrolment. 10s timeout matches
      // passkey_delete / recovery_code_* paths.
      yield* forkBackground(
        notifyPasskeyRegisteredByAccountId(accountId).pipe(
          Effect.timeout("10 seconds"),
          Effect.catch(() => Effect.void),
        ),
      );

      // A credential vanished that the account holder never asked to lose, so
      // they are told separately from the one that was added. The
      // `passkey-removed` copy — "it was you, or investigate" — is the right
      // words here rather than a reuse of convenience: whoever reads this did
      // not perform the removal, and investigating is exactly what they should
      // do if the recovery behind it was not theirs.
      if (reclaimIds.length > 0) {
        yield* forkBackground(
          securityEventsModule
            .notifySecurityEventByAccountId(accountId, "passkey_reclaimed", "passkey-removed", {})
            .pipe(
              Effect.timeout("10 seconds"),
              Effect.catch(() => Effect.void),
            ),
        );
      }

      return { passkeyId: id };
    });

  // -------------------------------------------------------------------------
  // Passkey: begin login
  // -------------------------------------------------------------------------

  /**
   * M-PK: passkey login `begin` supports two flows:
   *
   *  1. **Identifier-bound** (legacy + explicit). The caller knows which
   *     account they want and supplies the handle or email. We look up the
   *     account's credentials and seed `allowCredentials` so the browser
   *     can filter its authenticator list. Challenge is keyed by the
   *     normalised identifier.
   *
   *  2. **Discoverable** (`identifier === null`). The caller has no
   *     identity up-front — conditional-UI autofill drives the ceremony,
   *     and the authenticator picks the credential. We emit options with
   *     an empty `allowCredentials` (forcing discoverable-credential
   *     resolution on the device) and a challenge that proves itself: a
   *     random nonce, its expiry and a MAC over both. Nothing is stored.
   *     The client round-trips it to `complete` as `challengeId`, which
   *     equals `options.challenge`.
   */
  const beginPasskeyLogin = (
    identifier: string | null,
  ): Effect.Effect<
    {
      options: RequestOptions;
      challengeId?: string;
    },
    AuthError | DatabaseError | CoordinationError,
    Db
  > =>
    Effect.gen(function* () {
      // Discoverable path — no identifier. Emit options with empty
      // allowCredentials so the authenticator resolves via resident keys.
      if (identifier === null) {
        // The challenge carries its own proof — a nonce, its expiry and a MAC
        // over both (`server-mac.ts`) — so this stores nothing: a page load
        // costs no store call, and only a sign-in that presents the challenge
        // back spends one, to claim it.
        const options = yield* Effect.tryPromise({
          try: () =>
            generateAuthenticationOptions({
              rpID: config.rpId,
              allowCredentials: [],
              userVerification: "required",
              challenge: serverMac.mintChallenge(Date.now() + CHALLENGE_TTL_MS),
            }).then(requestOptions),
          catch: (cause) => new AuthError({ message: String(cause) }),
        });
        return { options, challengeId: options.challenge };
      }

      const normalised = normaliseIdentifier(identifier);
      // Longer than any account's identifier, and too long to key a challenge.
      if (normalised.length > MAX_IDENTIFIER_LENGTH) {
        return yield* Effect.fail(new AuthError({ message: "Invalid request" }));
      }
      const profile = yield* resolveIdentifier(identifier);

      // Resolve passkeys for the account when the identifier is known, or
      // nothing when it isn't. Both branches run a DB SELECT so the query
      // latency distribution is the same (no timing oracle).
      const { db } = yield* Db;
      const profilePasskeys = profile
        ? yield* Effect.tryPromise({
            try: () => db.select().from(passkeys).where(eq(passkeys.accountId, profile.accountId)),
            catch: (cause) => new DatabaseError({ cause }),
          })
        : yield* Effect.tryPromise({
            // Burn-in query: hit the table with a never-matching accountId
            // so an unknown identifier costs the same shape of work as a
            // known one. Random per-request sentinel — see probeAccountId.
            try: () => db.select().from(passkeys).where(eq(passkeys.accountId, probeAccountId())),
            catch: (cause) => new DatabaseError({ cause }),
          });

      // Equalise the response envelope. Unknown identifier AND
      // known-with-zero-passkeys return a single fabricated credentialId;
      // known-with-passkeys returns the real allowCredentials. The wire
      // shape — `{ options: { …, allowCredentials: [...], userVerification } }`
      // — is identical in all three cases, so an anonymous caller can no
      // longer probe the handle/email namespace through this endpoint.
      // The "≥1 passkey" account invariant means the no-passkey branch is
      // only reachable for legacy/corrupt data; it collapses into the
      // unknown-identifier branch for free.
      const realCredentials =
        profile && profilePasskeys.length > 0
          ? profilePasskeys.map((pk) => ({
              id: pk.credentialId,
              transports: storedTransports(pk.transports),
            }))
          : null;
      const allowCredentials = realCredentials ?? [
        {
          // Random bytes base64url-encoded — never corresponds to a real
          // credential. A subsequent `/login/passkey/complete` with an
          // assertion for this id will fail at the challenge lookup
          // because the synthetic branch parks its challenge where no
          // complete reads (the probe key below).
          id: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url"),
        },
      ];

      const options = yield* Effect.tryPromise({
        try: () =>
          generateAuthenticationOptions({
            rpID: config.rpId,
            allowCredentials,
            // `verifyAuthenticationResponse` sets
            // `requireUserVerification: true`, so options and verify must
            // agree. "required" here matches the verifier, matches the
            // identifier-less flow, and makes the ceremony phishing-
            // resistant with a second factor (UV) — the whole point of
            // passkey-primary. Registration only admits UV-capable
            // credentials, so this does not regress legitimate sign-ins.
            userVerification: "required",
          }).then(requestOptions),
        catch: (cause) => new AuthError({ message: String(cause) }),
      });

      // Every branch parks the challenge, with the same TTL, so every branch
      // makes the same store call: it costs the same, and while the store is
      // failing every branch answers the same 503. The real branch keys it by
      // the normalised identifier, which `completePasskeyLoginDirect` reads
      // before touching the DB. The synthetic branch keys it by the caller's
      // probe key, which no `complete` reads: a complete for that identifier
      // still hits "challenge not found", indistinguishable from a legitimate
      // timeout, so the enumeration safety carries into the complete step.
      yield* storeCall(stores.loginChallenges, "set", () =>
        stores.loginChallenges.set(
          realCredentials ? normalised : serverMac.probeKey(normalised),
          { challenge: options.challenge, expiresAt: Date.now() + CHALLENGE_TTL_MS },
          CHALLENGE_TTL_MS,
        ),
      );

      return { options };
    }).pipe(Effect.withSpan("auth.login.passkey.begin"));

  // -------------------------------------------------------------------------
  // Passkey: verify assertion (extracted so both the code-issuing and
  // direct-session completion paths can share the same WebAuthn verification
  // logic without duplication).
  // -------------------------------------------------------------------------

  /**
   * Input for the shared passkey-assertion verifier. Exactly one of
   * `identifier` or `challengeId` is present — the route layer validates
   * that invariant before dispatching.
   */
  type PasskeyLoginContext =
    | { kind: "identified"; identifier: string }
    | { kind: "discoverable"; challengeId: string };

  const verifyPasskeyAssertion = (
    context: PasskeyLoginContext,
    assertion: AuthenticationResponseJSON,
  ): Effect.Effect<ProfileWithEmail, AuthError | DatabaseError | CoordinationError, Db> =>
    Effect.gen(function* () {
      const notFound = new AuthError({ message: "Challenge expired or not found" });
      // The challenge is settled before any DB lookup. Identified: read and
      // removed in one call, so of two presentations of one assertion at
      // once only one reaches verification. Discoverable: the challenge the
      // browser signed, which must be the one the client says it began with,
      // must open under the server's MAC and be unexpired; its single use is
      // claimed once the signature verifies, below.
      let expectedChallenge: string;
      let discoverable: { readonly nonce: string } | null = null;
      const { db } = yield* Db;
      // Look up the credential row by `credentialId` — stable across both
      // flows. For the identified flow we also verify the credential belongs
      // to the claimed account (prevents a valid assertion for credential X
      // from signing in account Y).
      const findCredential = Effect.tryPromise({
        try: () =>
          db.select().from(passkeys).where(eq(passkeys.credentialId, assertion.id)).limit(1),
        catch: (cause) => new DatabaseError({ cause }),
      });
      if (context.kind === "identified") {
        const key = normaliseIdentifier(context.identifier);
        if (key.length > MAX_IDENTIFIER_LENGTH) {
          return yield* Effect.fail(new AuthError({ message: "Invalid request" }));
        }
        const entry = yield* storeCall(stores.loginChallenges, "take", () =>
          stores.loginChallenges.take(key),
        );
        if (!entry || Date.now() > entry.expiresAt) {
          // An identifier that names nobody ends here: its `begin` parked the
          // challenge at the probe key, which this never reads. The credential
          // lookup a live challenge leads to runs here too, so this refusal
          // costs the same statement as a known identifier's refusal of a
          // credential it does not hold.
          yield* findCredential;
          return yield* Effect.fail(notFound);
        }
        expectedChallenge = entry.challenge;
      } else {
        const signed = signedChallenge(assertion);
        if (signed === null || signed !== context.challengeId) return yield* Effect.fail(notFound);
        const opened = serverMac.openChallenge(signed);
        if (!opened.ok) return yield* Effect.fail(notFound);
        expectedChallenge = signed;
        discoverable = opened;
      }

      const pkResult = yield* findCredential;
      const pk = pkResult[0];
      if (!pk) {
        return yield* Effect.fail(new AuthError({ message: "Invalid request" }));
      }

      let profile: ProfileWithEmail | null;
      if (context.kind === "identified") {
        // P-I5b: the identifier lookup below is load-bearing (it selects the
        // profile to log into AND anchors the accountId binding check), but
        // the separate `accounts` row read is not — `resolveIdentifier`
        // inner-joins accounts, so a matching profile with
        // `profile.accountId === pk.accountId` proves the passkey's account
        // exists. The account row itself is only needed by the discoverable
        // branch (userHandle pin), so it is fetched there.
        profile = yield* resolveIdentifier(context.identifier);
        if (!profile || profile.accountId !== pk.accountId) {
          return yield* Effect.fail(new AuthError({ message: "Invalid request" }));
        }
      } else {
        // Look up the owning account — needed for the discoverable-flow
        // userHandle pin below.
        const accountRow = yield* Effect.tryPromise({
          try: () => db.select().from(accounts).where(eq(accounts.id, pk.accountId)).limit(1),
          catch: (cause) => new DatabaseError({ cause }),
        });
        const account = accountRow[0];
        if (!account) {
          return yield* Effect.fail(new AuthError({ message: "Invalid request" }));
        }
        // Discoverable flow — the credential row supplies the account.
        // Cross-check the assertion's `userHandle` against the account's
        // stored `passkeyUserId`. The signature already binds the assertion
        // to the credential, so this is defence-in-depth: if a future schema
        // change ever lets a credentialId map to two accounts, the
        // userHandle pin still prevents account A's credential from logging
        // into account B.
        const userHandle = assertion.response.userHandle;
        if (typeof userHandle !== "string" || userHandle.length === 0) {
          return yield* Effect.fail(new AuthError({ message: "Invalid request" }));
        }
        // userHandle is base64url-encoded by the browser. The stored
        // passkeyUserId is the raw UTF-8 string we passed to
        // generateRegistrationOptions, so decode + compare.
        const decodedHandle = Buffer.from(userHandle, "base64url").toString("utf8");
        if (decodedHandle !== account.passkeyUserId) {
          return yield* Effect.fail(new AuthError({ message: "Invalid request" }));
        }
        profile = yield* findDefaultProfile(pk.accountId);
        if (!profile) {
          return yield* Effect.fail(new AuthError({ message: "Profile not found" }));
        }
      }

      // Never reflect the WebAuthn library's error text to the caller —
      // it can pinpoint failure mode (challenge mismatch vs origin mismatch
      // vs counter regression) and lets an attacker probe the verifier. We
      // log the cause for operators (annotation goes through the redaction
      // logger) and surface a fixed message on the wire.
      const verifyResult = yield* Effect.promise(() =>
        verifyAuthenticationResponse({
          response: assertion,
          expectedChallenge,
          expectedOrigin: config.origin,
          expectedRPID: config.rpId,
          requireUserVerification: true,
          credential: {
            id: pk.credentialId,
            publicKey: new Uint8Array(Buffer.from(pk.publicKey, "base64")),
            counter: pk.counter,
            transports: storedTransports(pk.transports),
          },
        }).then(
          (v) => ({ ok: true as const, v }),
          (e: unknown) => ({ ok: false as const, e }),
        ),
      );
      if (!verifyResult.ok) {
        yield* Effect.logWarning("auth.passkey.verify threw", {
          cause: verifyResult.e instanceof Error ? verifyResult.e.message : String(verifyResult.e),
        });
        return yield* Effect.fail(new AuthError({ message: "Passkey verification failed" }));
      }
      const verification = verifyResult.v;
      if (!verification.verified) {
        return yield* Effect.fail(new AuthError({ message: "Passkey verification failed" }));
      }

      // A discoverable challenge signs in once: the first claim of its nonce,
      // across every isolate, wins. Claimed only now, so only a caller holding
      // a valid assertion spends a store call. The claim lasts a challenge's
      // whole life plus a margin, counted from now, so it outlives every
      // moment an isolate could still accept the challenge, whichever clock
      // that isolate or the store keeps.
      if (discoverable) {
        const { nonce } = discoverable;
        const won = yield* storeCall(challengeClaims, "claim", () =>
          challengeClaims.claim(nonce, CHALLENGE_TTL_MS + CHALLENGE_CLAIM_MARGIN_MS),
        );
        if (!won) return yield* Effect.fail(notFound);
      }

      // The counter, and the coalesced last_used_at, written only while the
      // counter rule still holds against the row; refused with the
      // verifier's own answer otherwise, before any session is issued.
      const written = yield* recordAssertion(pk, verification.authenticationInfo.newCounter);
      if (!written) {
        return yield* Effect.fail(new AuthError({ message: "Passkey verification failed" }));
      }

      return profile;
    });

  // -------------------------------------------------------------------------
  // Passkey: complete login — returns a Session + PublicProfile directly.
  // -------------------------------------------------------------------------

  const completePasskeyLoginDirect = (
    input:
      | { identifier: string; assertion: AuthenticationResponseJSON }
      | { challengeId: string; assertion: AuthenticationResponseJSON },
    sessionMeta?: SessionMeta,
  ): Effect.Effect<
    { session: TokenSet; profile: PublicProfile },
    AuthError | DatabaseError | CoordinationError,
    Db
  > =>
    Effect.gen(function* () {
      const isDiscoverable = "challengeId" in input;
      const context: PasskeyLoginContext = isDiscoverable
        ? { kind: "discoverable", challengeId: input.challengeId }
        : { kind: "identified", identifier: input.identifier };
      const profile = yield* verifyPasskeyAssertion(context, input.assertion).pipe(
        Effect.tap(() =>
          isDiscoverable ? Effect.sync(() => metricPasskeyLoginDiscoverable("ok")) : Effect.void,
        ),
        Effect.tapError((e) =>
          isDiscoverable
            ? Effect.sync(() => metricPasskeyLoginDiscoverable(classifyError(e)))
            : Effect.void,
        ),
      );
      // Every finder above reads the account row, so `accountDeletedAt` rides
      // along and choosing the token's audience needs no further read.
      const session = yield* issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
        undefined,
        sessionMeta,
        profile.accountDeletedAt,
      );
      return { session, profile: toPublicProfile(profile, profile.email) };
    }).pipe(withAuthLogin("passkey"));

  return {
    beginPasskeyRegistration,
    completePasskeyRegistration,
    beginPasskeyLogin,
    completePasskeyLoginDirect,
  };
}

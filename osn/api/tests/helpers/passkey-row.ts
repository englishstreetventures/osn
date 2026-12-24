import type { Database } from "bun:sqlite";

import { passkeys, sessions } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { Effect } from "effect";

import { now, toDbDate, toEpochSeconds } from "../../src/lib/clock";
import type { createAuthService } from "../../src/services/auth";

const hex12 = () => crypto.randomUUID().replace(/-/g, "").slice(0, 12);
const credentialId = () =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url");

/** Gives `accountId` one inert passkey, through the test's `Db`. */
export const holdInertPasskey = (accountId: string) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    yield* Effect.promise(() =>
      db.insert(passkeys).values({
        id: `pk_${hex12()}`,
        accountId,
        credentialId: credentialId(),
        publicKey: "AAAA",
        counter: 0,
        createdAt: toDbDate(now()),
        provenanceAmr: "webauthn",
      }),
    );
  });

/** {@link holdInertPasskey}, through a harness's raw bun:sqlite handle. */
export function holdInertPasskeyIn(sqlite: Database, accountId: string): void {
  sqlite.run(
    "INSERT INTO passkeys (id, account_id, credential_id, public_key, counter, created_at, provenance_amr) VALUES (?, ?, ?, 'AAAA', 0, ?, 'webauthn')",
    [`pk_${hex12()}`, accountId, credentialId(), toEpochSeconds(now())],
  );
}

/** `registerProfile`, then {@link holdInertPasskey} for its account. */
export const registerWithPasskey = (
  auth: Pick<ReturnType<typeof createAuthService>, "registerProfile">,
  email: string,
  handle: string,
  displayName?: string,
) =>
  Effect.gen(function* () {
    const profile = yield* auth.registerProfile(email, handle, displayName);
    yield* holdInertPasskey(profile.accountId);
    return profile;
  });

/**
 * The caller a first passkey is enrolled through when the test's subject is
 * not how: a sign-up's restricted session on `accountId`, as the completing
 * sign-up poll writes it (`restricted_amr = 'signup'`, 15 minutes), so the
 * credential is stamped `webauthn`, the account's own. An ordinary session
 * enrols a first passkey only behind a step-up, or within 72 hours of a
 * recovery. Pass the answer as `beginPasskeyRegistration`'s `caller`.
 */
export const signUpCaller = (accountId: string) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const nowSec = toEpochSeconds(now());
    const recoverySessionHash = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString(
      "hex",
    );
    yield* Effect.promise(() =>
      db.insert(sessions).values({
        id: recoverySessionHash,
        accountId,
        familyId: `sfam_${hex12()}`,
        expiresAt: nowSec + 15 * 60,
        createdAt: nowSec,
        authenticatedAt: nowSec,
        lastUsedAt: nowSec,
        restrictedUntil: nowSec + 15 * 60,
        restrictedAmr: "signup",
      }),
    );
    return { recoverySessionHash };
  });

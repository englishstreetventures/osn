import { it, expect, describe } from "@effect/vitest";
import { accounts, passkeys } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { beforeAll, vi } from "vitest";

import { fromEpochSeconds, now, toDbDate, toEpochSeconds } from "../../src/lib/clock";
import { signUpCaller } from "../helpers/passkey-row";
import { completePasskeyStepUp, mintStepUpToken } from "../helpers/step-up-session";

vi.mock("@simplewebauthn/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@simplewebauthn/server")>();
  let credentialSeq = 0;
  return {
    ...actual,
    verifyRegistrationResponse: vi.fn(async () => {
      credentialSeq += 1;
      return {
        verified: true,
        registrationInfo: {
          credential: {
            id: `cred-${credentialSeq}-${Math.random().toString(16).slice(2, 10)}`,
            publicKey: new Uint8Array([1, 2, 3, 4]),
            counter: 0,
            transports: undefined,
          },
          aaguid: "00000000-0000-0000-0000-000000000000",
          credentialBackedUp: false,
          credentialDeviceType: "singleDevice",
        },
      };
    }),
    verifyAuthenticationResponse: vi.fn(async () => ({
      verified: true,
      authenticationInfo: { newCounter: 0 },
    })),
  };
});

const { createAuthService } = await import("../../src/services/auth");
const { RECOVERY_COOLDOWN } = await import("../../src/services/auth/constants");
const { makeTestAuthConfig } = await import("../helpers/auth-config");
const { createTestLayer } = await import("../helpers/db");
const { NO_LIVE_SESSION } = await import("../helpers/step-up-link");

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;
let auth: ReturnType<typeof createAuthService>;

beforeAll(async () => {
  config = await makeTestAuthConfig();
  auth = createAuthService(config);
});

const fakeAttestation = () =>
  ({ id: "x", rawId: "x", response: {}, type: "public-key", clientExtensionResults: {} }) as never;

const fakeAssertion = (credentialId: string) =>
  ({
    id: credentialId,
    rawId: credentialId,
    response: {},
    type: "public-key",
    clientExtensionResults: {},
  }) as never;

const TOO_NEW = /too new to make that change/;

const passkeyById = (passkeyId: string) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const rows = yield* Effect.promise(() =>
      db
        .select({
          id: passkeys.id,
          credentialId: passkeys.credentialId,
          createdAt: passkeys.createdAt,
          provenanceAmr: passkeys.provenanceAmr,
        })
        .from(passkeys)
        .where(eq(passkeys.id, passkeyId)),
    );
    return rows[0]!;
  });

const backdate = (passkeyId: string, ms: number) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    yield* Effect.promise(() =>
      db
        .update(passkeys)
        .set({ createdAt: toDbDate(now().subtract({ milliseconds: ms })) })
        .where(eq(passkeys.id, passkeyId)),
    );
  });

const enrol = (accountId: string, stepUpToken?: string) =>
  Effect.gen(function* () {
    yield* auth.beginPasskeyRegistration(
      accountId,
      stepUpToken,
      stepUpToken === undefined ? yield* signUpCaller(accountId) : undefined,
    );
    const { passkeyId } = yield* auth.completePasskeyRegistration(
      accountId,
      fakeAttestation(),
      null,
    );
    return yield* passkeyById(passkeyId);
  });

const assertFor = (
  accountId: string,
  credentialId: string,
  purpose: "passkey_delete" | "email_change" | "passkey_register",
) =>
  Effect.gen(function* () {
    yield* auth.beginStepUpPasskey(accountId);
    const { stepUpToken } = yield* completePasskeyStepUp(
      auth,
      accountId,
      fakeAssertion(credentialId),
      purpose,
    );
    return stepUpToken;
  });

const stampCreatedAt = (passkeyId: string, sec: number) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    yield* Effect.promise(() =>
      db
        .update(passkeys)
        .set({ createdAt: toDbDate(fromEpochSeconds(sec)) })
        .where(eq(passkeys.id, passkeyId)),
    );
  });

const stampRecoveredAt = (accountId: string, sec: number) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    yield* Effect.promise(() =>
      db.update(accounts).set({ lastRecoveredAt: sec }).where(eq(accounts.id, accountId)),
    );
  });

const seedWithOldPasskey = (email: string, handle: string) =>
  Effect.gen(function* () {
    const profile = yield* auth.registerProfile(email, handle);
    const original = yield* enrol(profile.accountId);
    yield* backdate(original.id, RECOVERY_COOLDOWN.total("milliseconds") * 2);
    return { profile, original };
  });

describe("the register-then-assert pivot is refused at step 4", () => {
  it.effect("otp: a credential registered under an emailed code cannot delete an older one", () =>
    Effect.gen(function* () {
      const { profile, original } = yield* seedWithOldPasskey("prov-otp@example.com", "provotp");

      const registerToken = yield* mintStepUpToken(
        auth,
        profile.accountId,
        "otp",
        "passkey_register",
      );
      const attacker = yield* enrol(profile.accountId, registerToken);
      expect(attacker.provenanceAmr).toBe("otp");

      const deleteToken = yield* assertFor(
        profile.accountId,
        attacker.credentialId,
        "passkey_delete",
      );

      const err = yield* Effect.flip(
        auth.verifyStepUpForPasskeyDelete(profile.accountId, deleteToken, original.id),
      );
      expect(err._tag).toBe("AuthError");
      expect(err.message).toMatch(TOO_NEW);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("totp: the same chain from an authenticator seed", () =>
    Effect.gen(function* () {
      const { profile, original } = yield* seedWithOldPasskey("prov-totp@example.com", "provtotp");
      const registerToken = yield* mintStepUpToken(
        auth,
        profile.accountId,
        "totp",
        "passkey_register",
      );
      const attacker = yield* enrol(profile.accountId, registerToken);
      expect(attacker.provenanceAmr).toBe("totp");

      const deleteToken = yield* assertFor(
        profile.accountId,
        attacker.credentialId,
        "passkey_delete",
      );
      const err = yield* Effect.flip(
        auth.verifyStepUpForPasskeyDelete(profile.accountId, deleteToken, original.id),
      );
      expect(err._tag).toBe("AuthError");
      expect(err.message).toMatch(TOO_NEW);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("the same chain ending at email change is refused", () =>
    Effect.gen(function* () {
      const { profile } = yield* seedWithOldPasskey("prov-ec@example.com", "provec");
      const registerToken = yield* mintStepUpToken(
        auth,
        profile.accountId,
        "totp",
        "passkey_register",
      );
      const attacker = yield* enrol(profile.accountId, registerToken);

      const changeToken = yield* assertFor(
        profile.accountId,
        attacker.credentialId,
        "email_change",
      );
      const err = yield* Effect.flip(
        auth.verifyStepUpForEmailChange(profile.accountId, changeToken),
      );
      expect(err._tag).toBe("AuthError");
      expect(err.message).toMatch(TOO_NEW);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("inheritance survives another hop — the pivot cannot be laundered", () =>
    Effect.gen(function* () {
      const { profile, original } = yield* seedWithOldPasskey(
        "prov-chain@example.com",
        "provchain",
      );

      const registerToken = yield* mintStepUpToken(
        auth,
        profile.accountId,
        "otp",
        "passkey_register",
      );
      const a = yield* enrol(profile.accountId, registerToken);

      yield* auth.beginStepUpPasskey(profile.accountId);
      const { stepUpToken: registerViaA } = yield* completePasskeyStepUp(
        auth,
        profile.accountId,
        fakeAssertion(a.credentialId),
        "passkey_register",
      );

      const b = yield* enrol(profile.accountId, registerViaA);
      expect(b.provenanceAmr).toBe("otp");

      const deleteToken = yield* assertFor(profile.accountId, b.credentialId, "passkey_delete");
      const err = yield* Effect.flip(
        auth.verifyStepUpForPasskeyDelete(profile.accountId, deleteToken, original.id),
      );
      expect(err._tag).toBe("AuthError");
      expect(err.message).toMatch(TOO_NEW);
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("what the rule must not break", () => {
  it.effect("a passkey registered under a webauthn step-up deletes an older one at once", () =>
    Effect.gen(function* () {
      const { profile, original } = yield* seedWithOldPasskey("prov-rot@example.com", "provrot");

      yield* auth.beginStepUpPasskey(profile.accountId);
      const { stepUpToken: registerToken } = yield* completePasskeyStepUp(
        auth,
        profile.accountId,
        fakeAssertion(original.credentialId),
        "passkey_register",
      );
      const replacement = yield* enrol(profile.accountId, registerToken);
      expect(replacement.provenanceAmr).toBe("webauthn");

      const deleteToken = yield* assertFor(
        profile.accountId,
        replacement.credentialId,
        "passkey_delete",
      );
      const permitted = yield* Effect.exit(
        auth.verifyStepUpForPasskeyDelete(profile.accountId, deleteToken, original.id),
      );
      expect(permitted._tag).toBe("Success");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("past 72 hours the chain succeeds — a window, not a permanent lock", () =>
    Effect.gen(function* () {
      const { profile, original } = yield* seedWithOldPasskey("prov-exp@example.com", "provexp");
      const registerToken = yield* mintStepUpToken(
        auth,
        profile.accountId,
        "otp",
        "passkey_register",
      );
      const attacker = yield* enrol(profile.accountId, registerToken);
      yield* backdate(attacker.id, RECOVERY_COOLDOWN.total("milliseconds") + 60_000);

      const deleteToken = yield* assertFor(
        profile.accountId,
        attacker.credentialId,
        "passkey_delete",
      );
      const permitted = yield* Effect.exit(
        auth.verifyStepUpForPasskeyDelete(profile.accountId, deleteToken, original.id),
      );
      expect(permitted._tag).toBe("Success");
    }).pipe(Effect.provide(createTestLayer())),
  );

  for (const [age, permitted] of [
    [RECOVERY_COOLDOWN.total("milliseconds"), true],
    [RECOVERY_COOLDOWN.total("milliseconds") - 1_000, false],
  ] as const) {
    it.effect(
      `a credential ${age} ms old ${permitted ? "may" : "may not"} delete an older one`,
      () =>
        Effect.gen(function* () {
          vi.setSystemTime(1_767_225_600_000);
          const { profile, original } = yield* seedWithOldPasskey(
            `prov-edge${age}@example.com`,
            `provedge${age}`,
          );
          const registerToken = yield* mintStepUpToken(
            auth,
            profile.accountId,
            "otp",
            "passkey_register",
          );
          const fresh = yield* enrol(profile.accountId, registerToken);
          yield* backdate(fresh.id, age);

          const deleteToken = yield* assertFor(
            profile.accountId,
            fresh.credentialId,
            "passkey_delete",
          );
          const outcome = yield* Effect.exit(
            auth.verifyStepUpForPasskeyDelete(profile.accountId, deleteToken, original.id),
          );
          expect(outcome._tag).toBe(permitted ? "Success" : "Failure");
        }).pipe(
          Effect.provide(createTestLayer()),
          Effect.ensuring(Effect.sync(() => vi.useRealTimers())),
        ),
    );

    it.effect(
      `a parent ${age} ms old stamps its child ${permitted ? "webauthn" : "with its own claim"}`,
      () =>
        Effect.gen(function* () {
          vi.setSystemTime(1_767_225_600_000);
          const { profile } = yield* seedWithOldPasskey(
            `prov-child${age}@example.com`,
            `provchild${age}`,
          );
          const registerToken = yield* mintStepUpToken(
            auth,
            profile.accountId,
            "otp",
            "passkey_register",
          );
          const parent = yield* enrol(profile.accountId, registerToken);
          yield* backdate(parent.id, age);

          yield* auth.beginStepUpPasskey(profile.accountId);
          const { stepUpToken: viaParent } = yield* completePasskeyStepUp(
            auth,
            profile.accountId,
            fakeAssertion(parent.credentialId),
            "passkey_register",
          );
          const child = yield* enrol(profile.accountId, viaParent);
          expect(child.provenanceAmr).toBe(permitted ? "webauthn" : parent.provenanceAmr);
        }).pipe(
          Effect.provide(createTestLayer()),
          Effect.ensuring(Effect.sync(() => vi.useRealTimers())),
        ),
    );
  }

  it.effect("effective inheritance: a parent past its window stamps its child webauthn", () =>
    Effect.gen(function* () {
      const { profile, original } = yield* seedWithOldPasskey("prov-eff@example.com", "proveff");
      const registerToken = yield* mintStepUpToken(
        auth,
        profile.accountId,
        "otp",
        "passkey_register",
      );
      const parent = yield* enrol(profile.accountId, registerToken);
      yield* backdate(parent.id, RECOVERY_COOLDOWN.total("milliseconds") + 60_000);

      yield* auth.beginStepUpPasskey(profile.accountId);
      const { stepUpToken: viaParent } = yield* completePasskeyStepUp(
        auth,
        profile.accountId,
        fakeAssertion(parent.credentialId),
        "passkey_register",
      );
      const child = yield* enrol(profile.accountId, viaParent);
      expect(child.provenanceAmr).toBe("webauthn");

      const deleteToken = yield* assertFor(profile.accountId, child.credentialId, "passkey_delete");
      const permitted = yield* Effect.exit(
        auth.verifyStepUpForPasskeyDelete(profile.accountId, deleteToken, original.id),
      );
      expect(permitted._tag).toBe("Success");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a weak credential can always delete itself — the account is never trapped", () =>
    Effect.gen(function* () {
      const { profile } = yield* seedWithOldPasskey("prov-self@example.com", "provself");
      const registerToken = yield* mintStepUpToken(
        auth,
        profile.accountId,
        "otp",
        "passkey_register",
      );
      const attacker = yield* enrol(profile.accountId, registerToken);

      const deleteToken = yield* assertFor(
        profile.accountId,
        attacker.credentialId,
        "passkey_delete",
      );
      const permitted = yield* Effect.exit(
        auth.verifyStepUpForPasskeyDelete(profile.accountId, deleteToken, attacker.id),
      );
      expect(permitted._tag).toBe("Success");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("the bootstrap credential is webauthn, so its lineage is unrestricted", () =>
    Effect.gen(function* () {
      const profile = yield* auth.registerProfile("prov-boot@example.com", "provboot");
      const first = yield* enrol(profile.accountId);
      expect(first.provenanceAmr).toBe("webauthn");
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("fail-closed shapes", () => {
  it.effect("a webauthn token carrying no provenance claims is refused", () =>
    Effect.gen(function* () {
      const { profile, original } = yield* seedWithOldPasskey("prov-bare@example.com", "provbare");
      const bare = yield* mintStepUpToken(
        auth,
        profile.accountId,
        "passkey",
        "passkey_delete",
        null,
      );

      const err = yield* Effect.flip(
        auth.verifyStepUpForPasskeyDelete(profile.accountId, bare, original.id),
      );
      expect(err._tag).toBe("AuthError");
      expect(err.message).toMatch(TOO_NEW);

      const bareChange = yield* mintStepUpToken(
        auth,
        profile.accountId,
        "passkey",
        "email_change",
        null,
      );
      const changeErr = yield* Effect.flip(
        auth.verifyStepUpForEmailChange(profile.accountId, bareChange),
      );
      expect(changeErr._tag).toBe("AuthError");
      expect(changeErr.message).toMatch(TOO_NEW);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a refusal does NOT spend the single-use token", () =>
    Effect.gen(function* () {
      const { profile, original } = yield* seedWithOldPasskey("prov-jti@example.com", "provjti");
      const registerToken = yield* mintStepUpToken(
        auth,
        profile.accountId,
        "otp",
        "passkey_register",
      );
      const attacker = yield* enrol(profile.accountId, registerToken);
      const deleteToken = yield* assertFor(
        profile.accountId,
        attacker.credentialId,
        "passkey_delete",
      );

      yield* Effect.flip(
        auth.verifyStepUpForPasskeyDelete(profile.accountId, deleteToken, original.id),
      );
      const permitted = yield* Effect.exit(
        auth.verifyStepUpForPasskeyDelete(profile.accountId, deleteToken, attacker.id),
      );
      expect(permitted._tag).toBe("Success");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a target created in the SAME SECOND as the asserter is refused", () =>
    Effect.gen(function* () {
      const { profile } = yield* seedWithOldPasskey("prov-tie@example.com", "provtie");

      const firstToken = yield* mintStepUpToken(auth, profile.accountId, "otp", "passkey_register");
      const enrolled = yield* enrol(profile.accountId, firstToken);
      const secondToken = yield* mintStepUpToken(
        auth,
        profile.accountId,
        "otp",
        "passkey_register",
      );
      const enrolledAgain = yield* enrol(profile.accountId, secondToken);

      const tieSecond = toEpochSeconds(now());
      yield* stampCreatedAt(enrolled.id, tieSecond);
      yield* stampCreatedAt(enrolledAgain.id, tieSecond);
      const a = yield* passkeyById(enrolled.id);
      const b = yield* passkeyById(enrolledAgain.id);

      expect(Math.floor(a.createdAt.getTime() / 1000)).toBe(tieSecond);
      expect(Math.floor(b.createdAt.getTime() / 1000)).toBe(tieSecond);
      expect(b.id).not.toBe(a.id);

      const deleteToken = yield* assertFor(profile.accountId, b.credentialId, "passkey_delete");
      const err = yield* Effect.flip(
        auth.verifyStepUpForPasskeyDelete(profile.accountId, deleteToken, a.id),
      );
      expect(err._tag).toBe("AuthError");
      expect(err.message).toMatch(TOO_NEW);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("the RECOVERY window's boundary is strict, and W1 is why that is safe", () =>
    Effect.gen(function* () {
      const { profile, original } = yield* seedWithOldPasskey("prov-w2@example.com", "provw2");
      const recoveredAt = toEpochSeconds(now());
      yield* stampRecoveredAt(profile.accountId, recoveredAt);

      const registerToken = yield* assertFor(
        profile.accountId,
        original.credentialId,
        "passkey_register",
      );
      const derived = yield* enrol(profile.accountId, registerToken);
      expect(derived.provenanceAmr).toBe("webauthn");

      const targetToken = yield* assertFor(
        profile.accountId,
        original.credentialId,
        "passkey_register",
      );
      const target = yield* enrol(profile.accountId, targetToken);
      yield* stampCreatedAt(target.id, recoveredAt);

      const sameSecond = yield* assertFor(
        profile.accountId,
        derived.credentialId,
        "passkey_delete",
      );
      const permitted = yield* Effect.exit(
        auth.verifyStepUpForPasskeyDelete(profile.accountId, sameSecond, target.id),
      );
      expect(permitted._tag).toBe("Success");

      yield* stampCreatedAt(target.id, recoveredAt - 1);
      const secondBefore = yield* assertFor(
        profile.accountId,
        derived.credentialId,
        "passkey_delete",
      );
      const err = yield* Effect.flip(
        auth.verifyStepUpForPasskeyDelete(profile.accountId, secondBefore, target.id),
      );
      expect(err._tag).toBe("AuthError");
      expect(err.message).toMatch(TOO_NEW);

      yield* stampCreatedAt(target.id, recoveredAt);
      const weakRegister = yield* mintStepUpToken(
        auth,
        profile.accountId,
        "otp",
        "passkey_register",
      );
      const weak = yield* enrol(profile.accountId, weakRegister);
      expect(weak.provenanceAmr).toBe("otp");
      const weakDelete = yield* assertFor(profile.accountId, weak.credentialId, "passkey_delete");
      const weakErr = yield* Effect.flip(
        auth.verifyStepUpForPasskeyDelete(profile.accountId, weakDelete, target.id),
      );
      expect(weakErr._tag).toBe("AuthError");
      expect(weakErr.message).toMatch(TOO_NEW);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a token refused against an older row is accepted against its own row", () =>
    Effect.gen(function* () {
      const { profile, original } = yield* seedWithOldPasskey("prov-ren@example.com", "provren");
      const registerToken = yield* mintStepUpToken(
        auth,
        profile.accountId,
        "otp",
        "passkey_register",
      );
      const attacker = yield* enrol(profile.accountId, registerToken);

      const renameToken = yield* assertFor(
        profile.accountId,
        attacker.credentialId,
        "passkey_delete",
      );
      const err = yield* Effect.flip(
        auth.verifyStepUpForPasskeyDelete(profile.accountId, renameToken, original.id),
      );
      expect(err._tag).toBe("AuthError");
      expect(err.message).toMatch(TOO_NEW);

      const selfToken = yield* assertFor(
        profile.accountId,
        attacker.credentialId,
        "passkey_delete",
      );
      yield* auth.verifyStepUpForPasskeyDelete(profile.accountId, selfToken, attacker.id);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("the last-passkey guard still holds under the rule", () =>
    Effect.gen(function* () {
      const profile = yield* auth.registerProfile("prov-last@example.com", "provlast");
      const only = yield* enrol(profile.accountId);
      const err = yield* Effect.flip(
        auth.deletePasskey(profile.accountId, only.id, NO_LIVE_SESSION),
      );
      expect(err._tag).toBe("AuthError");
      expect(err.message).toBe("Enroll another passkey before removing this one");
      const { db } = yield* Db;
      const remaining = yield* Effect.promise(() =>
        db
          .select({ id: passkeys.id })
          .from(passkeys)
          .where(and(eq(passkeys.accountId, profile.accountId))),
      );
      expect(remaining).toHaveLength(1);
    }).pipe(Effect.provide(createTestLayer())),
  );
});

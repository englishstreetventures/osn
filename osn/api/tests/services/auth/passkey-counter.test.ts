import { it, expect, describe } from "@effect/vitest";
import { passkeys } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { eq } from "drizzle-orm";
import { Effect, Fiber, Layer } from "effect";
import { beforeAll, beforeEach, vi } from "vitest";

import { signUpCaller } from "../../helpers/passkey-row";
import { completePasskeyStepUp } from "../../helpers/step-up-session";

const nextCounters = vi.hoisted(() => [] as number[]);

vi.mock("@simplewebauthn/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@simplewebauthn/server")>();
  return {
    ...actual,
    verifyRegistrationResponse: vi.fn(async () => ({
      verified: true,
      registrationInfo: {
        credential: {
          id: `cred-${Math.random().toString(16).slice(2, 12)}`,
          publicKey: new Uint8Array([1, 2, 3, 4]),
          counter: 0,
          transports: undefined,
        },
        aaguid: "00000000-0000-0000-0000-000000000000",
        credentialBackedUp: false,
        credentialDeviceType: "singleDevice",
      },
    })),
    verifyAuthenticationResponse: vi.fn(async (options: { credential: { counter: number } }) => {
      const counter = nextCounters.shift() ?? 0;
      const stored = options.credential.counter;
      if ((counter > 0 || stored > 0) && counter <= stored) {
        throw new Error(`Response counter value ${counter} was lower than expected ${stored}`);
      }
      return { verified: true, authenticationInfo: { newCounter: counter } };
    }),
  };
});

const { createAuthService } = await import("../../../src/services/auth");
const { makeTestAuthConfig } = await import("../../helpers/auth-config");
const { createTestLayerWithSqlite } = await import("../../helpers/db");
const { holdQueries } = await import("../../helpers/held-query");

let auth: ReturnType<typeof createAuthService>;

beforeAll(async () => {
  auth = createAuthService(await makeTestAuthConfig());
});

beforeEach(() => {
  nextCounters.length = 0;
});

function harness() {
  const { db, sqlite, email } = createTestLayerWithSqlite();
  const queries = holdQueries(db);
  return {
    layer: Layer.merge(Layer.succeed(Db, { db: queries.db }), email.layer),
    hold: queries.hold,
    db,
    counterOf: (credentialId: string) =>
      (
        sqlite.query("SELECT counter FROM passkeys WHERE credential_id = ?").get(credentialId) as {
          counter: number;
        } | null
      )?.counter,
  };
}

const attestation = () =>
  ({ id: "x", rawId: "x", response: {}, type: "public-key", clientExtensionResults: {} }) as never;

const assertion = (credentialId: string) =>
  ({
    id: credentialId,
    rawId: credentialId,
    response: {},
    type: "public-key",
    clientExtensionResults: {},
  }) as never;

const withPasskey = (h: ReturnType<typeof harness>, handle: string, counter: number) =>
  Effect.gen(function* () {
    const profile = yield* auth.registerProfile(`${handle}@example.com`, handle);
    yield* auth.beginPasskeyRegistration(
      profile.accountId,
      undefined,
      yield* signUpCaller(profile.accountId),
    );
    const { passkeyId } = yield* auth.completePasskeyRegistration(
      profile.accountId,
      attestation(),
      null,
    );
    yield* Effect.promise(() =>
      h.db.update(passkeys).set({ counter }).where(eq(passkeys.id, passkeyId)),
    );
    const [row] = yield* Effect.promise(() =>
      h.db.select().from(passkeys).where(eq(passkeys.id, passkeyId)),
    );
    return { profile, credentialId: row!.credentialId };
  });

const WRITE = /^update "passkeys" set "counter"/;

describe("passkey sign-in: two assertions verified against one counter", () => {
  it.live("the one that writes second is refused, and the counter stays the higher", () => {
    const h = harness();
    return Effect.gen(function* () {
      const { profile, credentialId } = yield* withPasskey(h, "pkclogin", 5);
      nextCounters.push(6, 7);

      yield* auth.beginPasskeyLogin(profile.handle);
      const write = h.hold(WRITE);
      const late = yield* Effect.forkChild(
        Effect.result(
          auth.completePasskeyLoginDirect({
            identifier: profile.handle,
            assertion: assertion(credentialId),
          }),
        ),
      );
      yield* Effect.promise(() => write.reached);
      yield* auth.beginPasskeyLogin(profile.handle);
      yield* auth.completePasskeyLoginDirect({
        identifier: profile.handle,
        assertion: assertion(credentialId),
      });
      write.release();

      const outcome = yield* Fiber.join(late);
      expect(outcome._tag).toBe("Failure");
      if (outcome._tag === "Failure")
        expect(outcome.failure.message).toBe("Passkey verification failed");
      expect(h.counterOf(credentialId)).toBe(7);
    }).pipe(Effect.provide(h.layer));
  });

  it.live("a passkey deleted between the read and the write signs nothing in", () => {
    const h = harness();
    return Effect.gen(function* () {
      const { profile, credentialId } = yield* withPasskey(h, "pkcgone", 5);
      nextCounters.push(6);

      yield* auth.beginPasskeyLogin(profile.handle);
      const write = h.hold(WRITE);
      const login = yield* Effect.forkChild(
        Effect.result(
          auth.completePasskeyLoginDirect({
            identifier: profile.handle,
            assertion: assertion(credentialId),
          }),
        ),
      );
      yield* Effect.promise(() => write.reached);
      yield* Effect.promise(() =>
        h.db.delete(passkeys).where(eq(passkeys.credentialId, credentialId)),
      );
      write.release();

      const outcome = yield* Fiber.join(login);
      expect(outcome._tag).toBe("Failure");
      if (outcome._tag === "Failure")
        expect(outcome.failure.message).toBe("Passkey verification failed");
    }).pipe(Effect.provide(h.layer));
  });

  it.live("a counterless authenticator (0, and 0 stored) signs in every time", () => {
    const h = harness();
    return Effect.gen(function* () {
      const { profile, credentialId } = yield* withPasskey(h, "pkczero", 0);
      nextCounters.push(0, 0);
      for (const _ of [0, 1]) {
        yield* auth.beginPasskeyLogin(profile.handle);
        yield* auth.completePasskeyLoginDirect({
          identifier: profile.handle,
          assertion: assertion(credentialId),
        });
      }
      expect(h.counterOf(credentialId)).toBe(0);
    }).pipe(Effect.provide(h.layer));
  });
});

describe("passkey sign-in: last_used_at", () => {
  it.live(
    "writes it once a minute has passed since the stored value, and not a second sooner",
    () => {
      const h = harness();
      const signIn = (handle: string, credentialId: string) =>
        Effect.gen(function* () {
          yield* auth.beginPasskeyLogin(handle);
          yield* auth.completePasskeyLoginDirect({
            identifier: handle,
            assertion: assertion(credentialId),
          });
        });
      const lastUsedOf = (credentialId: string) =>
        Effect.promise(() =>
          h.db
            .select({ at: passkeys.lastUsedAt })
            .from(passkeys)
            .where(eq(passkeys.credentialId, credentialId)),
        ).pipe(Effect.map((rows) => rows[0]!.at));
      return Effect.gen(function* () {
        const start = 1_767_225_600_000;
        vi.setSystemTime(start);
        const { profile, credentialId } = yield* withPasskey(h, "pklastused", 0);
        yield* signIn(profile.handle, credentialId);
        expect(yield* lastUsedOf(credentialId)).toBe(start / 1000);

        vi.setSystemTime(start + 59_000);
        yield* signIn(profile.handle, credentialId);
        expect(yield* lastUsedOf(credentialId)).toBe(start / 1000);

        vi.setSystemTime(start + 60_000);
        yield* signIn(profile.handle, credentialId);
        expect(yield* lastUsedOf(credentialId)).toBe(start / 1000 + 60);
      }).pipe(Effect.provide(h.layer), Effect.ensuring(Effect.sync(() => vi.useRealTimers())));
    },
  );
});

describe("passkey step-up: two assertions verified against one counter", () => {
  it.live("the one that writes second is refused, and no step-up token is issued", () => {
    const h = harness();
    return Effect.gen(function* () {
      const { profile, credentialId } = yield* withPasskey(h, "pkcstep", 5);
      nextCounters.push(6, 7);

      yield* auth.beginStepUpPasskey(profile.accountId);
      const write = h.hold(WRITE);
      const late = yield* Effect.forkChild(
        Effect.result(completePasskeyStepUp(auth, profile.accountId, assertion(credentialId))),
      );
      yield* Effect.promise(() => write.reached);
      yield* auth.beginStepUpPasskey(profile.accountId);
      yield* completePasskeyStepUp(auth, profile.accountId, assertion(credentialId));
      write.release();

      const outcome = yield* Fiber.join(late);
      expect(outcome._tag).toBe("Failure");
      if (outcome._tag === "Failure")
        expect(outcome.failure.message).toBe("Passkey verification failed");
      expect(h.counterOf(credentialId)).toBe(7);
    }).pipe(Effect.provide(h.layer));
  });
});

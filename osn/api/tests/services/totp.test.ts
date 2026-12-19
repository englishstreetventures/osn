import { it, expect, describe } from "@effect/vitest";
import { totpCredentials } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { base32Decode, deriveTotpCode } from "@shared/crypto/totp";
import { makeLogEmailLive } from "@shared/email";
import { eq } from "drizzle-orm";
import { Effect, Fiber, Layer } from "effect";
import { afterEach, beforeAll, vi } from "vitest";

import { now } from "../../src/lib/clock";
import { createInMemoryRecoveryLockoutStore } from "../../src/lib/recovery-lockout-store";
import {
  createTotpKeyRing,
  decryptTotpSecret,
  generateEphemeralTotpEncryptionKey,
  TOTP_KEY_VERSION,
  type TotpKeyRing,
} from "../../src/lib/totp-secret-crypto";
import * as metrics from "../../src/metrics";
import { createAuthService, type AuthConfig } from "../../src/services/auth";
import { TOTP_LOCKOUT_THRESHOLD } from "../../src/services/auth/constants";
import { createDefaultCeremonyStores } from "../../src/services/auth/stores";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { settle } from "../helpers/background";
import { createTestLayer, createTestLayerWithSqlite } from "../helpers/db";
import { holdQueries } from "../helpers/held-query";
import { completeTotpStepUp, mintStepUpToken } from "../helpers/step-up-session";

let config: AuthConfig;
let auth: ReturnType<typeof createAuthService>;

beforeAll(async () => {
  config = await makeTestAuthConfig();
  auth = createAuthService(config);
});

const STEP_SECONDS = 30;

function makeLayer() {
  const email = makeLogEmailLive();
  return Layer.merge(createTestLayer(), email.layer);
}

function makeHeldLayer() {
  const { db, email } = createTestLayerWithSqlite();
  const queries = holdQueries(db);
  return {
    layer: Layer.merge(Layer.succeed(Db, { db: queries.db }), email.layer),
    hold: queries.hold,
  };
}

const CLAIM = /^update "totp_credentials"/;

const twoSubmissionsAtOnce = <A, E, R>(
  hold: ReturnType<typeof makeHeldLayer>["hold"],
  submit: Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const write = hold(CLAIM);
    const first = yield* Effect.forkChild(Effect.result(submit));
    yield* Effect.promise(() => write.reached);
    const second = yield* Effect.result(submit);
    write.release();
    return [yield* Fiber.join(first), second] as const;
  });

const enrolledWith = (
  service: ReturnType<typeof createAuthService>,
  emailAddr: string,
  handle: string,
) =>
  Effect.gen(function* () {
    const profile = yield* service.registerProfile(emailAddr, handle);
    const stepUpToken = yield* mintStepUpToken(
      service,
      profile.accountId,
      "passkey",
      "totp_enroll",
    );
    const { totpSecret, otpauthUri } = yield* service.beginTotpEnrollment(
      profile.accountId,
      stepUpToken,
    );
    const secret = base32Decode(totpSecret);
    const code = yield* Effect.promise(() =>
      deriveTotpCode(secret, Math.floor(now().epochMilliseconds / 1000 / STEP_SECONDS)),
    );
    yield* service.completeTotpEnrollment(profile.accountId, code, "Test phone");
    return { profile, secret, otpauthUri, enrolmentCode: code };
  });

const enrolled = (emailAddr: string, handle: string) => enrolledWith(auth, emailAddr, handle);

const codeAtStep = (secret: Uint8Array, step: number) =>
  Effect.promise(() => deriveTotpCode(secret, step));

const currentStep = () => Math.floor(now().epochMilliseconds / 1000 / STEP_SECONDS);

const advanceOneStep = () => {
  vi.setSystemTime(now().add({ seconds: STEP_SECONDS }).epochMilliseconds);
};

afterEach(() => {
  vi.useRealTimers();
});

describe("TOTP enrolment", () => {
  it.effect("enrols, and status reports it without any secret material", () =>
    Effect.gen(function* () {
      const { profile, otpauthUri } = yield* enrolled("totp-a@example.com", "totpa");

      expect(otpauthUri).toMatch(/^otpauth:\/\/totp\//);

      const status = yield* auth.getTotpStatus(profile.accountId);
      expect(status.enrolled).toBe(true);
      expect(status.label).toBe("Test phone");

      expect(Object.keys(status).toSorted()).toEqual([
        "createdAt",
        "enrolled",
        "label",
        "lastUsedAt",
      ]);
      expect(JSON.stringify(status)).not.toContain("otpauth");
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("refuses enrolment without a step-up token minted for it", () =>
    Effect.gen(function* () {
      const profile = yield* auth.registerProfile("totp-b@example.com", "totpb");
      const wrongPurpose = yield* mintStepUpToken(
        auth,
        profile.accountId,
        "passkey",
        "passkey_register",
      );
      const err = yield* Effect.flip(auth.beginTotpEnrollment(profile.accountId, wrongPurpose));
      expect(err._tag).toBe("AuthError");
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("refuses a second credential while one is confirmed", () =>
    Effect.gen(function* () {
      const { profile } = yield* enrolled("totp-c@example.com", "totpc");
      const token = yield* mintStepUpToken(auth, profile.accountId, "passkey", "totp_enroll");
      const err = yield* Effect.flip(auth.beginTotpEnrollment(profile.accountId, token));
      expect(err._tag).toBe("AuthError");
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("refuses a wrong code at enroll/complete", () =>
    Effect.gen(function* () {
      const profile = yield* auth.registerProfile("totp-d@example.com", "totpd");
      const token = yield* mintStepUpToken(auth, profile.accountId, "passkey", "totp_enroll");
      yield* auth.beginTotpEnrollment(profile.accountId, token);

      const err = yield* Effect.flip(
        auth.completeTotpEnrollment(profile.accountId, "000000", null),
      );
      expect(err._tag).toBe("AuthError");

      const status = yield* auth.getTotpStatus(profile.accountId);
      expect(status.enrolled).toBe(false);
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("refuses enroll/complete when no enrolment is pending", () =>
    Effect.gen(function* () {
      const profile = yield* auth.registerProfile("totp-e@example.com", "totpe");
      const err = yield* Effect.flip(
        auth.completeTotpEnrollment(profile.accountId, "123456", null),
      );
      expect(err._tag).toBe("AuthError");
    }).pipe(Effect.provide(makeLayer())),
  );
});

describe("TOTP single use (RFC 6238 §5.2)", () => {
  it.effect("accepts a code once and refuses the same code again", () =>
    Effect.gen(function* () {
      const { profile, secret } = yield* enrolled("totp-f@example.com", "totpf");
      const step = currentStep() + 1;
      const code = yield* codeAtStep(secret, step);

      const first = yield* completeTotpStepUp(auth, profile.accountId, code);
      expect(first.stepUpToken).toMatch(/^eyJ/);

      const err = yield* Effect.flip(completeTotpStepUp(auth, profile.accountId, code));
      expect(err._tag).toBe("AuthError");
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("refuses the enrolment code itself at step-up", () =>
    Effect.gen(function* () {
      const { profile, enrolmentCode } = yield* enrolled("totp-g@example.com", "totpg");
      const err = yield* Effect.flip(completeTotpStepUp(auth, profile.accountId, enrolmentCode));
      expect(err._tag).toBe("AuthError");
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("refuses a code from a step at or below the last accepted one", () =>
    Effect.gen(function* () {
      const { profile, secret } = yield* enrolled("totp-h@example.com", "totph");
      const step = currentStep() + 1;
      yield* completeTotpStepUp(auth, profile.accountId, yield* codeAtStep(secret, step));

      const older = yield* codeAtStep(secret, step - 1);
      const err = yield* Effect.flip(completeTotpStepUp(auth, profile.accountId, older));
      expect(err._tag).toBe("AuthError");
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("still accepts the NEXT step's code straight after a success", () =>
    Effect.gen(function* () {
      const { profile, secret } = yield* enrolled("totp-i@example.com", "totpi");

      vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
      advanceOneStep();
      yield* completeTotpStepUp(auth, profile.accountId, yield* codeAtStep(secret, currentStep()));

      advanceOneStep();
      const next = yield* completeTotpStepUp(
        auth,
        profile.accountId,
        yield* codeAtStep(secret, currentStep()),
      );
      expect(next.stepUpToken).toMatch(/^eyJ/);
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("lets exactly ONE of two concurrent submissions of the same code through", () => {
    const { layer, hold } = makeHeldLayer();
    return Effect.gen(function* () {
      const { profile, secret } = yield* enrolled("totp-cc@example.com", "totpcc");
      const code = yield* codeAtStep(secret, currentStep() + 1);

      const outcomes = yield* twoSubmissionsAtOnce(
        hold,
        completeTotpStepUp(auth, profile.accountId, code),
      );

      expect(outcomes.filter((o) => o._tag === "Success")).toHaveLength(1);
    }).pipe(Effect.provide(layer));
  });
});

describe("TOTP encryption-key rotation", () => {
  const authWith = (ring: TotpKeyRing) =>
    createAuthService({ ...config, totpEncryptionKeys: ring });

  const credentialRow = (accountId: string) =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      const rows = yield* Effect.promise(() =>
        db.select().from(totpCredentials).where(eq(totpCredentials.accountId, accountId)),
      );
      const row = rows[0];
      if (!row) throw new Error("no credential row");
      return row;
    });

  it.effect("a row written under the old key still verifies once that key is demoted", () => {
    const rekeySpy = vi.spyOn(metrics, "metricTotpRekeyed");
    return Effect.gen(function* () {
      const k1 = yield* Effect.promise(generateEphemeralTotpEncryptionKey);
      const k2 = yield* Effect.promise(generateEphemeralTotpEncryptionKey);

      const before = authWith(createTotpKeyRing(k1));
      const { profile, secret } = yield* enrolledWith(before, "rot-a@example.com", "rota");
      const original = yield* credentialRow(profile.accountId);
      expect(original.keyVersion).toBe(TOTP_KEY_VERSION);

      const during = authWith(createTotpKeyRing(k2, k1));
      const code = yield* codeAtStep(secret, currentStep() + 1);
      rekeySpy.mockClear();
      yield* completeTotpStepUp(during, profile.accountId, code);

      const rekeyed = yield* credentialRow(profile.accountId);
      expect(rekeyed.keyVersion).toBe(TOTP_KEY_VERSION + 1);
      expect(
        Buffer.from(rekeyed.secretCiphertext).equals(Buffer.from(original.secretCiphertext)),
      ).toBe(false);

      expect(rekeySpy).toHaveBeenCalledTimes(1);
      expect(rekeySpy).toHaveBeenCalledWith("ok");

      advanceOneStep();
      const after = authWith(createTotpKeyRing(k2));
      const next = yield* codeAtStep(secret, currentStep() + 1);
      yield* completeTotpStepUp(after, profile.accountId, next);
    }).pipe(
      Effect.provide(makeLayer()),
      Effect.ensuring(Effect.sync(() => rekeySpy.mockRestore())),
    );
  });

  it.effect("re-keys once and then leaves the row alone", () =>
    Effect.gen(function* () {
      const k1 = yield* Effect.promise(generateEphemeralTotpEncryptionKey);
      const settled = authWith(createTotpKeyRing(k1));
      const { profile, secret } = yield* enrolledWith(settled, "rot-b@example.com", "rotb");

      const before = yield* credentialRow(profile.accountId);
      yield* completeTotpStepUp(
        settled,
        profile.accountId,
        yield* codeAtStep(secret, currentStep() + 1),
      );
      const after = yield* credentialRow(profile.accountId);

      expect(Buffer.from(after.secretCiphertext).equals(Buffer.from(before.secretCiphertext))).toBe(
        true,
      );
      expect(after.keyVersion).toBe(before.keyVersion);
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect(
    "a fresh enrolment born under a two-key ring is not rekeyed on its first verify",
    () => {
      const rekeySpy = vi.spyOn(metrics, "metricTotpRekeyed");
      return Effect.gen(function* () {
        const k1 = yield* Effect.promise(generateEphemeralTotpEncryptionKey);
        const k2 = yield* Effect.promise(generateEphemeralTotpEncryptionKey);
        const during = authWith(createTotpKeyRing(k2, k1));
        const { profile, secret } = yield* enrolledWith(during, "rot-i@example.com", "roti");

        const original = yield* credentialRow(profile.accountId);
        expect(original.keyVersion).toBe(TOTP_KEY_VERSION + 1);

        rekeySpy.mockClear();
        const code = yield* codeAtStep(secret, currentStep() + 1);
        yield* completeTotpStepUp(during, profile.accountId, code);

        const after = yield* credentialRow(profile.accountId);
        expect(after.keyVersion).toBe(original.keyVersion);
        expect(
          Buffer.from(after.secretCiphertext).equals(Buffer.from(original.secretCiphertext)),
        ).toBe(true);
        expect(Buffer.from(after.iv).equals(Buffer.from(original.iv))).toBe(true);
        expect(rekeySpy).not.toHaveBeenCalled();
      }).pipe(
        Effect.provide(makeLayer()),
        Effect.ensuring(Effect.sync(() => rekeySpy.mockRestore())),
      );
    },
  );

  it.effect(
    "stamps a fresh enrolment with the version that OPENED its secret, not the one parked beside it",
    () =>
      Effect.gen(function* () {
        const k1 = yield* Effect.promise(generateEphemeralTotpEncryptionKey);
        const k2 = yield* Effect.promise(generateEphemeralTotpEncryptionKey);
        const ceremonyStores = createDefaultCeremonyStores();

        const before = createAuthService({
          ...config,
          totpEncryptionKeys: createTotpKeyRing(k2, k1),
          ceremonyStores,
        });
        const profile = yield* before.registerProfile("rot-h@example.com", "roth");
        const stepUpToken = yield* mintStepUpToken(
          before,
          profile.accountId,
          "passkey",
          "totp_enroll",
        );
        const { totpSecret } = yield* before.beginTotpEnrollment(profile.accountId, stepUpToken);
        const secret = base32Decode(totpSecret);

        const during = createAuthService({
          ...config,
          totpEncryptionKeys: createTotpKeyRing(k2),
          ceremonyStores,
        });
        const code = yield* codeAtStep(secret, currentStep());
        yield* during.completeTotpEnrollment(profile.accountId, code, "Test phone");

        const row = yield* credentialRow(profile.accountId);
        expect(row.keyVersion).toBe(TOTP_KEY_VERSION);

        const opened = yield* Effect.promise(() =>
          decryptTotpSecret(createTotpKeyRing(k2), profile.accountId, {
            secretCiphertext: row.secretCiphertext,
            iv: row.iv,
            keyVersion: row.keyVersion,
          }),
        );
        expect(opened.secret).toEqual(secret);
      }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("verifies a row whose stamp names no configured key", () =>
    Effect.gen(function* () {
      const k1 = yield* Effect.promise(generateEphemeralTotpEncryptionKey);
      const service = authWith(createTotpKeyRing(k1));
      const { profile, secret } = yield* enrolledWith(service, "rot-c@example.com", "rotc");

      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db
          .update(totpCredentials)
          .set({ keyVersion: 99 })
          .where(eq(totpCredentials.accountId, profile.accountId)),
      );

      const before = yield* credentialRow(profile.accountId);
      const code = yield* codeAtStep(secret, currentStep() + 1);
      yield* completeTotpStepUp(service, profile.accountId, code);

      const row = yield* credentialRow(profile.accountId);
      expect(row.keyVersion).toBe(99);
      expect(Buffer.from(row.secretCiphertext).equals(Buffer.from(before.secretCiphertext))).toBe(
        true,
      );
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("answers the GENERIC failure when no configured key opens the row", () =>
    Effect.gen(function* () {
      const k1 = yield* Effect.promise(generateEphemeralTotpEncryptionKey);
      const k2 = yield* Effect.promise(generateEphemeralTotpEncryptionKey);

      const before = authWith(createTotpKeyRing(k1));
      const { profile, secret } = yield* enrolledWith(before, "rot-d@example.com", "rotd");

      const broken = authWith(createTotpKeyRing(k2));
      const code = yield* codeAtStep(secret, currentStep() + 1);
      const err = yield* Effect.flip(completeTotpStepUp(broken, profile.accountId, code));

      expect(err._tag).toBe("AuthError");
      const wrong = yield* Effect.flip(completeTotpStepUp(broken, profile.accountId, "000000"));
      expect(err.message).toBe(wrong.message);

      const row = yield* credentialRow(profile.accountId);
      expect(row.keyVersion).toBe(TOTP_KEY_VERSION);
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("verifies even when the re-encryption itself fails", () => {
    const rekeySpy = vi.spyOn(metrics, "metricTotpRekeyed");
    return Effect.gen(function* () {
      const k1 = yield* Effect.promise(generateEphemeralTotpEncryptionKey);
      const decryptOnly = (yield* Effect.promise(() =>
        crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["decrypt"]),
      )) as CryptoKey;

      const before = authWith(createTotpKeyRing(k1));
      const { profile, secret } = yield* enrolledWith(before, "rot-e@example.com", "rote");
      const original = yield* credentialRow(profile.accountId);

      const during = authWith(createTotpKeyRing(decryptOnly, k1));
      const code = yield* codeAtStep(secret, currentStep() + 1);
      rekeySpy.mockClear();
      yield* completeTotpStepUp(during, profile.accountId, code);

      const after = yield* credentialRow(profile.accountId);
      expect(after.keyVersion).toBe(TOTP_KEY_VERSION);
      expect(
        Buffer.from(after.secretCiphertext).equals(Buffer.from(original.secretCiphertext)),
      ).toBe(true);
      expect(after.lastUsedStep).not.toBe(original.lastUsedStep);

      expect(rekeySpy).toHaveBeenCalledTimes(1);
      expect(rekeySpy).toHaveBeenCalledWith("failed");
    }).pipe(
      Effect.provide(makeLayer()),
      Effect.ensuring(Effect.sync(() => rekeySpy.mockRestore())),
    );
  });

  it.effect("a rejected code never rewrites the credential", () =>
    Effect.gen(function* () {
      const k1 = yield* Effect.promise(generateEphemeralTotpEncryptionKey);
      const k2 = yield* Effect.promise(generateEphemeralTotpEncryptionKey);

      const before = authWith(createTotpKeyRing(k1));
      const { profile, enrolmentCode } = yield* enrolledWith(before, "rot-g@example.com", "rotg");
      const original = yield* credentialRow(profile.accountId);
      expect(original.keyVersion).toBe(TOTP_KEY_VERSION);

      const during = authWith(createTotpKeyRing(k2, k1));
      yield* Effect.flip(completeTotpStepUp(during, profile.accountId, enrolmentCode));
      yield* Effect.flip(completeTotpStepUp(during, profile.accountId, "000000"));

      const after = yield* credentialRow(profile.accountId);
      expect(
        Buffer.from(after.secretCiphertext).equals(Buffer.from(original.secretCiphertext)),
      ).toBe(true);
      expect(Buffer.from(after.iv).equals(Buffer.from(original.iv))).toBe(true);
      expect(after.keyVersion).toBe(TOTP_KEY_VERSION);
      expect(after.lastUsedStep).toBe(original.lastUsedStep);
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("keeps single use when the same statement also re-encrypts", () => {
    const { layer, hold } = makeHeldLayer();
    return Effect.gen(function* () {
      const k1 = yield* Effect.promise(generateEphemeralTotpEncryptionKey);
      const k2 = yield* Effect.promise(generateEphemeralTotpEncryptionKey);

      const before = authWith(createTotpKeyRing(k1));
      const { profile, secret } = yield* enrolledWith(before, "rot-f@example.com", "rotf");

      const during = authWith(createTotpKeyRing(k2, k1));
      const code = yield* codeAtStep(secret, currentStep() + 1);
      const outcomes = yield* twoSubmissionsAtOnce(
        hold,
        completeTotpStepUp(during, profile.accountId, code),
      );

      expect(outcomes.filter((o) => o._tag === "Success")).toHaveLength(1);

      const row = yield* credentialRow(profile.accountId);
      expect(row.keyVersion).toBe(TOTP_KEY_VERSION + 1);
      const opened = yield* Effect.promise(() =>
        decryptTotpSecret(createTotpKeyRing(k2), profile.accountId, {
          secretCiphertext: row.secretCiphertext,
          iv: row.iv,
          keyVersion: row.keyVersion,
        }),
      );
      expect(opened.secret).toEqual(secret);
    }).pipe(Effect.provide(layer));
  });
});

describe("TOTP failures are indistinguishable on the wire", () => {
  it.effect("answers the same message for a wrong code and for no credential", () =>
    Effect.gen(function* () {
      const { profile } = yield* enrolled("totp-j@example.com", "totpj");
      const noTotp = yield* auth.registerProfile("totp-k@example.com", "totpk");

      const wrong = yield* Effect.flip(completeTotpStepUp(auth, profile.accountId, "000000"));
      const absent = yield* Effect.flip(completeTotpStepUp(auth, noTotp.accountId, "000000"));

      expect(wrong.message).toBe(absent.message);
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("answers that same message for a replayed code", () =>
    Effect.gen(function* () {
      const { profile, secret } = yield* enrolled("totp-l@example.com", "totpl");
      const step = currentStep() + 1;
      const code = yield* codeAtStep(secret, step);
      yield* completeTotpStepUp(auth, profile.accountId, code);

      const replayed = yield* Effect.flip(completeTotpStepUp(auth, profile.accountId, code));
      const wrong = yield* Effect.flip(completeTotpStepUp(auth, profile.accountId, "000000"));
      expect(replayed.message).toBe(wrong.message);
    }).pipe(Effect.provide(makeLayer())),
  );
});

describe("TOTP per-account lockout", () => {
  it.effect("blocks even a CORRECT code once the threshold is crossed", () =>
    Effect.gen(function* () {
      const { profile, secret } = yield* enrolled("totp-m@example.com", "totpm");

      for (let i = 0; i < TOTP_LOCKOUT_THRESHOLD; i++) {
        yield* Effect.flip(completeTotpStepUp(auth, profile.accountId, "000000"));
      }

      const good = yield* codeAtStep(secret, currentStep() + 1);
      const err = yield* Effect.flip(completeTotpStepUp(auth, profile.accountId, good));
      expect(err._tag).toBe("AuthError");
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("clears the counter after a success", () =>
    Effect.gen(function* () {
      const memory = createInMemoryRecoveryLockoutStore();
      const slowReset = {
        ...memory,
        reset: (key: string, failures: number) =>
          Promise.resolve().then(() => memory.reset(key, failures)),
      };
      const service = createAuthService({ ...config, totpLockoutStore: slowReset });
      const { profile, secret } = yield* enrolledWith(service, "totp-n@example.com", "totpn");

      for (let i = 0; i < TOTP_LOCKOUT_THRESHOLD - 1; i++) {
        yield* Effect.flip(completeTotpStepUp(service, profile.accountId, "000000"));
      }

      vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
      advanceOneStep();
      yield* settle(
        completeTotpStepUp(service, profile.accountId, yield* codeAtStep(secret, currentStep())),
      );

      yield* Effect.flip(completeTotpStepUp(service, profile.accountId, "000000"));
      advanceOneStep();
      const ok = yield* completeTotpStepUp(
        service,
        profile.accountId,
        yield* codeAtStep(secret, currentStep()),
      );
      expect(ok.stepUpToken).toMatch(/^eyJ/);
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("denies a CORRECT code when the lockout store itself fails — fail closed", () =>
    Effect.gen(function* () {
      const { profile, secret } = yield* enrolled("totp-o@example.com", "totpo");

      const broken = {
        backend: "memory" as const,
        status: () => Promise.resolve({ status: "unknown" as const }),
        recordFailure: () => Promise.resolve("unknown" as const),
        reset: () => Promise.resolve(),
      };
      const failClosedAuth = createAuthService({ ...config, totpLockoutStore: broken });

      const good = yield* codeAtStep(secret, currentStep() + 1);
      const err = yield* Effect.flip(completeTotpStepUp(failClosedAuth, profile.accountId, good));
      expect(err._tag).toBe("AuthError");
    }).pipe(Effect.provide(makeLayer())),
  );

  it("the in-memory store cannot fail, so it counts from one and locks at the threshold", async () => {
    const store = createInMemoryRecoveryLockoutStore({ threshold: 3 });
    expect(await store.status("acc_x")).toEqual({ status: "open", failures: 0 });
    expect(await store.recordFailure("acc_x")).toBe(1);
    expect(await store.status("acc_x")).toEqual({ status: "open", failures: 1 });
    expect(await store.recordFailure("acc_x")).toBe(2);
    expect(await store.recordFailure("acc_x")).toBe(3);
    expect(await store.status("acc_x")).toEqual({ status: "locked", failures: 3 });
  });
});

describe("TOTP disable", () => {
  it.effect("removes the credential and is idempotent", () =>
    Effect.gen(function* () {
      const { profile } = yield* enrolled("totp-p@example.com", "totpp");

      const token = yield* mintStepUpToken(auth, profile.accountId, "passkey", "totp_disable");
      const first = yield* auth.disableTotp(profile.accountId, token);
      expect(first.disabled).toBe(true);

      const status = yield* auth.getTotpStatus(profile.accountId);
      expect(status.enrolled).toBe(false);

      const token2 = yield* mintStepUpToken(auth, profile.accountId, "passkey", "totp_disable");
      const second = yield* auth.disableTotp(profile.accountId, token2);
      expect(second.disabled).toBe(false);
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("refuses a step-up token minted for another ceremony", () =>
    Effect.gen(function* () {
      const { profile } = yield* enrolled("totp-q@example.com", "totpq");
      const wrong = yield* mintStepUpToken(auth, profile.accountId, "passkey", "recovery_generate");
      const err = yield* Effect.flip(auth.disableTotp(profile.accountId, wrong));
      expect(err._tag).toBe("AuthError");
    }).pipe(Effect.provide(makeLayer())),
  );
});

describe("TOTP enrolment and disable are audible", () => {
  it.effect("enrolment writes totp_enrolled and dispatches the notice", () => {
    const test = createTestLayerWithSqlite();
    return Effect.gen(function* () {
      const { profile } = yield* settle(enrolled("totp-ev1@example.com", "totpev1"));

      const { events } = yield* auth.listUnacknowledgedSecurityEvents(profile.accountId);
      expect(events.map((e) => e.kind)).toContain("totp_enrolled");

      const sent = test.email
        .recorded()
        .filter((e) => e.template === "totp-enrolled" && e.to === "totp-ev1@example.com");
      expect(sent).toHaveLength(1);
    }).pipe(Effect.provide(test.layer));
  });

  it.effect("disable writes totp_disabled and dispatches the notice", () => {
    const test = createTestLayerWithSqlite();
    return Effect.gen(function* () {
      const { profile } = yield* enrolled("totp-ev2@example.com", "totpev2");
      const token = yield* mintStepUpToken(auth, profile.accountId, "passkey", "totp_disable");
      yield* settle(auth.disableTotp(profile.accountId, token));

      const { events } = yield* auth.listUnacknowledgedSecurityEvents(profile.accountId);
      expect(events.map((e) => e.kind)).toContain("totp_disabled");

      const sent = test.email
        .recorded()
        .filter((e) => e.template === "totp-disabled" && e.to === "totp-ev2@example.com");
      expect(sent).toHaveLength(1);
    }).pipe(Effect.provide(test.layer));
  });
});

describe("which gates a totp-AMR step-up token reaches", () => {
  const mintTotpToken = (accountId: string, purpose: Parameters<typeof auth.issueStepUpToken>[2]) =>
    mintStepUpToken(auth, accountId, "totp", purpose);

  it.effect("is ACCEPTED at passkey_register", () =>
    Effect.gen(function* () {
      const profile = yield* auth.registerProfile("totp-r@example.com", "totpr");
      const token = yield* mintTotpToken(profile.accountId, "passkey_register");
      const outcome = yield* Effect.result(
        auth.verifyStepUpForPasskeyRegister(profile.accountId, token),
      );
      expect(outcome._tag).toBe("Success");
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("is REJECTED at the DIRECT passkey_delete verifier", () =>
    Effect.gen(function* () {
      const profile = yield* auth.registerProfile("totp-s@example.com", "totps");
      const token = yield* mintTotpToken(profile.accountId, "passkey_delete");
      const err = yield* Effect.flip(
        auth.verifyStepUpForPasskeyDelete(profile.accountId, token, "pk_000000000000"),
      );
      expect(err.message).toBe("Step-up factor not permitted");
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("is ACCEPTED at recovery_generate", () =>
    Effect.gen(function* () {
      const profile = yield* auth.registerProfile("totp-rg@example.com", "totprg");
      const token = yield* mintTotpToken(profile.accountId, "recovery_generate");
      const outcome = yield* Effect.result(
        auth.verifyStepUpForRecoveryGenerate(profile.accountId, token),
      );
      expect(outcome._tag).toBe("Success");
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("is ACCEPTED at account_delete, which shares that allow-list", () =>
    Effect.gen(function* () {
      const profile = yield* auth.registerProfile("totp-ad@example.com", "totpad");
      const token = yield* mintTotpToken(profile.accountId, "account_delete");
      const outcome = yield* Effect.result(
        auth.verifyStepUpForAccountDelete(profile.accountId, token),
      );
      expect(outcome._tag).toBe("Success");
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("is ACCEPTED at account_export, which shares that allow-list", () =>
    Effect.gen(function* () {
      const profile = yield* auth.registerProfile("totp-ae@example.com", "totpae");
      const token = yield* mintTotpToken(profile.accountId, "account_export");
      const outcome = yield* Effect.result(
        auth.verifyStepUpForAccountExport(profile.accountId, token),
      );
      expect(outcome._tag).toBe("Success");
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("is ACCEPTED at the security-event ack-all path", () =>
    Effect.gen(function* () {
      const { profile } = yield* enrolled("totp-ack@example.com", "totpack");
      const token = yield* mintTotpToken(profile.accountId, "security_event_ack");
      const { acknowledged } = yield* auth.acknowledgeAllSecurityEvents(profile.accountId, token);
      expect(acknowledged).toBeGreaterThan(0);
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("is REJECTED at email_change, which keeps an allow-list of its own", () =>
    Effect.gen(function* () {
      const profile = yield* auth.registerProfile("totp-t@example.com", "totpt");
      const token = yield* mintTotpToken(profile.accountId, "email_change");
      const err = yield* Effect.flip(auth.verifyStepUpForEmailChange(profile.accountId, token));
      expect(err.message).toBe("Step-up factor not permitted");
    }).pipe(Effect.provide(makeLayer())),
  );
});

describe("TOTP without an encryption key", () => {
  it.effect("fails closed rather than storing anything in plain text", () =>
    Effect.gen(function* () {
      const { totpEncryptionKeys: _dropped, ...withoutKey } = config;
      void _dropped;
      const keyless = createAuthService(withoutKey);

      const profile = yield* keyless.registerProfile("totp-u@example.com", "totpu");
      const token = yield* mintStepUpToken(keyless, profile.accountId, "passkey", "totp_enroll");

      const err = yield* Effect.flip(keyless.beginTotpEnrollment(profile.accountId, token));
      expect(err.message).toBe("TOTP is not configured");
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("treats an EMPTY key ring the same as no ring at all", () =>
    Effect.gen(function* () {
      const empty = createAuthService({ ...config, totpEncryptionKeys: new Map() });

      const profile = yield* empty.registerProfile("totp-empty@example.com", "totpempty");
      const token = yield* mintStepUpToken(empty, profile.accountId, "passkey", "totp_enroll");

      const enrolErr = yield* Effect.flip(empty.beginTotpEnrollment(profile.accountId, token));
      expect(enrolErr.message).toBe("TOTP is not configured");

      const verifyErr = yield* Effect.flip(completeTotpStepUp(empty, profile.accountId, "000000"));
      expect(verifyErr.message).toBe("TOTP is not configured");
    }).pipe(Effect.provide(makeLayer())),
  );
});

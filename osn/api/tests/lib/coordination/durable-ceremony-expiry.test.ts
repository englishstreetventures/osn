import { base32Decode, deriveTotpCode } from "@shared/crypto/totp";
import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { Effect } from "effect";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { duration, now } from "../../../src/lib/clock";
import { createDurableCoordination } from "../../../src/lib/coordination/durable";
import { createAuthService, type AuthConfig } from "../../../src/services/auth";
import { makeTestAuthConfig } from "../../helpers/auth-config";
import { createFakeNamespace } from "../../helpers/coordination-namespace";
import { createTestLayer } from "../../helpers/db";
import { signUpCaller } from "../../helpers/passkey-row";
import { mintStepUpToken } from "../../helpers/step-up-session";

const T0 = 1_767_225_600_789;
const OUTLIVES_EVERY_CEREMONY = duration({ hours: 1 });

let config: AuthConfig;

beforeAll(async () => {
  config = await makeTestAuthConfig();
});

afterEach(() => {
  vi.useRealTimers();
});

const harness = () => {
  const fake = createFakeNamespace();
  const stores = createDurableCoordination(fake.ns, () => {});
  const auth = createAuthService({ ...config, ceremonyStores: stores.ceremonyStores });
  const layer = createTestLayer();
  const run = <A, E>(effect: Effect.Effect<A, E, never>) => Effect.runPromise(effect);
  const on = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    run(Effect.provide(effect, layer) as Effect.Effect<A, E, never>);
  return { auth, stores: stores.ceremonyStores, on };
};

const failureOf = <A, E extends { readonly message: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.flip(effect), (error) => error.message);

describe("a ceremony's expiry, through the coordination store's JSON", () => {
  it("keeps a TOTP enrolment's expiry as epoch milliseconds, and refuses a right code once it passes", async () => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
    vi.setSystemTime(T0);
    const { auth, stores, on } = harness();
    const profile = await on(auth.registerProfile("f5-totp@example.com", "ffivetotp"));
    const stepUpToken = await on(
      mintStepUpToken(auth, profile.accountId, "passkey", "totp_enroll"),
    );
    const { totpSecret } = await on(auth.beginTotpEnrollment(profile.accountId, stepUpToken));

    const stored = await stores.pendingTotpEnrollments.get(profile.accountId);
    expect(stored?.expiresAt).toBe(T0 + 600_000);
    await stores.pendingTotpEnrollments.set(profile.accountId, stored!, OUTLIVES_EVERY_CEREMONY);

    vi.setSystemTime(T0 + 600_001);
    const code = await deriveTotpCode(
      base32Decode(totpSecret),
      Math.floor(now().epochMilliseconds / 30_000),
    );
    expect(await on(failureOf(auth.completeTotpEnrollment(profile.accountId, code, null)))).toBe(
      "Invalid or expired code",
    );
  });

  it("keeps a passkey registration challenge's expiry as epoch milliseconds, and refuses it once it passes", async () => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
    vi.setSystemTime(T0);
    const { auth, stores, on } = harness();
    const profile = await on(auth.registerProfile("f5-passkey@example.com", "ffivepasskey"));
    const caller = await on(signUpCaller(profile.accountId));
    await on(auth.beginPasskeyRegistration(profile.accountId, undefined, caller));

    const stored = await stores.registrationChallenges.get(profile.accountId);
    expect(stored?.expiresAt).toBe(T0 + 120_000);
    await stores.registrationChallenges.set(profile.accountId, stored!, OUTLIVES_EVERY_CEREMONY);

    vi.setSystemTime(T0 + 120_001);
    const attestation = { id: "unused" } as unknown as RegistrationResponseJSON;
    expect(
      await on(failureOf(auth.completePasskeyRegistration(profile.accountId, attestation, null))),
    ).toBe("Challenge expired or not found");
  });
});

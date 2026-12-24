import { Database } from "bun:sqlite";

import { accounts, passkeys, sessions } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { applySchema } from "@osn/db/testing";
import { makeLogEmailLive, type RecordedEmail } from "@shared/email";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { Effect, Layer } from "effect";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { fromEpochSeconds, now, toDbDate, toEpochSeconds } from "../../src/lib/clock";
import {
  MAX_PASSKEYS_PER_ACCOUNT,
  RECOVERY_ENROLMENT_PASSKEY_CEILING,
} from "../../src/services/auth/constants";
import { signUpCaller } from "../helpers/passkey-row";
import { completePasskeyStepUp, mintStepUpToken } from "../helpers/step-up-session";

const disownOutcomes = vi.hoisted(() => [] as string[]);
vi.mock("../../src/metrics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/metrics")>();
  return {
    ...actual,
    metricRecoveryDisown: (result: string) => {
      disownOutcomes.push(result);
      actual.metricRecoveryDisown(result as Parameters<typeof actual.metricRecoveryDisown>[0]);
    },
  };
});

vi.mock("@simplewebauthn/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@simplewebauthn/server")>();
  let seq = 0;
  return {
    ...actual,
    verifyRegistrationResponse: vi.fn(async () => {
      seq += 1;
      return {
        verified: true,
        registrationInfo: {
          credential: {
            id: `cd-cred-${seq}-${Math.random().toString(16).slice(2, 10)}`,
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
const { RECOVERY_COOLDOWN, RECOVERY_DISOWN_TTL } =
  await import("../../src/services/auth/constants");
const { createDefaultCeremonyStores } = await import("../../src/services/auth/stores");
const { makeTestAuthConfig } = await import("../helpers/auth-config");
const { createAuthRoutes } = await import("../helpers/routes");
const { recoveredResponse } = await import("../helpers/recovery-link");

type AuthConfig = Awaited<ReturnType<typeof makeTestAuthConfig>>;

let config: AuthConfig;
beforeAll(async () => {
  config = await makeTestAuthConfig();
});

const json = (path: string, init: RequestInit = {}) =>
  new Request(`http://localhost${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...init.headers },
  });

type TestDb = ReturnType<typeof drizzle>;

function makeApp(overrides: Partial<AuthConfig> = {}, wrapDb: (db: TestDb) => TestDb = (d) => d) {
  const sqlite = new Database(":memory:");
  applySchema(sqlite);
  const db = drizzle({ client: sqlite });
  const recorder = makeLogEmailLive();
  const routeLayer = Layer.merge(Layer.succeed(Db, { db: wrapDb(db) }), recorder.layer);
  const testLayer = Layer.merge(Layer.succeed(Db, { db }), recorder.layer);
  const merged = { ...config, ...overrides };
  const app = createAuthRoutes(merged, routeLayer);
  const auth = createAuthService(merged);
  const svc = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.runPromise(effect.pipe(Effect.provide(testLayer)) as Effect.Effect<A, E, never>);
  return { app, auth, db, svc, recorded: recorder.recorded };
}

const post = (app: { handle: (r: Request) => Promise<Response> }, path: string, body: unknown) =>
  app.handle(json(path, { method: "POST", body: JSON.stringify(body) }));

function disownTokenFrom(recorded: () => readonly RecordedEmail[]): string {
  const notice = recorded().find((r) => r.template === "recovery-used");
  if (!notice) throw new Error("no recovery-used notice was sent");
  const match = /#token=([^\s"<]+)/.exec(notice.text + notice.html);
  if (!match) throw new Error("recovery-used notice carried no disown token");
  return decodeURIComponent(match[1]!);
}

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

describe("the cooldown is asymmetric — the owner acts, the recovery waits", () => {
  it("a PRE-recovery passkey deletes a pre-recovery passkey immediately after a recovery", async () => {
    const h = makeApp();
    const profile = await h.svc(h.auth.registerProfile("cd-owner@example.com", "cdowner"));

    await h.svc(
      h.auth.beginPasskeyRegistration(
        profile.accountId,
        undefined,
        await h.svc(signUpCaller(profile.accountId)),
      ),
    );
    await h.svc(h.auth.completePasskeyRegistration(profile.accountId, fakeAttestation(), null));
    const [first] = await h.svc(
      Effect.promise(() =>
        h.db
          .select({ credentialId: passkeys.credentialId })
          .from(passkeys)
          .where(eq(passkeys.accountId, profile.accountId)),
      ),
    );
    await h.svc(h.auth.beginStepUpPasskey(profile.accountId));
    const { stepUpToken: registerToken } = await h.svc(
      completePasskeyStepUp(
        h.auth,
        profile.accountId,
        fakeAssertion(first!.credentialId),
        "passkey_register",
      ),
    );
    await h.svc(h.auth.beginPasskeyRegistration(profile.accountId, registerToken));
    await h.svc(h.auth.completePasskeyRegistration(profile.accountId, fakeAttestation(), null));
    const owned = await h.svc(
      Effect.promise(() =>
        h.db
          .select({ id: passkeys.id, credentialId: passkeys.credentialId })
          .from(passkeys)
          .where(eq(passkeys.accountId, profile.accountId)),
      ),
    );
    expect(owned).toHaveLength(2);

    const done = await recoveredResponse(h.app, h.recorded, "cd-owner@example.com");
    expect(done.status).toBe(201);

    await h.svc(h.auth.beginStepUpPasskey(profile.accountId));
    const { stepUpToken } = await h.svc(
      completePasskeyStepUp(
        h.auth,
        profile.accountId,
        fakeAssertion(owned[0]!.credentialId),
        "passkey_delete",
      ),
    );
    await h.svc(h.auth.verifyStepUpForPasskeyDelete(profile.accountId, stepUpToken, owned[1]!.id));
  });

  it("the recovery-enrolled passkey is refused against a pre-recovery one, then permitted", async () => {
    const h = makeApp();
    const profile = await h.svc(h.auth.registerProfile("cd-enrol@example.com", "cdenrol"));
    await h.svc(
      h.auth.beginPasskeyRegistration(
        profile.accountId,
        undefined,
        await h.svc(signUpCaller(profile.accountId)),
      ),
    );
    await h.svc(h.auth.completePasskeyRegistration(profile.accountId, fakeAttestation(), null));
    const [original] = await h.svc(
      Effect.promise(() =>
        h.db
          .select({ id: passkeys.id })
          .from(passkeys)
          .where(eq(passkeys.accountId, profile.accountId)),
      ),
    );

    const done = await recoveredResponse(h.app, h.recorded, "cd-enrol@example.com");
    const body = (await done.json()) as { session: { access_token: string } };

    const enrolled = await h.app.handle(
      json("/passkey/register/begin", {
        method: "POST",
        headers: { authorization: `Bearer ${body.session.access_token}` },
        body: JSON.stringify({ profileId: profile.id }),
      }),
    );
    expect(enrolled.status).toBe(200);
    await h.app.handle(
      json("/passkey/register/complete", {
        method: "POST",
        headers: { authorization: `Bearer ${body.session.access_token}` },
        body: JSON.stringify({ profileId: profile.id, attestation: {} }),
      }),
    );

    const rows = await h.svc(
      Effect.promise(() =>
        h.db
          .select({
            id: passkeys.id,
            credentialId: passkeys.credentialId,
            provenanceAmr: passkeys.provenanceAmr,
            createdAt: passkeys.createdAt,
          })
          .from(passkeys)
          .where(eq(passkeys.accountId, profile.accountId)),
      ),
    );
    const fresh = rows.find((r) => r.id !== original!.id)!;
    expect(fresh.provenanceAmr).toBe("recovery");

    await h.svc(h.auth.beginStepUpPasskey(profile.accountId));
    const first = await h.svc(
      completePasskeyStepUp(
        h.auth,
        profile.accountId,
        fakeAssertion(fresh.credentialId),
        "passkey_delete",
      ),
    );
    const err = await h
      .svc(h.auth.verifyStepUpForPasskeyDelete(profile.accountId, first.stepUpToken, original!.id))
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(err).not.toBeNull();

    await h.svc(
      Effect.promise(() =>
        h.db
          .update(passkeys)
          .set({ createdAt: toDbDate(now().subtract(RECOVERY_COOLDOWN).subtract({ minutes: 1 })) })
          .where(eq(passkeys.id, fresh.id)),
      ),
    );
    await h.svc(
      Effect.promise(() =>
        h.db
          .update(accounts)
          .set({
            lastRecoveredAt: toEpochSeconds(
              now().subtract(RECOVERY_COOLDOWN).subtract({ minutes: 1 }),
            ),
          })
          .where(eq(accounts.id, profile.accountId)),
      ),
    );
    await h.svc(h.auth.beginStepUpPasskey(profile.accountId));
    const second = await h.svc(
      completePasskeyStepUp(
        h.auth,
        profile.accountId,
        fakeAssertion(fresh.credentialId),
        "passkey_delete",
      ),
    );
    await h.svc(
      h.auth.verifyStepUpForPasskeyDelete(profile.accountId, second.stepUpToken, original!.id),
    );
  });

  it("an otp step-up cannot change the email inside the window, and can outside it", async () => {
    const h = makeApp();
    const profile = await h.svc(h.auth.registerProfile("cd-ec@example.com", "cdec"));

    const before = await h.svc(mintStepUpToken(h.auth, profile.accountId, "otp", "email_change"));
    await h.svc(h.auth.verifyStepUpForEmailChange(profile.accountId, before));

    await h.svc(
      Effect.promise(() =>
        h.db
          .update(accounts)
          .set({ lastRecoveredAt: toEpochSeconds(now()) })
          .where(eq(accounts.id, profile.accountId)),
      ),
    );
    const inside = await h.svc(mintStepUpToken(h.auth, profile.accountId, "otp", "email_change"));
    const err = await h.svc(h.auth.verifyStepUpForEmailChange(profile.accountId, inside)).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).not.toBeNull();

    await h.svc(
      Effect.promise(() =>
        h.db
          .update(accounts)
          .set({
            lastRecoveredAt: toEpochSeconds(
              now().subtract(RECOVERY_COOLDOWN).subtract({ minutes: 1 }),
            ),
          })
          .where(eq(accounts.id, profile.accountId)),
      ),
    );
    const after = await h.svc(mintStepUpToken(h.auth, profile.accountId, "otp", "email_change"));
    await h.svc(h.auth.verifyStepUpForEmailChange(profile.accountId, after));
  });
});

describe("one recovery per account per 72 hours", () => {
  it("a second email recovery inside the window is refused, and begin still answers 202", async () => {
    const h = makeApp();
    await h.svc(h.auth.registerProfile("cd-second@example.com", "cdsecond"));

    const one = await recoveredResponse(h.app, h.recorded, "cd-second@example.com");
    expect(one.status).toBe(201);

    const two = await recoveredResponse(h.app, h.recorded, "cd-second@example.com");
    expect(two.status).toBe(200);
    expect(two.headers.getSetCookie()).toEqual([]);
    expect(await two.json()).toEqual({ status: "expired" });

    const beginAgain = await post(h.app, "/login/recovery/email/begin", {
      identifier: "cd-second@example.com",
    });
    expect(beginAgain.status).toBe(202);
    expect(Object.keys((await beginAgain.json()) as object).toSorted()).toEqual([
      "claimSecret",
      "expiresAt",
      "pairingCode",
      "requestId",
    ]);
  });

  it("the recovery-code path is not refused inside the window", async () => {
    const h = makeApp();
    const profile = await h.svc(h.auth.registerProfile("cd-code@example.com", "cdcode"));
    await h.svc(
      h.auth.beginPasskeyRegistration(
        profile.accountId,
        undefined,
        await h.svc(signUpCaller(profile.accountId)),
      ),
    );
    await h.svc(h.auth.completePasskeyRegistration(profile.accountId, fakeAttestation(), null));

    await recoveredResponse(h.app, h.recorded, "cd-code@example.com");
    const [stamped] = await h.svc(
      Effect.promise(() =>
        h.db
          .select({ lastRecoveredAt: accounts.lastRecoveredAt })
          .from(accounts)
          .where(eq(accounts.id, profile.accountId)),
      ),
    );
    expect(stamped!.lastRecoveredAt).not.toBeNull();

    const generated = await h.svc(h.auth.generateRecoveryCodesForAccount(profile.accountId));
    const recoveryLogin = await post(h.app, "/login/recovery/complete", {
      identifier: "cd-code@example.com",
      code: generated.recoveryCodes[0]!,
    });
    expect(recoveryLogin.status).toBe(200);
  });

  it("the recovery-code path stamps the window it is exempt from", async () => {
    const h = makeApp();
    const profile = await h.svc(h.auth.registerProfile("cd-stamp@example.com", "cdstamp"));
    const generated = await h.svc(h.auth.generateRecoveryCodesForAccount(profile.accountId));

    const res = await post(h.app, "/login/recovery/complete", {
      identifier: "cd-stamp@example.com",
      code: generated.recoveryCodes[0]!,
    });
    expect(res.status).toBe(200);

    const [row] = await h.svc(
      Effect.promise(() =>
        h.db
          .select({ lastRecoveredAt: accounts.lastRecoveredAt })
          .from(accounts)
          .where(eq(accounts.id, profile.accountId)),
      ),
    );
    expect(row!.lastRecoveredAt).not.toBeNull();

    const token = await h.svc(mintStepUpToken(h.auth, profile.accountId, "otp", "email_change"));
    const err = await h.svc(h.auth.verifyStepUpForEmailChange(profile.accountId, token)).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).not.toBeNull();
  });
});

describe("POST /recovery/disown", () => {
  async function recoverAndEnrol(h: ReturnType<typeof makeApp>, email: string, handle: string) {
    const profile = await h.svc(h.auth.registerProfile(email, handle));
    await h.svc(
      h.auth.beginPasskeyRegistration(
        profile.accountId,
        undefined,
        await h.svc(signUpCaller(profile.accountId)),
      ),
    );
    await h.svc(h.auth.completePasskeyRegistration(profile.accountId, fakeAttestation(), null));
    const [original] = await h.svc(
      Effect.promise(() =>
        h.db
          .select({ id: passkeys.id })
          .from(passkeys)
          .where(eq(passkeys.accountId, profile.accountId)),
      ),
    );

    const done = await recoveredResponse(h.app, h.recorded, email);
    const body = (await done.json()) as { session: { access_token: string } };
    await h.app.handle(
      json("/passkey/register/begin", {
        method: "POST",
        headers: { authorization: `Bearer ${body.session.access_token}` },
        body: JSON.stringify({ profileId: profile.id }),
      }),
    );
    await h.app.handle(
      json("/passkey/register/complete", {
        method: "POST",
        headers: { authorization: `Bearer ${body.session.access_token}` },
        body: JSON.stringify({ profileId: profile.id, attestation: {} }),
      }),
    );
    const token = disownTokenFrom(h.recorded);
    return { profile, original: original!, token };
  }

  const passkeyIds = (h: ReturnType<typeof makeApp>, accountId: string) =>
    h.svc(
      Effect.promise(() =>
        h.db.select({ id: passkeys.id }).from(passkeys).where(eq(passkeys.accountId, accountId)),
      ),
    );

  it("revokes the recovery-enrolled credential, every session, and the window", async () => {
    const h = makeApp();
    const { profile, original, token } = await recoverAndEnrol(h, "dis-ok@example.com", "disok");
    expect(await passkeyIds(h, profile.accountId)).toHaveLength(2);

    const res = await post(h.app, "/recovery/disown", { token });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ status: "accepted" });

    const after = await passkeyIds(h, profile.accountId);
    expect(after).toHaveLength(1);
    expect(after[0]!.id).toBe(original.id);

    const liveSessions = await h.svc(
      Effect.promise(() =>
        h.db
          .select({ id: sessions.id })
          .from(sessions)
          .where(eq(sessions.accountId, profile.accountId)),
      ),
    );
    expect(liveSessions).toHaveLength(0);

    const [row] = await h.svc(
      Effect.promise(() =>
        h.db
          .select({ lastRecoveredAt: accounts.lastRecoveredAt })
          .from(accounts)
          .where(eq(accounts.id, profile.accountId)),
      ),
    );
    expect(row!.lastRecoveredAt).toBeNull();

    const again = await recoveredResponse(h.app, h.recorded, "dis-ok@example.com");
    expect(again.status).toBe(201);
  });

  it("is single use, and an expired or wrong token changes nothing", async () => {
    const h = makeApp();
    const { profile, token } = await recoverAndEnrol(h, "dis-once@example.com", "disonce");

    expect((await post(h.app, "/recovery/disown", { token })).status).toBe(202);

    const again = await recoveredResponse(h.app, h.recorded, "dis-once@example.com");
    expect(again.status).toBe(201);

    expect((await post(h.app, "/recovery/disown", { token })).status).toBe(202);
    const [row] = await h.svc(
      Effect.promise(() =>
        h.db
          .select({ lastRecoveredAt: accounts.lastRecoveredAt })
          .from(accounts)
          .where(eq(accounts.id, profile.accountId)),
      ),
    );
    expect(row!.lastRecoveredAt).not.toBeNull();

    const h2 = makeApp();
    const second = await recoverAndEnrol(h2, "dis-wrong@example.com", "diswrong");
    const [lookupId] = second.token.split(".");
    const forged = `${lookupId}.${"A".repeat(43)}`;
    const res = await post(h2.app, "/recovery/disown", { token: forged });
    expect(res.status).toBe(202);
    expect(await passkeyIds(h2, second.profile.accountId)).toHaveLength(2);

    const junk = await post(h2.app, "/recovery/disown", { token: "not-a-token" });
    expect(junk.status).toBe(202);
    expect(await passkeyIds(h2, second.profile.accountId)).toHaveLength(2);

    const stores = createDefaultCeremonyStores();
    const lagging = stores.recoveryDisownTokens;
    const h3 = makeApp({
      ceremonyStores: {
        ...stores,
        recoveryDisownTokens: {
          ...lagging,
          set: (key, value, ttl) => lagging.set(key, value, ttl.add(ttl)),
        },
      },
    });
    const late = await recoverAndEnrol(h3, "dis-late@example.com", "dislate");
    const mark = disownOutcomes.length;
    vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
    try {
      vi.setSystemTime(now().add(RECOVERY_DISOWN_TTL).add({ minutes: 1 }).epochMilliseconds);
      const expired = await post(h3.app, "/recovery/disown", { token: late.token });
      expect(expired.status).toBe(202);
    } finally {
      vi.useRealTimers();
    }
    expect(disownOutcomes.slice(mark)).toEqual(["invalid"]);
    expect(await passkeyIds(h3, late.profile.accountId)).toHaveLength(2);
  });

  it("never drops the account below one passkey", async () => {
    const h = makeApp();
    const profile = await h.svc(h.auth.registerProfile("dis-last@example.com", "dislast"));

    const done = await recoveredResponse(h.app, h.recorded, "dis-last@example.com");
    const body = (await done.json()) as { session: { access_token: string } };
    await h.app.handle(
      json("/passkey/register/begin", {
        method: "POST",
        headers: { authorization: `Bearer ${body.session.access_token}` },
        body: JSON.stringify({ profileId: profile.id }),
      }),
    );
    await h.app.handle(
      json("/passkey/register/complete", {
        method: "POST",
        headers: { authorization: `Bearer ${body.session.access_token}` },
        body: JSON.stringify({ profileId: profile.id, attestation: {} }),
      }),
    );
    await h.svc(
      Effect.promise(() =>
        h.db
          .update(passkeys)
          .set({ provenanceAmr: "recovery" })
          .where(eq(passkeys.accountId, profile.accountId)),
      ),
    );
    expect(await passkeyIds(h, profile.accountId)).toHaveLength(1);

    const token = disownTokenFrom(h.recorded);
    const res = await post(h.app, "/recovery/disown", { token });
    expect(res.status).toBe(202);

    expect(await passkeyIds(h, profile.accountId)).toHaveLength(1);
    const liveSessions = await h.svc(
      Effect.promise(() =>
        h.db
          .select({ id: sessions.id })
          .from(sessions)
          .where(eq(sessions.accountId, profile.accountId)),
      ),
    );
    expect(liveSessions).toHaveLength(0);
  });

  it("cannot reach past a LATER recovery — neither its credentials nor its window", async () => {
    const h = makeApp();
    const { profile, original, token } = await recoverAndEnrol(
      h,
      "dis-later@example.com",
      "dislater",
    );

    const [firstStamp] = await h.svc(
      Effect.promise(() =>
        h.db
          .select({ lastRecoveredAt: accounts.lastRecoveredAt })
          .from(accounts)
          .where(eq(accounts.id, profile.accountId)),
      ),
    );
    const secondRecoveryAt = firstStamp!.lastRecoveredAt! + 5;
    const secondCredential = `pk_${Math.random().toString(16).slice(2, 14).padEnd(12, "0")}`;
    await h.svc(
      Effect.promise(async () => {
        await h.db
          .update(accounts)
          .set({ lastRecoveredAt: secondRecoveryAt })
          .where(eq(accounts.id, profile.accountId));
        await h.db.insert(passkeys).values({
          id: secondCredential,
          accountId: profile.accountId,
          credentialId: `cred-${secondCredential}`,
          publicKey: "AAAA",
          counter: 0,
          transports: null,
          createdAt: toDbDate(fromEpochSeconds(secondRecoveryAt)),
          label: null,
          lastUsedAt: null,
          aaguid: null,
          backupEligible: false,
          backupState: false,
          provenanceAmr: "recovery",
        });
      }),
    );

    expect((await post(h.app, "/recovery/disown", { token })).status).toBe(202);

    const after = await h.svc(
      Effect.promise(() =>
        h.db
          .select({ id: passkeys.id })
          .from(passkeys)
          .where(eq(passkeys.accountId, profile.accountId)),
      ),
    );
    expect(after.map((r) => r.id).toSorted()).toEqual([original.id, secondCredential].toSorted());

    const [row] = await h.svc(
      Effect.promise(() =>
        h.db
          .select({ lastRecoveredAt: accounts.lastRecoveredAt })
          .from(accounts)
          .where(eq(accounts.id, profile.accountId)),
      ),
    );
    expect(row!.lastRecoveredAt).toBe(secondRecoveryAt);
  });

  it("spares a post-recovery credential the owner enrolled with a real passkey", async () => {
    const h = makeApp();
    const { profile, token } = await recoverAndEnrol(h, "dis-keep@example.com", "diskeep");

    const rows = await h.svc(
      Effect.promise(() =>
        h.db
          .select({
            id: passkeys.id,
            credentialId: passkeys.credentialId,
            provenanceAmr: passkeys.provenanceAmr,
          })
          .from(passkeys)
          .where(eq(passkeys.accountId, profile.accountId)),
      ),
    );
    const owned = rows.find((r) => r.provenanceAmr === "webauthn")!;
    await h.svc(h.auth.beginStepUpPasskey(profile.accountId));
    const { stepUpToken } = await h.svc(
      completePasskeyStepUp(
        h.auth,
        profile.accountId,
        fakeAssertion(owned.credentialId),
        "passkey_register",
      ),
    );
    await h.svc(h.auth.beginPasskeyRegistration(profile.accountId, stepUpToken));
    await h.svc(h.auth.completePasskeyRegistration(profile.accountId, fakeAttestation(), null));
    expect(await passkeyIds(h, profile.accountId)).toHaveLength(3);

    await post(h.app, "/recovery/disown", { token });

    const after = await h.svc(
      Effect.promise(() =>
        h.db
          .select({ id: passkeys.id, provenanceAmr: passkeys.provenanceAmr })
          .from(passkeys)
          .where(eq(passkeys.accountId, profile.accountId)),
      ),
    );
    expect(after).toHaveLength(2);
    expect(after.every((r) => r.provenanceAmr === "webauthn")).toBe(true);
  });
});

describe("the provenance gate through the routes", () => {
  async function recoveredAccount(h: ReturnType<typeof makeApp>, email: string, handle: string) {
    const profile = await h.svc(h.auth.registerProfile(email, handle));
    await h.svc(
      h.auth.beginPasskeyRegistration(
        profile.accountId,
        undefined,
        await h.svc(signUpCaller(profile.accountId)),
      ),
    );
    await h.svc(h.auth.completePasskeyRegistration(profile.accountId, fakeAttestation(), null));
    const [original] = await h.svc(
      Effect.promise(() =>
        h.db
          .select({ id: passkeys.id })
          .from(passkeys)
          .where(eq(passkeys.accountId, profile.accountId)),
      ),
    );

    const done = await recoveredResponse(h.app, h.recorded, email);
    const body = (await done.json()) as { session: { access_token: string } };
    await h.app.handle(
      json("/passkey/register/begin", {
        method: "POST",
        headers: { authorization: `Bearer ${body.session.access_token}` },
        body: JSON.stringify({ profileId: profile.id }),
      }),
    );
    await h.app.handle(
      json("/passkey/register/complete", {
        method: "POST",
        headers: { authorization: `Bearer ${body.session.access_token}` },
        body: JSON.stringify({ profileId: profile.id, attestation: {} }),
      }),
    );

    const rows = await h.svc(
      Effect.promise(() =>
        h.db
          .select({ id: passkeys.id, credentialId: passkeys.credentialId })
          .from(passkeys)
          .where(eq(passkeys.accountId, profile.accountId)),
      ),
    );
    const fresh = rows.find((r) => r.id !== original!.id)!;

    const tokens = await h.svc(
      h.auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      ),
    );
    return { profile, original: original!, fresh, accessToken: tokens.accessToken };
  }

  async function deleteToken(h: ReturnType<typeof makeApp>, accountId: string, credId: string) {
    await h.svc(h.auth.beginStepUpPasskey(accountId));
    const { stepUpToken } = await h.svc(
      completePasskeyStepUp(h.auth, accountId, fakeAssertion(credId), "passkey_delete"),
    );
    return stepUpToken;
  }

  it("DELETE /passkeys/:id refuses the older target and permits the asserter itself", async () => {
    const h = makeApp();
    const acct = await recoveredAccount(h, "rt-del@example.com", "rtdel");

    const refused = await h.app.handle(
      json(`/passkeys/${acct.original.id}`, {
        method: "DELETE",
        headers: {
          authorization: `Bearer ${acct.accessToken}`,
          "x-step-up-token": await deleteToken(h, acct.profile.accountId, acct.fresh.credentialId),
        },
      }),
    );
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ error: "invalid_request" });

    const permitted = await h.app.handle(
      json(`/passkeys/${acct.fresh.id}`, {
        method: "DELETE",
        headers: {
          authorization: `Bearer ${acct.accessToken}`,
          "x-step-up-token": await deleteToken(h, acct.profile.accountId, acct.fresh.credentialId),
        },
      }),
    );
    expect(permitted.status).toBe(200);
  });

  it("PATCH /passkeys/:id carries the same gate", async () => {
    const h = makeApp();
    const acct = await recoveredAccount(h, "rt-ren@example.com", "rtren");

    const refused = await h.app.handle(
      json(`/passkeys/${acct.original.id}`, {
        method: "PATCH",
        headers: { authorization: `Bearer ${acct.accessToken}` },
        body: JSON.stringify({
          label: "renamed",
          step_up_token: await deleteToken(h, acct.profile.accountId, acct.fresh.credentialId),
        }),
      }),
    );
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ error: "invalid_request" });

    const permitted = await h.app.handle(
      json(`/passkeys/${acct.fresh.id}`, {
        method: "PATCH",
        headers: { authorization: `Bearer ${acct.accessToken}` },
        body: JSON.stringify({
          label: "renamed",
          step_up_token: await deleteToken(h, acct.profile.accountId, acct.fresh.credentialId),
        }),
      }),
    );
    expect(permitted.status).toBe(200);
  });

  it("POST /account/email/:requestId/complete refuses an otp step-up inside the window", async () => {
    const h = makeApp();
    const acct = await recoveredAccount(h, "rt-ec@example.com", "rtec");
    const { settledHandle } = await import("../helpers/background");
    const { linkForRequest } = await import("../helpers/step-up-link");

    const confirmedChange = async () => {
      const begun = await settledHandle(
        h.app,
        json("/account/email/begin", {
          method: "POST",
          headers: { authorization: `Bearer ${acct.accessToken}` },
          body: JSON.stringify({ new_email: "rt-ec-new@example.com" }),
        }),
      );
      expect(begun.status).toBe(200);
      const request = (await begun.json()) as {
        requestId: string;
        claimSecret: string;
        pairingCode: string;
      };
      const link = linkForRequest(h.recorded(), request.requestId)!;
      const confirmed = await h.app.handle(
        json(`/email-link/${request.requestId}/confirm`, {
          method: "POST",
          body: JSON.stringify({ linkSecret: link.linkSecret, pairingPick: request.pairingCode }),
        }),
      );
      expect(await confirmed.json()).toEqual({ status: "confirmed" });
      return request;
    };

    const complete = async (request: { requestId: string; claimSecret: string }) =>
      h.app.handle(
        json(`/account/email/${request.requestId}/complete`, {
          method: "POST",
          headers: { authorization: `Bearer ${acct.accessToken}` },
          body: JSON.stringify({
            claimSecret: request.claimSecret,
            step_up_token: await h.svc(
              mintStepUpToken(h.auth, acct.profile.accountId, "otp", "email_change"),
            ),
          }),
        }),
      );

    const refused = await complete(await confirmedChange());
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ error: "invalid_request" });

    await h.svc(
      Effect.promise(() =>
        h.db
          .update(accounts)
          .set({
            lastRecoveredAt: toEpochSeconds(
              now().subtract(RECOVERY_COOLDOWN).subtract({ minutes: 1 }),
            ),
          })
          .where(eq(accounts.id, acct.profile.accountId)),
      ),
    );
    const permitted = await complete(await confirmedChange());
    expect(permitted.status).toBe(200);
    expect(await permitted.json()).toEqual({ email: "rt-ec-new@example.com" });
  });
});

describe("POST /recovery/disown — when the write fails", () => {
  type FailMode = "none" | "select" | "write";

  const rejecting = (): never => {
    const promise = Promise.reject(new Error("d1 unavailable"));
    void promise.catch(() => undefined);
    const chain = promise as unknown as Record<string, unknown>;
    for (const method of ["from", "where", "limit", "values", "set"]) {
      chain[method] = () => chain;
    }
    return chain as never;
  };

  interface Brittle {
    mode: FailMode;
    remaining: number;
  }

  const brittle =
    (state: Brittle) =>
    (db: TestDb): TestDb =>
      new Proxy(db, {
        get(target, prop, receiver) {
          const armed = state.remaining > 0;
          if (armed && prop === "select" && state.mode === "select") {
            state.remaining -= 1;
            return () => rejecting();
          }
          if (armed && prop === "insert" && state.mode === "write") {
            state.remaining -= 1;
            return () => rejecting();
          }
          const value = Reflect.get(target, prop, receiver);
          return typeof value === "function" ? (value as () => unknown).bind(target) : value;
        },
      });

  async function recoverAndEnrol(h: ReturnType<typeof makeApp>, email: string, handle: string) {
    const profile = await h.svc(h.auth.registerProfile(email, handle));
    await h.svc(
      h.auth.beginPasskeyRegistration(
        profile.accountId,
        undefined,
        await h.svc(signUpCaller(profile.accountId)),
      ),
    );
    await h.svc(h.auth.completePasskeyRegistration(profile.accountId, fakeAttestation(), null));

    const done = await recoveredResponse(h.app, h.recorded, email);
    const body = (await done.json()) as { session: { access_token: string } };
    await h.app.handle(
      json("/passkey/register/begin", {
        method: "POST",
        headers: { authorization: `Bearer ${body.session.access_token}` },
        body: JSON.stringify({ profileId: profile.id }),
      }),
    );
    await h.app.handle(
      json("/passkey/register/complete", {
        method: "POST",
        headers: { authorization: `Bearer ${body.session.access_token}` },
        body: JSON.stringify({ profileId: profile.id, attestation: {} }),
      }),
    );
    return { profile, token: disownTokenFrom(h.recorded) };
  }

  const stateOf = (h: ReturnType<typeof makeApp>, accountId: string) =>
    h.svc(
      Effect.gen(function* () {
        const pks = yield* Effect.promise(() =>
          h.db.select({ id: passkeys.id }).from(passkeys).where(eq(passkeys.accountId, accountId)),
        );
        const live = yield* Effect.promise(() =>
          h.db.select({ id: sessions.id }).from(sessions).where(eq(sessions.accountId, accountId)),
        );
        const [row] = yield* Effect.promise(() =>
          h.db
            .select({ lastRecoveredAt: accounts.lastRecoveredAt })
            .from(accounts)
            .where(eq(accounts.id, accountId)),
        );
        return { passkeys: pks.length, sessions: live.length, window: row!.lastRecoveredAt };
      }),
    );

  it("a failed READ answers 500, records revoke_failed, and changes nothing", async () => {
    const fault: Brittle = { mode: "none", remaining: 0 };
    const h = makeApp({}, brittle(fault));
    const { profile, token } = await recoverAndEnrol(h, "fail-read@example.com", "failread");
    const before = await stateOf(h, profile.accountId);
    expect(before.passkeys).toBe(2);
    expect(before.window).not.toBeNull();

    fault.mode = "select";
    fault.remaining = 1;
    const mark = disownOutcomes.length;
    const res = await post(h.app, "/recovery/disown", { token });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "internal_error" });
    expect(disownOutcomes.slice(mark)).toEqual(["revoke_failed"]);
    expect(await stateOf(h, profile.accountId)).toEqual(before);

    fault.mode = "none";
    const retry = await post(h.app, "/recovery/disown", { token });
    expect(retry.status).toBe(202);
    expect(disownOutcomes.slice(mark)).toEqual(["revoke_failed", "accepted"]);
    const after = await stateOf(h, profile.accountId);
    expect(after).toEqual({ passkeys: 1, sessions: 0, window: null });
  });

  it("a failed WRITE answers 500, records revoke_failed, and leaves the window open", async () => {
    const fault: Brittle = { mode: "none", remaining: 0 };
    const h = makeApp({}, brittle(fault));
    const { profile, token } = await recoverAndEnrol(h, "fail-write@example.com", "failwrite");

    fault.mode = "write";
    fault.remaining = 1;
    const mark = disownOutcomes.length;
    const res = await post(h.app, "/recovery/disown", { token });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "internal_error" });
    expect(disownOutcomes.slice(mark)).toEqual(["revoke_failed"]);
    expect((await stateOf(h, profile.accountId)).window).not.toBeNull();

    fault.mode = "none";
    expect((await post(h.app, "/recovery/disown", { token })).status).toBe(202);
    expect(disownOutcomes.slice(mark)).toEqual(["revoke_failed", "accepted"]);
    expect((await stateOf(h, profile.accountId)).window).toBeNull();
  });
});

describe("the passkey ceiling, over the real recovery routes", () => {
  const seedToCap = async (h: ReturnType<typeof makeApp>, accountId: string, from: number) => {
    for (let i = from; i < MAX_PASSKEYS_PER_ACCOUNT; i++) {
      await h.svc(
        Effect.promise(() =>
          h.db.insert(passkeys).values({
            id: `pk_ceil${i}`,
            accountId,
            credentialId: `ceiling-credential-${i}`,
            publicKey: "AQIDBA==",
            counter: 0,
            transports: null,
            createdAt: toDbDate(now()),
            label: null,
            provenanceAmr: "webauthn",
            lastUsedAt: null,
            aaguid: null,
            backupEligible: false,
            backupState: false,
            updatedAt: toEpochSeconds(now()),
          }),
        ),
      );
    }
  };

  it("an account at the cap completes an email recovery and ends up enrolled", async () => {
    const h = makeApp();
    const email = "ceil-route@example.com";
    const profile = await h.svc(h.auth.registerProfile(email, "ceilroute"));
    await h.svc(
      h.auth.beginPasskeyRegistration(
        profile.accountId,
        undefined,
        await h.svc(signUpCaller(profile.accountId)),
      ),
    );
    await h.svc(h.auth.completePasskeyRegistration(profile.accountId, fakeAttestation(), null));
    await seedToCap(h, profile.accountId, 1);

    const done = await recoveredResponse(h.app, h.recorded, email);
    expect(done.status).toBe(201);
    const body = (await done.json()) as { session: { access_token: string } };

    const begun = await h.app.handle(
      json("/passkey/register/begin", {
        method: "POST",
        headers: { authorization: `Bearer ${body.session.access_token}` },
        body: JSON.stringify({ profileId: profile.id }),
      }),
    );
    expect(begun.status).toBe(200);

    const completed = await h.app.handle(
      json("/passkey/register/complete", {
        method: "POST",
        headers: { authorization: `Bearer ${body.session.access_token}` },
        body: JSON.stringify({ profileId: profile.id, attestation: {} }),
      }),
    );
    expect(completed.status).toBe(200);

    const rows = await h.svc(
      Effect.promise(() =>
        h.db
          .select({ id: passkeys.id, provenanceAmr: passkeys.provenanceAmr })
          .from(passkeys)
          .where(eq(passkeys.accountId, profile.accountId)),
      ),
    );
    expect(rows).toHaveLength(RECOVERY_ENROLMENT_PASSKEY_CEILING);
    expect(rows.filter((r) => r.provenanceAmr === "recovery")).toHaveLength(1);
  });

  it("a second recovery leaves the credential the first one lent standing", async () => {
    const h = makeApp();
    const email = "ceil-second@example.com";
    const profile = await h.svc(h.auth.registerProfile(email, "ceilsecond"));
    await h.svc(
      h.auth.beginPasskeyRegistration(
        profile.accountId,
        undefined,
        await h.svc(signUpCaller(profile.accountId)),
      ),
    );
    await h.svc(h.auth.completePasskeyRegistration(profile.accountId, fakeAttestation(), null));
    await seedToCap(h, profile.accountId, 1);
    await h.svc(
      Effect.promise(() =>
        h.db.insert(passkeys).values({
          id: "pk_ceil_matured",
          accountId: profile.accountId,
          credentialId: "ceiling-matured-credential",
          publicKey: "AQIDBA==",
          counter: 0,
          transports: null,
          createdAt: toDbDate(now().subtract(RECOVERY_COOLDOWN).subtract({ hours: 1 })),
          label: null,
          provenanceAmr: "recovery",
          lastUsedAt: null,
          aaguid: null,
          backupEligible: false,
          backupState: false,
          updatedAt: toEpochSeconds(now()),
        }),
      ),
    );

    const done = await recoveredResponse(h.app, h.recorded, email);
    expect(done.status).toBe(201);
    const body = (await done.json()) as { session: { access_token: string } };

    for (const route of ["/passkey/register/begin", "/passkey/register/complete"]) {
      const res = await h.app.handle(
        json(route, {
          method: "POST",
          headers: { authorization: `Bearer ${body.session.access_token}` },
          body: JSON.stringify({
            profileId: profile.id,
            ...(route.endsWith("complete") ? { attestation: {} } : {}),
          }),
        }),
      );
      expect(res.status).toBe(200);
    }

    const rows = await h.svc(
      Effect.promise(() =>
        h.db
          .select({ id: passkeys.id })
          .from(passkeys)
          .where(eq(passkeys.accountId, profile.accountId)),
      ),
    );
    expect(rows.map((r) => r.id)).toContain("pk_ceil_matured");
    expect(rows).toHaveLength(RECOVERY_ENROLMENT_PASSKEY_CEILING + 1);
  });
});

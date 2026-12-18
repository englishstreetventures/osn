import { Database } from "bun:sqlite";

import { totpCredentials } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { applySchema } from "@osn/db/testing";
import { base32Decode, deriveTotpCode } from "@shared/crypto/totp";
import { EmailService, makeLogEmailLive } from "@shared/email";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { Effect, Layer } from "effect";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { now } from "../../src/lib/clock";
import {
  createInMemoryRecoveryLockoutStore,
  type RecoveryLockoutStore,
} from "../../src/lib/recovery-lockout-store";
import * as metrics from "../../src/metrics";
import { createAuthService, type AuthConfig } from "../../src/services/auth";
import {
  RECOVERY_TOKEN_AUDIENCE,
  TOTP_LOCKOUT,
  TOTP_LOCKOUT_THRESHOLD,
} from "../../src/services/auth/constants";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { settledHandle } from "../helpers/background";
import { createAuthRoutes } from "../helpers/routes";
import { mintStepUpToken } from "../helpers/step-up-session";

let config: AuthConfig;

beforeAll(async () => {
  config = await makeTestAuthConfig();
});

const STEP_SECONDS = 30;

const json = (path: string, init: RequestInit = {}) =>
  new Request(`http://localhost${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...init.headers },
  });

const payloadOf = (jwt: string): Record<string, unknown> =>
  JSON.parse(Buffer.from(jwt.split(".")[1]!, "base64url").toString()) as Record<string, unknown>;

type RouteApp = { handle: (request: Request) => Promise<Response> };

function makeApp(emailLayer?: Layer.Layer<EmailService>, overrides: Partial<AuthConfig> = {}) {
  const sqlite = new Database(":memory:");
  applySchema(sqlite);
  const db = drizzle({ client: sqlite });
  const recorder = makeLogEmailLive();
  const layer = Layer.merge(Layer.succeed(Db, { db }), emailLayer ?? recorder.layer);
  const merged = { ...config, ...overrides };
  const app = createAuthRoutes(merged, layer);
  const auth = createAuthService(merged);
  const svc = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.runPromise(effect.pipe(Effect.provide(layer)) as Effect.Effect<A, E, never>);
  const seed = async (emailAddr: string, handle: string) => {
    const profile = await svc(auth.registerProfile(emailAddr, handle));
    return profile;
  };
  return { app, auth, db, svc, seed, recorded: recorder.recorded };
}

async function enrolTotp(
  app: RouteApp,
  auth: ReturnType<typeof createAuthService>,
  svc: <A, E, R>(effect: Effect.Effect<A, E, R>) => Promise<A>,
  accountId: string,
  accessToken: string,
): Promise<Uint8Array> {
  const stepUp = await svc(mintStepUpToken(auth, accountId, "passkey", "totp_enroll"));
  const begun = (await (
    await app.handle(
      json("/totp/enroll/begin", {
        method: "POST",
        body: JSON.stringify({ step_up_token: stepUp }),
        headers: { authorization: `Bearer ${accessToken}` },
      }),
    )
  ).json()) as { totpSecret: string };
  const secret = base32Decode(begun.totpSecret);
  await app.handle(
    json("/totp/enroll/complete", {
      method: "POST",
      body: JSON.stringify({
        code: await deriveTotpCode(
          secret,
          Math.floor(now().epochMilliseconds / 1000 / STEP_SECONDS),
        ),
      }),
      headers: { authorization: `Bearer ${accessToken}` },
    }),
  );
  return secret;
}

describe("POST /login/recovery/totp/complete", () => {
  async function seedEnrolled(emailAddr: string, handle: string) {
    const harness = makeApp();
    const profile = await harness.seed(emailAddr, handle);
    const tokens = await harness.svc(
      harness.auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      ),
    );
    const secret = await enrolTotp(
      harness.app,
      harness.auth,
      harness.svc,
      profile.accountId,
      tokens.accessToken,
    );
    return { ...harness, profile, tokens, secret };
  }

  it("mints a restricted session from a code, by handle", async () => {
    const { app, secret } = await seedEnrolled("rt-ok@example.com", "rtok");
    const step = Math.floor(now().epochMilliseconds / 1000 / STEP_SECONDS) + 1;

    const res = await app.handle(
      json("/login/recovery/totp/complete", {
        method: "POST",
        body: JSON.stringify({ identifier: "rtok", code: await deriveTotpCode(secret, step) }),
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { session: { access_token: string } };
    expect(payloadOf(body.session.access_token)["aud"]).toBe(RECOVERY_TOKEN_AUDIENCE);
    expect(res.headers.get("set-cookie")).toContain("osn_session=");
  });

  it("mints a restricted session from a code, by EMAIL ADDRESS", async () => {
    const { app, secret } = await seedEnrolled("rt-byemail@example.com", "rtbyemail");
    const step = Math.floor(now().epochMilliseconds / 1000 / STEP_SECONDS) + 1;

    const res = await app.handle(
      json("/login/recovery/totp/complete", {
        method: "POST",
        body: JSON.stringify({
          identifier: "rt-byemail@example.com",
          code: await deriveTotpCode(secret, step),
        }),
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { profile: { handle: string } };
    expect(body.profile.handle).toBe("rtbyemail");
  });

  it("sends the recovery-used notice, exactly as the email factor does", async () => {
    const { app, secret, recorded } = await seedEnrolled("rt-notice@example.com", "rtnotice");
    const step = Math.floor(now().epochMilliseconds / 1000 / STEP_SECONDS) + 1;

    const res = await settledHandle(
      app,
      json("/login/recovery/totp/complete", {
        method: "POST",
        body: JSON.stringify({
          identifier: "rtnotice",
          code: await deriveTotpCode(secret, step),
        }),
      }),
    );
    expect(res.status).toBe(200);

    const notices = recorded().filter((r) => r.template === "recovery-used");
    expect(notices).toHaveLength(1);
    expect(notices[0]!.to).toBe("rt-notice@example.com");
  });

  it("refuses a replayed code", async () => {
    const { app, tokens, secret } = await seedEnrolled("rt-replay@example.com", "rtreplay");
    const step = Math.floor(now().epochMilliseconds / 1000 / STEP_SECONDS) + 1;
    const code = await deriveTotpCode(secret, step);

    const spent = await app.handle(
      json("/step-up/totp/complete", {
        method: "POST",
        body: JSON.stringify({ code, purpose: "passkey_register" }),
        headers: { authorization: `Bearer ${tokens.accessToken}` },
      }),
    );
    expect(spent.status).toBe(200);

    const replayed = await app.handle(
      json("/login/recovery/totp/complete", {
        method: "POST",
        body: JSON.stringify({ identifier: "rtreplay", code }),
      }),
    );
    const unknown = await app.handle(
      json("/login/recovery/totp/complete", {
        method: "POST",
        body: JSON.stringify({ identifier: "rtnobody", code }),
      }),
    );
    expect(replayed.status).toBe(400);
    expect(await replayed.json()).toEqual(await unknown.json());
  });

  it("refuses a second TOTP recovery inside the cooldown", async () => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
    const cooldown = vi.spyOn(metrics, "metricRecoveryCooldown");
    try {
      const { app, secret } = await seedEnrolled("rt-again@example.com", "rtagain");
      const step = Math.floor(now().epochMilliseconds / 1000 / STEP_SECONDS) + 1;

      const first = await app.handle(
        json("/login/recovery/totp/complete", {
          method: "POST",
          body: JSON.stringify({ identifier: "rtagain", code: await deriveTotpCode(secret, step) }),
        }),
      );
      expect(first.status).toBe(200);
      expect(cooldown).not.toHaveBeenCalled();

      vi.setSystemTime(now().epochMilliseconds + STEP_SECONDS * 1000);
      const second = await app.handle(
        json("/login/recovery/totp/complete", {
          method: "POST",
          body: JSON.stringify({
            identifier: "rtagain",
            code: await deriveTotpCode(secret, step + 1),
          }),
        }),
      );
      expect(second.status).toBe(400);
      expect(cooldown.mock.calls).toEqual([["second_recovery_refused"]]);
    } finally {
      cooldown.mockRestore();
      vi.useRealTimers();
    }
  });

  it("refuses an account with no confirmed credential, and an unknown identifier, alike", async () => {
    const { app, seed, db, profile, secret } = await seedEnrolled(
      "rt-unconfirmed@example.com",
      "rtunconfirmed",
    );
    await db
      .update(totpCredentials)
      .set({ confirmedAt: null })
      .where(eq(totpCredentials.accountId, profile.accountId));
    await seed("rt-none@example.com", "rtnone");
    const step = Math.floor(now().epochMilliseconds / 1000 / STEP_SECONDS) + 1;

    const notEnrolled = await app.handle(
      json("/login/recovery/totp/complete", {
        method: "POST",
        body: JSON.stringify({ identifier: "rtnone", code: "000000" }),
      }),
    );
    const unconfirmed = await app.handle(
      json("/login/recovery/totp/complete", {
        method: "POST",
        body: JSON.stringify({
          identifier: "rtunconfirmed",
          code: await deriveTotpCode(secret, step),
        }),
      }),
    );
    const unknown = await app.handle(
      json("/login/recovery/totp/complete", {
        method: "POST",
        body: JSON.stringify({ identifier: "rtnobody", code: "000000" }),
      }),
    );

    expect(notEnrolled.status).toBe(400);
    expect(unconfirmed.status).toBe(400);
    expect(unknown.status).toBe(400);
    const unknownBody: unknown = await unknown.json();
    expect(await notEnrolled.json()).toEqual(unknownBody);
    expect(await unconfirmed.json()).toEqual(unknownBody);
  });

  it("does not lock the authenticated step-up ceremony", async () => {
    const { app, tokens, secret } = await seedEnrolled("rt-lock@example.com", "rtlock");

    for (let i = 0; i < 6; i++) {
      const res = await app.handle(
        json("/login/recovery/totp/complete", {
          method: "POST",
          body: JSON.stringify({ identifier: "rtlock", code: "000000" }),
        }),
      );
      expect(res.status).toBe(400);
    }

    const step = Math.floor(now().epochMilliseconds / 1000 / STEP_SECONDS) + 1;
    const stepUp = await app.handle(
      json("/step-up/totp/complete", {
        method: "POST",
        body: JSON.stringify({
          code: await deriveTotpCode(secret, step),
          purpose: "passkey_register",
        }),
        headers: { authorization: `Bearer ${tokens.accessToken}` },
      }),
    );
    expect(stepUp.status).toBe(200);
  });
});

interface Hops {
  totpLockout: number;
  totpCredentials: number;
  recoveryLockout: number;
  recoveryOtpLockout: number;
}

const zeroHops = (): Hops => ({
  totpLockout: 0,
  totpCredentials: 0,
  recoveryLockout: 0,
  recoveryOtpLockout: 0,
});

function countingLockout(bump: () => void, inner: RecoveryLockoutStore): RecoveryLockoutStore {
  return {
    backend: inner.backend,
    status: (id) => {
      bump();
      return inner.status(id);
    },
    recordFailure: (id) => {
      bump();
      return inner.recordFailure(id);
    },
    reset: (id, failures) => {
      bump();
      return inner.reset(id, failures);
    },
  };
}

function makeCountingApp(options: { readonly lockoutsUnreachable?: boolean } = {}) {
  const hops = zeroHops();
  const unreachable: RecoveryLockoutStore = {
    backend: "memory",
    status: () => Promise.resolve({ status: "unknown" as const }),
    recordFailure: () => Promise.resolve("unknown"),
    reset: () => Promise.resolve(),
  };
  const lockoutStore = (limits?: Parameters<typeof createInMemoryRecoveryLockoutStore>[0]) =>
    options.lockoutsUnreachable ? unreachable : createInMemoryRecoveryLockoutStore(limits);
  const sqlite = new Database(":memory:");
  applySchema(sqlite);
  const db = drizzle({
    client: sqlite,
    logger: {
      logQuery: (query: string) => {
        if (query.includes("totp_credentials")) hops.totpCredentials += 1;
      },
    },
  });
  const recorder = makeLogEmailLive();
  const layer = Layer.merge(Layer.succeed(Db, { db }), recorder.layer);

  const merged: AuthConfig = {
    ...config,
    totpLockoutStore: countingLockout(
      () => {
        hops.totpLockout += 1;
      },
      lockoutStore({
        threshold: TOTP_LOCKOUT_THRESHOLD,
        lockout: TOTP_LOCKOUT,
      }),
    ),
    recoveryLockoutStore: countingLockout(() => {
      hops.recoveryLockout += 1;
    }, createInMemoryRecoveryLockoutStore()),
    recoveryOtpLockoutStore: countingLockout(() => {
      hops.recoveryOtpLockout += 1;
    }, createInMemoryRecoveryLockoutStore()),
  };

  const app = createAuthRoutes(merged, layer);
  const auth = createAuthService(merged);
  const svc = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.runPromise(effect.pipe(Effect.provide(layer)) as Effect.Effect<A, E, never>);
  const seed = (emailAddr: string, handle: string) => svc(auth.registerProfile(emailAddr, handle));

  const measure = async (run: () => Promise<unknown>): Promise<Hops> => {
    const before = { ...hops };
    await run();
    return {
      totpLockout: hops.totpLockout - before.totpLockout,
      totpCredentials: hops.totpCredentials - before.totpCredentials,
      recoveryLockout: hops.recoveryLockout - before.recoveryLockout,
      recoveryOtpLockout: hops.recoveryOtpLockout - before.recoveryOtpLockout,
    };
  };

  return { app, auth, svc, seed, recorded: recorder.recorded, measure };
}

const post = (app: RouteApp, path: string, body: unknown) =>
  app.handle(json(path, { method: "POST", body: JSON.stringify(body) }));

describe("recovery routes cost the same however a request ends", () => {
  it("POST /login/recovery/totp/complete — an unknown identifier costs what a real account costs", async () => {
    const bareHarness = makeCountingApp();
    await bareHarness.seed("hp-tbare@example.com", "hptbare");
    const bare = await bareHarness.measure(() =>
      post(bareHarness.app, "/login/recovery/totp/complete", {
        identifier: "hptbare",
        code: "000000",
      }),
    );

    const enrolledHarness = makeCountingApp();
    const profile = await enrolledHarness.seed("hp-tenrol@example.com", "hptenrol");
    const tokens = await enrolledHarness.svc(
      enrolledHarness.auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      ),
    );
    await enrolTotp(
      enrolledHarness.app,
      enrolledHarness.auth,
      enrolledHarness.svc,
      profile.accountId,
      tokens.accessToken,
    );
    const enrolled = await enrolledHarness.measure(() =>
      post(enrolledHarness.app, "/login/recovery/totp/complete", {
        identifier: "hptenrol",
        code: "000000",
      }),
    );

    const unknownHarness = makeCountingApp();
    const unknown = await unknownHarness.measure(() =>
      post(unknownHarness.app, "/login/recovery/totp/complete", {
        identifier: "hp-tnobody@example.com",
        code: "000000",
      }),
    );

    const shape = (h: Hops) => ({
      lockout: h.totpLockout,
      credentials: h.totpCredentials,
      recoveryLockout: h.recoveryLockout,
      recoveryOtpLockout: h.recoveryOtpLockout,
    });
    const lockedHarness = makeCountingApp();
    await lockedHarness.seed("hp-tlock@example.com", "hptlock");
    for (let i = 0; i < TOTP_LOCKOUT_THRESHOLD; i++) {
      await post(lockedHarness.app, "/login/recovery/totp/complete", {
        identifier: "hptlock",
        code: "000000",
      });
    }
    const locked = await lockedHarness.measure(() =>
      post(lockedHarness.app, "/login/recovery/totp/complete", {
        identifier: "hptlock",
        code: "000000",
      }),
    );

    expect(shape(bare)).toEqual({
      lockout: 1,
      credentials: 1,
      recoveryLockout: 0,
      recoveryOtpLockout: 0,
    });
    expect(shape(enrolled)).toEqual(shape(bare));
    expect(shape(unknown)).toEqual(shape(bare));
    expect(shape(locked)).toEqual(shape(bare));
  });
});

describe("recovery routes cost the same when the lockout counter cannot be read", () => {
  it("POST /login/recovery/totp/complete — a real account costs what nobody costs", async () => {
    const realHarness = makeCountingApp({ lockoutsUnreachable: true });
    await realHarness.seed("hu-treal@example.com", "hutreal");
    const real = await realHarness.measure(() =>
      post(realHarness.app, "/login/recovery/totp/complete", {
        identifier: "hutreal",
        code: "000000",
      }),
    );

    const unknownHarness = makeCountingApp({ lockoutsUnreachable: true });
    const unknown = await unknownHarness.measure(() =>
      post(unknownHarness.app, "/login/recovery/totp/complete", {
        identifier: "hu-tnobody@example.com",
        code: "000000",
      }),
    );

    expect(real.totpLockout).toBe(1);
    expect(real.totpCredentials).toBe(1);
    expect(unknown.totpLockout).toBe(real.totpLockout);
    expect(unknown.totpCredentials).toBe(real.totpCredentials);
  });
});

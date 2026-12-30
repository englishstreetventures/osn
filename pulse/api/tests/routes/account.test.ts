import { pulseEnrollmentNotices } from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { makeAccessTokenSigner, type AccessTokenSigner } from "@shared/crypto/testing";
import { eq } from "drizzle-orm";
import { Effect, ManagedRuntime } from "effect";
import { describe, it, expect, beforeAll, vi } from "vitest";

import { createTestLayer } from "../helpers/db";
import { moment } from "../helpers/time";

vi.mock("../../src/lib/osn-bridge", () => ({
  verifyStepUp: vi.fn(() => Effect.succeed({ ok: true, accountId: "acc_test" } as const)),
  notifyAppLeft: vi.fn(() => Effect.succeed({ closed: true } as const)),
  notifyAppJoined: vi.fn(() => Effect.succeed({ enrolled: true } as const)),
}));

import { notifyAppJoined, notifyAppLeft, verifyStepUp } from "../../src/lib/osn-bridge";
import { createAccountRoutes } from "../../src/routes/account";
import { webSessionService, type WebIdentity } from "../../src/services/webSession";
import { TEST_VERIFICATION } from "../helpers/verification";

let signer: AccessTokenSigner;
let testPublicKey: CryptoKey;

beforeAll(async () => {
  signer = await makeAccessTokenSigner();
  testPublicKey = signer.publicKey;
});

const makeToken = (profileId: string) => signer.sign(profileId);

function makeApp() {
  return createAccountRoutes(createTestLayer(), TEST_VERIFICATION, testPublicKey);
}

function makeAppWithSharedDb() {
  const layer = createTestLayer();
  return {
    app: createAccountRoutes(layer, TEST_VERIFICATION, testPublicKey),
    runtime: ManagedRuntime.make(layer),
  };
}

const identity: WebIdentity = {
  osnProfileId: "usr_cookie",
  osnSub: "pairwise-sub-for-pulse",
  email: "cookie@example.com",
  handle: "cookie",
  displayName: "Cookie",
  avatarUrl: null,
};

describe("account routes — auth gates", () => {
  const app = makeApp();

  it.each([
    ["DELETE", "/account"],
    ["POST", "/account/restore"],
    ["GET", "/account/deletion-status"],
  ] as const)("%s %s returns 401 without a bearer token", async (method, path) => {
    const init: RequestInit =
      method === "DELETE"
        ? { method, headers: { "content-type": "application/json" }, body: JSON.stringify({}) }
        : { method };
    const res = await app.handle(new Request(`http://localhost${path}`, init));
    expect(res.status).toBe(401);
  });

  it("GET /account/deletion-status returns 401 with an expired bearer token", async () => {
    const expired = await signer.sign("usr_expired", { expiresIn: "-120s" });
    const res = await app.handle(
      new Request("http://localhost/account/deletion-status", {
        headers: { authorization: `Bearer ${expired}` },
      }),
    );
    expect(res.status).toBe(401);
  });

  it("DELETE /account returns 403 without a step-up token", async () => {
    const token = await makeToken("usr_gate");
    const res = await makeApp().handle(
      new Request("http://localhost/account", {
        method: "DELETE",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({}),
      }),
    );
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("step_up_required");
  });
});

describe("account routes — cookie credential", () => {
  const mintCookie = async (runtime: ManagedRuntime.ManagedRuntime<Db, never>) => {
    const created = await runtime.runPromise(webSessionService.create(identity, moment()));
    return `pulse_web_session=${created.token}`;
  };

  it("GET /account/deletion-status authenticates with the session cookie", async () => {
    const { app, runtime } = makeAppWithSharedDb();
    const res = await app.handle(
      new Request("http://localhost/account/deletion-status", {
        headers: { cookie: await mintCookie(runtime) },
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ scheduled: false });
  });

  it("POST /account/restore authenticates with the session cookie", async () => {
    const { app, runtime } = makeAppWithSharedDb();
    const res = await app.handle(
      new Request("http://localhost/account/restore", {
        method: "POST",
        headers: { cookie: await mintCookie(runtime) },
      }),
    );
    expect(res.status).toBe(200);
  });

  it("returns 401 for a session cookie that names no live session", async () => {
    const { app } = makeAppWithSharedDb();
    const res = await app.handle(
      new Request("http://localhost/account/deletion-status", {
        headers: { cookie: "pulse_web_session=not-a-real-token" },
      }),
    );
    expect(res.status).toBe(401);
  });
});

describe("account routes — runtime wiring (ManagedRuntime)", () => {
  it("POST /restore is a no-op 200 when nothing is scheduled", async () => {
    const token = await makeToken("usr_restore");
    const res = await makeApp().handle(
      new Request("http://localhost/account/restore", {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
      }),
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { cancelled: boolean }).cancelled).toBe(false);
  });

  it("DELETE /account schedules erasure (202) with verified step-up", async () => {
    const app = makeApp();
    const token = await makeToken("usr_delete");
    const res = await app.handle(
      new Request("http://localhost/account", {
        method: "DELETE",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ step_up_token: "stub-step-up" }),
      }),
    );
    expect(res.status).toBe(202);
    expect(verifyStepUp).toHaveBeenCalledWith("stub-step-up", "pulse_app_delete", "usr_delete");
    const json = (await res.json()) as { scheduled_for: string; already_pending: boolean };
    expect(json.already_pending).toBe(false);
    expect(json.scheduled_for).toBeTruthy();

    const status = await app.handle(
      new Request("http://localhost/account/deletion-status", {
        headers: { authorization: `Bearer ${token}` },
      }),
    );
    expect(((await status.json()) as { scheduled: boolean }).scheduled).toBe(true);
  });

  const noticeOf = (runtime: ManagedRuntime.ManagedRuntime<Db, never>, accountId: string) =>
    runtime.runPromise(
      Effect.gen(function* () {
        const { db } = yield* Db;
        const rows = yield* Effect.promise(() =>
          db
            .select({ state: pulseEnrollmentNotices.state, sentAt: pulseEnrollmentNotices.sentAt })
            .from(pulseEnrollmentNotices)
            .where(eq(pulseEnrollmentNotices.accountId, accountId)),
        );
        return rows[0];
      }),
    );

  const stepUpFor = (accountId: string) =>
    vi.mocked(verifyStepUp).mockReturnValueOnce(Effect.succeed({ ok: true, accountId }));

  const leaveSentFor = (accountId: string) => {
    const called = Promise.withResolvers<void>();
    vi.mocked(notifyAppLeft).mockImplementation((id) => {
      if (id === accountId) called.resolve();
      return Effect.succeed({ closed: true });
    });
    return called.promise;
  };
  const joinSentFor = (accountId: string) => {
    const called = Promise.withResolvers<void>();
    vi.mocked(notifyAppJoined).mockImplementation((id) => {
      if (id === accountId) called.resolve();
      return Effect.succeed({ enrolled: true });
    });
    return called.promise;
  };

  const leave = (app: ReturnType<typeof createAccountRoutes>, token: string) =>
    app.handle(
      new Request("http://localhost/account", {
        method: "DELETE",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ step_up_token: "stub-step-up" }),
      }),
    );

  it("DELETE /account sends the leave to osn-api at once and leaves its ask unsettled", async () => {
    const { app, runtime } = makeAppWithSharedDb();
    stepUpFor("acc_notified");
    const sent = leaveSentFor("acc_notified");
    const res = await leave(app, await makeToken("usr_notified"));
    expect(res.status).toBe(202);

    await sent;
    expect(await noticeOf(runtime, "acc_notified")).toEqual({ state: "left", sentAt: null });
  });

  it("POST /account/restore answers { cancelled } alone and sends the join in the background", async () => {
    const { app, runtime } = makeAppWithSharedDb();
    const token = await makeToken("usr_back");
    stepUpFor("acc_back");
    const left = leaveSentFor("acc_back");
    expect((await leave(app, token)).status).toBe(202);
    await left;

    const joined = joinSentFor("acc_back");
    const res = await app.handle(
      new Request("http://localhost/account/restore", {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
      }),
    );
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ cancelled: true });
    expect(text).not.toContain("acc_back");

    await joined;
    expect(await noticeOf(runtime, "acc_back")).toEqual({ state: "joined", sentAt: null });
  });
});

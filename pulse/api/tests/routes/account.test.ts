import { pulseEnrollmentNotices } from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { makeAccessTokenSigner, type AccessTokenSigner } from "@shared/crypto/testing";
import { eq } from "drizzle-orm";
import { Effect, ManagedRuntime } from "effect";
import { describe, it, expect, beforeAll, vi } from "vitest";

import { createTestLayer } from "../helpers/db";

/**
 * Route-level coverage for the `/account` group. The DSAR-critical handlers
 * run on a factory-scoped `ManagedRuntime` with `as Effect.Effect<…, Db>`
 * casts; these tests prove the runtime wiring the casts assert (one request
 * per handler through `runtime.runPromise`), plus the 401/403 gates.
 */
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

/**
 * An app plus a runtime over the SAME layer, so a session minted here is one
 * the app's own `resolveCaller` can read. `makeApp()` builds its layer
 * internally, which is right for a case that only needs isolation — but a
 * cookie test needs to write a session row the app will then look up.
 */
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
  // One app for the cases rejected inside `resolveCaller`, which never reach a
  // handler and so never touch the database — a fresh schema-applied in-memory
  // DB and a `ManagedRuntime` per case bought isolation nothing needed, and
  // left a sqlite handle open each time. The step-up case below is the
  // exception and says so.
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
    // Route-level coverage: an access token that verifies structurally but
    // is past `exp` must be rejected at the route, not just at the
    // `resolveCaller` lib layer (see caller.test.ts). Distinct from a
    // stale *cookie session* — this is a bearer token, no cookie involved.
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
    // Its own app: this is the one case in the block that gets PAST
    // `resolveCaller` and reaches a handler, so it touches the database and
    // wants isolation like the runtime-wiring cases below.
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

// `/account` holds the DSAR-critical handlers, and the web app cannot present
// a bearer token — it authenticates with the `pulse_web_session` cookie that
// `makeCallerResolver` accepts as the second credential. These cases fail if
// `createAccountRoutes` stops forwarding `headers["cookie"]`, or a handler
// reads `headers.authorization` directly instead of going through
// `resolveCaller`: every web client would then lose delete, restore and
// deletion-status.
describe("account routes — cookie credential", () => {
  const mintCookie = async (runtime: ManagedRuntime.ManagedRuntime<Db, never>) => {
    const created = await runtime.runPromise(webSessionService.create(identity));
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
    // The same body the bearer path returns — the credential decides who the
    // caller is, not what they get back.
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

  // The negative half: a cookie that names no live session is not a
  // credential. Without this the two cases above would pass just as happily
  // against a handler that ignored the cookie and authenticated nobody.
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
    // osn-api checks the token is of the account owning this profile, so the
    // profile Pulse verified its caller as is what it sends.
    expect(verifyStepUp).toHaveBeenCalledWith("stub-step-up", "pulse_app_delete", "usr_delete");
    const json = (await res.json()) as { scheduled_for: string; already_pending: boolean };
    expect(json.already_pending).toBe(false);
    expect(json.scheduled_for).toBeTruthy();

    // Same runtime, same DB: the status endpoint now sees the scheduled row.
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

  // The routes send in the background, so a send from an earlier case can
  // still be running: each case uses its own account, and waits for the call
  // made for it.
  const stepUpFor = (accountId: string) =>
    vi.mocked(verifyStepUp).mockReturnValueOnce(Effect.succeed({ ok: true, accountId }));

  /** Resolves once the route's background send calls osn-api for `accountId`. */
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

  // The route tells osn-api after it answers. That call delivers the leave at
  // once; only a sweep call made well after the ask settles it.
  it("DELETE /account sends the leave to osn-api at once and leaves its ask unsettled", async () => {
    const { app, runtime } = makeAppWithSharedDb();
    stepUpFor("acc_notified");
    const sent = leaveSentFor("acc_notified");
    const res = await leave(app, await makeToken("usr_notified"));
    expect(res.status).toBe(202);

    await sent;
    expect(await noticeOf(runtime, "acc_notified")).toEqual({ state: "left", sentAt: null });
  });

  // The account id is server-side only: the restore asks osn-api to reopen the
  // account's enrolment, and answers the caller whether it cancelled, nothing
  // more.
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

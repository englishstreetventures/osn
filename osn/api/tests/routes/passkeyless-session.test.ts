/**
 * An ordinary session of an account that holds no passkey and has no deletion
 * job is no session wherever osn-api turns a session into more access: it
 * neither renews at `/token`, nor signs in at `/authorize`, nor mints from the
 * live-session gate (`POST /profiles/switch`, a cross-device approval). Sign-up
 * and recovery hand such an account only a restricted session, so a row like
 * this was written some other way: by an earlier osn-api (a fixture row here),
 * by a recovery code, or kept by a deletion that was then cancelled. Its first
 * passkey takes a step-up, except within 72 hours of a recovery.
 *
 * Each refusal has a control on the same route: the same session once its
 * account holds a passkey, or while its deletion job stands. A refusal with no
 * control also passes on a broken harness.
 *
 * See `wiki/osn/sessions.md` §An ordinary session needs a passkey.
 */

import { createHash, randomBytes } from "node:crypto";

import { passkeys } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import type { EmailService } from "@shared/email";
import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { settledHandle } from "../helpers/background";
import { createTestLayerWithSqlite } from "../helpers/db";
import { holdInertPasskeyIn } from "../helpers/passkey-row";
import { noneAttestation, type CreationOptions } from "../helpers/soft-authenticator";
import { mintStepUpToken } from "../helpers/step-up-session";

/** Every refusal the two counters record, by where it was made. */
const counted = vi.hoisted(() => ({ passkeyless: [] as string[], stale: [] as string[] }));
vi.mock("../../src/metrics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/metrics")>();
  return {
    ...actual,
    metricSessionPasskeylessRefused: (
      reader: Parameters<typeof actual.metricSessionPasskeylessRefused>[0],
    ) => {
      counted.passkeyless.push(reader);
      actual.metricSessionPasskeylessRefused(reader);
    },
    metricSessionStaleRefused: (
      endpoint: Parameters<typeof actual.metricSessionStaleRefused>[0],
    ) => {
      counted.stale.push(endpoint);
      actual.metricSessionStaleRefused(endpoint);
    },
  };
});

const { makeHeldHandleDigest } = await import("../../src/lib/handle-hold");
const { cancelErasure, requestErasure } = await import("../../src/services/account-erasure");
const { createAuthService } = await import("../../src/services/auth");
const { PENDING_DELETION_TOKEN_AUDIENCE } = await import("../../src/services/auth/constants");
const { makeTestAuthConfig } = await import("../helpers/auth-config");
const { createAuthRoutes } = await import("../helpers/routes");

const ORIGIN = "http://localhost:5173";
const REDIRECT_URI = "https://rp.example.com/callback";
const VERIFIER = "test-code-verifier-0123456789abcdefghijklmnopqrstuvwxyz";
const AUTHORIZE = {
  client_id: "cid_rp",
  redirect_uri: REDIRECT_URI,
  response_type: "code",
  scope: "openid profile",
  state: "st_123",
  code_challenge: createHash("sha256").update(VERIFIER).digest("base64url"),
  code_challenge_method: "S256",
};

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;
beforeAll(async () => {
  config = await makeTestAuthConfig();
});
beforeEach(() => {
  counted.passkeyless.length = 0;
  counted.stale.length = 0;
});

function harness() {
  const { layer, sqlite } = createTestLayerWithSqlite();
  const app = createAuthRoutes(config, layer);
  const auth = createAuthService(config);
  const svc = <A, E>(eff: Effect.Effect<A, E, Db | EmailService>): Promise<A> =>
    Effect.runPromise(eff.pipe(Effect.provide(layer)) as Effect.Effect<A, never, never>);
  // A third-party relying party, so a signed-in visitor stops at consent.
  sqlite.run(
    `INSERT INTO oauth_clients
       (id, client_id, name, logo_url, redirect_uris, client_secret_hash,
        sector_identifier, allowed_scopes, is_first_party, created_at, disabled_at)
     VALUES ('oc_cid_rp', 'cid_rp', 'Relying Party', NULL, ?, NULL, 'rp.example.com',
             'openid profile email', 0, ?, NULL)`,
    [JSON.stringify([REDIRECT_URI]), Math.floor(Date.now() / 1000)],
  );

  const handle = (path: string, init: RequestInit = {}) =>
    app.handle(new Request(`http://localhost${path}`, init));
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    handle(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });

  /** An account with no passkey. */
  const account = (handleName: string) =>
    svc(auth.registerProfile(`${handleName}@example.com`, handleName));

  /**
   * An ordinary session row as an earlier osn-api wrote it, unrestricted and
   * thirty days long; answers the cookie that names it.
   */
  const fixtureSession = (accountId: string) => {
    const token = `ses_${randomBytes(20).toString("hex")}`;
    const nowSec = Math.floor(Date.now() / 1000);
    sqlite.run(
      `INSERT INTO sessions (id, account_id, family_id, expires_at, created_at, authenticated_at, last_used_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        auth.hashSessionToken(token),
        accountId,
        `sfam_${randomBytes(6).toString("hex")}`,
        nowSec + 30 * 24 * 60 * 60,
        nowSec,
        nowSec,
        nowSec,
      ],
    );
    return `osn_session=${token}`;
  };

  /** An ordinary session through `issueTokens`: its cookie and access token. */
  const signedIn = async (profile: Awaited<ReturnType<typeof account>>) => {
    const tokens = await svc(
      auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      ),
    );
    return { cookie: `osn_session=${tokens.refreshToken}`, accessToken: tokens.accessToken };
  };

  const authorize = (cookie: string, params: Record<string, string> = AUTHORIZE) => {
    const url = new URL("http://localhost/authorize");
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    return app.handle(new Request(url.toString(), { headers: { cookie } }));
  };
  const grant = (cookie: string) => post("/token", { grant_type: "refresh_token" }, { cookie });

  return {
    app,
    auth,
    sqlite,
    svc,
    handle,
    post,
    account,
    fixtureSession,
    signedIn,
    authorize,
    grant,
  };
}

const locationOf = (res: Response) => new URL(res.headers.get("location")!);
const audOf = (jwt: string): unknown =>
  JSON.parse(Buffer.from(jwt.split(".")[1]!, "base64url").toString("utf8"))["aud"];
const cookieFrom = (res: Response): string =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0]!)
    .find((c) => c.startsWith("osn_session="))!;
const markerCleared = (res: Response) =>
  res.headers
    .getSetCookie()
    .some((c) => c.startsWith("osn_has_session=;") && c.includes("Max-Age=0"));

describe("an ordinary session of an account with no passkey and no deletion job", () => {
  it("is signed out at GET /authorize, its context and its decision, and signed in once the account holds a passkey", async () => {
    const h = harness();
    const profile = await h.account("pl_authorize");
    const cookie = h.fixtureSession(profile.accountId);

    const refused = await h.authorize(cookie);
    expect(locationOf(refused).searchParams.get("reason")).toBe("login");
    const silent = locationOf(await h.authorize(cookie, { ...AUTHORIZE, prompt: "none" }));
    expect(silent.searchParams.get("error")).toBe("login_required");
    expect(silent.searchParams.get("code")).toBeNull();

    // The parked request's screen reads it as signed out, and its decision,
    // the call that turns a parked request into a code, refuses it.
    const requestId = locationOf(refused).searchParams.get("request")!;
    const binding = refused.headers.get("set-cookie")!.split(";")[0]!;
    const context = await h.handle(`/authorize/context?request=${requestId}`, {
      headers: { cookie: `${cookie}; ${binding}` },
    });
    expect(context.status).toBe(200);
    expect(await context.json()).toMatchObject({ signedIn: false, profiles: [] });
    const decision = await h.post(
      "/authorize/decision",
      { requestId, profileId: profile.id, approved: true },
      { cookie: `${cookie}; ${binding}` },
    );
    expect(decision.status).toBe(401);
    expect(counted.passkeyless).toEqual([
      "session_cookie",
      "session_cookie",
      "session_cookie",
      "session_cookie",
    ]);

    // Control: the same cookie, once the account holds a passkey.
    holdInertPasskeyIn(h.sqlite, profile.accountId);
    expect(locationOf(await h.authorize(cookie)).searchParams.get("reason")).toBe("consent");
    const signedIn = await h.handle(`/authorize/context?request=${requestId}`, {
      headers: { cookie: `${cookie}; ${binding}` },
    });
    expect(await signedIn.json()).toMatchObject({ signedIn: true });
  });

  it("is refused at POST /token, which retracts the marker, and renews once the account holds a passkey", async () => {
    const h = harness();
    const profile = await h.account("pl_token");
    const cookie = h.fixtureSession(profile.accountId);

    const refused = await h.grant(cookie);
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({
      error: "invalid_grant",
      message: "AuthError: Invalid or expired session",
    });
    expect(markerCleared(refused)).toBe(true);
    expect(cookieFrom(refused)).toBeUndefined();
    expect(counted.passkeyless).toEqual(["session_cookie"]);

    holdInertPasskeyIn(h.sqlite, profile.accountId);
    expect((await h.grant(cookie)).status).toBe(200);
  });

  it("renews while its account has a deletion job, onto the pending-deletion audience", async () => {
    // The migration spared these sessions, and so does the check: a job that
    // predates the restore record took the account's passkeys and left one
    // session as its only way to cancel.
    const h = harness();
    const profile = await h.account("pl_job");
    const cookie = h.fixtureSession(profile.accountId);
    const nowSec = Math.floor(Date.now() / 1000);
    h.sqlite.run("UPDATE accounts SET deleted_at = ? WHERE id = ?", [nowSec, profile.accountId]);
    h.sqlite.run(
      "INSERT INTO deletion_jobs (account_id, soft_deleted_at, hard_delete_at) VALUES (?, ?, ?)",
      [profile.accountId, nowSec, nowSec + 7 * 24 * 60 * 60],
    );

    const renewed = await h.grant(cookie);
    expect(renewed.status).toBe(200);
    const { access_token } = (await renewed.json()) as { access_token: string };
    expect(audOf(access_token)).toBe(PENDING_DELETION_TOKEN_AUDIENCE);
    expect(counted.passkeyless).toEqual([]);
  });

  it("is refused at POST /profiles/switch, minting nothing, and served once the account holds a passkey", async () => {
    const h = harness();
    const profile = await h.account("pl_switch");
    const { cookie, accessToken } = await h.signedIn(profile);
    const send = () =>
      h.post(
        "/profiles/switch",
        { profile_id: profile.id },
        { authorization: `Bearer ${accessToken}`, cookie },
      );

    const refused = await send();
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({
      error: "session_stale",
      message: "Re-authenticate and try again.",
    });
    expect(counted.passkeyless).toEqual(["profile_switch"]);
    expect(counted.stale).toEqual([]);

    holdInertPasskeyIn(h.sqlite, profile.accountId);
    const served = await send();
    expect(served.status).toBe(200);
    expect(await served.json()).toHaveProperty("access_token");
  });

  it("cannot approve a cross-device sign-in, which reserves no session, and approves once the account holds a passkey", async () => {
    const h = harness();
    const profile = await h.account("pl_approve");
    const { cookie, accessToken } = await h.signedIn(profile);
    const sessionRows = () =>
      h.sqlite.query("SELECT id FROM sessions WHERE account_id = ?").all(profile.accountId).length;
    const approve = async () => {
      const begun = (await (await h.post("/login/cross-device/begin", {})).json()) as {
        requestId: string;
        cdlSecret: string;
      };
      const res = await h.post(
        `/login/cross-device/${begun.requestId}/approve`,
        { secret: begun.cdlSecret },
        { authorization: `Bearer ${accessToken}`, cookie },
      );
      return { res, begun };
    };

    const refused = await approve();
    expect(refused.res.status).toBe(409);
    expect(sessionRows()).toBe(1);
    const poll = await h.post(`/login/cross-device/${refused.begun.requestId}/status`, {
      secret: refused.begun.cdlSecret,
    });
    expect(await poll.json()).toMatchObject({ status: "pending" });
    expect(counted.passkeyless).toEqual(["cross_device_approve"]);
    expect(counted.stale).toEqual([]);

    holdInertPasskeyIn(h.sqlite, profile.accountId);
    expect((await approve()).res.status).toBe(200);
    expect(sessionRows()).toBe(2);
  });

  it("enrols its first passkey only behind a step-up, stamped with the step-up's factor", async () => {
    const h = harness();
    const profile = await h.account("pl_enrol");
    const { cookie, accessToken } = await h.signedIn(profile);
    const headers = { authorization: `Bearer ${accessToken}`, cookie };

    const refused = await h.post("/passkey/register/begin", { profileId: profile.id }, headers);
    expect(refused.status).toBe(400);

    const stepUp = await h.svc(
      mintStepUpToken(h.auth, profile.accountId, "otp", "passkey_register"),
    );
    const begun = await h.post(
      "/passkey/register/begin",
      { profileId: profile.id, step_up_token: stepUp },
      headers,
    );
    expect(begun.status).toBe(200);
    const attestation = await noneAttestation((await begun.json()) as CreationOptions, ORIGIN);
    const completed = await settledHandle(
      h.app,
      new Request("http://localhost/passkey/register/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ profileId: profile.id, attestation }),
      }),
    );
    expect(completed.status).toBe(200);
    const rows = await h.svc(
      Effect.gen(function* () {
        const { db } = yield* Db;
        return yield* Effect.promise(() =>
          db
            .select({ provenance: passkeys.provenanceAmr })
            .from(passkeys)
            .where(eq(passkeys.accountId, profile.accountId)),
        );
      }),
    );
    expect(rows).toEqual([{ provenance: "otp" }]);
  });
});

describe("the sessions that reach an account with no passkey", () => {
  it("a recovery code's: signed out at /authorize and /token, and its first passkey needs no step-up, stamped `recovery`", async () => {
    const h = harness();
    const profile = await h.account("pl_code");
    const { recoveryCodes } = await h.svc(
      h.auth.generateRecoveryCodesForAccount(profile.accountId),
    );
    const signIn = await h.post("/login/recovery/complete", {
      identifier: profile.email,
      code: recoveryCodes[0],
    });
    expect(signIn.status).toBe(200);
    const cookie = cookieFrom(signIn);
    const accessToken = ((await signIn.json()) as { session: { access_token: string } }).session
      .access_token;

    expect(locationOf(await h.authorize(cookie)).searchParams.get("reason")).toBe("login");
    expect((await h.grant(cookie)).status).toBe(400);

    // The code was the ceremony: within the recovery's 72 hours its session
    // enrols the account's first passkey with no step-up of its own.
    const headers = { authorization: `Bearer ${accessToken}`, cookie };
    const begun = await h.post("/passkey/register/begin", { profileId: profile.id }, headers);
    expect(begun.status).toBe(200);
    const attestation = await noneAttestation((await begun.json()) as CreationOptions, ORIGIN);
    const completed = await settledHandle(
      h.app,
      new Request("http://localhost/passkey/register/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ profileId: profile.id, attestation }),
      }),
    );
    expect(completed.status).toBe(200);
    expect(
      h.sqlite
        .query("SELECT provenance_amr AS provenance FROM passkeys WHERE account_id = ?")
        .all(profile.accountId),
    ).toEqual([{ provenance: "recovery" }]);

    // With the passkey in, the same session renews.
    expect((await h.grant(cookie)).status).toBe(200);
  });

  it("a cancelled deletion's kept session: renews while the job stands, signed out once it is cancelled", async () => {
    const h = harness();
    const profile = await h.account("pl_cancel");
    const { cookie } = await h.signedIn(profile);
    const hash = h.auth.hashSessionToken(cookie.slice("osn_session=".length));
    const { familyId } = h.sqlite
      .query("SELECT family_id AS familyId FROM sessions WHERE id = ?")
      .get(hash) as { familyId: string };
    await h.svc(
      requestErasure({
        accountId: profile.accountId,
        cancel: { sessionId: hash, familyId },
        heldHandleDigest: makeHeldHandleDigest(undefined),
      }),
    );

    const pending = await h.grant(cookie);
    expect(pending.status).toBe(200);
    const kept = cookieFrom(pending);

    expect(await h.svc(cancelErasure(profile.accountId))).toEqual({ cancelled: true });
    expect(locationOf(await h.authorize(kept)).searchParams.get("reason")).toBe("login");
    const refused = await h.grant(kept);
    expect(refused.status).toBe(400);
    expect(counted.passkeyless).toEqual(["session_cookie", "session_cookie"]);
  });
});

import { Db } from "@osn/db/service";
import { Layer, Logger } from "effect";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { withBackgroundSink } from "../../src/lib/background";
import { now as clockNow, toEpochSeconds } from "../../src/lib/clock";
import * as metrics from "../../src/metrics";
import { hashSessionToken } from "../../src/services/auth/helpers";
import {
  cireOrganiserRevokeConfig,
  type CireOrganiserRevokeConfig,
} from "../../src/services/cire-organiser-revoke";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { createTestLayerWithSqlite } from "../helpers/db";
import { holdQueries } from "../helpers/held-query";
import { recoveredResponse } from "../helpers/recovery-link";
import { registerThroughRoutes } from "../helpers/registration";
import { createAuthRoutes, createProfileRoutes } from "../helpers/routes";
import {
  beginEmailChangeThroughRoutes,
  confirmLinkThroughRoutes,
  linkForRequest,
  stepUpThroughRoutes,
} from "../helpers/step-up-link";

const CIRE_URL = "https://cire-api.test";
const SECRET = "cire-revoke-secret-for-tests-0123456789abcdef";
const CIRE_CLIENT_ID = "cid_cire";

const CONFIGURED: CireOrganiserRevokeConfig = {
  url: CIRE_URL,
  secret: SECRET,
  clientId: CIRE_CLIENT_ID,
};

interface LogLine {
  readonly level: string;
  readonly message: unknown;
  readonly annotations: Record<string, unknown>;
}

interface CireCall {
  readonly url: string;
  readonly authorization: string | null;
  readonly body: unknown;
  readonly requestId: unknown;
  readonly redirect: RequestInit["redirect"];
}

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;

beforeAll(async () => {
  config = await makeTestAuthConfig();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function settled(work: readonly Promise<unknown>[]): Promise<void> {
  const state = { done: false };
  const all = Promise.all(work).finally(() => {
    state.done = true;
  });
  while (!state.done) {
    // oxlint-disable-next-line no-await-in-loop -- one step of the clock after the other
    await vi.advanceTimersByTimeAsync(500);
  }
  await all;
}

function fakeCire(respond: () => Promise<Response> = async () => Response.json({ ok: true })) {
  const calls: CireCall[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const { requestId, ...body } = JSON.parse(String(init?.body));
    calls.push({
      url,
      authorization: new Headers(init?.headers).get("authorization"),
      body,
      requestId,
      redirect: init?.redirect,
    });
    return respond();
  });
  return calls;
}

function setup(cire: CireOrganiserRevokeConfig = CONFIGURED) {
  const { db, sqlite, email } = createTestLayerWithSqlite();
  const held = holdQueries(db);
  const layer = Layer.merge(Layer.succeed(Db, { db: held.db }), email.layer);
  const logs: LogLine[] = [];
  const loggerLayer = Logger.layer([
    Logger.map(Logger.formatStructured, (line) => {
      logs.push(line);
    }),
  ]);
  const app = createAuthRoutes(
    config,
    layer,
    loggerLayer,
    undefined,
    undefined,
    undefined,
    undefined,
    null,
    null,
    cire,
  );
  const profiles = createProfileRoutes(
    config,
    layer,
    loggerLayer,
    undefined,
    undefined,
    undefined,
    undefined,
    cire,
  );

  async function send(
    request: Request,
    to: { handle: (request: Request) => Promise<Response> } = app,
  ): Promise<Response> {
    const handed: Promise<unknown>[] = [];
    const response = await withBackgroundSink({ waitUntil: (p) => handed.push(p) }, async () =>
      to.handle(request),
    );
    await settled(handed);
    return response;
  }

  const deleteProfile = (accessToken: string, profileId: string) =>
    send(
      new Request("http://localhost/profiles/delete", {
        method: "POST",
        headers: { "content-type": "application/json", Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ profile_id: profileId }),
      }),
      profiles,
    );

  async function register(emailAddress: string, handle: string) {
    const done = await registerThroughRoutes(app, () => email.recorded(), emailAddress, handle);
    const cookie =
      done.cookies.map((c) => c.split(";")[0]!).find((c) => c.startsWith("osn_session=")) ?? "";
    expect(cookie).toContain("osn_session=");
    const row = sqlite
      .query<{ id: string; account_id: string }, [string]>(
        "SELECT id, account_id FROM users WHERE handle = ?",
      )
      .get(handle);
    if (!row) throw new Error(`no profile for ${handle}`);
    return {
      cookie,
      accessToken: done.accessToken,
      accountId: row.account_id,
      profileId: row.id,
    };
  }

  function addProfile(accountId: string, id: string, handle: string): void {
    const now = toEpochSeconds(clockNow());
    sqlite.run(
      `INSERT INTO users (id, account_id, handle, is_default, created_at, updated_at)
       VALUES (?, ?, ?, 0, ?, ?)`,
      [id, accountId, handle, now, now],
    );
  }

  function grantConsent(accountId: string, profileId: string, clientId: string): void {
    sqlite.run(
      `INSERT INTO oauth_consents (id, account_id, client_id, profile_id, scope, granted_at, revoked_at)
       VALUES (?, ?, ?, ?, 'openid profile', 1000, NULL)`,
      [`ocs_${clientId}_${accountId}`, accountId, clientId, profileId],
    );
  }

  function mintCode(id: string, accountId: string, profileId: string): void {
    const now = toEpochSeconds(clockNow());
    sqlite.run(
      `INSERT INTO oauth_authorization_codes
         (id, client_id, account_id, profile_id, redirect_uri, scope, code_challenge, nonce,
          auth_time, expires_at, created_at)
       VALUES (?, ?, ?, ?, 'https://cire-api.test/callback', 'openid profile', 'challenge', NULL, ?, ?, ?)`,
      [id, CIRE_CLIENT_ID, accountId, profileId, now, now + 60, now],
    );
  }

  const codeIds = (): string[] =>
    sqlite
      .query<{ id: string }, []>("SELECT id FROM oauth_authorization_codes ORDER BY id")
      .all()
      .map((row) => row.id);

  return {
    app,
    sqlite,
    hold: held.hold,
    email,
    logs,
    send,
    deleteProfile,
    register,
    addProfile,
    grantConsent,
    mintCode,
    codeIds,
  };
}

const signOutEverywhereElse = (cookie: string, accessToken: string) =>
  new Request("http://localhost/sessions/revoke-all-other", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, Cookie: cookie },
  });

const revokeConnection = (clientId: string, accessToken: string) =>
  new Request(`http://localhost/oidc/connections/${clientId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${accessToken}` },
  });

const errorLogs = (logs: readonly LogLine[]) => logs.filter((l) => /^error$/i.test(l.level));
const warnLogs = (logs: readonly LogLine[]) => logs.filter((l) => /^warn/i.test(l.level));

function expectRedacted(logs: readonly LogLine[], ...values: string[]): void {
  const text = JSON.stringify(logs);
  for (const value of [SECRET, ...values]) expect(text).not.toContain(value);
}

describe("POST /sessions/revoke-all-other ends cire organiser sessions", () => {
  it("calls cire once for each profile of the caller's account, and for no other account", async () => {
    const h = setup();
    const ada = await h.register("ada@example.com", "ada");
    h.addProfile(ada.accountId, "usr_ada_second", "ada_second");
    h.grantConsent(ada.accountId, ada.profileId, CIRE_CLIENT_ID);
    const other = await h.register("bob@example.com", "bob");
    h.grantConsent(other.accountId, other.profileId, CIRE_CLIENT_ID);
    const calls = fakeCire();

    const res = await h.send(signOutEverywhereElse(ada.cookie, ada.accessToken));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(calls.map((c) => c.url)).toEqual([
      `${CIRE_URL}/internal/revoke-organiser-sessions`,
      `${CIRE_URL}/internal/revoke-organiser-sessions`,
    ]);
    expect(calls.map((c) => c.authorization)).toEqual([`Bearer ${SECRET}`, `Bearer ${SECRET}`]);
    expect(calls.map((c) => c.body)).toEqual(
      expect.arrayContaining([
        { osnProfileId: ada.profileId, osnAccountId: ada.accountId },
        { osnProfileId: "usr_ada_second", osnAccountId: ada.accountId },
      ]),
    );
    expect(calls.map((c) => (c.body as { osnProfileId: string }).osnProfileId)).not.toContain(
      other.profileId,
    );
    expect(calls.map((c) => c.redirect)).toEqual(["manual", "manual"]);
  });

  it("sends nothing for an account that has never signed in to cire", async () => {
    const h = setup();
    const ada = await h.register("ada@example.com", "ada");
    h.grantConsent(ada.accountId, ada.profileId, "cid_other_app");
    const calls = fakeCire();

    const res = await h.send(signOutEverywhereElse(ada.cookie, ada.accessToken));

    expect(res.status).toBe(200);
    expect(calls).toEqual([]);
    expect(warnLogs(h.logs)).toEqual([]);
    expect(errorLogs(h.logs)).toEqual([]);
  });

  it("still calls cire after the account revoked cire's connection, since a session may outlive it", async () => {
    const h = setup();
    const ada = await h.register("ada@example.com", "ada");
    h.grantConsent(ada.accountId, ada.profileId, CIRE_CLIENT_ID);
    h.sqlite.run("UPDATE oauth_consents SET revoked_at = 2000 WHERE account_id = ?", [
      ada.accountId,
    ]);
    const calls = fakeCire();

    await h.send(signOutEverywhereElse(ada.cookie, ada.accessToken));

    expect(calls.map((c) => c.body)).toEqual([
      { osnProfileId: ada.profileId, osnAccountId: ada.accountId },
    ]);
  });

  it("deletes the account's authorization codes in flight, and no other account's", async () => {
    const h = setup();
    const ada = await h.register("ada@example.com", "ada");
    const bob = await h.register("bob@example.com", "bob");
    h.mintCode("code_ada", ada.accountId, ada.profileId);
    h.mintCode("code_bob", bob.accountId, bob.profileId);
    fakeCire();

    const res = await h.send(signOutEverywhereElse(ada.cookie, ada.accessToken));

    expect(res.status).toBe(200);
    expect(h.codeIds()).toEqual(["code_bob"]);
  });

  it("sends nothing to cire for a request with no Authorization header", async () => {
    const h = setup();
    const ada = await h.register("ada@example.com", "ada");
    h.grantConsent(ada.accountId, ada.profileId, CIRE_CLIENT_ID);
    const calls = fakeCire();

    const res = await h.send(
      new Request("http://localhost/sessions/revoke-all-other", {
        method: "POST",
        headers: { Cookie: ada.cookie },
      }),
    );

    expect(res.status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("sends nothing to cire for a token whose session has ended", async () => {
    const h = setup();
    const ada = await h.register("ada@example.com", "ada");
    h.grantConsent(ada.accountId, ada.profileId, CIRE_CLIENT_ID);
    const calls = fakeCire();
    const out = await h.send(
      new Request("http://localhost/logout", { method: "POST", headers: { Cookie: ada.cookie } }),
    );
    expect(out.status).toBe(200);

    const res = await h.send(
      new Request("http://localhost/sessions/revoke-all-other", {
        method: "POST",
        headers: { Authorization: `Bearer ${ada.accessToken}` },
      }),
    );

    expect(res.status).toBe(409);
    expect(calls).toEqual([]);
  });

  it("makes no cire call when the OSN revoke fails", async () => {
    const h = setup();
    const ada = await h.register("ada@example.com", "ada");
    h.grantConsent(ada.accountId, ada.profileId, CIRE_CLIENT_ID);
    h.sqlite.run(
      `INSERT INTO sessions (id, account_id, family_id, expires_at, created_at)
       VALUES ('other_session_hash', ?, 'sfam_other', ?, ?)`,
      [ada.accountId, toEpochSeconds(clockNow()) + 3600, toEpochSeconds(clockNow())],
    );
    const current = hashSessionToken(ada.cookie.slice(ada.cookie.indexOf("=") + 1));
    h.sqlite.run(
      `CREATE TRIGGER refuse_revoke BEFORE DELETE ON sessions WHEN OLD.id != '${current}'
       BEGIN SELECT RAISE(ABORT, 'refused by test'); END;`,
    );
    const calls = fakeCire();

    const res = await h.send(signOutEverywhereElse(ada.cookie, ada.accessToken));

    expect(res.status).toBe(500);
    expect(calls).toEqual([]);
  });

  it("still signs out, and logs an error without the secret or any id, when cire refuses", async () => {
    const h = setup();
    const ada = await h.register("ada@example.com", "ada");
    h.addProfile(ada.accountId, "usr_ada_second", "ada_second");
    h.grantConsent(ada.accountId, ada.profileId, CIRE_CLIENT_ID);
    const calls = fakeCire(async () =>
      Response.json({ error: "revocation_unavailable" }, { status: 503 }),
    );

    const res = await h.send(signOutEverywhereElse(ada.cookie, ada.accessToken));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(calls).toHaveLength(6);
    const errors = errorLogs(h.logs);
    expect(errors).toHaveLength(2);
    expect(errors[0]?.annotations).toMatchObject({ status: 503 });
    expectRedacted(h.logs, ada.accountId, ada.profileId, "usr_ada_second");
  });

  it("logs a redirect from cire as an error and does not follow it", async () => {
    const h = setup();
    const ada = await h.register("ada@example.com", "ada");
    h.grantConsent(ada.accountId, ada.profileId, CIRE_CLIENT_ID);
    const calls = fakeCire(
      async () =>
        new Response(null, { status: 307, headers: { location: "https://elsewhere.test/" } }),
    );

    const res = await h.send(signOutEverywhereElse(ada.cookie, ada.accessToken));

    expect(res.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.redirect).toBe("manual");
    const errors = errorLogs(h.logs);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.annotations).toMatchObject({ status: 307 });
  });

  it.each([
    ["cannot be reached", () => new TypeError("fetch failed"), "TypeError"],
    [
      "does not answer in time",
      () => new DOMException("timed out", "TimeoutError"),
      "TimeoutError",
    ],
  ] as const)("still signs out, and logs an error, when cire %s", async (_, failure, reason) => {
    const h = setup();
    const ada = await h.register("ada@example.com", "ada");
    h.grantConsent(ada.accountId, ada.profileId, CIRE_CLIENT_ID);
    fakeCire(async () => {
      throw failure();
    });

    const res = await h.send(signOutEverywhereElse(ada.cookie, ada.accessToken));

    expect(res.status).toBe(200);
    const errors = errorLogs(h.logs);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.annotations).toMatchObject({ reason });
    expectRedacted(h.logs, ada.accountId, ada.profileId);
  });

  it.each([
    ["answers 500", async () => Response.json({ error: "revoke_failed" }, { status: 500 })],
    ["answers 503", async () => Response.json({ error: "down" }, { status: 503 })],
    [
      "cannot be reached",
      async () => {
        throw new TypeError("fetch failed");
      },
    ],
    [
      "does not answer in time",
      async () => {
        throw new DOMException("timed out", "TimeoutError");
      },
    ],
  ] as const)("asks again, and logs nothing, when cire %s once", async (_, fail) => {
    const h = setup();
    const ada = await h.register("ada@example.com", "ada");
    h.grantConsent(ada.accountId, ada.profileId, CIRE_CLIENT_ID);
    const counted = vi.spyOn(metrics, "metricCireSessionRevocation");
    const answers: (() => Promise<Response>)[] = [fail, async () => Response.json({ ok: true })];
    const calls = fakeCire(async () => answers.shift()!());

    const res = await h.send(signOutEverywhereElse(ada.cookie, ada.accessToken));

    expect(res.status).toBe(200);
    expect(calls.map((c) => c.body)).toEqual([
      { osnProfileId: ada.profileId, osnAccountId: ada.accountId },
      { osnProfileId: ada.profileId, osnAccountId: ada.accountId },
    ]);
    expect(errorLogs(h.logs)).toEqual([]);
    expect(counted.mock.calls).toEqual([["sign_out_everywhere", "ok"]]);
  });

  it("does not ask again when cire answers 401", async () => {
    const h = setup();
    const ada = await h.register("ada@example.com", "ada");
    h.grantConsent(ada.accountId, ada.profileId, CIRE_CLIENT_ID);
    const calls = fakeCire(async () => Response.json({ error: "unauthorised" }, { status: 401 }));

    await h.send(signOutEverywhereElse(ada.cookie, ada.accessToken));

    expect(calls).toHaveLength(1);
    expect(errorLogs(h.logs).map((l) => l.annotations)).toEqual([
      expect.objectContaining({ status: 401 }),
    ]);
  });

  it("gives up, logs and counts a timeout 25 seconds after it began, the profile lookup included", async () => {
    const h = setup();
    const ada = await h.register("ada@example.com", "ada");
    h.grantConsent(ada.accountId, ada.profileId, CIRE_CLIENT_ID);
    const counted = vi.spyOn(metrics, "metricCireSessionRevocation");
    const calls = fakeCire(async () => {
      throw new TypeError("fetch failed");
    });
    const lookup = h.hold(/from "users".*"oauth_consents"/);
    const handed: Promise<unknown>[] = [];
    const res = await withBackgroundSink({ waitUntil: (p) => handed.push(p) }, async () =>
      h.app.handle(signOutEverywhereElse(ada.cookie, ada.accessToken)),
    );
    expect(res.status).toBe(200);
    await lookup.reached;

    await vi.advanceTimersByTimeAsync(23_000);
    lookup.release();
    await vi.advanceTimersByTimeAsync(1_999);
    expect(calls).toHaveLength(2);
    expect(errorLogs(h.logs)).toEqual([]);
    expect(counted.mock.calls).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    await Promise.all(handed);
    expect(errorLogs(h.logs).map((l) => l.annotations)).toEqual([
      expect.objectContaining({ trigger: "sign_out_everywhere", reason: "deadline" }),
    ]);
    expect(counted.mock.calls).toEqual([["sign_out_everywhere", "timeout"]]);
    expectRedacted(h.logs, ada.accountId, ada.profileId);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls).toHaveLength(2);
  });

  it("answers before cire does", async () => {
    const h = setup();
    const ada = await h.register("ada@example.com", "ada");
    h.grantConsent(ada.accountId, ada.profileId, CIRE_CLIENT_ID);
    const { promise: cireAnswers, resolve: releaseCire } = Promise.withResolvers<void>();
    const calls = fakeCire(async () => {
      await cireAnswers;
      return Response.json({ ok: true });
    });
    const handed: Promise<unknown>[] = [];

    const res = await withBackgroundSink({ waitUntil: (p) => handed.push(p) }, async () =>
      h.app.handle(signOutEverywhereElse(ada.cookie, ada.accessToken)),
    );

    expect(res.status).toBe(200);
    expect(handed).toHaveLength(1);
    releaseCire();
    await settled(handed);
    expect(calls).toHaveLength(1);
  });

  it.each([
    ["the URL is unset", "CIRE_API_URL", { CIRE_API_URL: undefined }],
    [
      "the URL is plain HTTP to another machine",
      "CIRE_API_URL",
      { CIRE_API_URL: "http://cire-api.test" },
    ],
    [
      "the secret is unset",
      "CIRE_INTERNAL_REVOKE_SECRET",
      { CIRE_INTERNAL_REVOKE_SECRET: undefined },
    ],
    ["the secret is empty", "CIRE_INTERNAL_REVOKE_SECRET", { CIRE_INTERNAL_REVOKE_SECRET: "" }],
    [
      "the secret is under 32 characters",
      "CIRE_INTERNAL_REVOKE_SECRET",
      { CIRE_INTERNAL_REVOKE_SECRET: SECRET.slice(0, 31) },
    ],
    ["cire's client id is unset", "CIRE_OIDC_CLIENT_ID", { CIRE_OIDC_CLIENT_ID: undefined }],
  ] as const)("skips cire with a warning when %s", async (_, missing, override) => {
    const h = setup(
      cireOrganiserRevokeConfig({
        CIRE_API_URL: CIRE_URL,
        CIRE_INTERNAL_REVOKE_SECRET: SECRET,
        CIRE_OIDC_CLIENT_ID: CIRE_CLIENT_ID,
        ...override,
      }),
    );
    const ada = await h.register("ada@example.com", "ada");
    h.grantConsent(ada.accountId, ada.profileId, CIRE_CLIENT_ID);
    const calls = fakeCire();

    const res = await h.send(signOutEverywhereElse(ada.cookie, ada.accessToken));

    expect(res.status).toBe(200);
    expect(calls).toEqual([]);
    const warnings = warnLogs(h.logs);
    expect(warnings).toHaveLength(1);
    expect(JSON.stringify(warnings[0])).toContain(missing);
    expect(errorLogs(h.logs)).toEqual([]);
    expectRedacted(h.logs, ada.accountId, ada.profileId);
  });

  it.each([
    ["with a trailing slash", "https://cire-api.test/"],
    ["over HTTP to this machine", "http://localhost:8787"],
  ])("posts to the revoke path of a URL given %s", async (_, given) => {
    const h = setup(
      cireOrganiserRevokeConfig({
        CIRE_API_URL: given,
        CIRE_INTERNAL_REVOKE_SECRET: SECRET,
        CIRE_OIDC_CLIENT_ID: CIRE_CLIENT_ID,
      }),
    );
    const ada = await h.register("ada@example.com", "ada");
    h.grantConsent(ada.accountId, ada.profileId, CIRE_CLIENT_ID);
    const calls = fakeCire();

    await h.send(signOutEverywhereElse(ada.cookie, ada.accessToken));

    expect(calls.map((c) => c.url)).toEqual([
      `${given.replace(/\/$/, "")}/internal/revoke-organiser-sessions`,
    ]);
  });
});

describe("the id a request carries", () => {
  const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

  it("is the same in all its tries, and new for each profile and each event", async () => {
    const h = setup();
    const ada = await h.register("ada@example.com", "ada");
    h.addProfile(ada.accountId, "usr_ada_second", "ada_second");
    h.grantConsent(ada.accountId, ada.profileId, CIRE_CLIENT_ID);
    const calls = fakeCire(async () => Response.json({ error: "revoke_failed" }, { status: 500 }));

    for (let event = 1; event <= 2; event += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one sign-out after the other
      await h.send(signOutEverywhereElse(ada.cookie, ada.accessToken));
    }

    expect(calls).toHaveLength(12);
    const tries = new Map<unknown, unknown[]>();
    for (const { requestId, body } of calls) {
      expect(requestId).toMatch(UUID);
      tries.set(requestId, [...(tries.get(requestId) ?? []), body]);
    }
    expect([...tries.values()].map((bodies) => bodies.length)).toEqual([3, 3, 3, 3]);
    for (const bodies of tries.values()) expect(bodies).toEqual([bodies[0], bodies[0], bodies[0]]);
  });
});

describe("DELETE /oidc/connections/:clientId ends cire organiser sessions only for cire", () => {
  it("calls cire for each profile of the account when the cire connection is revoked", async () => {
    const h = setup();
    const ada = await h.register("ada@example.com", "ada");
    h.addProfile(ada.accountId, "usr_ada_second", "ada_second");
    h.grantConsent(ada.accountId, ada.profileId, CIRE_CLIENT_ID);
    const calls = fakeCire();

    const res = await h.send(revokeConnection(CIRE_CLIENT_ID, ada.accessToken));

    expect(res.status).toBe(200);
    expect(calls.map((c) => c.body)).toEqual(
      expect.arrayContaining([
        { osnProfileId: ada.profileId, osnAccountId: ada.accountId },
        { osnProfileId: "usr_ada_second", osnAccountId: ada.accountId },
      ]),
    );
    expect(calls).toHaveLength(2);
  });

  it("makes no cire call when another app's connection is revoked", async () => {
    const h = setup();
    const ada = await h.register("ada@example.com", "ada");
    h.grantConsent(ada.accountId, ada.profileId, "cid_other_app");
    const calls = fakeCire();

    const res = await h.send(revokeConnection("cid_other_app", ada.accessToken));

    expect(res.status).toBe(200);
    expect(calls).toEqual([]);
  });

  it("warns, and sends nothing, when a connection is revoked while cire's client id is unset", async () => {
    const h = setup({ ...CONFIGURED, clientId: null });
    const ada = await h.register("ada@example.com", "ada");
    h.grantConsent(ada.accountId, ada.profileId, CIRE_CLIENT_ID);
    const calls = fakeCire();

    const res = await h.send(revokeConnection(CIRE_CLIENT_ID, ada.accessToken));

    expect(res.status).toBe(200);
    expect(calls).toEqual([]);
    const warnings = warnLogs(h.logs);
    expect(warnings).toHaveLength(1);
    expect(JSON.stringify(warnings[0])).toContain("CIRE_OIDC_CLIENT_ID");
  });

  it("sends nothing to cire for a revoke with a malformed bearer", async () => {
    const h = setup();
    const ada = await h.register("ada@example.com", "ada");
    h.grantConsent(ada.accountId, ada.profileId, CIRE_CLIENT_ID);
    const calls = fakeCire();

    const res = await h.send(revokeConnection(CIRE_CLIENT_ID, "not-a-token"));

    expect(res.status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("makes no cire call when there is no live cire connection to revoke", async () => {
    const h = setup();
    const ada = await h.register("ada@example.com", "ada");
    const calls = fakeCire();

    const res = await h.send(revokeConnection(CIRE_CLIENT_ID, ada.accessToken));

    expect(res.status).toBe(404);
    expect(calls).toEqual([]);
  });
});

describe("POST /profiles/delete ends that profile's cire organiser sessions", () => {
  const SECOND = "usr_ada0000000b2";
  const THIRD = "usr_ada0000000c3";

  async function ready() {
    const h = setup();
    const ada = await h.register("ada@example.com", "ada");
    h.addProfile(ada.accountId, SECOND, "ada_second");
    const remaining = () =>
      h.sqlite
        .query<{ id: string }, [string]>("SELECT id FROM users WHERE account_id = ? ORDER BY id")
        .all(ada.accountId)
        .map((row) => row.id);
    return { h, ada, remaining };
  }

  it("names the deleted profile and not the account, and gives its links to the profile last used with cire", async () => {
    const { h, ada } = await ready();
    h.addProfile(ada.accountId, THIRD, "ada_third");
    h.grantConsent(ada.accountId, THIRD, CIRE_CLIENT_ID);
    h.grantConsent(ada.accountId, ada.profileId, "cid_other_app");
    const counted = vi.spyOn(metrics, "metricCireSessionRevocation");
    const calls = fakeCire();

    const res = await h.deleteProfile(ada.accessToken, SECOND);

    expect(res.status).toBe(200);
    expect(calls.map((c) => c.body)).toEqual([{ osnProfileId: SECOND, linksProfileId: THIRD }]);
    expect(counted.mock.calls).toEqual([["profile_deleted", "ok"]]);
  });

  it("sends nothing for an account that has never signed in to cire", async () => {
    const { h, ada, remaining } = await ready();
    h.grantConsent(ada.accountId, ada.profileId, "cid_other_app");
    const calls = fakeCire();

    expect((await h.deleteProfile(ada.accessToken, SECOND)).status).toBe(200);
    expect(remaining()).toEqual([ada.profileId]);
    expect(calls).toEqual([]);
  });

  it("sends nothing when the delete is refused", async () => {
    const { h, ada, remaining } = await ready();
    h.sqlite.run("DELETE FROM users WHERE id = ?", [SECOND]);
    h.grantConsent(ada.accountId, ada.profileId, CIRE_CLIENT_ID);
    const calls = fakeCire();

    expect((await h.deleteProfile(ada.accessToken, ada.profileId)).status).toBe(400);
    expect(remaining()).toEqual([ada.profileId]);
    expect(calls).toEqual([]);
  });

  it.each([
    [
      "leaves its links where they are when the delete stores nothing",
      `CREATE TRIGGER refuse_delete BEFORE DELETE ON users
       BEGIN SELECT RAISE(ABORT, 'refused by test'); END;`,
      true,
    ],
    [
      "gives its links to the profile last used with cire when the delete fails after the row is gone",
      `CREATE TRIGGER fail_default BEFORE UPDATE OF is_default ON users
       BEGIN SELECT RAISE(ABORT, 'refused by test'); END;`,
      false,
    ],
  ] as const)("ends its sessions and %s", async (_, fault, stands) => {
    const { h, ada, remaining } = await ready();
    h.sqlite.run("UPDATE users SET is_default = 0 WHERE id = ?", [ada.profileId]);
    h.grantConsent(ada.accountId, ada.profileId, CIRE_CLIENT_ID);
    h.sqlite.run(fault);
    const calls = fakeCire();

    expect((await h.deleteProfile(ada.accessToken, SECOND)).status).toBe(500);
    expect(remaining()).toEqual(stands ? [ada.profileId, SECOND].toSorted() : [ada.profileId]);
    expect(calls.map((c) => c.body)).toEqual([
      { osnProfileId: SECOND, linksProfileId: stands ? SECOND : ada.profileId },
    ]);
  });

  it("ends its sessions and leaves its links where they are when the delete fails and its row cannot be read", async () => {
    const { h, ada, remaining } = await ready();
    h.grantConsent(ada.accountId, ada.profileId, CIRE_CLIENT_ID);
    const calls = fakeCire();
    const lastWrite = h.hold(/^update "users"/);

    const deleting = h.deleteProfile(ada.accessToken, SECOND);
    await lastWrite.reached;
    h.sqlite.run("ALTER TABLE users RENAME COLUMN id TO away");
    lastWrite.release();

    expect((await deleting).status).toBe(500);
    h.sqlite.run("ALTER TABLE users RENAME COLUMN away TO id");
    expect(remaining()).toEqual([ada.profileId]);
    expect(calls.map((c) => c.body)).toEqual([{ osnProfileId: SECOND, linksProfileId: SECOND }]);
  });

  it("deletes the profile, and logs which event failed, when cire refuses", async () => {
    const { h, ada, remaining } = await ready();
    h.grantConsent(ada.accountId, ada.profileId, CIRE_CLIENT_ID);
    fakeCire(async () => Response.json({ error: "unauthorised" }, { status: 401 }));

    expect((await h.deleteProfile(ada.accessToken, SECOND)).status).toBe(200);
    expect(remaining()).toEqual([ada.profileId]);
    expect(errorLogs(h.logs).map((l) => l.annotations)).toEqual([
      expect.objectContaining({ trigger: "profile_deleted", status: 401 }),
    ]);
    expectRedacted(h.logs, ada.accountId, SECOND);
  });
});

describe("POST /recovery/disown ends cire organiser sessions", () => {
  it("calls cire for every profile of the account when a valid disown token is submitted, and sends nothing on an invalid token", async () => {
    const h = setup();
    const ada = await h.register("ada-disown@example.com", "ada_disown");
    h.addProfile(ada.accountId, "usr_ada_disown_2", "ada_disown_2");
    h.grantConsent(ada.accountId, ada.profileId, CIRE_CLIENT_ID);

    const done = await recoveredResponse(h.app, () => h.email.recorded(), "ada-disown@example.com");
    expect(done.status).toBe(201);
    const notice = h.email.recorded().find((r) => r.template === "recovery-used");
    const match = /#token=([^\s"<]+)/.exec((notice?.text ?? "") + (notice?.html ?? ""));
    expect(match).toBeTruthy();
    const token = decodeURIComponent(match![1]!);

    const calls = fakeCire();
    const invalidRes = await h.send(
      new Request("http://localhost/recovery/disown", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: `rdt_invalid.${"a".repeat(16)}` }),
      }),
    );
    expect(invalidRes.status).toBe(202);
    expect(calls).toEqual([]);

    const validRes = await h.send(
      new Request("http://localhost/recovery/disown", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token }),
      }),
    );
    expect(validRes.status).toBe(202);
    expect(calls.map((c) => c.body)).toEqual(
      expect.arrayContaining([
        { osnProfileId: ada.profileId, osnAccountId: ada.accountId },
        { osnProfileId: "usr_ada_disown_2", osnAccountId: ada.accountId },
      ]),
    );
    expect(calls).toHaveLength(2);
  });
});

describe("POST /account/email/:requestId/complete ends cire organiser sessions", () => {
  const NEW_EMAIL = "ada-moved@example.com";

  async function ready() {
    const h = setup();
    const ada = await h.register("ada@example.com", "ada");
    h.grantConsent(ada.accountId, ada.profileId, CIRE_CLIENT_ID);
    const recorded = () => h.email.recorded();
    const { body: begun } = await beginEmailChangeThroughRoutes(h.app, ada.accessToken, NEW_EMAIL);
    const link = linkForRequest(recorded(), begun.requestId);
    if (!link) throw new Error("no email-change link mailed");
    await confirmLinkThroughRoutes(h.app, begun.requestId, link.linkSecret, begun.pairingCode);
    const stepUp = () => stepUpThroughRoutes(h.app, ada.accessToken, recorded, "email_change");
    const complete = (stepUpToken: string) =>
      new Request(`http://localhost/account/email/${begun.requestId}/complete`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          Authorization: `Bearer ${ada.accessToken}`,
          Cookie: ada.cookie,
        },
        body: JSON.stringify({ claimSecret: begun.claimSecret, step_up_token: stepUpToken }),
      });
    const emailNow = () =>
      h.sqlite
        .query<{ email: string }, [string]>("SELECT email FROM accounts WHERE id = ?")
        .get(ada.accountId)?.email;
    const asked = { osnProfileId: ada.profileId, osnAccountId: ada.accountId };
    return { h, ada, stepUp, complete, emailNow, asked };
  }

  it("asks cire once for each profile, ends every other session and keeps the caller's", async () => {
    const { h, ada, stepUp, complete, asked } = await ready();
    h.addProfile(ada.accountId, "usr_ada_second", "ada_second");
    const now = toEpochSeconds(clockNow());
    h.sqlite.run(
      `INSERT INTO sessions (id, account_id, family_id, expires_at, created_at)
       VALUES ('other_session_hash', ?, 'sfam_other', ?, ?)`,
      [ada.accountId, now + 3600, now],
    );
    const token = await stepUp();
    const calls = fakeCire();

    const res = await h.send(complete(token));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ email: NEW_EMAIL });
    expect(calls).toHaveLength(2);
    expect(calls.map((c) => c.body)).toEqual(
      expect.arrayContaining([asked, { ...asked, osnProfileId: "usr_ada_second" }]),
    );
    const sessions = await h.send(
      new Request("http://localhost/sessions", {
        headers: { Authorization: `Bearer ${ada.accessToken}`, Cookie: ada.cookie },
      }),
    );
    expect(sessions.status).toBe(200);
    expect(await sessions.json()).toMatchObject({ sessions: [{ isCurrent: true }] });
  });

  it("deletes the account's authorization codes in flight, and no other account's", async () => {
    const { h, ada, stepUp, complete } = await ready();
    const bob = await h.register("bob@example.com", "bob");
    h.mintCode("code_ada", ada.accountId, ada.profileId);
    h.mintCode("code_bob", bob.accountId, bob.profileId);
    const token = await stepUp();
    fakeCire();

    expect((await h.send(complete(token))).status).toBe(200);
    expect(h.codeIds()).toEqual(["code_bob"]);
  });

  it.each([
    ["the step-up token is refused", "step_up"],
    ["another account has taken the address", "taken"],
    ["the account has made its changes for the week", "capped"],
  ] as const)("asks cire nothing and keeps the codes in flight when %s", async (_, why) => {
    const { h, ada, stepUp, complete, emailNow } = await ready();
    const token = why === "step_up" ? "not-a-token" : await stepUp();
    if (why === "taken") {
      h.sqlite.run(
        `INSERT INTO accounts (id, email, passkey_user_id, created_at, updated_at)
         VALUES ('acc_winner', ?, 'pku_winner', 1, 1)`,
        [NEW_EMAIL],
      );
    }
    if (why === "capped") {
      for (const id of ["ech_one", "ech_two"]) {
        h.sqlite.run(
          `INSERT INTO email_changes (id, account_id, previous_email, new_email, completed_at)
           VALUES (?, ?, 'was@example.com', 'is@example.com', ?)`,
          [id, ada.accountId, toEpochSeconds(clockNow())],
        );
      }
    }
    h.mintCode("code_ada", ada.accountId, ada.profileId);
    const calls = fakeCire();

    expect((await h.send(complete(token))).status).toBe(400);
    expect(emailNow()).toBe("ada@example.com");
    expect(calls).toEqual([]);
    expect(h.codeIds()).toEqual(["code_ada"]);
  });

  it("asks cire nothing when the commit stores nothing", async () => {
    const { h, stepUp, complete, emailNow } = await ready();
    const token = await stepUp();
    h.sqlite.run(
      `CREATE TRIGGER refuse_swap BEFORE UPDATE OF email ON accounts
       BEGIN SELECT RAISE(ABORT, 'refused by test'); END;`,
    );
    const calls = fakeCire();

    expect((await h.send(complete(token))).status).toBe(500);
    expect(emailNow()).toBe("ada@example.com");
    expect(calls).toEqual([]);
  });

  it("asks cire when the commit fails after the change is stored, and again on each retry that finds it stored", async () => {
    const { h, stepUp, complete, emailNow, asked } = await ready();
    const tokens = [await stepUp(), await stepUp(), await stepUp()];
    h.sqlite.run(
      `CREATE TRIGGER fail_event BEFORE INSERT ON security_events
       BEGIN SELECT RAISE(ABORT, 'refused by test'); END;`,
    );
    const calls = fakeCire();

    expect((await h.send(complete(tokens[0]!))).status).toBe(500);
    expect(emailNow()).toBe(NEW_EMAIL);
    expect(calls.splice(0).map((c) => c.body)).toEqual([asked]);

    expect((await h.send(complete(tokens[1]!))).status).toBe(500);
    expect(calls.splice(0).map((c) => c.body)).toEqual([asked]);

    h.sqlite.run("DROP TRIGGER fail_event");
    expect((await h.send(complete(tokens[2]!))).status).toBe(200);
    expect(calls.map((c) => c.body)).toEqual([asked]);
  });

  it("changes the email before cire answers, asks twice more after half a second and then two, and logs and counts one failure when cire never does", async () => {
    const { h, ada, stepUp, complete, emailNow } = await ready();
    const token = await stepUp();
    const counted = vi.spyOn(metrics, "metricCireSessionRevocation");
    const { promise: cireFails, resolve: failCire } = Promise.withResolvers<void>();
    const calls = fakeCire(async () => {
      await cireFails;
      throw new TypeError("fetch failed");
    });
    const handed: Promise<unknown>[] = [];

    const res = await withBackgroundSink({ waitUntil: (p) => handed.push(p) }, async () =>
      h.app.handle(complete(token)),
    );

    expect(res.status).toBe(200);
    expect(emailNow()).toBe(NEW_EMAIL);
    failCire();
    const callsAfter = async (ms: number) => {
      await vi.advanceTimersByTimeAsync(ms);
      return calls.length;
    };
    expect(await callsAfter(499)).toBe(1);
    expect(await callsAfter(1)).toBe(2);
    expect(await callsAfter(1_999)).toBe(2);
    expect(await callsAfter(1)).toBe(3);
    await Promise.all(handed);
    expect(counted.mock.calls).toEqual([["email_changed", "error"]]);
    expect(errorLogs(h.logs).map((l) => l.annotations)).toEqual([
      expect.objectContaining({ trigger: "email_changed", reason: "TypeError" }),
    ]);
    expectRedacted(h.logs, ada.accountId, ada.profileId, NEW_EMAIL);
  });
});

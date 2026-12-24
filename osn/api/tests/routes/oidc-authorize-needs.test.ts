import { createHash } from "node:crypto";

import { Db } from "@osn/db/service";
import { Layer } from "effect";
import { beforeAll, describe, expect, it } from "vitest";

import { now, toEpochSeconds } from "../../src/lib/clock";
import type { AuthConfig } from "../../src/services/auth";
import { AUTHORIZE_REQUEST_TTL } from "../../src/services/auth/constants";
import { createDefaultCeremonyStores } from "../../src/services/auth/stores";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { createTestLayerWithSqlite } from "../helpers/db";
import { holdQueries } from "../helpers/held-query";
import { registerThroughRoutes } from "../helpers/registration";
import { createAuthRoutes } from "../helpers/routes";

const REDIRECT_URI = "https://rp.example/cb";
const CHALLENGE = createHash("sha256")
  .update("authorize-needs-verifier-0123456789abcdefghijklmnopqrst")
  .digest("base64url");

const FIRST = { clientId: "cid_first", app: "pulse", key: "pulse", firstParty: true };
const THIRD = { clientId: "cid_third", app: null, key: "cid_third", firstParty: false };
const CIRE = { clientId: "cid_portal", app: "cire", key: "cire", firstParty: true };
const CLIENTS = [FIRST, THIRD, CIRE];

type Client = (typeof CLIENTS)[number];

interface Needs {
  readonly signedIn: boolean;
  readonly profiles: readonly { id: string }[];
  readonly mainProfileId: string | null;
  readonly chooseProfile: boolean;
  readonly readyProfileIds: readonly string[];
}

interface Parked {
  readonly requestId: string;
  readonly binding: string;
}

interface Person {
  readonly session: string;
  readonly main: string;
  readonly second: string;
}

let config: AuthConfig;

beforeAll(async () => {
  config = await makeTestAuthConfig();
});

function harness() {
  const { db, sqlite, email } = createTestLayerWithSqlite();
  const queries = holdQueries(db);
  const stores = createDefaultCeremonyStores();
  const app = createAuthRoutes(
    { ...config, ceremonyStores: stores },
    Layer.merge(Layer.succeed(Db, { db: queries.db }), email.layer),
  );
  for (const client of CLIENTS) {
    sqlite.run(
      `INSERT INTO oauth_clients
         (id, client_id, name, redirect_uris, sector_identifier, allowed_scopes, is_first_party, created_at, app)
       VALUES (?, ?, ?, ?, 'rp.example', 'openid profile email', ?, 0, ?)`,
      [
        `oc_${client.clientId}`,
        client.clientId,
        `App ${client.key}`,
        JSON.stringify([REDIRECT_URI]),
        client.firstParty ? 1 : 0,
        client.app,
      ],
    );
  }

  const person = async (handle: string, profiles: 1 | 2 = 2): Promise<Person> => {
    const done = await registerThroughRoutes(app, email.recorded, `${handle}@example.com`, handle);
    const session = done.cookies
      .map((cookie) => cookie.split(";")[0]!)
      .find((cookie) => cookie.startsWith("osn_session="))!;
    const main = sqlite
      .query<{ id: string }, [string]>("SELECT id FROM users WHERE handle = ?")
      .get(handle)!.id;
    const second = `usr_${handle}_second`;
    if (profiles === 2) {
      sqlite.run(
        `INSERT INTO users (id, account_id, handle, is_default, created_at, updated_at)
         SELECT ?, account_id, ?, 0, created_at + 60, updated_at FROM users WHERE id = ?`,
        [second, `${handle}_second`, main],
      );
    }
    return { session, main, second };
  };

  const turnOn = (profileId: string, client: Client, scope = "openid profile") =>
    sqlite.run(
      `INSERT INTO profile_apps (id, profile_id, app, scope, enabled_at) VALUES (?, ?, ?, ?, 1)`,
      [`pap_${profileId}_${client.key}`, profileId, client.key, scope],
    );

  const authorize = async (
    session: string | null,
    client: Client,
    request: { prompt?: string; scope?: string } = {},
  ): Promise<Parked> => {
    const url = new URL("http://localhost/authorize");
    const params = {
      client_id: client.clientId,
      redirect_uri: REDIRECT_URI,
      response_type: "code",
      scope: request.scope ?? "openid profile",
      state: "st",
      code_challenge: CHALLENGE,
      code_challenge_method: "S256",
      ...(request.prompt === undefined ? {} : { prompt: request.prompt }),
    };
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const res = await app.handle(
      new Request(url.toString(), session === null ? {} : { headers: { cookie: session } }),
    );
    const requestId = new URL(res.headers.get("location")!).searchParams.get("request")!;
    return { requestId, binding: res.headers.get("set-cookie")!.split(";")[0]! };
  };

  const cookieOf = (parked: Parked, session: string | null) =>
    session === null ? parked.binding : `${session}; ${parked.binding}`;

  const read = (parked: Parked, session: string | null) =>
    app.handle(
      new Request(`http://localhost/authorize/context?request=${parked.requestId}`, {
        headers: { cookie: cookieOf(parked, session) },
      }),
    );

  const needs = async (parked: Parked, session: string | null): Promise<Needs> => {
    const res = await read(parked, session);
    expect(res.status).toBe(200);
    return (await res.json()) as Needs;
  };

  const decide = async (
    parked: Parked,
    session: string,
    profileId: string,
    consentShown?: boolean,
  ) => {
    const res = await app.handle(
      new Request("http://localhost/authorize/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: cookieOf(parked, session) },
        body: JSON.stringify({
          requestId: parked.requestId,
          profileId,
          approved: true,
          ...(consentShown === undefined ? {} : { consentShown }),
        }),
      }),
    );
    const body = (await res.json()) as {
      redirectTo?: string;
      error?: string;
      error_description?: string;
    };
    return {
      status: res.status,
      error: body.error,
      description: body.error_description,
      code: body.redirectTo ? new URL(body.redirectTo).searchParams.get("code") : null,
    };
  };

  return {
    sqlite,
    stores,
    hold: queries.hold,
    person,
    turnOn,
    authorize,
    needs,
    decide,
    alive: async (parked: Parked, session: string) => (await read(parked, session)).status === 200,
    apps: () =>
      sqlite
        .query<{ profileId: string; app: string; scope: string; at: number; on: number }, []>(
          `SELECT profile_id AS profileId, app, scope, enabled_at AS at, disabled_at IS NULL AS "on"
           FROM profile_apps ORDER BY id`,
        )
        .all(),
    codes: () =>
      sqlite
        .query<{ profileId: string }, []>(
          "SELECT profile_id AS profileId FROM oauth_authorization_codes ORDER BY created_at, id",
        )
        .all()
        .map((row) => row.profileId),
  };
}

const CODE = /^cod_/;
const CONSENT_REQUIRED = {
  status: 400,
  error: "consent_required",
  description: "This app needs your consent first",
  code: null,
};
const UNKNOWN_PROFILE = {
  status: 400,
  error: "invalid_request",
  description: "Unknown profile",
  code: null,
};

type Which = "main" | "second";

describe("what /authorize/context says the page needs", () => {
  it.each<{
    kind: string;
    client: Client;
    on: readonly Which[];
    choose: boolean;
    ready: readonly Which[];
  }>([
    { kind: "first", client: FIRST, on: [], choose: true, ready: ["main", "second"] },
    { kind: "first", client: FIRST, on: ["second"], choose: false, ready: ["main", "second"] },
    {
      kind: "first",
      client: FIRST,
      on: ["main", "second"],
      choose: true,
      ready: ["main", "second"],
    },
    { kind: "third", client: THIRD, on: [], choose: true, ready: [] },
    { kind: "third", client: THIRD, on: ["second"], choose: false, ready: ["second"] },
    {
      kind: "third",
      client: THIRD,
      on: ["main", "second"],
      choose: true,
      ready: ["main", "second"],
    },
  ])(
    "two profiles, a $kind-party app on for $on: choose $choose, ready $ready",
    async ({ client, on, choose, ready }) => {
      const h = harness();
      const parked = await h.authorize(null, client);
      const who = await h.person("pat");
      for (const which of on) h.turnOn(who[which], client);

      const needs = await h.needs(parked, who.session);

      expect(needs.chooseProfile).toBe(choose);
      expect(needs.readyProfileIds).toEqual(ready.map((which) => who[which]));
      expect(needs.mainProfileId).toBe(who.main);
    },
  );

  it.each([
    { kind: "first", client: FIRST, ready: true },
    { kind: "third", client: THIRD, ready: false },
  ])("one profile, none on, a $kind-party app: nothing to choose", async ({ client, ready }) => {
    const h = harness();
    const parked = await h.authorize(null, client);
    const who = await h.person("sam", 1);

    const needs = await h.needs(parked, who.session);

    expect(needs.chooseProfile).toBe(false);
    expect(needs.readyProfileIds).toEqual(ready ? [who.main] : []);
  });

  it.each([
    { prompt: "select_account", ready: true },
    { prompt: "consent", ready: false },
  ])("one of two on, under prompt=$prompt: a choice", async ({ prompt, ready }) => {
    const h = harness();
    const who = await h.person("kim");
    h.turnOn(who.second, THIRD);
    const parked = await h.authorize(who.session, THIRD, { prompt });

    const needs = await h.needs(parked, who.session);

    expect(needs.chooseProfile).toBe(true);
    expect(needs.readyProfileIds).toEqual(ready ? [who.second] : []);
  });

  it("keeps the app's select_account through a sign-in it also asked for", async () => {
    const h = harness();
    const parked = await h.authorize(null, FIRST, { prompt: "login select_account" });
    const who = await h.person("lou");
    h.turnOn(who.second, FIRST);

    expect((await h.needs(parked, who.session)).chooseProfile).toBe(true);
  });

  it("is not ready for a wider scope than the profile holds", async () => {
    const h = harness();
    const who = await h.person("wes");
    h.turnOn(who.second, THIRD);
    const parked = await h.authorize(who.session, THIRD, { scope: "openid profile email" });

    const needs = await h.needs(parked, who.session);

    expect(needs.chooseProfile).toBe(false);
    expect(needs.readyProfileIds).toEqual([]);
  });

  it("offers cire the main profile alone, with nothing to choose", async () => {
    const h = harness();
    const who = await h.person("ivy");
    const parked = await h.authorize(who.session, CIRE, { prompt: "select_account" });

    const needs = await h.needs(parked, who.session);

    expect(needs.profiles.map((profile) => profile.id)).toEqual([who.main]);
    expect(needs.chooseProfile).toBe(false);
    expect(needs.readyProfileIds).toEqual([who.main]);
    expect(needs.mainProfileId).toBe(who.main);
  });

  it("needs nothing of a browser that is signed out, or an account being deleted", async () => {
    const h = harness();
    const parked = await h.authorize(null, FIRST, { prompt: "select_account" });
    const who = await h.person("del");

    const out = await h.needs(parked, null);
    h.sqlite.run("UPDATE accounts SET deleted_at = 1");
    const pending = await h.needs(parked, who.session);

    expect(out).toMatchObject({ chooseProfile: false, readyProfileIds: [], mainProfileId: null });
    expect(pending).toMatchObject({ signedIn: true, chooseProfile: false, readyProfileIds: [] });
  });

  it("reads a request parked with neither field as one that asked for both", async () => {
    const h = harness();
    const who = await h.person("old");
    h.turnOn(who.second, FIRST);
    const parked = await h.authorize(null, FIRST);
    const stored = (await h.stores.authorizeRequests.get(parked.requestId))!;
    const { asksAccount: _account, asksConsent: _consent, ...older } = stored;
    await h.stores.authorizeRequests.set(parked.requestId, older, AUTHORIZE_REQUEST_TTL);

    const needs = await h.needs(parked, who.session);

    expect(needs.chooseProfile).toBe(true);
    expect(needs.readyProfileIds).toEqual([]);
  });
});

describe("a decision made with no consent screen shown", () => {
  it("is refused while a third-party app is off, and the request still takes a consent", async () => {
    const h = harness();
    const who = await h.person("ada");
    const parked = await h.authorize(who.session, THIRD);

    expect(await h.decide(parked, who.session, who.main, false)).toEqual(CONSENT_REQUIRED);
    expect(h.apps()).toEqual([]);
    expect(h.codes()).toEqual([]);

    expect((await h.decide(parked, who.session, who.main, true)).code).toMatch(CODE);
    expect(h.codes()).toEqual([who.main]);
  });

  it("answers for a third-party app that is on and covered, and leaves its row alone", async () => {
    const h = harness();
    const who = await h.person("bea");
    h.turnOn(who.second, THIRD);
    const before = h.apps();
    const parked = await h.authorize(who.session, THIRD, { prompt: "select_account" });

    expect((await h.decide(parked, who.session, who.second, false)).code).toMatch(CODE);

    expect(h.codes()).toEqual([who.second]);
    expect(h.apps()).toEqual(before);
  });

  it("is refused for a third-party app that holds a narrower scope", async () => {
    const h = harness();
    const who = await h.person("cal");
    h.turnOn(who.second, THIRD);
    const before = h.apps();
    const parked = await h.authorize(who.session, THIRD, { scope: "openid profile email" });

    expect(await h.decide(parked, who.session, who.second, false)).toEqual(CONSENT_REQUIRED);

    expect(h.apps()).toEqual(before);
    expect(h.codes()).toEqual([]);
  });

  it("is refused for a third-party app revoked since the page read the context", async () => {
    const h = harness();
    const who = await h.person("dee");
    h.turnOn(who.second, THIRD);
    const parked = await h.authorize(who.session, THIRD, { prompt: "select_account" });
    expect((await h.needs(parked, who.session)).readyProfileIds).toEqual([who.second]);
    h.sqlite.run("UPDATE profile_apps SET disabled_at = 2");

    expect(await h.decide(parked, who.session, who.second, false)).toEqual(CONSENT_REQUIRED);

    expect(h.apps().map((row) => row.on)).toEqual([0]);
    expect(h.codes()).toEqual([]);
  });

  it("turns a first-party app on for the second profile alone", async () => {
    const h = harness();
    const who = await h.person("eli");
    const parked = await h.authorize(who.session, FIRST);

    expect((await h.decide(parked, who.session, who.second, false)).code).toMatch(CODE);

    expect(h.codes()).toEqual([who.second]);
    expect(h.apps()).toMatchObject([{ profileId: who.second, app: "pulse", on: 1 }]);
  });

  it("is refused for a first-party app that asked for consent", async () => {
    const h = harness();
    const who = await h.person("fay");
    const parked = await h.authorize(who.session, FIRST, { prompt: "consent" });

    expect(await h.decide(parked, who.session, who.main, false)).toEqual(CONSENT_REQUIRED);

    expect(h.apps()).toEqual([]);
    expect(h.codes()).toEqual([]);
  });

  it("is refused for another account's profile, and spends the request", async () => {
    const h = harness();
    const who = await h.person("gus");
    const stranger = await h.person("hal");
    const parked = await h.authorize(who.session, FIRST);

    expect(await h.decide(parked, who.session, stranger.main, false)).toEqual(UNKNOWN_PROFILE);

    expect(h.apps()).toEqual([]);
    expect(h.codes()).toEqual([]);
    expect(await h.alive(parked, who.session)).toBe(false);
  });

  it("is refused for cire with any profile but the main one", async () => {
    const h = harness();
    const who = await h.person("jan");
    const parked = await h.authorize(who.session, CIRE, { prompt: "select_account" });

    expect(await h.decide(parked, who.session, who.second, false)).toEqual(UNKNOWN_PROFILE);

    expect(h.apps()).toEqual([]);
    expect(h.codes()).toEqual([]);
  });

  it("wants a fresh sign-in first, and keeps the request for it", async () => {
    const h = harness();
    const who = await h.person("kit");
    h.sqlite.run(
      "UPDATE sessions SET created_at = created_at - 60, authenticated_at = COALESCE(authenticated_at, created_at) - 60",
    );
    const parked = await h.authorize(who.session, FIRST, { prompt: "login" });

    expect(await h.decide(parked, who.session, who.main, false)).toMatchObject({
      status: 400,
      error: "login_required",
      code: null,
    });

    expect(await h.alive(parked, who.session)).toBe(true);
    expect(h.codes()).toEqual([]);
  });

  it("is refused when the account's deletion begins under it, and keeps the request", async () => {
    const h = harness();
    const who = await h.person("lea");
    const parked = await h.authorize(who.session, FIRST);
    const held = h.hold(/^select .* from "accounts" left join "users"/);

    const deciding = h.decide(parked, who.session, who.main, false);
    await held.reached;
    h.sqlite.run("UPDATE accounts SET deleted_at = ?", [toEpochSeconds(now())]);
    held.release();

    expect(await deciding).toMatchObject({ status: 400, error: "access_denied", code: null });
    expect(await h.alive(parked, who.session)).toBe(true);
    expect(h.apps()).toEqual([]);
    expect(h.codes()).toEqual([]);
  });

  it("gives no code for a profile deleted before the code is written", async () => {
    const h = harness();
    const who = await h.person("mo");
    h.turnOn(who.second, THIRD);
    const parked = await h.authorize(who.session, THIRD, { prompt: "select_account" });
    const held = h.hold(/^insert into "oauth_authorization_codes"/);

    const deciding = h.decide(parked, who.session, who.second, false);
    await held.reached;
    h.sqlite.run("DELETE FROM profile_apps WHERE profile_id = ?", [who.second]);
    h.sqlite.run("DELETE FROM users WHERE id = ?", [who.second]);
    held.release();

    expect(await deciding).toEqual(UNKNOWN_PROFILE);
    expect(h.codes()).toEqual([]);
  });
});

it("a decision that does not say whether consent was shown is one that showed it", async () => {
  const h = harness();
  const who = await h.person("ned");
  const parked = await h.authorize(who.session, THIRD);

  expect((await h.decide(parked, who.session, who.second)).code).toMatch(CODE);

  expect(h.codes()).toEqual([who.second]);
  expect(h.apps()).toMatchObject([{ profileId: who.second, app: "cid_third", on: 1 }]);
});

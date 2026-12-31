import { createHash } from "node:crypto";

import { it, expect, describe } from "@effect/vitest";
import { Db } from "@osn/db/service";
import { Effect, Fiber, Layer } from "effect";
import { afterEach, beforeAll, vi } from "vitest";

import { type AuthConfig, createAuthService } from "../../../src/services/auth";
import { createAuthContext } from "../../../src/services/auth/context";
import { createOidcModule } from "../../../src/services/auth/oidc";
import { createProfilesModule } from "../../../src/services/auth/profiles";
import { createProfileService } from "../../../src/services/profile";
import { makeTestAuthConfig } from "../../helpers/auth-config";
import { createTestLayerWithSqlite } from "../../helpers/db";
import { holdQueries } from "../../helpers/held-query";

const REDIRECT_URI = "https://rp.example/cb";
const VERIFIER = "profile-apps-verifier-0123456789abcdefghijklmnopqrst";
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");

const FIRST = { clientId: "cid_first", app: "pulse", key: "pulse", firstParty: true };
const THIRD = { clientId: "cid_third", app: null, key: "cid_third", firstParty: false };
const CIRE = { clientId: "cid_portal", app: "cire", key: "cire", firstParty: true };
const APP_WRITE = /^(insert into|update) "profile_apps"/;
const APP_UPDATE = /^update "profile_apps" set "scope"/;
const CIRE_BY_ID = { clientId: "cid_portal", app: null, key: "cid_portal", firstParty: true };

interface Client {
  readonly clientId: string;
  readonly app: string | null;
  readonly key: string;
  readonly firstParty: boolean;
}

let config: AuthConfig;

beforeAll(async () => {
  config = { ...(await makeTestAuthConfig()), cireOidcClientId: "cid_portal" };
});

afterEach(() => {
  vi.useRealTimers();
});

function harness(...clients: readonly Client[]) {
  const auth = createAuthService(config);
  const oidc = createOidcModule(createAuthContext(config), createProfilesModule());
  const profiles = createProfileService(auth, { aiExpected: false, supportExpected: false });
  const { db, sqlite, email } = createTestLayerWithSqlite();
  const queries = holdQueries(db);
  const layer = Layer.merge(Layer.succeed(Db, { db: queries.db }), email.layer);
  for (const client of clients) {
    sqlite.run(
      `INSERT INTO oauth_clients
         (id, client_id, name, redirect_uris, sector_identifier, is_first_party, created_at, app)
       VALUES (?, ?, ?, ?, 'rp.example', ?, 0, ?)`,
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

  const account = (handle: string, size: number) =>
    Effect.gen(function* () {
      const main = yield* auth.registerProfile(`${handle}@example.com`, handle);
      const ids = [main.id];
      for (let n = 1; n < size; n++) {
        ids.push((yield* profiles.createProfile(main.accountId, `${handle}_${n}`)).id);
      }
      return { accountId: main.accountId, ids };
    });

  const authorize = (
    accountId: string | null,
    client: Client,
    request: { prompt?: string; scope?: string; maxAge?: string } = {},
  ) =>
    Effect.gen(function* () {
      const validated = yield* oidc.validateAuthorizeRequest({
        clientId: client.clientId,
        redirectUri: REDIRECT_URI,
        responseType: "code",
        scope: request.scope ?? "openid",
        state: "s",
        nonce: null,
        codeChallenge: CHALLENGE,
        codeChallengeMethod: "S256",
        prompt: request.prompt ?? null,
        maxAge: request.maxAge ?? null,
      });
      if (validated.kind === "error") throw new Error(validated.description);
      const session = accountId === null ? null : { accountId, authTime: 1 };
      return yield* oidc.prepareAuthorization(validated.request, validated.prompts, session);
    });

  const park = (accountId: string, client: Client, scope?: string) =>
    Effect.gen(function* () {
      const parked = yield* authorize(accountId, client, { prompt: "select_account", scope });
      if (parked.kind !== "interaction") throw new Error(parked.kind);
      return parked;
    });

  const decide = (
    accountId: string,
    profileId: string,
    parked: { requestId: string; bindingSecret: string },
  ) =>
    oidc.completeAuthorization({
      requestId: parked.requestId,
      bindingSecret: parked.bindingSecret,
      accountId,
      profileId,
      approved: true,
      authTime: 1,
    });

  const codeAs = (accountId: string, profileId: string, client: Client, scope?: string) =>
    Effect.gen(function* () {
      const parked = yield* park(accountId, client, scope);
      const { redirectTo } = yield* decide(accountId, profileId, parked);
      return new URL(redirectTo).searchParams.get("code")!;
    });

  const exchange = (client: Client, code: string) =>
    oidc.exchangeAuthorizationCode({
      clientId: client.clientId,
      clientSecret: null,
      code,
      redirectUri: REDIRECT_URI,
      codeVerifier: VERIFIER,
    });

  const hold = (
    profileId: string,
    app: string,
    row: { scope?: string | null; enabledAt?: number; disabledAt?: number } = {},
  ) =>
    sqlite.run(
      `INSERT INTO profile_apps (id, profile_id, app, scope, enabled_at, disabled_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        `pap_${profileId}_${app}`,
        profileId,
        app,
        row.scope === undefined ? "openid" : row.scope,
        row.enabledAt ?? 1,
        row.disabledAt ?? null,
      ],
    );

  const consent = (accountId: string, profileId: string, clientId: string, revokedAt?: number) =>
    sqlite.run(
      `INSERT INTO oauth_consents (id, account_id, client_id, profile_id, scope, granted_at, revoked_at)
       VALUES (?, ?, ?, ?, 'openid', 1, ?)`,
      [`ocs_${accountId}_${clientId}`, accountId, clientId, profileId, revokedAt ?? null],
    );

  const apps = () =>
    sqlite
      .query<{ profileId: string; app: string; scope: string | null; on: number }, []>(
        `SELECT p.profile_id AS profileId, p.app, p.scope, p.disabled_at IS NULL AS "on"
         FROM profile_apps p JOIN users u ON u.id = p.profile_id
         ORDER BY u.account_id, u.created_at, p.app`,
      )
      .all()
      .map((row) => ({
        profileId: row.profileId,
        app: row.app,
        scope: row.scope === null ? null : row.scope.split(" ").toSorted().join(" "),
        on: row.on === 1,
      }));

  const codes = () =>
    sqlite
      .query<{ profileId: string }, []>(
        `SELECT profile_id AS profileId FROM oauth_authorization_codes ORDER BY created_at, id`,
      )
      .all()
      .map((row) => row.profileId);

  const consents = () => sqlite.query("SELECT * FROM oauth_consents ORDER BY id").all();

  return {
    oidc,
    layer,
    sqlite,
    holdQuery: queries.hold,
    account,
    authorize,
    park,
    decide,
    codeAs,
    exchange,
    hold,
    consent,
    apps,
    codes,
    consents,
  };
}

const interaction = (reason: string) => ({ kind: "interaction", reason });
const refusal = (code: string) => ({ kind: "error", code });
const CODE = { kind: "code" };

interface Row {
  readonly client: Client;
  readonly prompt?: string;
  readonly profiles: number;
  readonly on: readonly number[];
  readonly scope?: string;
  readonly outcome: object;
  readonly codeFor?: number;
  readonly turnsOn?: number;
}

const TABLE: readonly Row[] = [
  { client: FIRST, profiles: 1, on: [], outcome: CODE, codeFor: 0, turnsOn: 0 },
  { client: THIRD, profiles: 1, on: [], outcome: interaction("consent") },
  { client: FIRST, profiles: 2, on: [], outcome: interaction("select_account") },
  { client: THIRD, profiles: 2, on: [], outcome: interaction("consent") },
  { client: FIRST, profiles: 2, on: [1], outcome: CODE, codeFor: 1 },
  { client: THIRD, profiles: 2, on: [1], outcome: CODE, codeFor: 1 },
  {
    client: THIRD,
    profiles: 2,
    on: [1],
    scope: "openid email",
    outcome: interaction("consent"),
  },
  { client: FIRST, profiles: 2, on: [0, 1], outcome: interaction("select_account") },
  { client: THIRD, profiles: 2, on: [0, 1], outcome: interaction("select_account") },
  ...[FIRST, THIRD].flatMap((client) =>
    ["select_account", "consent"].flatMap((prompt) =>
      [
        { profiles: 1, on: [] },
        { profiles: 1, on: [0] },
        { profiles: 2, on: [] },
        { profiles: 2, on: [1] },
        { profiles: 2, on: [0, 1] },
      ].map(({ profiles, on }) => ({
        client,
        prompt,
        profiles,
        on,
        outcome: interaction(prompt),
      })),
    ),
  ),
  { client: FIRST, prompt: "none", profiles: 2, on: [1], outcome: CODE, codeFor: 1 },
  { client: THIRD, prompt: "none", profiles: 2, on: [1], outcome: CODE, codeFor: 1 },
  {
    client: THIRD,
    prompt: "none",
    profiles: 2,
    on: [1],
    scope: "openid email",
    outcome: refusal("consent_required"),
  },
  { client: FIRST, prompt: "none", profiles: 1, on: [], outcome: CODE, codeFor: 0, turnsOn: 0 },
  {
    client: THIRD,
    prompt: "none",
    profiles: 1,
    on: [],
    outcome: refusal("consent_required"),
  },
  {
    client: FIRST,
    prompt: "none",
    profiles: 2,
    on: [],
    outcome: refusal("account_selection_required"),
  },
  {
    client: THIRD,
    prompt: "none",
    profiles: 2,
    on: [],
    outcome: refusal("consent_required"),
  },
  {
    client: FIRST,
    prompt: "none",
    profiles: 2,
    on: [0, 1],
    outcome: refusal("account_selection_required"),
  },
  {
    client: THIRD,
    prompt: "none",
    profiles: 2,
    on: [0, 1],
    outcome: refusal("account_selection_required"),
  },
];

const nameOf = (row: Row) =>
  [
    row.client.firstParty ? "first-party" : "third-party",
    `prompt ${row.prompt ?? "not given"}`,
    `on for ${row.on.length} of ${row.profiles}`,
    `asking for "${row.scope ?? "openid"}"`,
  ].join(", ");

describe("/authorize by which profiles have the app on", () => {
  for (const row of TABLE) {
    it.live(`${nameOf(row)}: ${JSON.stringify(row.outcome)}`, () => {
      const h = harness(FIRST, THIRD);
      return Effect.gen(function* () {
        const { accountId, ids } = yield* h.account("pat", row.profiles);
        for (const index of row.on) h.hold(ids[index]!, row.client.key);
        const before = h.apps();

        const outcome = yield* h.authorize(accountId, row.client, {
          prompt: row.prompt,
          scope: row.scope,
        });

        expect(outcome).toMatchObject(row.outcome);
        expect(h.codes()).toEqual(row.codeFor === undefined ? [] : [ids[row.codeFor]]);
        expect(h.apps()).toEqual(
          row.turnsOn === undefined
            ? before
            : [{ profileId: ids[row.turnsOn], app: row.client.key, scope: "openid", on: true }],
        );
      }).pipe(Effect.provide(h.layer));
    });
  }

  it.live("no row changes what a missing session, max_age or a pending deletion answers", () => {
    const h = harness(FIRST, THIRD);
    return Effect.gen(function* () {
      for (const [index, row] of TABLE.entries()) {
        const { accountId, ids } = yield* h.account(`pas${index}`, row.profiles);
        for (const on of row.on) h.hold(ids[on]!, row.client.key);
        const before = h.apps();
        const ask = { prompt: row.prompt, scope: row.scope };
        const silent = row.prompt === "none";
        const login = silent ? refusal("login_required") : interaction("login");

        expect(yield* h.authorize(null, row.client, ask)).toMatchObject(login);
        expect(yield* h.authorize(accountId, row.client, { ...ask, maxAge: "10" })).toMatchObject(
          login,
        );
        h.sqlite.run("UPDATE accounts SET deleted_at = 1 WHERE id = ?", [accountId]);
        expect(yield* h.authorize(accountId, row.client, ask)).toMatchObject(
          silent
            ? { ...refusal("login_required"), description: "No session" }
            : interaction(row.prompt === "select_account" ? "select_account" : "consent"),
        );
        expect(h.apps()).toEqual(before);
      }
      expect(h.codes()).toEqual([]);
    }).pipe(Effect.provide(h.layer));
  });

  it.live(
    "a first-party app that asks for more gets the union of the scopes, with no screen",
    () => {
      const h = harness(FIRST);
      return Effect.gen(function* () {
        const { accountId, ids } = yield* h.account("paw", 2);
        h.hold(ids[1]!, "pulse", { scope: "openid profile" });

        const outcome = yield* h.authorize(accountId, FIRST, { scope: "openid email" });

        expect(outcome).toMatchObject(CODE);
        expect(h.codes()).toEqual([ids[1]]);
        expect(h.apps()).toEqual([
          { profileId: ids[1], app: "pulse", scope: "email openid profile", on: true },
        ]);
      }).pipe(Effect.provide(h.layer));
    },
  );

  for (const [prompt, expected] of [
    [undefined, interaction("select_account")],
    ["none", refusal("account_selection_required")],
  ] as const) {
    it.live(
      `a revoke just before a wider scope is written, prompt ${prompt ?? "not given"}: the app stays off`,
      () => {
        const h = harness(FIRST);
        return Effect.gen(function* () {
          const { accountId, ids } = yield* h.account("pwr", 2);
          h.hold(ids[1]!, "pulse");

          const write = h.holdQuery(APP_WRITE);
          const authorizing = yield* Effect.forkChild(
            h.authorize(accountId, FIRST, { prompt, scope: "openid email" }),
          );
          yield* Effect.promise(() => write.reached);
          yield* h.oidc.disableApp(accountId, FIRST.clientId, ids[1]!);
          write.release();

          expect(yield* Fiber.join(authorizing)).toMatchObject(expected);
          expect(h.apps()).toEqual([
            { profileId: ids[1], app: "pulse", scope: "openid", on: false },
          ]);
          expect(h.codes()).toEqual([]);
        }).pipe(Effect.provide(h.layer));
      },
    );
  }

  it.live("a wider scope written before another one keeps both, with no screen", () => {
    const h = harness(FIRST);
    return Effect.gen(function* () {
      const { accountId, ids } = yield* h.account("pww", 2);
      h.hold(ids[1]!, "pulse");

      const write = h.holdQuery(APP_WRITE);
      const authorizing = yield* Effect.forkChild(
        h.authorize(accountId, FIRST, { scope: "openid email" }),
      );
      yield* Effect.promise(() => write.reached);
      expect(yield* h.authorize(accountId, FIRST, { scope: "openid profile" })).toMatchObject(CODE);
      write.release();

      expect(yield* Fiber.join(authorizing)).toMatchObject(CODE);
      expect(h.apps()).toEqual([
        { profileId: ids[1], app: "pulse", scope: "email openid profile", on: true },
      ]);
      expect(h.codes()).toEqual([ids[1], ids[1]]);
    }).pipe(Effect.provide(h.layer));
  });

  it.live("a row that changes before each of two wider writes fails the request", () => {
    const h = harness(FIRST);
    return Effect.gen(function* () {
      const { accountId, ids } = yield* h.account("pwf", 2);
      h.hold(ids[1]!, "pulse");

      const first = h.holdQuery(APP_WRITE);
      const authorizing = yield* Effect.forkChild(
        Effect.flip(h.authorize(accountId, FIRST, { scope: "openid email" })),
      );
      yield* Effect.promise(() => first.reached);
      h.sqlite.run("UPDATE profile_apps SET scope = 'openid profile'");
      const second = h.holdQuery(APP_WRITE);
      first.release();
      yield* Effect.promise(() => second.reached);
      h.sqlite.run("UPDATE profile_apps SET scope = 'openid'");
      second.release();

      expect(yield* Fiber.join(authorizing)).toMatchObject({ _tag: "DatabaseError" });
      expect(h.apps()).toEqual([{ profileId: ids[1], app: "pulse", scope: "openid", on: true }]);
      expect(h.codes()).toEqual([]);
    }).pipe(Effect.provide(h.layer));
  });

  it.live(
    "a row with no scope is on for a first-party app and covers nothing for a third-party one",
    () => {
      const h = harness(FIRST, THIRD);
      return Effect.gen(function* () {
        const { accountId, ids } = yield* h.account("pan", 2);
        h.hold(ids[1]!, "pulse", { scope: null });
        h.hold(ids[1]!, "cid_third", { scope: null });

        expect(yield* h.authorize(accountId, THIRD)).toMatchObject(interaction("consent"));
        expect(yield* h.authorize(accountId, THIRD, { prompt: "none" })).toMatchObject(
          refusal("consent_required"),
        );
        expect(yield* h.authorize(accountId, FIRST)).toMatchObject(CODE);

        expect(h.codes()).toEqual([ids[1]]);
        expect(h.apps()).toEqual([
          { profileId: ids[1], app: "cid_third", scope: null, on: true },
          { profileId: ids[1], app: "pulse", scope: "openid", on: true },
        ]);
      }).pipe(Effect.provide(h.layer));
    },
  );

  it.live("a row that is off counts as not on", () => {
    const h = harness(FIRST, THIRD);
    return Effect.gen(function* () {
      const { accountId, ids } = yield* h.account("pao", 2);
      h.hold(ids[0]!, "pulse", { disabledAt: 5 });
      h.hold(ids[1]!, "pulse", { disabledAt: 5 });
      h.hold(ids[1]!, "cid_third", { disabledAt: 5 });

      expect(yield* h.authorize(accountId, FIRST)).toMatchObject(interaction("select_account"));
      expect(yield* h.authorize(accountId, THIRD)).toMatchObject(interaction("consent"));
      expect(h.codes()).toEqual([]);
    }).pipe(Effect.provide(h.layer));
  });
});

describe("a decision", () => {
  it.live("turns the app on for the chosen profile and leaves the other's row alone", () => {
    const h = harness(THIRD);
    return Effect.gen(function* () {
      const { accountId, ids } = yield* h.account("pdc", 3);
      h.hold(ids[0]!, "cid_third", { scope: "openid profile", disabledAt: 5 });
      h.hold(ids[1]!, "cid_third", { scope: "openid profile" });

      yield* h.codeAs(accountId, ids[2]!, THIRD, "openid email");

      expect(h.codes()).toEqual([ids[2]]);
      expect(h.apps()).toEqual([
        { profileId: ids[0], app: "cid_third", scope: "openid profile", on: false },
        { profileId: ids[1], app: "cid_third", scope: "openid profile", on: true },
        { profileId: ids[2], app: "cid_third", scope: "email openid", on: true },
      ]);
    }).pipe(Effect.provide(h.layer));
  });

  it.live("two at once for one profile leave one row with both scopes", () => {
    const h = harness(THIRD);
    return Effect.gen(function* () {
      const { accountId, ids } = yield* h.account("pdt", 2);
      h.hold(ids[1]!, "cid_third");
      const wide = yield* h.park(accountId, THIRD, "openid email");
      const other = yield* h.park(accountId, THIRD, "openid profile");

      const update = h.holdQuery(APP_UPDATE);
      const first = yield* Effect.forkChild(h.decide(accountId, ids[1]!, wide));
      yield* Effect.promise(() => update.reached);
      yield* h.decide(accountId, ids[1]!, other);
      update.release();
      yield* Fiber.join(first);

      expect(h.apps()).toEqual([
        { profileId: ids[1], app: "cid_third", scope: "email openid profile", on: true },
      ]);
      expect(h.codes()).toEqual([ids[1], ids[1]]);
    }).pipe(Effect.provide(h.layer));
  });
});

describe("when an app was turned on and off", () => {
  it.live(
    "moves with each write that turns it on or widens it, and keeps the time it went off",
    () => {
      vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
      const at = (seconds: number) => vi.setSystemTime(seconds * 1000);
      const h = harness(FIRST);
      const times = () =>
        h.sqlite
          .query("SELECT enabled_at AS enabledAt, disabled_at AS disabledAt FROM profile_apps")
          .all();
      return Effect.gen(function* () {
        at(1_000);
        const { accountId, ids } = yield* h.account("ptm", 1);

        at(2_000);
        yield* h.codeAs(accountId, ids[0]!, FIRST);
        expect(times()).toEqual([{ enabledAt: 2_000, disabledAt: null }]);

        at(3_000);
        yield* h.oidc.disableApp(accountId, FIRST.clientId, ids[0]!);
        expect(times()).toEqual([{ enabledAt: 2_000, disabledAt: 3_000 }]);

        at(4_000);
        yield* h.codeAs(accountId, ids[0]!, FIRST);
        expect(times()).toEqual([{ enabledAt: 4_000, disabledAt: null }]);

        at(5_000);
        yield* h.codeAs(accountId, ids[0]!, FIRST, "openid email");
        expect(times()).toEqual([{ enabledAt: 5_000, disabledAt: null }]);

        at(6_000);
        expect(
          yield* h.authorize(accountId, FIRST, { scope: "openid email profile" }),
        ).toMatchObject(CODE);
        expect(times()).toEqual([{ enabledAt: 6_000, disabledAt: null }]);
      }).pipe(Effect.provide(h.layer));
    },
  );
});

describe("the exchange", () => {
  it.live("refuses a code whose profile has the app off, though another profile has it on", () => {
    const h = harness(FIRST);
    return Effect.gen(function* () {
      const { accountId, ids } = yield* h.account("pex", 2);
      const kept = yield* h.codeAs(accountId, ids[0]!, FIRST);
      const refused = yield* h.codeAs(accountId, ids[1]!, FIRST);
      h.sqlite.run("UPDATE profile_apps SET disabled_at = 5 WHERE profile_id = ?", [ids[1]!]);

      expect(yield* Effect.flip(h.exchange(FIRST, refused))).toMatchObject({
        code: "invalid_grant",
        description: "The authorization behind this code has been revoked",
      });
      expect((yield* h.exchange(FIRST, kept)).isFirstParty).toBe(true);
    }).pipe(Effect.provide(h.layer));
  });

  it.live("refuses a code for more than its profile's row now covers", () => {
    const h = harness(FIRST);
    return Effect.gen(function* () {
      const { accountId, ids } = yield* h.account("pxs", 1);
      const wide = yield* h.codeAs(accountId, ids[0]!, FIRST, "openid email");
      const covered = yield* h.codeAs(accountId, ids[0]!, FIRST);
      const late = yield* h.codeAs(accountId, ids[0]!, FIRST);
      const refused = {
        code: "invalid_grant",
        description: "The authorization behind this code has been revoked",
      };

      h.sqlite.run("UPDATE profile_apps SET scope = 'openid'");
      expect(yield* Effect.flip(h.exchange(FIRST, wide))).toMatchObject(refused);
      expect((yield* h.exchange(FIRST, covered)).response.scope).toBe("openid");

      h.sqlite.run("UPDATE profile_apps SET scope = NULL");
      expect(yield* Effect.flip(h.exchange(FIRST, late))).toMatchObject(refused);
    }).pipe(Effect.provide(h.layer));
  });

  it.live("tells a revoked app from an account whose deletion is pending, the app first", () => {
    const h = harness(FIRST);
    return Effect.gen(function* () {
      const { accountId, ids } = yield* h.account("pxd", 2);
      const on = yield* h.codeAs(accountId, ids[0]!, FIRST);
      const off = yield* h.codeAs(accountId, ids[1]!, FIRST);
      h.sqlite.run("UPDATE profile_apps SET disabled_at = 5 WHERE profile_id = ?", [ids[1]!]);
      h.sqlite.run("UPDATE accounts SET deleted_at = 5");

      expect(yield* Effect.flip(h.exchange(FIRST, on))).toMatchObject({
        code: "invalid_grant",
        description: "Profile is no longer available",
      });
      expect(yield* Effect.flip(h.exchange(FIRST, off))).toMatchObject({
        code: "invalid_grant",
        description: "The authorization behind this code has been revoked",
      });
    }).pipe(Effect.provide(h.layer));
  });
});

for (const [named, cire] of [
  ["its app", CIRE],
  ["the configured client id", CIRE_BY_ID],
] as const) {
  describe(`cire, known by ${named}, is for the main profile alone`, () => {
    for (const prompt of [undefined, "none"]) {
      it.live(
        `nothing on, prompt ${prompt ?? "not given"}: on for the main one, and a code`,
        () => {
          const h = harness(cire);
          return Effect.gen(function* () {
            const { accountId, ids } = yield* h.account("pcm", 3);

            expect(yield* h.authorize(accountId, cire, { prompt })).toMatchObject(CODE);

            expect(h.codes()).toEqual([ids[0]]);
            expect(h.apps()).toEqual([
              { profileId: ids[0], app: cire.key, scope: "openid", on: true },
            ]);
          }).pipe(Effect.provide(h.layer));
        },
      );
    }

    it.live(
      "select_account parks, and a decision for another profile is refused as unknown",
      () => {
        const h = harness(cire);
        return Effect.gen(function* () {
          const { accountId, ids } = yield* h.account("pcs", 3);
          const parked = yield* h.park(accountId, cire);

          expect(yield* Effect.flip(h.decide(accountId, ids[1]!, parked))).toMatchObject({
            _tag: "OidcError",
            code: "invalid_request",
            description: "Unknown profile",
          });
          expect(h.apps()).toEqual([]);
          expect(h.codes()).toEqual([]);

          yield* h.codeAs(accountId, ids[0]!, cire);
          expect(h.codes()).toEqual([ids[0]]);
        }).pipe(Effect.provide(h.layer));
      },
    );

    it.live("another profile's row, put in by hand, gets no code and spends none", () => {
      const h = harness(cire);
      return Effect.gen(function* () {
        const { accountId, ids } = yield* h.account("pch", 3);
        h.hold(ids[1]!, cire.key);

        expect(yield* h.authorize(accountId, cire)).toMatchObject(CODE);
        expect(h.codes()).toEqual([ids[0]]);

        const code = yield* h.codeAs(accountId, ids[0]!, cire);
        h.sqlite.run("UPDATE oauth_authorization_codes SET profile_id = ?", [ids[1]!]);
        expect(yield* Effect.flip(h.exchange(cire, code))).toMatchObject({
          code: "invalid_grant",
          description: "The authorization behind this code has been revoked",
        });
      }).pipe(Effect.provide(h.layer));
    });
  });
}

describe("turning an app off", () => {
  it.live("ends one profile's row and unspent code, and leaves the other profile's", () => {
    const h = harness(FIRST);
    return Effect.gen(function* () {
      const { accountId, ids } = yield* h.account("prv", 2);
      const kept = yield* h.codeAs(accountId, ids[0]!, FIRST);
      yield* h.codeAs(accountId, ids[1]!, FIRST);

      expect(yield* h.oidc.disableApp(accountId, FIRST.clientId, ids[1]!)).toEqual({
        revoked: true,
      });

      expect(h.apps()).toEqual([
        { profileId: ids[0], app: "pulse", scope: "openid", on: true },
        { profileId: ids[1], app: "pulse", scope: "openid", on: false },
      ]);
      expect(h.codes()).toEqual([ids[0]]);
      expect((yield* h.exchange(FIRST, kept)).isFirstParty).toBe(true);
      expect(yield* h.oidc.disableApp(accountId, FIRST.clientId, ids[1]!)).toEqual({
        revoked: false,
      });
    }).pipe(Effect.provide(h.layer));
  });

  it.live("answers another account's profile as one with the app off, and changes nothing", () => {
    const h = harness(THIRD);
    return Effect.gen(function* () {
      const mine = yield* h.account("prm", 1);
      const theirs = yield* h.account("prt", 1);
      yield* h.codeAs(theirs.accountId, theirs.ids[0]!, THIRD);
      const before = h.apps();

      expect(yield* h.oidc.disableApp(mine.accountId, THIRD.clientId, theirs.ids[0]!)).toEqual({
        revoked: false,
      });

      expect(h.apps()).toEqual(before);
      expect(h.codes()).toEqual([theirs.ids[0]]);
    }).pipe(Effect.provide(h.layer));
  });

  it.live(
    "works for a client that is disabled or gone, and never for a first-party key as its id",
    () => {
      const h = harness(FIRST, THIRD);
      return Effect.gen(function* () {
        const { accountId, ids } = yield* h.account("prd", 1);
        h.hold(ids[0]!, "pulse");
        h.hold(ids[0]!, "cid_gone");
        h.sqlite.run("UPDATE oauth_clients SET disabled_at = 5");

        expect(yield* h.oidc.disableApp(accountId, "pulse", ids[0]!)).toEqual({ revoked: false });
        for (const clientId of [FIRST.clientId, "cid_gone"]) {
          expect(yield* h.oidc.disableApp(accountId, clientId, ids[0]!)).toEqual({ revoked: true });
        }
      }).pipe(Effect.provide(h.layer));
    },
  );
});

describe("turning an app off beside other rows", () => {
  it.live("leaves another app's row and unspent code for the same profile", () => {
    const h = harness(FIRST, THIRD);
    return Effect.gen(function* () {
      const { accountId, ids } = yield* h.account("pro", 1);
      yield* h.codeAs(accountId, ids[0]!, FIRST);
      const kept = yield* h.codeAs(accountId, ids[0]!, THIRD);

      expect(yield* h.oidc.disableApp(accountId, FIRST.clientId, ids[0]!)).toEqual({
        revoked: true,
      });

      expect(h.apps()).toEqual([
        { profileId: ids[0], app: "cid_third", scope: "openid", on: true },
        { profileId: ids[0], app: "pulse", scope: "openid", on: false },
      ]);
      expect(h.codes()).toEqual([ids[0]]);
      expect((yield* h.exchange(THIRD, kept)).isFirstParty).toBe(false);
    }).pipe(Effect.provide(h.layer));
  });

  for (const [title, keys] of [
    ["the row its client id keys, from before the client named an app", ["cid_portal"]],
    ["the row under each of the client's two keys", ["cid_portal", "cire"]],
  ] as const) {
    it.live(`turns off ${title}`, () => {
      const h = harness(CIRE_BY_ID);
      return Effect.gen(function* () {
        const { accountId, ids } = yield* h.account("prk", 1);
        for (const key of keys) h.hold(ids[0]!, key);
        h.sqlite.run("UPDATE oauth_clients SET app = 'cire'");

        expect(yield* h.oidc.disableApp(accountId, CIRE_BY_ID.clientId, ids[0]!)).toEqual({
          revoked: true,
        });

        expect(h.apps()).toEqual(
          keys.map((app) => ({ profileId: ids[0], app, scope: "openid", on: false })),
        );
        expect(yield* h.oidc.listProfileApps(accountId)).toEqual([]);
        expect(yield* h.oidc.disableApp(accountId, CIRE_BY_ID.clientId, ids[0]!)).toEqual({
          revoked: false,
        });
      }).pipe(Effect.provide(h.layer));
    });
  }
});

describe("the list of apps that are on", () => {
  it.live(
    "holds one entry per profile, oldest first, and none that is off or another account's",
    () => {
      const h = harness(FIRST, THIRD);
      return Effect.gen(function* () {
        const { accountId, ids } = yield* h.account("pls", 3);
        const other = yield* h.account("plo", 1);
        h.hold(ids[1]!, "pulse", { enabledAt: 30, scope: null });
        h.hold(ids[0]!, "pulse", { enabledAt: 20 });
        h.hold(ids[2]!, "pulse", { enabledAt: 10, disabledAt: 15 });
        h.hold(ids[0]!, "cid_third", { enabledAt: 40, scope: "openid email" });
        h.hold(other.ids[0]!, "pulse", { enabledAt: 5 });

        expect(yield* h.oidc.listProfileApps(accountId)).toEqual([
          {
            clientId: "cid_first",
            clientName: "App pulse",
            logoUrl: null,
            profileId: ids[0],
            scope: "openid",
            grantedAt: 20,
            manageDataUrl: null,
          },
          {
            clientId: "cid_first",
            clientName: "App pulse",
            logoUrl: null,
            profileId: ids[1],
            scope: "",
            grantedAt: 30,
            manageDataUrl: null,
          },
          {
            clientId: "cid_third",
            clientName: "App cid_third",
            logoUrl: null,
            profileId: ids[0],
            scope: "openid email",
            grantedAt: 40,
            manageDataUrl: null,
          },
        ]);
      }).pipe(Effect.provide(h.layer));
    },
  );

  it.live(
    "leaves out our own app with no client, and shows a client that is gone with no name",
    () => {
      const h = harness();
      return Effect.gen(function* () {
        const { accountId, ids } = yield* h.account("plz", 1);
        for (const app of ["pulse", "zap", "cire"]) h.hold(ids[0]!, app, { scope: null });
        h.hold(ids[0]!, "cid_gone");

        const list = yield* h.oidc.listProfileApps(accountId);

        expect(list.map(({ clientId, clientName }) => ({ clientId, clientName }))).toEqual([
          { clientId: "cid_gone", clientName: null },
        ]);
      }).pipe(Effect.provide(h.layer));
    },
  );
});

describe("the old consents decide nothing", () => {
  it.live("a live one with no row turns nothing on, and a revoked one leaves a row on", () => {
    const h = harness(FIRST, THIRD);
    return Effect.gen(function* () {
      const { accountId, ids } = yield* h.account("pol", 2);
      h.consent(accountId, ids[0]!, THIRD.clientId);
      h.consent(accountId, ids[1]!, FIRST.clientId, 100);
      h.hold(ids[1]!, "pulse", { enabledAt: 50 });

      expect(yield* h.authorize(accountId, THIRD)).toMatchObject(interaction("consent"));
      expect(yield* h.authorize(accountId, FIRST)).toMatchObject(CODE);

      expect(h.codes()).toEqual([ids[1]]);
      expect((yield* h.oidc.listProfileApps(accountId)).map((entry) => entry.clientId)).toEqual([
        FIRST.clientId,
      ]);
    }).pipe(Effect.provide(h.layer));
  });

  it.live("turning an app on and off leaves them as they were", () => {
    const h = harness(THIRD);
    return Effect.gen(function* () {
      const { accountId, ids } = yield* h.account("pok", 2);
      h.consent(accountId, ids[1]!, THIRD.clientId, 100);
      const before = h.consents();

      yield* h.codeAs(accountId, ids[0]!, THIRD);
      yield* h.codeAs(accountId, ids[1]!, THIRD);
      yield* h.oidc.disableApp(accountId, THIRD.clientId, ids[0]!);

      expect(h.consents()).toEqual(before);
    }).pipe(Effect.provide(h.layer));
  });
});

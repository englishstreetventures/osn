import { it, expect, describe } from "@effect/vitest";
import { Db } from "@osn/db/service";
import { Effect, Fiber, Layer } from "effect";
import { beforeAll } from "vitest";

import { createAuthService } from "../../../src/services/auth";
import { createAuthContext } from "../../../src/services/auth/context";
import { createOidcModule } from "../../../src/services/auth/oidc";
import { createProfilesModule } from "../../../src/services/auth/profiles";
import { createProfileService } from "../../../src/services/profile";
import { makeTestAuthConfig } from "../../helpers/auth-config";
import { createTestLayerWithSqlite } from "../../helpers/db";
import { holdQueries } from "../../helpers/held-query";

const CLIENT_ID = "cid_linked";
const REDIRECT_URI = "https://rp.example/cb";
const CODE_INSERT = /^insert into "oauth_authorization_codes"/;
const APP_INSERT = /^insert into "profile_apps"/;
const APP_UPDATE = /^update "profile_apps"/;

let auth: ReturnType<typeof createAuthService>;
let oidc: ReturnType<typeof createOidcModule>;
let profiles: ReturnType<typeof createProfileService>;

beforeAll(async () => {
  const config = await makeTestAuthConfig();
  auth = createAuthService(config);
  oidc = createOidcModule(createAuthContext(config), createProfilesModule());
  profiles = createProfileService(auth, { aiExpected: false, supportExpected: false });
});

function harness(firstParty: boolean) {
  const { db, sqlite, email } = createTestLayerWithSqlite();
  sqlite.run(
    `INSERT INTO oauth_clients
       (id, client_id, name, logo_url, redirect_uris, client_secret_hash,
        sector_identifier, allowed_scopes, is_first_party, created_at, disabled_at)
     VALUES (?, ?, 'Linked RP', NULL, ?, NULL, 'rp.example', 'openid profile email', ?, 0, NULL)`,
    [`oc_${CLIENT_ID}`, CLIENT_ID, JSON.stringify([REDIRECT_URI]), firstParty ? 1 : 0],
  );
  const queries = holdQueries(db);
  const named = (table: "profile_apps" | "oauth_authorization_codes") =>
    sqlite
      .query<{ profile: string }, []>(`SELECT profile_id AS profile FROM ${table}`)
      .all()
      .map((row) => row.profile);
  return {
    sqlite,
    layer: Layer.merge(Layer.succeed(Db, { db: queries.db }), email.layer),
    hold: queries.hold,
    named,
  };
}

const unlinkedAccount = (handle: string) =>
  Effect.gen(function* () {
    const main = yield* auth.registerProfile(`${handle}@example.com`, handle);
    const second = yield* profiles.createProfile(main.accountId, `${handle}_two`);
    const third = yield* profiles.createProfile(main.accountId, `${handle}_three`);
    return { accountId: main.accountId, main, second, third };
  });

const account = (handle: string) =>
  Effect.tap(unlinkedAccount(handle), ({ second }) =>
    oidc.enableApp({ appKey: CLIENT_ID }, second.id, "openid"),
  );

const authorize = (accountId: string, prompt: string | null = null, scope = "openid") =>
  Effect.gen(function* () {
    const validated = yield* oidc.validateAuthorizeRequest({
      clientId: CLIENT_ID,
      redirectUri: REDIRECT_URI,
      responseType: "code",
      scope,
      state: "s",
      nonce: "n",
      codeChallenge: "c".repeat(43),
      codeChallengeMethod: "S256",
      prompt,
      maxAge: null,
    });
    if (validated.kind === "error") throw new Error(validated.description);
    const session = { accountId, authTime: 1 };
    return yield* oidc.prepareAuthorization(validated.request, validated.prompts, session);
  });

describe("/authorize for a linked profile that is deleted before its code is written", () => {
  it.live("a first-party app is sent to the chooser when two profiles are left with it off", () => {
    const h = harness(true);
    return Effect.gen(function* () {
      const { accountId, second } = yield* account("lpg1");
      const code = h.hold(CODE_INSERT);
      const authorizing = yield* Effect.forkChild(authorize(accountId));
      yield* Effect.promise(() => code.reached);
      yield* profiles.deleteProfile(accountId, second.id);
      code.release();

      expect(yield* Fiber.join(authorizing)).toMatchObject({
        kind: "interaction",
        reason: "select_account",
      });
      expect(h.named("oauth_authorization_codes")).toEqual([]);
      expect(h.named("profile_apps")).toEqual([]);
    }).pipe(Effect.provide(h.layer));
  });

  it.live(
    "a third-party app is sent back to the consent screen, or told consent is required",
    () => {
      const h = harness(false);
      return Effect.gen(function* () {
        const loud = yield* account("lpg2");
        const quiet = yield* account("lpg3");
        for (const [who, prompt, expected] of [
          [loud, null, { kind: "interaction", reason: "consent" }],
          [quiet, "none", { kind: "error", code: "consent_required" }],
        ] as const) {
          const code = h.hold(CODE_INSERT);
          const authorizing = yield* Effect.forkChild(authorize(who.accountId, prompt));
          yield* Effect.promise(() => code.reached);
          yield* profiles.deleteProfile(who.accountId, who.second.id);
          code.release();

          expect(yield* Fiber.join(authorizing)).toMatchObject(expected);
        }
        expect(h.named("oauth_authorization_codes")).toEqual([]);
        expect(h.named("profile_apps")).toEqual([]);
      }).pipe(Effect.provide(h.layer));
    },
  );

  it.live("a profile that signed in to the app meanwhile gets the code", () => {
    const h = harness(false);
    return Effect.gen(function* () {
      const { accountId, second, third } = yield* account("lpg4");
      const code = h.hold(CODE_INSERT);
      const authorizing = yield* Effect.forkChild(authorize(accountId));
      yield* Effect.promise(() => code.reached);
      yield* profiles.deleteProfile(accountId, second.id);
      yield* oidc.enableApp({ appKey: CLIENT_ID }, third.id, "openid");
      code.release();

      expect(yield* Fiber.join(authorizing)).toMatchObject({ kind: "code" });
      expect(h.named("oauth_authorization_codes")).toEqual([third.id]);
    }).pipe(Effect.provide(h.layer));
  });

  it.live("an account whose deletion has begun by then gets no code", () => {
    const h = harness(true);
    return Effect.gen(function* () {
      const loud = yield* account("lpg5");
      const quiet = yield* account("lpg6");
      for (const [who, prompt, expected] of [
        [loud, null, { kind: "interaction", reason: "consent" }],
        [quiet, "none", { kind: "error", code: "login_required", description: "No session" }],
      ] as const) {
        const code = h.hold(CODE_INSERT);
        const authorizing = yield* Effect.forkChild(authorize(who.accountId, prompt));
        yield* Effect.promise(() => code.reached);
        yield* profiles.deleteProfile(who.accountId, who.second.id);
        h.sqlite.run("UPDATE accounts SET deleted_at = 1 WHERE id = ?", [who.accountId]);
        code.release();

        expect(yield* Fiber.join(authorizing)).toMatchObject(expected);
      }
      expect(h.named("oauth_authorization_codes")).toEqual([]);
    }).pipe(Effect.provide(h.layer));
  });

  it.live("a code refused for any other reason is not tried again", () => {
    const h = harness(true);
    return Effect.gen(function* () {
      const { accountId, second } = yield* account("lpg7");
      h.sqlite.run(
        `CREATE TRIGGER refuse_code BEFORE INSERT ON oauth_authorization_codes
         BEGIN SELECT RAISE(ABORT, 'refused by test'); END;`,
      );

      const error = yield* Effect.flip(authorize(accountId));

      expect(error).toMatchObject({ _tag: "DatabaseError" });
      expect(h.named("profile_apps")).toEqual([second.id]);
    }).pipe(Effect.provide(h.layer));
  });

  it.live("the account is read once more, and no further", () => {
    const h = harness(false);
    return Effect.gen(function* () {
      const { accountId, second, third } = yield* account("lpg8");
      const code = h.hold(CODE_INSERT);
      const authorizing = yield* Effect.forkChild(Effect.flip(authorize(accountId)));
      yield* Effect.promise(() => code.reached);
      yield* profiles.deleteProfile(accountId, second.id);
      yield* oidc.enableApp({ appKey: CLIENT_ID }, third.id, "openid");
      const again = h.hold(CODE_INSERT);
      code.release();
      yield* Effect.promise(() => again.reached);
      yield* profiles.deleteProfile(accountId, third.id);
      again.release();

      expect(yield* Fiber.join(authorizing)).toMatchObject({ _tag: "DatabaseError" });
      expect(h.named("oauth_authorization_codes")).toEqual([]);
    }).pipe(Effect.provide(h.layer));
  });
});

describe("a profile deleted while an app signs in", () => {
  for (const [write, held, scope, handle] of [
    ["app", APP_UPDATE, "openid email", "fpg1"],
    ["code", CODE_INSERT, "openid", "fpg2"],
  ] as const) {
    it.live(`before its ${write} is written, a first-party app gets the one profile left`, () => {
      const h = harness(true);
      return Effect.gen(function* () {
        const main = yield* auth.registerProfile(`${handle}@example.com`, handle);
        const { accountId } = main;
        const second = yield* profiles.createProfile(accountId, `${handle}_two`);
        yield* oidc.enableApp({ appKey: CLIENT_ID }, main.id, "openid");
        const insert = h.hold(held);
        const authorizing = yield* Effect.forkChild(authorize(accountId, null, scope));
        yield* Effect.promise(() => insert.reached);
        yield* profiles.deleteProfile(accountId, main.id);
        insert.release();

        expect(yield* Fiber.join(authorizing)).toMatchObject({ kind: "code" });
        expect(h.named("oauth_authorization_codes")).toEqual([second.id]);
        expect(h.named("profile_apps")).toEqual([second.id]);
      }).pipe(Effect.provide(h.layer));
    });
  }

  for (const [write, held, handle] of [
    ["app", APP_INSERT, "dpg1"],
    ["code", CODE_INSERT, "dpg2"],
  ] as const) {
    it.live(`before its ${write} is written, a decision for it is refused as unknown`, () => {
      const h = harness(false);
      return Effect.gen(function* () {
        const { accountId, second } = yield* unlinkedAccount(handle);
        const parked = yield* authorize(accountId);
        if (parked.kind !== "interaction") throw new Error(parked.kind);
        const insert = h.hold(held);
        const deciding = yield* Effect.forkChild(
          Effect.flip(
            oidc.completeAuthorization({
              requestId: parked.requestId,
              bindingSecret: parked.bindingSecret,
              accountId,
              profileId: second.id,
              approved: true,
              authTime: 1,
            }),
          ),
        );
        yield* Effect.promise(() => insert.reached);
        yield* profiles.deleteProfile(accountId, second.id);
        insert.release();

        expect(yield* Fiber.join(deciding)).toMatchObject({
          _tag: "OidcError",
          code: "invalid_request",
          description: "Unknown profile",
        });
        expect(h.named("oauth_authorization_codes")).toEqual([]);
        expect(h.named("profile_apps")).toEqual([]);
      }).pipe(Effect.provide(h.layer));
    });
  }

  it.live("a decision that fails for any other reason is not called an unknown profile", () => {
    const h = harness(false);
    return Effect.gen(function* () {
      const { accountId, second } = yield* unlinkedAccount("dpg3");
      const parked = yield* authorize(accountId);
      if (parked.kind !== "interaction") throw new Error(parked.kind);
      h.sqlite.run(
        `CREATE TRIGGER refuse_code BEFORE INSERT ON oauth_authorization_codes
         BEGIN SELECT RAISE(ABORT, 'refused by test'); END;`,
      );

      const error = yield* Effect.flip(
        oidc.completeAuthorization({
          requestId: parked.requestId,
          bindingSecret: parked.bindingSecret,
          accountId,
          profileId: second.id,
          approved: true,
          authTime: 1,
        }),
      );

      expect(error).toMatchObject({ _tag: "DatabaseError" });
    }).pipe(Effect.provide(h.layer));
  });
});

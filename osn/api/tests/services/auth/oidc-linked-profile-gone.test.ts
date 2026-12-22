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

let auth: ReturnType<typeof createAuthService>;
let oidc: ReturnType<typeof createOidcModule>;
let profiles: ReturnType<typeof createProfileService>;

beforeAll(async () => {
  const config = await makeTestAuthConfig();
  auth = createAuthService(config);
  oidc = createOidcModule(createAuthContext(config), createProfilesModule());
  profiles = createProfileService(auth);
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
  const named = (table: "oauth_consents" | "oauth_authorization_codes") =>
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

const account = (handle: string) =>
  Effect.gen(function* () {
    const main = yield* auth.registerProfile(`${handle}@example.com`, handle);
    const second = yield* profiles.createProfile(main.accountId, `${handle}_two`);
    const third = yield* profiles.createProfile(main.accountId, `${handle}_three`);
    yield* oidc.recordConsent(main.accountId, CLIENT_ID, second.id, "openid");
    return { accountId: main.accountId, main, second, third };
  });

const authorize = (accountId: string, prompt: string | null = null) =>
  Effect.gen(function* () {
    const validated = yield* oidc.validateAuthorizeRequest({
      clientId: CLIENT_ID,
      redirectUri: REDIRECT_URI,
      responseType: "code",
      scope: "openid",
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
  it.live("a first-party app gets a code for the main profile, with a consent behind it", () => {
    const h = harness(true);
    return Effect.gen(function* () {
      const { accountId, main, second } = yield* account("lpg1");
      const code = h.hold(CODE_INSERT);
      const authorizing = yield* Effect.forkChild(authorize(accountId));
      yield* Effect.promise(() => code.reached);
      yield* profiles.deleteProfile(accountId, second.id);
      code.release();

      expect(yield* Fiber.join(authorizing)).toMatchObject({ kind: "code" });
      expect(h.named("oauth_authorization_codes")).toEqual([main.id]);
      expect(h.named("oauth_consents")).toEqual([main.id]);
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
        expect(h.named("oauth_consents")).toEqual([]);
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
      yield* oidc.recordConsent(accountId, CLIENT_ID, third.id, "openid");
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
      expect(h.named("oauth_consents")).toEqual([second.id]);
    }).pipe(Effect.provide(h.layer));
  });
});

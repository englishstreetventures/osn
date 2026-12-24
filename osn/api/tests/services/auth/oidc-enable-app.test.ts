import { it, expect, describe } from "@effect/vitest";
import { Db } from "@osn/db/service";
import { Effect, Fiber, Layer } from "effect";
import { beforeAll } from "vitest";

import { createAuthService } from "../../../src/services/auth";
import { createAuthContext } from "../../../src/services/auth/context";
import { createOidcModule } from "../../../src/services/auth/oidc";
import { createProfilesModule } from "../../../src/services/auth/profiles";
import { makeTestAuthConfig } from "../../helpers/auth-config";
import { createTestLayerWithSqlite } from "../../helpers/db";
import { holdQueries } from "../../helpers/held-query";

const CLIENT_ID = "cid_consent";
const CLIENT = { appKey: CLIENT_ID };

let auth: ReturnType<typeof createAuthService>;
let oidc: ReturnType<typeof createOidcModule>;

beforeAll(async () => {
  const config = await makeTestAuthConfig();
  auth = createAuthService(config);
  oidc = createOidcModule(createAuthContext(config), createProfilesModule());
});

function harness() {
  const { db, sqlite, email } = createTestLayerWithSqlite();
  sqlite.run(
    `INSERT INTO oauth_clients
       (id, client_id, name, logo_url, redirect_uris, client_secret_hash,
        sector_identifier, allowed_scopes, is_first_party, created_at, disabled_at)
     VALUES (?, ?, 'Consent RP', NULL, ?, NULL, 'rp.example', 'openid profile email', 0, ?, NULL)`,
    [`oc_${CLIENT_ID}`, CLIENT_ID, JSON.stringify(["https://rp.example/cb"]), 0],
  );
  const queries = holdQueries(db);
  return {
    layer: Layer.merge(Layer.succeed(Db, { db: queries.db }), email.layer),
    hold: queries.hold,
    sqlite,
    held: (profileId: string) => {
      const row = sqlite
        .query("SELECT scope, disabled_at AS disabledAt FROM profile_apps WHERE profile_id = ?")
        .get(profileId) as { scope: string; disabledAt: number | null } | null;
      return row && { scope: row.scope.split(" ").toSorted(), disabledAt: row.disabledAt };
    },
  };
}

const MERGE = /^update "profile_apps" set "scope"/;

const linked = (handle: string, scope: string) =>
  Effect.gen(function* () {
    const profile = yield* auth.registerProfile(`${handle}@example.com`, handle);
    yield* oidc.enableApp(CLIENT, profile.id, scope);
    return profile;
  });

const reachedSoon = (reached: Promise<void>) =>
  Effect.promise(() =>
    Promise.race([
      reached.then(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 1_000)),
    ]),
  );

describe("enableApp: a re-approval and a change that lands before its write", () => {
  it.live("a revoke in between: the withdrawn scope stays withdrawn", () => {
    const h = harness();
    return Effect.gen(function* () {
      const profile = yield* linked("occ1", "openid profile");

      const merge = h.hold(MERGE);
      const approval = yield* Effect.forkChild(oidc.enableApp(CLIENT, profile.id, "openid email"));
      yield* Effect.promise(() => merge.reached);
      yield* oidc.disableApp(profile.accountId, CLIENT_ID, profile.id);
      merge.release();

      expect(yield* Fiber.join(approval)).toBe(true);
      expect(h.held(profile.id)).toEqual({ scope: ["email", "openid"], disabledAt: null });
    }).pipe(Effect.provide(h.layer));
  });

  it.live("a widen in between: both approvals' scopes stand", () => {
    const h = harness();
    return Effect.gen(function* () {
      const profile = yield* linked("occ2", "openid");

      const merge = h.hold(MERGE);
      const approval = yield* Effect.forkChild(oidc.enableApp(CLIENT, profile.id, "openid email"));
      yield* Effect.promise(() => merge.reached);
      yield* oidc.enableApp(CLIENT, profile.id, "openid profile");
      merge.release();

      expect(yield* Fiber.join(approval)).toBe(false);
      expect(h.held(profile.id)).toEqual({
        scope: ["email", "openid", "profile"],
        disabledAt: null,
      });
    }).pipe(Effect.provide(h.layer));
  });

  it.live("a change before each of two writes: the request fails and writes nothing", () => {
    const h = harness();
    return Effect.gen(function* () {
      const profile = yield* linked("occ3", "openid profile");

      const first = h.hold(MERGE);
      const approval = yield* Effect.forkChild(
        Effect.result(oidc.enableApp(CLIENT, profile.id, "openid email")),
      );
      yield* Effect.promise(() => first.reached);
      yield* oidc.disableApp(profile.accountId, CLIENT_ID, profile.id);
      const second = h.hold(MERGE);
      first.release();

      expect(yield* reachedSoon(second.reached)).toBe(true);
      yield* oidc.enableApp(CLIENT, profile.id, "openid profile");
      second.release();

      const outcome = yield* Fiber.join(approval);
      expect(outcome._tag).toBe("Failure");
      if (outcome._tag === "Failure") expect(outcome.failure._tag).toBe("DatabaseError");
      expect(h.held(profile.id)).toEqual({
        scope: ["openid", "profile"],
        disabledAt: null,
      });
    }).pipe(Effect.provide(h.layer));
  });

  it.live("the row goes in between: it is written again, as a new link", () => {
    const h = harness();
    return Effect.gen(function* () {
      const profile = yield* linked("occ4", "openid profile");

      const merge = h.hold(MERGE);
      const approval = yield* Effect.forkChild(oidc.enableApp(CLIENT, profile.id, "openid email"));
      yield* Effect.promise(() => merge.reached);
      h.sqlite.run("DELETE FROM profile_apps WHERE profile_id = ?", [profile.id]);
      merge.release();

      expect(yield* Fiber.join(approval)).toBe(true);
      expect(h.held(profile.id)).toEqual({ scope: ["email", "openid"], disabledAt: null });
    }).pipe(Effect.provide(h.layer));
  });
});

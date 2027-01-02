import { it, expect, describe } from "@effect/vitest";
import { Db } from "@osn/db/service";
import { Effect, Fiber, Layer } from "effect";
import { beforeAll } from "vitest";

import { createAuthService } from "../../src/services/auth";
import { createProfileService } from "../../src/services/profile";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { createTestLayerWithSqlite } from "../helpers/db";
import { holdQueries } from "../helpers/held-query";

const USERS_INSERT = /^insert into "users"/;

let auth: ReturnType<typeof createAuthService>;
let profiles: ReturnType<typeof createProfileService>;

beforeAll(async () => {
  auth = createAuthService(await makeTestAuthConfig());
  profiles = createProfileService(auth, { aiExpected: false, supportExpected: false });
});

function harness() {
  const { db, sqlite, email } = createTestLayerWithSqlite();
  const queries = holdQueries(db);
  return {
    sqlite,
    hold: queries.hold,
    layer: Layer.merge(Layer.succeed(Db, { db: queries.db }), email.layer),
    handles: (accountId: string) =>
      sqlite
        .query<{ handle: string }, [string]>(
          "SELECT handle FROM users WHERE account_id = ? ORDER BY created_at, id",
        )
        .all(accountId)
        .map((row) => row.handle),
  };
}

describe("createProfile at the account's profile cap", () => {
  it.live("of two creates sent together at one below the cap, one is refused", () => {
    const h = harness();
    return Effect.gen(function* () {
      const { accountId } = yield* auth.registerProfile("cap@example.com", "cap");
      h.sqlite.run("UPDATE accounts SET max_profiles = 2 WHERE id = ?", [accountId]);
      const [first, second] = [h.hold(USERS_INSERT), h.hold(USERS_INSERT)];

      const creates = yield* Effect.forkChild(
        Effect.all(
          ["cap_one", "cap_two"].map((handle) =>
            Effect.result(profiles.createProfile(accountId, handle)),
          ),
          { concurrency: "unbounded" },
        ),
      );
      yield* Effect.promise(() => Promise.all([first.reached, second.reached]));
      first.release();
      second.release();

      const results = yield* Fiber.join(creates);
      const made = results.flatMap((r) => (r._tag === "Success" ? [r.success.handle] : []));
      const refused = results.flatMap((r) => (r._tag === "Failure" ? [r.failure._tag] : []));
      expect(made).toHaveLength(1);
      expect(refused).toEqual(["ProfileLimitError"]);
      expect(h.handles(accountId)).toEqual(["cap", ...made]);
    }).pipe(Effect.provide(h.layer));
  });
});

describe("createProfile on an account whose profiles are dated ahead of the clock", () => {
  it.effect("gives the new profile one date for its creation and its last change", () => {
    const h = harness();
    return Effect.gen(function* () {
      const main = yield* auth.registerProfile("ahead@example.com", "ahead");
      const ahead = 4_000_000_000;
      h.sqlite.run("UPDATE users SET created_at = ? WHERE id = ?", [ahead, main.id]);

      const made = yield* profiles.createProfile(main.accountId, "ahead_two");

      expect(
        h.sqlite.query("SELECT created_at, updated_at FROM users WHERE id = ?").get(made.id),
      ).toEqual({ created_at: ahead + 1, updated_at: ahead + 1 });
    }).pipe(Effect.provide(h.layer));
  });
});

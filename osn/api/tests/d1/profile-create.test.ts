import { afterAll, beforeAll, expect, it, setDefaultTimeout } from "bun:test";

import type { D1Database as DrizzleD1 } from "@cloudflare/workers-types";
import { accounts, users } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { createSchemaSql } from "@osn/db/testing";
import { createD1Db } from "@shared/db-utils";
import { Effect, Layer } from "effect";
import { Miniflare } from "miniflare";

import { fromEpochSeconds, now, toDbDate, toEpochSeconds } from "../../src/lib/clock";
import { createAuthService } from "../../src/services/auth";
import { createProfileService } from "../../src/services/profile";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { holdQueries } from "../helpers/held-query";

setDefaultTimeout(30_000);

const USERS_INSERT = /^insert into "users"/;

let mf: Miniflare;
let d1: DrizzleD1;
let db: ReturnType<typeof createD1Db>;
let hold: ReturnType<typeof holdQueries>["hold"];
let layer: Layer.Layer<Db>;
let profiles: ReturnType<typeof createProfileService>;

const run = <A, E>(eff: Effect.Effect<A, E, Db>): Promise<A> =>
  Effect.runPromise(eff.pipe(Effect.provide(layer)));

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } };",
    d1Databases: { DB: ":memory:" },
  });
  d1 = (await mf.getD1Database("DB")) as unknown as DrizzleD1;
  for (const stmt of createSchemaSql()) {
    // oxlint-disable-next-line no-await-in-loop -- in order
    await d1.prepare(stmt).run();
  }
  db = createD1Db(d1);
  const held = holdQueries(db);
  hold = held.hold;
  layer = Layer.succeed(Db, { db: held.db });
  profiles = createProfileService(createAuthService(await makeTestAuthConfig()), {
    aiExpected: false,
    supportExpected: false,
  });
});

afterAll(async () => {
  await mf?.dispose();
});

async function account(name: string, maxProfiles: number, mainMadeAt: number) {
  const accountId = `acc_${name}`;
  const at = toDbDate(fromEpochSeconds(mainMadeAt));
  await db.insert(accounts).values({
    id: accountId,
    email: `${name}@example.com`,
    passkeyUserId: crypto.randomUUID(),
    maxProfiles,
    createdAt: at,
    updatedAt: at,
  });
  await db.insert(users).values({
    id: `usr_${name}`,
    accountId,
    handle: name,
    displayName: null,
    avatarUrl: null,
    isDefault: true,
    createdAt: at,
    updatedAt: at,
  });
  return accountId;
}

const rows = async (accountId: string) =>
  (
    await d1
      .prepare(
        `SELECT handle, created_at, updated_at, typeof(created_at) AS type
         FROM users WHERE account_id = ? ORDER BY created_at, id`,
      )
      .bind(accountId)
      .all<{ handle: string; created_at: number; updated_at: number; type: string }>()
  ).results;

it("of two creates sent together at one below the cap, one is refused, on D1", async () => {
  const accountId = await account("d1cap", 2, 1);
  const [first, second] = [hold(USERS_INSERT), hold(USERS_INSERT)];

  const creates = Promise.all(
    ["d1cap_one", "d1cap_two"].map((handle) =>
      run(Effect.result(profiles.createProfile(accountId, handle))),
    ),
  );
  await Promise.all([first.reached, second.reached]);
  first.release();
  second.release();

  const results = await creates;
  const made = results.flatMap((r) => (r._tag === "Success" ? [r.success.handle] : []));
  const refused = results.flatMap((r) => (r._tag === "Failure" ? [r.failure._tag] : []));
  expect(made).toHaveLength(1);
  expect(refused).toEqual(["ProfileLimitError"]);
  expect((await rows(accountId)).map((row) => row.handle)).toEqual(["d1cap", ...made]);
});

it("dates each new profile a second after an account's newest that is ahead of the clock, on D1", async () => {
  const ahead = 4_000_000_000;
  const accountId = await account("d1ahead", 5, ahead);

  await run(profiles.createProfile(accountId, "d1ahead_two"));
  await run(profiles.createProfile(accountId, "d1ahead_three"));

  expect(await rows(accountId)).toEqual(
    ["d1ahead", "d1ahead_two", "d1ahead_three"].map((handle, i) => ({
      handle,
      created_at: ahead + i,
      updated_at: ahead + i,
      type: "integer",
    })),
  );
});

it("dates a new profile by the clock when that is later than the account's others, on D1", async () => {
  const accountId = await account("d1clock", 5, 1);
  const before = toEpochSeconds(now());

  await run(profiles.createProfile(accountId, "d1clock_two"));

  const made = (await rows(accountId))[1]!;
  expect(made.created_at).toBeGreaterThanOrEqual(before);
  expect(made.created_at).toBeLessThanOrEqual(toEpochSeconds(now()));
  expect(made.updated_at).toBe(made.created_at);
});

import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from "bun:test";

import type { D1Database as DrizzleD1 } from "@cloudflare/workers-types";
import { accounts, oauthAuthorizationCodes, oauthConsents, users } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { createSchemaSql } from "@osn/db/testing";
import { createD1Db } from "@shared/db-utils";
import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { Miniflare } from "miniflare";

import { fromEpochSeconds, toDbDate } from "../../src/lib/clock";
import { createAuthService } from "../../src/services/auth";
import { createProfileService } from "../../src/services/profile";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { holdQueries } from "../helpers/held-query";

setDefaultTimeout(30_000);

let mf: Miniflare;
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
  const d1 = (await mf.getD1Database("DB")) as unknown as DrizzleD1;
  for (const stmt of createSchemaSql()) {
    await d1.prepare(stmt).run();
  }
  db = createD1Db(d1);
  const held = holdQueries(db);
  hold = held.hold;
  layer = Layer.succeed(Db, { db: held.db });
  profiles = createProfileService(createAuthService(await makeTestAuthConfig()), {
    aiExpected: false,
  });
});

afterAll(async () => {
  await mf?.dispose();
});

const newId = (prefix: string) => `${prefix}${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;

async function account(...handles: string[]) {
  const accountId = newId("acc_");
  await db.insert(accounts).values({
    id: accountId,
    email: `${handles[0]}@example.com`,
    passkeyUserId: crypto.randomUUID(),
    createdAt: toDbDate(fromEpochSeconds(1)),
    updatedAt: toDbDate(fromEpochSeconds(1)),
  });
  const ids: string[] = [];
  for (const [i, handle] of handles.entries()) {
    const id = newId("usr_");
    await db.insert(users).values({
      id,
      accountId,
      handle,
      displayName: null,
      avatarUrl: null,
      isDefault: i === 0,
      createdAt: toDbDate(fromEpochSeconds(i + 1)),
      updatedAt: toDbDate(fromEpochSeconds(i + 1)),
    });
    ids.push(id);
  }
  return { accountId, ids };
}

async function defaults(accountId: string) {
  const rows = await db
    .select({ id: users.id, isDefault: users.isDefault })
    .from(users)
    .where(eq(users.accountId, accountId));
  return Object.fromEntries(rows.map((r) => [r.id, r.isDefault]));
}

describe("deleteProfile against another request on D1", () => {
  it("two deletes of an account's last two profiles leave one, still the default", async () => {
    const { accountId, ids } = await account("d1pair_main", "d1pair_alt");
    const [main, alt] = ids as [string, string];

    const batch = hold(/^delete from "connections"/);
    const first = run(Effect.result(profiles.deleteProfile(accountId, main)));
    await batch.reached;
    expect(await run(profiles.deleteProfile(accountId, alt))).toEqual({ defaultProfileId: main });
    batch.release();

    expect(await first).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "AuthError", message: "Cannot delete the last profile" },
    });
    expect(await defaults(accountId)).toEqual({ [main]: true });
  });
});

describe("deleteProfile of a profile that signed in to an app, on D1", () => {
  it("deletes its consent and its code with it, and leaves the other profile's", async () => {
    const { accountId, ids } = await account("d1app_main", "d1app_alt");
    const [main, alt] = ids as [string, string];
    for (const [profileId, app] of [
      [main, "main"],
      [alt, "alt"],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- seeding
      await db.insert(oauthConsents).values({
        id: `ocs_${accountId}_${app}`,
        accountId,
        clientId: `cid_${app}`,
        profileId,
        scope: "openid",
        grantedAt: 1,
      });
      // oxlint-disable-next-line no-await-in-loop -- seeding
      await db.insert(oauthAuthorizationCodes).values({
        id: `code_${accountId}_${app}`,
        clientId: `cid_${app}`,
        accountId,
        profileId,
        redirectUri: "https://app.test/callback",
        scope: "openid",
        codeChallenge: "challenge",
        authTime: 1,
        expiresAt: 2,
        createdAt: 1,
      });
    }

    expect(await run(profiles.deleteProfile(accountId, alt))).toEqual({ defaultProfileId: main });

    expect(await defaults(accountId)).toEqual({ [main]: true });
    const consents = await db
      .select({ clientId: oauthConsents.clientId, profileId: oauthConsents.profileId })
      .from(oauthConsents)
      .where(eq(oauthConsents.accountId, accountId));
    expect(consents).toEqual([{ clientId: "cid_main", profileId: main }]);
    const codes = await db
      .select({
        clientId: oauthAuthorizationCodes.clientId,
        profileId: oauthAuthorizationCodes.profileId,
      })
      .from(oauthAuthorizationCodes)
      .where(eq(oauthAuthorizationCodes.accountId, accountId));
    expect(codes).toEqual([{ clientId: "cid_main", profileId: main }]);
  });

  it("reports the consents the batch deleted, not those it named before a sign-in landed", async () => {
    const { accountId, ids } = await account("d1late_main", "d1late_alt");
    const [main, alt] = ids as [string, string];
    for (const [profileId, app] of [
      [main, "comes"],
      [alt, "goes"],
      [alt, "stays"],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- seeding
      await db.insert(oauthConsents).values({
        id: `ocs_${accountId}_${app}`,
        accountId,
        clientId: `cid_${app}`,
        profileId,
        scope: "openid",
        grantedAt: 1,
      });
    }
    const point = (app: string, profileId: string) =>
      db
        .update(oauthConsents)
        .set({ profileId })
        .where(eq(oauthConsents.id, `ocs_${accountId}_${app}`));
    const told: string[][] = [];

    const batch = hold(/^delete from "connections"/);
    const deleting = run(
      profiles.deleteProfile(accountId, alt, ({ consentsOf }) =>
        Effect.sync(() => {
          told.push(consentsOf.toSorted());
        }),
      ),
    );
    await batch.reached;
    await point("comes", alt);
    await point("goes", main);
    batch.release();
    await deleting;

    expect(told).toEqual([["cid_comes", "cid_stays"]]);
  });
});

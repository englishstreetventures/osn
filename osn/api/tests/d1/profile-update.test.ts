import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from "bun:test";

import type { D1Database as DrizzleD1 } from "@cloudflare/workers-types";
import { accounts, users } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { createSchemaSql } from "@osn/db/testing";
import { createD1Db } from "@shared/db-utils";
import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { Miniflare } from "miniflare";

import { createAuthService } from "../../src/services/auth";
import { createProfileService } from "../../src/services/profile";
import { makeTestAuthConfig } from "../helpers/auth-config";

/**
 * A display-name change on real D1 (Miniflare), where the write and the read
 * of its outcome go out as one batch: the owner's change lands and is read
 * back in the same answer, and a profile of another account, or of an
 * account whose deletion is pending, is refused with nothing written.
 */

setDefaultTimeout(30_000);

let mf: Miniflare;
let db: ReturnType<typeof createD1Db>;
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
  layer = Layer.succeed(Db, { db });
  profiles = createProfileService(createAuthService(await makeTestAuthConfig()));
});

afterAll(async () => {
  await mf?.dispose();
});

const newId = (prefix: string) => `${prefix}${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;

/** An account with one profile named `displayName`. */
async function account(handle: string, displayName: string) {
  const accountId = newId("acc_");
  await db.insert(accounts).values({
    id: accountId,
    email: `${handle}@example.com`,
    passkeyUserId: crypto.randomUUID(),
    createdAt: new Date(1_000),
    updatedAt: new Date(1_000),
  });
  const profileId = newId("usr_");
  await db.insert(users).values({
    id: profileId,
    accountId,
    handle,
    displayName,
    avatarUrl: null,
    isDefault: true,
    createdAt: new Date(1_000),
    updatedAt: new Date(1_000),
  });
  return { accountId, profileId };
}

const nameOf = async (profileId: string) =>
  (await db.select({ name: users.displayName }).from(users).where(eq(users.id, profileId)))[0]
    ?.name;

describe("updateProfile on D1", () => {
  it("writes the owner's new name and answers with it, email included", async () => {
    const { accountId, profileId } = await account("d1rename", "Ada");
    const answer = await run(profiles.updateProfile(accountId, profileId, "  Ada King "));
    expect(answer).toEqual({
      id: profileId,
      handle: "d1rename",
      email: "d1rename@example.com",
      displayName: "Ada King",
      avatarUrl: null,
    });
    expect(await nameOf(profileId)).toBe("Ada King");
  });

  it("refuses another account's profile and writes nothing", async () => {
    const mine = await account("d1mine", "Me");
    const theirs = await account("d1theirs", "Them");
    const error = await run(
      Effect.flip(profiles.updateProfile(mine.accountId, theirs.profileId, "Taken over")),
    );
    expect(error._tag).toBe("AuthError");
    expect(await nameOf(theirs.profileId)).toBe("Them");
  });

  it("refuses an account whose deletion is pending and writes nothing", async () => {
    const { accountId, profileId } = await account("d1pending", "Ada");
    await db
      .update(accounts)
      .set({ deletedAt: Math.floor(Date.now() / 1000) })
      .where(eq(accounts.id, accountId));
    const error = await run(Effect.flip(profiles.updateProfile(accountId, profileId, "Ada King")));
    expect(error._tag).toBe("AuthError");
    expect(await nameOf(profileId)).toBe("Ada");
  });
});

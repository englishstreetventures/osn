import { Database } from "bun:sqlite";

import { asc } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { describe, it, expect } from "vitest";

import { seedDisplayName } from "../src/display-name";
import * as schema from "../src/schema";
import {
  buildSeedAccounts,
  buildSeedUsers,
  buildSeedConnections,
  buildSeedOrganisations,
  buildSeedOrgMembers,
  buildSeedServiceAccounts,
  seedProfileRows,
} from "../src/seed";
import { applySchema } from "../src/testing";
import { nowDate } from "./helpers/clock";

function createTestDb() {
  const sqlite = new Database(":memory:");
  applySchema(sqlite);
  return drizzle({ client: sqlite });
}

describe("buildSeedUsers", () => {
  it("only one multi-account profile is default", () => {
    const multiProfiles = buildSeedUsers(nowDate()).filter((u) =>
      u.id.startsWith("usr_seed_multi_"),
    );
    const defaults = multiProfiles.filter((u) => u.isDefault);
    expect(defaults).toHaveLength(1);
    expect(defaults[0].id).toBe("usr_seed_multi_main");
  });
});

describe("seedProfileRows", () => {
  it("makes every account's main profile its oldest", async () => {
    const db = createTestDb();
    const now = nowDate();
    await db.insert(schema.accounts).values(buildSeedAccounts(now)).onConflictDoNothing();
    await db.insert(schema.users).values(seedProfileRows(now)).onConflictDoNothing();

    const rows = await db
      .select({
        id: schema.users.id,
        accountId: schema.users.accountId,
        isDefault: schema.users.isDefault,
      })
      .from(schema.users)
      .orderBy(asc(schema.users.createdAt), asc(schema.users.id));
    const oldest = new Map<string, string>();
    for (const row of rows) {
      if (!oldest.has(row.accountId)) oldest.set(row.accountId, row.id);
    }
    const main = rows.filter((row) => row.isDefault).map((row) => [row.accountId, row.id] as const);
    expect(oldest.size).toBeGreaterThan(1);
    expect(new Map(main)).toEqual(oldest);
  });

  it("leaves a seeded default plain when its account already has another default", async () => {
    const db = createTestDb();
    const now = nowDate();
    await db.insert(schema.accounts).values(buildSeedAccounts(now)).onConflictDoNothing();
    await db.insert(schema.users).values({
      id: "usr_seed_multi_chosen",
      accountId: "acc_seed_multi",
      handle: "multi_chosen",
      isDefault: true,
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(schema.users).values(seedProfileRows(now)).onConflictDoNothing();

    const rows = await db
      .select({ id: schema.users.id, isDefault: schema.users.isDefault })
      .from(schema.users);
    const multi = Object.fromEntries(
      rows.filter((r) => r.id.startsWith("usr_seed_multi_")).map((r) => [r.id, r.isDefault]),
    );
    expect(multi).toEqual({
      usr_seed_multi_chosen: true,
      usr_seed_multi_main: false,
      usr_seed_multi_alt: false,
      usr_seed_multi_work: false,
    });
  });
});

describe("seedDisplayName", () => {
  it.each([
    ["a right-to-left override", "\u202Enimda", "hidden"],
    ["a name over 100 characters", "a".repeat(101), "too_long"],
    ["an unassigned code point", "Ada\u2065", "unassigned"],
    ["eight marks on one letter", `a${"\u0301".repeat(8)}`, "marks"],
    ["a lone zero-width joiner", "\u200D", "invisible"],
    ["a name of spaces", "   ", "blank"],
    ["a name the rule would trim", " Grace ", "trimmed"],
  ])("refuses %s, naming why and never the name", (_, name, reason) => {
    let message = "";
    try {
      seedDisplayName(name);
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain(reason);
    expect({ quoted: name.trim() !== "" && message.includes(name.trim()) }).toEqual({
      quoted: false,
    });
  });

  it("returns a name the rule stores as it is", () => {
    expect(seedDisplayName("Kai Sørensen")).toBe("Kai Sørensen");
  });
});

describe("buildSeedConnections", () => {
  it("no duplicate pairs", () => {
    const pairs = new Set<string>();
    for (const c of buildSeedConnections(nowDate())) {
      const pair = `${c.requesterId}:${c.addresseeId}`;
      expect(pairs.has(pair)).toBe(false);
      pairs.add(pair);
    }
  });
});

describe("seed idempotency", () => {
  it("inserting all seed data twice does not duplicate rows", async () => {
    const db = createTestDb();
    const now = nowDate();

    await db.insert(schema.accounts).values(buildSeedAccounts(now)).onConflictDoNothing();
    await db.insert(schema.users).values(buildSeedUsers(now)).onConflictDoNothing();
    await db.insert(schema.connections).values(buildSeedConnections(now)).onConflictDoNothing();
    await db.insert(schema.organisations).values(buildSeedOrganisations(now)).onConflictDoNothing();
    await db
      .insert(schema.organisationMembers)
      .values(buildSeedOrgMembers(now))
      .onConflictDoNothing();
    await db
      .insert(schema.serviceAccounts)
      .values(buildSeedServiceAccounts(now))
      .onConflictDoNothing();

    await db.insert(schema.accounts).values(buildSeedAccounts(now)).onConflictDoNothing();
    await db.insert(schema.users).values(buildSeedUsers(now)).onConflictDoNothing();
    await db.insert(schema.connections).values(buildSeedConnections(now)).onConflictDoNothing();
    await db.insert(schema.organisations).values(buildSeedOrganisations(now)).onConflictDoNothing();
    await db
      .insert(schema.organisationMembers)
      .values(buildSeedOrgMembers(now))
      .onConflictDoNothing();
    await db
      .insert(schema.serviceAccounts)
      .values(buildSeedServiceAccounts(now))
      .onConflictDoNothing();

    const accounts = await db.select().from(schema.accounts);
    const users = await db.select().from(schema.users);
    const connections = await db.select().from(schema.connections);
    const organisations = await db.select().from(schema.organisations);
    const orgMembers = await db.select().from(schema.organisationMembers);
    const serviceAccounts = await db.select().from(schema.serviceAccounts);

    expect(accounts).toHaveLength(21);
    expect(users).toHaveLength(23);
    expect(connections).toHaveLength(28);
    expect(organisations).toHaveLength(2);
    expect(orgMembers).toHaveLength(6);
    expect(serviceAccounts).toHaveLength(1);
  });
});

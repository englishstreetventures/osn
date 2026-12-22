import { sql, type SQL } from "drizzle-orm";
import { Effect, Data } from "effect";

import { seedDisplayName } from "./display-name";
import {
  accounts,
  users,
  connections,
  organisations,
  organisationMembers,
  serviceAccounts,
} from "./schema";
import type {
  NewAccount,
  NewProfile,
  NewConnection,
  NewOrganisation,
  NewOrganisationMember,
  NewServiceAccount,
} from "./schema";
import { DbLive, Db } from "./service";

class SeedError extends Data.TaggedError("SeedError")<{ cause: unknown }> {}

export function buildSeedAccounts(now: Date): NewAccount[] {
  const acc = (name: string): NewAccount => ({
    id: `acc_seed_${name}`,
    email: `${name}@seed.osn.dev`,
    passkeyUserId: crypto.randomUUID(),
    maxProfiles: 5,
    createdAt: now,
    updatedAt: now,
  });

  return [
    acc("me"),
    acc("alice"),
    acc("bob"),
    acc("charlie"),
    acc("dana"),
    acc("eli"),
    acc("faye"),
    acc("george"),
    acc("hana"),
    acc("ivan"),
    acc("jess"),
    acc("kai"),
    acc("luna"),
    acc("milo"),
    acc("nina"),
    acc("omar"),
    acc("priya"),
    acc("quinn"),
    acc("rosa"),
    acc("sam"),
    acc("multi"),
  ];
}

/**
 * Seed profiles for development and testing.
 *
 * usr_seed_me is the authenticated dev user placeholder.
 * All other profiles form a realistic social graph around "me".
 *
 * acc_seed_multi owns 3 profiles to exercise multi-account features:
 *   usr_seed_multi_main (the main profile, so the oldest), usr_seed_multi_alt,
 *   usr_seed_multi_work
 */
export function buildSeedUsers(now: Date): NewProfile[] {
  // oxlint-disable-next-line house/no-date -- drizzle takes a Date
  const aSecondEarlier = new Date(now.getTime() - 1000);
  const solo = (name: string, displayName: string): NewProfile => ({
    id: `usr_seed_${name}`,
    accountId: `acc_seed_${name}`,
    handle: name,
    displayName: seedDisplayName(displayName),
    avatarUrl: null,
    isDefault: true,
    createdAt: now,
    updatedAt: now,
  });

  return [
    solo("me", "You (seed)"),
    solo("alice", "Alice Chen"),
    solo("bob", "Bob Martinez"),

    solo("charlie", "Charlie Park"),
    solo("dana", "Dana Rivera"),
    solo("eli", "Eli Nakamura"),

    solo("faye", "Faye Okonkwo"),
    solo("george", "George Kim"),
    solo("hana", "Hana Petrov"),
    solo("ivan", "Ivan Torres"),
    solo("jess", "Jess Albright"),

    solo("kai", "Kai Sørensen"),
    solo("luna", "Luna Vasquez"),
    solo("milo", "Milo Zhang"),
    solo("nina", "Nina Johansson"),

    solo("omar", "Omar Farouk"),
    solo("priya", "Priya Sharma"),
    solo("quinn", "Quinn O'Brien"),
    solo("rosa", "Rosa Delgado"),
    solo("sam", "Sam Oduya"),

    {
      id: "usr_seed_multi_main",
      accountId: "acc_seed_multi",
      handle: "multi_main",

      displayName: seedDisplayName("Multi Main"),
      avatarUrl: null,
      isDefault: true,
      createdAt: aSecondEarlier,
      updatedAt: now,
    },
    {
      id: "usr_seed_multi_alt",
      accountId: "acc_seed_multi",
      handle: "multi_alt",

      displayName: seedDisplayName("Multi Alt"),
      avatarUrl: null,
      isDefault: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "usr_seed_multi_work",
      accountId: "acc_seed_multi",
      handle: "multi_work",

      displayName: seedDisplayName("Multi Work"),
      avatarUrl: null,
      isDefault: false,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

/** A seeded profile row, whose `isDefault` can be decided by the insert. */
type SeedProfileRow = Omit<NewProfile, "isDefault"> & { isDefault?: boolean | SQL<boolean> };

/**
 * The seed's profiles as written: a seeded default stays plain when its
 * account already has a default, since an account holds one and its index
 * refuses a second. A re-seed beside a default someone chose keeps theirs.
 */
export function seedProfileRows(now: Date): SeedProfileRow[] {
  const rows: SeedProfileRow[] = buildSeedUsers(now);
  for (const row of rows) {
    if (row.isDefault === true) {
      row.isDefault = sql<boolean>`(NOT EXISTS (SELECT 1 FROM ${users} WHERE ${users.accountId} = ${row.accountId} AND ${users.isDefault} = 1))`;
    }
  }
  return rows;
}

/**
 * Builds the social graph.
 *
 * "me" is connected to 8 people (alice, bob, charlie, dana, eli, faye, george, hana).
 * alice↔bob, charlie↔dana, eli↔faye, george↔hana form cross-links.
 * A few pending requests exist too.
 * Friends-of-friends (kai, luna, milo, nina) connect to alice/bob but NOT to "me".
 * Strangers (omar, priya, quinn, rosa, sam) have no path to "me".
 * Multi-account profiles have cross-profile and same-account connections.
 */
export function buildSeedConnections(now: Date): NewConnection[] {
  let i = 0;
  const conn = (
    a: string,
    b: string,
    status: "accepted" | "pending" = "accepted",
  ): NewConnection => ({
    id: `conn_seed_${++i}`,
    requesterId: a,
    addresseeId: b,
    status,
    createdAt: now,
    updatedAt: now,
  });

  const ME = "usr_seed_me";
  const ALICE = "usr_seed_alice";
  const BOB = "usr_seed_bob";
  const CHARLIE = "usr_seed_charlie";
  const DANA = "usr_seed_dana";
  const ELI = "usr_seed_eli";
  const FAYE = "usr_seed_faye";
  const GEORGE = "usr_seed_george";
  const HANA = "usr_seed_hana";
  const IVAN = "usr_seed_ivan";
  const JESS = "usr_seed_jess";
  const KAI = "usr_seed_kai";
  const LUNA = "usr_seed_luna";
  const MILO = "usr_seed_milo";
  const NINA = "usr_seed_nina";
  const OMAR = "usr_seed_omar";
  const PRIYA = "usr_seed_priya";
  const MULTI_MAIN = "usr_seed_multi_main";
  const MULTI_ALT = "usr_seed_multi_alt";

  return [
    conn(ME, ALICE),
    conn(ME, BOB),
    conn(ME, CHARLIE),
    conn(ME, DANA),
    conn(ME, ELI),
    conn(FAYE, ME),
    conn(GEORGE, ME),
    conn(HANA, ME),

    conn(IVAN, ME, "pending"),
    conn(ME, JESS, "pending"),

    conn(ALICE, BOB),
    conn(CHARLIE, DANA),
    conn(ELI, FAYE),
    conn(GEORGE, HANA),
    conn(ALICE, CHARLIE),
    conn(BOB, ELI),
    conn(DANA, GEORGE),

    conn(ALICE, KAI),
    conn(ALICE, LUNA),
    conn(BOB, MILO),
    conn(BOB, NINA),
    conn(KAI, LUNA),
    conn(MILO, NINA),

    conn(OMAR, PRIYA),
    conn(OMAR, NINA),

    conn(ALICE, MULTI_MAIN),
    conn(BOB, MULTI_ALT),
    conn(MULTI_MAIN, MULTI_ALT),
  ];
}

export function buildSeedServiceAccounts(now: Date): NewServiceAccount[] {
  return [
    {
      serviceId: "pulse-api",
      allowedScopes: "graph:read,graph:resolve-account,step-up:verify,app-enrollment:write",
      createdAt: now,
      updatedAt: now,
    },
  ];
}

export function buildSeedOrganisations(now: Date): NewOrganisation[] {
  return [
    {
      id: "org_seed_club",
      handle: "seedclub",
      name: "Seed Club",
      description: "A community org for seed data testing",
      avatarUrl: null,
      ownerId: "usr_seed_alice",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "org_seed_work",
      handle: "seedwork",
      name: "Seed Workplace",
      description: "A workplace org owned by a multi-account profile",
      avatarUrl: null,
      ownerId: "usr_seed_multi_work",
      createdAt: now,
      updatedAt: now,
    },
  ];
}

export function buildSeedOrgMembers(now: Date): NewOrganisationMember[] {
  return [
    {
      id: "orgm_seed_1",
      organisationId: "org_seed_club",
      profileId: "usr_seed_alice",
      role: "admin" as const,
      createdAt: now,
    },
    {
      id: "orgm_seed_2",
      organisationId: "org_seed_club",
      profileId: "usr_seed_bob",
      role: "member" as const,
      createdAt: now,
    },
    {
      id: "orgm_seed_3",
      organisationId: "org_seed_club",
      profileId: "usr_seed_multi_main",
      role: "member" as const,
      createdAt: now,
    },

    {
      id: "orgm_seed_4",
      organisationId: "org_seed_work",
      profileId: "usr_seed_multi_work",
      role: "admin" as const,
      createdAt: now,
    },
    {
      id: "orgm_seed_5",
      organisationId: "org_seed_work",
      profileId: "usr_seed_charlie",
      role: "member" as const,
      createdAt: now,
    },
    {
      id: "orgm_seed_6",
      organisationId: "org_seed_work",
      profileId: "usr_seed_multi_alt",
      role: "member" as const,
      createdAt: now,
    },
  ];
}

const seed = Effect.gen(function* () {
  const { db } = yield* Db;
  // oxlint-disable-next-line house/no-date -- drizzle takes a Date
  const now = new Date();

  yield* Effect.tryPromise({
    try: () => db.insert(accounts).values(buildSeedAccounts(now)).onConflictDoNothing(),
    catch: (cause) => new SeedError({ cause }),
  });

  yield* Effect.tryPromise({
    try: () => db.insert(users).values(seedProfileRows(now)).onConflictDoNothing(),
    catch: (cause) => new SeedError({ cause }),
  });

  yield* Effect.tryPromise({
    try: () => db.insert(connections).values(buildSeedConnections(now)).onConflictDoNothing(),
    catch: (cause) => new SeedError({ cause }),
  });

  yield* Effect.tryPromise({
    try: () => db.insert(organisations).values(buildSeedOrganisations(now)).onConflictDoNothing(),
    catch: (cause) => new SeedError({ cause }),
  });

  yield* Effect.tryPromise({
    try: () =>
      db.insert(organisationMembers).values(buildSeedOrgMembers(now)).onConflictDoNothing(),
    catch: (cause) => new SeedError({ cause }),
  });

  yield* Effect.tryPromise({
    try: () =>
      db.insert(serviceAccounts).values(buildSeedServiceAccounts(now)).onConflictDoNothing(),
    catch: (cause) => new SeedError({ cause }),
  });

  // eslint-disable-next-line no-console -- CLI seed script output
  console.log(
    "Seed complete — 21 accounts, 23 profiles, 28 connections, 3 close friends, 2 orgs, 6 org members, 1 service account inserted (existing rows skipped).",
  );
}).pipe(Effect.provide(DbLive));

// eslint-disable-next-line no-console -- CLI seed script error handler
Effect.runPromise(seed).catch(console.error);

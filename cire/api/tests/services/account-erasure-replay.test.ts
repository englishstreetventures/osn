import { describe, expect, it } from "bun:test";

import {
  guestAccountLinks,
  hostRsvpNotices,
  organiserSessions,
  registrySettings,
  weddingHosts,
  weddings,
} from "@cire/db";
import { Temporal } from "@shared/temporal";
import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { eq, sql } from "drizzle-orm";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { runCire } from "../../src/observability";
import {
  accountErasureService,
  removeSeatsCost,
  REPLAY_ERASURE_COST,
  ReplayErasureError,
  replayCleanUp,
  replayClearDeleters,
  replayDeleteWeddings,
  replayEndSessions,
  replayRemoveGuestLinks,
  replayRemoveSeats,
} from "../../src/services/account-erasure";
import { organiserSessionService } from "../../src/services/organiser-session";
import { failStatements, recordStatements } from "../test-helpers";
import { captureSpans } from "../test-helpers/capture-spans";
import { fullWeddingStatements } from "../test-helpers/full-wedding";
import { insertWedding } from "../test-helpers/wedding";

const NOW = Temporal.Instant.from("2026-12-01T00:00:00.000Z");
const NOW_S = Math.floor(NOW.epochMilliseconds / 1000);
const DAY_MS = 24 * 60 * 60 * 1000;
const AT_MS = Temporal.Instant.from("2026-11-28T09:30:15.789Z").epochMilliseconds;
const UNTIL_MS = NOW.epochMilliseconds + DAY_MS;
const RESTORE_END = { beforeMs: UNTIL_MS, wideBeforeMs: UNTIL_MS, untilMs: UNTIL_MS };
const REVOKED_BEFORE_MS = Temporal.Now.instant().epochMilliseconds + DAY_MS;
const UNTIL = Temporal.Instant.fromEpochMilliseconds(UNTIL_MS);
const RESTORE_DAY = epochMillisecondsToIso(UNTIL.epochMilliseconds).slice(0, 10);
const DAY_BEFORE_RESTORE = epochMillisecondsToIso(UNTIL_MS - DAY_MS).slice(0, 10);
const AT = Temporal.Instant.fromEpochMilliseconds(Math.floor(AT_MS / 1000) * 1000);

const ACCOUNT = "acc_erased";
const P = "usr_erased";
const P2 = "usr_erased_second";
const P3 = "usr_erased_third";
const PROFILES = [P, P2, P3];
const BYSTANDER_ACCOUNT = "acc_bystander";
const B = "usr_bystander";
const DELETED = "deleted";

type Role = "owner" | "editor" | "viewer" | "helper";

const makeDb = (): TestDb => createDb(":memory:");

const run = <A, E>(db: TestDb, effect: Effect.Effect<A, E, DbService>) =>
  Effect.runPromise(effect.pipe(Effect.provideService(DbService, db)));

function wedding(
  db: TestDb,
  id: string,
  opts: { deletedAt?: Temporal.Instant; deletedBy?: string; createdAt?: Temporal.Instant } = {},
): void {
  insertWedding(db, {
    id,
    slug: `slug-${id}`,
    displayName: `Wedding ${id}`,
    createdAt:
      opts.createdAt ?? Temporal.Instant.fromEpochMilliseconds(NOW.epochMilliseconds - 90 * DAY_MS),
    deletedAt: opts.deletedAt ?? null,
    deletedByOsnProfileId: opts.deletedBy ?? null,
  });
}

function seat(db: TestDb, weddingId: string, profile: string, role: Role, daysAgo = 30): void {
  db.insert(weddingHosts)
    .values({
      id: `whost_${weddingId}_${profile}`,
      weddingId,
      osnProfileId: profile,
      addedByOsnProfileId: profile,
      role,
      createdAt: Temporal.Instant.fromEpochMilliseconds(NOW.epochMilliseconds - daysAgo * DAY_MS),
    })
    .run();
}

function notice(db: TestDb, weddingId: string, profile: string, updatedAt = NOW): void {
  db.insert(hostRsvpNotices)
    .values({ weddingId, osnProfileId: profile, updatedAt: updatedAt })
    .run();
}

function signedIn(db: TestDb, profile: string): void {
  db.insert(organiserSessions)
    .values({
      id: `oss_${profile}`,
      token: `tok_${profile}`,
      osnProfileId: profile,
      osnSub: "sub",
      expiresAt: Temporal.Instant.fromEpochMilliseconds(NOW.epochMilliseconds + DAY_MS),
      createdAt: NOW,
    })
    .run();
}

function holds(db: TestDb, weddingId: string, profile: string): void {
  db.insert(registrySettings)
    .values({
      weddingId,
      stripeAccountId: `acct_${weddingId}`,
      stripeConnectedByOsnProfileId: profile,
      createdAt: NOW,
      updatedAt: NOW,
    })
    .run();
}

const connectorOf = (db: TestDb, weddingId: string) =>
  db
    .select({ connector: registrySettings.stripeConnectedByOsnProfileId })
    .from(registrySettings)
    .where(eq(registrySettings.weddingId, weddingId))
    .get()?.connector;

const seatsOf = (db: TestDb, weddingId: string) =>
  db
    .select({ profile: weddingHosts.osnProfileId, role: weddingHosts.role })
    .from(weddingHosts)
    .where(eq(weddingHosts.weddingId, weddingId))
    .all()
    .toSorted((a, b) => a.profile.localeCompare(b.profile));

const noticesOf = (db: TestDb, weddingId: string) =>
  db
    .select({ profile: hostRsvpNotices.osnProfileId })
    .from(hostRsvpNotices)
    .where(eq(hostRsvpNotices.weddingId, weddingId))
    .all()
    .map((row) => row.profile)
    .toSorted();

const weddingRow = (db: TestDb, id: string) =>
  db.select().from(weddings).where(eq(weddings.id, id)).get();

const deletion = (db: TestDb, id: string) => {
  const row = weddingRow(db, id);
  return { deletedAt: row?.deletedAt ?? null, deletedBy: row?.deletedByOsnProfileId ?? null };
};

const valueOf = (db: TestDb, table: string, column: string, where: string) =>
  db.all<Record<string, unknown>>(sql.raw(`SELECT ${column} AS v FROM ${table} WHERE ${where}`))[0]
    ?.v;

function snapshot(db: TestDb): string {
  const tables = db
    .all<{
      name: string;
    }>(
      sql.raw(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      ),
    )
    .map((row) => row.name);
  return JSON.stringify(
    tables.map((name) => [name, db.all(sql.raw(`SELECT * FROM "${name}" ORDER BY rowid`))]),
  );
}

describe("replayDeleteWeddings", () => {
  function seedWeddings(db: TestDb): void {
    wedding(db, "w_listed");
    seat(db, "w_listed", P, "owner", 10);
    seat(db, "w_listed", P2, "owner", 20);
    wedding(db, "w_shared");
    seat(db, "w_shared", P, "owner");
    seat(db, "w_shared", B, "owner");
    wedding(db, "w_gone", {
      deletedAt: Temporal.Instant.fromEpochMilliseconds(NOW.epochMilliseconds - 40 * DAY_MS),
      deletedBy: B,
    });
    seat(db, "w_gone", B, "owner");
    wedding(db, "w_unlisted");
    seat(db, "w_unlisted", P, "owner");
    wedding(db, "w_bystander");
    seat(db, "w_bystander", B, "owner");
  }

  const deleteListed = (db: TestDb, dryRun: boolean) =>
    run(
      db,
      replayDeleteWeddings({
        deletes: [
          {
            weddingIds: ["w_listed", "w_shared", "w_gone", "w_missing"],
            profileIds: PROFILES,
            atMs: AT_MS,
          },
        ],
        dryRun,
      }),
    );

  it("soft-deletes only the listed live weddings, at the record's time, naming the account's oldest owner seat", async () => {
    const db = makeDb();
    seedWeddings(db);

    const changed = await deleteListed(db, false);

    expect(changed.toSorted()).toEqual(["w_listed", "w_shared"]);
    expect(deletion(db, "w_listed")).toEqual({ deletedAt: AT, deletedBy: P2 });
    expect(deletion(db, "w_shared")).toEqual({ deletedAt: AT, deletedBy: P });
    expect(deletion(db, "w_gone")).toEqual({
      deletedAt: Temporal.Instant.fromEpochMilliseconds(NOW.epochMilliseconds - 40 * DAY_MS),
      deletedBy: B,
    });
    expect(deletion(db, "w_unlisted")).toEqual({ deletedAt: null, deletedBy: null });
    expect(deletion(db, "w_bystander")).toEqual({ deletedAt: null, deletedBy: null });
    expect(seatsOf(db, "w_shared")).toEqual([
      { profile: B, role: "owner" },
      { profile: P, role: "owner" },
    ]);
  });

  it("a listed wedding where the account holds no owner seat is deleted with no deleter named", async () => {
    const db = makeDb();
    wedding(db, "w_theirs");
    seat(db, "w_theirs", B, "owner");
    seat(db, "w_theirs", P, "editor");
    wedding(db, "w_bystander");
    seat(db, "w_bystander", B, "owner");
    seat(db, "w_bystander", P, "owner");

    const changed = await run(
      db,
      replayDeleteWeddings({
        deletes: [{ weddingIds: ["w_theirs"], profileIds: PROFILES, atMs: AT_MS }],
        dryRun: false,
      }),
    );

    expect(changed).toEqual(["w_theirs"]);
    expect(deletion(db, "w_theirs")).toEqual({ deletedAt: AT, deletedBy: null });
    expect(deletion(db, "w_bystander")).toEqual({ deletedAt: null, deletedBy: null });
  });

  it("deletes the weddings of several records in one statement, each at its own record's time and by its own record's profiles", async () => {
    const db = makeDb();
    wedding(db, "w_first");
    seat(db, "w_first", P, "owner");
    wedding(db, "w_second");
    seat(db, "w_second", P, "owner", 30);
    seat(db, "w_second", P2, "owner", 10);
    wedding(db, "w_bystander");
    seat(db, "w_bystander", B, "owner");
    const later = AT_MS + 60 * 60 * 1000;
    const deletes = [
      { weddingIds: ["w_first"], profileIds: [P], atMs: AT_MS },
      { weddingIds: ["w_second", "w_first"], profileIds: [P2], atMs: later },
    ];
    const before = snapshot(db);

    const dry = await run(db, replayDeleteWeddings({ deletes, dryRun: true }));
    expect(dry.toSorted()).toEqual(["w_first", "w_second"]);
    expect(snapshot(db)).toBe(before);
    const recorded = recordStatements(db);
    const changed = await run(db, replayDeleteWeddings({ deletes, dryRun: false }));

    expect(recorded).toHaveLength(REPLAY_ERASURE_COST.deleteWeddings);
    expect(changed.toSorted()).toEqual(["w_first", "w_second"]);
    expect(deletion(db, "w_first")).toEqual({ deletedAt: AT, deletedBy: P });
    expect(deletion(db, "w_second")).toEqual({
      deletedAt: Temporal.Instant.fromEpochMilliseconds(Math.floor(later / 1000) * 1000),
      deletedBy: P2,
    });
    expect(deletion(db, "w_bystander")).toEqual({ deletedAt: null, deletedBy: null });
  });

  it("a second run changes nothing and keeps the first run's time", async () => {
    const db = makeDb();
    seedWeddings(db);
    await deleteListed(db, false);
    const before = snapshot(db);

    expect(await deleteListed(db, false)).toEqual([]);
    expect(snapshot(db)).toBe(before);
  });

  it("a dry run answers the weddings it would delete and writes nothing", async () => {
    const db = makeDb();
    seedWeddings(db);
    const before = snapshot(db);

    expect((await deleteListed(db, true)).toSorted()).toEqual(["w_listed", "w_shared"]);
    expect(snapshot(db)).toBe(before);
  });
});

describe("replayRemoveSeats", () => {
  function seedSeats(db: TestDb): void {
    wedding(db, "w_shared");
    seat(db, "w_shared", P, "owner");
    seat(db, "w_shared", P2, "editor");
    seat(db, "w_shared", B, "owner");
    wedding(db, "w_deleted", {
      deletedAt: Temporal.Instant.fromEpochMilliseconds(NOW.epochMilliseconds - DAY_MS),
      deletedBy: P,
    });
    seat(db, "w_deleted", P, "owner");
    wedding(db, "w_sole");
    seat(db, "w_sole", P, "owner");
    seat(db, "w_sole", P2, "owner");
    seat(db, "w_sole", P3, "editor");
    seat(db, "w_sole", B, "viewer");
    wedding(db, "w_unlisted");
    seat(db, "w_unlisted", P, "owner");
    seat(db, "w_unlisted", B, "owner");
    wedding(db, "w_bystander");
    seat(db, "w_bystander", B, "owner");
    for (const [weddingId, profile] of [
      ["w_shared", P],
      ["w_shared", P2],
      ["w_shared", B],
      ["w_sole", P],
      ["w_sole", B],
      ["w_unlisted", P],
      ["w_bystander", B],
    ] as const) {
      notice(db, weddingId, profile);
    }
  }

  const LISTED = [
    { weddingId: "w_shared", profileId: P, beforeMs: UNTIL_MS },
    { weddingId: "w_shared", profileId: P2, beforeMs: UNTIL_MS },
    { weddingId: "w_deleted", profileId: P, beforeMs: UNTIL_MS },
    { weddingId: "w_sole", profileId: P, beforeMs: UNTIL_MS },
    { weddingId: "w_sole", profileId: P2, beforeMs: UNTIL_MS },
    { weddingId: "w_sole", profileId: P3, beforeMs: UNTIL_MS },
  ];

  const removeListed = (db: TestDb, dryRun: boolean) =>
    run(db, replayRemoveSeats({ seats: LISTED, dryRun, queueEndingsAtMs: null }));

  it("takes each listed seat and no other: beside an owner outside the list, below owner, on a deleted wedding", async () => {
    const db = makeDb();
    seedSeats(db);

    const result = await removeListed(db, false);

    expect(result.removed).toBe(4);
    expect(seatsOf(db, "w_shared")).toEqual([{ profile: B, role: "owner" }]);
    expect(seatsOf(db, "w_deleted")).toEqual([]);
    expect(seatsOf(db, "w_unlisted")).toEqual([
      { profile: B, role: "owner" },
      { profile: P, role: "owner" },
    ]);
    expect(seatsOf(db, "w_bystander")).toEqual([{ profile: B, role: "owner" }]);
  });

  it("an owner seat of another of the account's profiles that no record lists keeps the wedding owned, so the listed owner seat goes", async () => {
    const db = makeDb();
    wedding(db, "w_pair");
    seat(db, "w_pair", P, "owner");
    seat(db, "w_pair", P2, "owner");
    seat(db, "w_pair", B, "viewer");
    wedding(db, "w_bystander");
    seat(db, "w_bystander", B, "owner");

    const result = await run(
      db,
      replayRemoveSeats({
        seats: [{ weddingId: "w_pair", profileId: P, beforeMs: UNTIL_MS }],
        dryRun: false,
        queueEndingsAtMs: null,
      }),
    );

    expect(result).toEqual({ removed: 1, wouldLeaveNoOwner: [] });
    expect(seatsOf(db, "w_pair")).toEqual([
      { profile: B, role: "viewer" },
      { profile: P2, role: "owner" },
    ]);
    expect(seatsOf(db, "w_bystander")).toEqual([{ profile: B, role: "owner" }]);
  });

  it("keeps a listed owner seat whose removal would leave a live wedding with no owner, and answers that wedding", async () => {
    const db = makeDb();
    seedSeats(db);

    const result = await removeListed(db, false);

    expect(result.wouldLeaveNoOwner).toEqual(["w_sole"]);
    expect(seatsOf(db, "w_sole")).toEqual([
      { profile: B, role: "viewer" },
      { profile: P, role: "owner" },
      { profile: P2, role: "owner" },
    ]);
  });

  it("seat removal deletes those seats' notices and no bystander's", async () => {
    const db = makeDb();
    seedSeats(db);

    await removeListed(db, false);

    expect(noticesOf(db, "w_shared")).toEqual([B]);
    expect(noticesOf(db, "w_sole")).toEqual([B, P].toSorted());
    expect(noticesOf(db, "w_unlisted")).toEqual([P]);
    expect(noticesOf(db, "w_bystander")).toEqual([B]);
  });

  it("a second run takes nothing more and still answers the wedding the rule keeps, not the seats already gone", async () => {
    const db = makeDb();
    seedSeats(db);
    await removeListed(db, false);
    const before = snapshot(db);

    expect(await removeListed(db, false)).toEqual({ removed: 0, wouldLeaveNoOwner: ["w_sole"] });
    expect(snapshot(db)).toBe(before);
  });

  it("a dry run answers what a live run would and writes nothing", async () => {
    const db = makeDb();
    seedSeats(db);
    const before = snapshot(db);

    expect(await removeListed(db, true)).toEqual({ removed: 4, wouldLeaveNoOwner: ["w_sole"] });
    expect(snapshot(db)).toBe(before);
  });
});

const ATTRIBUTION: ReadonlyArray<
  readonly [table: string, column: string, where: (w: string) => string, after: unknown]
> = [
  ["weddings", "updated_by_osn_profile_id", (w) => `id = '${w}'`, null],
  ["weddings", "deleted_by_osn_profile_id", (w) => `id = '${w}'`, null],
  ["guests", "email_attested_by_osn_profile_id", (w) => `id = 'gst_${w}'`, DELETED],
  ["directory_vendors", "claimed_by_profile_id", (w) => `id = 'dv_${w}'`, null],
  ["directory_vendors", "review_profile_id", (w) => `id = 'dv_${w}'`, null],
  ["directory_vendors", "review_org_id", (w) => `id = 'dv_${w}'`, null],
  ["directory_vendors", "review_requested_at", (w) => `id = 'dv_${w}'`, null],
  ["registry_settings", "stripe_connected_by_osn_profile_id", (w) => `wedding_id = '${w}'`, null],
  ["registry_claims", "thanked_by", (w) => `id = 'rclm_${w}'`, DELETED],
  ["registry_claims", "note_hidden_by_osn_profile_id", (w) => `id = 'rclm_${w}'`, DELETED],
  ["registry_contributions", "thanked_by", (w) => `id = 'rcon_${w}'`, DELETED],
  ["registry_contributions", "note_hidden_by_osn_profile_id", (w) => `id = 'rcon_${w}'`, DELETED],
  ["rsvps", "recorded_by_osn_profile_id", (w) => `id = 'rsvp_${w}'`, DELETED],
  ["rsvps", "dietary_attested_by_osn_profile_id", (w) => `id = 'rsvp_${w}'`, DELETED],
  ["rsvps", "host_attested_by_osn_profile_id", (w) => `id = 'rsvp_${w}'`, DELETED],
  ["rsvp_changes", "actor_osn_profile_id", (w) => `wedding_id = '${w}'`, ""],
  ["unlock_code_redemptions", "redeemed_by_osn_profile_id", (w) => `id = 'ulr_${w}'`, null],
  ["wedding_hosts", "added_by_osn_profile_id", (w) => `id = 'whost_${w}'`, DELETED],
  ["vendor_enquiries", "created_by", (w) => `id = 'enq_${w}'`, DELETED],
  ["wedding_upgrade_purchases", "created_by_osn_profile_id", (w) => `id = 'upg_${w}'`, DELETED],
];

function seedNamed(db: TestDb, w: string, profile: string, linkAccount: string, now = NOW): void {
  for (const statement of fullWeddingStatements(w, { owner: B, now })) db.run(statement);
  const s = Math.floor(now.epochMilliseconds / 1000);
  for (const statement of [
    `UPDATE weddings SET updated_by_osn_profile_id = '${profile}', deleted_by_osn_profile_id = '${profile}' WHERE id = '${w}'`,
    `UPDATE guests SET email_attested_by_osn_profile_id = '${profile}' WHERE id = 'gst_${w}'`,
    `UPDATE directory_vendors SET claimed_by_profile_id = '${profile}', owner_org_id = 'org_v_${w}', review_org_id = 'org_r_${w}', review_profile_id = '${profile}', review_requested_at = ${s} WHERE id = 'dv_${w}'`,
    `UPDATE registry_settings SET stripe_connected_by_osn_profile_id = '${profile}' WHERE wedding_id = '${w}'`,
    `UPDATE registry_claims SET thanked_at = ${s}, thanked_by = '${profile}', note_hidden_at = ${s}, note_hidden_by_osn_profile_id = '${profile}' WHERE id = 'rclm_${w}'`,
    `UPDATE registry_contributions SET thanked_at = ${s}, thanked_by = '${profile}', note_hidden_at = ${s}, note_hidden_by_osn_profile_id = '${profile}' WHERE id = 'rcon_${w}'`,
    `UPDATE rsvps SET recorded_by_osn_profile_id = '${profile}', dietary_attested_by_osn_profile_id = '${profile}', host_attested_by_osn_profile_id = '${profile}', submitted_by_guest_id = 'gst_${w}', submitted_via_link = 1 WHERE id = 'rsvp_${w}'`,
    `UPDATE rsvp_changes SET actor_osn_profile_id = '${profile}' WHERE wedding_id = '${w}'`,
    `UPDATE unlock_code_redemptions SET redeemed_by_osn_profile_id = '${profile}' WHERE id = 'ulr_${w}'`,
    `UPDATE wedding_hosts SET added_by_osn_profile_id = '${profile}' WHERE id = 'whost_${w}'`,
    `UPDATE vendor_enquiries SET created_by = '${profile}', zap_chat_id = 'chat_${w}' WHERE id = 'enq_${w}'`,
    `UPDATE wedding_upgrade_purchases SET created_by_osn_profile_id = '${profile}' WHERE id = 'upg_${w}'`,
    `UPDATE guest_account_links SET osn_account_id = '${linkAccount}', osn_profile_id = '${profile}' WHERE id = 'gal_${w}'`,
  ]) {
    db.run(sql.raw(statement));
  }
}

function seedCleanUp(db: TestDb): void {
  seedNamed(db, "w_mine", P, ACCOUNT);
  seedNamed(db, "w_theirs", B, BYSTANDER_ACCOUNT);
  signedIn(db, P);
  signedIn(db, B);
}

const cleanUp = (
  db: TestDb,
  scope: "account" | "all_but_payout" | "host",
  dryRun = false,
  profileIds: ReadonlyArray<string> = PROFILES,
) => run(db, replayCleanUp({ accountId: ACCOUNT, profileIds, scope, ...RESTORE_END, dryRun }));

function writtenBy(
  db: TestDb,
  w: string,
  profile: string,
  at: Temporal.Instant,
  day: string,
): void {
  const s = Math.floor(at.epochMilliseconds / 1000);
  notice(db, w, profile, at);
  for (const statement of [
    `INSERT INTO registry_stripe_oauth_states (wedding_id, osn_profile_id, state_hash, expires_at, created_at) VALUES ('${w}', '${profile}', 'hash_${w}_${profile}', ${s + 1_800}, ${s})`,
    `INSERT INTO realtime_subscribe_budget (osn_profile_id, day, subscribes) VALUES ('${profile}', '${day}', 3)`,
    `INSERT INTO owner_notice_budget (key, day, sent) VALUES ('actor:${profile}', '${day}', 2)`,
  ]) {
    db.run(sql.raw(statement));
  }
}

const SCOPES = ["account", "all_but_payout", "host"] as const;

const both = (db: TestDb, table: string, column: string, where: (w: string) => string) => [
  valueOf(db, table, column, where("w_mine")),
  valueOf(db, table, column, where("w_theirs")),
];

describe("replayCleanUp", () => {
  it("the account scope clears every column naming the account's profiles, and none naming the bystander", async () => {
    const db = makeDb();
    seedCleanUp(db);
    const theirs = ATTRIBUTION.map(([table, column, where]) =>
      valueOf(db, table, column, where("w_theirs")),
    );

    const { changed } = await cleanUp(db, "account");

    expect(changed).toBeGreaterThan(0);
    for (const [index, [table, column, where, after]] of ATTRIBUTION.entries()) {
      expect({ table, column, values: both(db, table, column, where) }).toEqual({
        table,
        column,
        values: [after, theirs[index]],
      });
    }
    expect(valueOf(db, "directory_vendors", "owner_org_id", "id = 'dv_w_mine'")).toBe(
      "org_v_w_mine",
    );
    expect(valueOf(db, "registry_claims", "note_hidden_at", "id = 'rclm_w_mine'")).toBe(NOW_S);
  });

  it("the account scope clears submitted_via_link on the replies the account's links' seats sent before it deletes those links", async () => {
    const db = makeDb();
    seedCleanUp(db);

    await cleanUp(db, "account");

    expect(both(db, "rsvps", "submitted_via_link", (w) => `id = 'rsvp_${w}'`)).toEqual([0, 1]);
    expect(
      db
        .select({ id: guestAccountLinks.id })
        .from(guestAccountLinks)
        .all()
        .map((row) => row.id),
    ).toEqual(["gal_w_theirs"]);
  });

  it("takes no seat and ends no session, and deletes the notice rows of the account's with no owner seat behind them", async () => {
    const db = makeDb();
    seedCleanUp(db);
    seat(db, "w_theirs", P2, "editor");
    notice(db, "w_theirs", P2);

    await cleanUp(db, "account");

    expect(seatsOf(db, "w_theirs")).toEqual([
      { profile: B, role: "owner" },
      { profile: P2, role: "editor" },
    ]);
    expect(
      db
        .select({ p: organiserSessions.osnProfileId })
        .from(organiserSessions)
        .all()
        .map((row) => row.p)
        .toSorted(),
    ).toEqual([B, P].toSorted());
    expect(noticesOf(db, "w_theirs")).toEqual([B]);
  });

  it("the host scope keeps the account's guest links and vendor listing claims, and clears the rest", async () => {
    const db = makeDb();
    seedCleanUp(db);

    await cleanUp(db, "host");

    expect(both(db, "guest_account_links", "count(*)", (w) => `id = 'gal_${w}'`)).toEqual([1, 1]);
    expect(both(db, "rsvps", "submitted_via_link", (w) => `id = 'rsvp_${w}'`)).toEqual([1, 1]);
    for (const column of ["claimed_by_profile_id", "review_profile_id"]) {
      expect(both(db, "directory_vendors", column, (w) => `id = 'dv_${w}'`)).toEqual([P, B]);
    }
    expect(both(db, "weddings", "updated_by_osn_profile_id", (w) => `id = '${w}'`)).toEqual([
      null,
      B,
    ]);
    expect(
      both(db, "guests", "email_attested_by_osn_profile_id", (w) => `id = 'gst_${w}'`),
    ).toEqual([DELETED, B]);
  });

  it("keeps the payout account's holder record where the holder sits there as an owner in the all_but_payout and host scopes; the account scope clears it", async () => {
    const seedHolder = (db: TestDb) => {
      wedding(db, "w_held");
      seat(db, "w_held", P, "owner");
      seat(db, "w_held", B, "owner");
      holds(db, "w_held", P);
      wedding(db, "w_left");
      seat(db, "w_left", B, "owner");
      holds(db, "w_left", P);
      wedding(db, "w_bystander");
      seat(db, "w_bystander", B, "owner");
      holds(db, "w_bystander", B);
    };
    const connectors = (db: TestDb) => [
      connectorOf(db, "w_held"),
      connectorOf(db, "w_left"),
      connectorOf(db, "w_bystander"),
    ];
    const answers: Record<string, unknown> = {};
    for (const scope of ["account", "all_but_payout", "host"] as const) {
      const db = makeDb();
      seedHolder(db);
      await cleanUp(db, scope);
      answers[scope] = connectors(db);
    }

    expect(answers).toEqual({
      account: [null, null, B],
      all_but_payout: [P, null, B],
      host: [P, null, B],
    });
  });

  it.each(SCOPES)(
    "in the %s scope, keeps who gave a seat that the account still has, and clears the account from the seats it gave others",
    async (scope) => {
      const db = makeDb();
      wedding(db, "w_kept");
      seat(db, "w_kept", P, "owner");
      seat(db, "w_kept", B, "owner");
      db.run(
        sql.raw(
          `UPDATE wedding_hosts SET added_by_osn_profile_id = '${P}' WHERE wedding_id = 'w_kept'`,
        ),
      );
      const givenBy = (profile: string) =>
        valueOf(
          db,
          "wedding_hosts",
          "added_by_osn_profile_id",
          `wedding_id = 'w_kept' AND osn_profile_id = '${profile}'`,
        );
      await cleanUp(db, scope);
      expect([givenBy(P), givenBy(B)]).toEqual([P, DELETED]);
    },
  );

  it("clears a deleter only once no seat of the account is left, and in all_but_payout a held owner seat counts as none", async () => {
    const seedDeleters = (db: TestDb) => {
      wedding(db, "w_del", { deletedAt: AT, deletedBy: P });
      wedding(db, "w_bystander_del", { deletedAt: AT, deletedBy: B });
      wedding(db, "w_kept");
      seat(db, "w_kept", P2, "owner");
      seat(db, "w_kept", B, "owner");
      holds(db, "w_kept", P2);
    };
    const deleters = async (scope: "account" | "all_but_payout", seated: boolean) => {
      const db = makeDb();
      seedDeleters(db);
      if (!seated) db.delete(weddingHosts).where(eq(weddingHosts.osnProfileId, P2)).run();
      await cleanUp(db, scope);
      return [deletion(db, "w_del").deletedBy, deletion(db, "w_bystander_del").deletedBy];
    };

    expect(await deleters("account", true)).toEqual([P, B]);
    expect(await deleters("account", false)).toEqual([null, B]);
    expect(await deleters("all_but_payout", true)).toEqual([null, B]);
  });

  it("a second run changes nothing, a deleter the guard keeps included", async () => {
    const db = makeDb();
    seedCleanUp(db);
    seat(db, "w_theirs", P2, "editor");
    await cleanUp(db, "account");
    const before = snapshot(db);

    expect(await cleanUp(db, "account")).toEqual({ changed: 0 });
    expect(deletion(db, "w_mine").deletedBy).toBe(P);
    expect(snapshot(db)).toBe(before);
  });

  it("a dry run writes nothing and answers the rows a live run changes, none once it has run", async () => {
    for (const scope of ["account", "all_but_payout", "host"] as const) {
      const db = makeDb();
      seedCleanUp(db);
      db.run(
        sql.raw(
          `UPDATE vendor_enquiries SET zap_chat_id = NULL, pending_body = 'Hello' WHERE id = 'enq_w_mine'`,
        ),
      );
      const before = snapshot(db);

      const dry = await cleanUp(db, scope, true);
      expect(snapshot(db)).toBe(before);
      const live = await cleanUp(db, scope);
      expect({ scope, dry: dry.changed }).toEqual({ scope, dry: live.changed });
      expect({ scope, after: (await cleanUp(db, scope, true)).changed }).toEqual({
        scope,
        after: 0,
      });
    }
  });

  it("leaves whole every row written in the second the restore finished or since, in each scope, and a dry run counts none of them", async () => {
    const since = Temporal.Instant.fromEpochMilliseconds(UNTIL_MS + 30 * DAY_MS);
    for (const scope of SCOPES) {
      const db = makeDb();
      seedNamed(db, "w_mine", P, ACCOUNT, since);
      writtenBy(db, "w_mine", P2, UNTIL, RESTORE_DAY);
      const before = snapshot(db);

      expect({ scope, dry: await cleanUp(db, scope, true) }).toEqual({
        scope,
        dry: { changed: 0 },
      });
      expect({ scope, live: await cleanUp(db, scope) }).toEqual({ scope, live: { changed: 0 } });
      expect({ scope, same: snapshot(db) === before }).toEqual({ scope, same: true });
    }
  });

  it("clears the same rows written the second before the restore finished, and a budget of the day before", async () => {
    const db = makeDb();
    seedNamed(db, "w_mine", P, ACCOUNT, Temporal.Instant.fromEpochMilliseconds(UNTIL_MS - 1000));
    writtenBy(
      db,
      "w_mine",
      P2,
      Temporal.Instant.fromEpochMilliseconds(UNTIL_MS - 1000),
      DAY_BEFORE_RESTORE,
    );
    const count = (table: string) => valueOf(db, table, "count(*)", "1 = 1");

    await cleanUp(db, "account");

    for (const [table, column, where, after] of ATTRIBUTION) {
      expect({ table, column, value: valueOf(db, table, column, where("w_mine")) }).toEqual({
        table,
        column,
        value: after,
      });
    }
    expect({
      links: count("guest_account_links"),
      mark: valueOf(db, "rsvps", "submitted_via_link", "id = 'rsvp_w_mine'"),
      notices: noticesOf(db, "w_mine"),
      states: valueOf(db, "registry_stripe_oauth_states", "count(*)", `osn_profile_id = '${P2}'`),
      subscribes: count("realtime_subscribe_budget"),
      sent: count("owner_notice_budget"),
    }).toEqual({ links: 0, mark: 0, notices: [B], states: 0, subscribes: 0, sent: 0 });
  });

  it("an account with no profiles still loses the guest links that name it", async () => {
    const db = makeDb();
    seedCleanUp(db);
    db.run(
      sql.raw(`UPDATE guest_account_links SET osn_profile_id = 'usr_any' WHERE id = 'gal_w_mine'`),
    );

    await cleanUp(db, "account", false, []);

    expect(both(db, "guest_account_links", "count(*)", (w) => `id = 'gal_${w}'`)).toEqual([0, 1]);
  });
});

describe("replayEndSessions", () => {
  it("deletes the organiser sessions and the revoke marks of the account's profiles, and no other account's", async () => {
    const db = makeDb();
    signedIn(db, P);
    signedIn(db, P2);
    signedIn(db, B);
    await run(db, organiserSessionService.revokeAllForProfile(P3));
    const before = snapshot(db);

    expect(
      await run(
        db,
        replayEndSessions({ profileIds: PROFILES, beforeMs: REVOKED_BEFORE_MS, dryRun: true }),
      ),
    ).toBe(3);
    expect(snapshot(db)).toBe(before);
    expect(
      await run(
        db,
        replayEndSessions({ profileIds: PROFILES, beforeMs: REVOKED_BEFORE_MS, dryRun: false }),
      ),
    ).toBe(3);
    expect(
      db
        .select({ p: organiserSessions.osnProfileId })
        .from(organiserSessions)
        .all()
        .map((row) => row.p),
    ).toEqual([B]);
    expect(
      await run(
        db,
        replayEndSessions({ profileIds: PROFILES, beforeMs: REVOKED_BEFORE_MS, dryRun: false }),
      ),
    ).toBe(0);
  });
});

describe("replayClearDeleters", () => {
  it("clears every deleter naming the account's profiles, even with a seat of theirs left, and no other account's", async () => {
    const db = makeDb();
    wedding(db, "w_del", { deletedAt: AT, deletedBy: P });
    db.update(weddings).set({ updatedByOsnProfileId: P }).where(eq(weddings.id, "w_del")).run();
    wedding(db, "w_bystander_del", { deletedAt: AT, deletedBy: B });
    wedding(db, "w_kept");
    seat(db, "w_kept", P2, "owner");
    const before = snapshot(db);

    expect(
      await run(
        db,
        replayClearDeleters({ profileIds: PROFILES, beforeMs: UNTIL_MS, dryRun: true }),
      ),
    ).toBe(1);
    expect(snapshot(db)).toBe(before);
    expect(
      await run(
        db,
        replayClearDeleters({ profileIds: PROFILES, beforeMs: UNTIL_MS, dryRun: false }),
      ),
    ).toBe(1);
    expect(deletion(db, "w_del")).toEqual({ deletedAt: AT, deletedBy: null });
    expect(weddingRow(db, "w_del")?.updatedByOsnProfileId).toBe(P);
    expect(deletion(db, "w_bystander_del")).toEqual({ deletedAt: AT, deletedBy: B });
    expect(
      await run(
        db,
        replayClearDeleters({ profileIds: PROFILES, beforeMs: UNTIL_MS, dryRun: false }),
      ),
    ).toBe(0);
  });

  it("keeps the deleter of a wedding created in the second the restore finished or since", async () => {
    const db = makeDb();
    wedding(db, "w_restored", {
      deletedAt: UNTIL,
      deletedBy: P,
      createdAt: Temporal.Instant.fromEpochMilliseconds(UNTIL_MS - 1000),
    });
    wedding(db, "w_since", { deletedAt: UNTIL, deletedBy: P, createdAt: UNTIL });
    const clear = (dryRun: boolean) =>
      run(db, replayClearDeleters({ profileIds: PROFILES, beforeMs: UNTIL_MS, dryRun }));

    expect(await clear(true)).toBe(1);
    expect(await clear(false)).toBe(1);
    expect([deletion(db, "w_restored").deletedBy, deletion(db, "w_since").deletedBy]).toEqual([
      null,
      P,
    ]);
    expect(await clear(true)).toBe(0);
  });
});

describe("replayRemoveGuestLinks", () => {
  function seedLinks(db: TestDb): void {
    seedNamed(db, "w_by_account", B, ACCOUNT);
    db.run(
      sql.raw(
        `UPDATE guest_account_links SET osn_profile_id = 'usr_any' WHERE id = 'gal_w_by_account'`,
      ),
    );
    seedNamed(db, "w_by_profile", B, "acc_other");
    db.run(
      sql.raw(
        `UPDATE guest_account_links SET osn_profile_id = '${P2}' WHERE id = 'gal_w_by_profile'`,
      ),
    );
    seedNamed(db, "w_bystander", B, BYSTANDER_ACCOUNT);
    db.run(
      sql.raw(
        `UPDATE guests SET email_attested_by_osn_profile_id = '${P}' WHERE id = 'gst_w_by_account'`,
      ),
    );
    seat(db, "w_bystander", P, "editor");
  }

  const removeLinks = (db: TestDb, dryRun: boolean) =>
    run(
      db,
      replayRemoveGuestLinks({
        accountId: ACCOUNT,
        profileIds: PROFILES,
        beforeMs: UNTIL_MS,
        dryRun,
      }),
    );

  it("clears submitted_via_link on the replies the links' seats sent before it deletes the links naming the account or a profile, and nothing else", async () => {
    const db = makeDb();
    seedLinks(db);

    expect(await removeLinks(db, false)).toEqual({ removedLinks: 2, clearedReplies: 2 });

    expect(
      db
        .select({ id: guestAccountLinks.id })
        .from(guestAccountLinks)
        .all()
        .map((row) => row.id),
    ).toEqual(["gal_w_bystander"]);
    for (const [w, flag] of [
      ["w_by_account", 0],
      ["w_by_profile", 0],
      ["w_bystander", 1],
    ] as const) {
      expect({ w, flag: valueOf(db, "rsvps", "submitted_via_link", `id = 'rsvp_${w}'`) }).toEqual({
        w,
        flag,
      });
    }
    expect(
      valueOf(db, "guests", "email_attested_by_osn_profile_id", "id = 'gst_w_by_account'"),
    ).toBe(P);
    expect(seatsOf(db, "w_bystander")).toEqual([
      { profile: B, role: "owner" },
      { profile: P, role: "editor" },
    ]);
    expect(await removeLinks(db, false)).toEqual({ removedLinks: 0, clearedReplies: 0 });
  });

  it("deletes a link of the account made by a profile the record does not name, and keeps one made since the restore", async () => {
    const db = makeDb();
    seedNamed(db, "w_unnamed", P, ACCOUNT);
    seedNamed(db, "w_since", P, ACCOUNT, UNTIL);
    db.run(sql.raw("UPDATE guest_account_links SET osn_profile_id = 'usr_new'"));
    const links = () =>
      db
        .select({ id: guestAccountLinks.id, profile: guestAccountLinks.osnProfileId })
        .from(guestAccountLinks)
        .all()
        .toSorted((a, b) => a.id.localeCompare(b.id));
    expect(links()).toEqual([
      { id: "gal_w_since", profile: "usr_new" },
      { id: "gal_w_unnamed", profile: "usr_new" },
    ]);

    expect(await removeLinks(db, true)).toEqual({ removedLinks: 1, clearedReplies: 1 });
    expect(await removeLinks(db, false)).toEqual({ removedLinks: 1, clearedReplies: 1 });
    expect(links()).toEqual([{ id: "gal_w_since", profile: "usr_new" }]);
  });

  it("a dry run answers what a live run would and writes nothing", async () => {
    const db = makeDb();
    seedLinks(db);
    const before = snapshot(db);

    expect(await removeLinks(db, true)).toEqual({ removedLinks: 2, clearedReplies: 2 });
    expect(snapshot(db)).toBe(before);
  });
});

function seedAll(db: TestDb): void {
  seedCleanUp(db);
  wedding(db, "w_sole");
  seat(db, "w_sole", P, "owner");
  notice(db, "w_sole", P);
}

const replayCalls = (dryRun: boolean) => ({
  deleteWeddings: replayDeleteWeddings({
    deletes: [{ weddingIds: ["w_sole"], profileIds: PROFILES, atMs: AT_MS }],
    dryRun,
  }),
  removeSeats: replayRemoveSeats({
    seats: [
      { weddingId: "w_sole", profileId: P, beforeMs: UNTIL_MS },
      { weddingId: "w_theirs", profileId: P2, beforeMs: UNTIL_MS },
    ],
    dryRun,
    queueEndingsAtMs: null,
  }),
  cleanUpAccount: replayCleanUp({
    accountId: ACCOUNT,
    profileIds: PROFILES,
    scope: "account",
    ...RESTORE_END,
    dryRun,
  }),
  cleanUpAllButPayout: replayCleanUp({
    accountId: ACCOUNT,
    profileIds: PROFILES,
    scope: "all_but_payout",
    ...RESTORE_END,
    dryRun,
  }),
  cleanUpHost: replayCleanUp({
    accountId: ACCOUNT,
    profileIds: PROFILES,
    scope: "host",
    ...RESTORE_END,
    dryRun,
  }),
  endSessions: replayEndSessions({ profileIds: PROFILES, beforeMs: REVOKED_BEFORE_MS, dryRun }),
  clearDeleters: replayClearDeleters({ profileIds: PROFILES, beforeMs: UNTIL_MS, dryRun }),
  removeGuestLinks: replayRemoveGuestLinks({
    accountId: ACCOUNT,
    profileIds: PROFILES,
    beforeMs: UNTIL_MS,
    dryRun,
  }),
});

const STAGE_OF = {
  deleteWeddings: "deleteWeddings",
  removeSeats: "removeSeats",
  cleanUpAccount: "cleanUp",
  cleanUpAllButPayout: "cleanUp",
  cleanUpHost: "cleanUp",
  endSessions: "endSessions",
  clearDeleters: "clearDeleters",
  removeGuestLinks: "removeGuestLinks",
} as const;

describe("a stop on a restored guest link", () => {
  const STOPPED_S = NOW_S - 3_600;
  const SINCE_S = UNTIL_MS / 1000;

  function stoppedLink(db: TestDb, id: string, account: string, linkedS = NOW_S): void {
    seedNamed(db, id, B, account);
    db.run(sql`DELETE FROM email_suppressions WHERE wedding_id = ${id}`);
    db.run(
      sql`UPDATE guest_account_links SET osn_profile_id = 'usr_any', account_email = NULL, mail_stopped_at = ${STOPPED_S}, linked_at = ${linkedS} WHERE id = ${`gal_${id}`}`,
    );
    for (const guest of [`gst_${id}`, null]) {
      db.run(
        sql`INSERT INTO email_suppressions (id, wedding_id, email_hash, guest_id, reason, created_at) VALUES (${`sup_${id}_${guest}`}, ${id}, ${`hash_${guest}`}, ${guest}, 'unsubscribed', ${STOPPED_S})`,
      );
    }
  }

  const stopsOf = (db: TestDb) => db.all(sql`SELECT * FROM email_suppressions ORDER BY id`);

  const removals: Record<
    string,
    (dryRun: boolean) => Effect.Effect<unknown, ReplayErasureError, DbService>
  > = {
    "the link removal": (dryRun: boolean) =>
      replayRemoveGuestLinks({
        accountId: ACCOUNT,
        profileIds: PROFILES,
        beforeMs: UNTIL_MS,
        dryRun,
      }),
    "the account clean-up": (dryRun: boolean) =>
      replayCleanUp({
        accountId: ACCOUNT,
        profileIds: PROFILES,
        scope: "account",
        ...RESTORE_END,
        dryRun,
      }),
    "the all_but_payout clean-up": (dryRun: boolean) =>
      replayCleanUp({
        accountId: ACCOUNT,
        profileIds: PROFILES,
        scope: "all_but_payout",
        ...RESTORE_END,
        dryRun,
      }),
  };

  for (const [name, removal] of Object.entries(removals)) {
    it(`${name} deletes the link and keeps what it unsubscribed, and leaves another account's link and one made since the restore`, async () => {
      const db = makeDb();
      stoppedLink(db, "w_stopped", ACCOUNT);
      stoppedLink(db, "w_bystander", BYSTANDER_ACCOUNT);
      stoppedLink(db, "w_since", ACCOUNT, SINCE_S);
      const before = snapshot(db);
      const stops = stopsOf(db);
      expect(stops).toHaveLength(6);

      const dry = await run(db, removal(true));
      expect(snapshot(db)).toBe(before);
      expect(await run(db, removal(false))).toEqual(dry);

      expect(stopsOf(db)).toEqual(stops);
      expect(
        db
          .select({ id: guestAccountLinks.id })
          .from(guestAccountLinks)
          .all()
          .map((row) => row.id)
          .toSorted(),
      ).toEqual(["gal_w_bystander", "gal_w_since"]);
    });
  }

  it("the clean-up deletes every budget row of the account's from before the restore's day, the confirmation asks included", async () => {
    const db = makeDb();
    const keys = (profile: string) => [
      `actor:${profile}`,
      `guest-mail:${profile}`,
      `guest-mail-by:${profile}:tag`,
      `guest-mail-saves:${profile}`,
    ];
    for (const key of [...keys(P), ...keys(B)]) {
      for (const day of [DAY_BEFORE_RESTORE, RESTORE_DAY]) {
        db.run(sql`INSERT INTO owner_notice_budget (key, day, sent) VALUES (${key}, ${day}, 1)`);
      }
    }

    await run(
      db,
      replayCleanUp({
        accountId: ACCOUNT,
        profileIds: PROFILES,
        scope: "host",
        ...RESTORE_END,
        dryRun: false,
      }),
    );

    expect(
      db
        .all<{ key: string }>(
          sql`SELECT key FROM owner_notice_budget WHERE day = ${DAY_BEFORE_RESTORE} ORDER BY key`,
        )
        .map((row) => row.key),
    ).toEqual(keys(B).toSorted());
    expect(
      db.all(sql`SELECT key FROM owner_notice_budget WHERE day = ${RESTORE_DAY}`),
    ).toHaveLength(8);
  });
});

describe("REPLAY_ERASURE_COST", () => {
  const statementsOf = async (effect: Effect.Effect<unknown, unknown, DbService>) => {
    const db = makeDb();
    seedAll(db);
    const recorded = recordStatements(db);
    await run(db, effect);
    return recorded.length;
  };

  const costs = {
    deleteWeddings: REPLAY_ERASURE_COST.deleteWeddings,
    removeSeats: REPLAY_ERASURE_COST.removeSeats,
    cleanUpAccount: REPLAY_ERASURE_COST.cleanUp.account,
    cleanUpAllButPayout: REPLAY_ERASURE_COST.cleanUp.all_but_payout,
    cleanUpHost: REPLAY_ERASURE_COST.cleanUp.host,
    endSessions: REPLAY_ERASURE_COST.endSessions,
    clearDeleters: REPLAY_ERASURE_COST.clearDeleters,
    removeGuestLinks: REPLAY_ERASURE_COST.removeGuestLinks,
  };

  it("each entry point sends exactly the statements its cost counts", async () => {
    const sent: Record<string, number> = {};
    for (const [name, effect] of Object.entries(replayCalls(false))) {
      sent[name] = await statementsOf(effect);
    }
    expect(sent).toEqual(costs);
  });

  it.each([false, true])(
    "a seat removal's cost counts the queue's insert only where the Musubi AI Worker is expected (%j)",
    async (expected) => {
      const sent = await statementsOf(
        replayRemoveSeats({
          seats: [{ weddingId: "w_shared", profileId: P, beforeMs: UNTIL_MS }],
          dryRun: false,
          queueEndingsAtMs: expected ? AT_MS : null,
        }),
      );
      expect(sent).toBe(removeSeatsCost(expected));
      expect(sent).toBe(expected ? 4 : 3);
    },
  );

  it("a dry run sends one read in each entry point, never more than its cost", async () => {
    const sent: Record<string, number> = {};
    for (const [name, effect] of Object.entries(replayCalls(true))) {
      sent[name] = await statementsOf(effect);
    }
    expect(sent).toEqual(Object.fromEntries(Object.keys(costs).map((name) => [name, 1])));
  });

  it.each([false, true])(
    "an empty list of weddings, seats or profiles sends nothing and answers nothing done (dry run %s)",
    async (dryRun) => {
      const empty = {
        deleteWeddings: replayDeleteWeddings({
          deletes: [{ weddingIds: [], profileIds: PROFILES, atMs: AT_MS }],
          dryRun,
        }),
        noDeletes: replayDeleteWeddings({ deletes: [], dryRun }),
        removeSeats: replayRemoveSeats({ seats: [], dryRun, queueEndingsAtMs: null }),
        endSessions: replayEndSessions({ profileIds: [], beforeMs: REVOKED_BEFORE_MS, dryRun }),
        clearDeleters: replayClearDeleters({ profileIds: [], beforeMs: UNTIL_MS, dryRun }),
      };
      const sent: Record<string, number> = {};
      for (const [name, effect] of Object.entries(empty)) sent[name] = await statementsOf(effect);
      const db = makeDb();
      const answers = {
        deleteWeddings: await run(db, empty.deleteWeddings),
        removeSeats: await run(db, empty.removeSeats),
        endSessions: await run(db, empty.endSessions),
        clearDeleters: await run(db, empty.clearDeleters),
      };

      expect(sent).toEqual({
        deleteWeddings: 0,
        noDeletes: 0,
        removeSeats: 0,
        endSessions: 0,
        clearDeleters: 0,
      });
      expect(answers).toStrictEqual({
        deleteWeddings: [],
        removeSeats: { removed: 0, wouldLeaveNoOwner: [] },
        endSessions: 0,
        clearDeleters: 0,
      });
    },
  );

  it("the replay's clean-up sends the live clean-up's writes but its seat delete and its session delete, each with a WHERE of its own", async () => {
    const full = (statements: ReadonlyArray<{ sql: string }>) =>
      statements
        .map((statement) => statement.sql)
        .filter((text) => /^(delete|update) /.test(text))
        .filter((text) => !/^delete from "(wedding_hosts|organiser_sessions)"/.test(text));
    const writes = (statements: ReadonlyArray<{ sql: string }>) =>
      full(statements).map((text) => text.split(" where ")[0]);
    for (const scope of SCOPES) {
      const liveDb = makeDb();
      const live = recordStatements(liveDb);
      await run(
        liveDb,
        accountErasureService.eraseWithOutcomes({
          accountId: ACCOUNT,
          profileIds: PROFILES,
          now: NOW,
          scope,
          aiExpected: false,
          supportExpected: false,
        }),
      );
      const replayDb = makeDb();
      const replay = recordStatements(replayDb);
      await run(
        replayDb,
        replayCleanUp({
          accountId: ACCOUNT,
          profileIds: PROFILES,
          scope,
          ...RESTORE_END,
          dryRun: false,
        }),
      );

      expect({ scope, writes: writes(replay) }).toEqual({ scope, writes: writes(live) });
      const liveText = full(live);
      expect({ scope, asLive: full(replay).filter((text, i) => text === liveText[i]) }).toEqual({
        scope,
        asLive: [],
      });
    }
  });
});

describe("replay entry points — failures and spans", () => {
  it("a failed statement fails the entry point with its stage's name alone, no id and no driver text", async () => {
    const failures: Record<string, unknown> = {};
    for (const dryRun of [false, true]) {
      for (const [name, effect] of Object.entries(replayCalls(dryRun))) {
        const db = makeDb();
        seedAll(db);
        failStatements(db, () => true);
        const call: Effect.Effect<unknown, ReplayErasureError, DbService> = effect;
        const error = await run(db, Effect.flip(call));
        const text = `${String(error)} ${JSON.stringify(error)}`;
        failures[`${name}${dryRun ? " (dry run)" : ""}`] = {
          tag: error._tag,
          error,
          leaks: [ACCOUNT, P, "w_sole", "injected"].filter((token) => text.includes(token)),
        };
      }
    }

    expect(failures).toEqual(
      Object.fromEntries(
        [false, true].flatMap((dryRun) =>
          Object.entries(STAGE_OF).map(([name, stage]) => [
            `${name}${dryRun ? " (dry run)" : ""}`,
            { tag: "ReplayErasureError", error: new ReplayErasureError({ stage }), leaks: [] },
          ]),
        ),
      ),
    );
  });

  it("each entry point's span carries the dry-run flag and counts, never an id", async () => {
    const spansOf = async (dryRun: boolean) => {
      const db = makeDb();
      seedAll(db);
      const spans = await captureSpans(() =>
        runCire(
          Effect.all(Object.values(replayCalls(dryRun)), { concurrency: 1 }).pipe(
            Effect.provideService(DbService, db),
          ),
        ),
      );
      return spans.filter((span) => span.name.startsWith("cire.deletion_replay."));
    };
    const live = await spansOf(false);
    const dry = await spansOf(true);

    expect(live).toEqual([
      { name: "cire.deletion_replay.delete_weddings", attributes: { dry_run: false, weddings: 1 } },
      {
        name: "cire.deletion_replay.remove_seats",
        attributes: { dry_run: false, removed: 1, wouldLeaveNoOwner: 0 },
      },
      {
        name: "cire.deletion_replay.clean_up",
        attributes: { dry_run: false, scope: "account", changed: 15 },
      },
      {
        name: "cire.deletion_replay.clean_up",
        attributes: { dry_run: false, scope: "all_but_payout", changed: 0 },
      },
      {
        name: "cire.deletion_replay.clean_up",
        attributes: { dry_run: false, scope: "host", changed: 0 },
      },
      { name: "cire.deletion_replay.end_sessions", attributes: { dry_run: false, changed: 1 } },
      { name: "cire.deletion_replay.clear_deleters", attributes: { dry_run: false, changed: 0 } },
      {
        name: "cire.deletion_replay.remove_guest_links",
        attributes: { dry_run: false, removedLinks: 0, clearedReplies: 0 },
      },
    ]);
    expect(dry.map((span) => [span.name, span.attributes.dry_run])).toEqual(
      live.map((span) => [span.name, true]),
    );
    const text = JSON.stringify([...live, ...dry]);
    expect([ACCOUNT, ...PROFILES, B, "w_sole", "w_mine"].filter((id) => text.includes(id))).toEqual(
      [],
    );
  });
});

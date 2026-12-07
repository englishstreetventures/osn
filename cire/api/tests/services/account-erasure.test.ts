import { describe, expect, it } from "bun:test";

import {
  directoryVendors,
  guestAccountLinks,
  hostRsvpNotices,
  organiserSessions,
  ownerNoticeBudget,
  realtimeSubscribeBudget,
  registrySettings,
  weddingHosts,
  weddings,
} from "@cire/db";
import { EmailService } from "@shared/email";
import type { SendEmailInput } from "@shared/email";
import { and, eq, sql } from "drizzle-orm";
import { Effect, Layer } from "effect";

import { DbService } from "../../src/db";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { erasureOutcome } from "../../src/lib/deletion-records";
import { createOwnerNotices } from "../../src/lib/owner-notice-email";
import { memoryOwnerNoticeMarkers } from "../../src/lib/owner-notice-markers";
import { CIRE_METRICS } from "../../src/metrics";
import {
  accountErasureService,
  erasureProgress,
  MAX_LOWER_SEATS_PER_CALL,
  MAX_OWNED_WEDDINGS_PER_CALL,
} from "../../src/services/account-erasure";
import { beforeStatement, failStatements, recordStatements } from "../test-helpers";
import { fullWeddingStatements } from "../test-helpers/full-wedding";
import { counterValue } from "../test-helpers/metrics-harness";
import { insertWedding } from "../test-helpers/wedding";

/**
 * An OSN account's erasure in cire, and the preview of what it would leave
 * open.
 */

const NOW = new Date("2026-11-16T12:00:00.000Z");
const NOW_S = Math.floor(NOW.getTime() / 1000);
const DAY_S = 24 * 60 * 60;
const PORTAL = "https://host.example.test";
const ACCOUNT = "acc_erased";
const P = "usr_erased";
const P2 = "usr_erased_second";
const OTHER = "usr_other";
const EDITOR = "usr_editor";
/** What a column that cannot be NULL holds once the profile it named is erased. */
const DELETED = "deleted";

function makeDb(): TestDb {
  return createDb(":memory:");
}

function seat(
  db: TestDb,
  weddingId: string,
  osnProfileId: string,
  role: "owner" | "editor" | "viewer" | "helper",
  addedBy = osnProfileId,
): void {
  db.insert(weddingHosts)
    .values({
      id: `whost_${weddingId}_${osnProfileId}`,
      weddingId,
      osnProfileId,
      addedByOsnProfileId: addedBy,
      role,
      createdAt: new Date(NOW.getTime() - 30 * DAY_S * 1000),
    })
    .run();
}

function wedding(
  db: TestDb,
  id: string,
  owners: readonly string[],
  opts: { name?: string; deletedAt?: Date | null } = {},
): void {
  insertWedding(db, {
    id,
    slug: `slug-${id}`,
    displayName: opts.name ?? `Wedding ${id}`,
    owners,
    createdAt: new Date(NOW.getTime() - 60 * DAY_S * 1000),
    deletedAt: opts.deletedAt ?? null,
  });
}

const run = <A, E>(db: TestDb, effect: Effect.Effect<A, E, DbService>) =>
  Effect.runPromise(effect.pipe(Effect.provideService(DbService, db)));

const preview = (db: TestDb, profileIds: readonly string[] = [P], origin = PORTAL) =>
  run(
    db,
    accountErasureService.preview({
      profileIds,
      deletesAt: NOW_S,
      organiserOrigin: origin,
    }),
  );

function erase(
  db: TestDb,
  opts: { profileIds?: readonly string[]; now?: Date; scope?: "account" | "host" } = {},
) {
  const result = run(
    db,
    accountErasureService.erase({
      accountId: ACCOUNT,
      profileIds: opts.profileIds ?? [P],
      now: opts.now ?? NOW,
      ...(opts.scope ? { scope: opts.scope } : {}),
    }),
  );
  return { result };
}

/** What the erasure did to the weddings the person owned, as its metric counts them. */
const weddingOutcomes = async () => ({
  deleted: await counterValue(CIRE_METRICS.accountDeletionWeddings, { outcome: "deleted" }),
  seatRemoved: await counterValue(CIRE_METRICS.accountDeletionWeddings, {
    outcome: "seat_removed",
  }),
});

const seatsOf = (db: TestDb, weddingId: string) =>
  db
    .select({ profile: weddingHosts.osnProfileId, role: weddingHosts.role })
    .from(weddingHosts)
    .where(eq(weddingHosts.weddingId, weddingId))
    .all();

const weddingRow = (db: TestDb, id: string) =>
  db.select().from(weddings).where(eq(weddings.id, id)).all()[0];

// ---------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------

describe("accountErasureService.preview", () => {
  it("a wedding with another owner, a deleted one, and a lower seat need no answer", async () => {
    const db = makeDb();
    wedding(db, "w_shared", [P, OTHER]);
    wedding(db, "w_deleted", [P], { deletedAt: new Date(NOW.getTime() - DAY_S * 1000) });
    wedding(db, "w_editor", [OTHER]);
    seat(db, "w_editor", P, "editor", OTHER);
    expect(await preview(db)).toEqual([]);
  });

  it("every owner seat being one of the account's own profiles is sole ownership", async () => {
    const db = makeDb();
    wedding(db, "w1", [P, P2]);
    const actions = await preview(db, [P, P2]);
    expect(actions.map((a) => [a.id, a.kind])).toEqual([["cire:wedding:w1", "wedding_sole_owner"]]);
  });

  it("past a hundred weddings the account alone owns, one action stands for them all", async () => {
    const db = makeDb();
    for (let i = 0; i < 101; i += 1) wedding(db, `w${String(i).padStart(3, "0")}`, [P]);
    const actions = await preview(db);
    expect(actions).toEqual([
      {
        id: "cire:weddings:all",
        kind: "weddings_sole_owner",
        label: expect.any(String),
        choices: [{ choice: "delete", description: expect.any(String), erasedOn: null }],
        defaultChoice: null,
        link: `${PORTAL}/`,
      },
    ]);
  });

  it("a hundred weddings the account alone owns are listed one by one", async () => {
    const db = makeDb();
    for (let i = 0; i < 100; i += 1) wedding(db, `w${String(i).padStart(3, "0")}`, [P]);
    const actions = await preview(db);
    expect(actions).toHaveLength(100);
    expect(actions.every((a) => a.kind === "wedding_sole_owner")).toBe(true);
  });

  it.each([["http://portal.example.test"], ["not an origin"]])(
    "an organiser portal that is neither https nor on this machine (%s) gives no link",
    async (origin) => {
      const db = makeDb();
      wedding(db, "w1", [P]);
      const [action] = await preview(db, [P], origin);
      expect(action?.link).toBeNull();
    },
  );

  it("a portal on this machine over plain http, as the local and E2E stacks run it, gives its link", async () => {
    const db = makeDb();
    wedding(db, "w1", [P]);
    const [action] = await preview(db, [P], "http://localhost:4322");
    expect(action?.link).toBe("http://localhost:4322/#/w/w1/settings/export");
  });

  it("a long wedding name stays inside the contract's 500 characters", async () => {
    const db = makeDb();
    wedding(db, "w1", [P], { name: "y".repeat(600) });
    const [action] = await preview(db);
    expect(action?.label.length).toBeLessThanOrEqual(500);
    expect(action?.label).toContain(`"${"y".repeat(120)}…"`);
    expect(action?.choices[0]?.description.length).toBeLessThanOrEqual(500);
  });

  it("a name at its write-time limit of 120 characters is quoted whole", async () => {
    const db = makeDb();
    wedding(db, "w1", [P], { name: "z".repeat(120) });
    const [action] = await preview(db);
    expect(action?.label).toContain(`"${"z".repeat(120)}"`);
  });

  it("an account with no profiles has nothing open", async () => {
    const db = makeDb();
    wedding(db, "w1", [P]);
    expect(await preview(db, [])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Erase: the weddings the person owns
// ---------------------------------------------------------------------------

/** Every live wedding with no owner seat: always none. */
const liveWithNoOwner = (db: TestDb) =>
  db
    .all<{ id: string }>(
      sql.raw(
        "SELECT id FROM weddings w WHERE deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM wedding_hosts h WHERE h.wedding_id = w.id AND h.role = 'owner')",
      ),
    )
    .map((row) => row.id);

describe("accountErasureService.erase — weddings the person owns", () => {
  // The person's answers never reach this service: whatever they answered,
  // or if they answered nothing, the rows decide. The route
  // test sends each form.
  it("a wedding the person alone owns is deleted with their seat", async () => {
    const db = makeDb();
    wedding(db, "w1", [P]);
    seat(db, "w1", EDITOR, "editor", P);
    db.insert(hostRsvpNotices).values({ weddingId: "w1", osnProfileId: P, updatedAt: NOW }).run();
    const before = await weddingOutcomes();

    expect(await erase(db).result).toEqual({ status: "done", kept: [] });

    const row = weddingRow(db, "w1");
    expect(row?.deletedAt).toEqual(NOW);
    expect(row?.deletedByOsnProfileId).toBeNull();
    expect(seatsOf(db, "w1")).toEqual([{ profile: EDITOR, role: "editor" }]);
    expect(db.select().from(hostRsvpNotices).all()).toEqual([]);
    expect(liveWithNoOwner(db)).toEqual([]);
    expect(await weddingOutcomes()).toEqual({
      deleted: before.deleted + 1,
      seatRemoved: before.seatRemoved,
    });
  });

  it("a wedding whose owners are all the account's profiles is deleted, every seat with it", async () => {
    const db = makeDb();
    wedding(db, "w1", [P, P2]);
    expect(await erase(db, { profileIds: [P, P2] }).result).toEqual({ status: "done", kept: [] });
    expect(seatsOf(db, "w1")).toEqual([]);
    expect(weddingRow(db, "w1")?.deletedAt).toEqual(NOW);
    expect(liveWithNoOwner(db)).toEqual([]);
  });

  it("a wedding with another owner loses the person's seat and nothing else", async () => {
    const db = makeDb();
    wedding(db, "w1", [P, OTHER]);
    db.insert(hostRsvpNotices).values({ weddingId: "w1", osnProfileId: P, updatedAt: NOW }).run();
    const before = await weddingOutcomes();
    const { result } = erase(db);
    expect(await result).toEqual({ status: "done", kept: [] });
    expect(seatsOf(db, "w1")).toEqual([{ profile: OTHER, role: "owner" }]);
    expect(weddingRow(db, "w1")?.deletedAt).toBeNull();
    expect(db.select().from(hostRsvpNotices).all()).toEqual([]);
    expect(await weddingOutcomes()).toEqual({
      deleted: before.deleted,
      seatRemoved: before.seatRemoved + 1,
    });
  });

  it("the other owner leaving before the batch makes the person the only owner: deleted", async () => {
    const db = makeDb();
    wedding(db, "w1", [P, OTHER]);
    beforeStatement(db, /update "weddings" set "deleted_at"/i, () => {
      db.delete(weddingHosts).where(eq(weddingHosts.osnProfileId, OTHER)).run();
    });
    expect(await erase(db).result).toEqual({ status: "done", kept: [] });
    expect(seatsOf(db, "w1")).toEqual([]);
    expect(weddingRow(db, "w1")?.deletedAt).toEqual(NOW);
    expect(liveWithNoOwner(db)).toEqual([]);
  });

  it("a seat another call removed first is not counted again", async () => {
    const db = makeDb();
    wedding(db, "w1", [P, OTHER]);
    // The read finds the person's owner seat; another call removes it before
    // this call's batch.
    beforeStatement(db, /update "weddings" set "deleted_at"/i, () => {
      db.delete(weddingHosts).where(eq(weddingHosts.osnProfileId, P)).run();
    });
    const before = await weddingOutcomes();
    expect(await erase(db).result).toEqual({ status: "done", kept: [] });
    expect(await weddingOutcomes()).toEqual(before);
    expect(weddingRow(db, "w1")?.deletedAt).toBeNull();
  });

  it("a repeat call writes nothing more and answers the same", async () => {
    const db = makeDb();
    wedding(db, "w1", [P]);
    wedding(db, "w2", [P, OTHER]);
    const first = await erase(db).result;
    expect(await erase(db, { now: new Date(NOW.getTime() + 60_000) }).result).toEqual(first);
    // The delete time is the first call's.
    expect(weddingRow(db, "w1")?.deletedAt).toEqual(NOW);
    expect(seatsOf(db, "w2")).toEqual([{ profile: OTHER, role: "owner" }]);
  });

  it("takes the weddings by their oldest owner seat, then by id, whatever seats below owner say", async () => {
    const db = makeDb();
    const at = (seconds: number) => new Date(NOW.getTime() - 60 * DAY_S * 1000 + seconds * 1000);
    const sit = (weddingId: string, profile: string, role: "owner" | "viewer", seconds: number) =>
      db
        .insert(weddingHosts)
        .values({
          id: `whost_${weddingId}_${profile}`,
          weddingId,
          osnProfileId: profile,
          addedByOsnProfileId: profile,
          role,
          createdAt: at(seconds),
        })
        .run();
    for (const id of ["w_a", "w_b", "w_c", "w_d"]) wedding(db, id, []);
    // w_a's owner seat is the newest, though a seat below owner there is older
    // than every other; w_c's oldest owner seat counts, not its newest.
    sit("w_a", P, "owner", 30);
    sit("w_a", P2, "viewer", 1);
    sit("w_b", P, "owner", 10);
    sit("w_d", P, "owner", 10);
    sit("w_c", P, "owner", 20);
    sit("w_c", P2, "owner", 50);

    const { result, owned } = await run(
      db,
      accountErasureService.eraseWithOutcomes({
        accountId: ACCOUNT,
        profileIds: [P, P2],
        now: NOW,
      }),
    );
    expect(result).toEqual({ status: "not_finished" });
    expect(owned.map((o) => o.weddingId)).toEqual(["w_b", "w_d", "w_c"]);
    expect(seatsOf(db, "w_a")).toHaveLength(2);
  });

  it("takes the notice rows of the seats each wedding's batch takes, before any clean-up", async () => {
    const db = makeDb();
    const count = MAX_OWNED_WEDDINGS_PER_CALL + 1;
    for (let i = 0; i < count; i += 1) {
      wedding(db, `w${i}`, [P, OTHER]);
      for (const profile of [P, OTHER]) {
        db.insert(hostRsvpNotices)
          .values({ weddingId: `w${i}`, osnProfileId: profile, updatedAt: NOW })
          .run();
      }
    }
    // The cap stops the call before the account's clean-up.
    expect(await erase(db).result).toEqual({ status: "not_finished" });
    const notices = db
      .select({ weddingId: hostRsvpNotices.weddingId, profile: hostRsvpNotices.osnProfileId })
      .from(hostRsvpNotices)
      .all();
    const mine = notices.filter((n) => n.profile === P).map((n) => n.weddingId);
    expect(mine).toHaveLength(count - MAX_OWNED_WEDDINGS_PER_CALL);
    expect(notices.filter((n) => n.profile === OTHER)).toHaveLength(count);
  });

  it("past the per-call cap, the call does part of the work and answers not finished", async () => {
    const db = makeDb();
    const count = MAX_OWNED_WEDDINGS_PER_CALL + 1;
    for (let i = 0; i < count; i += 1) wedding(db, `w${i}`, [P, OTHER]);
    db.insert(organiserSessions)
      .values({
        id: "oss_1",
        token: "tok_1",
        osnProfileId: P,
        osnSub: "sub",
        expiresAt: new Date(NOW.getTime() + DAY_S * 1000),
        createdAt: NOW,
      })
      .run();

    expect(await erase(db).result).toEqual({ status: "not_finished" });
    // The cap's worth of weddings lost the seat; the rest, and the account's
    // own rows, wait for the call that finishes.
    const stillSeated = Array.from({ length: count }, (_, i) => `w${i}`).filter((id) =>
      seatsOf(db, id).some((s) => s.profile === P),
    );
    expect(stillSeated).toHaveLength(count - MAX_OWNED_WEDDINGS_PER_CALL);
    // The person's sessions end on this first call, though it stops before
    // the account's clean-up.
    expect(db.select().from(organiserSessions).all()).toEqual([]);

    expect(await erase(db).result).toEqual({ status: "done", kept: [] });
    expect(db.select().from(organiserSessions).all()).toEqual([]);
    for (let i = 0; i < count; i += 1) {
      expect(seatsOf(db, `w${i}`)).toEqual([{ profile: OTHER, role: "owner" }]);
    }
  });

  it("exactly the per-call cap of weddings finishes in one call", async () => {
    const db = makeDb();
    for (let i = 0; i < MAX_OWNED_WEDDINGS_PER_CALL; i += 1) wedding(db, `w${i}`, [P, OTHER]);
    expect(await erase(db).result).toEqual({ status: "done", kept: [] });
  });

  it("a call at the cap stays inside the 50 D1 queries one Worker invocation may make", async () => {
    const db = makeDb();
    for (let i = 0; i < MAX_OWNED_WEDDINGS_PER_CALL; i += 1) wedding(db, `w${i}`, [P]);
    const statements = recordStatements(db);
    expect(await erase(db).result).toEqual({ status: "done", kept: [] });
    // 1 read of owned weddings + 1 ending the sessions + 3 per wedding + 22 in
    // the account's clean-up.
    expect(statements).toHaveLength(1 + 1 + 3 * MAX_OWNED_WEDDINGS_PER_CALL + 22);
    expect(statements.length).toBeLessThanOrEqual(50);
  });

  it("a host leaving cire at the cap makes 19 clean-up statements, with no held count", async () => {
    const db = makeDb();
    for (let i = 0; i < MAX_OWNED_WEDDINGS_PER_CALL; i += 1) wedding(db, `w${i}`, [P]);
    const statements = recordStatements(db);
    const { result } = await run(
      db,
      accountErasureService.eraseWithOutcomes({
        accountId: ACCOUNT,
        profileIds: [P],
        now: NOW,
        scope: "host",
      }),
    );
    expect(result.status).toBe("done");
    // No guest-link delete, no vendor-claim clear and no held count.
    expect(statements).toHaveLength(1 + 3 * MAX_OWNED_WEDDINGS_PER_CALL + 19);
  });

  // Each case fails a batch's first statement: on bun:sqlite a batch is not
  // atomic, and on D1 a failed batch writes nothing.
  it.each([
    ["a wedding's batch", /update "weddings" set "deleted_at"/i],
    ["the account's clean-up", /delete from "host_rsvp_notices" where .*NOT EXISTS/i],
    ["the read of owned weddings", /^select .* from "wedding_hosts"/i],
  ])("a failed statement in %s fails the call, and the next call finishes", async (_l, pattern) => {
    const db = makeDb();
    wedding(db, "w1", [P]);
    const failing = failStatements(db, (statement) => pattern.test(statement));
    const exit = await Effect.runPromiseExit(
      accountErasureService
        .erase({ accountId: ACCOUNT, profileIds: [P], now: NOW })
        .pipe(Effect.provideService(DbService, db)),
    );
    expect(exit._tag).toBe("Failure");
    expect(failing.failed()).toBeGreaterThan(0);
    failing.restore();
    expect(await erase(db).result).toEqual({ status: "done", kept: [] });
    expect(seatsOf(db, "w1")).toEqual([]);
    expect(weddingRow(db, "w1")?.deletedAt).toEqual(NOW);
  });

  // bun:sqlite runs a batch one statement at a time, so a statement failing
  // halfway leaves the ones before it written; the order alone must keep the
  // owner rule. On D1 a failed batch writes nothing.
  it.each([
    ["the wedding's delete", /^update "weddings" set "deleted_at"/i],
    ["the seat delete", /^delete from "wedding_hosts"/i],
  ])(
    "a wedding's batch failing at %s leaves no live wedding without an owner",
    async (_step, pattern) => {
      const db = makeDb();
      wedding(db, "w1", [P]);
      const failing = failStatements(db, (statement) => pattern.test(statement));
      const exit = await Effect.runPromiseExit(
        accountErasureService
          .erase({ accountId: ACCOUNT, profileIds: [P], now: NOW })
          .pipe(Effect.provideService(DbService, db)),
      );
      expect(exit._tag).toBe("Failure");
      expect(failing.failed()).toBeGreaterThan(0);
      expect(liveWithNoOwner(db)).toEqual([]);

      failing.restore();
      expect(await erase(db).result).toEqual({ status: "done", kept: [] });
      expect(seatsOf(db, "w1")).toEqual([]);
      expect(weddingRow(db, "w1")?.deletedAt).toEqual(NOW);
      expect(liveWithNoOwner(db)).toEqual([]);
    },
  );

  it("a deleted wedding the person alone owned loses the seat and stays deleted from its own time", async () => {
    const db = makeDb();
    const deletedAt = new Date(NOW.getTime() - DAY_S * 1000);
    wedding(db, "w1", [P], { deletedAt });
    expect(await erase(db).result).toEqual({ status: "done", kept: [] });
    expect(seatsOf(db, "w1")).toEqual([]);
    expect(weddingRow(db, "w1")?.deletedAt).toEqual(deletedAt);
  });

  it("a seat below owner goes, on a wedding with an owner, with no wedding batch", async () => {
    const db = makeDb();
    wedding(db, "w1", [OTHER]);
    seat(db, "w1", P, "helper", OTHER);
    const { result } = erase(db);
    expect(await result).toEqual({ status: "done", kept: [] });
    expect(seatsOf(db, "w1")).toEqual([{ profile: OTHER, role: "owner" }]);
    expect(weddingRow(db, "w1")?.deletedAt).toBeNull();
  });

  it("a notice row with no seat behind it goes", async () => {
    const db = makeDb();
    wedding(db, "w_left", [OTHER]);
    db.insert(hostRsvpNotices)
      .values({ weddingId: "w_left", osnProfileId: P, updatedAt: NOW })
      .run();
    await erase(db).result;
    expect(db.select().from(hostRsvpNotices).all()).toEqual([]);
  });

  it("a seat made owner after the pre-read keeps its notice row, and the call is not finished", async () => {
    const db = makeDb();
    wedding(db, "w1", [OTHER]);
    seat(db, "w1", P, "editor", OTHER);
    db.insert(hostRsvpNotices).values({ weddingId: "w1", osnProfileId: P, updatedAt: NOW }).run();
    // The pre-read finds no owner seat; another owner promotes the person
    // before the account's clean-up runs.
    beforeStatement(db, /delete from "host_rsvp_notices"/i, () => {
      db.update(weddingHosts).set({ role: "owner" }).where(eq(weddingHosts.osnProfileId, P)).run();
    });

    expect(await erase(db).result).toEqual({ status: "not_finished" });
    expect(seatsOf(db, "w1").toSorted((a, b) => a.profile.localeCompare(b.profile))).toEqual([
      { profile: P, role: "owner" },
      { profile: OTHER, role: "owner" },
    ]);
    expect(db.select().from(hostRsvpNotices).all()).toHaveLength(1);

    // The next call takes the owner seat through its wedding's own batch.
    expect((await erase(db).result).status).toBe("done");
    expect(seatsOf(db, "w1")).toEqual([{ profile: OTHER, role: "owner" }]);
    expect(db.select().from(hostRsvpNotices).all()).toEqual([]);
  });

  it("a seat made owner after the pre-read keeps a host's organiser sessions, so the next call can run", async () => {
    // Red on ending the sessions in a call that answers not finished: a host
    // removing their own data would be signed out with a seat left behind
    // and no way to finish. Another person's session stays either way.
    const db = makeDb();
    wedding(db, "w1", [OTHER]);
    seat(db, "w1", P, "editor", OTHER);
    for (const profile of [P, OTHER]) {
      db.insert(organiserSessions)
        .values({
          id: `oss_${profile}`,
          token: `tok_${profile}`,
          osnProfileId: profile,
          osnSub: "sub",
          expiresAt: new Date(NOW.getTime() + DAY_S * 1000),
          createdAt: NOW,
        })
        .run();
    }
    beforeStatement(db, /delete from "host_rsvp_notices"/i, () => {
      db.update(weddingHosts).set({ role: "owner" }).where(eq(weddingHosts.osnProfileId, P)).run();
    });

    expect(await erase(db, { scope: "host" }).result).toEqual({ status: "not_finished" });
    const sessions = () =>
      db
        .select({ p: organiserSessions.osnProfileId })
        .from(organiserSessions)
        .all()
        .map((r) => r.p)
        .toSorted();
    expect(sessions()).toEqual([OTHER, P].toSorted());

    expect((await erase(db, { scope: "host" }).result).status).toBe("done");
    expect(sessions()).toEqual([OTHER]);
  });

  it("an account's erasure ends the person's organiser sessions even on a call that leaves a seat", async () => {
    // osn-api makes the next call, not the person, so no session needs to
    // outlive the account's deletion while seats are left.
    const db = makeDb();
    wedding(db, "w1", [OTHER]);
    seat(db, "w1", P, "editor", OTHER);
    for (const profile of [P, OTHER]) {
      db.insert(organiserSessions)
        .values({
          id: `oss_${profile}`,
          token: `tok_${profile}`,
          osnProfileId: profile,
          osnSub: "sub",
          expiresAt: new Date(NOW.getTime() + DAY_S * 1000),
          createdAt: NOW,
        })
        .run();
    }
    beforeStatement(db, /delete from "host_rsvp_notices"/i, () => {
      db.update(weddingHosts).set({ role: "owner" }).where(eq(weddingHosts.osnProfileId, P)).run();
    });
    expect(await erase(db).result).toEqual({ status: "not_finished" });
    expect(db.select({ p: organiserSessions.osnProfileId }).from(organiserSessions).all()).toEqual([
      { p: OTHER },
    ]);
  });

  it("names, for each wedding, the profiles whose owner seat went: never a profile that held none there", async () => {
    // Red on a notice naming whichever profile asked: on a wedding only a
    // sibling profile sat on, that would tell its other owners the two
    // profiles are one person.
    const db = makeDb();
    wedding(db, "w_mine", [P, OTHER]);
    wedding(db, "w_sibling", [P2, OTHER]);
    wedding(db, "w_theirs", [OTHER]);
    const { owned } = await run(
      db,
      accountErasureService.eraseWithOutcomes({
        accountId: ACCOUNT,
        profileIds: [P, P2],
        now: NOW,
      }),
    );
    expect(owned.toSorted((a, b) => a.weddingId.localeCompare(b.weddingId))).toEqual([
      {
        weddingId: "w_mine",
        outcome: "seat_removed",
        leavers: [P],
        payoutHolderLeft: false,
        seatHolders: [P],
      },
      {
        weddingId: "w_sibling",
        outcome: "seat_removed",
        leavers: [P2],
        payoutHolderLeft: false,
        seatHolders: [P2],
      },
    ]);
    expect(seatsOf(db, "w_theirs")).toEqual([{ profile: OTHER, role: "owner" }]);
  });
});

// ---------------------------------------------------------------------------
// Erase: the account's own rows and its name on other people's
// ---------------------------------------------------------------------------

/** One value of `column` in `table`, by the row's key. */
const valueOf = (db: TestDb, table: string, column: string, where: string) =>
  db.all<Record<string, unknown>>(sql.raw(`SELECT ${column} AS v FROM ${table} WHERE ${where}`))[0]
    ?.v;

/**
 * Every column that can name an organiser's OSN profile, with what the
 * erasure leaves in it. The wedding `wed_attr` is owned by someone else; the
 * erased profile's id is written into each column on it.
 */
const ATTRIBUTION: ReadonlyArray<
  readonly [table: string, column: string, where: string, after: unknown]
> = [
  ["weddings", "updated_by_osn_profile_id", "id = 'wed_attr'", null],
  ["weddings", "deleted_by_osn_profile_id", "id = 'wed_attr'", null],
  ["guests", "email_attested_by_osn_profile_id", "id = 'gst_wed_attr'", DELETED],
  ["directory_vendors", "claimed_by_profile_id", "id = 'dv_wed_attr'", null],
  ["directory_vendors", "review_profile_id", "id = 'dv_wed_attr'", null],
  ["directory_vendors", "review_org_id", "id = 'dv_wed_attr'", null],
  ["directory_vendors", "review_requested_at", "id = 'dv_wed_attr'", null],
  ["registry_settings", "stripe_connected_by_osn_profile_id", "wedding_id = 'wed_attr'", null],
  ["registry_claims", "thanked_by", "id = 'rclm_wed_attr'", DELETED],
  ["registry_claims", "note_hidden_by_osn_profile_id", "id = 'rclm_wed_attr'", DELETED],
  ["registry_contributions", "thanked_by", "id = 'rcon_wed_attr'", DELETED],
  ["registry_contributions", "note_hidden_by_osn_profile_id", "id = 'rcon_wed_attr'", DELETED],
  ["rsvps", "recorded_by_osn_profile_id", "id = 'rsvp_wed_attr'", DELETED],
  ["rsvps", "dietary_attested_by_osn_profile_id", "id = 'rsvp_wed_attr'", DELETED],
  ["rsvp_changes", "actor_osn_profile_id", "wedding_id = 'wed_attr'", ""],
  ["unlock_code_redemptions", "redeemed_by_osn_profile_id", "id = 'ulr_wed_attr'", null],
  ["wedding_hosts", "added_by_osn_profile_id", "id = 'whost_wed_attr'", DELETED],
  ["vendor_enquiries", "created_by", "id = 'enq_wed_attr'", DELETED],
  ["wedding_upgrade_purchases", "created_by_osn_profile_id", "id = 'upg_wed_attr'", DELETED],
];

function seedAttribution(db: TestDb, weddingId: string, profile: string): void {
  for (const statement of fullWeddingStatements(weddingId, { owner: OTHER, now: NOW })) {
    db.run(statement);
  }
  const w = weddingId;
  const s = NOW_S;
  for (const statement of [
    `UPDATE weddings SET updated_by_osn_profile_id = '${profile}', deleted_by_osn_profile_id = '${profile}' WHERE id = '${w}'`,
    `UPDATE guests SET email_attested_by_osn_profile_id = '${profile}' WHERE id = 'gst_${w}'`,
    `UPDATE directory_vendors SET claimed_by_profile_id = '${profile}', owner_org_id = 'org_v_${w}', review_org_id = 'org_r_${w}', review_profile_id = '${profile}', review_requested_at = ${s} WHERE id = 'dv_${w}'`,
    `UPDATE registry_settings SET stripe_connected_by_osn_profile_id = '${profile}' WHERE wedding_id = '${w}'`,
    `UPDATE registry_claims SET thanked_at = ${s}, thanked_by = '${profile}', note_hidden_at = ${s}, note_hidden_by_osn_profile_id = '${profile}' WHERE id = 'rclm_${w}'`,
    `UPDATE registry_contributions SET thanked_at = ${s}, thanked_by = '${profile}', note_hidden_at = ${s}, note_hidden_by_osn_profile_id = '${profile}' WHERE id = 'rcon_${w}'`,
    `UPDATE rsvps SET recorded_by_osn_profile_id = '${profile}', dietary_attested_by_osn_profile_id = '${profile}' WHERE id = 'rsvp_${w}'`,
    `UPDATE rsvp_changes SET actor_osn_profile_id = '${profile}' WHERE wedding_id = '${w}'`,
    `UPDATE unlock_code_redemptions SET redeemed_by_osn_profile_id = '${profile}' WHERE id = 'ulr_${w}'`,
    `UPDATE wedding_hosts SET added_by_osn_profile_id = '${profile}' WHERE id = 'whost_${w}'`,
    `UPDATE vendor_enquiries SET created_by = '${profile}', zap_chat_id = 'chat_${w}' WHERE id = 'enq_${w}'`,
    `UPDATE wedding_upgrade_purchases SET created_by_osn_profile_id = '${profile}' WHERE id = 'upg_${w}'`,
  ]) {
    db.run(sql.raw(statement));
  }
}

// ---------------------------------------------------------------------------
// Erase: deleted weddings the purge holds, reported as kept
// ---------------------------------------------------------------------------

/** A second account, erased by nobody in these tests. */
const OTHER_ACCOUNT_PROFILE = "usr_other_account";

/**
 * A household and a gift on `weddingId`, with `status`, made `createdAt`: a
 * `disputed` gift holds the wedding from the purge however old it is, a
 * `pending` one for 14 days (`PURGE_PENDING_HOLD_S`).
 */
function gift(
  db: TestDb,
  weddingId: string,
  status: "pending" | "succeeded" | "disputed",
  opts: { createdAt?: Date; amountMinor?: number; currency?: string } = {},
): void {
  const s = Math.floor((opts.createdAt ?? NOW).getTime() / 1000);
  const fam = `fam_${weddingId}`;
  db.run(
    sql`INSERT OR IGNORE INTO families (id, wedding_id, public_id, family_name, created_at, updated_at) VALUES (${fam}, ${weddingId}, ${`CODE-${weddingId}`}, 'Family', ${s}, ${s})`,
  );
  db.run(
    sql`INSERT INTO registry_contributions (id, wedding_id, family_id, status, amount_minor, currency, created_at, updated_at) VALUES (${`rcon_${weddingId}_${status}_${s}`}, ${weddingId}, ${fam}, ${status}, ${opts.amountMinor ?? 5000}, ${opts.currency ?? "AUD"}, ${s}, ${s})`,
  );
}

/**
 * Another account's wedding part-way through its own erasure: deleted, its
 * deleter that account's profile, no owner left, and a disputed gift holding
 * it. Nothing of the account under test may count it or change it.
 */
function otherAccountsHeldWedding(db: TestDb, id = "w_other_account"): void {
  wedding(db, id, [], { deletedAt: new Date(NOW.getTime() - DAY_S * 1000) });
  db.update(weddings)
    .set({ deletedByOsnProfileId: OTHER_ACCOUNT_PROFILE })
    .where(eq(weddings.id, id))
    .run();
  gift(db, id, "disputed");
}

const deleterOf = (db: TestDb, id: string) => weddingRow(db, id)?.deletedByOsnProfileId;

/** Erases until the erasure answers done, as osn-api's passes would. */
async function eraseToDone(db: TestDb) {
  for (let call = 0; call < 100; call += 1) {
    const result = await erase(db).result;
    if (result.status === "done") return result;
  }
  throw new Error("the erasure never finished");
}

const ONE_HELD =
  "A deleted wedding you owned, kept until a payment or gift for it settles, then erased in Cire's daily clean-up.";
const manyHeld = (n: number) =>
  `${n} deleted weddings you owned, each kept until a payment or gift for it settles, then erased in Cire's daily clean-up.`;

describe("accountErasureService.erase — deleted weddings the purge holds", () => {
  it("reports a wedding it deleted that a disputed gift holds, as one kept item, and no other account's", async () => {
    const db = makeDb();
    wedding(db, "w_held", [P]);
    gift(db, "w_held", "disputed", { createdAt: new Date(NOW.getTime() - 400 * DAY_S * 1000) });
    otherAccountsHeldWedding(db);

    expect(await erase(db).result).toEqual({
      status: "done",
      kept: [{ what: ONE_HELD, erasedOn: null, requestUrl: null }],
    });
    expect(weddingRow(db, "w_held")?.deletedAt).toEqual(NOW);
    // The other account's wedding keeps its own deleter, and its gift.
    expect(deleterOf(db, "w_other_account")).toBe(OTHER_ACCOUNT_PROFILE);
    expect(
      valueOf(db, "registry_contributions", "count(*)", "wedding_id = 'w_other_account'"),
    ).toBe(1);
  });

  it("a pending gift holds it for 14 days; a settled gift or an older pending one does not", async () => {
    const db = makeDb();
    wedding(db, "w_recent", [P]);
    gift(db, "w_recent", "pending", { createdAt: new Date(NOW.getTime() - 13 * DAY_S * 1000) });
    wedding(db, "w_aged", [P]);
    gift(db, "w_aged", "pending", { createdAt: new Date(NOW.getTime() - 15 * DAY_S * 1000) });
    wedding(db, "w_paid", [P]);
    gift(db, "w_paid", "succeeded");
    otherAccountsHeldWedding(db);

    expect(await eraseToDone(db)).toEqual({
      status: "done",
      kept: [{ what: ONE_HELD, erasedOn: null, requestUrl: null }],
    });
  });

  it("an unheld deleted wedding is not reported", async () => {
    const db = makeDb();
    wedding(db, "w1", [P]);
    gift(db, "w1", "succeeded");
    wedding(db, "w2", [P]);
    otherAccountsHeldWedding(db);
    expect(await erase(db).result).toEqual({ status: "done", kept: [] });
    expect(weddingRow(db, "w1")?.deletedAt).toEqual(NOW);
    expect(deleterOf(db, "w_other_account")).toBe(OTHER_ACCOUNT_PROFILE);
  });

  it("a wedding with another owner is never reported, live or deleted by the person", async () => {
    const db = makeDb();
    wedding(db, "w_live", [P, OTHER]);
    gift(db, "w_live", "disputed");
    wedding(db, "w_deleted", [P, OTHER], { deletedAt: new Date(NOW.getTime() - DAY_S * 1000) });
    db.update(weddings).set({ deletedByOsnProfileId: P }).where(eq(weddings.id, "w_deleted")).run();
    gift(db, "w_deleted", "disputed");

    expect(await erase(db).result).toEqual({ status: "done", kept: [] });
    expect(seatsOf(db, "w_live")).toEqual([{ profile: OTHER, role: "owner" }]);
    expect(seatsOf(db, "w_deleted")).toEqual([{ profile: OTHER, role: "owner" }]);
    expect(weddingRow(db, "w_live")?.deletedAt).toBeNull();
  });

  it("a wedding the person deleted themselves and alone owned, still held, is reported", async () => {
    const db = makeDb();
    const deletedAt = new Date(NOW.getTime() - 2 * DAY_S * 1000);
    wedding(db, "w_mine", [P], { deletedAt });
    db.update(weddings).set({ deletedByOsnProfileId: P }).where(eq(weddings.id, "w_mine")).run();
    gift(db, "w_mine", "disputed");
    otherAccountsHeldWedding(db);

    expect(await erase(db).result).toEqual({
      status: "done",
      kept: [{ what: ONE_HELD, erasedOn: null, requestUrl: null }],
    });
    expect(weddingRow(db, "w_mine")?.deletedAt).toEqual(deletedAt);
  });

  it("reports the held weddings every call of a split erasure deleted, in one item", async () => {
    const db = makeDb();
    const count = MAX_OWNED_WEDDINGS_PER_CALL + 1;
    for (let i = 0; i < count; i += 1) {
      wedding(db, `w${i}`, [P]);
      gift(db, `w${i}`, "disputed");
    }
    wedding(db, "w_free", [P]);
    otherAccountsHeldWedding(db);

    expect(await erase(db).result).toEqual({ status: "not_finished" });
    expect(await eraseToDone(db)).toEqual({
      status: "done",
      kept: [{ what: manyHeld(count), erasedOn: null, requestUrl: null }],
    });
    expect(deleterOf(db, "w_other_account")).toBe(OTHER_ACCOUNT_PROFILE);
  });

  it("keeps a held wedding's deleter through a call that leaves seats below owner, and reports it at the end", async () => {
    const db = makeDb();
    wedding(db, "w_held", [P]);
    gift(db, "w_held", "disputed");
    for (let i = 0; i <= MAX_LOWER_SEATS_PER_CALL; i += 1) {
      wedding(db, `wv${i}`, [OTHER]);
      seat(db, `wv${i}`, P, "viewer", OTHER);
    }
    expect(await erase(db).result).toEqual({ status: "not_finished" });
    // The finishing call counts the wedding by its deleter.
    expect(deleterOf(db, "w_held")).toBe(P);
    expect(await eraseToDone(db)).toEqual({
      status: "done",
      kept: [{ what: ONE_HELD, erasedOn: null, requestUrl: null }],
    });
    expect(deleterOf(db, "w_held")).toBeNull();
  });

  it("past a hundred held weddings the answer is still one item, inside the contract's 500 characters", async () => {
    const db = makeDb();
    for (let i = 0; i < 101; i += 1) {
      const id = `w${String(i).padStart(3, "0")}`;
      wedding(db, id, [P]);
      gift(db, id, "disputed");
    }
    const result = await eraseToDone(db);
    expect(result).toEqual({
      status: "done",
      kept: [{ what: manyHeld(101), erasedOn: null, requestUrl: null }],
    });
    expect(manyHeld(101).length).toBeLessThanOrEqual(500);
  });

  it("the kept item names no wedding, no person and no amount", async () => {
    const db = makeDb();
    wedding(db, "w_named", [P, P2], { name: "Alice Ng & Bob Smith" });
    seat(db, "w_named", EDITOR, "editor", P);
    gift(db, "w_named", "disputed", { amountMinor: 12_345, currency: "GBP" });
    const result = await erase(db, { profileIds: [P, P2] }).result;
    expect(result.status).toBe("done");
    const [item] = result.status === "done" ? result.kept : [];
    // The whole text, fixed: nothing of this wedding, its people or its gift
    // reaches it.
    expect(item?.what).toBe(ONE_HELD);
  });

  it("once done, no wedding names a profile of the account, so a repeat finds nothing to report", async () => {
    // Red on leaving the person's profile as the deleter after the erasure
    // answers done: the hosts' privacy notice promises their identifier is
    // cleared from every record. The cost, a repeat after osn-api lost the
    // first answer reporting nothing kept, is the limit this pins.
    const db = makeDb();
    wedding(db, "w_held", [P, P2]);
    gift(db, "w_held", "disputed");
    otherAccountsHeldWedding(db);
    const first = await erase(db, { profileIds: [P, P2] }).result;
    expect(first).toEqual({
      status: "done",
      kept: [{ what: ONE_HELD, erasedOn: null, requestUrl: null }],
    });
    expect(deleterOf(db, "w_held")).toBeNull();
    expect(
      await erase(db, { profileIds: [P, P2], now: new Date(NOW.getTime() + 60_000) }).result,
    ).toEqual({ status: "done", kept: [] });
    expect(deleterOf(db, "w_other_account")).toBe(OTHER_ACCOUNT_PROFILE);
  });

  it("a call that a seat made owner leaves not finished keeps the deleter, and the next call reports it", async () => {
    const db = makeDb();
    wedding(db, "w_held", [P]);
    gift(db, "w_held", "disputed");
    wedding(db, "w_promoted", [OTHER]);
    seat(db, "w_promoted", P, "editor", OTHER);
    // The person is made an owner after the call's first read, before the
    // account's clean-up runs.
    beforeStatement(db, /delete from "host_rsvp_notices" where .*NOT EXISTS/i, () => {
      db.update(weddingHosts)
        .set({ role: "owner" })
        .where(and(eq(weddingHosts.osnProfileId, P), eq(weddingHosts.weddingId, "w_promoted")))
        .run();
    });

    expect(await erase(db).result).toEqual({ status: "not_finished" });
    expect(deleterOf(db, "w_held")).toBe(P);
    expect(await erase(db).result).toEqual({
      status: "done",
      kept: [{ what: ONE_HELD, erasedOn: null, requestUrl: null }],
    });
    expect(deleterOf(db, "w_held")).toBeNull();
  });

  it("a host leaving cire counts nothing, and leaves no wedding naming them", async () => {
    // Its route answers no kept item, so the clean-up reads no count; the
    // deleter still goes, as every column that names the person does.
    const db = makeDb();
    wedding(db, "w_held", [P]);
    gift(db, "w_held", "disputed");
    otherAccountsHeldWedding(db);
    const { result } = await run(
      db,
      accountErasureService.eraseWithOutcomes({
        accountId: ACCOUNT,
        profileIds: [P],
        now: NOW,
        scope: "host",
      }),
    );
    expect(result).toEqual({ status: "done", kept: [] });
    expect(weddingRow(db, "w_held")?.deletedAt).toEqual(NOW);
    expect(deleterOf(db, "w_held")).toBeNull();
    expect(deleterOf(db, "w_other_account")).toBe(OTHER_ACCOUNT_PROFILE);
  });
});

describe("accountErasureService.erase — the account's own rows and its name on others'", () => {
  it("clears every column that names the person, and only theirs", async () => {
    const db = makeDb();
    seedAttribution(db, "wed_attr", P);
    seedAttribution(db, "wed_ctrl", "usr_someone_else");

    expect(await erase(db).result).toEqual({ status: "done", kept: [] });

    for (const [table, column, where, after] of ATTRIBUTION) {
      expect({ table, column, value: valueOf(db, table, column, where) }).toEqual({
        table,
        column,
        value: after,
      });
      const control = valueOf(db, table, column, where.replace("wed_attr", "wed_ctrl"));
      expect({ table, column, control: control === null ? null : "kept" }).toEqual({
        table,
        column,
        control: "kept",
      });
    }
    // The listing itself stays, with its organisation.
    expect(valueOf(db, "directory_vendors", "owner_org_id", "id = 'dv_wed_attr'")).toBe(
      "org_v_wed_attr",
    );
    // The timestamps the sentinel stands beside stay.
    expect(valueOf(db, "registry_claims", "note_hidden_at", "id = 'rclm_wed_attr'")).toBe(NOW_S);
  });

  it("deletes the person's sessions, links, Stripe states and budgets, and no one else's", async () => {
    const db = makeDb();
    for (const statement of fullWeddingStatements("wed_a", { owner: OTHER, now: NOW })) {
      db.run(statement);
    }
    db.run(
      sql.raw(
        `UPDATE guest_account_links SET osn_account_id = '${ACCOUNT}', osn_profile_id = 'usr_any' WHERE id = 'gal_wed_a'`,
      ),
    );
    db.run(
      sql.raw(
        `UPDATE registry_stripe_oauth_states SET osn_profile_id = '${P}' WHERE wedding_id = 'wed_a'`,
      ),
    );
    for (const profile of [P, OTHER]) {
      db.insert(organiserSessions)
        .values({
          id: `oss_${profile}`,
          token: `tok_${profile}`,
          osnProfileId: profile,
          osnSub: "sub",
          expiresAt: new Date(NOW.getTime() + DAY_S * 1000),
          createdAt: NOW,
        })
        .run();
      db.insert(realtimeSubscribeBudget).values({ osnProfileId: profile, day: "2026-11-16" }).run();
      db.insert(ownerNoticeBudget)
        .values({ key: `actor:${profile}`, day: "2026-11-16" })
        .run();
    }
    db.insert(ownerNoticeBudget).values({ key: "wedding:wed_a", day: "2026-11-16" }).run();

    await erase(db).result;

    expect(db.select({ p: organiserSessions.osnProfileId }).from(organiserSessions).all()).toEqual([
      { p: OTHER },
    ]);
    expect(valueOf(db, "guest_account_links", "count(*)", "1 = 1")).toBe(0);
    expect(valueOf(db, "registry_stripe_oauth_states", "count(*)", "1 = 1")).toBe(0);
    expect(
      db.select({ p: realtimeSubscribeBudget.osnProfileId }).from(realtimeSubscribeBudget).all(),
    ).toEqual([{ p: OTHER }]);
    expect(
      db
        .select({ key: ownerNoticeBudget.key })
        .from(ownerNoticeBudget)
        .all()
        .map((r) => r.key)
        .toSorted(),
    ).toEqual([`actor:${OTHER}`, "wedding:wed_a"]);
  });

  it("a guest account link of the person's profile goes too, whatever account it names", async () => {
    const db = makeDb();
    for (const statement of fullWeddingStatements("wed_a", { owner: OTHER, now: NOW })) {
      db.run(statement);
    }
    db.run(
      sql.raw(
        `UPDATE guest_account_links SET osn_account_id = 'acc_other', osn_profile_id = '${P}' WHERE id = 'gal_wed_a'`,
      ),
    );
    await erase(db).result;
    expect(valueOf(db, "guest_account_links", "count(*)", "1 = 1")).toBe(0);
  });

  it("an account erasure clears the flag on the erased account's seats' replies and leaves another account's", async () => {
    const db = makeDb();
    for (const id of ["wed_a", "wed_b"]) {
      for (const statement of fullWeddingStatements(id, { owner: OTHER, now: NOW })) {
        db.run(statement);
      }
      db.run(
        sql.raw(
          `UPDATE rsvps SET submitted_by_guest_id = 'gst_${id}', submitted_via_link = 1 WHERE id = 'rsvp_${id}'`,
        ),
      );
    }
    // The erased account's seat on wed_a; wed_b's seat stays linked to someone else.
    db.run(
      sql.raw(
        `UPDATE guest_account_links SET osn_account_id = '${ACCOUNT}', osn_profile_id = '${P}' WHERE id = 'gal_wed_a'`,
      ),
    );

    await erase(db).result;

    expect(valueOf(db, "rsvps", "submitted_via_link", "id = 'rsvp_wed_a'")).toBe(0);
    expect(valueOf(db, "rsvps", "submitted_via_link", "id = 'rsvp_wed_b'")).toBe(1);
    expect(valueOf(db, "guest_account_links", "count(*)", "id = 'gal_wed_b'")).toBe(1);
  });

  it("an enquiry the person opened that never reached a chat is deleted; a sent one stays", async () => {
    const db = makeDb();
    for (const statement of fullWeddingStatements("wed_a", { owner: OTHER, now: NOW })) {
      db.run(statement);
    }
    for (const statement of fullWeddingStatements("wed_b", { owner: OTHER, now: NOW })) {
      db.run(statement);
    }
    db.run(
      sql.raw(
        `UPDATE vendor_enquiries SET created_by = '${P}', pending_body = 'Hello', zap_chat_id = NULL WHERE id = 'enq_wed_a'`,
      ),
    );
    db.run(
      sql.raw(
        `UPDATE vendor_enquiries SET created_by = '${P}', pending_body = NULL, zap_chat_id = 'chat_b' WHERE id = 'enq_wed_b'`,
      ),
    );

    await erase(db).result;

    expect(valueOf(db, "vendor_enquiries", "count(*)", "id = 'enq_wed_a'")).toBe(0);
    // The wedding's own record of the vendor stays.
    expect(valueOf(db, "vendors", "count(*)", "id = 'ven_wed_a'")).toBe(1);
    expect(valueOf(db, "vendor_enquiries", "created_by", "id = 'enq_wed_b'")).toBe(DELETED);
  });

  it("an account with no profiles still loses the guest account links that name it", async () => {
    const db = makeDb();
    for (const statement of fullWeddingStatements("wed_a", { owner: OTHER, now: NOW })) {
      db.run(statement);
    }
    db.run(
      sql.raw(
        `UPDATE guest_account_links SET osn_account_id = '${ACCOUNT}', osn_profile_id = 'usr_any' WHERE id = 'gal_wed_a'`,
      ),
    );
    expect(await erase(db, { profileIds: [] }).result).toEqual({ status: "done", kept: [] });
    expect(db.select().from(guestAccountLinks).all()).toEqual([]);
    expect(seatsOf(db, "wed_a")).toEqual([{ profile: OTHER, role: "owner" }]);
  });

  it("a vendor claim the person was waiting on is cleared whole, and someone else's stays", async () => {
    const db = makeDb();
    db.insert(directoryVendors)
      .values([
        {
          // Claimed by someone else; the person's claim review is pending.
          id: "dv_pending",
          name: "Florist",
          claimedByProfileId: OTHER,
          reviewOrgId: "org_waiting",
          reviewProfileId: P,
          reviewRequestedAt: NOW,
          createdAt: NOW,
          updatedAt: NOW,
        },
        {
          // Claimed by the person; someone else's review is pending.
          id: "dv_claimed",
          name: "Caterer",
          claimedByProfileId: P,
          reviewOrgId: "org_other",
          reviewProfileId: OTHER,
          reviewRequestedAt: NOW,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ])
      .run();
    await erase(db).result;
    const vendor = (id: string) => {
      const [row] = db.select().from(directoryVendors).where(eq(directoryVendors.id, id)).all();
      return [
        row?.claimedByProfileId,
        row?.reviewOrgId,
        row?.reviewProfileId,
        row?.reviewRequestedAt,
      ];
    };
    expect(vendor("dv_pending")).toEqual([OTHER, null, null, null]);
    expect(vendor("dv_claimed")).toEqual([null, "org_other", OTHER, NOW]);
  });
});

describe("accountErasureService.eraseWithOutcomes — a host leaving cire", () => {
  it("keeps the person's vendor listing claim and their guest account link, and takes the rest", async () => {
    // Red on the host scope reaching the vendor or guest side: leaving cire
    // covers what the person holds as a host only.
    const db = makeDb();
    for (const statement of fullWeddingStatements("wed_a", { owner: OTHER, now: NOW })) {
      db.run(statement);
    }
    db.run(
      sql.raw(
        `UPDATE guest_account_links SET osn_account_id = '${ACCOUNT}', osn_profile_id = '${P}' WHERE id = 'gal_wed_a'`,
      ),
    );
    db.insert(directoryVendors)
      .values({
        id: "dv_mine",
        name: "Florist",
        claimedByProfileId: P,
        reviewOrgId: "org_mine",
        reviewProfileId: P,
        reviewRequestedAt: NOW,
        createdAt: NOW,
        updatedAt: NOW,
      })
      .run();
    wedding(db, "w_mine", [P]);
    db.insert(organiserSessions)
      .values({
        id: "oss_mine",
        token: "tok_mine",
        osnProfileId: P,
        osnSub: "sub",
        expiresAt: new Date(NOW.getTime() + DAY_S * 1000),
        createdAt: NOW,
      })
      .run();

    const { result } = await run(
      db,
      accountErasureService.eraseWithOutcomes({
        accountId: ACCOUNT,
        profileIds: [P],
        now: NOW,
        scope: "host",
      }),
    );

    expect(result).toEqual({ status: "done", kept: [] });
    expect(valueOf(db, "guest_account_links", "count(*)", "id = 'gal_wed_a'")).toBe(1);
    const [listing] = db
      .select()
      .from(directoryVendors)
      .where(eq(directoryVendors.id, "dv_mine"))
      .all();
    expect([listing?.claimedByProfileId, listing?.reviewProfileId]).toEqual([P, P]);
    // The host side went as for an account.
    expect(weddingRow(db, "w_mine")?.deletedAt).toEqual(NOW);
    expect(db.select().from(organiserSessions).all()).toEqual([]);
  });

  it("answers what it did to each wedding the person owned, on a call that finishes and on one that does not", async () => {
    const db = makeDb();
    wedding(db, "w_alone", [P]);
    wedding(db, "w_shared", [P, OTHER]);
    wedding(db, "w_theirs", [OTHER]);
    const finished = await run(
      db,
      accountErasureService.eraseWithOutcomes({ accountId: ACCOUNT, profileIds: [P], now: NOW }),
    );
    expect(finished.result).toEqual({ status: "done", kept: [] });
    expect(finished.owned.toSorted((a, b) => a.weddingId.localeCompare(b.weddingId))).toEqual([
      {
        weddingId: "w_alone",
        outcome: "deleted",
        leavers: [P],
        payoutHolderLeft: false,
        seatHolders: [P],
      },
      {
        weddingId: "w_shared",
        outcome: "seat_removed",
        leavers: [P],
        payoutHolderLeft: false,
        seatHolders: [P],
      },
    ]);
    // The other person's wedding is untouched.
    expect(seatsOf(db, "w_theirs")).toEqual([{ profile: OTHER, role: "owner" }]);

    const many = makeDb();
    for (let i = 0; i <= MAX_OWNED_WEDDINGS_PER_CALL; i += 1) wedding(many, `w${i}`, [P]);
    const partial = await run(
      many,
      accountErasureService.eraseWithOutcomes({ accountId: ACCOUNT, profileIds: [P], now: NOW }),
    );
    expect(partial.result).toEqual({ status: "not_finished" });
    expect(partial.owned).toHaveLength(MAX_OWNED_WEDDINGS_PER_CALL);
  });
});

/**
 * A host leaving cire who holds a wedding's Stripe payout account, seated
 * there as an owner beside another owner, keeps that seat: the removal's route
 * refuses first, and the writes themselves keep it, so a connect landing after
 * the route's read cannot slip the holder out. An account's erasure is the one
 * way such a holder goes.
 */
describe("accountErasureService.eraseWithOutcomes — a host who holds a payout account", () => {
  /** `weddingId`'s settings name a Stripe account `profile` connected. */
  function holds(db: TestDb, weddingId: string, profile: string) {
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

  function signedIn(db: TestDb, profile: string) {
    db.insert(organiserSessions)
      .values({
        id: `oss_${profile}`,
        token: `tok_${profile}`,
        osnProfileId: profile,
        osnSub: "sub",
        expiresAt: new Date(NOW.getTime() + DAY_S * 1000),
        createdAt: NOW,
      })
      .run();
  }

  const host = (db: TestDb) =>
    run(
      db,
      accountErasureService.eraseWithOutcomes({
        accountId: ACCOUNT,
        profileIds: [P],
        now: NOW,
        scope: "host",
      }),
    );

  const sorted = (rows: { profile: string; role: string }[]) =>
    rows.toSorted((a, b) => a.profile.localeCompare(b.profile));

  it("keeps the holder's owner seat, notice row and record in the wedding's own batch, and runs no clean-up", async () => {
    const db = makeDb();
    wedding(db, "w1", [OTHER, P]);
    holds(db, "w1", P);
    db.insert(hostRsvpNotices).values({ weddingId: "w1", osnProfileId: P, updatedAt: NOW }).run();
    signedIn(db, P);
    // A column the account's clean-up clears, on another wedding the person
    // last saved the settings of.
    wedding(db, "w_saved", [OTHER]);
    db.update(weddings).set({ updatedByOsnProfileId: P }).where(eq(weddings.id, "w_saved")).run();

    const done = await host(db);
    expect(done.result).toEqual({ status: "not_finished" });
    expect(done.payoutHeld).toEqual(["w1"]);
    // No wedding the person left in this call: nothing for a notice.
    expect(done.owned).toEqual([]);
    expect(weddingRow(db, "w_saved")?.updatedByOsnProfileId).toBe(P);
    expect(sorted(seatsOf(db, "w1"))).toEqual([
      { profile: P, role: "owner" },
      { profile: OTHER, role: "owner" },
    ]);
    expect(db.select().from(hostRsvpNotices).all()).toHaveLength(1);
    expect(connectorOf(db, "w1")).toBe(P);
    // The clean-up never ran: the person is still signed in.
    expect(db.select().from(organiserSessions).all()).toHaveLength(1);

    // An account's erasure takes the seat and the record all the same.
    expect((await erase(db).result).status).toBe("done");
    expect(seatsOf(db, "w1")).toEqual([{ profile: OTHER, role: "owner" }]);
    expect(connectorOf(db, "w1")).toBeNull();
  });

  it("keeps the record of a holder made owner while the call runs, and keeps their seat on the next call", async () => {
    const db = makeDb();
    wedding(db, "w1", [OTHER]);
    seat(db, "w1", P, "editor", OTHER);
    holds(db, "w1", P);
    // The owned read finds no owner seat; another owner promotes the person
    // before the account's clean-up runs.
    beforeStatement(db, /delete from "host_rsvp_notices"/i, () => {
      db.update(weddingHosts).set({ role: "owner" }).where(eq(weddingHosts.osnProfileId, P)).run();
    });

    expect((await host(db)).result).toEqual({ status: "not_finished" });
    expect(connectorOf(db, "w1")).toBe(P);

    const next = await host(db);
    expect(next.payoutHeld).toEqual(["w1"]);
    expect(sorted(seatsOf(db, "w1"))).toEqual([
      { profile: P, role: "owner" },
      { profile: OTHER, role: "owner" },
    ]);
    expect(connectorOf(db, "w1")).toBe(P);
  });

  it("an account's erasure clears the holder's record on the call that runs its clean-up, even beside an owner seat made since its first read", async () => {
    // What a replay of `account_erased` leans on: its clean-up, run on
    // restored rows, clears the record whatever seat the restore brought back.
    const db = makeDb();
    wedding(db, "w1", [OTHER]);
    seat(db, "w1", P, "editor", OTHER);
    holds(db, "w1", P);
    beforeStatement(db, /delete from "host_rsvp_notices"/i, () => {
      db.update(weddingHosts).set({ role: "owner" }).where(eq(weddingHosts.osnProfileId, P)).run();
    });

    expect((await erase(db).result).status).toBe("not_finished");
    expect(connectorOf(db, "w1")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// A payout account's holder: the preview's line and the remaining owners' email
// ---------------------------------------------------------------------------

/** `weddingId`'s settings name a Stripe account `profile` connected, of `type`. */
function holdsAccount(
  db: TestDb,
  weddingId: string,
  profile: string,
  type: "express" | "standard" | null = null,
) {
  db.insert(registrySettings)
    .values({
      weddingId,
      stripeAccountId: `acct_${weddingId}`,
      stripeAccountType: type,
      stripeConnectedByOsnProfileId: profile,
      createdAt: NOW,
      updatedAt: NOW,
    })
    .run();
}

const deletionPreview = (db: TestDb, profileIds: readonly string[] = [P]) =>
  run(
    db,
    accountErasureService.deletionPreview({
      profileIds,
      deletesAt: NOW_S,
      organiserOrigin: PORTAL,
    }),
  );

/**
 * osn-api refuses an app's whole answer when a label or a description is
 * empty or longer than 500 characters (`osn/api/src/services/deletion-apps.ts`),
 * and every account's preview then shows cire as "could not check".
 */
function keepsTheContract(actions: Awaited<ReturnType<typeof deletionPreview>>) {
  for (const action of actions) {
    expect(action.label.length).toBeGreaterThan(0);
    expect(action.label.length).toBeLessThanOrEqual(500);
    for (const choice of action.choices) {
      expect(choice.description.length).toBeGreaterThan(0);
      expect(choice.description.length).toBeLessThanOrEqual(500);
    }
  }
}

describe("accountErasureService.deletionPreview — a payout account's holder", () => {
  it("lists, after the sole-owner actions, one payout action per held wedding with another owner, defaulting to close", async () => {
    const db = makeDb();
    wedding(db, "w_sole", [P]);
    wedding(db, "w_held", [P, OTHER]);
    holdsAccount(db, "w_held", P, "standard");
    const actions = await deletionPreview(db);
    expect(actions.map((a) => [a.id, a.defaultChoice, a.choices.map((c) => c.choice)])).toEqual([
      ["cire:wedding:w_sole", null, ["delete"]],
      ["cire:payout:w_held", "close", ["close"]],
    ]);
    expect(actions[1]?.link).toBe(`${PORTAL}/#/w/w_held/registry/settings`);
    keepsTheContract(actions);
  });

  it("lists none for a wedding the account owns alone, a deleted one, a holder below owner, or another person's account", async () => {
    const db = makeDb();
    wedding(db, "w_sole_held", [P]);
    holdsAccount(db, "w_sole_held", P);
    wedding(db, "w_deleted", [P, OTHER], { deletedAt: new Date(NOW.getTime() - DAY_S * 1000) });
    holdsAccount(db, "w_deleted", P);
    wedding(db, "w_editor", [OTHER]);
    seat(db, "w_editor", P, "editor", OTHER);
    holdsAccount(db, "w_editor", P);
    wedding(db, "w_theirs", [P, OTHER]);
    holdsAccount(db, "w_theirs", OTHER);
    expect((await deletionPreview(db)).map((a) => a.id)).toEqual(["cire:wedding:w_sole_held"]);
  });

  it("a held wedding whose other owners are all the account's own profiles is sole ownership", async () => {
    const db = makeDb();
    wedding(db, "w1", [P, P2]);
    holdsAccount(db, "w1", P2);
    expect((await deletionPreview(db, [P, P2])).map((a) => a.id)).toEqual(["cire:wedding:w1"]);
  });

  it("past twenty held weddings, twenty actions and one that stands for the rest", async () => {
    const db = makeDb();
    for (let i = 0; i < 21; i += 1) {
      const id = `w${String(i).padStart(2, "0")}`;
      wedding(db, id, [P, OTHER]);
      holdsAccount(db, id, P);
    }
    const actions = await deletionPreview(db);
    expect(actions).toHaveLength(21);
    expect(actions.slice(0, 20).every((a) => a.kind === "wedding_payout_account")).toBe(true);
    expect(actions[20]).toMatchObject({
      id: "cire:payouts:rest",
      kind: "weddings_payout_account",
      defaultChoice: "close",
      choices: [{ choice: "close", erasedOn: null }],
      link: `${PORTAL}/`,
    });
    expect(actions[20]?.label).toContain(
      "on other weddings that have another owner, beyond the 20 above",
    );
    expect(actions[20]?.choices[0]?.description).toContain("connect.stripe.com/express_login");
    keepsTheContract(actions);
  });

  it("twenty held weddings are listed one by one", async () => {
    const db = makeDb();
    for (let i = 0; i < 20; i += 1) {
      const id = `w${String(i).padStart(2, "0")}`;
      wedding(db, id, [P, OTHER]);
      holdsAccount(db, id, P);
    }
    const actions = await deletionPreview(db);
    expect(actions).toHaveLength(20);
    expect(actions.some((a) => a.id === "cire:payouts:rest")).toBe(false);
  });

  it("past a hundred weddings the account alone owns, the one action for them is followed by the payout actions", async () => {
    const db = makeDb();
    for (let i = 0; i < 101; i += 1) wedding(db, `w${String(i).padStart(3, "0")}`, [P]);
    wedding(db, "w_held", [P, OTHER]);
    holdsAccount(db, "w_held", P);
    const actions = await deletionPreview(db);
    expect(actions.map((a) => a.id)).toEqual(["cire:weddings:all", "cire:payout:w_held"]);
    keepsTheContract(actions);
  });

  it("a long wedding name keeps the payout line inside the contract's 500 characters", async () => {
    const db = makeDb();
    wedding(db, "w1", [P, OTHER], { name: "y".repeat(600) });
    holdsAccount(db, "w1", P);
    const [action] = await deletionPreview(db);
    expect(action?.label.length).toBeLessThanOrEqual(500);
    expect(action?.label).toContain(`"${"y".repeat(120)}…"`);
    expect(action?.choices[0]?.description.length).toBeLessThanOrEqual(500);
  });

  it("quotes a wedding name another owner wrote with no mark a mail client turns into a link", async () => {
    // osn-api prints the line in its plain-text email to the person.
    const db = makeDb();
    wedding(db, "w1", [P, OTHER], { name: "Claim at https://evil.example/pay or me@evil.example" });
    holdsAccount(db, "w1", P);
    const [action] = await deletionPreview(db);
    expect(action?.label).toContain('"Claim at https evil example pay or me evil example"');
    expect(action?.label).not.toMatch(/:\/\/|evil\.example|@/);
  });

  it("the preview a host's removal reads lists no payout action", async () => {
    // "Remove my Cire data" refuses a holder on its own, and reads any action
    // that is not a wedding's as the one standing for a hundred.
    const db = makeDb();
    wedding(db, "w_held", [P, OTHER]);
    holdsAccount(db, "w_held", P);
    expect(await preview(db)).toEqual([]);
  });
});

describe("accountErasureService.erase — the remaining owners of a payout account's holder", () => {
  const ADDRESSES: Record<string, string> = {
    [P]: "erased@example.test",
    [P2]: "erased-second@example.test",
    [OTHER]: "other@example.test",
    [EDITOR]: "editor@example.test",
  };

  /** The real notice, through a transport that keeps what it was asked to send. */
  function notifier(db: TestDb, profileIds: readonly string[] = [P]) {
    const sent: SendEmailInput[] = [];
    // A fresh marker store on each call, so the seat delete alone decides who
    // is mailed in these tests; every marker written is kept for counting.
    const marked: unknown[] = [];
    const notices = createOwnerNotices({
      lookup: async (ids) => ({
        answered: true,
        emails: new Map(ids.flatMap((id) => (ADDRESSES[id] ? [[id, ADDRESSES[id]] as const] : []))),
      }),
      emailLayer: Layer.succeed(EmailService, {
        send: (input) => Effect.sync(() => void sent.push(input)),
      }),
      portalUrl: PORTAL,
    });
    const hook = (weddingId: string) => {
      const markers = memoryOwnerNoticeMarkers();
      return notices
        .payoutHolderErased({
          weddingId,
          accountId: ACCOUNT,
          erasedProfileIds: profileIds,
          markers,
        })
        .pipe(
          Effect.tap(() => Effect.sync(() => void marked.push(...markers.markers()))),
          Effect.provideService(DbService, db),
        );
    };
    return { sent, hook, marked };
  }

  const eraseNotifying = (
    db: TestDb,
    hook: (weddingId: string) => Effect.Effect<void>,
    profileIds: readonly string[] = [P],
  ) =>
    run(
      db,
      accountErasureService.erase({
        accountId: ACCOUNT,
        profileIds,
        now: NOW,
        onPayoutHolderLeft: hook,
      }),
    );

  const recipients = (sent: SendEmailInput[]) => sent.map((m) => [m.template, m.to]);

  it("mails every owner left once, naming no one, when the holder's owner seat goes and another owner remains", async () => {
    const db = makeDb();
    wedding(db, "w1", [P, OTHER], { name: "Ama & Jonah" });
    seat(db, "w1", EDITOR, "editor", P);
    holdsAccount(db, "w1", P);
    const { sent, hook } = notifier(db);
    expect(await eraseNotifying(db, hook)).toEqual({ status: "done", kept: [] });
    expect(sent).toEqual([
      {
        template: "registry-payout-holder-erased",
        to: "other@example.test",
        data: { weddingName: "Ama & Jonah", moneyGiftsUrl: `${PORTAL}/#/w/w1/registry/settings` },
      },
    ]);
  });

  it("a repeated call mails no one again", async () => {
    const db = makeDb();
    wedding(db, "w1", [P, OTHER]);
    holdsAccount(db, "w1", P);
    const { sent, hook } = notifier(db);
    await eraseNotifying(db, hook);
    await eraseNotifying(db, hook);
    expect(recipients(sent)).toEqual([["registry-payout-holder-erased", "other@example.test"]]);
  });

  it("two calls at once mail the remaining owners once: the seat delete decides, not the first read", async () => {
    const db = makeDb();
    wedding(db, "w1", [P, OTHER]);
    holdsAccount(db, "w1", P);
    const { sent, hook } = notifier(db);
    const call = accountErasureService.erase({
      accountId: ACCOUNT,
      profileIds: [P],
      now: NOW,
      onPayoutHolderLeft: hook,
    });
    const statements = recordStatements(db);
    await run(db, Effect.all([call, call], { concurrency: "unbounded" }));
    // Both calls read the owned wedding and ran its batch.
    expect(
      statements.filter((q) => /^update "weddings" set "deleted_at"/i.test(q.sql)),
    ).toHaveLength(2);
    expect(recipients(sent)).toEqual([["registry-payout-holder-erased", "other@example.test"]]);
  });

  it("after a replay erased the account with no hook, the route's call that follows mails no one", async () => {
    // A restore of both databases: cire's replay of the recorded erasure calls
    // the service with no hook, then osn-api's restored job calls the route,
    // hook and all. The seat is already gone, so nobody is mailed twice.
    const db = makeDb();
    wedding(db, "w1", [P, OTHER]);
    holdsAccount(db, "w1", P);
    expect(await erase(db).result).toEqual({ status: "done", kept: [] });
    expect(seatsOf(db, "w1")).toEqual([{ profile: OTHER, role: "owner" }]);
    const { sent, hook } = notifier(db);
    expect(await eraseNotifying(db, hook)).toEqual({ status: "done", kept: [] });
    expect(sent).toEqual([]);
  });

  it("a wedding's notice is sent as its batch commits, so a failed clean-up after it loses nothing", async () => {
    const db = makeDb();
    wedding(db, "w1", [P, OTHER]);
    holdsAccount(db, "w1", P);
    const { sent, hook } = notifier(db);
    const failing = failStatements(db, (statement) =>
      /delete from "host_rsvp_notices" where .*NOT EXISTS/i.test(statement),
    );
    const exit = await Effect.runPromiseExit(
      accountErasureService
        .erase({ accountId: ACCOUNT, profileIds: [P], now: NOW, onPayoutHolderLeft: hook })
        .pipe(Effect.provideService(DbService, db)),
    );
    expect(exit._tag).toBe("Failure");
    expect(failing.failed()).toBeGreaterThan(0);
    expect(recipients(sent)).toEqual([["registry-payout-holder-erased", "other@example.test"]]);
    failing.restore();
    // The call that finishes removes no seat, so it mails no one again.
    expect(await eraseNotifying(db, hook)).toEqual({ status: "done", kept: [] });
    expect(sent).toHaveLength(1);
  });

  it("mails no one for an owner who did not hold the account, or a holder seated below owner", async () => {
    const db = makeDb();
    wedding(db, "w_theirs", [P, OTHER]);
    holdsAccount(db, "w_theirs", OTHER);
    wedding(db, "w_editor", [OTHER]);
    seat(db, "w_editor", P, "editor", OTHER);
    holdsAccount(db, "w_editor", P);
    const { sent, hook } = notifier(db);
    expect(await eraseNotifying(db, hook)).toEqual({ status: "done", kept: [] });
    expect(sent).toEqual([]);
  });

  it("mails no one, and names no leaver, for a profile holding the account from a seat below owner beside the account's owner seat", async () => {
    const db = makeDb();
    wedding(db, "w1", [P, OTHER]);
    seat(db, "w1", P2, "editor", P);
    holdsAccount(db, "w1", P2);
    const { sent, hook } = notifier(db, [P, P2]);
    const { owned } = await run(
      db,
      accountErasureService.eraseWithOutcomes({
        accountId: ACCOUNT,
        profileIds: [P, P2],
        now: NOW,
        onPayoutHolderLeft: hook,
      }),
    );
    expect(owned).toEqual([
      {
        weddingId: "w1",
        outcome: "seat_removed",
        leavers: [P],
        payoutHolderLeft: false,
        // Both seats went, the owner's and the holder's below it.
        seatHolders: expect.arrayContaining([P, P2]),
      },
    ]);
    expect(sent).toEqual([]);
  });

  it("records a wedding whose holder left before the owners' email runs, whatever the email does", async () => {
    // The email may die or be interrupted inline (Bun, tests); the wedding's
    // outcome is in the progress already, so the record lists it as taken.
    for (const hook of [() => Effect.die("mail died"), () => Effect.interrupt]) {
      const db = makeDb();
      wedding(db, "w1", [P, OTHER]);
      holdsAccount(db, "w1", P);
      const progress = erasureProgress();
      const exit = await Effect.runPromiseExit(
        accountErasureService
          .eraseWithOutcomes(
            { accountId: ACCOUNT, profileIds: [P], now: NOW, onPayoutHolderLeft: hook },
            progress,
          )
          .pipe(Effect.provideService(DbService, db)),
      );
      expect(exit._tag).toBe("Failure");
      expect(erasureOutcome(progress, false)).toEqual({
        deletedWeddings: [],
        removedSeats: [{ weddingId: "w1", profileId: P }],
        unsettledWeddings: [],
        cleanUp: "not_run",
        finished: false,
      });
    }
  });

  it("mails no one for a wedding the erasure deletes, or one already deleted", async () => {
    const db = makeDb();
    wedding(db, "w_sole", [P]);
    holdsAccount(db, "w_sole", P);
    wedding(db, "w_deleted", [P, OTHER], { deletedAt: new Date(NOW.getTime() - DAY_S * 1000) });
    holdsAccount(db, "w_deleted", P);
    const { sent, hook } = notifier(db);
    expect(await eraseNotifying(db, hook)).toEqual({ status: "done", kept: [] });
    expect(weddingRow(db, "w_sole")?.deletedAt).toEqual(NOW);
    expect(seatsOf(db, "w_deleted")).toEqual([{ profile: OTHER, role: "owner" }]);
    expect(sent).toEqual([]);
  });

  it("mails no profile of the erased account, the holder's other profile included", async () => {
    const db = makeDb();
    wedding(db, "w1", [P, P2, OTHER]);
    holdsAccount(db, "w1", P2);
    const { sent, hook } = notifier(db, [P, P2]);
    await eraseNotifying(db, hook, [P, P2]);
    expect(recipients(sent)).toEqual([["registry-payout-holder-erased", "other@example.test"]]);
  });

  it("a call at the cap that mails the owners of each wedding stays inside 42 of the 50 D1 queries", async () => {
    const db = makeDb();
    for (let i = 0; i < MAX_OWNED_WEDDINGS_PER_CALL; i += 1) {
      wedding(db, `w${i}`, [P, OTHER]);
      holdsAccount(db, `w${i}`, P);
    }
    const { sent, hook, marked } = notifier(db);
    const statements = recordStatements(db);
    expect(await eraseNotifying(db, hook)).toEqual({ status: "done", kept: [] });
    expect(sent).toHaveLength(MAX_OWNED_WEDDINGS_PER_CALL);
    // Each notice read and wrote its marker, in the bucket, not in D1.
    expect(marked).toHaveLength(MAX_OWNED_WEDDINGS_PER_CALL);
    // 1 read of owned weddings + 1 ending the sessions + 3 per wedding + 22 in
    // the clean-up, and per notice the owners' read and the budget's two
    // statements: 42.
    expect(statements).toHaveLength(1 + 1 + 3 * MAX_OWNED_WEDDINGS_PER_CALL + 22 + 3 * 3);
    expect(statements.length).toBeLessThanOrEqual(50);
  });
});

// ---------------------------------------------------------------------------
// An operator's erasure of a payout account's holder: all but the held seat
// ---------------------------------------------------------------------------

/**
 * A person who holds a live wedding's payout account, as an owner beside
 * another owner, asked by email for their Cire data to be erased and did not
 * hand the account on in time. The `all_but_payout` scope takes everything an
 * account's erasure takes, except each such owner seat, with what the seat
 * needs: its notice row and the wedding's record of who holds the account.
 */
describe("accountErasureService.eraseWithOutcomes — an operator's erasure of a payout account's holder", () => {
  const BYSTANDER = "usr_bystander";
  const BYSTANDER_ACCOUNT = "acc_bystander";

  const operator = (db: TestDb, profileIds: readonly string[] = [P]) =>
    run(
      db,
      accountErasureService.eraseWithOutcomes({
        accountId: ACCOUNT,
        profileIds,
        now: NOW,
        scope: "all_but_payout",
      }),
    );

  /** The full wedding's settings row now names a Stripe account `profile` connected. */
  function connectedBy(db: TestDb, weddingId: string, profile: string) {
    db.update(registrySettings)
      .set({ stripeAccountId: `acct_${weddingId}`, stripeConnectedByOsnProfileId: profile })
      .where(eq(registrySettings.weddingId, weddingId))
      .run();
  }

  const connectorOf = (db: TestDb, weddingId: string) =>
    db
      .select({ connector: registrySettings.stripeConnectedByOsnProfileId })
      .from(registrySettings)
      .where(eq(registrySettings.weddingId, weddingId))
      .get()?.connector;

  function signedIn(db: TestDb, profile: string) {
    db.insert(organiserSessions)
      .values({
        id: `oss_${profile}`,
        token: `tok_${profile}`,
        osnProfileId: profile,
        osnSub: "sub",
        expiresAt: new Date(NOW.getTime() + DAY_S * 1000),
        createdAt: NOW,
      })
      .run();
  }

  function budgets(db: TestDb, profile: string) {
    db.insert(realtimeSubscribeBudget).values({ osnProfileId: profile, day: "2026-11-16" }).run();
    db.insert(ownerNoticeBudget)
      .values({ key: `actor:${profile}`, day: "2026-11-16" })
      .run();
  }

  const notice = (db: TestDb, weddingId: string, profile: string) =>
    db.insert(hostRsvpNotices).values({ weddingId, osnProfileId: profile, updatedAt: NOW }).run();

  /** Every seat a profile holds, anywhere, sorted. */
  const seatsHeldBy = (db: TestDb, profile: string) =>
    db
      .select({ weddingId: weddingHosts.weddingId, role: weddingHosts.role })
      .from(weddingHosts)
      .where(eq(weddingHosts.osnProfileId, profile))
      .all()
      .toSorted((a, b) => a.weddingId.localeCompare(b.weddingId));

  /** Every row of every table, so a repeat that writes anything shows. */
  const everyRow = (db: TestDb) =>
    Object.fromEntries(
      db
        .all<{ name: string }>(
          sql.raw(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
          ),
        )
        .map(({ name }) => [name, db.all(sql.raw(`SELECT * FROM "${name}"`))]),
    );

  /**
   * The person's held seat on `w_held` (owner, connected the account, OTHER
   * owns it too) with their id in every column that can name them there, a
   * seat beside another owner on `w_shared`, and an editor seat on `w_edit`.
   * A bystander account sits on the same weddings, signed in, with its own
   * links, Stripe state and budgets, and its name in every column of
   * `w_ctrl`.
   */
  function seedHolder(db: TestDb) {
    seedAttribution(db, "w_held", P);
    seat(db, "w_held", P, "owner", OTHER);
    connectedBy(db, "w_held", P);
    notice(db, "w_held", P);
    wedding(db, "w_shared", [P, OTHER]);
    notice(db, "w_shared", P);
    wedding(db, "w_edit", [OTHER]);
    seat(db, "w_edit", P, "editor", OTHER);
    db.run(
      sql.raw(
        `UPDATE guest_account_links SET osn_account_id = '${ACCOUNT}', osn_profile_id = 'usr_any' WHERE id = 'gal_w_held'`,
      ),
    );
    db.run(
      sql.raw(
        `UPDATE registry_stripe_oauth_states SET osn_profile_id = '${P}' WHERE wedding_id = 'w_held'`,
      ),
    );
    signedIn(db, P);
    budgets(db, P);

    seedAttribution(db, "w_ctrl", BYSTANDER);
    seat(db, "w_held", BYSTANDER, "editor", OTHER);
    seat(db, "w_shared", BYSTANDER, "viewer", OTHER);
    db.run(
      sql.raw(
        `UPDATE guest_account_links SET osn_account_id = '${BYSTANDER_ACCOUNT}', osn_profile_id = '${BYSTANDER}' WHERE id = 'gal_w_ctrl'`,
      ),
    );
    db.run(
      sql.raw(
        `UPDATE registry_stripe_oauth_states SET osn_profile_id = '${BYSTANDER}' WHERE wedding_id = 'w_ctrl'`,
      ),
    );
    signedIn(db, BYSTANDER);
    budgets(db, BYSTANDER);
  }

  it("leaves only the held owner seat, with its record, and takes everything else of the person's and nothing of anyone else's", async () => {
    const db = makeDb();
    seedHolder(db);

    const { result } = await operator(db);

    expect(result).toEqual({ status: "done", kept: [] });
    expect(seatsHeldBy(db, P)).toEqual([{ weddingId: "w_held", role: "owner" }]);
    // The held seat keeps its notice row; the one on the wedding left goes.
    expect(
      db
        .select({ weddingId: hostRsvpNotices.weddingId })
        .from(hostRsvpNotices)
        .where(eq(hostRsvpNotices.osnProfileId, P))
        .all(),
    ).toEqual([{ weddingId: "w_held" }]);
    expect(db.select({ p: organiserSessions.osnProfileId }).from(organiserSessions).all()).toEqual([
      { p: BYSTANDER },
    ]);
    expect(
      db
        .select({ id: guestAccountLinks.id })
        .from(guestAccountLinks)
        .all()
        .map((r) => r.id),
    ).toEqual(["gal_w_ctrl"]);
    expect(valueOf(db, "registry_stripe_oauth_states", "wedding_id", "1 = 1")).toBe("w_ctrl");
    expect(valueOf(db, "registry_stripe_oauth_states", "count(*)", "1 = 1")).toBe(1);
    expect(
      db.select({ p: realtimeSubscribeBudget.osnProfileId }).from(realtimeSubscribeBudget).all(),
    ).toEqual([{ p: BYSTANDER }]);
    expect(
      db
        .select({ key: ownerNoticeBudget.key })
        .from(ownerNoticeBudget)
        .all()
        .map((r) => r.key),
    ).toEqual([`actor:${BYSTANDER}`]);

    // Every column that named the person on the held wedding is cleared but
    // the one that says they hold its payout account; the account stays.
    for (const [table, column, where, after] of ATTRIBUTION) {
      const held = where.replace("wed_attr", "w_held");
      const expected =
        table === "registry_settings" && column === "stripe_connected_by_osn_profile_id"
          ? P
          : after;
      expect({ table, column, value: valueOf(db, table, column, held) }).toEqual({
        table,
        column,
        value: expected,
      });
      const control = valueOf(db, table, column, where.replace("wed_attr", "w_ctrl"));
      expect({ table, column, control: control === null ? null : "kept" }).toEqual({
        table,
        column,
        control: "kept",
      });
    }
    expect(valueOf(db, "registry_settings", "stripe_account_id", "wedding_id = 'w_held'")).toBe(
      "acct_w_held",
    );

    // The bystander's seats are as they were.
    expect(seatsHeldBy(db, BYSTANDER)).toEqual([
      { weddingId: "w_held", role: "editor" },
      { weddingId: "w_shared", role: "viewer" },
    ]);
  });

  it("a second run writes nothing more and answers done again", async () => {
    const db = makeDb();
    seedHolder(db);
    expect((await operator(db)).result.status).toBe("done");
    const before = everyRow(db);

    const again = await operator(db);

    expect(again.result).toEqual({ status: "done", kept: [] });
    expect(again.owned).toEqual([]);
    expect(everyRow(db)).toEqual(before);
  });

  it("held weddings never fill a call's share of owned weddings, so the erasure finishes", async () => {
    // Red when the owned read counts the held seats: four held weddings,
    // older than the shared one, would be read again on every call.
    const db = makeDb();
    for (let i = 0; i <= MAX_OWNED_WEDDINGS_PER_CALL; i += 1) {
      wedding(db, `h${i}`, [P, OTHER]);
      holdsAccount(db, `h${i}`, P);
    }
    wedding(db, "w_shared", [P, OTHER]);

    const { result, owned } = await operator(db);

    expect(result).toEqual({ status: "done", kept: [] });
    expect(owned.map((o) => o.weddingId)).toEqual(["w_shared"]);
    expect(seatsHeldBy(db, P)).toEqual(
      ["h0", "h1", "h2", "h3"].map((weddingId) => ({ weddingId, role: "owner" })),
    );
  });

  it("another profile of the account beside the holder is not the other owner: its seat and notice row go, the holder's stay", async () => {
    const db = makeDb();
    wedding(db, "w1", [P, P2, OTHER]);
    holdsAccount(db, "w1", P);
    notice(db, "w1", P);
    notice(db, "w1", P2);

    const { result, owned } = await operator(db, [P, P2]);

    expect(result).toEqual({ status: "done", kept: [] });
    expect(owned).toEqual([
      {
        weddingId: "w1",
        outcome: "seat_removed",
        leavers: [P2],
        payoutHolderLeft: false,
        seatHolders: [P2],
      },
    ]);
    expect(seatsOf(db, "w1").toSorted((a, b) => a.profile.localeCompare(b.profile))).toEqual([
      { profile: P, role: "owner" },
      { profile: OTHER, role: "owner" },
    ]);
    expect(
      db
        .select({ p: hostRsvpNotices.osnProfileId })
        .from(hostRsvpNotices)
        .all()
        .map((r) => r.p),
    ).toEqual([P]);
  });

  it("a wedding the account owns alone is deleted, its holder record with it, even when a profile of the account holds its payout account", async () => {
    // Another person's wedding, so an owner outside the account exists
    // somewhere: red when the holder rule's other-owner read is not tied to
    // this seat's own wedding.
    const db = makeDb();
    wedding(db, "w_alone", [P, P2]);
    holdsAccount(db, "w_alone", P);
    wedding(db, "w_theirs", [OTHER]);

    expect((await operator(db, [P, P2])).result).toEqual({ status: "done", kept: [] });
    expect(seatsOf(db, "w_alone")).toEqual([]);
    expect(weddingRow(db, "w_alone")?.deletedAt).toEqual(NOW);
    expect(connectorOf(db, "w_alone")).toBeNull();
  });

  it("a holder seated below owner is no held seat: the seat and the holder record go", async () => {
    const db = makeDb();
    wedding(db, "w1", [OTHER]);
    seat(db, "w1", P, "editor", OTHER);
    holdsAccount(db, "w1", P);

    expect((await operator(db)).result).toEqual({ status: "done", kept: [] });
    expect(seatsOf(db, "w1")).toEqual([{ profile: OTHER, role: "owner" }]);
    expect(connectorOf(db, "w1")).toBeNull();
  });

  it("an account connected between the first read and the wedding's batch keeps its holder's seat, and the call still finishes", async () => {
    const db = makeDb();
    wedding(db, "w1", [P, OTHER]);
    // The first read finds no account; the person connects one before the
    // wedding's batch runs.
    beforeStatement(db, /^update "weddings" set "deleted_at"/i, () => holdsAccount(db, "w1", P));

    const { result, owned, payoutHeld } = await operator(db);

    expect(result).toEqual({ status: "done", kept: [] });
    expect(owned).toEqual([]);
    expect(payoutHeld).toEqual([]);
    expect(seatsHeldBy(db, P)).toEqual([{ weddingId: "w1", role: "owner" }]);
    expect(connectorOf(db, "w1")).toBe(P);
  });

  it("clears the deleter of a wedding it deleted and reports it kept while a held seat remains", async () => {
    // Red when the clean-up waits for no seat at all: the held seat stays for
    // good, so the deleter would never clear and the kept item never count.
    const db = makeDb();
    wedding(db, "w_held", [P, OTHER]);
    holdsAccount(db, "w_held", P);
    wedding(db, "w_alone", [P]);
    gift(db, "w_alone", "disputed", { createdAt: new Date(NOW.getTime() - 400 * DAY_S * 1000) });
    otherAccountsHeldWedding(db);

    expect((await operator(db)).result).toEqual({
      status: "done",
      kept: [{ what: ONE_HELD, erasedOn: null, requestUrl: null }],
    });
    expect(weddingRow(db, "w_alone")?.deletedAt).toEqual(NOW);
    expect(deleterOf(db, "w_alone")).toBeNull();
    expect(deleterOf(db, "w_other_account")).toBe(OTHER_ACCOUNT_PROFILE);
  });

  it("deletes no wedding the person did not answer, even one left to them alone since the answers were read", async () => {
    const db = makeDb();
    wedding(db, "w1", [P, OTHER]);
    db.insert(hostRsvpNotices).values({ weddingId: "w1", osnProfileId: P, updatedAt: NOW }).run();
    // The other owner steps down between the route's read and this call's batch.
    beforeStatement(db, /^update "weddings" set "deleted_at"/i, () => {
      db.delete(weddingHosts)
        .where(and(eq(weddingHosts.weddingId, "w1"), eq(weddingHosts.osnProfileId, OTHER)))
        .run();
    });
    const unanswered = await run(
      db,
      accountErasureService.eraseWithOutcomes({
        accountId: ACCOUNT,
        profileIds: [P],
        now: NOW,
        scope: "all_but_payout",
        answeredDeletes: new Set(),
      }),
    );
    expect(unanswered.result).toEqual({ status: "not_finished" });
    expect(weddingRow(db, "w1")?.deletedAt).toBeNull();
    expect(seatsOf(db, "w1")).toEqual([{ profile: P, role: "owner" }]);
    expect(liveWithNoOwner(db)).toEqual([]);
    // The kept seat keeps its notice row.
    expect(db.select({ p: hostRsvpNotices.osnProfileId }).from(hostRsvpNotices).all()).toEqual([
      { p: P },
    ]);

    // Answered, the next call deletes it.
    const answered = await run(
      db,
      accountErasureService.eraseWithOutcomes({
        accountId: ACCOUNT,
        profileIds: [P],
        now: NOW,
        scope: "all_but_payout",
        answeredDeletes: new Set(["w1"]),
      }),
    );
    expect(answered.result).toEqual({ status: "done", kept: [] });
    expect(weddingRow(db, "w1")?.deletedAt).toEqual(NOW);
  });

  it.each(["all_but_payout", "host"] as const)(
    "in the %s scope, a deleted wedding the account owned alone loses its seats though no one answered for it",
    async (scope) => {
      const db = makeDb();
      const deletedAt = new Date(NOW.getTime() - DAY_S * 1000);
      wedding(db, "w_deleted", [P], { deletedAt });
      db.insert(hostRsvpNotices)
        .values({ weddingId: "w_deleted", osnProfileId: P, updatedAt: NOW })
        .run();
      const { result } = await run(
        db,
        accountErasureService.eraseWithOutcomes({
          accountId: ACCOUNT,
          profileIds: [P],
          now: NOW,
          scope,
          answeredDeletes: new Set(),
        }),
      );
      expect(result.status).toBe("done");
      expect(seatsOf(db, "w_deleted")).toEqual([]);
      expect(db.select().from(hostRsvpNotices).all()).toEqual([]);
      expect(weddingRow(db, "w_deleted")?.deletedAt).toEqual(deletedAt);
    },
  );

  it("a seat that stops being held between the first read and the clean-up leaves the call not finished, and the next call takes it", async () => {
    const db = makeDb();
    wedding(db, "w_held", [P, OTHER]);
    holdsAccount(db, "w_held", P);
    // The holder hands money gifts over before the clean-up runs.
    beforeStatement(db, /delete from "host_rsvp_notices"/i, () => {
      db.update(registrySettings)
        .set({ stripeAccountId: null, stripeConnectedByOsnProfileId: null })
        .where(eq(registrySettings.weddingId, "w_held"))
        .run();
    });

    expect((await operator(db)).result).toEqual({ status: "not_finished" });
    expect(seatsHeldBy(db, P)).toEqual([{ weddingId: "w_held", role: "owner" }]);
    expect((await operator(db)).result).toEqual({ status: "done", kept: [] });
    expect(seatsHeldBy(db, P)).toEqual([]);
  });

  it("a call at the cap stays inside the 50 D1 queries one Worker invocation may make", async () => {
    const db = makeDb();
    for (let i = 0; i < MAX_OWNED_WEDDINGS_PER_CALL; i += 1) wedding(db, `w${i}`, [P]);
    wedding(db, "w_held", [P, OTHER]);
    holdsAccount(db, "w_held", P);
    const statements = recordStatements(db);
    expect((await operator(db)).result).toEqual({ status: "done", kept: [] });
    // 1 read of owned weddings + 1 ending the sessions + 3 per wedding + 22 in
    // the account's clean-up.
    expect(statements).toHaveLength(1 + 1 + 3 * MAX_OWNED_WEDDINGS_PER_CALL + 22);
  });
});

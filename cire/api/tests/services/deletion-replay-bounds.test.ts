import { describe, expect, it } from "bun:test";

import type { DeletionRecord } from "@shared/db-utils/deletion-records";
import { Temporal } from "@shared/temporal";
import { sql } from "drizzle-orm";

import type { TestDb } from "../../src/db/setup";
import { CIRE_REPLAY_BUDGET_FLOOR } from "../../src/services/deletion-replay";
import {
  ACCOUNT,
  at,
  bucketWith,
  dryThenLive,
  erasure,
  fromRestorePoint,
  linkedWedding,
  linkOf,
  linksRemoved,
  makeDb,
  operatorEntries,
  outcome,
  P,
  P2,
  Q,
  replayed,
  revokeMark,
  revokeMarks,
  rowsOf,
  S,
  seat,
  seatsOf,
  signedOut,
  UNTIL_MS,
  wedding,
} from "../test-helpers/deletion-replay";
import { fullWeddingStatements } from "../test-helpers/full-wedding";

const STARTED = fromRestorePoint(-50) + 789;
const DONE = fromRestorePoint(-40) + 500;
const IN_THE_LAST_SECOND = fromRestorePoint(-40);
const JUST_AFTER = fromRestorePoint(-39);
const LATER = fromRestorePoint(-10);

const KEPT = { linked: true, mark: true };
const GONE = { linked: false, mark: false };

describe("a link the account made once its records' calls had finished", () => {
  const links = (db: TestDb) => ({
    before: linkOf(db, "w_before"),
    own: linkOf(db, "w_own_second"),
    during: linkOf(db, "w_during"),
    last: linkOf(db, "w_last_second"),
    after: linkOf(db, "w_after"),
  });
  const seeded = () => {
    const db = makeDb();
    linkedWedding(db, "w_before");
    linkedWedding(db, "w_own_second", ACCOUNT, fromRestorePoint(-50));
    linkedWedding(db, "w_during", ACCOUNT, fromRestorePoint(-45));
    linkedWedding(db, "w_last_second", ACCOUNT, IN_THE_LAST_SECOND);
    linkedWedding(db, "w_after", ACCOUNT, JUST_AFTER);
    return db;
  };
  const UP_TO_DONE = { before: GONE, own: GONE, during: GONE, last: GONE };

  it.each([
    ["guest_links_removed", linksRemoved(STARTED, DONE)],
    ["cire_data_erased", erasure("cire_data_erased", STARTED, outcome({ doneAt: DONE }))],
  ])(
    "%s takes the links made until its call finished, and leaves one made after, with its reply's mark",
    async (kind, record) => {
      const db = seeded();

      expect(await dryThenLive(db, await bucketWith([record]))).toEqual({
        dry: { [kind]: { applied: 1 } },
        live: { [kind]: { applied: 1 } },
        dryWrote: false,
      });
      expect(links(db)).toEqual({ ...UP_TO_DONE, after: KEPT });
      expect(await dryThenLive(db, await bucketWith([record]))).toEqual({
        dry: { [kind]: { unchanged: 1 } },
        live: { [kind]: { unchanged: 1 } },
        dryWrote: false,
      });
    },
  );

  it("the latest of two removals of the account's links sets the time", async () => {
    const db = seeded();
    linkedWedding(db, "w_since", ACCOUNT, LATER);

    await replayed(
      db,
      await bucketWith([
        linksRemoved(STARTED, DONE),
        linksRemoved(fromRestorePoint(-30), fromRestorePoint(-20)),
      ]),
    );

    expect(links(db)).toEqual({ ...UP_TO_DONE, after: GONE });
    expect(linkOf(db, "w_since")).toEqual(KEPT);
  });

  it.each([
    ["a removal of links with no finish time", [linksRemoved(STARTED)]],
    [
      "one of two that name other profiles, with no finish time",
      [{ ...linksRemoved(STARTED), profileIds: ["usr_former"] }, linksRemoved(STARTED + 1, DONE)],
    ],
    ["an erasure with no finish time", [erasure("cire_data_erased", STARTED, outcome())]],
    [
      "an account erased, whenever it finished",
      [erasure("account_erased", STARTED, outcome({ doneAt: DONE }))],
    ],
    ["a call that finished after the restore did", [linksRemoved(at(30), UNTIL_MS + 5 * S)]],
  ] as const)(
    "%s takes every link the restore wrote, and none made since",
    async (_name, records) => {
      const db = seeded();
      linkedWedding(db, "w_restored_last", ACCOUNT, UNTIL_MS - S);
      linkedWedding(db, "w_since", ACCOUNT, UNTIL_MS);

      await replayed(db, await bucketWith(records));

      expect(links(db)).toEqual({ ...UP_TO_DONE, after: GONE });
      expect(linkOf(db, "w_restored_last")).toEqual(GONE);
      expect(linkOf(db, "w_since")).toEqual(KEPT);
    },
  );

  it("a later removal of the host's data takes what it cleaned up, and neither a link nor a vendor listing the wider one had left", async () => {
    const db = seeded();
    const listing = (id: string, createdAtMs: number) =>
      db.run(
        sql.raw(
          `INSERT INTO directory_vendors (id, name, claimed_by_profile_id, created_at, updated_at) VALUES ('${id}', 'Listing', '${P}', ${createdAtMs / S}, ${createdAtMs / S})`,
        ),
      );
    listing("dv_before", IN_THE_LAST_SECOND);
    listing("dv_after", JUST_AFTER);
    db.run(
      sql.raw(
        `UPDATE rsvp_changes SET actor_osn_profile_id = '${P}', created_at = ${LATER / S} WHERE wedding_id = 'w_before'`,
      ),
    );

    await replayed(
      db,
      await bucketWith([
        erasure("cire_data_erased", STARTED, outcome({ doneAt: DONE })),
        erasure("organiser_data_removed", at(30), outcome({ doneAt: at(31) })),
      ]),
    );

    expect(links(db)).toEqual({ ...UP_TO_DONE, after: KEPT });
    expect(
      db.all<{ id: string; claimed: string | null }>(
        sql.raw(
          "SELECT id, claimed_by_profile_id AS claimed FROM directory_vendors WHERE id IN ('dv_before', 'dv_after') ORDER BY id",
        ),
      ),
    ).toEqual([
      { id: "dv_after", claimed: P },
      { id: "dv_before", claimed: null },
    ]);
    expect(
      db.all<{ actor: string | null }>(
        sql.raw(
          "SELECT actor_osn_profile_id AS actor FROM rsvp_changes WHERE wedding_id = 'w_before'",
        ),
      ),
    ).toEqual([{ actor: "" }]);
  });
});

describe("a seat the account was given once the call that took it had finished", () => {
  const taking = (
    atMs: number,
    doneAt: number | undefined,
    ...removedSeats: { weddingId: string; profileId: string }[]
  ) =>
    erasure(
      "organiser_data_removed",
      atMs,
      outcome({ removedSeats, cleanUp: "not_run", finished: false, ...(doneAt && { doneAt }) }),
    );
  const removals = (n: number) => ({ organiser_data_removed: { applied: n } });

  it("stays, though it is the wedding's only owner, and one given before the call finished goes", async () => {
    const db = makeDb();
    for (const w of ["w_again", "w_during"]) wedding(db, w);
    seat(db, "w_again", P, "owner", Temporal.Instant.fromEpochMilliseconds(JUST_AFTER));
    seat(db, "w_during", P, "owner", Temporal.Instant.fromEpochMilliseconds(IN_THE_LAST_SECOND));
    seat(db, "w_during", Q, "owner");
    const bucket = await bucketWith([
      taking(
        STARTED,
        DONE,
        { weddingId: "w_again", profileId: P },
        { weddingId: "w_during", profileId: P },
      ),
    ]);

    expect(await dryThenLive(db, bucket)).toEqual({
      dry: removals(1),
      live: removals(1),
      dryWrote: false,
    });
    expect(seatsOf(db, "w_again")).toEqual([P]);
    expect(seatsOf(db, "w_during")).toEqual([Q]);
    expect(await operatorEntries(bucket)).toEqual([]);
  });

  it("counts as another owner by the time of the call that listed it, not of the one that listed the other seat", async () => {
    const db = makeDb();
    wedding(db, "w_pair");
    seat(db, "w_pair", P, "owner");
    seat(db, "w_pair", P2, "owner", Temporal.Instant.fromEpochMilliseconds(LATER));
    const bucket = await bucketWith([
      taking(STARTED, DONE, { weddingId: "w_pair", profileId: P2 }),
      taking(at(30), at(31), { weddingId: "w_pair", profileId: P }),
    ]);

    expect(await dryThenLive(db, bucket)).toEqual({
      dry: removals(2),
      live: removals(2),
      dryWrote: false,
    });
    expect(seatsOf(db, "w_pair")).toEqual([P2]);
    expect(await operatorEntries(bucket)).toEqual([]);
  });

  it("goes when a later call listed it again, and both owners stay when each was there before the call that listed it", async () => {
    const db = makeDb();
    for (const w of ["w_twice", "w_both"]) wedding(db, w);
    seat(db, "w_twice", P, "owner", Temporal.Instant.fromEpochMilliseconds(LATER));
    seat(db, "w_twice", Q, "owner");
    seat(db, "w_both", P, "owner");
    seat(db, "w_both", P2, "owner", Temporal.Instant.fromEpochMilliseconds(LATER));
    const bucket = await bucketWith([
      taking(STARTED, DONE, { weddingId: "w_twice", profileId: P }),
      taking(
        at(30),
        at(31),
        { weddingId: "w_twice", profileId: P },
        { weddingId: "w_both", profileId: P },
        { weddingId: "w_both", profileId: P2 },
      ),
    ]);

    await replayed(db, bucket);

    expect(seatsOf(db, "w_twice")).toEqual([Q]);
    expect(seatsOf(db, "w_both")).toEqual([P, P2]);
    expect(await operatorEntries(bucket)).toEqual([
      { reason: "would_leave_no_owner", subject: "w_both" },
    ]);
  });

  it.each([
    ["with no finish time", taking(STARTED, undefined, { weddingId: "w_back", profileId: P })],
    [
      "that erased the account",
      erasure(
        "account_erased",
        STARTED,
        outcome({ removedSeats: [{ weddingId: "w_back", profileId: P }], doneAt: DONE }),
      ),
    ],
  ])("goes when the restore wrote it, for a call %s", async (_name, record) => {
    const db = makeDb();
    wedding(db, "w_back");
    seat(db, "w_back", P, "owner", Temporal.Instant.fromEpochMilliseconds(UNTIL_MS - S));
    seat(db, "w_back", Q, "owner");

    await replayed(db, await bucketWith([record]));

    expect(seatsOf(db, "w_back")).toEqual([Q]);
  });
});

describe("what else the account wrote once its erasure had finished", () => {
  const theirWedding = (db: TestDb, w: string, writtenMs: number) => {
    for (const statement of fullWeddingStatements(w, {
      owner: P,
      now: Temporal.Instant.fromEpochMilliseconds(writtenMs),
    })) {
      db.run(statement);
    }
    for (const statement of [
      `INSERT INTO wedding_hosts (id, wedding_id, osn_profile_id, added_by_osn_profile_id, role, created_at) VALUES ('whost_${w}_q', '${w}', '${Q}', '${P}', 'owner', ${writtenMs / S})`,
      `UPDATE weddings SET updated_by_osn_profile_id = '${P}', deleted_at = ${writtenMs / S}, deleted_by_osn_profile_id = '${P}' WHERE id = '${w}'`,
      `UPDATE guests SET email_attested_by_osn_profile_id = '${P}' WHERE id = 'gst_${w}'`,
      `UPDATE directory_vendors SET claimed_by_profile_id = '${P}' WHERE id = 'dv_${w}'`,
      `UPDATE registry_settings SET stripe_connected_by_osn_profile_id = '${P}' WHERE wedding_id = '${w}'`,
      `UPDATE registry_claims SET thanked_by = '${P}' WHERE wedding_id = '${w}'`,
      `UPDATE registry_contributions SET thanked_by = '${P}', created_at = ${writtenMs / S} WHERE wedding_id = '${w}'`,
      `UPDATE rsvps SET recorded_by_osn_profile_id = '${P}', submitted_by_guest_id = 'gst_${w}', submitted_via_link = 1 WHERE id = 'rsvp_${w}'`,
      `UPDATE rsvp_changes SET actor_osn_profile_id = '${P}' WHERE wedding_id = '${w}'`,
      `UPDATE vendor_enquiries SET zap_chat_id = 'chat_${w}' WHERE id = 'enq_${w}'`,
      `UPDATE wedding_entitlements SET granted_by = 'script:ops' WHERE wedding_id = '${w}'`,
      `UPDATE wedding_upgrade_purchases SET created_at = ${writtenMs / S} WHERE wedding_id = '${w}'`,
      `UPDATE guest_account_links SET osn_account_id = '${ACCOUNT}', osn_profile_id = '${P}' WHERE id = 'gal_${w}'`,
    ]) {
      db.run(sql.raw(statement));
    }
  };
  const of = (db: TestDb, w: string) =>
    Object.fromEntries(
      Object.entries(signedOut(rowsOf(db))).map(([table, rows]) => [
        table,
        rows.filter((row) => JSON.stringify(row).includes(w)),
      ]),
    );
  const named = (rows: Record<string, unknown>) =>
    [P, ACCOUNT].some((id) => JSON.stringify(rows).includes(`"${id}"`));

  it.each(["cire_data_erased", "organiser_data_removed"] as const)(
    "%s leaves its rows whole, and cleans up those written until the call finished",
    async (kind) => {
      const db = makeDb();
      theirWedding(db, "w_after", JUST_AFTER);
      theirWedding(db, "w_during", IN_THE_LAST_SECOND);
      const record = erasure(
        kind,
        STARTED,
        outcome({ removedSeats: [{ weddingId: "w_during", profileId: P }], doneAt: DONE }),
      );
      const after = of(db, "w_after");
      expect(named(after)).toBe(true);

      expect(await dryThenLive(db, await bucketWith([record]))).toEqual({
        dry: { [kind]: { applied: 1 } },
        live: { [kind]: { applied: 1 } },
        dryWrote: false,
      });

      expect(of(db, "w_after")).toEqual(after);
      const {
        guest_account_links: links,
        directory_vendors: listings,
        ...rest
      } = of(db, "w_during");
      expect(named(rest)).toBe(false);
      expect(named({ links, listings })).toBe(kind === "organiser_data_removed");
    },
  );

  it.each([
    ["no finish time", erasure("cire_data_erased", STARTED, outcome())],
    ["an account erased", erasure("account_erased", STARTED, outcome({ doneAt: DONE }))],
  ])("%s cleans up every row the restore wrote", async (_name, record) => {
    const db = makeDb();
    theirWedding(db, "w_after", JUST_AFTER);
    db.run(sql.raw(`DELETE FROM wedding_hosts WHERE osn_profile_id = '${P}'`));

    await replayed(db, await bucketWith([record]));

    expect(named(of(db, "w_after"))).toBe(false);
  });

  it("a budget row, which holds only its day, goes when that day is before the restore's", async () => {
    const db = makeDb();
    wedding(db, "w_budget");
    for (const day of ["2026-11-30", "2026-12-01"]) {
      db.run(
        sql.raw(
          `INSERT INTO realtime_subscribe_budget (osn_profile_id, day, subscribes) VALUES ('${P}', '${day}', 3)`,
        ),
      );
    }

    await replayed(
      db,
      await bucketWith([erasure("cire_data_erased", STARTED, outcome({ doneAt: DONE }))]),
    );

    expect(db.all(sql.raw("SELECT day FROM realtime_subscribe_budget"))).toEqual([
      { day: "2026-12-01" },
    ]);
  });
});

describe("a mark that a profile's sessions were revoked, made once the record's call had finished", () => {
  const marked = (p: number, p2: number) => {
    const db = makeDb();
    revokeMark(db, P, p);
    revokeMark(db, P2, p2);
    return db;
  };
  const only = outcome({ cleanUp: "not_run", finished: false });
  const finished = (doneAt?: number): DeletionRecord =>
    erasure("cire_data_erased", STARTED, { ...only, ...(doneAt && { doneAt }) });

  it("stays, and an older one goes, live or dry", async () => {
    const db = marked(JUST_AFTER, IN_THE_LAST_SECOND);
    const bucket = await bucketWith([finished(DONE)]);

    expect(await dryThenLive(db, bucket)).toEqual({
      dry: { cire_data_erased: { applied: 1 } },
      live: { cire_data_erased: { applied: 1 } },
      dryWrote: false,
    });
    expect(revokeMarks(db)).toEqual([`osr_${P}`]);
    expect(await dryThenLive(db, bucket)).toEqual({
      dry: { cire_data_erased: { unchanged: 1 } },
      live: { cire_data_erased: { unchanged: 1 } },
      dryWrote: false,
    });
    expect(revokeMarks(db)).toEqual([`osr_${P}`]);
  });

  it("stays for an account too big to replay, whose older mark still goes", async () => {
    const db = marked(JUST_AFTER, IN_THE_LAST_SECOND);
    const bucket = await bucketWith([
      erasure("cire_data_erased", STARTED, outcome({ doneAt: DONE })),
    ]);

    await replayed(db, bucket, { budget: CIRE_REPLAY_BUDGET_FLOOR });

    expect(await operatorEntries(bucket)).toEqual([{ reason: "too_large", subject: ACCOUNT }]);
    expect(revokeMarks(db)).toEqual([`osr_${P}`]);
  });

  it.each([
    ["a record with no outcome", erasure("cire_data_erased", STARTED)],
    ["a record with no finish time", finished()],
    [
      "an account erased, whenever it finished",
      erasure("account_erased", STARTED, { ...only, doneAt: DONE }),
    ],
  ])("goes for %s, when the restore wrote it", async (_name, record) => {
    const db = marked(UNTIL_MS - S, UNTIL_MS);
    await replayed(db, await bucketWith([record]));
    expect(revokeMarks(db)).toEqual([`osr_${P2}`]);
  });
});

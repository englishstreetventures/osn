import { describe, expect, it } from "bun:test";

import { emailSuppressions } from "@cire/db";
import type { DeletionRecord } from "@shared/db-utils/deletion-records";
import { Temporal } from "@shared/temporal";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import type { TestDb } from "../../src/db/setup";
import { runCire } from "../../src/observability";
import { accountLinkService } from "../../src/services/account-link";
import {
  CIRE_REPLAY_COST,
  CIRE_REPLAY_DRY_COST,
  replayCireRecords,
} from "../../src/services/deletion-replay";
import { hashGuestEmail } from "../../src/services/email-suppression";
import { guestCommsService } from "../../src/services/guest-comms";
import { rsvpChangeService } from "../../src/services/rsvp-changes";
import { failStatements, recordStatements } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { captureSpans } from "../test-helpers/capture-spans";
import {
  ACCOUNT,
  at,
  bucketWith,
  digestStopped,
  dryThenLive,
  fromRestorePoint,
  HOUR,
  linkedWedding,
  linkOf,
  makeDb,
  MIN,
  notice,
  noticeOf,
  operatorEntries,
  P,
  P2,
  Q,
  replayed,
  replayInput,
  rowsOf,
  run,
  seat,
  SEEDED,
  signedOut,
  UNTIL_MS,
  unlinked,
  unsubscribed,
  wedding,
} from "../test-helpers/deletion-replay";

const DIGEST = "rsvp_digest_stopped";
const UNLINK = "guest_unlinked";
const APPLIED = { applied: 1 };
const UNCHANGED = { unchanged: 1 };

describe("an RSVP digest stop, replayed on the restored rows", () => {
  const W = "w_digest";

  const hosts = (db: TestDb, seatedAt = SEEDED) => {
    wedding(db, W);
    seat(db, W, Q, "owner");
    seat(db, W, P, "editor", seatedAt);
  };

  const digestOn = (db: TestDb, weddingId: string, profile: string) =>
    noticeOf(db, weddingId, profile)?.digestEnabled ?? true;

  it.each([
    ["the restored row has it on", { seenSeq: 3, digestSeq: 5 }],
    ["the restored rows have none for it", null],
  ])("turns the digest off when %s, and leaves the row the live stop left", async (_n, row) => {
    const seeded = () => {
      const db = makeDb();
      hosts(db);
      if (row !== null) notice(db, W, P, row);
      return db;
    };
    const live = seeded();
    await run(
      live,
      rsvpChangeService.setDigest(W, P, false, Temporal.Instant.fromEpochMilliseconds(at(30))),
    );
    const db = seeded();
    const bucket = await bucketWith([digestStopped(W, P, at(30) + 40)]);

    expect(await replayed(db, bucket)).toEqual({ [DIGEST]: APPLIED });

    expect(digestOn(db, W, P)).toBe(false);
    const aside = { host_rsvp_notices: ["updated_at"] };
    expect(rowsOf(db, aside)).toEqual(rowsOf(live, aside));
    expect(await operatorEntries(bucket)).toEqual([]);
  });

  const stoppedAt = fromRestorePoint(-30) + 789;
  it.each([
    ["last written in the stop's own second goes off", fromRestorePoint(-30), false],
    ["turned on again from the second after the stop stays on", fromRestorePoint(-29), true],
    ["turned on again just before the restore point stays on", fromRestorePoint(-1), true],
    [
      "turned on again within the minute after the restore point stays on",
      fromRestorePoint(59),
      true,
    ],
    ["last written a minute after the restore point goes off", fromRestorePoint(60), false],
  ])("a digest %s", async (_name, updatedAtMs, on) => {
    const db = makeDb();
    hosts(db);
    notice(db, W, P, { updatedAtMs });
    const bucket = await bucketWith([digestStopped(W, P, stoppedAt)]);

    expect(await dryThenLive(db, bucket)).toEqual({
      dry: { [DIGEST]: on ? UNCHANGED : APPLIED },
      live: { [DIGEST]: on ? UNCHANGED : APPLIED },
      dryWrote: false,
    });
    expect(digestOn(db, W, P)).toBe(on);
  });

  it("the minute a restart is read in ends with the restore, when that is sooner", async () => {
    const untilMs = fromRestorePoint(20) + 500;
    for (const [updatedAtMs, on] of [
      [fromRestorePoint(20), true],
      [fromRestorePoint(21), false],
    ] as const) {
      const db = makeDb();
      hosts(db);
      notice(db, W, P, { updatedAtMs });
      const bucket = await bucketWith([digestStopped(W, P, stoppedAt)]);
      await replayed(db, bucket, { untilMs });
      expect({ updatedAtMs, on: digestOn(db, W, P) }).toEqual({ updatedAtMs, on });
    }
  });

  it("holds the newest stop, so a restart between two stops ends off", async () => {
    const db = makeDb();
    hosts(db);
    notice(db, W, P, { updatedAtMs: fromRestorePoint(-20) });
    const bucket = await bucketWith([
      digestStopped(W, P, stoppedAt),
      digestStopped(W, P, fromRestorePoint(-10)),
    ]);

    expect(await replayed(db, bucket)).toEqual({ [DIGEST]: { applied: 2 } });
    expect(digestOn(db, W, P)).toBe(false);
  });

  it("turns off a digest whose row traffic since the restore has touched, and moves none of its times or markers back", async () => {
    const db = makeDb();
    hosts(db);
    notice(db, W, P, { seenSeq: 7, digestSeq: 9 });
    await run(
      db,
      rsvpChangeService.markSeen(W, P, 0, Temporal.Instant.fromEpochMilliseconds(UNTIL_MS + MIN)),
    );
    const before = noticeOf(db, W, P)!;
    expect(before.digestEnabled).toBe(true);
    expect(before.updatedAt).toEqual(Temporal.Instant.fromEpochMilliseconds(UNTIL_MS + MIN));

    await replayed(db, await bucketWith([digestStopped(W, P, at(30))]));

    expect(noticeOf(db, W, P)).toEqual({ ...before, digestEnabled: false });
  });

  it.each([
    ["writes nothing when no seat is left", null, false],
    [
      "writes nothing for a seat given from the second after the stop",
      fromRestorePoint(-29),
      false,
    ],
    ["stops the digest of a seat given in the stop's own second", fromRestorePoint(-30), true],
  ])("%s", async (_name, seatedAtMs, stops) => {
    const db = makeDb();
    wedding(db, W);
    seat(db, W, Q, "owner");
    if (seatedAtMs !== null)
      seat(db, W, P, "editor", Temporal.Instant.fromEpochMilliseconds(seatedAtMs));
    const before = rowsOf(db);
    const bucket = await bucketWith([digestStopped(W, P, stoppedAt)]);
    const counted = { [DIGEST]: stops ? APPLIED : UNCHANGED };

    expect(await dryThenLive(db, bucket)).toEqual({
      dry: counted,
      live: counted,
      dryWrote: false,
    });
    if (stops) expect(digestOn(db, W, P)).toBe(false);
    else expect(rowsOf(db)).toEqual(before);
    expect(await operatorEntries(bucket)).toEqual([]);
  });

  it("leaves a co-host's digest, and the same person's for another wedding, on", async () => {
    const db = makeDb();
    hosts(db);
    wedding(db, "w_second");
    seat(db, "w_second", P, "owner");
    for (const [w, profile] of [
      [W, P],
      [W, Q],
      ["w_second", P],
    ] as const) {
      notice(db, w, profile);
    }

    await replayed(db, await bucketWith([digestStopped(W, P, at(30))]));

    expect([digestOn(db, W, P), digestOn(db, W, Q), digestOn(db, "w_second", P)]).toEqual([
      false,
      true,
      true,
    ]);
  });

  it("a digest already off counts unchanged, live or dry, and its row stays", async () => {
    const db = makeDb();
    hosts(db);
    notice(db, W, P, { enabled: false });
    const before = rowsOf(db);

    expect(await dryThenLive(db, await bucketWith([digestStopped(W, P, at(30))]))).toEqual({
      dry: { [DIGEST]: UNCHANGED },
      live: { [DIGEST]: UNCHANGED },
      dryWrote: false,
    });
    expect(rowsOf(db)).toEqual(before);
  });

  it("keeps the generation, and the next switch-on gives one no lost link carries", async () => {
    const set = (db: TestDb, enabled: boolean, atMs: number) =>
      run(
        db,
        rsvpChangeService.setDigest(W, P, enabled, Temporal.Instant.fromEpochMilliseconds(atMs)),
      );
    const seeded = () => {
      const db = makeDb();
      hosts(db);
      notice(db, W, P, { generation: 5 });
      return db;
    };
    const lost = seeded();
    const carried = [5];
    for (const minutes of [10, 20]) {
      // oxlint-disable-next-line no-await-in-loop -- one switch after the other
      await set(lost, false, at(minutes));
      // oxlint-disable-next-line no-await-in-loop -- one switch after the other
      await set(lost, true, at(minutes + 1));
      carried.push(noticeOf(lost, W, P)!.digestGeneration);
    }

    const db = seeded();
    await replayed(
      db,
      await bucketWith([digestStopped(W, P, at(10)), digestStopped(W, P, at(20))]),
    );
    expect(noticeOf(db, W, P)).toMatchObject({ digestEnabled: false, digestGeneration: 5 });

    await set(db, true, UNTIL_MS + MIN);
    expect(noticeOf(db, W, P)!.digestGeneration).toBeGreaterThan(Math.max(...carried));
  });
});

describe("a guest's unlink, replayed on the restored rows", () => {
  const W = "w_unlink";
  const G = `gst_${W}`;
  const F = `fam_${W}`;

  const live = (db: TestDb, w = W) =>
    accountLinkService.unlink({ guestId: `gst_${w}`, osnAccountId: ACCOUNT });

  it("removes the link and the reply's mark, and leaves the rows the live unlink left", async () => {
    const theirs = makeDb();
    linkedWedding(theirs, W);
    await run(theirs, live(theirs));
    const db = makeDb();
    linkedWedding(db, W);
    const bucket = await bucketWith([unlinked(W, G, ACCOUNT, at(30))]);

    expect(await dryThenLive(db, bucket)).toEqual({
      dry: { [UNLINK]: APPLIED },
      live: { [UNLINK]: APPLIED },
      dryWrote: false,
    });

    expect(linkOf(db, W)).toEqual({ linked: false, mark: false });
    expect(rowsOf(db)).toEqual(signedOut(rowsOf(theirs)));
    expect(await dryThenLive(db, bucket)).toEqual({
      dry: { [UNLINK]: UNCHANGED },
      live: { [UNLINK]: UNCHANGED },
      dryWrote: false,
    });
    expect(await operatorEntries(bucket)).toEqual([]);
  });

  const unlinkedAt = fromRestorePoint(-30) + 789;
  it.each([
    ["in the unlink's own second goes", fromRestorePoint(-30), false],
    [
      "from the second after the unlink, before the restore point, stays",
      fromRestorePoint(-29),
      true,
    ],
    ["since the restore stays", UNTIL_MS + HOUR, true],
  ])("a link made %s, and its reply's mark with it", async (_name, linkedAtMs, stays) => {
    const db = makeDb();
    linkedWedding(db, W, ACCOUNT, linkedAtMs);

    const counted = { [UNLINK]: stays ? UNCHANGED : APPLIED };
    expect(await dryThenLive(db, await bucketWith([unlinked(W, G, ACCOUNT, unlinkedAt)]))).toEqual({
      dry: counted,
      live: counted,
      dryWrote: false,
    });
    expect(linkOf(db, W)).toEqual({ linked: stays, mark: stays });
  });

  it("leaves another account's link on the seat, and the account's own on another seat", async () => {
    const db = makeDb();
    linkedWedding(db, W, "acc_other");
    linkedWedding(db, "w_other");

    await replayed(
      db,
      await bucketWith([
        unlinked(W, G, ACCOUNT, at(30)),
        unlinked("w_elsewhere", "gst_w_other", ACCOUNT, at(31)),
      ]),
    );

    expect(linkOf(db, W)).toEqual({ linked: true, mark: true });
    expect(linkOf(db, "w_other")).toEqual({ linked: true, mark: true });
  });

  it("an unsubscribe then an unlink ends unlinked, and the mailbox stays stopped", async () => {
    const emailHash = await hashGuestEmail(W, "account@example.test");
    const target = { weddingId: W, guestId: G, emailHash, osnAccountId: ACCOUNT };
    const theirs = makeDb();
    linkedWedding(theirs, W);
    await run(
      theirs,
      guestCommsService.unsubscribe(
        { ...target, sentAt: SEEDED },
        Temporal.Instant.fromEpochMilliseconds(at(20)),
      ),
    );
    await run(theirs, live(theirs));
    const db = makeDb();
    linkedWedding(db, W);

    await replayed(
      db,
      await bucketWith([
        unsubscribed(W, emailHash, ACCOUNT, at(20)),
        unlinked(W, G, ACCOUNT, at(30)),
      ]),
    );

    expect(linkOf(db, W)).toEqual({ linked: false, mark: false });
    const stops = (of: TestDb) =>
      of
        .select({ hash: emailSuppressions.emailHash, reason: emailSuppressions.reason })
        .from(emailSuppressions)
        .all()
        .filter(({ reason }) => reason !== "guest_removed");
    expect(stops(db)).toHaveLength(3);
    expect(stops(db)).toEqual(stops(theirs));
    const aside = { email_suppressions: ["id"] };
    expect(rowsOf(db, aside)).toEqual(signedOut(rowsOf(theirs, aside)));
  });

  it("an unlink and a link made again, both lost to the restore, end unlinked", async () => {
    const theirs = makeDb();
    linkedWedding(theirs, W);
    await run(theirs, live(theirs));
    await run(
      theirs,
      accountLinkService.link({
        familyId: F,
        guestId: G,
        osnAccountId: ACCOUNT,
        osnProfileId: P,
        signIn: null,
        confirmed: true,
        emailNoticeVersion: null,
      }),
    );
    expect(theirs.all("SELECT 1 FROM guest_account_links")).toHaveLength(1);
    const db = makeDb();
    linkedWedding(db, W);

    await replayed(db, await bucketWith([unlinked(W, G, ACCOUNT, at(30))]));

    expect(linkOf(db, W)).toEqual({ linked: false, mark: false });
  });
});

describe("what replaying a stop or an unlink costs and says", () => {
  const W = "w_said";
  const G = `gst_${W}`;
  const seeded = () => {
    const db = makeDb();
    linkedWedding(db, W);
    seat(db, W, P2, "editor");
    return db;
  };

  it.each([
    ["a digest stop", digestStopped(W, P2, at(30)), CIRE_REPLAY_COST.digestStop, "digestStop"],
    ["an unlink", unlinked(W, G, ACCOUNT, at(30)), CIRE_REPLAY_COST.unlink, "unlink"],
  ] as const)(
    "%s sends the statements it is charged, live and dry",
    async (_n, record, cost, of) => {
      const sent = async (records: DeletionRecord[], dryRun: boolean) => {
        const db = seeded();
        const bucket = await bucketWith(records);
        const statements = recordStatements(db);
        await replayed(db, bucket, { dryRun });
        return statements.length;
      };

      expect((await sent([record], false)) - (await sent([], false))).toBe(cost);
      expect((await sent([record], true)) - (await sent([], true))).toBe(CIRE_REPLAY_DRY_COST[of]);
    },
  );

  it.each([
    [
      "a digest stop",
      (n: number) => digestStopped(W, `usr_${n}`, at(n)),
      CIRE_REPLAY_COST.digestStop,
    ],
    ["an unlink", (n: number) => unlinked(W, `gst_${n}`, ACCOUNT, at(n)), CIRE_REPLAY_COST.unlink],
  ] as const)("%s the call cannot afford waits for the next call", async (_n, build, cost) => {
    const db = seeded();
    const fits = Math.floor(11 / cost);
    const bucket = await bucketWith(Array.from({ length: fits + 1 }, (_, n) => build(n)));

    const first = await run(db, replayCireRecords(replayInput(bucket, { budget: 11 })));
    expect(first.done).toBe(false);
    const rest = await run(
      db,
      replayCireRecords(replayInput(bucket, { budget: 11 }, first.cursor)),
    );
    expect(rest.done).toBe(true);
    const evaluated = (counts: typeof first.counts) =>
      Object.values(counts).reduce((sum, byOutcome) => sum + byOutcome.unchanged, 0);
    expect([evaluated(first.counts), evaluated(rest.counts)]).toEqual([fits, 1]);
  });

  it("the answer, the logs and the spans carry no id", async () => {
    const db = seeded();
    const records = [digestStopped(W, P2, at(30)), unlinked(W, G, ACCOUNT, at(40))];
    const bucket = await bucketWith(records);
    let answer: unknown;
    let logs = "";
    const spans = await captureSpans(async () => {
      logs = await captureLogs(async () => {
        const calls = [];
        for (const dryRun of [true, false]) {
          calls.push(
            // oxlint-disable-next-line no-await-in-loop -- the dry run first
            await runCire(
              replayCireRecords(replayInput(bucket, { dryRun })).pipe(
                Effect.provideService(DbService, db),
              ),
            ),
          );
        }
        answer = calls;
      });
    });

    const outward = JSON.stringify({ answer, logs, spans });
    for (const id of [W, G, P2, ACCOUNT]) expect(outward).not.toContain(id);
    for (const name of ["cire.deletion_replay.digest_stop", "cire.deletion_replay.unlink"]) {
      expect(spans.filter((s) => s.name === name).map((s) => s.attributes)).toEqual([
        { dry_run: true, records: 1 },
        { dry_run: false, records: 1 },
      ]);
    }
  });

  it.each([
    ["digest_stop", false, /^insert into "host_rsvp_notices"/i, digestStopped(W, P2, at(30))],
    ["digest_stop", true, /"host_rsvp_notices"/, digestStopped(W, P2, at(30))],
    ["unlink", false, /^delete from "guest_account_links"/i, unlinked(W, G, ACCOUNT, at(30))],
    ["unlink", true, /^select "id" from "guest_account_links"/i, unlinked(W, G, ACCOUNT, at(30))],
  ] as const)(
    "a failed %s statement (dry: %p) names its step and no id",
    async (step, dryRun, pattern, record) => {
      const db = seeded();
      const bucket = await bucketWith([record]);
      failStatements(db, (statement) => pattern.test(statement));

      const error = await run(db, Effect.flip(replayCireRecords(replayInput(bucket, { dryRun }))));

      expect(error).toMatchObject({ _tag: "CireReplayDbError", step });
      for (const id of [W, G, P2, ACCOUNT]) expect(JSON.stringify(error)).not.toContain(id);
    },
  );
});

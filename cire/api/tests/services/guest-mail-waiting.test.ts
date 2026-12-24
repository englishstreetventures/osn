import { describe, expect, it } from "bun:test";

import { families, guestAccountLinks, guestMailWaiting, guests, weddings } from "@cire/db";
import { GUEST_EMAIL_CONSENT } from "@cire/guest-email";
import { memoryDeletionRecordBucket, SWEEP_STOP_KEY } from "@shared/db-utils/deletion-replay";
import { EmailError, type EmailService } from "@shared/email";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect, type Layer } from "effect";

import { DbService } from "../../src/db";
import type { TestDb } from "../../src/db/setup";
import { cronRunOf, HOURLY_CRON } from "../../src/lib/crons";
import { CIRE_METRICS } from "../../src/metrics";
import { hashGuestEmail } from "../../src/services/email-suppression";
import { guestCommsService } from "../../src/services/guest-comms";
import { guestEmailService } from "../../src/services/guest-email";
import { dueQuery, takeStatement } from "../../src/services/guest-mail-waiting";
import {
  createSavedAddressMail,
  type SavedAddressMailOptions,
} from "../../src/services/saved-address-mail";
import { beforeStatement, failStatements } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { bucketWith, replayed } from "../test-helpers/deletion-replay";
import {
  acceptAll,
  fakeKeyedEmail,
  type KeyedAnswer,
  unkeyedEmail,
} from "../test-helpers/fake-keyed-email";
import { insertGuestAccountLink } from "../test-helpers/guest-account-link";
import {
  counterKeys,
  dateOf,
  guestMailDb,
  household,
  later,
  LINKS,
  logOf,
  NOW,
  sentTo,
  spend,
  spent,
  unsubscribed,
  WEDDING,
} from "../test-helpers/guest-mail";
import { counterValue } from "../test-helpers/metrics-harness";
import { insertWedding } from "../test-helpers/wedding";

const HOUR = 3_600_000;
const MINUTE = 60_000;
const ADA = "ada@example.test";
const BO = "bo@example.test";

const failed = (status: number, providerError?: string) =>
  new EmailError({
    reason: status === 429 ? "rate_limited" : "dispatch_failed",
    status,
    providerError,
  });
const quotaSpent = failed(429, "daily_quota_exceeded");
const tooFast = failed(429, "rate_limit_exceeded");
const keyRevoked = failed(401, "invalid_api_key");
const alreadySent = failed(409, "invalid_idempotent_request");

const mailer = (layer: Layer.Layer<EmailService>, over: Partial<SavedAddressMailOptions> = {}) =>
  createSavedAddressMail({
    emailLayer: layer,
    links: LINKS,
    webOrigin: "https://invite.example.test",
    restoreStop: { bucket: undefined, deployed: false },
    alert: null,
    timeout: "30 millis",
    ...over,
  });

const run = <A, E>(db: TestDb, effect: Effect.Effect<A, E, DbService>) =>
  Effect.runPromise(effect.pipe(Effect.provideService(DbService, db)));

let sequence = 0;

function emptySeat(db: TestDb, familyId = household(db)): string {
  sequence += 1;
  const id = `gst_w${String(sequence).padStart(4, "0")}`;
  db.insert(guests)
    .values({
      id,
      familyId,
      firstName: "G",
      sortOrder: sequence,
      createdAt: dateOf(NOW),
      updatedAt: dateOf(NOW),
    })
    .run();
  return id;
}

const seatOf = (db: TestDb, guestId: string, email: string | null = null, weddingId = WEDDING) => ({
  guestId,
  weddingId,
  familyId: db
    .select({ familyId: guests.familyId })
    .from(guests)
    .where(eq(guests.id, guestId))
    .get()!.familyId,
  email,
  rsvpClosed: false,
  optOuts: 0,
});

async function store(
  db: TestDb,
  mail: ReturnType<typeof mailer>,
  guestId: string,
  address: string,
  at: Temporal.Instant,
  weddingId = WEDDING,
) {
  const counting = await run(db, mail.counting(weddingId));
  return run(
    db,
    guestEmailService.setOwn(seatOf(db, guestId, null, weddingId), address, {
      counting: counting!,
      now: at,
    }),
  );
}

async function save(
  db: TestDb,
  layer: Layer.Layer<EmailService>,
  guestId: string,
  address: string,
  at: Temporal.Instant = NOW,
  over: Partial<SavedAddressMailOptions> = {},
  weddingId = WEDDING,
) {
  const mail = mailer(layer, over);
  const { promised } = await store(db, mail, guestId, address, at, weddingId);
  if (promised !== undefined) await run(db, mail.send(promised, at));
  return promised;
}

const drain = (
  db: TestDb,
  layer: Layer.Layer<EmailService>,
  at: Temporal.Instant,
  over: Partial<SavedAddressMailOptions> = {},
) => run(db, mailer(layer, over).drain(at));

const waiting = (db: TestDb) => db.select().from(guestMailWaiting).all();

async function countedAs() {
  const outcomes = ["sent", "kept", "dropped", "expired"] as const;
  const read = () =>
    Promise.all(
      outcomes.map((outcome) => counterValue(CIRE_METRICS.guestMailWaiting, { outcome })),
    );
  const from = await read();
  return async () => {
    const to = await read();
    return Object.fromEntries(
      outcomes.flatMap((outcome, i) => (to[i] === from[i] ? [] : [[outcome, to[i]! - from[i]!]])),
    );
  };
}

async function drained(db: TestDb, at: Temporal.Instant, answer?: KeyedAnswer) {
  const { calls, layer } = fakeKeyedEmail((_, inputs) => answer ?? acceptAll(inputs));
  await drain(db, layer, at);
  return { to: sentTo(calls), keys: calls.map((call) => call.idempotencyKey) };
}

describe("an own-save email that did not go", () => {
  it("Q1 waits with no address or hash, goes an hour later, once, and is counted once", async () => {
    const db = guestMailDb();
    const ada = emptySeat(db);
    await save(db, fakeKeyedEmail(() => tooFast).layer, ada, ADA);
    const [row] = waiting(db);
    expect(row).toMatchObject({ guestId: ada, kind: "address_saved" });
    expect(row?.nextAt).toEqual(later(HOUR));
    const kept = JSON.stringify(row);
    for (const secret of [ADA, "example.test", await hashGuestEmail(WEDDING, ADA)]) {
      expect(kept).not.toContain(secret);
    }
    expect((await drained(db, later(HOUR - MINUTE))).to).toEqual([]);
    expect((await drained(db, later(HOUR))).to).toEqual([ADA]);
    expect(waiting(db)).toEqual([]);
    expect((await drained(db, later(5 * HOUR))).to).toEqual([]);
    const { wedding, weddingPair, mailbox } = await counterKeys(ADA);
    expect([wedding, weddingPair, mailbox].map((key) => spent(db, key))).toEqual([1, 1, 1]);
  });

  it.each<[string, KeyedAnswer, number, string]>([
    ["the whole call refused", keyRevoked, 1, "kept"],
    ["sent", { accepted: 1, refused: 0, refusedIndexes: [] }, 0, "sent"],
    ["its address refused", { accepted: 0, refused: 1, refusedIndexes: [0] }, 0, "dropped"],
  ])("Q2 %s leaves the row it should, and is counted", async (_, answer, rows, outcome) => {
    const db = guestMailDb();
    const counted = await countedAs();
    await save(db, fakeKeyedEmail(() => answer).layer, emptySeat(db), ADA);
    expect(waiting(db)).toHaveLength(rows);
    expect(await counted()).toEqual({ [outcome]: 1 });
  });

  it("Q2b an email over a limit does not wait", async () => {
    const db = guestMailDb();
    spend(db, (await counterKeys(ADA)).mailbox, 5);
    const { calls, layer } = fakeKeyedEmail();
    const counted = await countedAs();
    await save(db, layer, emptySeat(db), ADA);
    expect(calls).toEqual([]);
    expect(waiting(db)).toEqual([]);
    expect(await counted()).toEqual({ dropped: 1 });
  });

  it("Q2c waits out a restore, untouched, and goes once the stop is lifted", async () => {
    const db = guestMailDb();
    const bucket = memoryDeletionRecordBucket();
    await bucket.put(SWEEP_STOP_KEY, "restore");
    const restoreStop = { bucket, deployed: true };
    const { calls, layer } = fakeKeyedEmail();
    await save(db, layer, emptySeat(db), ADA, NOW, { restoreStop });
    const before = waiting(db);
    expect(before).toHaveLength(1);
    await drain(db, layer, later(2 * HOUR), { restoreStop });
    expect(waiting(db)).toEqual(before);
    await bucket.delete(SWEEP_STOP_KEY);
    await drain(db, layer, later(3 * HOUR), { restoreStop });
    expect(sentTo(calls)).toEqual([ADA]);
  });

  it("Q2d leaves what waits untouched while nothing can be delivered", async () => {
    const db = guestMailDb();
    await save(db, fakeKeyedEmail(() => tooFast).layer, emptySeat(db), ADA);
    const before = waiting(db);
    await drain(db, unkeyedEmail().layer, later(2 * HOUR));
    await drain(db, fakeKeyedEmail().layer, later(2 * HOUR), { links: null });
    expect(waiting(db)).toEqual(before);
    expect((await drained(db, later(2 * HOUR))).to).toEqual([ADA]);
  });

  it("Q3 keeps one key through every try once one went unanswered, and a repeat Resend knows ends it as sent", async () => {
    const db = guestMailDb();
    const ada = emptySeat(db);
    const first = fakeKeyedEmail(() => "hang");
    await save(db, first.layer, ada, ADA);
    const bo = emptySeat(db);
    const key = first.calls[0]!.idempotencyKey;
    expect(await drained(db, later(HOUR), tooFast)).toEqual({ to: [ADA], keys: [key] });
    expect(await drained(db, later(3 * HOUR), "hang")).toEqual({
      to: [ADA, ADA],
      keys: [key, key],
    });

    await save(db, fakeKeyedEmail(() => tooFast).layer, bo, BO, later(6 * HOUR));
    const { calls, layer } = fakeKeyedEmail((call, inputs) =>
      call === 0 ? alreadySent : acceptAll(inputs),
    );
    await drain(db, layer, later(7 * HOUR));
    expect(calls.map((call) => [call.inputs[0]!.to, call.idempotencyKey === key])).toEqual([
      [ADA, true],
      [BO, false],
    ]);
    expect(waiting(db)).toEqual([]);
  });

  it("Q3b a try under the same key takes no count and gives none back, on a later day too", async () => {
    const db = guestMailDb();
    const evening = Temporal.Instant.from("2026-12-15T23:30:00Z");
    const ada = emptySeat(db);
    await save(db, fakeKeyedEmail(() => "hang").layer, ada, ADA, evening);
    const tomorrow = "2026-12-16";
    const { mailbox, wedding } = await counterKeys(ADA);
    spend(db, mailbox, 5, tomorrow);
    spend(db, wedding, 3, tomorrow);
    const at = (hours: number) => evening.add({ hours });
    expect((await drained(db, at(1), tooFast)).to).toEqual([ADA]);
    expect([spent(db, mailbox, tomorrow), spent(db, wedding, tomorrow)]).toEqual([5, 3]);
    expect((await drained(db, at(3))).to).toEqual([ADA]);
    expect([spent(db, mailbox, tomorrow), spent(db, wedding, tomorrow)]).toEqual([5, 3]);
  });

  it("Q3c takes a new key after a try that surely did not go", async () => {
    const db = guestMailDb();
    const first = fakeKeyedEmail(() => tooFast);
    await save(db, first.layer, emptySeat(db), ADA);
    const { to, keys } = await drained(db, later(HOUR));
    expect(to).toEqual([ADA]);
    expect(keys[0]).not.toBe(first.calls[0]!.idempotencyKey);
  });

  it("Q3d drops an email nobody answered for 23 hours after its first try", async () => {
    const db = guestMailDb();
    await save(db, fakeKeyedEmail(() => "hang").layer, emptySeat(db), ADA);
    expect((await drained(db, later(23 * HOUR - MINUTE), tooFast)).to).toEqual([ADA]);
    expect((await drained(db, later(23 * HOUR))).to).toEqual([]);
    expect(waiting(db)).toEqual([]);
  });

  it.each<[string, (db: TestDb) => { over: Partial<SavedAddressMailOptions>; lift: () => void }]>([
    [
      "the restore stop held",
      () => ({ over: { restoreStop: { bucket: undefined, deployed: true } }, lift: () => {} }),
    ],
    [
      "could not write its log",
      (db) => ({ over: {}, lift: failStatements(db, (text) => REFUSED_LOG.test(text)).restore }),
    ],
  ])(
    "Q3e an email whose first try %s is counted when it goes, and held at a limit",
    async (_, hold) => {
      for (const [before, goes] of [
        [0, [ADA]],
        [5, []],
      ] as const) {
        const db = guestMailDb();
        const first = fakeKeyedEmail();
        const guestId = emptySeat(db);
        const { over, lift } = hold(db);
        await save(db, first.layer, guestId, ADA, NOW, over);
        lift();
        expect(first.calls).toEqual([]);
        expect(waiting(db)).toHaveLength(1);
        const { mailbox, wedding } = await counterKeys(ADA);
        expect(spent(db, mailbox)).toBe(0);
        spend(db, mailbox, before);
        expect((await drained(db, later(HOUR))).to).toEqual([...goes]);
        expect([spent(db, mailbox), spent(db, wedding)]).toEqual([
          before + goes.length,
          goes.length,
        ]);
      }
    },
  );

  it("Q3f counts an email a Worker cut off before its first try, and one cut off after a count is not counted twice", async () => {
    const db = guestMailDb();
    await store(db, mailer(fakeKeyedEmail().layer), emptySeat(db), ADA, NOW);
    const { mailbox } = await counterKeys(ADA);
    const cut = fakeKeyedEmail(() => new Promise<KeyedAnswer>(() => {}));
    const control = new AbortController();
    const running = Effect.runPromiseExit(
      mailer(cut.layer, { timeout: "1 hour" })
        .drain(later(HOUR))
        .pipe(Effect.provideService(DbService, db)),
      { signal: control.signal },
    );
    while (cut.calls.length === 0) await new Promise((resolve) => setImmediate(resolve));
    control.abort();
    await running;
    expect(spent(db, mailbox)).toBe(1);
    expect((await drained(db, later(3 * HOUR))).to).toEqual([ADA]);
    expect(spent(db, mailbox)).toBe(1);
  });

  it("Q3g an email that gave its counts back is counted again by its next try, though the write after them failed", async () => {
    const db = guestMailDb();
    const fault = failStatements(db, (text) =>
      /^update "guest_mail_waiting" set "attempts"/i.test(text),
    );
    await save(db, fakeKeyedEmail(() => quotaSpent).layer, emptySeat(db), ADA);
    expect(fault.failed()).toBe(1);
    fault.restore();
    const { mailbox } = await counterKeys(ADA);
    expect(spent(db, mailbox)).toBe(0);
    expect((await drained(db, later(HOUR))).to).toEqual([ADA]);
    expect(spent(db, mailbox)).toBe(1);
  });

  it("Q3h an email whose seat was linked to an account after an unanswered try is a new one: its own key, counted, and held at a limit", async () => {
    for (const [before, goes] of [
      [0, [EVE]],
      [5, []],
    ] as const) {
      const db = guestMailDb();
      const ada = emptySeat(db);
      const first = fakeKeyedEmail(() => "hang");
      await save(db, first.layer, ada, ADA);
      linked(db, ada, later(MINUTE));
      const { mailbox } = await counterKeys(EVE);
      spend(db, mailbox, before);
      const { to, keys } = await drained(db, later(HOUR));
      expect(to).toEqual([...goes]);
      expect(keys).not.toContain(first.calls[0]!.idempotencyKey);
      expect(spent(db, mailbox)).toBe(before + goes.length);
    }
  });

  it("Q3i an email whose account was unlinked after an unanswered try is a new one to the seat's own address", async () => {
    const db = guestMailDb();
    const ada = emptySeat(db);
    linked(db, ada, later(-HOUR));
    const first = fakeKeyedEmail(() => "hang");
    await save(db, first.layer, ada, ADA);
    expect(sentTo(first.calls)[0]).toBe(EVE);
    db.delete(guestAccountLinks).run();
    const { to, keys } = await drained(db, later(HOUR));
    expect(to).toEqual([ADA]);
    expect(keys).not.toContain(first.calls[0]!.idempotencyKey);
    expect(spent(db, (await counterKeys(ADA)).mailbox)).toBe(1);
  });

  it.each([ADA, BO])(
    "Q3j a linked guest's second save, of %s, leaves the email nobody answered to its retry, a new one to the account",
    async (second) => {
      const db = guestMailDb();
      const ada = emptySeat(db);
      linked(db, ada, later(-HOUR));
      const first = fakeKeyedEmail(() => "hang");
      await save(db, first.layer, ada, ADA);
      const { calls, layer } = fakeKeyedEmail();
      await save(db, layer, ada, second, later(5 * MINUTE));
      expect(calls).toEqual([]);
      const { to, keys } = await drained(db, later(HOUR));
      expect(to).toEqual([EVE]);
      expect(keys).not.toContain(first.calls[0]!.idempotencyKey);
      expect(spent(db, (await counterKeys(EVE)).mailbox)).toBe(2);
      expect(waiting(db)).toEqual([]);
    },
  );

  it("Q3k an email whose account changed its address after an unanswered try is a new one: its own key, counted, and held at a limit", async () => {
    for (const [before, goes] of [
      [0, [BO]],
      [5, []],
    ] as const) {
      const db = guestMailDb();
      const ada = emptySeat(db);
      linked(db, ada, later(-HOUR));
      const first = fakeKeyedEmail(() => "hang");
      await save(db, first.layer, ada, ADA);
      expect(sentTo(first.calls)[0]).toBe(EVE);
      db.update(guestAccountLinks).set({ accountEmail: BO }).run();
      const { mailbox } = await counterKeys(BO);
      spend(db, mailbox, before);
      const { to, keys } = await drained(db, later(HOUR));
      expect(to).toEqual([...goes]);
      expect(keys).not.toContain(first.calls[0]!.idempotencyKey);
      expect(spent(db, mailbox)).toBe(before + goes.length);
      expect(waiting(db)).toHaveLength(1 - goes.length);
    }
  });

  const DROPPED_ROW = /^delete from "guest_mail_waiting"/i;
  async function wentButStillWaits(db: TestDb, ada: string) {
    const { calls, layer } = fakeKeyedEmail();
    const mail = mailer(layer);
    const { promised } = await store(db, mail, ada, ADA, NOW);
    const fault = failStatements(db, (text) => DROPPED_ROW.test(text));
    await run(db, mail.send(promised!, NOW));
    expect(fault.failed()).toBe(1);
    fault.restore();
    expect(waiting(db)).toHaveLength(1);
    return sentTo(calls);
  }

  it.each<[string, boolean]>([
    ["the seat's own address", false],
    ["its linked account", true],
  ])(
    "Q3l an email that went to %s does not go again when its Worker stopped before the row was dropped",
    async (_, toAccount) => {
      const db = guestMailDb();
      const ada = emptySeat(db);
      if (toAccount) linked(db, ada, later(-HOUR));
      const to = toAccount ? EVE : ADA;
      expect(await wentButStillWaits(db, ada)).toEqual([to]);
      const counted = await countedAs();
      const logs = await captureLogs(async () => {
        expect((await drained(db, later(HOUR))).to).toEqual([]);
      });
      expect(waiting(db)).toEqual([]);
      expect(await counted()).toEqual({ sent: 1 });
      expect(logs).not.toContain("WARN");
      expect(spent(db, (await counterKeys(to)).mailbox)).toBe(1);
    },
  );

  it.each<[string, boolean]>([
    ["the seat's own address", false],
    ["its linked account", true],
  ])(
    "Q3m after an email that went to %s and still has its row, a later save's email goes, and a save past the day's count makes none",
    async (_, toAccount) => {
      for (const past of [false, true]) {
        const db = guestMailDb();
        const ada = emptySeat(db);
        if (toAccount) linked(db, ada, later(-HOUR));
        await wentButStillWaits(db, ada);
        if (past) spend(db, `guest-saves:${seatOf(db, ada).familyId}`, 10);
        const mail = mailer(fakeKeyedEmail().layer);
        const { promised } = await store(db, mail, ada, ADA, later(20 * MINUTE));
        expect(promised === undefined).toBe(past);
        const { to } = await drained(db, later(2 * HOUR));
        expect(to).toEqual(past ? [] : [toAccount ? EVE : ADA]);
        expect(waiting(db)).toEqual([]);
      }
    },
  );

  it("Q3n an email nobody answered waits on, though another of its seat went in the same second", async () => {
    const db = guestMailDb();
    const ada = emptySeat(db);
    await save(db, fakeKeyedEmail().layer, ada, ADA);
    const second = fakeKeyedEmail(() => "hang");
    await save(db, second.layer, ada, ADA);
    expect(logOf(db, ada)).toEqual(["address_saved sent/", "address_saved unknown/timeout"]);
    expect(await drained(db, later(HOUR))).toEqual({
      to: [ADA],
      keys: [second.calls[0]!.idempotencyKey],
    });
  });

  const REFUSED_LOG = /^insert into "guest_comms_log"/i;
  const EVE = "eve@example.test";
  const linked = (db: TestDb, guestId: string, at: Temporal.Instant) =>
    insertGuestAccountLink(db, {
      guestId,
      osnAccountId: "acc_eve",
      osnProfileId: "usr_eve",
      accountEmail: EVE,
      linkedAt: dateOf(at),
    });

  it("Q4 does not wait with an unanswered request to confirm, and does with a refused one", async () => {
    for (const [answer, rows] of [
      ["hang", 0],
      [tooFast, 1],
    ] as const) {
      const db = guestMailDb();
      await unsubscribed(db, ADA);
      const { calls, layer } = fakeKeyedEmail(() => answer);
      await save(db, layer, emptySeat(db), ADA);
      expect(calls[0]!.inputs[0]!.template).toBe("guest-address-confirmation");
      expect(waiting(db)).toHaveLength(rows);
    }
  });

  const removed = (db: TestDb, ada: string) =>
    run(db, guestEmailService.removeOwn(seatOf(db, ada, ADA)));
  it.each<[string, (db: TestDb, ada: string) => Promise<unknown> | unknown]>([
    ["its guest removed the address", removed],
    [
      "its guest unsubscribed",
      async (db, ada) =>
        run(
          db,
          guestCommsService.unsubscribe(
            {
              weddingId: WEDDING,
              guestId: ada,
              emailHash: await hashGuestEmail(WEDDING, ADA),
              osnAccountId: null,
              sentAt: NOW,
            },
            later(MINUTE),
          ),
        ),
    ],
    [
      "the hosts gave the seat another address",
      async (db, ada) =>
        db
          .update(guests)
          .set({
            email: BO,
            emailHash: await hashGuestEmail(WEDDING, BO),
            emailSource: "organiser_attested",
            emailConsentAt: dateOf(NOW),
          })
          .where(eq(guests.id, ada))
          .run(),
    ],
    [
      "a hosts' undo put back an address its guest had corrected",
      async (db, ada) => {
        await save(db, fakeKeyedEmail().layer, ada, BO, later(MINUTE));
        db.update(guests)
          .set({
            email: ADA,
            emailHash: await hashGuestEmail(WEDDING, ADA),
            emailSource: "guest",
            emailConsentAt: dateOf(NOW),
            emailConsentVersion: GUEST_EMAIL_CONSENT.version,
          })
          .where(eq(guests.id, ada))
          .run();
      },
    ],
    [
      "a hosts' undo put back another address, which its guest then saves past the day's count",
      async (db, ada) => {
        db.update(guests)
          .set({
            email: BO,
            emailHash: await hashGuestEmail(WEDDING, BO),
            emailSource: "guest",
            emailConsentAt: dateOf(later(-HOUR)),
          })
          .where(eq(guests.id, ada))
          .run();
        spend(db, `guest-saves:${seatOf(db, ada).familyId}`, 10);
        const { layer } = fakeKeyedEmail();
        expect(await save(db, layer, ada, BO, later(MINUTE))).toBeUndefined();
      },
    ],
    [
      "the household was withdrawn",
      (db) =>
        db
          .update(families)
          .set({ deactivatedAt: dateOf(later(MINUTE)) })
          .run(),
    ],
    [
      "the wedding was deleted",
      (db) =>
        db
          .update(weddings)
          .set({ deletedAt: dateOf(later(MINUTE)) })
          .run(),
    ],
  ])("Q5 mails nothing once %s", async (_, change) => {
    const db = guestMailDb();
    const ada = emptySeat(db);
    await save(db, fakeKeyedEmail(() => tooFast).layer, ada, ADA);
    expect(waiting(db)).toHaveLength(1);
    await change(db, ada);
    expect((await drained(db, later(HOUR))).to).toEqual([]);
    expect(waiting(db)).toEqual([]);
  });

  it("Q6 a Worker cut off after the save, or inside a later try, leaves the email to the next run, under one key", async () => {
    const db = guestMailDb();
    const promised = await store(db, mailer(fakeKeyedEmail().layer), emptySeat(db), ADA, NOW);
    expect(promised.promised).toBeDefined();
    expect(waiting(db)).toHaveLength(1);

    const cut = fakeKeyedEmail(() => new Promise<KeyedAnswer>(() => {}));
    const control = new AbortController();
    const running = Effect.runPromiseExit(
      mailer(cut.layer, { timeout: "1 hour" })
        .drain(later(HOUR))
        .pipe(Effect.provideService(DbService, db)),
      { signal: control.signal },
    );
    while (cut.calls.length === 0) await new Promise((resolve) => setImmediate(resolve));
    control.abort();
    await running;
    const { to, keys } = await drained(db, later(3 * HOUR));
    expect(to).toEqual([ADA]);
    expect(keys).toEqual([cut.calls[0]!.idempotencyKey]);
  });

  it.each<[string, KeyedAnswer]>([
    ["sent", { accepted: 1, refused: 0, refusedIndexes: [] }],
    ["refused", keyRevoked],
    ["over the day's quota", quotaSpent],
  ])(
    "Q6b a first try that ends as %s after a second save changes nothing of the second's email",
    async (_, answer) => {
      const db = guestMailDb();
      const ada = emptySeat(db);
      let release: (answer: KeyedAnswer) => void = () => {};
      const held = fakeKeyedEmail(() => new Promise<KeyedAnswer>((resolve) => (release = resolve)));
      const first = save(db, held.layer, ada, ADA, NOW, { timeout: "1 hour" });
      while (held.calls.length === 0) await new Promise((resolve) => setImmediate(resolve));
      const second = fakeKeyedEmail(() => "hang");
      await save(db, second.layer, ada, ADA, later(MINUTE));
      const before = waiting(db);
      expect(before).toHaveLength(1);
      expect(before[0]?.unsureSince).toEqual(later(MINUTE));
      release(answer);
      await first;
      expect(waiting(db)).toEqual(before);
      expect(await drained(db, later(HOUR + MINUTE))).toEqual({
        to: [ADA],
        keys: [second.calls[0]!.idempotencyKey],
      });
    },
  );

  it("Q6c a first try that is counted after a second save marks nothing of the second's email", async () => {
    const db = guestMailDb();
    const ada = emptySeat(db);
    const mail = mailer(fakeKeyedEmail(() => tooFast).layer);
    const first = await store(db, mail, ada, ADA, NOW);
    const second = await store(db, mail, ada, ADA, NOW);
    const before = waiting(db);
    await run(db, mailer(fakeKeyedEmail(() => "hang").layer).send(first.promised!, NOW));
    expect(before).toMatchObject([{ sendId: second.promised!.sendId, unsureSince: null }]);
    expect(waiting(db)).toEqual(before);
  });

  it("Q6d a new save's email starts over: its tries, its times and its key", async () => {
    const db = guestMailDb();
    const ada = emptySeat(db);
    await save(db, fakeKeyedEmail(() => tooFast).layer, ada, ADA);
    await drained(db, later(HOUR), "hang");
    const [old] = waiting(db);
    expect(old).toMatchObject({ attempts: 1, unsureSince: later(HOUR) });
    const at = later(2 * HOUR + MINUTE);
    const { promised } = await store(db, mailer(fakeKeyedEmail().layer), ada, ADA, at);
    expect(promised?.sendId).not.toBe(old?.sendId);
    expect(waiting(db)).toEqual([
      {
        guestId: ada,
        kind: "address_saved",
        savedAt: at,
        sendId: promised!.sendId,
        attempts: 0,
        nextAt: at.add({ hours: 1 }),
        createdAt: at,
        unsureSince: null,
      },
    ]);
  });

  const threeWaiting = async (db: TestDb) => {
    const { layer } = fakeKeyedEmail(() => tooFast);
    for (const [n, minutes] of [
      [1, 20],
      [2, 0],
      [3, 10],
    ] as const) {
      await save(db, layer, emptySeat(db), `g${n}@example.test`, later(minutes * MINUTE));
    }
  };

  it("Q7 tries two a run, the longest due first, and leaves one that is not due", async () => {
    const db = guestMailDb();
    await threeWaiting(db);
    expect((await drained(db, later(HOUR + 10 * MINUTE))).to).toEqual([
      "g2@example.test",
      "g3@example.test",
    ]);
    expect((await drained(db, later(HOUR + 19 * MINUTE))).to).toEqual([]);
    expect((await drained(db, later(HOUR + 20 * MINUTE))).to).toEqual(["g1@example.test"]);
  });

  it.each<[string, KeyedAnswer, number]>([
    ["a rate limit", tooFast, 1],
    ["no answer", "hang", 2],
  ])("Q7b a run stops at %s and leaves the next email as it was", async (_, answer, requests) => {
    const db = guestMailDb();
    await threeWaiting(db);
    const second = waiting(db).find((row) => row.nextAt.equals(later(70 * MINUTE)));
    expect((await drained(db, later(2 * HOUR), answer)).to).toEqual(
      Array.from({ length: requests }, () => "g2@example.test"),
    );
    expect(waiting(db)).toContainEqual(second!);
  });

  it("Q7c two runs at once send one email", async () => {
    const db = guestMailDb();
    await save(db, fakeKeyedEmail(() => tooFast).layer, emptySeat(db), ADA);
    const { calls, layer } = fakeKeyedEmail();
    await Promise.all([drain(db, layer, later(HOUR)), drain(db, layer, later(HOUR))]);
    expect(sentTo(calls)).toEqual([ADA]);
  });

  it("Q7d takes the weddings in turn, the one with the fewest waiting first, however long the others' have waited", async () => {
    const db = guestMailDb();
    const { layer } = fakeKeyedEmail(() => tooFast);
    let minutes = 0;
    for (const [weddingId, emails] of [
      ["wed_a", 4],
      ["wed_b", 3],
      ["wed_c", 1],
    ] as const) {
      insertWedding(db, { id: weddingId, slug: weddingId, displayName: weddingId });
      for (let n = 0; n < emails; n += 1) {
        const guestId = emptySeat(db, household(db, weddingId));
        await save(
          db,
          layer,
          guestId,
          `${weddingId}.${n}@example.test`,
          later(minutes * MINUTE),
          {},
          weddingId,
        );
        minutes += 1;
      }
    }
    expect((await drained(db, later(2 * HOUR))).to).toEqual([
      "wed_c.0@example.test",
      "wed_b.0@example.test",
    ]);
  });

  it("Q7e finds what is due by its index, and reads no whole table", () => {
    const db = guestMailDb();
    const { sql: text, params } = dueQuery(db, NOW).toSQL();
    const plan = db.$client
      .query<{ detail: string }, (string | number)[]>(`EXPLAIN QUERY PLAN ${text}`)
      .all(...(params as (string | number)[]))
      .map((row) => row.detail)
      .join("\n");
    expect(plan).toContain("SEARCH guest_mail_waiting USING INDEX guest_mail_waiting_next_idx");
    expect(plan).not.toMatch(/SCAN (guest_mail_waiting|guests|families)/);
  });

  it("Q7f a run stops at an email whose log cannot be written, and leaves the next one untried", async () => {
    const db = guestMailDb();
    const { layer } = fakeKeyedEmail(() => tooFast);
    await save(db, layer, emptySeat(db), ADA);
    await save(db, layer, emptySeat(db), BO, later(MINUTE));
    const fault = failStatements(db, (text) => REFUSED_LOG.test(text));
    await drain(db, fakeKeyedEmail().layer, later(2 * HOUR));
    fault.restore();
    expect(waiting(db).map((row) => row.attempts)).toEqual([1, 0]);
  });

  it("Q7g takes one from each of two weddings with several waiting", async () => {
    const db = guestMailDb();
    const { layer } = fakeKeyedEmail(() => tooFast);
    let minutes = 0;
    for (const [weddingId, emails] of [
      ["wed_a", 2],
      ["wed_b", 3],
    ] as const) {
      insertWedding(db, { id: weddingId, slug: weddingId, displayName: weddingId });
      for (let n = 0; n < emails; n += 1) {
        const guestId = emptySeat(db, household(db, weddingId));
        const address = `${weddingId}.${n}@example.test`;
        await save(db, layer, guestId, address, later(minutes * MINUTE), {}, weddingId);
        minutes += 1;
      }
    }
    expect((await drained(db, later(2 * HOUR))).to).toEqual([
      "wed_a.0@example.test",
      "wed_b.0@example.test",
    ]);
  });

  it("Q7h a second run holding an email the first has put off to the next day does not take it", async () => {
    const db = guestMailDb();
    await save(db, fakeKeyedEmail(() => "hang").layer, emptySeat(db), ADA);
    const { calls, layer } = fakeKeyedEmail(() => quotaSpent);
    const [due] = await dueQuery(db, later(HOUR));
    await drain(db, layer, later(HOUR));
    expect(calls).toHaveLength(1);
    expect(waiting(db)[0]?.attempts).toBe(due!.attempts);
    expect(await takeStatement(db, due!, "again", later(HOUR))).toEqual([]);
  });

  it("Q8 tries at 1, 3, 7, 15, 31 and 63 hours, then drops it at 72 and says how many", async () => {
    const db = guestMailDb();
    await save(db, fakeKeyedEmail(() => keyRevoked).layer, emptySeat(db), ADA);
    const tried: number[] = [];
    for (let hour = 1; hour < 72; hour += 1) {
      if ((await drained(db, later(hour * HOUR), keyRevoked)).to.length > 0) tried.push(hour);
    }
    expect(tried).toEqual([1, 3, 7, 15, 31, 63]);
    expect(waiting(db)).toHaveLength(1);
    const counted = await countedAs();
    const logs = await captureLogs(async () => {
      expect((await drained(db, later(72 * HOUR))).to).toEqual([]);
    });
    expect(await counted()).toEqual({ expired: 1 });
    expect(waiting(db)).toEqual([]);
    expect(logs).toContain("WARN");
    expect(logs).toMatch(/"count":1/);
  });

  it("Q8b a spent day's quota waits for the next UTC day and costs no try", async () => {
    const db = guestMailDb();
    await save(db, fakeKeyedEmail(() => quotaSpent).layer, emptySeat(db), ADA);
    const midnight = Temporal.Instant.from("2026-12-16T00:00:00Z");
    expect(waiting(db)[0]?.nextAt).toEqual(midnight);
    await drained(db, midnight, tooFast);
    expect(waiting(db)[0]?.nextAt).toEqual(Temporal.Instant.from("2026-12-16T02:00:00Z"));
  });

  it("Q8c an email held by the 1,000 of the day waits for the next UTC day, costs no try, and holds up no other", async () => {
    const db = guestMailDb();
    const { layer } = fakeKeyedEmail(() => tooFast);
    const ada = emptySeat(db);
    await save(db, layer, ada, ADA);
    await save(db, layer, emptySeat(db), BO, later(MINUTE));
    const { wedding } = await counterKeys(ADA);
    spend(db, wedding, 1000);
    expect((await drained(db, later(2 * HOUR))).to).toEqual([]);
    const midnight = Temporal.Instant.from("2026-12-16T00:00:00Z");
    expect(logOf(db, ada)).toContain("address_saved skipped/sender_limit");
    expect(
      waiting(db).map(({ nextAt, attempts, unsureSince }) => ({ nextAt, attempts, unsureSince })),
    ).toEqual([
      { nextAt: midnight, attempts: 0, unsureSince: null },
      { nextAt: midnight, attempts: 0, unsureSince: null },
    ]);
    expect((await drained(db, midnight)).to).toEqual([ADA, BO]);
    expect(spent(db, wedding, "2026-12-16")).toBe(2);
  });

  it("Q8d a first try the 1,000 of the day held waits too, and is dropped at 72 hours", async () => {
    const db = guestMailDb();
    const { wedding } = await counterKeys(ADA);
    spend(db, wedding, 1000);
    const { calls, layer } = fakeKeyedEmail();
    await save(db, layer, emptySeat(db), ADA);
    expect(calls).toEqual([]);
    expect(waiting(db).map((row) => row.nextAt)).toEqual([
      Temporal.Instant.from("2026-12-16T00:00:00Z"),
    ]);
    expect((await drained(db, later(72 * HOUR))).to).toEqual([]);
    expect(waiting(db)).toEqual([]);
  });

  it("Q8e tries an email first left unanswered at its fifth try again, under its key, before the key is forgotten", async () => {
    const db = guestMailDb();
    await save(db, fakeKeyedEmail(() => tooFast).layer, emptySeat(db), ADA);
    const calls: [hour: number, key: string][] = [];
    for (let hour = 1; hour <= 54; hour += 1) {
      const { keys } = await drained(db, later(hour * HOUR), hour < 31 ? tooFast : "hang");
      for (const key of new Set(keys)) calls.push([hour, key]);
    }
    expect(calls.map(([hour]) => hour)).toEqual([1, 3, 7, 15, 31, 52]);
    expect(calls[5]![1]).toBe(calls[4]![1]);
    expect(waiting(db)).toEqual([]);
  });

  it("Q8f tries it again before the key is forgotten when only the hours that send guest email run", async () => {
    const db = guestMailDb();
    const saved = Temporal.Instant.from("2026-12-15T23:10:00Z");
    await save(db, fakeKeyedEmail(() => tooFast).layer, emptySeat(db), ADA, saved);
    const calls: [at: string, key: string][] = [];
    for (let hour = 0; hour < 54; hour += 1) {
      const at = Temporal.Instant.from("2026-12-16T00:30:00Z").add({ hours: hour });
      if (cronRunOf(HOURLY_CRON, at) !== "hourly") continue;
      const { keys } = await drained(db, at, calls.length < 4 ? tooFast : "hang");
      for (const key of new Set(keys)) calls.push([at.toString(), key]);
    }
    expect(calls.map(([at]) => at)).toEqual([
      "2026-12-16T00:30:00Z",
      "2026-12-16T02:30:00Z",
      "2026-12-16T06:30:00Z",
      "2026-12-16T14:30:00Z",
      "2026-12-17T06:30:00Z",
      "2026-12-18T03:30:00Z",
    ]);
    expect(calls[5]![1]).toBe(calls[4]![1]);
    expect(waiting(db)).toEqual([]);
  });

  it("Q8g a later try to a linked account that its mailbox's limit holds waits for the next UTC day, costs no try, and holds up no other", async () => {
    const db = guestMailDb();
    const ada = emptySeat(db);
    linked(db, ada, later(-HOUR));
    await save(db, fakeKeyedEmail(() => "hang").layer, ada, ADA);
    await drained(db, later(HOUR), "hang");
    await save(db, fakeKeyedEmail(() => tooFast).layer, emptySeat(db), BO, later(2 * HOUR));
    const counted = await countedAs();
    expect((await drained(db, later(3 * HOUR))).to).toEqual([BO]);
    expect(await counted()).toEqual({ kept: 1, sent: 1 });
    expect(logOf(db, ada)).toContain("address_saved skipped/mailbox_limit");
    const midnight = Temporal.Instant.from("2026-12-16T00:00:00Z");
    expect(waiting(db)).toMatchObject([{ guestId: ada, attempts: 1, unsureSince: null }]);
    expect(waiting(db)[0]?.nextAt).toEqual(midnight);
    expect((await drained(db, midnight.add({ minutes: 30 }))).to).toEqual([EVE]);
    expect(waiting(db)).toEqual([]);
  });

  it("Q8h a first try to a linked account that its mailbox's limit holds does not wait", async () => {
    const db = guestMailDb();
    const ada = emptySeat(db);
    linked(db, ada, later(-HOUR));
    spend(db, (await counterKeys(EVE)).mailbox, 5);
    await save(db, fakeKeyedEmail().layer, ada, ADA);
    expect(waiting(db)).toEqual([]);
  });

  it("Q9 keeps the waiting email when its guest saves the same address past the day's count, and drops it for another address", async () => {
    const db = guestMailDb();
    const ada = emptySeat(db);
    const { layer } = fakeKeyedEmail(() => tooFast);
    await save(db, layer, ada, ADA);
    await save(db, layer, ada, ADA, later(MINUTE));
    expect(await save(db, layer, ada, ADA, later(2 * MINUTE))).toBeUndefined();
    expect((await drained(db, later(2 * HOUR))).to).toEqual([ADA]);

    await save(db, layer, ada, BO, later(3 * HOUR));
    spend(db, `guest-saves:${seatOf(db, ada).familyId}`, 10);
    expect(await save(db, layer, ada, BO, later(3 * HOUR))).toBeUndefined();
    expect(waiting(db)).toHaveLength(1);
    expect(await save(db, layer, ada, "di@example.test", later(3 * HOUR))).toBeUndefined();
    expect(waiting(db)).toEqual([]);
    spend(db, `guest-saves:${seatOf(db, ada).familyId}`, 0);
    await save(db, layer, ada, BO, later(3 * HOUR));
    const { calls, layer: working } = fakeKeyedEmail();
    await save(db, working, ada, "cy@example.test", later(3 * HOUR + MINUTE));
    expect(sentTo(calls)).toEqual(["cy@example.test"]);
    expect(waiting(db)).toEqual([]);
  });

  it("Q9b goes with the address its guest removes, at once", async () => {
    const db = guestMailDb();
    const ada = emptySeat(db);
    await save(db, fakeKeyedEmail(() => tooFast).layer, ada, ADA);
    await removed(db, ada);
    expect(waiting(db)).toEqual([]);
  });

  it("Q9c a save past the day's count that lands as a try begins leaves the email to the next run", async () => {
    const db = guestMailDb();
    const ada = emptySeat(db);
    const mail = mailer(fakeKeyedEmail().layer);
    const { promised } = await store(db, mail, ada, ADA, NOW);
    beforeStatement(db, /^select .*"wedding_slug"|^select .*"display_name"/i, () => {
      const saved = later(1000);
      db.update(guests)
        .set({ emailConsentAt: dateOf(saved) })
        .where(eq(guests.id, ada))
        .run();
      db.update(guestMailWaiting).set({ savedAt: saved }).run();
    });
    const counted = await countedAs();
    const { calls, layer } = fakeKeyedEmail();
    await run(db, mailer(layer).send(promised!, NOW));
    expect(calls).toEqual([]);
    expect(waiting(db)).toHaveLength(1);
    expect(await counted()).toEqual({ kept: 1 });
    expect((await drained(db, later(HOUR))).to).toEqual([ADA]);
  });

  it("Q10 goes with its guest", async () => {
    const db = guestMailDb();
    const ada = emptySeat(db);
    await save(db, fakeKeyedEmail(() => tooFast).layer, ada, ADA);
    db.delete(guests).where(eq(guests.id, ada)).run();
    expect(waiting(db)).toEqual([]);
  });

  it("Q13 a database restore's live replay empties the list, and its dry run does not", async () => {
    for (const dryRun of [true, false]) {
      const db = guestMailDb();
      await save(db, fakeKeyedEmail(() => tooFast).layer, emptySeat(db), ADA);
      await replayed(db, await bucketWith([]), { dryRun });
      expect(waiting(db)).toHaveLength(dryRun ? 1 : 0);
    }
  });

  it("Q14 reads and renews no hash of another seat", async () => {
    const db = guestMailDb();
    const other = emptySeat(db);
    const older = (await hashGuestEmail(WEDDING, BO)).slice(0, 64);
    db.update(guests).set({ email: BO, emailHash: older }).where(eq(guests.id, other)).run();
    const { calls, layer } = fakeKeyedEmail();
    await save(db, layer, emptySeat(db), ADA);
    expect(sentTo(calls)).toEqual([ADA]);
    expect(db.select().from(guests).where(eq(guests.id, other)).get()?.emailHash).toBe(older);
  });

  it("Q15 logs what came of the later try on the seat, and no address", async () => {
    const db = guestMailDb();
    const ada = emptySeat(db);
    await save(db, fakeKeyedEmail(() => tooFast).layer, ada, ADA);
    const logs = await captureLogs(() => drained(db, later(HOUR)));
    expect(logOf(db, ada)).toEqual(["address_saved not_sent/rate_limited", "address_saved sent/"]);
    for (const secret of [ADA, ada, WEDDING]) expect(logs).not.toContain(secret);
  });
});

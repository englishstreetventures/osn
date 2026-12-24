import { afterEach, describe, expect, it, setSystemTime } from "bun:test";

import { emailSuppressions, families, guestAccountLinks, guests } from "@cire/db";
import { EmailError, type EmailService } from "@shared/email";
import type { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect, type Layer } from "effect";

import { DbService } from "../../src/db";
import type { TestDb } from "../../src/db/setup";
import { hashGuestEmail, mailboxKey, seatStopKey } from "../../src/services/email-suppression";
import type { PreviewState } from "../../src/services/guest-comms-preview";
import { markSharedService } from "../../src/services/mark-shared";
import { regenerateCodeService } from "../../src/services/regenerate-code";
import {
  acceptAll,
  fakeKeyedEmail,
  type KeyedAnswer,
  unkeyedEmail,
} from "../test-helpers/fake-keyed-email";
import {
  insertGuestAccountLink,
  markStoppedByItsAccount,
} from "../test-helpers/guest-account-link";
import {
  counterKeys,
  dateOf,
  guestMailDb,
  hostSend,
  household,
  later,
  NOW,
  preview,
  seat,
  send,
  spend,
  unsubscribed,
  WEDDING,
} from "../test-helpers/guest-mail";
import { insertWedding } from "../test-helpers/wedding";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const ADA = "ada@example.test";
const BO = "bo@example.test";
const ACCOUNT = "account@example.test";
const NONE = { suppressed: 0, withdrawn: 0, unconfirmed: 0, same_address: 0, repeat: 0 };

afterEach(() => {
  setSystemTime();
});

const invite = (households: readonly string[] | "all" = "all") =>
  hostSend({ kind: "invite_live", households });

const run = <A, E>(db: TestDb, effect: Effect.Effect<A, E, DbService>) =>
  Effect.runPromise(effect.pipe(Effect.provideService(DbService, db)));

const replaceCode = async (db: TestDb, familyId: string, at: Temporal.Instant) => {
  setSystemTime(dateOf(at));
  await run(db, Effect.asVoid(regenerateCodeService.regenerate(WEDDING, familyId)));
  setSystemTime();
};

const see = (
  db: TestDb,
  households: readonly string[] | "all" = "all",
  minute = 0,
  layer: Layer.Layer<EmailService> = fakeKeyedEmail().layer,
) => preview(db, layer, invite(households), { now: later(minute * MINUTE) });

const go = (db: TestDb, minute = 0, answer?: KeyedAnswer) =>
  send(db, fakeKeyedEmail((_, inputs) => answer ?? acceptAll(inputs)).layer, invite(), {
    now: later(minute * MINUTE),
  });

const stopRow = async (
  db: TestDb,
  emailHash: string,
  at: Temporal.Instant,
  guestId: string | null = null,
) =>
  void db
    .insert(emailSuppressions)
    .values({
      id: crypto.randomUUID(),
      weddingId: WEDDING,
      emailHash,
      guestId,
      reason: "account_stopped",
      createdAt: at,
    })
    .run();

const hash = (email: string) => hashGuestEmail(WEDDING, email);
const accountStop = async (db: TestDb, email: string, at: Temporal.Instant) =>
  stopRow(db, mailboxKey(await hash(email)), at);
const seatStop = async (db: TestDb, guestId: string, email: string) =>
  stopRow(db, seatStopKey(await hash(email)), later(1000), guestId);
const optOut = async (db: TestDb, email: string) =>
  void db
    .insert(emailSuppressions)
    .values({
      id: crypto.randomUUID(),
      weddingId: WEDDING,
      emailHash: await hash(email),
      guestId: null,
      reason: "guest_removed",
      createdAt: NOW,
    })
    .run();
const noEmail = (db: TestDb, guestId: string) =>
  void db
    .update(guests)
    .set({ email: null, emailHash: null, emailSource: null, emailConsentAt: null })
    .where(eq(guests.id, guestId))
    .run();
const withdraw = (db: TestDb, familyId: string, at: Date | null = dateOf(NOW)) =>
  void db.update(families).set({ deactivatedAt: at }).where(eq(families.id, familyId)).run();
const link = (db: TestDb, guestId: string, over: Partial<{ accountEmail: string | null }> = {}) =>
  insertGuestAccountLink(db, {
    guestId,
    osnAccountId: "acc_ada",
    osnProfileId: "usr_ada",
    accountEmail: ACCOUNT,
    linkedAt: dateOf(later(-DAY)),
    ...over,
  });

const one = (familyId: string, state: PreviewState, codeReplaced = false) => ({
  familyId,
  state,
  codeReplaced,
});

describe("guestCommsService.preview — each household", () => {
  it("I8 I9 I10 names each guest household asked for once, by the best that can be said of its seats", async () => {
    const db = guestMailDb();
    insertWedding(db, { id: "wed_other", slug: "other", displayName: "Other" });
    const empty = household(db);
    const silent = household(db);
    noEmail(db, await seat(db, silent, ADA));
    const half = household(db);
    noEmail(db, await seat(db, half, ADA));
    await seat(db, half, BO);
    const stopped = household(db);
    await seat(db, stopped, "cy@example.test");
    await unsubscribed(db, "cy@example.test");
    const removed = household(db);
    await seat(db, removed, "dee@example.test");
    await optOut(db, "dee@example.test");
    const gone = household(db);
    noEmail(db, await seat(db, gone, ADA));
    await seat(db, gone, "eve@example.test");
    withdraw(db, gone);
    const host = household(db);
    db.update(families).set({ kind: "host" }).where(eq(families.id, host)).run();
    await seat(db, host, "host@example.test");
    const theirs = household(db, "wed_other");
    await seat(db, theirs, "fay@example.test", { weddingId: "wed_other" });

    const all = [
      one(empty, "no_address"),
      one(silent, "no_address"),
      one(half, "reached"),
      one(stopped, "skipped"),
      one(removed, "skipped"),
      one(gone, "withdrawn"),
    ];
    expect(await see(db)).toEqual({
      delivery: { state: "on" },
      toSend: 1,
      linkedAccount: 0,
      noAddress: 2,
      skipped: { ...NONE, suppressed: 1, unconfirmed: 1, withdrawn: 1 },
      households: all,
    });
    expect(await see(db, [half, stopped, theirs, host, "fam_unknown"])).toEqual({
      delivery: { state: "on" },
      toSend: 1,
      linkedAccount: 0,
      noAddress: 1,
      skipped: { ...NONE, unconfirmed: 1 },
      households: [one(half, "reached"), one(stopped, "skipped")],
    });
  });

  it("I20 counts the same with delivery off, and says it is", async () => {
    const db = guestMailDb();
    link(db, await seat(db, household(db), ADA));
    await seat(db, household(db), BO);
    const { delivery, ...counts } = await see(db);
    const off = await see(db, "all", 0, unkeyedEmail().layer);
    expect(delivery).toEqual({ state: "on" });
    expect(off).toEqual({ delivery: { state: "off", missing: "transport" }, ...counts });
    expect(counts).toMatchObject({ toSend: 1, linkedAccount: 1 });
  });

  it("counts a deleted wedding as holding nobody", async () => {
    const db = guestMailDb();
    await seat(db, household(db), ADA);
    db.run(`update weddings set deleted_at = 1`);
    expect(await see(db)).toMatchObject({ toSend: 0, noAddress: 0, households: [] });
  });

  it("counts a household it was sent to for 10 minutes as sent to, a guest added since included, and no longer", async () => {
    const db = guestMailDb();
    const home = household(db);
    await seat(db, home, ADA);
    const other = household(db);
    await go(db);
    await seat(db, home, BO);
    await seat(db, other, "cy@example.test");
    const seen = async (minute: number) => {
      const { toSend, skipped, households } = await see(db, "all", minute);
      return { toSend, repeat: skipped.repeat, states: households.map((h) => h.state) };
    };
    expect(await seen(9)).toEqual({ toSend: 1, repeat: 2, states: ["skipped", "reached"] });
    expect(await seen(10)).toEqual({ toSend: 3, repeat: 0, states: ["reached", "reached"] });
  });
});

describe("guestCommsService.preview — a code replaced after an invite email", () => {
  const mark = async (db: TestDb, familyId: string, minute: number) =>
    (await see(db, [familyId], minute)).households[0]!.codeReplaced;
  const world = async () => {
    const db = guestMailDb();
    const home = household(db);
    return { db, home, ada: await seat(db, home, ADA) };
  };

  it("I13 I15 I16 marks the household, whether or not the code was copied since, until an invite email goes with the new one", async () => {
    const { db, home } = await world();
    await go(db);
    expect(await mark(db, home, 1)).toBe(false);
    await replaceCode(db, home, later(20 * MINUTE));
    expect(await mark(db, home, 21)).toBe(true);
    const { code } = db
      .select({ code: families.publicId })
      .from(families)
      .where(eq(families.id, home))
      .get()!;
    await run(db, markSharedService.markShared(WEDDING, home, code));
    expect(await mark(db, home, 22)).toBe(true);
    await go(db, 23);
    expect(await mark(db, home, 24)).toBe(false);
  });

  it("I13 marks a household whose code was replaced in the very second of the email", async () => {
    const { db, home } = await world();
    db.update(families)
      .set({ createdAt: dateOf(later(-DAY)) })
      .run();
    await go(db);
    await replaceCode(db, home, NOW);
    expect(await mark(db, home, 1)).toBe(true);
  });

  it.each<[string, (db: TestDb, home: string, ada: string) => Promise<unknown>]>([
    ["it was never emailed", async () => {}],
    [
      "only another kind of email went",
      (db) => send(db, fakeKeyedEmail().layer, hostSend({ kind: "save_the_date" })),
    ],
    ["delivery was off", (db) => send(db, unkeyedEmail().layer, invite())],
    [
      "delivery was off and its guest's link had been stopped",
      async (db, _, ada) => {
        link(db, ada, { accountEmail: null });
        db.update(guestAccountLinks)
          .set({ mailStoppedAt: later(-HOUR) })
          .run();
        await send(db, unkeyedEmail().layer, invite());
      },
    ],
    [
      "its address was unsubscribed",
      async (db) => {
        await unsubscribed(db, ADA);
        await go(db);
      },
    ],
    [
      "its guest had opted out",
      async (db) => {
        await optOut(db, ADA);
        await go(db);
      },
    ],
    [
      "it was withdrawn",
      async (db, home) => {
        withdraw(db, home);
        await go(db);
        withdraw(db, home, null);
      },
    ],
  ])("I14 marks no household when %s", async (_, before) => {
    const { db, home, ada } = await world();
    await before(db, home, ada);
    await replaceCode(db, home, later(MINUTE));
    expect(await mark(db, home, 2)).toBe(false);
  });
});

type World = readonly [string, (db: TestDb, guestId: string) => Promise<unknown> | unknown];

const refused = new EmailError({ reason: "dispatch_failed", status: 422 });
const rateLimited = new EmailError({ reason: "rate_limited", status: 429 });
const ANSWERS: readonly [string, KeyedAnswer | undefined][] = [
  ["takes it", undefined],
  ["refuses it", refused],
  ["is over its limit", rateLimited],
  ["does not answer", "hang"],
];

const countsBefore = (answer: KeyedAnswer | undefined, nearLimit: readonly number[]) =>
  answer === "hang" ? [0] : [0, ...nearLimit];

async function told(
  { home, first }: { home: string; first: string },
  db: TestDb,
  answer: KeyedAnswer | undefined,
  spentBefore: number,
): Promise<Record<string, unknown>[]> {
  const { host } = await counterKeys(ADA);
  spend(db, host, spentBefore);
  const seen: Record<string, unknown>[] = [];
  const look = async (minute: number) => {
    const { households, ...counts } = await see(db, [home], minute);
    seen.push({ ...counts, said: households.map((h) => [h.state, h.codeReplaced]) });
  };
  await look(0);
  await go(db, 0, answer);
  await look(1);
  await go(db, 5, answer);
  await look(6);
  await look(11);
  await replaceCode(db, home, later(12 * MINUTE));
  await look(12);
  await go(db, 13, answer);
  await look(14);
  await look(30);
  db.delete(guestAccountLinks).run();
  await replaceCode(db, home, later(31 * MINUTE));
  await look(31);
  db.update(guests)
    .set({
      email: "new@example.test",
      emailHash: await hash("new@example.test"),
      emailSource: "organiser_attested",
      emailConsentAt: dateOf(later(32 * MINUTE)),
    })
    .where(eq(guests.id, first))
    .run();
  await look(33);
  return seen;
}

it("marks no household for another kind of email, which holds no code, and still counts it as sent to", async () => {
  const db = guestMailDb();
  const home = household(db);
  await seat(db, home, ADA);
  const dates = hostSend({ kind: "save_the_date" });
  const { layer } = fakeKeyedEmail();
  await send(db, layer, dates);
  await replaceCode(db, home, later(MINUTE));
  const seen = await preview(db, layer, dates, { now: later(2 * MINUTE) });
  expect(seen).toMatchObject({ skipped: { repeat: 1 }, households: [one(home, "skipped")] });
});

describe("guestCommsService.preview — what a host cannot learn from it", () => {
  const HELD: readonly World[] = [
    ["ordinary", () => {}],
    ["at its mailbox's limit", async (db) => spend(db, (await counterKeys(ADA)).mailbox, 5)],
    ["stopped by its account since it was given", (db) => accountStop(db, ADA, later(1000))],
    ["stopped by its account before it was given", (db) => accountStop(db, ADA, later(-HOUR))],
  ];

  const SEATS: readonly [string, (db: TestDb, home: string) => Promise<string>][] = [
    ["alone", (db, home) => seat(db, home, ADA)],
    [
      "with another guest at the same address",
      async (db, home) => {
        const first = await seat(db, home, ADA);
        await seat(db, home, ADA, { givenAt: later(-2 * DAY) });
        return first;
      },
    ],
    [
      "after a guest at the same address who stopped it openly",
      async (db, home) => {
        const first = await seat(db, home, ADA, { givenAt: later(-DAY) });
        await seatStop(db, first, ADA);
        await seat(db, home, ADA);
        return first;
      },
    ],
    [
      "before a guest at the same address who stopped it openly",
      async (db, home) => {
        const first = await seat(db, home, ADA);
        await seatStop(db, await seat(db, home, ADA, { givenAt: later(-DAY) }), ADA);
        return first;
      },
    ],
  ];

  const ofHeld = async (
    [, hold]: World,
    seats: (typeof SEATS)[number][1],
    answer: KeyedAnswer | undefined,
    before: number,
  ) => {
    const db = guestMailDb();
    await seat(db, household(db), BO);
    const home = household(db);
    const first = await seats(db, home);
    await seat(db, household(db), "cy@example.test");
    await hold(db, first);
    return told({ home, first }, db, answer, before);
  };

  for (const [where, seats] of SEATS) {
    it.each(ANSWERS)(
      `I11 I11b an address ${where} is told of alike however it is held, whatever comes of its email, when Resend %s`,
      async (_, answer) => {
        const as = await ofHeld(HELD[0]!, seats, undefined, 0);
        expect(as[0]).toMatchObject({ toSend: 1 });
        for (const before of countsBefore(answer, [998, 999, 1000])) {
          for (const held of HELD) {
            expect({
              of: held[0],
              before,
              seen: await ofHeld(held, seats, answer, before),
            }).toEqual({ of: held[0], before, seen: as });
          }
        }
      },
    );
  }

  it("I11 is told of alike when it changes while a send runs", async () => {
    const changes: readonly [string, (db: TestDb, home: string, id: string) => Promise<void>][] = [
      [
        "a new address",
        async (db, _, id) => {
          const email = "moved@example.test";
          db.update(guests)
            .set({ email, emailHash: await hash(email) })
            .where(eq(guests.id, id))
            .run();
        },
      ],
      ["withdrawn", async (db, home) => withdraw(db, home)],
      ["a new code", (db, home) => replaceCode(db, home, NOW)],
      ["unsubscribed", (db) => unsubscribed(db, ADA)],
    ];
    for (const [what, change] of changes) {
      const seen = [];
      for (const [, hold] of HELD) {
        const db = guestMailDb();
        const first = household(db);
        for (let n = 0; n < 100; n += 1) await seat(db, first, `guest${n}@example.test`);
        const home = household(db);
        const id = await seat(db, home, ADA);
        await hold(db, id);
        const { layer } = fakeKeyedEmail(async (call, inputs) => {
          if (call === 0) await change(db, home, id);
          return acceptAll(inputs);
        });
        await send(db, layer, invite());
        withdraw(db, home, null);
        const shown: unknown[] = [];
        const after = await see(db, [home], 1);
        await replaceCode(db, home, later(2 * MINUTE));
        for (const { households, ...counts } of [after, await see(db, [home], 3)]) {
          shown.push(counts, ...households.map((h) => [h.state, h.codeReplaced]));
        }
        seen.push(shown);
      }
      for (const other of seen.slice(1))
        expect({ what, seen: other }).toEqual({ what, seen: seen[0]! });
      expect(seen[0]!.at(-1)).toEqual([what === "unsubscribed" ? "skipped" : "reached", true]);
    }
  });

  const LINKED: readonly World[] = [
    ["ordinary", (db, id) => link(db, id)],
    ["whose account's address cire has lost", (db, id) => link(db, id, { accountEmail: null })],
    [
      "stopped from an email to somebody else",
      (db, id) => {
        link(db, id, { accountEmail: null });
        db.update(guestAccountLinks)
          .set({ mailStoppedAt: later(-HOUR) })
          .run();
      },
    ],
    [
      "whose account's address is unsubscribed",
      async (db, id) => {
        link(db, id);
        await unsubscribed(db, ACCOUNT);
      },
    ],
    [
      "whose account's address is at its limit",
      async (db, id) => {
        link(db, id);
        spend(db, (await counterKeys(ACCOUNT)).mailbox, 5);
      },
    ],
  ];

  const OWN: readonly [string, (db: TestDb, home: string, id: string) => Promise<unknown>][] = [
    ["no address of its own", async (db, _, id) => noEmail(db, id)],
    ["an address of its own", async () => {}],
    ["one of its own that is unsubscribed", (db) => unsubscribed(db, ADA)],
    ["one of its own that opted out", (db) => optOut(db, ADA)],
    ["one of its own that another guest has too", (db, home) => seat(db, home, ADA)],
    [
      "one of its own that two other guests stopped openly",
      async (db, home) => {
        await seatStop(db, await seat(db, home, ADA, { givenAt: later(-DAY) }), ADA);
        await seatStop(db, await seat(db, home, ADA, { givenAt: later(-DAY) }), ADA);
      },
    ],
  ];

  for (const [with_, own] of OWN) {
    it.each(ANSWERS)(
      `I12 a linked seat with ${with_} is told of alike whatever became of its account's address, when Resend %s`,
      async (_, answer) => {
        const ofLinked = async ([, hold]: World, to: KeyedAnswer | undefined, before: number) => {
          const db = guestMailDb();
          await seat(db, household(db), BO);
          const home = household(db);
          const first = await seat(db, home, ADA);
          await own(db, home, first);
          await seat(db, household(db), "cy@example.test");
          await hold(db, first);
          return told({ home, first }, db, to, before);
        };
        const as = await ofLinked(LINKED[0]!, undefined, 0);
        expect(as[0]).toMatchObject({ linkedAccount: 1, said: [["reached", false]] });
        for (const before of countsBefore(answer, [999, 1000])) {
          for (const state of LINKED) {
            const seen = await ofLinked(state, answer, before);
            expect({ of: state[0], before, seen }).toEqual({ of: state[0], before, seen: as });
          }
        }
      },
    );
  }

  it("tells of a seat its own account stopped as the guest list does: unsubscribed, or with no address", async () => {
    for (const [own, state, count] of [
      [ADA, "skipped", { skipped: { ...NONE, unconfirmed: 1 }, noAddress: 0 }],
      [null, "no_address", { skipped: NONE, noAddress: 1 }],
    ] as const) {
      const db = guestMailDb();
      const home = household(db);
      const id = await seat(db, home, ADA);
      link(db, id, { accountEmail: null });
      db.update(guestAccountLinks)
        .set({ mailStoppedAt: later(-HOUR) })
        .run();
      markStoppedByItsAccount(db, id, dateOf(later(-HOUR)));
      if (own === null) noEmail(db, id);
      else await seatStop(db, id, ADA);
      expect(await see(db)).toMatchObject({
        toSend: 0,
        linkedAccount: 0,
        ...count,
        households: [one(home, state)],
      });
    }
  });
});

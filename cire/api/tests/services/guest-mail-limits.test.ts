import { describe, expect, it } from "bun:test";

import { emailSuppressions, guests, weddingHosts } from "@cire/db";
import { memoryDeletionRecordBucket, SWEEP_STOP_KEY } from "@shared/db-utils/deletion-replay";
import { EmailError } from "@shared/email";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";

import type { TestDb } from "../../src/db/setup";
import { hashGuestEmail, mailboxKey } from "../../src/services/email-suppression";
import { GuestCommsPaused } from "../../src/services/guest-comms";
import { beforeStatement } from "../test-helpers";
import {
  acceptAll,
  fakeKeyedEmail,
  type KeyedAnswer,
  unkeyedEmail,
} from "../test-helpers/fake-keyed-email";
import { insertGuestAccountLink } from "../test-helpers/guest-account-link";
import {
  askedAt,
  askOf,
  counterKeys,
  dateOf,
  guestMailDb,
  HOST,
  hostSend,
  household,
  later,
  logOf,
  NOW,
  preview,
  seat,
  seatSend,
  send,
  sentTo,
  spend,
  spent,
  TODAY,
  unsubscribed,
  WEDDING,
} from "../test-helpers/guest-mail";
import { insertWedding, ownerSeat } from "../test-helpers/wedding";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MINUTE = 60_000;
const ADA = "ada@example.test";
const BO = "bo@example.test";
const refused = new EmailError({ reason: "dispatch_failed", status: 422 });
const rateLimited = new EmailError({ reason: "rate_limited", status: 429 });

const previewed = async (db: TestDb) => {
  const { households, ...counts } = await preview(db, fakeKeyedEmail().layer, hostSend(), {
    now: later(MINUTE),
  });
  return { ...counts, households: households.map((h) => [h.state, h.codeReplaced]) };
};

describe("guest email limits — a host's sends", () => {
  it("L1 one mailbox gets 5 emails a UTC day over every wedding and spelling; the 6th is logged as held and told as sent", async () => {
    const db = guestMailDb();
    const spellings = ["v.ic@gmail.com", "vic+2@googlemail.com", "vic@gmail.com"];
    const went: number[] = [];
    let last = "";
    let told: unknown;
    for (let n = 0; n < 6; n += 1) {
      const weddingId = `wed_${n}`;
      insertWedding(db, { id: weddingId, slug: `w-${n}`, displayName: `Wedding ${n}` });
      last = await seat(db, household(db, weddingId), spellings[n % 3]!, { weddingId });
      const { calls, layer } = fakeKeyedEmail();
      const answer = await send(db, layer, hostSend({ weddingId, hostOsnProfileId: `usr_${n}` }));
      told = answer.outcomes;
      went.push(sentTo(calls).length);
    }
    expect(went).toEqual([1, 1, 1, 1, 1, 0]);
    expect(logOf(db, last)).toEqual(["save_the_date skipped/mailbox_limit"]);
    expect(told).toEqual([{ guestId: last, kind: "save_the_date", result: "sent", reason: null }]);
  });

  it("L1b the limits count every `+tag` of an address as one mailbox at any domain; an unsubscribe of one stops that one", async () => {
    const db = guestMailDb();
    const home = household(db);
    for (let n = 0; n < 4; n += 1) await seat(db, home, `vic+${n}@icloud.com`);
    await unsubscribed(db, "vic+0@icloud.com");
    const { mailbox } = await counterKeys("vic@icloud.com");
    spend(db, mailbox, 3);
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer, hostSend());
    expect(calls.flatMap((call) => call.inputs.map((i) => [i.to, i.template]))).toEqual([
      ["vic+0@icloud.com", "guest-address-confirmation"],
      ["vic+1@icloud.com", "guest-address-saved"],
    ]);
    expect(spent(db, mailbox)).toBe(5);
  });

  it("L1c the requests to confirm of one batch stay together within what their mailbox, and the host for it, have left", async () => {
    for (const [before, asks] of [
      [0, 2],
      [4, 1],
      [5, 0],
    ] as const) {
      const db = guestMailDb();
      const home = household(db);
      for (let n = 0; n < 4; n += 1) {
        await seat(db, home, `vic+${n}@icloud.com`);
        await unsubscribed(db, `vic+${n}@icloud.com`);
      }
      await seat(db, home, BO);
      await unsubscribed(db, BO);
      const { mailbox, pair, host } = await counterKeys("vic@icloud.com");
      spend(db, mailbox, before);
      const { calls, layer } = fakeKeyedEmail();
      await send(db, layer, hostSend());
      const spellings = ["vic+0@icloud.com", "vic+1@icloud.com"].slice(0, asks);
      expect(sentTo(calls)).toEqual([...spellings, BO]);
      expect([spent(db, mailbox), spent(db, pair), spent(db, host)]).toEqual([
        before + asks,
        asks,
        asks + 1,
      ]);
      const claimed = await Promise.all(
        [0, 1, 2, 3].map(async (n) => (await askOf(db, `vic+${n}@icloud.com`)) !== undefined),
      );
      expect(claimed).toEqual([0, 1, 2, 3].map((n) => n < asks));
    }
  });

  it("L1d the last request a mailbox has left goes to the seat the host's last place is for", async () => {
    const db = guestMailDb();
    const home = household(db);
    await seat(db, home, "vic+0@icloud.com");
    await accountStop(db, later(-HOUR), "vic+0@icloud.com");
    await seat(db, home, "vic+1@icloud.com");
    await unsubscribed(db, "vic+1@icloud.com");
    const { mailbox, host } = await counterKeys("vic@icloud.com");
    spend(db, mailbox, 4);
    spend(db, host, 999);
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer, hostSend());
    expect(sentTo(calls)).toEqual(["vic+1@icloud.com"]);
  });

  it("L2 one host mails one mailbox twice a UTC day; another host still may", async () => {
    const db = guestMailDb();
    await seat(db, household(db), ADA);
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer, hostSend());
    await send(db, layer, hostSend({ kind: "invite_live" }));
    await send(db, layer, hostSend({ kind: "event_update" }));
    expect(calls).toHaveLength(2);
    await send(db, layer, hostSend({ kind: "rsvp_chaser", hostOsnProfileId: "usr_other" }));
    expect(calls).toHaveLength(3);
  });

  it("L3 one host sends 1,000 a UTC day, over two batches of one send, and the rest are told the limit", async () => {
    const db = guestMailDb();
    const home = household(db);
    for (let i = 0; i < 130; i += 1)
      await seat(db, home, `g${String(i).padStart(3, "0")}@example.test`);
    const { host } = await counterKeys(ADA);
    spend(db, host, 880);
    const { calls, layer } = fakeKeyedEmail();
    const { outcomes } = await send(db, layer, hostSend());
    expect(calls.map((call) => call.inputs.length)).toEqual([100, 20]);
    expect(spent(db, host)).toBe(1000);
    expect(outcomes.filter((o) => o.reason === "sender_limit")).toHaveLength(10);
    expect(outcomes.filter((o) => o.result === "sent")).toHaveLength(120);
  });

  it("L4 a request to confirm and an email count together: two requests leave the host no email for that mailbox", async () => {
    const db = guestMailDb();
    const { pair, mailbox, host } = await counterKeys(ADA);
    const asked = await seat(db, household(db), ADA);
    await unsubscribed(db, ADA);
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer, hostSend());
    expect(sentTo(calls)).toEqual([ADA]);
    expect(logOf(db, asked)).toEqual([
      "address_confirmation sent/",
      "save_the_date skipped/unconfirmed",
    ]);
    expect([spent(db, pair), spent(db, mailbox), spent(db, host)]).toEqual([1, 1, 1]);

    spend(db, pair, 2);
    insertWedding(db, { id: "wed_b", slug: "b", displayName: "B" });
    const other = await seat(db, household(db, "wed_b"), ADA, { weddingId: "wed_b" });
    await send(db, layer, hostSend({ weddingId: "wed_b" }));
    expect(calls).toHaveLength(1);
    expect(logOf(db, other)).toEqual(["save_the_date skipped/mailbox_limit"]);
  });

  it("L5 two seats with one mailbox in one batch, one email left: exactly one goes", async () => {
    const db = guestMailDb();
    await seat(db, household(db), ADA);
    await seat(db, household(db), ADA);
    const { mailbox } = await counterKeys(ADA);
    spend(db, mailbox, 4);
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer, hostSend());
    expect(sentTo(calls)).toEqual([ADA]);
    expect(spent(db, mailbox)).toBe(5);
  });

  it.each<[string, KeyedAnswer, number]>([
    ["refused", refused, 0],
    ["rate limited", rateLimited, 0],
    ["refused address by address", { accepted: 0, refused: 2, refusedIndexes: [0, 1] }, 0],
    ["not answered", "hang", 2],
  ])(
    "L6 a batch %s gives back what did not go, two emails to one mailbox as two",
    async (_, answer, kept) => {
      const db = guestMailDb();
      await seat(db, household(db), ADA);
      await seat(db, household(db), ADA);
      const { host, pair, mailbox } = await counterKeys(ADA);
      spend(db, host, 7);
      const { layer } = fakeKeyedEmail(() => answer);
      await send(db, layer, hostSend());
      expect([spent(db, host), spent(db, pair), spent(db, mailbox)]).toEqual([
        7 + kept,
        kept,
        kept,
      ]);
    },
  );

  it("L7 an email held for another reason counts nothing and takes nobody's place", async () => {
    const db = guestMailDb();
    const gone = await seat(db, household(db), ADA);
    await seat(db, household(db), ADA);
    const { host, mailbox } = await counterKeys(ADA);
    spend(db, mailbox, 4);
    spend(db, host, 999);
    beforeStatement(db, /^insert into "guest_comms_log"/i, () => {
      db.delete(guests).where(eq(guests.id, gone)).run();
    });
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer, hostSend());
    expect(sentTo(calls)).toEqual([ADA]);
    expect([spent(db, mailbox), spent(db, host)]).toEqual([5, 1000]);
  });

  it("L7b an email over its mailbox's limit takes a place in the host's 1,000, in seat order", async () => {
    for (const [before, goes] of [
      [998, [BO]],
      [999, []],
    ] as const) {
      const db = guestMailDb();
      await seat(db, household(db), ADA);
      await seat(db, household(db), BO);
      const { host, mailbox } = await counterKeys(ADA);
      spend(db, mailbox, 5);
      spend(db, host, before);
      const { calls, layer } = fakeKeyedEmail();
      await send(db, layer, hostSend());
      expect(sentTo(calls)).toEqual([...goes]);
      expect([spent(db, host), spent(db, mailbox)]).toEqual([1000, 5]);
    }
  });

  it("L7c a batch that did not go gives back no place of a linked seat whose guest went before it was counted", async () => {
    const db = guestMailDb();
    const gone = await seat(db, household(db), CY);
    link(db, gone, false);
    await seat(db, household(db), BO);
    const { host } = await counterKeys(BO);
    spend(db, host, 10);
    beforeStatement(db, /^insert into "guest_comms_log"/i, () => {
      db.delete(guests).where(eq(guests.id, gone)).run();
    });
    const { calls, layer } = fakeKeyedEmail(() => refused);
    await send(db, layer, hostSend());
    expect(sentTo(calls)).toEqual([BO]);
    expect(spent(db, host)).toBe(10);
  });

  it("L8 a send that cannot deliver counts nothing", async () => {
    const db = guestMailDb();
    await seat(db, household(db), ADA);
    await send(db, unkeyedEmail().layer, hostSend());
    await send(db, fakeKeyedEmail().layer, hostSend(), { links: null });
    const { host, pair, mailbox } = await counterKeys(ADA);
    expect([spent(db, host), spent(db, pair), spent(db, mailbox)]).toEqual([0, 0, 0]);
  });

  it("L9 a new UTC day starts at nothing and clears the days before it", async () => {
    const db = guestMailDb();
    await seat(db, household(db), ADA);
    const { host, pair, mailbox } = await counterKeys(ADA);
    spend(db, host, 1000);
    spend(db, pair, 2);
    spend(db, mailbox, 5);
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer, hostSend(), { now: Temporal.Instant.from("2026-12-16T00:00:00Z") });
    expect(calls).toHaveLength(1);
    for (const key of [host, pair, mailbox]) {
      expect([spent(db, key), spent(db, key, "2026-12-16")]).toEqual([0, 1]);
    }
  });

  it("L11 a host cannot tell an address at its limit from any other: the same answers, and the same preview between them", async () => {
    const seen = [];
    for (const before of [0, 5]) {
      const db = guestMailDb();
      await seat(db, household(db), ADA);
      spend(db, (await counterKeys(ADA)).mailbox, before);
      const { layer } = fakeKeyedEmail();
      const strip = ({ outcomes }: Awaited<ReturnType<typeof send>>) =>
        outcomes.map(({ result, reason }) => ({ result, reason }));
      const first = strip(await send(db, layer, hostSend()));
      const between = await previewed(db);
      const second = strip(await send(db, layer, hostSend(), { now: later(MINUTE) }));
      seen.push({ first, between, second });
    }
    expect(seen[1]).toEqual(seen[0]!);
    expect(seen[0]!.first).toEqual([{ result: "sent", reason: null }]);
    expect(seen[0]!.second).toEqual([{ result: "skipped", reason: "repeat" }]);
  });

  const CY = "cy@example.test";
  const accountStop = async (db: TestDb, at: Temporal.Instant, email = ADA) =>
    void db
      .insert(emailSuppressions)
      .values({
        id: crypto.randomUUID(),
        weddingId: WEDDING,
        emailHash: mailboxKey(await hashGuestEmail(WEDDING, email)),
        guestId: null,
        reason: "account_stopped",
        createdAt: at,
      })
      .run();
  const atItsLimit = async (db: TestDb) => spend(db, (await counterKeys(ADA)).mailbox, 5);
  const link = (db: TestDb, guestId: string, stopped: boolean) =>
    insertGuestAccountLink(db, {
      guestId,
      osnAccountId: "acc_ada",
      osnProfileId: "usr_ada",
      accountEmail: stopped ? null : ADA,
      mailStoppedAt: stopped ? dateOf(later(-HOUR)) : null,
      linkedAt: dateOf(later(-DAY)),
    });

  type Held = readonly [string, (db: TestDb, guestId: string) => Promise<unknown> | unknown];
  const OWN: readonly Held[] = [
    ["ordinary", () => {}],
    ["at its limit", atItsLimit],
    ["stopped by its account since it was given", (db) => accountStop(db, later(1000))],
    ["stopped by its account before it was given", (db) => accountStop(db, later(-HOUR))],
  ];
  const LINKED: readonly Held[] = [
    ["ordinary", (db, id) => link(db, id, false)],
    ["stopped from an email to somebody else", (db, id) => link(db, id, true)],
    [
      "at its limit",
      async (db, id) => {
        link(db, id, false);
        await atItsLimit(db);
      },
    ],
    [
      "unsubscribed",
      async (db, id) => {
        link(db, id, false);
        await unsubscribed(db, ADA);
      },
    ],
  ];

  async function toldOf([, hold]: Held, answer: KeyedAnswer | undefined, before: number) {
    const db = guestMailDb();
    const ids: string[] = [];
    for (const email of [BO, "ada.seat@example.test", CY]) {
      ids.push(await seat(db, household(db), email));
    }
    const [, held] = ids;
    db.update(guests)
      .set({ email: ADA, emailHash: await hashGuestEmail(WEDDING, ADA) })
      .where(eq(guests.id, held!))
      .run();
    await hold(db, held!);
    const { host } = await counterKeys(ADA);
    spend(db, host, before);
    const told = async (at: Temporal.Instant) => {
      const { layer } = fakeKeyedEmail((_, inputs) => answer ?? acceptAll(inputs));
      const { outcomes, noAddress } = await send(db, layer, hostSend(), { now: at });
      const said = outcomes.map(({ guestId, result, reason }) => [
        ids.indexOf(guestId),
        result,
        reason,
      ]);
      return { said, noAddress, spent: spent(db, host) };
    };
    const first = await told(NOW);
    const between = await previewed(db);
    return { first, between, second: await told(later(MINUTE)) };
  }

  it.each<[string, KeyedAnswer | undefined, number, string]>([
    ["with room in the day", undefined, 0, "sent/"],
    ["with 2 places left", undefined, 998, "sent/"],
    ["with 1 place left", undefined, 999, "skipped/sender_limit"],
    ["with none left", undefined, 1000, "skipped/sender_limit"],
    ["while Resend is over its limit", rateLimited, 0, "not_sent/rate_limited"],
    ["while Resend refuses the call", refused, 0, "failed/dispatch_failed"],
    ["while Resend does not answer", "hang", 0, "unknown/timeout"],
  ])(
    "L11b %s, a host is told the same of an address however it is held",
    async (_, answer, before, expected) => {
      const [ordinary, ...others] = OWN;
      const as = await toldOf(ordinary!, answer, before);
      const [, result, reason] = as.first.said[1]!;
      expect(`${result}/${reason ?? ""}`).toBe(expected);
      for (const held of others) {
        expect({ of: held[0], ...(await toldOf(held, answer, before)) }).toEqual({
          of: held[0],
          ...as,
        });
      }
    },
  );

  it("L11e a host is told the same of an address Resend refuses, whether its email or its request to confirm went", async () => {
    const third = { accepted: 2, refused: 1, refusedIndexes: [1] };
    const [ordinary, , , asked] = OWN;
    const as = await toldOf(ordinary!, third, 0);
    expect(as.first).toMatchObject({ spent: 2 });
    expect(as.first.said[1]).toEqual([1, "failed", "refused"]);
    expect((await toldOf(asked!, third, 0)).first).toEqual(as.first);
  });

  it.each<[string, KeyedAnswer | undefined, number]>([
    ["with room in the day", undefined, 0],
    ["with 2 places left", undefined, 998],
    ["with none left", undefined, 1000],
    ["while Resend is over its limit", rateLimited, 0],
    ["while Resend does not answer", "hang", 0],
  ])(
    "L11c %s, a host is told the same of a linked seat whatever became of its account's address",
    async (_, answer, before) => {
      const [ordinary, ...others] = LINKED;
      const as = await toldOf(ordinary!, answer, before);
      expect(as.first.said[1]).toEqual([1, "linked_account", null]);
      for (const held of others) {
        expect({ of: held[0], ...(await toldOf(held, answer, before)) }).toEqual({
          of: held[0],
          ...as,
        });
      }
    },
  );

  it("L11d a request to confirm takes the place of its seat, and is not made past the 1,000", async () => {
    for (const [before, asks] of [
      [999, 1],
      [1000, 0],
    ] as const) {
      const db = guestMailDb();
      const ada = await seat(db, household(db), ADA);
      await unsubscribed(db, ADA);
      const { host } = await counterKeys(ADA);
      spend(db, host, before);
      const { calls, layer } = fakeKeyedEmail();
      const { outcomes } = await send(db, layer, hostSend());
      expect(calls).toHaveLength(asks);
      expect((await askOf(db, ADA))?.requests).toBe(asks === 1 ? 1 : undefined);
      expect(outcomes.map((o) => o.reason)).toEqual(["unconfirmed"]);
      expect(logOf(db, ada)).toContain("save_the_date skipped/unconfirmed");
    }
  });
});

describe("guest email limits — a guest's own save", () => {
  it("L10 counts on the wedding and the mailbox, never on a host, and the wedding's 1,001st is held", async () => {
    const db = guestMailDb();
    const ada = await seat(db, household(db), ADA);
    const bo = await seat(db, household(db), BO);
    const keys = await counterKeys(ADA);
    spend(db, keys.wedding, 999);
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer, seatSend(ada));
    await send(db, layer, seatSend(bo));
    expect(sentTo(calls)).toEqual([ADA]);
    expect(logOf(db, bo)).toEqual(["address_saved skipped/sender_limit"]);
    expect([
      spent(db, keys.wedding),
      spent(db, keys.weddingPair),
      spent(db, keys.mailbox),
      spent(db, keys.host),
      spent(db, keys.pair),
    ]).toEqual([1000, 1, 1, 0, 0]);
  });

  const ownerAddedBy = (db: TestDb, weddingId: string, osnProfileId: string, by: string) =>
    db
      .insert(weddingHosts)
      .values({ ...ownerSeat(weddingId, osnProfileId), addedByOsnProfileId: by })
      .run();

  it("L12 counts on the owner who created the wedding over all the weddings they created, apart from their sends as a host, and the 1,001st is held", async () => {
    const db = guestMailDb([HOST]);
    insertWedding(db, { id: "wed_b", slug: "b", displayName: "B", owners: [HOST] });
    const ada = await seat(db, household(db), ADA);
    const bo = await seat(db, household(db, "wed_b"), BO, { weddingId: "wed_b" });
    const { owner, host } = await counterKeys(ADA);
    spend(db, owner, 999);
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer, seatSend(ada));
    await send(db, layer, seatSend(bo, { weddingId: "wed_b" }));
    expect(sentTo(calls)).toEqual([ADA]);
    expect(logOf(db, bo)).toEqual(["address_saved skipped/sender_limit"]);
    expect([spent(db, owner), spent(db, host)]).toEqual([1000, 0]);
    await send(db, layer, hostSend());
    expect(calls).toHaveLength(2);
  });

  it("L12b neither counts on an owner someone else added nor is held by what that owner's own weddings sent", async () => {
    const db = guestMailDb([HOST]);
    ownerAddedBy(db, WEDDING, "usr_added", HOST);
    const ada = await seat(db, household(db), ADA);
    const { owner: added } = await counterKeys(ADA, "usr_added");
    spend(db, added, 1000);
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer, seatSend(ada));
    expect(sentTo(calls)).toEqual([ADA]);
    expect(spent(db, added)).toBe(1000);
    await send(db, fakeKeyedEmail(() => refused).layer, seatSend(ada), { now: later(MINUTE) });
    expect(spent(db, added)).toBe(1000);
  });

  it("L12c counts on the wedding alone once its creator is no longer an owner", async () => {
    const db = guestMailDb([HOST]);
    ownerAddedBy(db, WEDDING, "usr_added", HOST);
    db.update(weddingHosts)
      .set({ role: "viewer" })
      .where(eq(weddingHosts.osnProfileId, HOST))
      .run();
    const ada = await seat(db, household(db), ADA);
    const { owner, wedding } = await counterKeys(ADA);
    const { owner: added } = await counterKeys(ADA, "usr_added");
    await send(db, fakeKeyedEmail().layer, seatSend(ada));
    expect([owner, added, wedding].map((key) => spent(db, key))).toEqual([0, 0, 1]);
  });

  it("L13 one mailbox gets 3 a UTC day over every wedding, which leaves 2 for hosts, and hosts' emails leave its own 3 while the 5 last", async () => {
    for (const [hosts, went] of [
      [0, 3],
      [3, 2],
      [5, 0],
    ] as const) {
      const db = guestMailDb();
      const { mailbox, saves } = await counterKeys(ADA);
      spend(db, mailbox, hosts);
      const { calls, layer } = fakeKeyedEmail();
      let last = "";
      for (let n = 0; n < 4; n += 1) {
        const weddingId = `wed_${n}`;
        insertWedding(db, { id: weddingId, slug: `w-${n}`, displayName: `Wedding ${n}` });
        last = await seat(db, household(db, weddingId), ADA, { weddingId });
        await send(db, layer, seatSend(last, { weddingId }));
      }
      expect(calls).toHaveLength(went);
      expect(logOf(db, last)).toEqual(["address_saved skipped/mailbox_limit"]);
      expect([spent(db, saves), spent(db, mailbox)]).toEqual([went, hosts + went]);
      for (const weddingId of ["wed_0", "wed_1", "wed_2"]) {
        await send(db, layer, hostSend({ weddingId, hostOsnProfileId: `usr_${weddingId}` }));
      }
      expect(calls).toHaveLength(Math.min(5 - hosts, went + 3));
    }
  });

  it("L13b a request to confirm is one of the 3, and none goes past them", async () => {
    const db = guestMailDb();
    const ada = await seat(db, household(db), ADA);
    await unsubscribed(db, ADA);
    const { saves } = await counterKeys(ADA);
    spend(db, saves, 3);
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer, seatSend(ada));
    expect(calls).toEqual([]);
    spend(db, saves, 2);
    await send(db, layer, seatSend(ada));
    expect(calls).toHaveLength(1);
    expect(spent(db, saves)).toBe(3);
  });

  it.each<[string, KeyedAnswer, number]>([
    ["refused", refused, 0],
    ["not answered", "hang", 1],
  ])(
    "L14 an email %s gives back what it counted on the wedding's creator and the mailbox's 3",
    async (_, answer, kept) => {
      const db = guestMailDb([HOST, "usr_second"]);
      const ada = await seat(db, household(db), ADA);
      const { owner, saves, wedding } = await counterKeys(ADA);
      spend(db, owner, 7);
      await send(db, fakeKeyedEmail(() => answer).layer, seatSend(ada));
      expect([owner, saves, wedding].map((key) => spent(db, key))).toEqual([7 + kept, kept, kept]);
    },
  );

  it("S1 mails that seat alone, housemates and same-address seats elsewhere left out", async () => {
    const db = guestMailDb();
    const home = household(db);
    const ada = await seat(db, home, ADA);
    await seat(db, home, BO);
    await seat(db, household(db), ADA);
    const { calls, layer } = fakeKeyedEmail();
    const { outcomes } = await send(db, layer, seatSend(ada));
    expect(sentTo(calls)).toEqual([ADA]);
    expect(outcomes.map((o) => o.guestId)).toEqual([ada]);
  });

  it("S1b mails nothing once the seat's address is no longer the one that save gave", async () => {
    const db = guestMailDb();
    const ada = await seat(db, household(db), ADA);
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer, seatSend(ada, { savedAt: later(-1000) }));
    expect(calls).toEqual([]);
    expect(logOf(db, ada)).toEqual([]);
  });

  it("S2 mails the seat's own address again at once, twice a day in all, and leaves 3 of the mailbox's 5 to hosts", async () => {
    const db = guestMailDb();
    const ada = await seat(db, household(db), ADA);
    const { calls, layer } = fakeKeyedEmail();
    for (const minutes of [0, 1, 2]) {
      await send(db, layer, seatSend(ada), { now: later(minutes * MINUTE) });
    }
    expect(calls).toHaveLength(2);
    for (const n of [1, 2, 3, 4]) {
      await send(db, layer, hostSend({ hostOsnProfileId: `usr_${n}`, kind: "save_the_date" }), {
        now: later(n * 11 * MINUTE),
      });
    }
    expect(calls).toHaveLength(5);
  });

  const linkedSeat = async (db: ReturnType<typeof guestMailDb>) => {
    const ada = await seat(db, household(db), ADA);
    insertGuestAccountLink(db, {
      guestId: ada,
      osnAccountId: "acc_ada",
      osnProfileId: "usr_ada",
      accountEmail: "account@example.test",
      linkedAt: dateOf(NOW),
    });
    return ada;
  };

  it("S2b S3 mails a linked seat at its account's address, and there once in 10 minutes", async () => {
    const db = guestMailDb();
    const ada = await linkedSeat(db);
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer, seatSend(ada));
    await send(db, layer, seatSend(ada), { now: later(9 * MINUTE) });
    expect(sentTo(calls)).toEqual(["account@example.test"]);
    await send(db, layer, seatSend(ada), { now: later(10 * MINUTE) });
    expect(calls).toHaveLength(2);
  });

  it("S4 asks an unsubscribed address to confirm, once in 24 hours, and sends it nothing else", async () => {
    const db = guestMailDb();
    const ada = await seat(db, household(db), ADA);
    await unsubscribed(db, ADA);
    const { calls, layer } = fakeKeyedEmail();
    for (const [at, sent] of [
      [0, 1],
      [DAY - 1000, 1],
      [DAY, 2],
    ] as const) {
      await send(db, layer, seatSend(ada), { now: later(at) });
      expect(calls).toHaveLength(sent);
    }
    expect(calls.map((call) => call.inputs.map((i) => i.template))).toEqual([
      ["guest-address-confirmation"],
      ["guest-address-confirmation"],
    ]);
  });

  it("S4b still asks after two emails to that mailbox the same day", async () => {
    const db = guestMailDb();
    const ada = await seat(db, household(db), ADA);
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer, seatSend(ada));
    await send(db, layer, seatSend(ada), { now: later(MINUTE) });
    await unsubscribed(db, ADA);
    await send(db, layer, seatSend(ada), { now: later(2 * MINUTE) });
    expect(calls.map((call) => call.inputs[0]!.template)).toEqual([
      "guest-address-saved",
      "guest-address-saved",
      "guest-address-confirmation",
    ]);
  });

  it("S4d a request to confirm that did not go gives back no email's count for that mailbox", async () => {
    const db = guestMailDb();
    const ada = await seat(db, household(db), ADA);
    await send(db, fakeKeyedEmail().layer, seatSend(ada));
    await unsubscribed(db, ADA);
    await send(db, fakeKeyedEmail(() => rateLimited).layer, seatSend(ada), {
      now: later(MINUTE),
    });
    const { weddingPair, mailbox, saves } = await counterKeys(ADA);
    expect([weddingPair, mailbox, saves].map((key) => spent(db, key))).toEqual([1, 1, 1]);
  });

  it("S4e a repeated try that becomes a request to confirm goes under its own key, and is counted", async () => {
    const db = guestMailDb();
    const ada = await seat(db, household(db), ADA);
    await unsubscribed(db, ADA);
    const { calls, layer } = fakeKeyedEmail();
    const request = seatSend(ada, { again: true });
    await send(db, layer, request);
    expect(calls.map((call) => call.inputs[0]!.template)).toEqual(["guest-address-confirmation"]);
    expect(calls[0]!.idempotencyKey).not.toContain(request.sendId);
    expect(spent(db, (await counterKeys(ADA)).mailbox)).toBe(1);
  });

  it("S4f a repeated try that goes to the seat's account goes under its own key, and is counted and held to the mailbox's limit", async () => {
    const db = guestMailDb();
    const { calls, layer } = fakeKeyedEmail();
    const ada = await linkedSeat(db);
    const { mailbox } = await counterKeys("account@example.test");
    const request = seatSend(ada, { again: true });
    await send(db, layer, request);
    expect(sentTo(calls)).toEqual(["account@example.test"]);
    expect(calls[0]!.idempotencyKey).not.toContain(request.sendId);
    expect(spent(db, mailbox)).toBe(1);
    spend(db, mailbox, 5);
    await send(db, layer, request, { now: later(HOUR) });
    expect(calls).toHaveLength(1);
  });

  it("S4c a host's send still waits 7 days after a request, and so does a save by a seat linked to an unsubscribed account address", async () => {
    const db = guestMailDb();
    await seat(db, household(db), ADA);
    await unsubscribed(db, ADA);
    await askedAt(db, ADA, later(-3 * DAY));
    const linked = await linkedSeat(db);
    await unsubscribed(db, "account@example.test");
    await askedAt(db, "account@example.test", later(-3 * DAY));
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer, hostSend());
    await send(db, layer, seatSend(linked));
    expect(calls).toEqual([]);
  });

  it("S5 a request that did not go leaves the earlier one's time, so a host still waits its 7 days", async () => {
    const db = guestMailDb();
    const ada = await seat(db, household(db), ADA);
    await unsubscribed(db, ADA);
    await askedAt(db, ADA, later(-3 * DAY));
    await send(db, fakeKeyedEmail(() => rateLimited).layer, seatSend(ada));
    const kept = await askOf(db, ADA);
    expect([kept?.requestedAt, kept?.requests]).toEqual([later(-3 * DAY), 1]);
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer, hostSend());
    expect(calls).toEqual([]);
    await send(db, layer, seatSend(ada));
    expect(calls).toHaveLength(1);
  });

  it("S6 the restore stop holds it before it reads or writes anything", async () => {
    const db = guestMailDb();
    const ada = await seat(db, household(db), ADA);
    const bucket = memoryDeletionRecordBucket();
    await bucket.put(SWEEP_STOP_KEY, "restore");
    const { calls, layer } = fakeKeyedEmail();
    const failure = await send(db, layer, seatSend(ada), {
      restoreStop: { bucket, deployed: true },
    }).catch((error: unknown) => error);
    expect(String(failure)).toContain(new GuestCommsPaused()._tag);
    expect(calls).toEqual([]);
    expect(logOf(db, ada)).toEqual([]);
    expect(spent(db, (await counterKeys(ADA)).wedding, TODAY)).toBe(0);
  });

  it("keeps no address, mailbox hash or seat in the day's counts", async () => {
    const db = guestMailDb();
    const ada = await seat(db, household(db), ADA);
    await send(db, fakeKeyedEmail().layer, seatSend(ada));
    const { wedding, weddingPair, mailbox, saves } = await counterKeys(ADA);
    const keys = (
      db.$client.query("select key from owner_notice_budget").all() as { key: string }[]
    )
      .map((row) => row.key)
      .toSorted();
    expect(keys).toEqual([wedding, weddingPair, mailbox, saves].toSorted());
    expect(keys.join(" ")).not.toContain(ada);
    expect(keys.join(" ")).not.toContain(HOST);
    expect(wedding).toContain(WEDDING);
  });
});

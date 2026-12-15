import { describe, expect, it } from "bun:test";

import {
  emailConfirmationAsks,
  emailConfirmations,
  emailSuppressions,
  families,
  guestAccountLinks,
  guestCommsLog,
  guests,
  organiserSessions,
  ownerNoticeBudget,
  type SUPPRESSION_REASONS,
  weddings,
} from "@cire/db";
import { ACCOUNT_EMAIL_NOTICE, guestMailbox } from "@cire/guest-email";
import { EmailError, renderTemplate, type EmailService, type SendEmailInput } from "@shared/email";
import { and, eq, inArray } from "drizzle-orm";
import { Cause, Effect, Exit, type Layer, Option } from "effect";

import { DbService } from "../../src/db";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { guestLinkKeysFor, mailboxTag, openGuestLink } from "../../src/lib/guest-comms-links";
import { CIRE_METRICS } from "../../src/metrics";
import { accountErasureService } from "../../src/services/account-erasure";
import { accountLinkService } from "../../src/services/account-link";
import { hashGuestEmail, sha256Hex } from "../../src/services/email-suppression";
import {
  type GuestCommsAddressOutcome,
  type GuestCommsResult,
  guestCommsService,
  type GuestCommsLinks,
  type GuestCommsOptions,
  type GuestCommsRequest,
} from "../../src/services/guest-comms";
import { guestEmailService } from "../../src/services/guest-email";
import { organiserSessionService } from "../../src/services/organiser-session";
import {
  beforeStatement,
  boundParameterCount,
  failStatements,
  recordStatements,
} from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import {
  acceptAll,
  fakeKeyedEmail,
  type KeyedAnswer,
  unkeyedEmail,
} from "../test-helpers/fake-keyed-email";
import { accountEmails, insertGuestAccountLink } from "../test-helpers/guest-account-link";
import { counterValue } from "../test-helpers/metrics-harness";
import { insertWedding } from "../test-helpers/wedding";

const W = "wed_comms";
const NOW = new Date("2026-12-15T10:00:00Z");
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const HOST = "usr_host";
const SECRET = "guest-link-secret-for-tests-0123456789";
const SENTINEL = "https://kind.example.test/save-the-date";
const LINKS: GuestCommsLinks = {
  apiOrigin: "https://api.example.test",
  keys: guestLinkKeysFor(SECRET)!,
  privacyNoticeUrl: "https://invite.example.test/privacy",
};

function freshDb(): TestDb {
  const db = createDb(":memory:");
  insertWedding(db, { id: W, slug: "ama-jonah", displayName: "Ama & Jonah" });
  return db;
}

let sequence = 0;
function household(
  db: TestDb,
  opts: { kind?: "guest" | "host"; withdrawn?: boolean; weddingId?: string } = {},
): string {
  sequence += 1;
  const id = `fam_${sequence}`;
  db.insert(families)
    .values({
      id,
      weddingId: opts.weddingId ?? W,
      publicId: `PUB-${sequence}`,
      familyName: `Family ${sequence}`,
      kind: opts.kind ?? "guest",
      deactivatedAt: opts.withdrawn ? NOW : null,
      createdAt: NOW,
      updatedAt: NOW,
    })
    .run();
  return id;
}

async function seat(
  db: TestDb,
  familyId: string,
  email: string | null,
  opts: { hostAdded?: boolean; weddingId?: string } = {},
): Promise<string> {
  sequence += 1;
  const id = `gst_${String(sequence).padStart(5, "0")}`;
  db.insert(guests)
    .values({
      id,
      familyId,
      firstName: `Guest ${sequence}`,
      sortOrder: sequence,
      email,
      emailHash: email ? await hashGuestEmail(opts.weddingId ?? W, email) : null,
      emailSource: email ? (opts.hostAdded ? "organiser_attested" : "guest") : null,
      createdAt: NOW,
      updatedAt: NOW,
    })
    .run();
  return id;
}

async function confirmed(db: TestDb, email: string, weddingId = W): Promise<void> {
  db.insert(emailConfirmations)
    .values({
      weddingId,
      emailHash: await hashGuestEmail(weddingId, email),
      confirmedAt: new Date(NOW.getTime() - DAY_MS),
    })
    .run();
}

async function suppress(
  db: TestDb,
  email: string,
  reason: (typeof SUPPRESSION_REASONS)[number],
  guestId: string | null,
  createdAt: Date = NOW,
): Promise<void> {
  db.insert(emailSuppressions)
    .values({
      id: crypto.randomUUID(),
      weddingId: W,
      emailHash: await hashGuestEmail(W, email),
      guestId,
      reason,
      createdAt,
    })
    .run();
}

const request = (over: Partial<GuestCommsRequest> = {}): GuestCommsRequest => ({
  weddingId: W,
  kind: "save_the_date",
  households: "all",
  hostOsnProfileId: HOST,
  compose: () => ({ template: "guest-address-confirmation", data: { confirmUrl: SENTINEL } }),
  ...over,
});

const provided = <A, E>(
  db: TestDb,
  layer: Layer.Layer<EmailService>,
  effect: Effect.Effect<A, E, DbService | EmailService>,
) => effect.pipe(Effect.provideService(DbService, db), Effect.provide(layer));

const options = (over: Partial<GuestCommsOptions> = {}): GuestCommsOptions => ({
  links: LINKS,
  now: NOW,
  timeout: "30 millis",
  ...over,
});

function send(
  db: TestDb,
  layer: Layer.Layer<EmailService>,
  req = request(),
  opts: Partial<GuestCommsOptions> = {},
) {
  return Effect.runPromise(provided(db, layer, guestCommsService.send(req, options(opts))));
}

function sendExit(
  db: TestDb,
  layer: Layer.Layer<EmailService>,
  req = request(),
  opts: Partial<GuestCommsOptions> = {},
) {
  return Effect.runPromiseExit(provided(db, layer, guestCommsService.send(req, options(opts))));
}

function preview(
  db: TestDb,
  layer: Layer.Layer<EmailService>,
  req = request(),
  opts: Partial<GuestCommsOptions> = {},
) {
  return Effect.runPromise(provided(db, layer, guestCommsService.preview(req, options(opts))));
}

const logFor = (db: TestDb, guestId: string) =>
  db
    .select({
      kind: guestCommsLog.kind,
      result: guestCommsLog.result,
      reason: guestCommsLog.reason,
      via: guestCommsLog.viaAccount,
    })
    .from(guestCommsLog)
    .where(eq(guestCommsLog.guestId, guestId))
    .all()
    .toSorted((a, b) => a.kind.localeCompare(b.kind));

const isKindMail = (input: SendEmailInput) =>
  input.template === "guest-address-confirmation" && input.data.confirmUrl === SENTINEL;
const isConfirmation = (input: SendEmailInput) =>
  input.template === "guest-address-confirmation" && input.data.confirmUrl !== SENTINEL;
const sentTo = (calls: readonly { inputs: readonly SendEmailInput[] }[]) =>
  calls.flatMap((c) => c.inputs.map((i) => i.to));

const askRow = async (db: TestDb, email: string) =>
  db
    .select()
    .from(emailConfirmationAsks)
    .where(
      and(
        eq(emailConfirmationAsks.weddingId, W),
        eq(emailConfirmationAsks.mailboxHash, await hashGuestEmail(W, guestMailbox(email))),
      ),
    )
    .all()[0];

const asked = async (db: TestDb, email: string, requests: number, at: Date): Promise<void> => {
  db.insert(emailConfirmationAsks)
    .values({
      weddingId: W,
      mailboxHash: await hashGuestEmail(W, guestMailbox(email)),
      requests,
      requestedAt: at,
    })
    .run();
};

const spentOn = (db: TestDb, key: string) =>
  db
    .select({ day: ownerNoticeBudget.day, sent: ownerNoticeBudget.sent })
    .from(ownerNoticeBudget)
    .where(eq(ownerNoticeBudget.key, key))
    .all();

async function many(db: TestDb, count: number, confirm = true): Promise<string[]> {
  const home = household(db);
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const address = `guest${String(i).padStart(4, "0")}@example.test`;
    ids.push(await seat(db, i % 3 === 0 ? household(db) : home, address));
    if (confirm) await confirmed(db, address);
  }
  return ids;
}

const results = (db: TestDb) =>
  db
    .select({ result: guestCommsLog.result, reason: guestCommsLog.reason })
    .from(guestCommsLog)
    .all()
    .reduce<Record<string, number>>((acc, r) => {
      const key = `${r.result}/${r.reason ?? ""}`;
      acc[key] = (acc[key] ?? 0) + 1;
      return acc;
    }, {});

const failureOf = <A, E>(exit: Exit.Exit<A, E>) =>
  Exit.isFailure(exit) ? Option.getOrNull(Cause.findErrorOption(exit.cause)) : null;

describe("guestCommsService.send — who is mailed", () => {
  it("F1 skips an address the wedding suppressed, whichever seat holds it", async () => {
    const db = freshDb();
    const a = await seat(db, household(db), "ada@example.test");
    await confirmed(db, "ada@example.test");
    await suppress(db, "ada@example.test", "guest_removed", null);
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(calls).toEqual([]);
    expect(logFor(db, a)).toEqual([
      { kind: "save_the_date", result: "skipped", reason: "suppressed", via: false },
    ]);
  });

  it("F2 binds a seat's own opt-out to that seat alone", async () => {
    const db = freshDb();
    const home = household(db);
    const x = await seat(db, home, "shared@example.test");
    const z = await seat(db, home, "shared@example.test");
    await confirmed(db, "shared@example.test");
    await suppress(db, "shared@example.test", "guest_removed_own", x);
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(sentTo(calls)).toEqual(["shared@example.test"]);
    expect(logFor(db, x)[0]).toMatchObject({ result: "skipped", reason: "suppressed" });
    expect(logFor(db, z)[0]).toMatchObject({ result: "sent", reason: null });
  });

  it("F3 F4 never mails the hosts' preview household or a withdrawn one", async () => {
    const db = freshDb();
    const hostHome = household(db, { kind: "host" });
    const goneHome = household(db, { withdrawn: true });
    const host = await seat(db, hostHome, "host@example.test");
    const gone = await seat(db, goneHome, "gone@example.test");
    await confirmed(db, "host@example.test");
    await confirmed(db, "gone@example.test");
    const linkedIn = async (familyId: string) => {
      const guestId = await seat(db, familyId, null);
      insertGuestAccountLink(db, {
        guestId,
        osnAccountId: `acc_${guestId}`,
        osnProfileId: `usr_${guestId}`,
        accountEmail: `${guestId}@example.test`,
      });
      return guestId;
    };
    const hostLinked = await linkedIn(hostHome);
    const goneLinked = await linkedIn(goneHome);
    const { calls, layer } = fakeKeyedEmail();
    const { outcomes } = await send(db, layer);
    expect(calls).toEqual([]);
    expect(logFor(db, host)[0]).toMatchObject({ result: "skipped", reason: "host_preview" });
    expect(logFor(db, gone)[0]).toMatchObject({ result: "skipped", reason: "withdrawn" });
    expect(logFor(db, hostLinked)).toEqual([
      { kind: "save_the_date", result: "skipped", reason: "host_preview", via: true },
    ]);
    expect(logFor(db, goneLinked)).toEqual([
      { kind: "save_the_date", result: "skipped", reason: "withdrawn", via: true },
    ]);
    for (const guestId of [hostLinked, goneLinked]) {
      expect(outcomes.filter((o) => o.guestId === guestId)).toEqual([
        { guestId, kind: "save_the_date", result: "linked_account", reason: null },
      ]);
    }
  });

  it("F5 sends a confirmed address the composed email and logs it sent", async () => {
    const db = freshDb();
    const a = await seat(db, household(db), "ada@example.test");
    await confirmed(db, "ada@example.test");
    const { calls, layer } = fakeKeyedEmail();
    const result = await send(db, layer);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.inputs.map(isKindMail)).toEqual([true]);
    expect(logFor(db, a)).toEqual([
      { kind: "save_the_date", result: "sent", reason: null, via: false },
    ]);
    expect(result.delivery).toEqual({ state: "on" });
    expect(result.outcomes).toEqual([
      { guestId: a, kind: "save_the_date", result: "sent", reason: null },
    ]);
  });

  it("F6 asks an unconfirmed address to confirm in place of the email, and records the ask", async () => {
    const db = freshDb();
    const a = await seat(db, household(db), "ada@example.test");
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(calls[0]!.inputs.map(isConfirmation)).toEqual([true]);
    expect(logFor(db, a)).toEqual([
      { kind: "address_confirmation", result: "sent", reason: null, via: false },
      { kind: "save_the_date", result: "skipped", reason: "unconfirmed", via: false },
    ]);
    expect(await askRow(db, "ada@example.test")).toMatchObject({ requests: 1, requestedAt: NOW });
    expect(db.select().from(emailConfirmations).all()).toEqual([]);
  });

  it("F7 asks again only after 7 days, and 3 times in all", async () => {
    const db = freshDb();
    await seat(db, household(db), "ada@example.test");
    const { calls, layer } = fakeKeyedEmail();
    const at = (days: number) => ({ now: new Date(NOW.getTime() + days * DAY_MS) });
    for (const days of [0, 6, 7, 13, 14, 21, 28]) await send(db, layer, request(), at(days));
    expect(calls.map((c) => c.inputs.filter(isConfirmation).length)).toEqual([1, 1, 1]);
    expect(await askRow(db, "ada@example.test")).toMatchObject({ requests: 3 });
  });

  it("F7b F7c the guest's own save resets the count, but not the 7-day spacing", async () => {
    const db = freshDb();
    const a = await seat(db, household(db), "ada@example.test");
    const { calls, layer } = fakeKeyedEmail();
    for (const days of [0, 7, 14]) {
      await send(db, layer, request(), { now: new Date(NOW.getTime() + days * DAY_MS) });
    }
    expect(calls).toHaveLength(3);
    await Effect.runPromise(
      guestEmailService
        .setOwn(
          { guestId: a, weddingId: W, email: null, rsvpClosed: false, optOuts: 0 },
          "ada@example.test",
        )
        .pipe(Effect.provideService(DbService, db)),
    );
    expect(await askRow(db, "ada@example.test")).toMatchObject({ requests: 0 });
    await send(db, layer, request(), { now: new Date(NOW.getTime() + 20 * DAY_MS) });
    expect(calls).toHaveLength(3);
    await send(db, layer, request(), { now: new Date(NOW.getTime() + 21 * DAY_MS) });
    expect(calls).toHaveLength(4);
  });

  it("F8 mails an address once per household, and asks it to confirm once per send", async () => {
    const db = freshDb();
    const home = household(db);
    const a = await seat(db, home, "shared@example.test");
    const b = await seat(db, home, "shared@example.test");
    const other = await seat(db, household(db), "shared@example.test");
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(calls[0]!.inputs).toHaveLength(1);
    expect(logFor(db, a).map((r) => r.reason)).toEqual([null, "unconfirmed"]);
    expect(logFor(db, b)).toEqual([
      { kind: "save_the_date", result: "skipped", reason: "same_address", via: false },
    ]);
    expect(logFor(db, other)).toEqual([
      { kind: "save_the_date", result: "skipped", reason: "unconfirmed", via: false },
    ]);

    await confirmed(db, "solo@example.test");
    const pair = household(db);
    await seat(db, pair, "solo@example.test");
    const twin = await seat(db, pair, "solo@example.test");
    const second = fakeKeyedEmail();
    await send(db, second.layer, request({ households: [pair] }));
    expect(second.calls[0]!.inputs.map((i) => i.to)).toEqual(["solo@example.test"]);
    expect(logFor(db, twin)[0]).toMatchObject({ reason: "same_address" });
  });

  it.each([
    ["first", 0],
    ["last", 1],
  ])(
    "F8c mails an address once for the seat it is confirmed for, when the %s seat of the household must confirm it afresh",
    async (_, marked) => {
      const db = freshDb();
      const home = household(db);
      const seats = [
        await seat(db, home, "shared@example.test"),
        await seat(db, home, "shared@example.test"),
      ];
      await confirmed(db, "shared@example.test");
      db.update(guests).set({ emailConfirmAfter: NOW }).where(eq(guests.id, seats[marked]!)).run();
      const { calls, layer } = fakeKeyedEmail();
      await send(db, layer);
      expect(calls.flatMap((c) => c.inputs).map((i) => [i.to, isKindMail(i)])).toEqual([
        ["shared@example.test", true],
      ]);
      expect(logFor(db, seats[1 - marked]!)[0]).toMatchObject({ result: "sent" });
      expect(logFor(db, seats[marked]!)).toEqual([
        { kind: "save_the_date", result: "skipped", reason: "same_address", via: false },
      ]);
    },
  );

  it.each([
    [
      "is mailed at its linked account",
      (db: TestDb, guestId: string) =>
        insertGuestAccountLink(db, {
          guestId,
          osnAccountId: "acc_ada",
          osnProfileId: "usr_ada",
          accountEmail: "account@example.test",
        }),
    ],
    [
      "has opted out of it",
      (db: TestDb, guestId: string) =>
        suppress(db, "shared@example.test", "guest_removed_own", guestId),
    ],
  ])(
    "F8e asks a seat to confirm a shared address afresh when the seat it is confirmed for %s",
    async (_, arrange) => {
      const db = freshDb();
      const home = household(db);
      const first = await seat(db, home, "shared@example.test");
      const marked = await seat(db, home, "shared@example.test");
      await confirmed(db, "shared@example.test");
      db.update(guests).set({ emailConfirmAfter: NOW }).where(eq(guests.id, marked)).run();
      await arrange(db, first);
      const { calls, layer } = fakeKeyedEmail();
      await send(db, layer);
      expect(
        calls
          .flatMap((c) => c.inputs)
          .filter((i) => i.to === "shared@example.test")
          .map(isConfirmation),
      ).toEqual([true]);
      expect(logFor(db, marked)).toEqual([
        { kind: "address_confirmation", result: "sent", reason: null, via: false },
        { kind: "save_the_date", result: "skipped", reason: "unconfirmed", via: false },
      ]);
    },
  );

  it("F8d takes only a confirmation later than the time the seat must be confirmed from", async () => {
    const db = freshDb();
    const guestId = await seat(db, household(db), "ada@example.test");
    const at = (s: number) => new Date(NOW.getTime() - DAY_MS + s * 1000);
    await confirmed(db, "ada@example.test");
    const sends: string[] = [];
    for (const [i, s] of [1, 0, -1].entries()) {
      db.update(guests)
        .set({ emailConfirmAfter: at(s) })
        .where(eq(guests.id, guestId))
        .run();
      const { calls, layer } = fakeKeyedEmail();
      await send(db, layer, request(), { now: new Date(NOW.getTime() + i * 8 * DAY_MS) });
      sends.push(calls[0]!.inputs.map((m) => (isKindMail(m) ? "mailed" : "asked")).join());
    }
    expect(sends).toEqual(["asked", "asked", "mailed"]);
  });

  it("F17 F18 reaches only the named households of a live wedding", async () => {
    const db = freshDb();
    insertWedding(db, { id: "wed_other", slug: "other", displayName: "Other" });
    const theirs = household(db, { weddingId: "wed_other" });
    await seat(db, theirs, "theirs@example.test", { weddingId: "wed_other" });
    await confirmed(db, "theirs@example.test", "wed_other");
    const mine = household(db);
    const a = await seat(db, mine, "ada@example.test");
    const b = await seat(db, household(db), "bo@example.test");
    await confirmed(db, "ada@example.test");
    await confirmed(db, "bo@example.test");
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer, request({ households: [mine, theirs] }));
    expect(sentTo(calls)).toEqual(["ada@example.test"]);
    expect(logFor(db, b)).toEqual([]);

    db.update(weddings).set({ deletedAt: NOW }).where(eq(weddings.id, W)).run();
    const deleted = fakeKeyedEmail();
    const result = await send(db, deleted.layer);
    expect(deleted.calls).toEqual([]);
    expect(result.outcomes).toEqual([]);
    expect(logFor(db, a)).toHaveLength(1);
  });

  it("F8b answers in seat order, skipped and mailed together", async () => {
    const db = freshDb();
    const home = household(db);
    const mailed = await seat(db, home, "ada@example.test");
    const twin = await seat(db, home, "ada@example.test");
    const asking = await seat(db, household(db), "bo@example.test");
    await confirmed(db, "ada@example.test");
    const { layer } = fakeKeyedEmail();
    const result = await send(db, layer);
    expect(result.outcomes.map((o) => [o.guestId, o.kind])).toEqual([
      [mailed, "save_the_date"],
      [twin, "save_the_date"],
      [asking, "save_the_date"],
      [asking, "address_confirmation"],
    ]);
  });

  it("F5b composes each email for its own seat and household", async () => {
    const db = freshDb();
    const home = household(db);
    const a = await seat(db, home, "ada@example.test");
    await confirmed(db, "ada@example.test");
    const seen: unknown[] = [];
    const { layer } = fakeKeyedEmail();
    await send(
      db,
      layer,
      request({
        compose: (target) => {
          seen.push(target);
          return { template: "guest-address-confirmation", data: { confirmUrl: SENTINEL } };
        },
      }),
    );
    expect(seen).toEqual([{ guestId: a, familyId: home }]);
  });

  it("F6b sends no ask that another send claimed first, and logs the seat unconfirmed", async () => {
    const db = freshDb();
    const b = await seat(db, household(db), "bo@example.test");
    const mailboxHash = await hashGuestEmail(W, "bo@example.test");
    beforeStatement(db, /^insert into "email_confirmation_asks"/i, () => {
      db.insert(emailConfirmationAsks)
        .values({ weddingId: W, mailboxHash, claimId: "other", requestedAt: NOW, requests: 1 })
        .run();
    });
    const { calls, layer } = fakeKeyedEmail();
    const result = await send(db, layer);
    expect(calls).toEqual([]);
    expect(logFor(db, b)).toEqual([
      { kind: "save_the_date", result: "skipped", reason: "unconfirmed", via: false },
    ]);
    expect(result.outcomes).toEqual([
      { guestId: b, kind: "save_the_date", result: "skipped", reason: "unconfirmed" },
    ]);
    expect(await askRow(db, "bo@example.test")).toMatchObject({ requests: 1, claimId: "other" });
    expect(spentOn(db, `asks:${HOST}`)).toEqual([]);
  });

  it("F6c asks no address that has confirmed since the send read it", async () => {
    const db = freshDb();
    const b = await seat(db, household(db), "bo@example.test");
    const emailHash = await hashGuestEmail(W, "bo@example.test");
    await asked(db, "bo@example.test", 1, new Date(NOW.getTime() - 8 * DAY_MS));
    beforeStatement(db, /^insert into "email_confirmation_asks"/i, () => {
      db.insert(emailConfirmations).values({ weddingId: W, emailHash, confirmedAt: NOW }).run();
    });
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(calls).toEqual([]);
    expect(await askRow(db, "bo@example.test")).toMatchObject({ requests: 1 });
    expect(logFor(db, b)).toEqual([
      { kind: "save_the_date", result: "skipped", reason: "unconfirmed", via: false },
    ]);
  });

  it("F7d counts asks by mailbox: one per send, 7 days apart, whatever the spelling, each to the address as typed", async () => {
    const db = freshDb();
    const typed = ["v.i.c+1@gmail.com", "vic+2@googlemail.com", "vic@gmail.com"];
    for (const email of typed) await seat(db, household(db), email);
    await seat(db, household(db), "v.i.c@example.test");
    await seat(db, household(db), "vic@example.test");
    const { calls, layer } = fakeKeyedEmail();
    const at = (days: number) => ({ now: new Date(NOW.getTime() + days * DAY_MS) });
    const seen = await preview(db, layer);
    for (const days of [0, 1, 7, 14, 21]) await send(db, layer, request(), at(days));
    expect(calls.map((c) => c.inputs.map((i) => i.to))).toEqual(
      Array.from({ length: 3 }, () => [typed[0]!, "v.i.c@example.test", "vic@example.test"]),
    );
    expect(seen.confirmationsToSend).toBe(3);
    expect(await askRow(db, typed[1]!)).toMatchObject({ requests: 3 });
  });

  it("F7e asks at most 1,000 addresses per host per UTC day, over every wedding, and mails confirmed ones past it", async () => {
    const db = freshDb();
    const today = NOW.toISOString().slice(0, 10);
    db.insert(ownerNoticeBudget)
      .values([
        { key: `asks:${HOST}`, day: today, sent: 999 },
        { key: `asks:${HOST}`, day: "2026-12-14", sent: 1000 },
        { key: "asks:usr_other", day: today, sent: 1000 },
      ])
      .run();
    const a = await seat(db, household(db), "ada@example.test");
    const b = await seat(db, household(db), "bo@example.test");
    await seat(db, household(db), "cy@example.test");
    await confirmed(db, "cy@example.test");
    const { calls, layer } = fakeKeyedEmail();
    const seen = await preview(db, layer);
    await send(db, layer);
    expect(seen).toMatchObject({ toSend: 1, confirmationsToSend: 1 });
    expect(sentTo(calls)).toEqual(["ada@example.test", "cy@example.test"]);
    expect(logFor(db, a)).toHaveLength(2);
    expect(logFor(db, b)).toEqual([
      { kind: "save_the_date", result: "skipped", reason: "unconfirmed", via: false },
    ]);
    expect(spentOn(db, `asks:${HOST}`)).toEqual([{ day: today, sent: 1000 }]);

    const next = fakeKeyedEmail();
    await send(db, next.layer, request(), { now: new Date("2026-12-16T00:00:00Z") });
    expect(sentTo(next.calls)).toEqual(["bo@example.test", "cy@example.test"]);
    expect(spentOn(db, `asks:${HOST}`)).toEqual([{ day: "2026-12-16", sent: 1 }]);
    expect(spentOn(db, "asks:usr_other")).toEqual([]);
  });

  it("F7f a budget another send used up since the read leaves no ask", async () => {
    const db = freshDb();
    await seat(db, household(db), "ada@example.test");
    beforeStatement(db, /^insert into "email_confirmation_asks"/i, () => {
      db.insert(ownerNoticeBudget)
        .values({ key: `asks:${HOST}`, day: NOW.toISOString().slice(0, 10), sent: 1001 })
        .run();
    });
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(calls).toEqual([]);
    expect(await askRow(db, "ada@example.test")).toBeUndefined();
  });

  it("counts a seat with no address and logs nothing for it", async () => {
    const db = freshDb();
    const none = await seat(db, household(db), null);
    const { layer } = fakeKeyedEmail();
    const result = await send(db, layer);
    expect(result.noAddress).toBe(1);
    expect(logFor(db, none)).toEqual([]);
  });
});

describe("guestCommsService.send — what every email carries", () => {
  it("F13 F14 an unsubscribe link and header naming the seat and address, the privacy notice, and who gave the address", async () => {
    const db = freshDb();
    const own = await seat(db, household(db), "ada@example.test");
    const added = await seat(db, household(db), "bo@example.test", { hostAdded: true });
    await confirmed(db, "ada@example.test");
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    const keys = await LINKS.keys();
    const byTo = new Map(calls[0]!.inputs.map((i) => [i.to, i]));
    for (const [to, guestId, hostAdded] of [
      ["ada@example.test", own, false],
      ["bo@example.test", added, true],
    ] as const) {
      const input = byTo.get(to)!;
      const out = renderTemplate(input.template, input.data as never);
      const unsubscribe = (input.data as { unsubscribeUrl: string }).unsubscribeUrl;
      expect(out.text).toContain(unsubscribe);
      expect((input.data as { weddingName: string }).weddingName).toBe("Ama & Jonah");
      expect(out.headers?.["List-Unsubscribe"]).toBe(`<${unsubscribe}>`);
      expect(out.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
      expect(out.text).toContain(LINKS.privacyNoticeUrl);
      expect(out.text.includes("hosts added this address")).toBe(hostAdded);
      const token = new URL(unsubscribe).searchParams.get("t")!;
      expect(unsubscribe.startsWith(`${LINKS.apiOrigin}/api/guest-comms/unsubscribe?t=`)).toBe(
        true,
      );
      expect(await openGuestLink(keys.unsubscribe, token)).toEqual({
        weddingId: W,
        guestId,
        to: { address: await hashGuestEmail(W, to) },
      });
    }
    const confirmUrl = (byTo.get("bo@example.test")!.data as { confirmUrl: string }).confirmUrl;
    expect(
      await openGuestLink(keys.confirm, new URL(confirmUrl).searchParams.get("t")!),
    ).toMatchObject({ guestId: added });
  });

  it("F15 keeps no address, hash, id of an account or token in the log table or any log line", async () => {
    const secrets = [
      "ada@example.test",
      "bo@example.test",
      "seat@example.test",
      "account@example.test",
      "acc_ada",
      "usr_ada",
      HOST,
      "Ama & Jonah",
      ...(await Promise.all(
        ["ada@example.test", "bo@example.test", "seat@example.test", "account@example.test"].map(
          (email) => hashGuestEmail(W, email),
        ),
      )),
      await mailboxTag((await LINKS.keys()).mailbox, "bo@example.test"),
    ];
    const world = async () => {
      const db = freshDb();
      await seat(db, household(db), "ada@example.test");
      await seat(db, household(db), "bo@example.test");
      await confirmed(db, "ada@example.test");
      const linked = await seat(db, household(db), "seat@example.test");
      insertGuestAccountLink(db, {
        guestId: linked,
        osnAccountId: "acc_ada",
        osnProfileId: "usr_ada",
        accountEmail: "account@example.test",
      });
      return db;
    };
    const tokensOf = (inputs: readonly SendEmailInput[]) =>
      inputs.map((i) =>
        new URL((i.data as { unsubscribeUrl: string }).unsubscribeUrl).searchParams.get("t")!,
      );
    const broken = () => {
      throw new Error("no template for ada@example.test");
    };
    for (const [message, run] of [
      [
        'guest comms send complete {"kind":"save_the_date","skipped":1,"sent":2,"linked_account":1}',
        async (db: TestDb) => {
          const { calls, layer } = fakeKeyedEmail();
          await send(db, layer);
          return calls;
        },
      ],
      [
        'guest comms: send stopped {"kind":"save_the_date","batch":0,"reason":"unknown","left":0}',
        async (db: TestDb) => {
          const { calls, layer } = fakeKeyedEmail(() => "hang");
          await send(db, layer);
          return calls;
        },
      ],
      [
        'guest comms: batch refused {"kind":"save_the_date","batch":0,"reason":"dispatch_failed","size":3}',
        async (db: TestDb) => {
          const { calls, layer } = fakeKeyedEmail(
            () => new EmailError({ reason: "dispatch_failed", status: 422 }),
          );
          await send(db, layer);
          return calls;
        },
      ],
      [
        'guest comms: delivery off — nothing sent {"kind":"save_the_date","not_sent":2,"skipped":1,"linked_account":1,"missing":"transport"}',
        async (db: TestDb) => {
          await send(db, unkeyedEmail().layer);
          return [];
        },
      ],
      [
        'guest comms: a batch could not be built — send stopped {"kind":"save_the_date","batch":0,"size":3,"left":0}',
        async (db: TestDb) => {
          const { calls, layer } = fakeKeyedEmail();
          await send(db, layer, request({ compose: broken }));
          return calls;
        },
      ],
      [
        'guest comms: a write failed — send stopped {"kind":"save_the_date","stage":"log"}',
        async (db: TestDb) => {
          failStatements(db, (sql) => /^update "guest_comms_log"/i.test(sql));
          const { calls, layer } = fakeKeyedEmail();
          await sendExit(db, layer);
          return calls;
        },
      ],
    ] as const) {
      const db = await world();
      let inputs: readonly SendEmailInput[] = [];
      const lines = await captureLogs(async () => {
        inputs = (await run(db)).flatMap((c) => c.inputs);
      });
      expect(lines).toContain(message);
      expect(lines.includes("batch refused")).toBe(message.includes("batch refused"));
      const dump = JSON.stringify(db.select().from(guestCommsLog).all());
      for (const secret of [...secrets, ...tokensOf(inputs)]) {
        expect(lines).not.toContain(secret);
        expect(dump).not.toContain(secret);
      }
    }
  });
});

describe("guestCommsService.send — delivery off", () => {
  it("F9 with no keyed transport: sends nothing, asks nothing, logs not_sent", async () => {
    const db = freshDb();
    const a = await seat(db, household(db), "ada@example.test");
    const b = await seat(db, household(db), "bo@example.test");
    await confirmed(db, "ada@example.test");
    const { sent, layer } = unkeyedEmail();
    const result = await send(db, layer);
    expect(sent).toEqual([]);
    expect(result.delivery).toEqual({ state: "off", missing: "transport" });
    expect(logFor(db, a)).toEqual([
      { kind: "save_the_date", result: "not_sent", reason: "delivery_off", via: false },
    ]);
    expect(logFor(db, b)).toEqual([
      { kind: "address_confirmation", result: "not_sent", reason: "delivery_off", via: false },
      { kind: "save_the_date", result: "skipped", reason: "unconfirmed", via: false },
    ]);
    expect(result.outcomes).toEqual([
      { guestId: a, kind: "save_the_date", result: "not_sent", reason: "delivery_off" },
      { guestId: b, kind: "save_the_date", result: "skipped", reason: "unconfirmed" },
      { guestId: b, kind: "address_confirmation", result: "asked", reason: null },
    ]);
    expect(await askRow(db, "bo@example.test")).toBeUndefined();
  });

  it("F9b with delivery off still logs each skipped seat under its reason", async () => {
    const db = freshDb();
    const c = await seat(db, household(db), "cy@example.test");
    await suppress(db, "cy@example.test", "unsubscribed", c);
    const { layer } = unkeyedEmail();
    await send(db, layer);
    expect(logFor(db, c)).toEqual([
      { kind: "save_the_date", result: "skipped", reason: "suppressed", via: false },
    ]);
  });

  it("F10 with no link key: the same, and says why", async () => {
    const db = freshDb();
    await seat(db, household(db), "ada@example.test");
    const { calls, layer } = fakeKeyedEmail();
    const result = await send(db, layer, request(), { links: null });
    expect(calls).toEqual([]);
    expect(result.delivery).toEqual({ state: "off", missing: "links" });
  });
});

describe("guestCommsService.send — what the provider answers", () => {
  it("F19 sends 150 addresses in two keyed batches, one after the other", async () => {
    const db = freshDb();
    await many(db, 150);
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(calls.map((c) => c.inputs.length)).toEqual([100, 50]);
    const [first, second] = calls.map((c) => c.idempotencyKey);
    expect(first).toMatch(/^guest-comms\/[0-9a-f-]{36}\/0$/);
    expect(second).toBe(first!.replace(/\/0$/, "/1"));
    expect(results(db)).toEqual({ "sent/": 150 });
  });

  it("F11 F12 a refused batch fails its rows and releases its asks; the next batch still goes; a refused address fails alone", async () => {
    const db = freshDb();
    await many(db, 150, false);
    const { calls, layer } = fakeKeyedEmail((call, inputs) =>
      call === 0
        ? new EmailError({ reason: "dispatch_failed", status: 422 })
        : { accepted: inputs.length - 1, refused: 1, refusedIndexes: [3] },
    );
    await send(db, layer);
    expect(calls).toHaveLength(2);
    expect(results(db)).toEqual({
      "skipped/unconfirmed": 150,
      "failed/dispatch_failed": 100,
      "failed/refused": 1,
      "sent/": 49,
    });
    const asks = db.select().from(emailConfirmationAsks).all();
    expect(asks.filter((r) => r.requestedAt === null && r.requests === 0)).toHaveLength(101);
    expect(asks.filter((r) => r.requests === 1)).toHaveLength(49);
    expect(spentOn(db, `asks:${HOST}`).map((r) => r.sent)).toEqual([49]);
  });

  it("F11c a refused batch gives the host's day back its asks alone, not the emails beside them", async () => {
    const db = freshDb();
    db.insert(ownerNoticeBudget)
      .values({ key: `asks:${HOST}`, day: "2026-12-15", sent: 7 })
      .run();
    await seat(db, household(db), "ada@example.test");
    await seat(db, household(db), "bo@example.test");
    await confirmed(db, "ada@example.test");
    const { calls, layer } = fakeKeyedEmail(
      () => new EmailError({ reason: "dispatch_failed", status: 422 }),
    );
    await send(db, layer);
    expect(calls[0]!.inputs).toHaveLength(2);
    expect(spentOn(db, `asks:${HOST}`)).toEqual([{ day: "2026-12-15", sent: 7 }]);
  });

  it("F11b a release leaves an ask another send made since", async () => {
    const db = freshDb();
    await seat(db, household(db), "ada@example.test");
    beforeStatement(db, /^update "email_confirmation_asks"/i, () => {
      db.update(emailConfirmationAsks).set({ claimId: "another send" }).run();
    });
    const { layer } = fakeKeyedEmail(
      () => new EmailError({ reason: "dispatch_failed", status: 400 }),
    );
    await send(db, layer);
    expect(await askRow(db, "ada@example.test")).toMatchObject({ requestedAt: NOW, requests: 1 });
  });

  it("F22 stops at a rate limit: that batch and every later one not sent, one call, asks released", async () => {
    const db = freshDb();
    await many(db, 150, false);
    const { calls, layer } = fakeKeyedEmail(
      () => new EmailError({ reason: "rate_limited", status: 429 }),
    );
    const result = await send(db, layer);
    expect(calls).toHaveLength(1);
    expect(results(db)).toEqual({
      "skipped/unconfirmed": 150,
      "not_sent/rate_limited": 150,
    });
    const asks = db.select().from(emailConfirmationAsks).all();
    expect(asks).toHaveLength(100);
    expect(asks.every((r) => r.requests === 0)).toBe(true);
    expect(result.outcomes.filter((o) => o.result === "asked")).toHaveLength(150);
    expect(result.outcomes.filter((o) => o.reason === "rate_limited")).toEqual([]);
  });

  it("F22b stops at a rate limit between batches: what went stays sent, and only it was asked", async () => {
    const db = freshDb();
    const ids = await many(db, 250, false);
    const counted = (kind: string, outcome: string) =>
      counterValue(CIRE_METRICS.guestCommsAddresses, { kind, outcome });
    const before = [
      await counted("address_confirmation", "sent"),
      await counted("address_confirmation", "not_sent"),
      await counted("save_the_date", "skipped"),
    ];
    const { calls, layer } = fakeKeyedEmail((call, inputs) =>
      call === 0 ? acceptAll(inputs) : new EmailError({ reason: "rate_limited", status: 429 }),
    );
    const result = await send(db, layer);
    expect(calls).toHaveLength(2);
    expect(results(db)).toEqual({
      "skipped/unconfirmed": 250,
      "sent/": 100,
      "not_sent/rate_limited": 150,
    });
    const sent = new Set(sentTo(calls.slice(0, 1)));
    const asks = db.select().from(emailConfirmationAsks).all();
    expect(asks.filter((r) => r.requests === 1)).toHaveLength(100);
    expect(asks.filter((r) => r.requests === 0)).toHaveLength(100);
    for (const address of sent) expect(await askRow(db, address)).toMatchObject({ requests: 1 });
    expect(spentOn(db, `asks:${HOST}`).map((r) => r.sent)).toEqual([100]);
    expect(new Set(result.outcomes.map((o) => o.guestId))).toEqual(new Set(ids));
    expect([
      (await counted("address_confirmation", "sent")) - before[0]!,
      (await counted("address_confirmation", "not_sent")) - before[1]!,
      (await counted("save_the_date", "skipped")) - before[2]!,
    ]).toEqual([100, 150, 250]);
  });

  it("F23 retries an unanswered batch once under the same key, then leaves it unknown and stops", async () => {
    const db = freshDb();
    await many(db, 150, false);
    const { calls, layer } = fakeKeyedEmail(() => "hang");
    await send(db, layer);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.idempotencyKey).toBe(calls[0]!.idempotencyKey);
    expect(calls[1]!.inputs).toEqual(calls[0]!.inputs);
    expect(results(db)).toEqual({
      "skipped/unconfirmed": 150,
      "unknown/timeout": 100,
      "not_sent/send_stopped": 50,
    });
    const asks = db.select().from(emailConfirmationAsks).all();
    expect(asks).toHaveLength(100);
    expect(asks.every((r) => r.requests === 1)).toBe(true);
  });

  it("F23b takes the retry's answer when it accepts, and goes on", async () => {
    const db = freshDb();
    await many(db, 150);
    const { calls, layer } = fakeKeyedEmail((call, inputs) =>
      call === 0
        ? "hang"
        : call === 1
          ? { accepted: inputs.length - 1, refused: 1, refusedIndexes: [0] }
          : acceptAll(inputs),
    );
    await send(db, layer);
    expect(calls.map((c) => c.inputs.length)).toEqual([100, 100, 50]);
    expect(results(db)).toEqual({ "sent/": 149, "failed/refused": 1 });
  });

  it.each([
    ["a 429", new EmailError({ reason: "rate_limited", status: 429 })],
    ["a 422", new EmailError({ reason: "dispatch_failed", status: 422 })],
    ["a render failure", new EmailError({ reason: "render_failed" })],
  ])(
    "F23c leaves a batch unknown, and its asks made, when the retry gets %s: the first try may have gone",
    async (_, second) => {
      const db = freshDb();
      await many(db, 150, false);
      const { calls, layer } = fakeKeyedEmail((call) => (call === 0 ? "hang" : second));
      await send(db, layer);
      expect(calls).toHaveLength(2);
      expect(results(db)).toEqual({
        "skipped/unconfirmed": 150,
        "unknown/timeout": 100,
        "not_sent/send_stopped": 50,
      });
      const asks = db.select().from(emailConfirmationAsks).all();
      expect(asks.filter((r) => r.requests === 1)).toHaveLength(100);
    },
  );

  it.each([
    [
      "a rate limit named without a status",
      new EmailError({ reason: "rate_limited" }),
      1,
      "not_sent",
      "rate_limited",
    ],
    [
      "a 429",
      new EmailError({ reason: "dispatch_failed", status: 429 }),
      1,
      "not_sent",
      "rate_limited",
    ],
    ["a render failure", new EmailError({ reason: "render_failed" }), 1, "failed", "render_failed"],
    [
      "a 400",
      new EmailError({ reason: "dispatch_failed", status: 400 }),
      1,
      "failed",
      "dispatch_failed",
    ],
    [
      "a 422",
      new EmailError({ reason: "dispatch_failed", status: 422 }),
      1,
      "failed",
      "dispatch_failed",
    ],
    [
      "a refusal with no status",
      new EmailError({ reason: "dispatch_failed" }),
      1,
      "failed",
      "dispatch_failed",
    ],
    [
      "a 302",
      new EmailError({ reason: "dispatch_failed", status: 302 }),
      2,
      "unknown",
      "dispatch_failed",
    ],
    [
      "a 409",
      new EmailError({ reason: "dispatch_failed", status: 409 }),
      2,
      "unknown",
      "dispatch_failed",
    ],
    [
      "a 500",
      new EmailError({ reason: "dispatch_failed", status: 500 }),
      2,
      "unknown",
      "dispatch_failed",
    ],
    [
      "an API that cannot be reached",
      new EmailError({ reason: "api_unreachable" }),
      2,
      "unknown",
      "api_unreachable",
    ],
    ["a defect in the transport", "die" as const, 2, "unknown", "dispatch_failed"],
  ])("F26 reads %s", async (_, answer, tries, result, reason) => {
    const db = freshDb();
    const a = await seat(db, household(db), "ada@example.test");
    await confirmed(db, "ada@example.test");
    const { calls, layer } = fakeKeyedEmail(() => answer);
    await send(db, layer);
    expect(calls).toHaveLength(tries);
    expect(logFor(db, a)).toEqual([
      { kind: "save_the_date", result: result as "sent", reason, via: false },
    ]);
  });

  it("F20 F24 stops when the log cannot be written, leaving a sent batch's rows unknown, never absent", async () => {
    const db = freshDb();
    const ids = await many(db, 150);
    const failing = failStatements(db, (sql) => /^update "guest_comms_log"/i.test(sql));
    const { calls, layer } = fakeKeyedEmail();
    const exit = await sendExit(db, layer);
    expect(failureOf(exit)).toMatchObject({ _tag: "GuestCommsWriteError", stage: "log" });
    expect(failing.failed()).toBe(1);
    expect(calls).toHaveLength(1);
    expect(results(db)).toEqual({ "unknown/": calls[0]!.inputs.length });
    expect(ids).toHaveLength(150);
  });

  it("F20c leaves an ask's row unknown when its result cannot be written", async () => {
    const db = freshDb();
    const b = await seat(db, household(db), "bo@example.test");
    failStatements(db, (sql) => /^update "guest_comms_log"/i.test(sql));
    const { calls, layer } = fakeKeyedEmail();
    const exit = await sendExit(db, layer);
    expect(failureOf(exit)).toMatchObject({ _tag: "GuestCommsWriteError", stage: "log" });
    expect(calls).toHaveLength(1);
    expect(logFor(db, b)).toEqual([
      { kind: "address_confirmation", result: "unknown", reason: null, via: false },
      { kind: "save_the_date", result: "skipped", reason: "unconfirmed", via: false },
    ]);
  });

  it.each([
    ["the asks cannot be claimed", /^insert into "email_confirmation_asks"/i],
    ["the first rows cannot be logged", /^insert into "guest_comms_log"/i],
  ])("F20b F20d stops before any email when %s", async (_, statement) => {
    const db = freshDb();
    await seat(db, household(db), "ada@example.test");
    await seat(db, household(db), "bo@example.test");
    await confirmed(db, "ada@example.test");
    const failing = failStatements(db, (sql) => statement.test(sql));
    const { calls, layer } = fakeKeyedEmail();
    const exit = await sendExit(db, layer);
    expect(failing.failed()).toBe(1);
    expect(failureOf(exit)).toMatchObject({ _tag: "GuestCommsWriteError", stage: "log" });
    expect(calls).toEqual([]);
    expect(db.select().from(guestCommsLog).all()).toEqual([]);
  });

  it("F20e a send cut off after a batch has asked only who it logged, and the next send picks up the rest", async () => {
    const db = freshDb();
    await many(db, 250, false);
    const failing = failStatements(db, (sql) => /^update "guest_comms_log"/i.test(sql));
    const first = fakeKeyedEmail();
    expect(failureOf(await sendExit(db, first.layer))).toMatchObject({ stage: "log" });
    failing.restore();
    expect(db.select().from(emailConfirmationAsks).all()).toHaveLength(100);
    expect(
      db
        .select()
        .from(guestCommsLog)
        .where(eq(guestCommsLog.kind, "address_confirmation"))
        .all()
        .map((r) => r.result),
    ).toEqual(Array.from({ length: 100 }, () => "unknown"));

    const second = fakeKeyedEmail();
    await send(db, second.layer);
    expect(second.calls.map((c) => c.inputs.length)).toEqual([100, 50]);
    const everyone = [...sentTo(first.calls), ...sentTo(second.calls)];
    expect(new Set(everyone).size).toBe(250);
    expect(everyone).toHaveLength(250);
  });

  it("F20f a batch that cannot be built asks nobody and stops the send; the batch before it is settled", async () => {
    const db = freshDb();
    const home = household(db);
    for (let i = 0; i < 250; i += 1) {
      const address = `guest${String(i).padStart(4, "0")}@example.test`;
      await seat(db, home, address);
      if (i !== 120) continue;
      await confirmed(db, address);
    }
    const { calls, layer } = fakeKeyedEmail();
    const compose = () => {
      throw new Error("no template");
    };
    const result = await send(db, layer, request({ compose }));
    expect(calls.map((c) => c.inputs.length)).toEqual([100]);
    expect(results(db)).toEqual({
      "skipped/unconfirmed": 249,
      "sent/": 100,
      "failed/render_failed": 100,
      "not_sent/send_stopped": 50,
    });
    expect(db.select().from(emailConfirmationAsks).all()).toHaveLength(100);
    expect(result.outcomes.filter((o) => o.result === "failed")).toHaveLength(1);
    expect(result.outcomes.filter((o) => o.result === "asked")).toHaveLength(249);
  });

  it("F21 does not mail a guest deleted since the send read the list, and goes on", async () => {
    const db = freshDb();
    const gone = await seat(db, household(db), "gone@example.test");
    const goneAsk = await seat(db, household(db), "gone-ask@example.test");
    const stays = await seat(db, household(db), "stays@example.test");
    await confirmed(db, "gone@example.test");
    await confirmed(db, "stays@example.test");
    beforeStatement(db, /^insert into "email_confirmation_asks"/i, () => {
      db.delete(guests)
        .where(inArray(guests.id, [gone, goneAsk]))
        .run();
    });
    const { calls, layer } = fakeKeyedEmail();
    const result = await send(db, layer);
    expect(sentTo(calls)).toEqual(["stays@example.test"]);
    expect(logFor(db, gone)).toEqual([]);
    expect(logFor(db, goneAsk)).toEqual([]);
    expect(db.select().from(emailConfirmationAsks).all()).toEqual([]);
    expect(logFor(db, stays)[0]).toMatchObject({ result: "sent" });
    expect(result.outcomes).toEqual([
      { guestId: gone, kind: "save_the_date", result: "skipped", reason: "changed" },
      { guestId: goneAsk, kind: "save_the_date", result: "skipped", reason: "unconfirmed" },
      { guestId: stays, kind: "save_the_date", result: "sent", reason: null },
    ]);
  });

  it("F25 binds a fixed handful of parameters per statement at 1,000 addresses", async () => {
    const db = freshDb();
    await many(db, 1000, false);
    const statements = recordStatements(db);
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(calls).toHaveLength(10);
    expect(statements.length).toBeGreaterThan(40);
    for (const s of statements) expect(boundParameterCount(s.sql)).toBeLessThanOrEqual(40);
  });
});

describe("guestCommsService.send — the same email twice", () => {
  it("F27 two sends at once mail each guest once", async () => {
    const db = freshDb();
    await many(db, 150);
    const inner = fakeKeyedEmail();
    const outer = fakeKeyedEmail(async (call, inputs) => {
      if (call === 0) await send(db, inner.layer);
      return acceptAll(inputs);
    });
    const result = await send(db, outer.layer);
    const everyone = [...sentTo(outer.calls), ...sentTo(inner.calls)];
    expect(everyone).toHaveLength(150);
    expect(new Set(everyone).size).toBe(150);
    expect(inner.calls).toHaveLength(1);
    expect(outer.calls).toHaveLength(1);
    expect(results(db)).toEqual({ "sent/": 150, "skipped/repeat": 150 });
    expect(result.outcomes.filter((o) => o.reason === "repeat")).toHaveLength(50);
  });

  it("F27b mails the same kind again only after 10 minutes, another kind at once", async () => {
    const db = freshDb();
    const a = await seat(db, household(db), "ada@example.test");
    await confirmed(db, "ada@example.test");
    const { calls, layer } = fakeKeyedEmail();
    const at = (ms: number) => ({ now: new Date(NOW.getTime() + ms) });
    await send(db, layer);
    expect((await preview(db, layer, request(), at(10 * MINUTE_MS - 1000))).skipped.repeat).toBe(1);
    await send(db, layer, request(), at(10 * MINUTE_MS - 1000));
    expect(calls).toHaveLength(1);
    expect(logFor(db, a).map((r) => r.reason)).toEqual([null, "repeat"]);
    await send(db, layer, request({ kind: "event_update" }), at(10 * MINUTE_MS - 1000));
    expect(calls).toHaveLength(2);
    expect((await preview(db, layer, request(), at(10 * MINUTE_MS))).toSend).toBe(1);
    await send(db, layer, request(), at(10 * MINUTE_MS));
    expect(calls).toHaveLength(3);
  });

  it.each([
    ["refused", new EmailError({ reason: "dispatch_failed", status: 422 }), 2],
    ["rate limited", new EmailError({ reason: "rate_limited", status: 429 }), 2],
    ["left unanswered", "hang" as const, 1],
  ])("F27c after a batch is %s, a second send at once makes %s", async (_, answer, sends) => {
    const db = freshDb();
    await seat(db, household(db), "ada@example.test");
    await confirmed(db, "ada@example.test");
    const first = fakeKeyedEmail(() => answer);
    await send(db, first.layer);
    const second = fakeKeyedEmail();
    await send(db, second.layer);
    expect(1 + second.calls.length).toBe(sends);
  });
});

describe("guestCommsService.send — what changes while it runs", () => {
  const ADDRESS = (i: number) => `guest${String(i).padStart(4, "0")}@example.test`;

  async function during(
    change: (db: TestDb, guestId: string, familyId: string) => void | Promise<void>,
    linked = false,
  ) {
    const db = freshDb();
    const home = household(db);
    for (let i = 0; i < 100; i += 1) {
      await seat(db, home, ADDRESS(i));
      await confirmed(db, ADDRESS(i));
    }
    const lastHome = household(db);
    const last = await seat(db, lastHome, "last@example.test");
    await confirmed(db, "last@example.test");
    if (linked) {
      insertGuestAccountLink(db, {
        guestId: last,
        osnAccountId: "acc_last",
        osnProfileId: "usr_last",
        accountEmail: "account@example.test",
        linkedAt: new Date(NOW.getTime() - DAY_MS),
      });
    }
    const { calls, layer } = fakeKeyedEmail(async (call, inputs) => {
      if (call === 0) await change(db, last, lastHome);
      return acceptAll(inputs);
    });
    const result = await send(db, layer);
    return { db, last, calls, outcome: result.outcomes.find((o) => o.guestId === last) };
  }

  it("F28 mails the second batch as planned when nothing changed", async () => {
    for (const linked of [false, true]) {
      const { calls } = await during(() => undefined, linked);
      expect(calls[1]!.inputs.map((i) => i.to)).toEqual([
        linked ? "account@example.test" : "last@example.test",
      ]);
    }
  });

  it.each([
    [
      "the address is suppressed",
      "suppressed",
      (db: TestDb) => suppress(db, "last@example.test", "unsubscribed", null),
    ],
    [
      "the seat's own address is stopped",
      "suppressed",
      (db: TestDb, guestId: string) =>
        suppress(db, "last@example.test", "account_stopped", guestId),
    ],
    [
      "the guest changes the address",
      "changed",
      async (db: TestDb, guestId: string) => {
        const emailHash = await hashGuestEmail(W, "new@example.test");
        db.update(guests)
          .set({ email: "new@example.test", emailHash })
          .where(eq(guests.id, guestId))
          .run();
      },
    ],
    [
      "the household is withdrawn",
      "changed",
      (db: TestDb, _: string, familyId: string) =>
        void db.update(families).set({ deactivatedAt: NOW }).where(eq(families.id, familyId)).run(),
    ],
    [
      "the wedding is deleted",
      "changed",
      (db: TestDb) =>
        void db.update(weddings).set({ deletedAt: NOW }).where(eq(weddings.id, W)).run(),
    ],
    [
      "the address has to be confirmed afresh",
      "changed",
      async (db: TestDb) => {
        const emailHash = await hashGuestEmail(W, "last@example.test");
        db.delete(emailConfirmations).where(eq(emailConfirmations.emailHash, emailHash)).run();
      },
    ],
    [
      "a host takes an account off the seat",
      "changed",
      async (db: TestDb, guestId: string) => {
        insertGuestAccountLink(db, {
          guestId,
          osnAccountId: "acc_last",
          osnProfileId: "usr_last",
        });
        await Effect.runPromise(
          accountLinkService
            .removeByHost({ weddingId: W, guestId })
            .pipe(Effect.provideService(DbService, db)),
        );
      },
    ],
    [
      "the seat is linked to an account",
      "changed",
      (db: TestDb, guestId: string) =>
        void insertGuestAccountLink(db, {
          guestId,
          osnAccountId: "acc_last",
          osnProfileId: "usr_last",
          accountEmail: "account@example.test",
        }),
    ],
    [
      "a link that kept no address is stopped",
      "changed",
      (db: TestDb, guestId: string) =>
        void insertGuestAccountLink(db, {
          guestId,
          osnAccountId: "acc_last",
          osnProfileId: "usr_last",
          mailStoppedAt: NOW,
        }),
    ],
  ])("F28b does not mail a seat of a later batch once %s", async (_, reason, change) => {
    const { db, last, calls, outcome } = await during(change);
    expect(calls).toHaveLength(1);
    expect(logFor(db, last)).toEqual([
      { kind: "save_the_date", result: "skipped", reason, via: false },
    ]);
    expect(outcome).toEqual({ guestId: last, kind: "save_the_date", result: "skipped", reason });
  });

  it.each([
    [
      "its stop link is used",
      "changed",
      (db: TestDb) => void db.update(guestAccountLinks).set({ mailStoppedAt: NOW }).run(),
    ],
    [
      "the account's address is cleared",
      "changed",
      (db: TestDb) => void db.update(guestAccountLinks).set({ accountEmail: null }).run(),
    ],
    [
      "the account's address changes",
      "changed",
      (db: TestDb) =>
        void db.update(guestAccountLinks).set({ accountEmail: "new@example.test" }).run(),
    ],
    ["it is unlinked", "changed", (db: TestDb) => void db.delete(guestAccountLinks).run()],
    [
      "that address is unsubscribed at another seat",
      "suppressed",
      (db: TestDb) => suppress(db, "account@example.test", "unsubscribed", null),
    ],
  ])("F28c does not mail a linked seat of a later batch once %s", async (_, reason, change) => {
    const { db, last, calls, outcome } = await during(change, true);
    expect(calls).toHaveLength(1);
    expect(logFor(db, last)).toEqual([
      { kind: "save_the_date", result: "skipped", reason, via: true },
    ]);
    expect(outcome).toEqual({
      guestId: last,
      kind: "save_the_date",
      result: "linked_account",
      reason: null,
    });
  });
});

describe("guestCommsService — asks to one mailbox over every wedding", () => {
  const TODAY = "2026-12-15";
  const tagOf = async (email: string) => mailboxTag((await LINKS.keys()).mailbox, email);
  const toMailbox = async (email: string) => `asks-to:${await tagOf(email)}`;
  const byHost = async (email: string, host = HOST) => `asks-by:${host}:${await tagOf(email)}`;
  const spend = (db: TestDb, key: string, sent: number) =>
    void db.insert(ownerNoticeBudget).values({ key, day: TODAY, sent }).run();
  const full = async (db: TestDb, email: string) => spend(db, await toMailbox(email), 5);
  const askOf = (guestId: string): GuestCommsAddressOutcome[] => [
    { guestId, kind: "save_the_date", result: "skipped", reason: "unconfirmed" },
    { guestId, kind: "address_confirmation", result: "asked", reason: null },
  ];
  const inWedding = async (db: TestDb, n: number, email: string) => {
    const weddingId = `wed_other_${n}`;
    insertWedding(db, { id: weddingId, slug: `other-${n}`, displayName: `Wedding ${n}` });
    const guestId = await seat(db, household(db, { weddingId }), email, { weddingId });
    return async (host: string, now = NOW) => {
      const { calls, layer } = fakeKeyedEmail();
      const req = request({ weddingId, hostOsnProfileId: host });
      const seen = await preview(db, layer, req, { now });
      const { outcomes } = await send(db, layer, req, { now });
      const asks = outcomes.filter((o) => o.kind === "address_confirmation").length;
      expect(seen.confirmationsToSend).toBe(asks);
      expect(outcomes).toEqual(asks === 1 ? askOf(guestId) : askOf(guestId).slice(0, 1));
      return { mailed: sentTo(calls).length, shown: asks };
    };
  };

  it("mails a mailbox 5 times a UTC day, whatever the wedding, the host or the spelling, then again the next day", async () => {
    const db = freshDb();
    const spellings = ["v.ic@gmail.com", "vic+2@googlemail.com", "vic@gmail.com"];
    const mailed: number[] = [];
    for (let n = 0; n < 7; n += 1) {
      const ask = await inWedding(db, n, spellings[n % 3]!);
      const got = await ask(`usr_host_${n}`);
      expect(got.shown).toBe(1);
      mailed.push(got.mailed);
    }
    expect(mailed).toEqual([1, 1, 1, 1, 1, 0, 0]);
    const key = await toMailbox("vic@gmail.com");
    expect(spentOn(db, key)).toEqual([{ day: TODAY, sent: 5 }]);

    const tomorrow = await inWedding(db, 7, "vic@gmail.com");
    expect(await tomorrow("usr_host_7", new Date("2026-12-16T00:00:00Z"))).toEqual({
      mailed: 1,
      shown: 1,
    });
    expect(spentOn(db, key)).toEqual([{ day: "2026-12-16", sent: 1 }]);
  });

  it("takes 2 asks a UTC day for one mailbox from one host, over all their weddings, and leaves the rest to others", async () => {
    const db = freshDb();
    const asks = [];
    for (let n = 0; n < 5; n += 1) asks.push(await inWedding(db, n, "ada@example.test"));
    const seen = [];
    for (const ask of asks.slice(0, 4)) seen.push(await ask(HOST));
    expect(seen).toEqual([
      { mailed: 1, shown: 1 },
      { mailed: 1, shown: 1 },
      { mailed: 0, shown: 0 },
      { mailed: 0, shown: 0 },
    ]);
    expect(spentOn(db, await byHost("ada@example.test"))).toEqual([{ day: TODAY, sent: 2 }]);
    expect(await asks[4]!("usr_other_host")).toEqual({ mailed: 1, shown: 1 });
    expect(spentOn(db, await toMailbox("ada@example.test"))).toEqual([{ day: TODAY, sent: 3 }]);
    expect(await asks[2]!(HOST, new Date("2026-12-16T00:00:00Z"))).toEqual({ mailed: 1, shown: 1 });
  });

  it("asks the wedding's other seats when the host's 2 for one mailbox are used up, and previews so", async () => {
    const db = freshDb();
    const ada = await seat(db, household(db), "ada@example.test");
    const bo = await seat(db, household(db), "bo@example.test");
    await seat(db, household(db), null);
    spend(db, await byHost("ada@example.test"), 2);
    const { calls, layer } = fakeKeyedEmail();
    expect(await preview(db, layer)).toMatchObject({
      confirmationsToSend: 1,
      skipped: { unconfirmed: 2 },
      noAddress: 1,
    });
    expect(await preview(db, layer, request(), { links: null })).toMatchObject({
      delivery: { state: "off" },
      skipped: { unconfirmed: 2 },
      noAddress: 1,
    });
    const { outcomes } = await send(db, layer);
    expect(sentTo(calls)).toEqual(["bo@example.test"]);
    expect(outcomes).toEqual([...askOf(ada).slice(0, 1), ...askOf(bo)]);
  });

  it("makes no ask when the host's other sends used up their 2 since the send read it", async () => {
    const db = freshDb();
    const ada = await seat(db, household(db), "ada@example.test");
    const key = await byHost("ada@example.test");
    beforeStatement(db, /^insert into "email_confirmation_asks"/i, () => spend(db, key, 2));
    const { calls, layer } = fakeKeyedEmail();
    const { outcomes } = await send(db, layer);
    expect(calls).toEqual([]);
    expect(outcomes).toEqual(askOf(ada).slice(0, 1));
    expect(spentOn(db, key)).toEqual([{ day: TODAY, sent: 2 }]);
    expect(spentOn(db, `asks:${HOST}`)).toEqual([]);
  });

  const shownFromLog = (db: TestDb, guestId: string) =>
    logFor(db, guestId).map(({ kind, result, reason }) =>
      kind === "address_confirmation" ? { kind, result: "asked" } : { kind, result, reason },
    );

  const accepted: KeyedAnswer = { accepted: 1, refused: 0, refusedIndexes: [] };
  it.each<[string, KeyedAnswer, boolean, number]>([
    ["alone in its batch", accepted, false, 0],
    ["beside another address", accepted, true, 0],
    ["with one ask left to the host", accepted, true, 999],
    [
      "in a batch Resend refuses",
      new EmailError({ reason: "dispatch_failed", status: 422 }),
      true,
      0,
    ],
    [
      "in a batch over Resend's limit",
      new EmailError({ reason: "rate_limited", status: 429 }),
      true,
      0,
    ],
    ["in a batch Resend does not answer", "hang", true, 0],
  ])(
    "shows a host the same for a mailbox past its 5 as for a fresh one: %s",
    async (_, answer, beside, hostSpent) => {
      const seen = async (atCap: boolean) => {
        const db = freshDb();
        sequence = 0;
        const ids = [await seat(db, household(db), "ada@example.test")];
        if (beside) ids.push(await seat(db, household(db), "bo@example.test"));
        if (atCap) await full(db, "ada@example.test");
        if (hostSpent > 0) spend(db, `asks:${HOST}`, hostSpent);
        const { calls, layer } = fakeKeyedEmail(() => answer);
        const before = await preview(db, layer);
        const sent = await send(db, layer);
        expect(sentTo(calls).includes("ada@example.test")).toBe(!atCap);
        return {
          before,
          sent,
          log: ids.map((id) => shownFromLog(db, id)),
          host: [
            spentOn(db, `asks:${HOST}`),
            spentOn(db, await byHost("ada@example.test")),
            spentOn(db, await byHost("bo@example.test")),
          ],
        };
      };
      const atCap = await seen(true);
      expect(atCap).toEqual(await seen(false));
      expect(atCap.before.confirmationsToSend).toBe(beside && hostSpent === 0 ? 2 : 1);
    },
  );

  it("shows a host with several weddings the same stop at 2, with the mailbox past its 5 or fresh", async () => {
    const seen = async (atCap: boolean) => {
      const db = freshDb();
      if (atCap) await full(db, "ada@example.test");
      const shown: number[] = [];
      for (let n = 0; n < 3; n += 1) {
        const ask = await inWedding(db, n, "ada@example.test");
        shown.push((await ask(HOST)).shown);
      }
      return shown;
    };
    expect(await seen(true)).toEqual([1, 1, 0]);
    expect(await seen(false)).toEqual([1, 1, 0]);
  });

  const rateLimited = new EmailError({ reason: "rate_limited", status: 429 });
  const refusedBatch = new EmailError({ reason: "dispatch_failed", status: 422 });
  it.each<[string, readonly KeyedAnswer[], number, number]>([
    ["every batch is taken", [], 0, 3],
    ["the first send stops at a rate limit in its batch", [accepted, rateLimited], 120, 4],
    ["the first send stops at a rate limit in the batch before", [rateLimited], 120, 4],
    ["its batch is refused in the first send", [accepted, refusedBatch], 120, 4],
    ["its batch is not answered in the first send", [accepted, "hang", "hang"], 120, 3],
  ])(
    "shows a host the same at every preview and send, over 4 weeks, for a mailbox past its 5 as for a fresh one when %s",
    async (_, answers, before, asks) => {
      const steps = [0, 0, 1, 7, 8, 14, 21, 28].map((d) => new Date(NOW.getTime() + d * DAY_MS));
      const seen = async (atCap: boolean) => {
        const db = freshDb();
        sequence = 0;
        const others = before === 0 ? [] : await many(db, before, false);
        sequence = 9_998;
        const ada = await seat(db, household(db), "ada@example.test");
        const left = [...answers];
        const { calls, layer } = fakeKeyedEmail(() => left.shift() ?? accepted);
        const at = [];
        for (const now of steps) {
          const day = now.toISOString().slice(0, 10);
          const key = await toMailbox("ada@example.test");
          if (atCap && spentOn(db, key).every((row) => row.day !== day)) {
            db.insert(ownerNoticeBudget).values({ key, day, sent: 5 }).run();
          }
          const counted = await preview(db, layer, request(), { now });
          const sent = await send(db, layer, request(), { now });
          const ask = await askRow(db, "ada@example.test");
          at.push({
            counted,
            sent,
            log: [ada, ...others].map((id) => shownFromLog(db, id)),
            ask: [ask?.requests ?? 0, ask?.requestedAt ?? null],
            host: [spentOn(db, `asks:${HOST}`), spentOn(db, await byHost("ada@example.test"))],
          });
        }
        const shown = at.flatMap(({ sent }) =>
          sent.outcomes
            .filter((o) => o.guestId === ada && o.kind === "address_confirmation")
            .map((o) => o.result),
        );
        const mailed = sentTo(calls).filter((to) => to === "ada@example.test");
        return { at, shown, mailed: mailed.length };
      };
      const atCap = await seen(true);
      const fresh = await seen(false);
      for (const [i, step] of fresh.at.entries()) expect(atCap.at[i]).toEqual(step);
      expect(atCap.shown).toEqual(Array.from({ length: asks }, () => "asked"));
      expect(atCap.mailed).toBe(0);
      expect(fresh.mailed).toBeGreaterThanOrEqual(3);
    },
  );

  it("logs a held-back ask as skipped with its own reason, and mails the mailbox after the 7 days", async () => {
    const db = freshDb();
    const ada = await seat(db, household(db), "ada@example.test");
    await full(db, "ada@example.test");
    const { calls, layer } = fakeKeyedEmail();
    const metric = { kind: "address_confirmation", outcome: "skipped" } as const;
    const counted = await counterValue(CIRE_METRICS.guestCommsAddresses, metric);
    await send(db, layer);
    expect(calls).toEqual([]);
    expect(logFor(db, ada)).toEqual([
      {
        kind: "address_confirmation",
        result: "skipped",
        reason: "mailbox_full",
        via: false,
      },
      { kind: "save_the_date", result: "skipped", reason: "unconfirmed", via: false },
    ]);
    expect(await counterValue(CIRE_METRICS.guestCommsAddresses, metric)).toBe(counted + 1);
    expect(await askRow(db, "ada@example.test")).toMatchObject({ requests: 1, requestedAt: NOW });
    expect(spentOn(db, await toMailbox("ada@example.test"))).toEqual([{ day: TODAY, sent: 5 }]);

    const next = fakeKeyedEmail();
    const later = new Date(NOW.getTime() + 7 * DAY_MS);
    await send(db, next.layer, request(), { now: later });
    expect(sentTo(next.calls)).toEqual(["ada@example.test"]);
    expect(await askRow(db, "ada@example.test")).toMatchObject({ requests: 2, requestedAt: later });
  });

  it("keeps a held-back ask's own reason in the log from the first write, whatever its batch does", async () => {
    const db = freshDb();
    const ada = await seat(db, household(db), "ada@example.test");
    const bo = await seat(db, household(db), "bo@example.test");
    const cy = await seat(db, household(db), "cy@example.test");
    await full(db, "ada@example.test");
    const askIn = (guestId: string) =>
      logFor(db, guestId).find((row) => row.kind === "address_confirmation");
    const held = {
      kind: "address_confirmation",
      result: "skipped",
      reason: "mailbox_full",
      via: false,
    } as const;
    const whileSending: ReturnType<typeof askIn>[] = [];
    const { layer } = fakeKeyedEmail(() => {
      whileSending.push(askIn(ada));
      return { accepted: 1, refused: 1, refusedIndexes: [1] };
    });
    const { outcomes } = await send(db, layer);
    expect(whileSending).toEqual([held]);
    expect(askIn(ada)).toEqual(held);
    expect(askIn(bo)).toMatchObject({ result: "sent", reason: null });
    expect(askIn(cy)).toMatchObject({ result: "failed", reason: "refused" });
    expect(outcomes).toEqual([...askOf(ada), ...askOf(bo), ...askOf(cy)]);
    expect(await askRow(db, "ada@example.test")).toMatchObject({ requests: 1, requestedAt: NOW });
    expect(await askRow(db, "cy@example.test")).toMatchObject({ requests: 0, requestedAt: null });
  });

  it.each<[string, KeyedAnswer | "held", GuestCommsResult, string | null]>([
    ["sent", accepted, "sent", null],
    ["held back", "held", "skipped", "mailbox_full"],
    ["refused on its own", { accepted: 0, refused: 1, refusedIndexes: [0] }, "failed", "refused"],
    ["refused with its batch", refusedBatch, "failed", "dispatch_failed"],
    ["over Resend's limit", rateLimited, "not_sent", "rate_limited"],
    ["not answered", "hang", "unknown", "timeout"],
  ])(
    "tells the host an ask alone in its batch was asked, and the log what came of it: %s",
    async (_, answer, result, reason) => {
      const db = freshDb();
      const ada = await seat(db, household(db), "ada@example.test");
      if (answer === "held") await full(db, "ada@example.test");
      const { calls, layer } = fakeKeyedEmail(() => (answer === "held" ? accepted : answer));
      const sent = await send(db, layer);
      expect(calls.length > 0).toBe(answer !== "held");
      expect(sent.outcomes).toEqual(askOf(ada));
      expect(logFor(db, ada)[0]).toEqual({
        kind: "address_confirmation",
        result,
        reason,
        via: false,
      });
    },
  );

  it("keeps the mailbox's day as it was when a batch with a held-back ask does not go", async () => {
    const db = freshDb();
    await seat(db, household(db), "ada@example.test");
    await seat(db, household(db), "bo@example.test");
    await full(db, "ada@example.test");
    const { layer } = fakeKeyedEmail(() => new EmailError({ reason: "rate_limited", status: 429 }));
    await send(db, layer);
    expect(spentOn(db, await toMailbox("ada@example.test"))).toEqual([{ day: TODAY, sent: 5 }]);
    expect(spentOn(db, await toMailbox("bo@example.test"))).toEqual([{ day: TODAY, sent: 0 }]);
  });

  it("holds back an ask when other weddings used the last one since the send read it", async () => {
    const db = freshDb();
    const ada = await seat(db, household(db), "ada@example.test");
    const key = await toMailbox("ada@example.test");
    beforeStatement(db, /^insert into "email_confirmation_asks"/i, () => spend(db, key, 5));
    const { calls, layer } = fakeKeyedEmail();
    const { outcomes } = await send(db, layer);
    expect(calls).toEqual([]);
    expect(outcomes).toEqual(askOf(ada));
    expect(spentOn(db, key)).toEqual([{ day: TODAY, sent: 5 }]);
  });

  it.each<[string, KeyedAnswer, number, number]>([
    ["refused", new EmailError({ reason: "dispatch_failed", status: 422 }), 0, 0],
    ["rate limited", new EmailError({ reason: "rate_limited", status: 429 }), 0, 0],
    ["taken but for one address", { accepted: 1, refused: 1, refusedIndexes: [0] }, 0, 1],
    ["not answered", "hang", 1, 1],
  ])("gives back only the asks that did not go from a batch %s", async (_, answer, ada, bo) => {
    for (const before of [1, 0]) {
      const db = freshDb();
      const addresses = ["ada@example.test", "bo@example.test"];
      const keys = [];
      for (const email of addresses) {
        await seat(db, household(db), email);
        keys.push([await toMailbox(email), await byHost(email)]);
      }
      if (before > 0) for (const key of keys.flat()) spend(db, key, before);
      const { calls, layer } = fakeKeyedEmail(() => answer);
      await send(db, layer);
      expect(calls[0]!.inputs).toHaveLength(2);
      for (const [i, asks] of [ada, bo].entries()) {
        for (const key of keys[i]!) {
          expect(spentOn(db, key)).toEqual([{ day: TODAY, sent: before + asks }]);
        }
      }
    }
  });

  it("still mails a confirmed address past the cap, and counts nothing for it or for a send that cannot deliver", async () => {
    const db = freshDb();
    await seat(db, household(db), "ada@example.test");
    await confirmed(db, "ada@example.test");
    await full(db, "ada@example.test");
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(sentTo(calls)).toEqual(["ada@example.test"]);
    expect(spentOn(db, await toMailbox("ada@example.test"))).toEqual([{ day: TODAY, sent: 5 }]);

    await seat(db, household(db), "bo@example.test");
    await send(db, unkeyedEmail().layer);
    await send(db, fakeKeyedEmail().layer, request(), { links: null });
    for (const key of [await toMailbox("bo@example.test"), await byHost("bo@example.test")]) {
      expect(spentOn(db, key)).toEqual([]);
    }
  });

  it("keeps no more of the mailbox than a keyed tag and a count", async () => {
    const db = freshDb();
    await seat(db, household(db), "ada@example.test");
    const { layer } = fakeKeyedEmail();
    await send(db, layer);
    const rows = db.select().from(ownerNoticeBudget).all();
    expect(rows.map((r) => r.key).toSorted()).toEqual(
      [
        `asks:${HOST}`,
        await toMailbox("ada@example.test"),
        await byHost("ada@example.test"),
      ].toSorted(),
    );
    const plain = await Promise.all(
      ["ada@example.test", `${W}:ada@example.test`].map((text) => sha256Hex(text)),
    );
    for (const value of ["ada@example.test", W, ...plain]) {
      expect(JSON.stringify(rows)).not.toContain(value);
    }
  });
});

describe("guestCommsService — reads of the day's counts", () => {
  it("finds every row it counts, sweeps or gives back by an index, however many the day has", async () => {
    const db = freshDb();
    await seat(db, household(db), "ada@example.test");
    const statements = recordStatements(db);
    const { layer } = fakeKeyedEmail(
      () => new EmailError({ reason: "dispatch_failed", status: 422 }),
    );
    await preview(db, layer);
    await send(db, layer);
    const counting = statements.filter((s) => s.sql.includes("owner_notice_budget"));
    expect(counting.length).toBeGreaterThanOrEqual(6);
    for (const { sql } of counting) {
      const plan = db.$client.prepare<{ detail: string }, []>(`explain query plan ${sql}`).all();
      const steps = plan.map((step) => step.detail).join("\n");
      expect(steps).not.toContain("SCAN owner_notice_budget");
      expect(steps).not.toContain("(day=?)");
      expect(steps).not.toMatch(/SEARCH email_confirmation_asks .*\(wedding_id=\?\)/);
    }
  });
});

describe("guestCommsService.preview", () => {
  it("F16b counts an ask only where the send would make one: not at 3 asks, nor within 7 days", async () => {
    const db = freshDb();
    const later = new Date(NOW.getTime() + 30 * DAY_MS);
    const askedBefore = (email: string, requests: number, days: number) =>
      asked(db, email, requests, new Date(later.getTime() - days * DAY_MS));
    for (const email of ["ada@example.test", "cy@example.test", "gil@example.test"]) {
      await seat(db, household(db), email);
      await confirmed(db, email);
    }
    await seat(db, household(db), "bo@example.test");
    await seat(db, household(db), "dee@example.test");
    await askedBefore("dee@example.test", 3, 8);
    await seat(db, household(db), "eve@example.test");
    await askedBefore("eve@example.test", 1, 1);
    await seat(db, household(db), "fay@example.test");
    await askedBefore("fay@example.test", 2, 8);
    const { layer } = fakeKeyedEmail();
    const seen = await preview(db, layer, request(), { now: later });
    expect(seen.toSend).toBe(3);
    expect(seen.confirmationsToSend).toBe(2);
    expect(seen.skipped.unconfirmed).toBe(4);
  });

  it("F16 writes and sends nothing, and counts what the send then does", async () => {
    const db = freshDb();
    const home = household(db);
    await seat(db, home, "ada@example.test");
    await seat(db, home, "ada@example.test");
    await seat(db, household(db), "bo@example.test");
    await seat(db, household(db, { kind: "host" }), "host@example.test");
    await seat(db, household(db), null);
    await seat(db, household(db, { withdrawn: true }), "gone@example.test");
    await seat(db, household(db), "cy@example.test");
    await suppress(db, "cy@example.test", "guest_removed", null);
    const justMailed = await seat(db, household(db), "dee@example.test");
    db.insert(guestCommsLog)
      .values({
        id: "gcl_before",
        weddingId: W,
        guestId: justMailed,
        kind: "save_the_date",
        result: "sent",
        createdAt: NOW,
      })
      .run();
    await confirmed(db, "bo@example.test");
    await confirmed(db, "dee@example.test");
    const { calls, layer } = fakeKeyedEmail();
    const before = recordStatements(db);
    const seen = await preview(db, layer);
    expect(calls).toEqual([]);
    expect(before.filter((s) => !/^select/i.test(s.sql))).toEqual([]);
    expect(seen).toEqual({
      delivery: { state: "on" },
      toSend: 1,
      confirmationsToSend: 1,
      skipped: {
        suppressed: 1,
        host_preview: 1,
        withdrawn: 1,
        unconfirmed: 1,
        same_address: 1,
        repeat: 1,
      },
      noAddress: 1,
      linkedAccount: 0,
    });
    await send(db, layer);
    expect(calls[0]!.inputs.filter(isKindMail)).toHaveLength(seen.toSend);
    expect(calls[0]!.inputs.filter(isConfirmation)).toHaveLength(seen.confirmationsToSend);
  });
});

describe("guestCommsService — a seat linked to a musubi account", () => {
  const linkedWorld = async (
    link: {
      accountEmail?: string | null;
      emailNoticeVersion?: string | null;
      mailStoppedAt?: Date | null;
      linkedAt?: Date;
    } = {},
    own: { email?: string | null; withdrawn?: boolean } = {},
  ) => {
    const db = freshDb();
    const home = household(db, { withdrawn: own.withdrawn });
    const email = own.email === undefined ? "seat@example.test" : own.email;
    const linked = await seat(db, home, email, { hostAdded: true });
    insertGuestAccountLink(db, {
      guestId: linked,
      osnAccountId: "acc_ada",
      osnProfileId: "usr_ada",
      accountEmail: link.emailNoticeVersion === null ? null : "account@example.test",
      ...link,
    });
    return { db, home, linked };
  };

  const stopFromAccount = (db: TestDb, guestId: string) =>
    Effect.runPromise(
      guestCommsService
        .unsubscribe({ weddingId: W, guestId, to: { account: "acc_ada" } }, NOW)
        .pipe(Effect.provideService(DbService, db)),
    );
  const revoke = (db: TestDb) =>
    Effect.runPromise(
      organiserSessionService
        .revokeAllForProfile("usr_ada")
        .pipe(Effect.provideService(DbService, db)),
    );

  it("K4 mails the account's address alone, unasked, with an unsubscribe link naming the account", async () => {
    const { db, linked } = await linkedWorld();
    const { calls, layer } = fakeKeyedEmail();
    const result = await send(db, layer);
    expect(sentTo(calls)).toEqual(["account@example.test"]);
    const input = calls[0]!.inputs[0]!;
    expect(isKindMail(input)).toBe(true);
    expect((input.data as { hostAdded: boolean }).hostAdded).toBe(false);
    const token = new URL(
      (input.data as { unsubscribeUrl: string }).unsubscribeUrl,
    ).searchParams.get("t")!;
    expect(await openGuestLink((await LINKS.keys()).unsubscribe, token)).toEqual({
      weddingId: W,
      guestId: linked,
      to: { account: "acc_ada" },
    });
    expect(db.select().from(emailConfirmationAsks).all()).toEqual([]);
    expect(logFor(db, linked)).toEqual([
      { kind: "save_the_date", result: "sent", reason: null, via: true },
    ]);
    expect(result.outcomes).toEqual([
      { guestId: linked, kind: "save_the_date", result: "linked_account", reason: null },
    ]);
  });

  it("K4b mails a linked seat that has no address of its own, and does not count it as having none", async () => {
    const { db } = await linkedWorld({}, { email: null });
    const { calls, layer } = fakeKeyedEmail();
    const seen = await preview(db, layer);
    const result = await send(db, layer);
    expect(sentTo(calls)).toEqual(["account@example.test"]);
    expect([seen.noAddress, result.noAddress]).toEqual([0, 0]);
  });

  it("K4c with delivery off, marks the row as the account's and tells the hosts 'linked account'", async () => {
    const { db, linked } = await linkedWorld({}, { email: null });
    const result = await send(db, unkeyedEmail().layer);
    expect(logFor(db, linked)).toEqual([
      { kind: "save_the_date", result: "not_sent", reason: "delivery_off", via: true },
    ]);
    expect(result.outcomes).toEqual([
      { guestId: linked, kind: "save_the_date", result: "linked_account", reason: null },
    ]);
  });

  it("K4d reads the account's address only for a send that can deliver", async () => {
    const readBy = async (run: (db: TestDb) => Promise<unknown>) => {
      const { db } = await linkedWorld();
      const statements = recordStatements(db);
      await run(db);
      return statements.filter((s) => /"account_email"\s*,/.test(s.sql)).length;
    };
    const { layer } = fakeKeyedEmail();
    expect(await readBy((db) => send(db, layer))).toBe(1);
    expect(await readBy((db) => preview(db, layer))).toBe(0);
    expect(await readBy((db) => send(db, unkeyedEmail().layer))).toBe(0);
  });

  const LINKED_AT = new Date(NOW.getTime() - DAY_MS);
  const told = async (
    world: { db: TestDb; linked: string },
    expectation: { mailed: boolean; reason: string | null },
  ) => {
    const { calls, layer } = fakeKeyedEmail();
    const seen = await preview(world.db, layer);
    const result = await send(world.db, layer);
    expect(sentTo(calls)).toEqual(expectation.mailed ? ["account@example.test"] : []);
    expect(logFor(world.db, world.linked)).toEqual([
      {
        kind: "save_the_date",
        result: expectation.mailed ? "sent" : "skipped",
        reason: expectation.reason,
        via: true,
      },
    ]);
    return { seen, outcomes: result.outcomes };
  };

  it("K5 K5b tells the hosts only 'linked account', mailed, stopped or unsubscribed at that address", async () => {
    const open = await linkedWorld({ linkedAt: LINKED_AT });
    const mailed = await told(open, { mailed: true, reason: null });
    const stopped = await linkedWorld({ mailStoppedAt: NOW, linkedAt: LINKED_AT });
    const byLink = await told(stopped, { mailed: false, reason: "suppressed" });
    const unsubscribed = await linkedWorld({ linkedAt: LINKED_AT });
    await suppress(unsubscribed.db, "account@example.test", "unsubscribed", null);
    const byAddress = await told(unsubscribed, { mailed: false, reason: "suppressed" });

    for (const [world, { seen, outcomes }] of [
      [open, mailed],
      [stopped, byLink],
      [unsubscribed, byAddress],
    ] as const) {
      expect(seen).toEqual(mailed.seen);
      expect(seen).toMatchObject({ linkedAccount: 1, toSend: 0 });
      expect(outcomes).toEqual([
        {
          guestId: world.linked,
          kind: "save_the_date",
          result: "linked_account",
          reason: null,
        },
      ]);
    }
  });

  it.each([
    ["the moment the link was made", 0, "unsubscribed", false],
    ["a second before the link was made", -1000, "unsubscribed", true],
    ["since the link was made, by a removal", 1000, "guest_removed", true],
  ] as const)(
    "K5c an unsubscribe at the account's address counts only from the link on: %s",
    async (_, offset, reason, mailed) => {
      const world = await linkedWorld({ linkedAt: LINKED_AT });
      await suppress(
        world.db,
        "account@example.test",
        reason,
        null,
        new Date(LINKED_AT.getTime() + offset),
      );
      await told(world, { mailed, reason: mailed ? null : "suppressed" });
    },
  );

  it("K5d an unsubscribe at the seat's own address leaves an account with another address mailed", async () => {
    const world = await linkedWorld({ linkedAt: LINKED_AT });
    await suppress(world.db, "seat@example.test", "unsubscribed", world.linked);
    await told(world, { mailed: true, reason: null });
  });

  it("K6 never folds a linked seat into an unlinked seat's address", async () => {
    const { db, home } = await linkedWorld();
    await seat(db, home, "account@example.test");
    await confirmed(db, "account@example.test");
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(sentTo(calls)).toEqual(["account@example.test", "account@example.test"]);
  });

  it("K7 K1b falls back to the seat's own address when the link kept none, or was made without the notice", async () => {
    for (const link of [{ accountEmail: null }, { emailNoticeVersion: null }]) {
      const { db, linked } = await linkedWorld(link);
      await confirmed(db, "seat@example.test");
      const { calls, layer } = fakeKeyedEmail();
      const result = await send(db, layer);
      expect(sentTo(calls)).toEqual(["seat@example.test"]);
      expect(logFor(db, linked)[0]).toMatchObject({ result: "sent", via: false });
      expect(result.outcomes[0]).toMatchObject({ result: "sent" });
    }
  });

  it.each([
    ["the account's address, confirmed", "account@example.test", true],
    ["another address, confirmed", "seat@example.test", true],
    ["another address, never confirmed", "seat@example.test", false],
    ["no address", null, false],
  ])(
    "K10 a stop from the link holds once a revoke clears the account's address: a seat with %s",
    async (_, email, isConfirmed) => {
      const world = async () => {
        const made = await linkedWorld({}, { email });
        if (email !== null && isConfirmed) await confirmed(made.db, email);
        return made;
      };
      const kept = await world();
      const { layer } = fakeKeyedEmail();
      const keptSeen = await preview(kept.db, layer);
      const keptResult = await send(kept.db, layer);

      const { db, linked } = await world();
      await stopFromAccount(db, linked);
      await revoke(db);
      expect(accountEmails(db)).toEqual({ [linked]: null });
      const stopped = fakeKeyedEmail();
      expect(await preview(db, stopped.layer)).toEqual(keptSeen);
      const result = await send(db, stopped.layer);
      expect(stopped.calls).toEqual([]);
      expect(result).toEqual({
        ...keptResult,
        outcomes: [
          { guestId: linked, kind: "save_the_date", result: "linked_account", reason: null },
        ],
      });
      expect(keptSeen).toMatchObject({ linkedAccount: 1, noAddress: 0 });
      expect(result.noAddress).toBe(0);
      expect(logFor(db, linked)).toEqual([
        { kind: "save_the_date", result: "skipped", reason: "suppressed", via: true },
      ]);
    },
  );

  it("K11 a withdrawn household's linked seat reads the same to the hosts, stopped or not", async () => {
    const kept = await linkedWorld({}, { withdrawn: true });
    const stopped = await linkedWorld(
      { accountEmail: null, mailStoppedAt: NOW },
      { withdrawn: true },
    );
    for (const { db, linked } of [kept, stopped]) {
      const { calls, layer } = fakeKeyedEmail();
      expect(await preview(db, layer)).toMatchObject({ linkedAccount: 1, noAddress: 0 });
      const result = await send(db, layer);
      expect(calls).toEqual([]);
      expect(logFor(db, linked)).toEqual([
        { kind: "save_the_date", result: "skipped", reason: "withdrawn", via: true },
      ]);
      expect(result.outcomes).toEqual([
        { guestId: linked, kind: "save_the_date", result: "linked_account", reason: null },
      ]);
    }
  });

  type Remove = (home: string, guestId: string) => Effect.Effect<unknown, unknown, DbService>;
  const removals: readonly [string, Remove][] = [
    [
      "the guest unlinks",
      (home, guestId) =>
        accountLinkService.unlink({ familyId: home, guestId, osnAccountId: "acc_ada" }),
    ],
    [
      "the guest removes their Cire data",
      () => accountLinkService.removeForAccount({ accountId: "acc_ada", profileIds: ["usr_ada"] }),
    ],
    [
      "the account is erased",
      () =>
        accountErasureService.erase({ accountId: "acc_ada", profileIds: ["usr_ada"], now: NOW }),
    ],
  ];

  async function removedWorld(
    remove: Remove,
    link: { mailStoppedAt?: Date } = {},
    own: { email?: string | null } = {},
  ) {
    const world = await linkedWorld(link, own);
    await confirmed(world.db, "seat@example.test");
    const shares = await seat(world.db, household(world.db), "seat@example.test");
    await Effect.runPromise(
      remove(world.home, world.linked).pipe(
        Effect.provideService(DbService, world.db),
        Effect.asVoid,
      ),
    );
    expect(world.db.select().from(guestAccountLinks).all()).toEqual([]);
    return { ...world, shares };
  }

  const rowsFor = (db: TestDb) =>
    db
      .select({
        guestId: emailSuppressions.guestId,
        emailHash: emailSuppressions.emailHash,
        reason: emailSuppressions.reason,
        createdAt: emailSuppressions.createdAt,
      })
      .from(emailSuppressions)
      .all();

  describe.each(removals)("when %s", (_, remove) => {
    const STOPPED_AT = new Date(NOW.getTime() - DAY_MS);

    it("K13 a stop on the link carries to the seat's own address, for that seat alone, until the guest saves it again", async () => {
      const { db, linked, shares } = await removedWorld(remove, { mailStoppedAt: STOPPED_AT });
      const emailHash = await hashGuestEmail(W, "seat@example.test");
      expect(rowsFor(db)).toEqual([
        { guestId: linked, emailHash, reason: "account_stopped", createdAt: STOPPED_AT },
      ]);
      const first = fakeKeyedEmail();
      await send(db, first.layer);
      expect(sentTo(first.calls)).toEqual(["seat@example.test"]);
      expect(logFor(db, linked)).toEqual([
        { kind: "save_the_date", result: "skipped", reason: "suppressed", via: false },
      ]);
      expect(logFor(db, shares)[0]).toMatchObject({ result: "sent" });

      await Effect.runPromise(
        guestEmailService
          .setOwn(
            {
              guestId: linked,
              weddingId: W,
              email: "seat@example.test",
              rsvpClosed: false,
              optOuts: 1,
            },
            "seat@example.test",
          )
          .pipe(Effect.provideService(DbService, db)),
      );
      const second = fakeKeyedEmail();
      await send(db, second.layer, request({ kind: "event_update" }));
      expect(sentTo(second.calls)).toEqual(["seat@example.test", "seat@example.test"]);
      expect(logFor(db, linked).map(({ kind, reason }) => [kind, reason])).toEqual([
        ["address_confirmation", null],
        ["event_update", "unconfirmed"],
        ["save_the_date", "suppressed"],
      ]);
    });

    it.each([["other@example.test"], [null]])(
      "K13e a stop holds at an address the seat had before, with %p on it when the link went",
      async (meanwhile) => {
        const { db, linked, shares } = await removedWorld(
          remove,
          { mailStoppedAt: STOPPED_AT },
          { email: meanwhile },
        );
        const emailHash = await hashGuestEmail(W, "seat@example.test");
        db.update(guests)
          .set({ email: "seat@example.test", emailHash, emailSource: "organiser_attested" })
          .where(eq(guests.id, linked))
          .run();
        const { calls, layer } = fakeKeyedEmail();
        await send(db, layer);
        expect(logFor(db, linked)).toEqual([
          { kind: "address_confirmation", result: "sent", reason: null, via: false },
          { kind: "save_the_date", result: "skipped", reason: "unconfirmed", via: false },
        ]);
        expect(logFor(db, shares)).toEqual([
          { kind: "save_the_date", result: "sent", reason: null, via: false },
        ]);
        expect(calls[0]!.inputs.filter(isKindMail)).toHaveLength(1);
      },
    );

    it("K13b a link nobody stopped leaves no stop behind", async () => {
      const { db, linked } = await removedWorld(remove);
      expect(rowsFor(db)).toEqual([]);
      const { calls, layer } = fakeKeyedEmail();
      await send(db, layer);
      expect(logFor(db, linked)[0]).toMatchObject({ result: "sent", via: false });
      expect(sentTo(calls)).toEqual(["seat@example.test", "seat@example.test"]);
    });

    it("K13c a stopped link of a seat with no address of its own leaves no row", async () => {
      const { db } = await removedWorld(remove, { mailStoppedAt: STOPPED_AT }, { email: null });
      expect(rowsFor(db)).toEqual([]);
    });
  });

  it("K13d an opt-out the seat already holds keeps its own reason when a stop is carried", async () => {
    const { db, home, linked } = await linkedWorld({ mailStoppedAt: NOW });
    await suppress(db, "seat@example.test", "unsubscribed", linked);
    const before = rowsFor(db);
    await Effect.runPromise(
      accountLinkService
        .unlink({ familyId: home, guestId: linked, osnAccountId: "acc_ada" })
        .pipe(Effect.provideService(DbService, db)),
    );
    expect(rowsFor(db)).toEqual(before);
  });

  it("K12 unlinking and linking again undoes a stop made from the link", async () => {
    const { db, home, linked } = await linkedWorld();
    await stopFromAccount(db, linked);
    await revoke(db);
    await Effect.runPromise(
      Effect.gen(function* () {
        const seatLink = { familyId: home, guestId: linked, osnAccountId: "acc_ada" };
        yield* accountLinkService.unlink(seatLink);
        db.insert(organiserSessions)
          .values({
            id: "oss_ada",
            token: "tok_ada",
            osnProfileId: "usr_ada",
            osnSub: "pw_ada",
            expiresAt: new Date(Date.now() + DAY_MS),
            createdAt: NOW,
          })
          .run();
        yield* accountLinkService.link({
          ...seatLink,
          osnProfileId: "usr_ada",
          emailNoticeVersion: ACCOUNT_EMAIL_NOTICE.version,
          signIn: { id: "oss_ada", email: "Account@example.test", displayName: null },
          confirmed: true,
        });
      }).pipe(Effect.provideService(DbService, db)),
    );
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(sentTo(calls)).toEqual(["account@example.test"]);
    expect(logFor(db, linked)).toEqual([
      { kind: "save_the_date", result: "sent", reason: null, via: true },
    ]);
  });
});

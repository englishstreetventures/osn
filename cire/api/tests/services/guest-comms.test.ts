import { describe, expect, it } from "bun:test";

import {
  emailConfirmationAsks,
  emailSuppressions,
  families,
  guestAccountLinks,
  guestCommsLog,
  guests,
  ownerNoticeBudget,
  type SUPPRESSION_REASONS,
  weddings,
} from "@cire/db";
import { ACCOUNT_EMAIL_NOTICE } from "@cire/guest-email";
import { memoryDeletionRecordBucket, SWEEP_STOP_KEY } from "@shared/db-utils/deletion-replay";
import { EmailError, renderTemplate, type EmailService, type SendEmailInput } from "@shared/email";
import { Temporal } from "@shared/temporal";
import { and, eq, inArray } from "drizzle-orm";
import { Cause, Effect, Exit, type Layer, Option } from "effect";

import { DbService } from "../../src/db";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { guestLinkKeysFor, mailboxTag, openGuestLink } from "../../src/lib/guest-comms-links";
import { CIRE_METRICS } from "../../src/metrics";
import { accountErasureService } from "../../src/services/account-erasure";
import { accountLinkService } from "../../src/services/account-link";
import { claimService } from "../../src/services/claim";
import {
  addressKey,
  hashGuestEmail,
  mailboxKey,
  sha256Hex,
  suppressedAmong,
} from "../../src/services/email-suppression";
import {
  type GuestCommsAddressOutcome,
  GuestCommsPaused,
  type GuestCommsResult,
  guestCommsService,
  type GuestCommsLinks,
  type HostSend,
  type GuestCommsSendOptions,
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
import {
  accountEmails,
  insertGuestAccountLink,
  markStoppedByItsAccount,
} from "../test-helpers/guest-account-link";
import { instantOf } from "../test-helpers/instant";
import { counterValue } from "../test-helpers/metrics-harness";
import { suppressionKey } from "../test-helpers/suppression-key";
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
  const id = `fam_${String(sequence).padStart(5, "0")}`;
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
  opts: { hostAdded?: boolean; weddingId?: string; givenAt?: Date } = {},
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
      emailConsentAt: email ? (opts.givenAt ?? NOW) : null,
      createdAt: NOW,
      updatedAt: NOW,
    })
    .run();
  return id;
}

async function suppress(
  db: TestDb,
  email: string,
  reason: (typeof SUPPRESSION_REASONS)[number],
  guestId: string | null,
  createdAt: Date = NOW,
  weddingId = W,
): Promise<void> {
  db.insert(emailSuppressions)
    .values({
      id: crypto.randomUUID(),
      weddingId,
      emailHash: suppressionKey(reason, guestId)(await hashGuestEmail(weddingId, email)),
      guestId,
      reason,
      createdAt: instantOf(createdAt),
    })
    .run();
}

const unsubscribed = (db: TestDb, email: string, weddingId = W): Promise<void> =>
  suppress(db, email, "unsubscribed", null, new Date(NOW.getTime() - DAY_MS), weddingId);

const request = (over: Partial<HostSend> = {}): HostSend => ({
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

const options = (over: Partial<GuestCommsSendOptions> = {}): GuestCommsSendOptions => ({
  links: LINKS,
  now: instantOf(NOW),
  timeout: "30 millis",
  restoreStop: { bucket: undefined, deployed: false },
  ...over,
});

function send(
  db: TestDb,
  layer: Layer.Layer<EmailService>,
  req = request(),
  opts: Partial<GuestCommsSendOptions> = {},
) {
  return Effect.runPromise(provided(db, layer, guestCommsService.send(req, options(opts))));
}

function sendExit(
  db: TestDb,
  layer: Layer.Layer<EmailService>,
  req = request(),
  opts: Partial<GuestCommsSendOptions> = {},
) {
  return Effect.runPromiseExit(provided(db, layer, guestCommsService.send(req, options(opts))));
}

function preview(
  db: TestDb,
  layer: Layer.Layer<EmailService>,
  req = request(),
  opts: Partial<GuestCommsSendOptions> = {},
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

const codeOf = (db: TestDb, familyId: string): string =>
  db.select({ code: families.publicId }).from(families).where(eq(families.id, familyId)).get()!
    .code;

const askRow = async (db: TestDb, email: string) =>
  db
    .select()
    .from(emailConfirmationAsks)
    .where(
      and(
        eq(emailConfirmationAsks.weddingId, W),
        eq(emailConfirmationAsks.mailboxHash, mailboxKey(await hashGuestEmail(W, email))),
      ),
    )
    .all()[0];

const asked = async (db: TestDb, email: string, requests: number, at: Date): Promise<void> => {
  db.insert(emailConfirmationAsks)
    .values({
      weddingId: W,
      mailboxHash: mailboxKey(await hashGuestEmail(W, email)),
      requests,
      requestedAt: instantOf(at),
    })
    .run();
};

const spentOn = (db: TestDb, key: string) =>
  db
    .select({ day: ownerNoticeBudget.day, sent: ownerNoticeBudget.sent })
    .from(ownerNoticeBudget)
    .where(eq(ownerNoticeBudget.key, key))
    .all();

async function many(db: TestDb, count: number, mailed = true): Promise<string[]> {
  const home = household(db);
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const address = `guest${String(i).padStart(4, "0")}@example.test`;
    ids.push(await seat(db, i % 3 === 0 ? household(db) : home, address));
    if (!mailed) await unsubscribed(db, address);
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
    await suppress(db, "ada@example.test", "guest_removed", null);
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(calls).toEqual([]);
    expect(logFor(db, a)).toEqual([
      { kind: "save_the_date", result: "skipped", reason: "suppressed", via: false },
    ]);
  });

  it("F1b a removal of an address spelled as another's mailbox key stops that address alone", async () => {
    const db = freshDb();
    const real = "v.ada@gmail.com";
    const crafted = `mailbox:vada@gmail.com`;
    expect(addressKey(await hashGuestEmail(W, crafted))).not.toBe(
      mailboxKey(await hashGuestEmail(W, real)),
    );
    const a = await seat(db, household(db), real);
    await suppress(db, crafted, "guest_removed", null);
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(sentTo(calls)).toEqual([real]);
    expect(logFor(db, a)[0]).toMatchObject({ result: "sent" });
  });

  it("F2 binds a seat's own opt-out to that seat alone", async () => {
    const db = freshDb();
    const home = household(db);
    const x = await seat(db, home, "shared@example.test");
    const z = await seat(db, home, "shared@example.test");
    await suppress(db, "shared@example.test", "guest_removed_own", x);
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(sentTo(calls)).toEqual(["shared@example.test"]);
    expect(logFor(db, x)[0]).toMatchObject({ result: "skipped", reason: "suppressed" });
    expect(logFor(db, z)).toEqual([
      { kind: "save_the_date", result: "sent", reason: null, via: false },
    ]);
  });

  it("F3 F4 never mails the hosts' preview household or a withdrawn one", async () => {
    const db = freshDb();
    const hostHome = household(db, { kind: "host" });
    const goneHome = household(db, { withdrawn: true });
    const host = await seat(db, hostHome, "host@example.test");
    const gone = await seat(db, goneHome, "gone@example.test");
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

  it.each([
    ["the guest", false],
    ["the hosts", true],
  ])("F5c mails an address %s gave at once, and asks nobody", async (_, hostAdded) => {
    const db = freshDb();
    await seat(db, household(db), "ada@example.test", { hostAdded });
    const { calls, layer } = fakeKeyedEmail();
    expect(await preview(db, layer)).toMatchObject({ toSend: 1, skipped: { unconfirmed: 0 } });
    await send(db, layer);
    expect(calls.flatMap((c) => c.inputs).map(isKindMail)).toEqual([true]);
    expect(db.select().from(emailConfirmationAsks).all()).toEqual([]);
  });

  it("F6d asks an unsubscribed address whoever gives it again, and nothing else goes to it", async () => {
    const db = freshDb();
    await suppress(db, "ada@example.test", "unsubscribed", null, new Date(NOW.getTime() - 1000));
    await seat(db, household(db), "ada@example.test", { hostAdded: true });
    await seat(db, household(db), "ada@example.test");
    for (const days of [0, 1, 7, 14, 21]) {
      const { calls, layer } = fakeKeyedEmail();
      const now = new Date(NOW.getTime() + days * DAY_MS);
      const seen = await preview(db, layer, request(), { now: instantOf(now) });
      const { outcomes } = await send(db, layer, request(), { now: instantOf(now) });
      const asks = [0, 7, 14].includes(days) ? 1 : 0;
      expect(seen).toMatchObject({ toSend: 0, skipped: { unconfirmed: 2 } });
      expect(calls.flatMap((c) => c.inputs).map(isConfirmation)).toEqual(
        Array.from({ length: asks }, () => true),
      );
      expect(outcomes.map((o) => o.reason)).toEqual(["unconfirmed", "unconfirmed"]);
    }
  });

  it.each([
    ["removed by a guest whose hosts had given it", "guest_removed", true, "suppressed"],
    ["removed by its guest, given again by a host", "guest_removed_own", true, "suppressed"],
    ["removed by its guest, and held by another since before", "guest_removed_own", false, null],
  ] as const)(
    "F6e neither mails nor asks an address %s",
    async (_, reason, givenSince, expected) => {
      const db = freshDb();
      await suppress(db, "ada@example.test", reason, null);
      const ada = await seat(db, household(db), "ada@example.test", { hostAdded: true });
      db.update(guests)
        .set({ emailConsentAt: new Date(NOW.getTime() + (givenSince ? 1000 : -1000)) })
        .where(eq(guests.id, ada))
        .run();
      const { calls, layer } = fakeKeyedEmail();
      await send(db, layer);
      expect(sentTo(calls)).toEqual(expected === null ? ["ada@example.test"] : []);
      expect(logFor(db, ada)[0]?.reason).toBe(expected);
    },
  );

  it("F6 asks an unsubscribed address to confirm in place of the email, and lifts nothing by asking", async () => {
    const db = freshDb();
    const a = await seat(db, household(db), "ada@example.test");
    await unsubscribed(db, "ada@example.test");
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(calls[0]!.inputs.map(isConfirmation)).toEqual([true]);
    expect(logFor(db, a)).toEqual([
      { kind: "address_confirmation", result: "sent", reason: null, via: false },
      { kind: "save_the_date", result: "skipped", reason: "unconfirmed", via: false },
    ]);
    const row = await askRow(db, "ada@example.test");
    expect(row).toMatchObject({ requests: 1 });
    expect(row?.requestedAt).toEqual(instantOf(NOW));
    expect(db.select().from(emailSuppressions).all()).toHaveLength(1);
  });

  it("F7 asks again only after 7 days, and 3 times in all", async () => {
    const db = freshDb();
    await seat(db, household(db), "ada@example.test");
    await unsubscribed(db, "ada@example.test");
    const { calls, layer } = fakeKeyedEmail();
    const at = (days: number) => ({
      now: Temporal.Instant.fromEpochMilliseconds(NOW.getTime() + days * DAY_MS),
    });
    for (const days of [0, 6, 7, 13, 14, 21, 28]) await send(db, layer, request(), at(days));
    expect(calls.map((c) => c.inputs.filter(isConfirmation).length)).toEqual([1, 1, 1]);
    expect(await askRow(db, "ada@example.test")).toMatchObject({ requests: 3 });
  });

  it("F7b F7c the guest's own save resets the count, but not the 7-day spacing", async () => {
    const db = freshDb();
    const a = await seat(db, household(db), "ada@example.test");
    await unsubscribed(db, "ada@example.test");
    const { calls, layer } = fakeKeyedEmail();
    for (const days of [0, 7, 14]) {
      await send(db, layer, request(), {
        now: Temporal.Instant.fromEpochMilliseconds(NOW.getTime() + days * DAY_MS),
      });
    }
    expect(calls).toHaveLength(3);
    await Effect.runPromise(
      guestEmailService
        .setOwn(
          { guestId: a, familyId: "fam", weddingId: W, email: null, rsvpClosed: false, optOuts: 0 },
          "ada@example.test",
        )
        .pipe(Effect.provideService(DbService, db)),
    );
    expect(await askRow(db, "ada@example.test")).toMatchObject({ requests: 0 });
    await send(db, layer, request(), {
      now: Temporal.Instant.fromEpochMilliseconds(NOW.getTime() + 20 * DAY_MS),
    });
    expect(calls).toHaveLength(3);
    await send(db, layer, request(), {
      now: Temporal.Instant.fromEpochMilliseconds(NOW.getTime() + 21 * DAY_MS),
    });
    expect(calls).toHaveLength(4);
  });

  it("F8 mails an address once per household, and asks it to confirm once per send", async () => {
    const db = freshDb();
    const home = household(db);
    const a = await seat(db, home, "shared@example.test");
    const b = await seat(db, home, "shared@example.test");
    const other = await seat(db, household(db), "shared@example.test");
    await unsubscribed(db, "shared@example.test");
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

    const pair = household(db);
    await seat(db, pair, "solo@example.test");
    const twin = await seat(db, pair, "solo@example.test");
    const second = fakeKeyedEmail();
    await send(db, second.layer, request({ households: [pair] }));
    expect(second.calls[0]!.inputs.map((i) => i.to)).toEqual(["solo@example.test"]);
    expect(logFor(db, twin)[0]).toMatchObject({ reason: "same_address" });
  });

  it("F17 F18 reaches only the named households of a live wedding", async () => {
    const db = freshDb();
    insertWedding(db, { id: "wed_other", slug: "other", displayName: "Other" });
    const theirs = household(db, { weddingId: "wed_other" });
    await seat(db, theirs, "theirs@example.test", { weddingId: "wed_other" });
    const mine = household(db);
    const a = await seat(db, mine, "ada@example.test");
    const b = await seat(db, household(db), "bo@example.test");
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
    await unsubscribed(db, "bo@example.test");
    const { layer } = fakeKeyedEmail();
    const result = await send(db, layer);
    expect(result.outcomes.map((o) => [o.guestId, o.kind])).toEqual([
      [mailed, "save_the_date"],
      [twin, "save_the_date"],
      [asking, "save_the_date"],
    ]);
  });

  it("F5b composes each email for its own seat and household", async () => {
    const db = freshDb();
    const home = household(db);
    const a = await seat(db, home, "ada@example.test");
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
    expect(seen).toEqual([
      {
        guestId: a,
        familyId: home,
        familyCode: codeOf(db, home),
        weddingName: "Ama & Jonah",
        weddingSlug: "ama-jonah",
      },
    ]);
  });

  it("F6b sends no ask that another send claimed first, and logs the seat unconfirmed", async () => {
    const db = freshDb();
    const b = await seat(db, household(db), "bo@example.test");
    await unsubscribed(db, "bo@example.test");
    const mailboxHash = mailboxKey(await hashGuestEmail(W, "bo@example.test"));
    beforeStatement(db, /^insert into "email_confirmation_asks"/i, () => {
      db.insert(emailConfirmationAsks)
        .values({
          weddingId: W,
          mailboxHash,
          claimId: "other",
          requestedAt: instantOf(NOW),
          requests: 1,
        })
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
    expect(spentOn(db, `guest-mail:${HOST}`)).toEqual([]);
  });

  it("F6c asks no address that has confirmed since the send read it", async () => {
    const db = freshDb();
    const b = await seat(db, household(db), "bo@example.test");
    await unsubscribed(db, "bo@example.test");
    const emailHash = mailboxKey(await hashGuestEmail(W, "bo@example.test"));
    await asked(db, "bo@example.test", 1, new Date(NOW.getTime() - 8 * DAY_MS));
    beforeStatement(db, /^insert into "email_confirmation_asks"/i, () => {
      db.delete(emailSuppressions).where(eq(emailSuppressions.emailHash, emailHash)).run();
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
    for (const email of [...typed, "v.i.c@example.test", "vic@example.test"]) {
      await seat(db, household(db), email);
      await unsubscribed(db, email);
    }
    const { calls, layer } = fakeKeyedEmail();
    const at = (days: number) => ({
      now: Temporal.Instant.fromEpochMilliseconds(NOW.getTime() + days * DAY_MS),
    });
    for (const days of [0, 1, 7, 14, 21]) await send(db, layer, request(), at(days));
    expect(calls.map((c) => c.inputs.map((i) => i.to))).toEqual(
      Array.from({ length: 3 }, () => [typed[0]!, "v.i.c@example.test", "vic@example.test"]),
    );
    expect(await askRow(db, typed[1]!)).toMatchObject({ requests: 3 });
  });

  it("F7e a host mails at most 1,000 a UTC day, requests to confirm first, over every wedding", async () => {
    const db = freshDb();
    const today = NOW.toISOString().slice(0, 10);
    db.insert(ownerNoticeBudget)
      .values([
        { key: `guest-mail:${HOST}`, day: today, sent: 999 },
        { key: `guest-mail:${HOST}`, day: "2026-12-14", sent: 1000 },
        { key: "guest-mail:usr_other", day: today, sent: 1000 },
      ])
      .run();
    const a = await seat(db, household(db), "ada@example.test");
    const b = await seat(db, household(db), "bo@example.test");
    const c = await seat(db, household(db), "cy@example.test");
    await unsubscribed(db, "ada@example.test");
    await unsubscribed(db, "bo@example.test");
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(sentTo(calls)).toEqual(["ada@example.test"]);
    expect(logFor(db, a)).toHaveLength(2);
    expect(logFor(db, b)).toEqual([
      { kind: "save_the_date", result: "skipped", reason: "unconfirmed", via: false },
    ]);
    expect(logFor(db, c)).toEqual([
      { kind: "save_the_date", result: "skipped", reason: "sender_limit", via: false },
    ]);
    expect(spentOn(db, `guest-mail:${HOST}`)).toEqual([{ day: today, sent: 1000 }]);

    const next = fakeKeyedEmail();
    await send(db, next.layer, request(), { now: Temporal.Instant.from("2026-12-16T00:00:00Z") });
    expect(sentTo(next.calls)).toEqual(["bo@example.test", "cy@example.test"]);
    expect(spentOn(db, `guest-mail:${HOST}`)).toEqual([{ day: "2026-12-16", sent: 2 }]);
    expect(spentOn(db, "guest-mail:usr_other")).toEqual([]);
  });

  it("F7f a budget another send used up since the read leaves no ask", async () => {
    const db = freshDb();
    await seat(db, household(db), "ada@example.test");
    await unsubscribed(db, "ada@example.test");
    beforeStatement(db, /^insert into "email_confirmation_asks"/i, () => {
      db.insert(ownerNoticeBudget)
        .values({ key: `guest-mail:${HOST}`, day: NOW.toISOString().slice(0, 10), sent: 1001 })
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
    await unsubscribed(db, "bo@example.test");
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
        emailHash: await hashGuestEmail(W, to),
        osnAccountId: null,
        sentAt: instantOf(NOW),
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
      ).then((hashes) => hashes.flatMap((hash) => [addressKey(hash), mailboxKey(hash)]))),
      await mailboxTag((await LINKS.keys()).mailbox, "bo@example.test"),
    ];
    const world = async () => {
      const db = freshDb();
      await seat(db, household(db), "ada@example.test");
      await seat(db, household(db), "bo@example.test");
      await unsubscribed(db, "bo@example.test");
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

describe("guestCommsService.send — the statements each batch carries", () => {
  const batchesOf = (db: TestDb) => {
    const batches: string[][] = [];
    const spied = Object.assign(Object.create(db) as TestDb, {
      batch: async (
        statements: readonly (PromiseLike<unknown> & { toSQL(): { sql: string } })[],
      ) => {
        batches.push(
          statements.map(
            (st) =>
              /^\w+ (?:into |from )?"\w+"/.exec(st.toSQL().sql)?.[0] ?? st.toSQL().sql.slice(0, 6),
          ),
        );
        const answers: unknown[] = [];
        for (const statement of statements) answers.push(await statement);
        return answers;
      },
    });
    return { batches, spied };
  };

  it("F16 writes each batch once before its email, renews an old hash in that write, and carries no statement for asks it has not", async () => {
    const db = freshDb();
    await seat(db, household(db), "ada@example.test");
    const old = await seat(db, household(db), "bo@example.test");
    db.update(guests)
      .set({ emailHash: await sha256Hex(`${W}:bo@example.test`) })
      .where(eq(guests.id, old))
      .run();
    const { batches, spied } = batchesOf(db);
    const { calls, layer } = fakeKeyedEmail();
    await send(spied, layer);
    expect(sentTo(calls)).toEqual(["ada@example.test", "bo@example.test"]);
    expect(batches[0]).toHaveLength(2);
    expect(batches.slice(1)).toEqual([
      [
        'update "guests"',
        'insert into "guest_comms_log"',
        'delete from "owner_notice_budget"',
        'insert into "owner_notice_budget"',
      ],
      ['update "guest_comms_log"'],
    ]);
    const again = batchesOf(db);
    await send(again.spied, layer, request(), {
      now: Temporal.Instant.fromEpochMilliseconds(NOW.getTime() + 11 * MINUTE_MS),
    });
    expect(again.batches.slice(1)).toEqual([
      [
        'insert into "guest_comms_log"',
        'delete from "owner_notice_budget"',
        'insert into "owner_notice_budget"',
      ],
      ['update "guest_comms_log"'],
    ]);
  });

  it("F16c writes nothing with delivery off when no seat has an address", async () => {
    const db = freshDb();
    await seat(db, household(db), null);
    const { batches, spied } = batchesOf(db);
    const { layer } = unkeyedEmail();
    const result = await send(spied, layer);
    expect(result.noAddress).toBe(1);
    expect(batches).toHaveLength(1);
  });

  it("F16b claims, counts and settles an ask in the batch that sends it, and releases none that went", async () => {
    const db = freshDb();
    await seat(db, household(db), "ada@example.test");
    await unsubscribed(db, "ada@example.test");
    db.update(guests)
      .set({ emailConsentAt: new Date(NOW.getTime() + 1000) })
      .run();
    const { batches, spied } = batchesOf(db);
    const { calls, layer } = fakeKeyedEmail();
    await send(spied, layer, request(), {
      now: Temporal.Instant.fromEpochMilliseconds(NOW.getTime() + 2000),
    });
    expect(calls.flatMap((c) => c.inputs).filter(isConfirmation)).toHaveLength(1);
    expect(batches.slice(1)).toEqual([
      [
        'insert into "email_confirmation_asks"',
        'insert into "guest_comms_log"',
        'delete from "owner_notice_budget"',
        'insert into "owner_notice_budget"',
      ],
      ['update "guest_comms_log"'],
    ]);
  });
});

describe("guestCommsService.send — delivery off", () => {
  it("F9 with no keyed transport: sends nothing, asks nothing, logs not_sent", async () => {
    const db = freshDb();
    const a = await seat(db, household(db), "ada@example.test");
    const b = await seat(db, household(db), "bo@example.test");
    await unsubscribed(db, "bo@example.test");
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
    ]);
    expect(await askRow(db, "bo@example.test")).toBeUndefined();
  });

  it("F9b with delivery off still logs each skipped seat under its reason", async () => {
    const db = freshDb();
    const c = await seat(db, household(db), "cy@example.test");
    await suppress(db, "cy@example.test", "guest_removed", c);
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

describe("guestCommsService.send — the restore stop", () => {
  const stopped = async () => {
    const bucket = memoryDeletionRecordBucket();
    await bucket.put(SWEEP_STOP_KEY, "restore\n");
    return bucket;
  };

  const expectPaused = async (restoreStop: GuestCommsSendOptions["restoreStop"]) => {
    const db = freshDb();
    const a = await seat(db, household(db), "ada@example.test");
    const b = await seat(db, household(db), "bo@example.test");
    await unsubscribed(db, "bo@example.test");
    const { calls, layer } = fakeKeyedEmail();
    let exit: Awaited<ReturnType<typeof sendExit>> | undefined;
    const lines = await captureLogs(async () => {
      exit = await sendExit(db, layer, request(), { restoreStop });
    });
    expect(Exit.isFailure(exit!)).toBe(true);
    if (Exit.isFailure(exit!)) {
      const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
      expect(error).toBeInstanceOf(GuestCommsPaused);
      expect(error).toMatchObject({ _tag: "GuestCommsPaused" });
    }
    expect(calls).toEqual([]);
    expect(logFor(db, a)).toEqual([]);
    expect(logFor(db, b)).toEqual([]);
    expect(await askRow(db, "bo@example.test")).toBeUndefined();
    expect(lines).toContain("guest comms paused by the restore stop");
    expect(lines).not.toContain("a write failed");
  };

  it("T1 sends nothing, logs no row and asks nothing while sweep/stop stands", async () => {
    await expectPaused({ bucket: await stopped(), deployed: true });
    await expectPaused({ bucket: await stopped(), deployed: false });
  });

  it("T2 sends nothing while the bucket cannot say, or a deployed Worker has none bound", async () => {
    await expectPaused({
      bucket: { head: () => Promise.reject(new Error("R2 unavailable")) },
      deployed: true,
    });
    await expectPaused({ bucket: undefined, deployed: true });
  });

  it("T3 sends as before when no stop stands, or a local run binds no bucket", async () => {
    for (const restoreStop of [
      { bucket: memoryDeletionRecordBucket(), deployed: true },
      { bucket: undefined, deployed: false },
    ]) {
      const db = freshDb();
      const a = await seat(db, household(db), "ada@example.test");
      const { calls, layer } = fakeKeyedEmail();
      const result = await send(db, layer, request(), { restoreStop });
      expect(calls.flatMap((c) => c.inputs.map((i) => i.to))).toEqual(["ada@example.test"]);
      expect(result.outcomes).toEqual([
        { guestId: a, kind: "save_the_date", result: "sent", reason: null },
      ]);
    }
  });

  it("T4 a stop put up, or a bucket that stops answering, while a send runs stops it before its next batch, and logs the rest not sent", async () => {
    const db = freshDb();
    await many(db, 250);
    const bucket = memoryDeletionRecordBucket();
    const { calls, layer } = fakeKeyedEmail(async (call, inputs) => {
      if (call === 0) await bucket.put(SWEEP_STOP_KEY, "restore\n");
      return acceptAll(inputs);
    });
    let result: Awaited<ReturnType<typeof send>> | undefined;
    const lines = await captureLogs(async () => {
      result = await send(db, layer, request(), { restoreStop: { bucket, deployed: true } });
    });
    expect(calls.map((c) => c.inputs.length)).toEqual([100]);
    expect(results(db)).toEqual({ "sent/": 100, "not_sent/send_stopped": 150 });
    expect(result!.outcomes.filter((o) => o.result === "not_sent")).toHaveLength(150);
    expect(lines).toContain(
      'guest comms paused by the restore stop {"kind":"save_the_date","batch":1,"left":150}',
    );

    const later = freshDb();
    await many(later, 150);
    let heads = 0;
    const failing = {
      head: () =>
        heads++ === 0 ? Promise.resolve(null) : Promise.reject(new Error("R2 unavailable")),
    };
    const second = fakeKeyedEmail();
    await send(later, second.layer, request(), {
      restoreStop: { bucket: failing, deployed: true },
    });
    expect(second.calls.map((c) => c.inputs.length)).toEqual([100]);
    expect(results(later)).toEqual({ "sent/": 100, "not_sent/send_stopped": 50 });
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
    expect(spentOn(db, `guest-mail:${HOST}`).map((r) => r.sent)).toEqual([49]);
  });

  it("F11c a refused batch gives the host's day back its asks and the emails beside them", async () => {
    const db = freshDb();
    db.insert(ownerNoticeBudget)
      .values({ key: `guest-mail:${HOST}`, day: "2026-12-15", sent: 7 })
      .run();
    await seat(db, household(db), "ada@example.test");
    await seat(db, household(db), "bo@example.test");
    await unsubscribed(db, "bo@example.test");
    const { calls, layer } = fakeKeyedEmail(
      () => new EmailError({ reason: "dispatch_failed", status: 422 }),
    );
    await send(db, layer);
    expect(calls[0]!.inputs).toHaveLength(2);
    expect(spentOn(db, `guest-mail:${HOST}`)).toEqual([{ day: "2026-12-15", sent: 7 }]);
  });

  it("F11b a release leaves an ask another send made since", async () => {
    const db = freshDb();
    await seat(db, household(db), "ada@example.test");
    await unsubscribed(db, "ada@example.test");
    beforeStatement(db, /^update "email_confirmation_asks"/i, () => {
      db.update(emailConfirmationAsks).set({ claimId: "another send" }).run();
    });
    const { layer } = fakeKeyedEmail(
      () => new EmailError({ reason: "dispatch_failed", status: 400 }),
    );
    await send(db, layer);
    const row = await askRow(db, "ada@example.test");
    expect(row).toMatchObject({ requests: 1 });
    expect(row?.requestedAt).toEqual(instantOf(NOW));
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
    expect(result.outcomes.map((o) => o.reason)).toEqual(
      Array.from({ length: 150 }, () => "unconfirmed"),
    );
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
    expect(spentOn(db, `guest-mail:${HOST}`).map((r) => r.sent)).toEqual([100]);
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
    await unsubscribed(db, "bo@example.test");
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
    await unsubscribed(db, "bo@example.test");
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
      if (i === 120) continue;
      await unsubscribed(db, address);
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
    expect(result.outcomes.filter((o) => o.reason === "unconfirmed")).toHaveLength(249);
  });

  it("F21 does not mail a guest deleted since the send read the list, and goes on", async () => {
    const db = freshDb();
    const gone = await seat(db, household(db), "gone@example.test");
    const goneAsk = await seat(db, household(db), "gone-ask@example.test");
    const stays = await seat(db, household(db), "stays@example.test");
    await unsubscribed(db, "gone-ask@example.test");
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
      { guestId: goneAsk, kind: "save_the_date", result: "skipped", reason: "changed" },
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
    for (const s of statements) expect(boundParameterCount(s.sql)).toBeLessThanOrEqual(50);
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
    const result = await send(db, outer.layer, request(), { timeout: "10 seconds" });
    const everyone = [...sentTo(outer.calls), ...sentTo(inner.calls)];
    expect(everyone).toHaveLength(150);
    expect(new Set(everyone).size).toBe(150);
    expect(inner.calls).toHaveLength(1);
    expect(outer.calls).toHaveLength(1);
    expect(results(db)).toEqual({ "sent/": 150, "skipped/repeat": 150 });
    expect(result.outcomes.filter((o) => o.reason === "repeat")).toHaveLength(50);
  });

  it("F27b mails the same kind again only after 10 minutes, another kind at once, and a preview counts them from the last time a host sent it", async () => {
    const db = freshDb();
    const a = await seat(db, household(db), "ada@example.test");
    const { calls, layer } = fakeKeyedEmail();
    const at = (ms: number) => ({
      now: Temporal.Instant.fromEpochMilliseconds(NOW.getTime() + ms),
    });
    await send(db, layer);
    expect((await preview(db, layer, request(), at(10 * MINUTE_MS - 1000))).skipped.repeat).toBe(1);
    await send(db, layer, request(), at(10 * MINUTE_MS - 1000));
    expect(calls).toHaveLength(1);
    expect(logFor(db, a).map((r) => r.reason)).toEqual([null, "repeat"]);
    await send(db, layer, request({ kind: "event_update" }), at(10 * MINUTE_MS - 1000));
    expect(calls).toHaveLength(2);
    expect((await preview(db, layer, request(), at(10 * MINUTE_MS))).skipped.repeat).toBe(1);
    expect((await preview(db, layer, request(), at(20 * MINUTE_MS - 1000))).toSend).toBe(1);
    await send(db, layer, request({ hostOsnProfileId: "usr_other" }), at(10 * MINUTE_MS));
    expect(calls).toHaveLength(3);
  });

  it("F27d answers unconfirmed, not repeat, for an address unsubscribed since the last email, and asks it", async () => {
    const db = freshDb();
    const a = await seat(db, household(db), "ada@example.test");
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    await unsubscribed(db, "ada@example.test");
    const soon = { now: instantOf(new Date(NOW.getTime() + 5 * MINUTE_MS)) };
    const { outcomes } = await send(db, layer, request(), soon);
    expect(outcomes).toEqual([
      { guestId: a, kind: "save_the_date", result: "skipped", reason: "unconfirmed" },
    ]);
    expect(calls).toHaveLength(2);
    expect(isConfirmation(calls[1]!.inputs[0]!)).toBe(true);
  });

  it("F27e logs a linked seat with no address as skipped, not as limited, when Resend stops the send before its batch", async () => {
    const db = freshDb();
    await many(db, 100);
    const home = household(db);
    const ada = await seat(db, home, "ada@example.test");
    const linked = await seat(db, home, null);
    insertGuestAccountLink(db, {
      guestId: linked,
      osnAccountId: "acc_ada",
      osnProfileId: "usr_ada",
      accountEmail: null,
      linkedAt: new Date(NOW.getTime() - DAY_MS),
    });
    const { layer } = fakeKeyedEmail(() => new EmailError({ reason: "rate_limited", status: 429 }));
    await send(db, layer);
    expect(logFor(db, ada)).toMatchObject([{ result: "not_sent", reason: "rate_limited" }]);
    expect(logFor(db, linked)).toMatchObject([
      { result: "skipped", reason: "suppressed", via: true },
    ]);
  });

  it.each([
    ["refused", new EmailError({ reason: "dispatch_failed", status: 422 }), 2],
    ["rate limited", new EmailError({ reason: "rate_limited", status: 429 }), 2],
    ["left unanswered", "hang" as const, 1],
  ])("F27c after a batch is %s, a second send at once makes %s", async (_, answer, sends) => {
    const db = freshDb();
    await seat(db, household(db), "ada@example.test");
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
    }
    const lastHome = household(db);
    const last = await seat(db, lastHome, "last@example.test");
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
      "changed",
      (db: TestDb) => suppress(db, "last@example.test", "unsubscribed", null),
    ],
    [
      "its guest removes it and a host puts it back",
      "changed",
      (db: TestDb, guestId: string) =>
        suppress(db, "last@example.test", "guest_removed_own", guestId),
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
      "the account it is linked to stops its emails",
      "changed",
      (db: TestDb, guestId: string) => {
        insertGuestAccountLink(db, {
          guestId,
          osnAccountId: "acc_last",
          osnProfileId: "usr_last",
          mailStoppedAt: NOW,
        });
        return suppress(db, "last@example.test", "account_stopped", guestId);
      },
    ],
  ])("F28b does not mail a seat of a later batch once %s", async (_, reason, change) => {
    const { db, last, calls, outcome } = await during(change);
    expect(calls).toHaveLength(1);
    expect(logFor(db, last)).toEqual([
      { kind: "save_the_date", result: "skipped", reason, via: false },
    ]);
    expect(outcome).toEqual({
      guestId: last,
      kind: "save_the_date",
      result: "skipped",
      reason: "changed",
    });
  });

  it.each([
    [
      "its stop link is used",
      "changed",
      (db: TestDb) =>
        void db
          .update(guestAccountLinks)
          .set({ mailStoppedAt: instantOf(NOW) })
          .run(),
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
      "changed",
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
  const toMailbox = async (email: string) => `guest-mail-to:${await tagOf(email)}`;
  const byHost = async (email: string, host = HOST) =>
    `guest-mail-by:${host}:${await tagOf(email)}`;
  const spend = (db: TestDb, key: string, sent: number) =>
    void db.insert(ownerNoticeBudget).values({ key, day: TODAY, sent }).run();
  const seatToAsk = async (db: TestDb, email: string, weddingId = W): Promise<string> => {
    await unsubscribed(db, email, weddingId);
    return seat(db, household(db, { weddingId }), email, { weddingId });
  };
  const full = async (db: TestDb, email: string) => spend(db, await toMailbox(email), 5);
  const askOf = (guestId: string): GuestCommsAddressOutcome[] => [
    { guestId, kind: "save_the_date", result: "skipped", reason: "unconfirmed" },
  ];
  const inWedding = async (db: TestDb, n: number, email: string) => {
    const weddingId = `wed_other_${n}`;
    insertWedding(db, { id: weddingId, slug: `other-${n}`, displayName: `Wedding ${n}` });
    const guestId = await seatToAsk(db, email, weddingId);
    return async (host: string, now = NOW) => {
      const { calls, layer } = fakeKeyedEmail();
      const req = request({ weddingId, hostOsnProfileId: host });
      const { outcomes } = await send(db, layer, req, { now: instantOf(now) });
      expect(outcomes).toEqual(askOf(guestId));
      return sentTo(calls).length;
    };
  };

  it("mails a mailbox 5 times a UTC day, whatever the wedding, the host or the spelling, then again the next day", async () => {
    const db = freshDb();
    const spellings = ["v.ic@gmail.com", "vic+2@googlemail.com", "vic@gmail.com"];
    const mailed: number[] = [];
    for (let n = 0; n < 7; n += 1) {
      const ask = await inWedding(db, n, spellings[n % 3]!);
      mailed.push(await ask(`usr_host_${n}`));
    }
    expect(mailed).toEqual([1, 1, 1, 1, 1, 0, 0]);
    const key = await toMailbox("vic@gmail.com");
    expect(spentOn(db, key)).toEqual([{ day: TODAY, sent: 5 }]);

    const tomorrow = await inWedding(db, 7, "vic@gmail.com");
    expect(await tomorrow("usr_host_7", new Date("2026-12-16T00:00:00Z"))).toBe(1);
    expect(spentOn(db, key)).toEqual([{ day: "2026-12-16", sent: 1 }]);
  });

  it("takes 2 asks a UTC day for one mailbox from one host, over all their weddings, and leaves the rest to others", async () => {
    const db = freshDb();
    const asks = [];
    for (let n = 0; n < 5; n += 1) asks.push(await inWedding(db, n, "ada@example.test"));
    const seen = [];
    for (const ask of asks.slice(0, 4)) seen.push(await ask(HOST));
    expect(seen).toEqual([1, 1, 0, 0]);
    expect(spentOn(db, await byHost("ada@example.test"))).toEqual([{ day: TODAY, sent: 2 }]);
    expect(await asks[4]!("usr_other_host")).toBe(1);
    expect(spentOn(db, await toMailbox("ada@example.test"))).toEqual([{ day: TODAY, sent: 3 }]);
    expect(await asks[2]!(HOST, new Date("2026-12-16T00:00:00Z"))).toBe(1);
  });

  it("asks the wedding's other seats when the host's 2 for one mailbox are used up", async () => {
    const db = freshDb();
    const ada = await seatToAsk(db, "ada@example.test");
    const bo = await seatToAsk(db, "bo@example.test");
    spend(db, await byHost("ada@example.test"), 2);
    const { calls, layer } = fakeKeyedEmail();
    const { outcomes } = await send(db, layer);
    expect(sentTo(calls)).toEqual(["bo@example.test"]);
    expect(outcomes).toEqual([...askOf(ada), ...askOf(bo)]);
  });

  it("makes no ask when the host's other sends used up their 2 since the send read it", async () => {
    const db = freshDb();
    const ada = await seatToAsk(db, "ada@example.test");
    const key = await byHost("ada@example.test");
    beforeStatement(db, /^insert into "email_confirmation_asks"/i, () => spend(db, key, 2));
    const { calls, layer } = fakeKeyedEmail();
    const { outcomes } = await send(db, layer);
    expect(calls).toEqual([]);
    expect(outcomes).toEqual(askOf(ada));
    expect(spentOn(db, key)).toEqual([{ day: TODAY, sent: 2 }]);
    expect(spentOn(db, `guest-mail:${HOST}`)).toEqual([]);
  });

  const accepted: KeyedAnswer = { accepted: 1, refused: 0, refusedIndexes: [] };
  const rateLimited = new EmailError({ reason: "rate_limited", status: 429 });
  const refusedBatch = new EmailError({ reason: "dispatch_failed", status: 422 });

  it("makes no ask of a mailbox that has had its 5, and makes it the next day", async () => {
    const db = freshDb();
    const ada = await seatToAsk(db, "ada@example.test");
    await full(db, "ada@example.test");
    const { calls, layer } = fakeKeyedEmail();
    const { outcomes } = await send(db, layer);
    expect(outcomes).toEqual(askOf(ada));
    expect(calls).toEqual([]);
    expect(logFor(db, ada)).toEqual([
      { kind: "save_the_date", result: "skipped", reason: "unconfirmed", via: false },
    ]);
    expect(await askRow(db, "ada@example.test")).toBeUndefined();
    expect(spentOn(db, await toMailbox("ada@example.test"))).toEqual([{ day: TODAY, sent: 5 }]);
    expect(spentOn(db, `guest-mail:${HOST}`)).toEqual([]);

    const next = fakeKeyedEmail();
    await send(db, next.layer, request(), { now: Temporal.Instant.from("2026-12-16T00:00:00Z") });
    expect(sentTo(next.calls)).toEqual(["ada@example.test"]);
  });

  it.each<[string, KeyedAnswer, GuestCommsResult, string | null]>([
    ["sent", accepted, "sent", null],
    ["refused on its own", { accepted: 0, refused: 1, refusedIndexes: [0] }, "failed", "refused"],
    ["refused with its batch", refusedBatch, "failed", "dispatch_failed"],
    ["over Resend's limit", rateLimited, "not_sent", "rate_limited"],
    ["not answered", "hang", "unknown", "timeout"],
  ])(
    "tells the host no more of an unsubscribed address than that, whatever came of its ask: %s",
    async (_, answer, result, reason) => {
      const db = freshDb();
      const ada = await seatToAsk(db, "ada@example.test");
      const { layer } = fakeKeyedEmail(() => answer);
      expect(await preview(db, layer)).toMatchObject({ toSend: 0, skipped: { unconfirmed: 1 } });
      const sent = await send(db, layer);
      expect(sent.outcomes).toEqual(askOf(ada));
      expect(logFor(db, ada)[0]).toEqual({
        kind: "address_confirmation",
        result,
        reason,
        via: false,
      });
    },
  );

  it("makes no ask when other weddings used the mailbox's last one since the send read it", async () => {
    const db = freshDb();
    const ada = await seatToAsk(db, "ada@example.test");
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
        await seatToAsk(db, email);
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

  it("holds an email to a mailbox past the cap as it does a request, and counts nothing for it or for a send that cannot deliver", async () => {
    const db = freshDb();
    await seat(db, household(db), "ada@example.test");
    await full(db, "ada@example.test");
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(calls).toEqual([]);
    expect(spentOn(db, await toMailbox("ada@example.test"))).toEqual([{ day: TODAY, sent: 5 }]);

    await seatToAsk(db, "bo@example.test");
    await send(db, unkeyedEmail().layer);
    await send(db, fakeKeyedEmail().layer, request(), { links: null });
    for (const key of [await toMailbox("bo@example.test"), await byHost("bo@example.test")]) {
      expect(spentOn(db, key)).toEqual([]);
    }
  });

  it("keeps no more of the mailbox than a keyed tag and a count", async () => {
    const db = freshDb();
    await seatToAsk(db, "ada@example.test");
    const { layer } = fakeKeyedEmail();
    await send(db, layer);
    const rows = db.select().from(ownerNoticeBudget).all();
    expect(rows.map((r) => r.key).toSorted()).toEqual(
      [
        `guest-mail:${HOST}`,
        await toMailbox("ada@example.test"),
        await byHost("ada@example.test"),
      ].toSorted(),
    );
    const hash = await hashGuestEmail(W, "ada@example.test");
    const plain = [await sha256Hex("ada@example.test"), addressKey(hash), mailboxKey(hash)];
    for (const value of ["ada@example.test", W, ...plain]) {
      expect(JSON.stringify(rows)).not.toContain(value);
    }
  });
});

describe("guestCommsService — reads of the day's counts", () => {
  it("finds every row it counts, sweeps or gives back by an index, however many the day has", async () => {
    const db = freshDb();
    await seat(db, household(db), "ada@example.test");
    await unsubscribed(db, "ada@example.test");
    await seat(db, household(db), "bo@example.test");
    const statements = recordStatements(db);
    const { layer } = fakeKeyedEmail(
      () => new EmailError({ reason: "dispatch_failed", status: 422 }),
    );
    await preview(db, layer);
    await send(db, layer);
    const counting = statements.filter((s) => s.sql.includes("owner_notice_budget"));
    expect(counting).toHaveLength(5);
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
  it("F16 writes and sends nothing, and counts what the send then does", async () => {
    sequence = 0;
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
        createdAt: instantOf(NOW),
      })
      .run();
    await unsubscribed(db, "ada@example.test");
    const { calls, layer } = fakeKeyedEmail();
    const before = recordStatements(db);
    const seen = await preview(db, layer);
    expect(calls).toEqual([]);
    expect(before.filter((s) => !/^select/i.test(s.sql))).toEqual([]);
    expect(seen).toEqual({
      delivery: { state: "on" },
      toSend: 1,
      skipped: {
        suppressed: 1,
        withdrawn: 1,
        unconfirmed: 1,
        same_address: 1,
        repeat: 1,
      },
      noAddress: 1,
      linkedAccount: 0,
      households: [
        { familyId: "fam_00001", state: "skipped", codeReplaced: false },
        { familyId: "fam_00004", state: "reached", codeReplaced: false },
        { familyId: "fam_00008", state: "no_address", codeReplaced: false },
        { familyId: "fam_00010", state: "withdrawn", codeReplaced: false },
        { familyId: "fam_00012", state: "skipped", codeReplaced: false },
        { familyId: "fam_00014", state: "skipped", codeReplaced: false },
      ],
    });
    await send(db, layer);
    expect(calls[0]!.inputs.filter(isKindMail)).toHaveLength(seen.toSend);
  });
});

describe("guestCommsService — a seat linked to a musubi account", () => {
  const LINKED_AT = new Date(NOW.getTime() - DAY_MS);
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
    const linked = await seat(db, home, email, { hostAdded: true, givenAt: LINKED_AT });
    insertGuestAccountLink(db, {
      guestId: linked,
      osnAccountId: "acc_ada",
      osnProfileId: "usr_ada",
      accountEmail: link.emailNoticeVersion === null ? null : "account@example.test",
      ...link,
    });
    return { db, home, linked };
  };

  const run = <A, E>(db: TestDb, effect: Effect.Effect<A, E, DbService>) =>
    Effect.runPromise(effect.pipe(Effect.provideService(DbService, db)));
  const stop = async (
    db: TestDb,
    guestId: string,
    { email = "account@example.test", osnAccountId = "acc_ada" as string | null, at = NOW } = {},
  ) =>
    run(
      db,
      guestCommsService.unsubscribe(
        {
          weddingId: W,
          guestId,
          emailHash: await hashGuestEmail(W, email),
          osnAccountId,
          sentAt: instantOf(LINKED_AT),
        },
        instantOf(at),
      ),
    );
  const after = (days: number) => ({
    now: Temporal.Instant.fromEpochMilliseconds(NOW.getTime() + days * DAY_MS),
  });
  const give = async (
    db: TestDb,
    guestId: string,
    email: string,
    at = new Date(NOW.getTime() + MINUTE_MS),
  ) =>
    db
      .update(guests)
      .set({
        email,
        emailHash: await hashGuestEmail(W, email),
        emailSource: "organiser_attested",
        emailConsentAt: at,
      })
      .where(eq(guests.id, guestId))
      .run();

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
      emailHash: await hashGuestEmail(W, "account@example.test"),
      osnAccountId: "acc_ada",
      sentAt: instantOf(NOW),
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

  it("K4d reads the account's address only for a send that can deliver, and for no preview", async () => {
    const readBy = async (act: (db: TestDb) => Promise<unknown>) => {
      const { db } = await linkedWorld();
      const statements = recordStatements(db);
      await act(db);
      return statements.filter((s) => /"account_email"\s*(,|from )/.test(s.sql)).length;
    };
    const { layer } = fakeKeyedEmail();
    expect(await readBy((db) => send(db, layer))).toBe(1);
    expect(await readBy((db) => preview(db, layer))).toBe(0);
    expect(await readBy((db) => send(db, unkeyedEmail().layer))).toBe(0);
    expect(await readBy((db) => preview(db, unkeyedEmail().layer))).toBe(0);
  });

  type Got = "mail" | "ask" | "nothing";
  const told = async (world: { db: TestDb; linked: string }, got: Got, via = true, at = NOW) => {
    const { calls, layer } = fakeKeyedEmail();
    const seen = await preview(world.db, layer, request(), { now: instantOf(at) });
    const { outcomes } = await send(world.db, layer, request(), { now: instantOf(at) });
    const inputs = calls.flatMap((c) => c.inputs);
    expect(inputs.map((i) => [i.to, isKindMail(i) ? "mail" : "ask"])).toEqual(
      got === "nothing" ? [] : [["account@example.test", got]],
    );
    const unconfirmed = {
      kind: "save_the_date",
      result: "skipped",
      reason: "unconfirmed",
      via,
    } as const;
    expect(logFor(world.db, world.linked)).toEqual(
      got === "mail"
        ? [{ kind: "save_the_date", result: "sent", reason: null, via: true }]
        : got === "ask"
          ? [{ kind: "address_confirmation", result: "sent", reason: null, via: true }, unconfirmed]
          : [unconfirmed],
    );
    expect(outcomes).toEqual([
      {
        guestId: world.linked,
        kind: "save_the_date",
        result: via ? "linked_account" : "skipped",
        reason: via ? null : "unconfirmed",
      },
    ]);
    expect(seen).toMatchObject({
      toSend: 0,
      linkedAccount: via ? 1 : 0,
      skipped: { unconfirmed: via ? 0 : 1 },
    });
    return { seen, outcomes };
  };

  it("K5 tells the hosts 'linked account' of an account mailed, unsubscribed elsewhere or asked, and 'unconfirmed' of a seat stopped from its account's own email", async () => {
    const world = () => linkedWorld({ linkedAt: LINKED_AT });
    const open = await world();
    await told(open, "mail");
    const stopped = await world();
    await stop(stopped.db, stopped.linked);
    await told(stopped, "nothing", false);
    const elsewhere = await world();
    await suppress(elsewhere.db, "account@example.test", "unsubscribed", null);
    await told(elsewhere, "nothing");
    const linkedAgain = await linkedWorld({ linkedAt: new Date(NOW.getTime() - MINUTE_MS) });
    await unsubscribed(linkedAgain.db, "account@example.test");
    await told(linkedAgain, "ask");
  });

  it.each<[string, number, "unsubscribed" | "guest_removed", Got]>([
    ["an unsubscribe a second after the link was made", 1000, "unsubscribed", "nothing"],
    ["an unsubscribe in the second the link was made", 0, "unsubscribed", "ask"],
    ["a seat's removal since the link was made", 1000, "guest_removed", "mail"],
  ])("K5c answers %s at the account's address", async (_, offset, reason, got) => {
    const world = await linkedWorld({ linkedAt: LINKED_AT });
    await suppress(
      world.db,
      "account@example.test",
      reason,
      null,
      new Date(LINKED_AT.getTime() + offset),
    );
    await told(world, got);
  });

  it("K5d an unsubscribe at the seat's own address leaves an account with another address mailed", async () => {
    const world = await linkedWorld({ linkedAt: LINKED_AT });
    await suppress(world.db, "seat@example.test", "unsubscribed", world.linked);
    await told(world, "mail");
  });

  it("K5e asks nothing at the account's address once an unsubscribe since the link holds it, though one before the link alone would ask", async () => {
    const world = await linkedWorld({ linkedAt: LINKED_AT });
    const at = (offset: number) => new Date(LINKED_AT.getTime() + offset);
    await suppress(world.db, "account@example.test", "unsubscribed", null, at(-DAY_MS));
    await suppress(world.db, "account@example.test", "unsubscribed", world.linked, at(1000));
    await told(world, "nothing");
  });

  it("K6 never folds a linked seat into an unlinked seat's address", async () => {
    const { db, home } = await linkedWorld();
    await seat(db, home, "account@example.test");
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(sentTo(calls)).toEqual(["account@example.test", "account@example.test"]);
  });

  it("K7 K1b falls back to the seat's own address when the link kept none, or was made without the notice", async () => {
    for (const link of [{ accountEmail: null }, { emailNoticeVersion: null }]) {
      const { db, linked } = await linkedWorld(link);
      const { calls, layer } = fakeKeyedEmail();
      const result = await send(db, layer);
      expect(sentTo(calls)).toEqual(["seat@example.test"]);
      expect(logFor(db, linked)[0]).toMatchObject({ result: "sent", via: false });
      expect(result.outcomes[0]).toMatchObject({ result: "sent" });
    }
  });

  it.each([
    ["the account's address", "account@example.test", "account@example.test"],
    ["another address", "seat@example.test", "seat@example.test"],
    ["no address", null, null],
  ])(
    "K10 a stop from the account deletes the address the link kept and leaves the seat any address of its own, unused, which the hosts are told of as of any unsubscribe: a seat with %s",
    async (_, email, left) => {
      const { db, linked } = await linkedWorld({ linkedAt: LINKED_AT }, { email });
      await stop(db, linked);
      expect(accountEmails(db)).toEqual({ [linked]: null });
      const own = db.select().from(guests).where(eq(guests.id, linked)).get();
      expect(own?.email ?? null).toBe(left);
      expect(own?.emailHash ?? null).toBe(left === null ? null : await hashGuestEmail(W, left));
      const stopped = fakeKeyedEmail();
      const seen = await preview(db, stopped.layer, request(), after(1));
      const result = await send(db, stopped.layer, request(), after(1));
      expect(stopped.calls).toEqual([]);
      const held = left === null ? 0 : 1;
      expect(seen).toMatchObject({
        toSend: 0,
        linkedAccount: 0,
        noAddress: 1 - held,
        skipped: { unconfirmed: held },
      });
      expect(result.noAddress).toBe(1 - held);
      const unconfirmed = {
        kind: "save_the_date",
        result: "skipped",
        reason: "unconfirmed",
      } as const;
      expect(result.outcomes).toEqual(left === null ? [] : [{ guestId: linked, ...unconfirmed }]);
      expect(logFor(db, linked)).toEqual(left === null ? [] : [{ ...unconfirmed, via: false }]);
      expect(await run(db, claimService.getAllGuests(W))).toMatchObject([
        { guestId: linked, emailUnsubscribed: true },
      ]);
    },
  );

  const hostSees = async (db: TestDb, at: Temporal.Instant, seats: readonly string[]) => {
    const { calls, layer } = fakeKeyedEmail();
    const seen = await preview(db, layer, request(), { now: at });
    const { outcomes } = await send(db, layer, request(), { now: at });
    const roster = await run(db, claimService.getAllGuests(W));
    const inputs = calls.flatMap((c) => c.inputs);
    return {
      seen,
      outcomes: outcomes.filter((o) => seats.includes(o.guestId)),
      roster: roster
        .filter((r) => seats.includes(r.guestId))
        .map(({ guestId, email, emailOptedOut, emailUnsubscribed }) => ({
          guestId,
          email,
          emailOptedOut,
          emailUnsubscribed,
        })),
      went: inputs.map((i) => `${isKindMail(i) ? "mail" : "ask"} ${i.to}`),
      asks: inputs.filter(isConfirmation),
    };
  };
  const OWN = "seat@example.test";
  const OF_ACCOUNT = "account@example.test";
  const minuteAfter = new Date(NOW.getTime() + MINUTE_MS);

  it("K22 an account's stop changes nothing the hosts are told of another household's seats with its address, given before it or since, and mails that address only a request to confirm, at the seat given it since", async () => {
    const hash = await hashGuestEmail(W, OF_ACCOUNT);
    const world = async (stopped: boolean) => {
      sequence = 0;
      const { db, linked } = await linkedWorld({ linkedAt: LINKED_AT }, { email: null });
      const before = await seat(db, household(db), OF_ACCOUNT, {
        hostAdded: true,
        givenAt: LINKED_AT,
      });
      if (stopped) await stop(db, linked);
      const since = await seat(db, household(db), OF_ACCOUNT, {
        hostAdded: true,
        givenAt: minuteAfter,
      });
      const sees = await hostSees(db, after(1).now, [before, since]);
      const listed = await run(db, suppressedAmong(W, [hash]));
      return {
        ...sees,
        warned: [before, since].map((id) => listed.of(hash, id)),
        held: [before, since].map(
          (id) => db.select().from(guests).where(eq(guests.id, id)).get()?.email,
        ),
      };
    };
    const open = await world(false);
    const stopped = await world(true);
    expect(open.went).toEqual(Array.from({ length: 2 }, () => `mail ${OF_ACCOUNT}`));
    expect(stopped.went).toEqual([`ask ${OF_ACCOUNT}`]);
    expect(stopped.outcomes).toEqual(open.outcomes);
    expect(stopped.roster).toEqual(open.roster);
    expect(stopped.warned).toEqual([null, null]);
    expect(stopped.warned).toEqual(open.warned);
    expect(stopped.held).toEqual([OF_ACCOUNT, OF_ACCOUNT]);
    expect([stopped.seen.toSend, stopped.seen.skipped]).toEqual([
      open.seen.toSend,
      open.seen.skipped,
    ]);
  });

  it.each([
    ["no address of its own", null],
    ["its own address in the account's mailbox", OF_ACCOUNT],
  ])(
    "K22b a confirmation asked for at another seat leaves the account's own seat, with %s its guest gave, as the account's stop left it",
    async (_, own) => {
      const { db, linked } = await linkedWorld({ linkedAt: LINKED_AT }, { email: own });
      db.update(guests).set({ emailSource: "guest" }).where(eq(guests.id, linked)).run();
      await stop(db, linked);
      const other = await seat(db, household(db), OF_ACCOUNT, {
        hostAdded: true,
        givenAt: minuteAfter,
      });
      const first = await hostSees(db, after(1).now, [linked]);
      expect(first.asks).toHaveLength(1);
      const token = new URL(
        (first.asks[0]!.data as { confirmUrl: string }).confirmUrl,
      ).searchParams.get("t")!;
      const target = await openGuestLink((await LINKS.keys()).confirm, token);
      expect(target?.guestId).toBe(other);
      expect(await run(db, guestCommsService.confirm(target!))).toBe("confirmed");
      const second = await hostSees(db, after(2).now, [linked]);
      expect(first.roster).toEqual([
        { guestId: linked, email: own, emailOptedOut: false, emailUnsubscribed: true },
      ]);
      expect(second.roster).toEqual(first.roster);
      expect(second.outcomes).toEqual(first.outcomes);
      expect(second.seen).toEqual(first.seen);
      expect(second.went).toEqual([`mail ${OF_ACCOUNT}`]);
    },
  );

  it("K22c a stop by the account a seat was linked to before tells the hosts nothing of a stop the seat's next account is caught in", async () => {
    const world = async (caught: boolean) => {
      sequence = 0;
      const { db, linked } = await linkedWorld({ linkedAt: LINKED_AT }, { email: null });
      await stop(db, linked);
      db.delete(guestAccountLinks).run();
      insertGuestAccountLink(db, {
        guestId: linked,
        osnAccountId: "acc_zed",
        osnProfileId: "usr_zed",
        accountEmail: "zed@example.test",
        linkedAt: NOW,
      });
      const other = await seat(db, household(db), "zed@example.test", {
        hostAdded: true,
        givenAt: LINKED_AT,
      });
      if (caught) {
        await stop(db, other, { email: "zed@example.test", osnAccountId: null, at: minuteAfter });
      }
      return hostSees(db, after(1).now, [linked]);
    };
    const open = await world(false);
    const caught = await world(true);
    expect(open.outcomes).toEqual([
      {
        guestId: expect.any(String),
        kind: "save_the_date",
        result: "linked_account",
        reason: null,
      },
    ]);
    expect(caught.outcomes).toEqual(open.outcomes);
    expect(caught.roster).toEqual(open.roster);
    expect(caught.seen.linkedAccount).toBe(open.seen.linkedAccount);
    expect(caught.went).toEqual([]);
  });

  it.each([
    ["no address of its own", null],
    ["another address of its own", OWN],
  ])(
    "K23 an unsubscribe from another seat's email, at the address a linked account keeps, changes nothing the hosts are told of the linked seat with %s, and mails it nothing",
    async (_, own) => {
      const world = async (caught: boolean) => {
        sequence = 0;
        const { db, linked } = await linkedWorld({ linkedAt: LINKED_AT }, { email: own });
        const other = await seat(db, household(db), OF_ACCOUNT, {
          hostAdded: true,
          givenAt: LINKED_AT,
        });
        if (caught) {
          await stop(db, other, { email: OF_ACCOUNT, osnAccountId: null, at: minuteAfter });
        }
        return { linked, sees: await hostSees(db, after(1).now, [linked]) };
      };
      const open = await world(false);
      const caught = await world(true);
      expect(open.sees.outcomes).toEqual([
        { guestId: open.linked, kind: "save_the_date", result: "linked_account", reason: null },
      ]);
      expect(caught.sees.outcomes).toEqual(open.sees.outcomes);
      expect(caught.sees.roster).toEqual(open.sees.roster);
      expect(caught.sees.seen.linkedAccount).toBe(1);
      expect(caught.sees.went).toEqual([]);
    },
  );

  it("K24 a stop from an email to a linked account, landing while a send runs, is told of another seat with that address as of an address nobody stopped", async () => {
    const { db, linked } = await linkedWorld({ linkedAt: LINKED_AT }, { email: null });
    const other = await seat(db, household(db), OF_ACCOUNT, {
      hostAdded: true,
      givenAt: LINKED_AT,
    });
    const emailHash = mailboxKey(await hashGuestEmail(W, OF_ACCOUNT));
    beforeStatement(
      db,
      /^insert into "guest_comms_log"/i,
      () =>
        void db
          .insert(emailSuppressions)
          .values({
            id: "sup_mid_send",
            weddingId: W,
            emailHash,
            guestId: null,
            reason: "account_stopped",
            createdAt: instantOf(NOW),
          })
          .run(),
    );
    const { calls, layer } = fakeKeyedEmail();
    const { outcomes } = await send(db, layer);
    expect(sentTo(calls)).toEqual([]);
    expect(outcomes).toEqual([
      { guestId: linked, kind: "save_the_date", result: "linked_account", reason: null },
      { guestId: other, kind: "save_the_date", result: "sent", reason: null },
    ]);
    expect(logFor(db, other)).toEqual([
      { kind: "save_the_date", result: "skipped", reason: "account_stopped", via: false },
    ]);
  });

  interface Wedding {
    readonly db: TestDb;
    readonly linked: string;
    readonly home: string;
    readonly gives: (guestId: string, email: string, minute?: number) => Promise<void>;
    readonly sends: (minute: number, answer?: KeyedAnswer | "off") => Promise<void>;
  }

  const bothWays = async (script: (wedding: Wedding) => Promise<void>) => {
    const world = async (stopped: boolean) => {
      sequence = 0;
      const { db, home, linked } = await linkedWorld({ linkedAt: LINKED_AT });
      if (stopped) await stop(db, linked);
      db.delete(guestAccountLinks).run();
      const outcome: string[] = [];
      const typed: string[] = [];
      const went: string[] = [];
      const at = (minute: number) => new Date(NOW.getTime() + DAY_MS + minute * MINUTE_MS);
      await script({
        db,
        home,
        linked,
        gives: async (guestId, email, minute = 0) => {
          await give(db, guestId, email, at(minute));
        },
        sends: async (minute, answer) => {
          const { calls, layer } =
            answer === "off"
              ? { calls: [], layer: unkeyedEmail().layer }
              : fakeKeyedEmail((_, inputs) => answer ?? acceptAll(inputs));
          const composed: string[] = [];
          const req = request({
            compose: (target) => {
              composed.push(target.guestId);
              return request().compose(target);
            },
          });
          const seen = await preview(db, layer, req, { now: instantOf(at(minute)) });
          const { outcomes } = await send(db, layer, req, { now: instantOf(at(minute)) });
          const unconfirmed = outcomes.filter((o) => o.reason === "unconfirmed").length;
          expect(seen.skipped.unconfirmed).toBe(unconfirmed);
          for (const { guestId } of outcomes.filter((o) => o.result === "sent")) {
            if (composed.includes(guestId)) continue;
            const { email } = db.select().from(guests).where(eq(guests.id, guestId)).get()!;
            expect([stopped, email]).toEqual([true, ACCOUNT]);
          }
          const ofAccount = outcomes.filter(
            (o) =>
              o.guestId !== linked &&
              db.select().from(guests).where(eq(guests.id, o.guestId)).get()?.email === ACCOUNT,
          );
          typed.push(ofAccount.map((o) => `${o.result} ${o.reason}`).join());
          const ofLinked = outcomes.find((o) => o.guestId === linked);
          outcome.push(ofLinked === undefined ? "none" : `${ofLinked.result} ${ofLinked.reason}`);
          const inputs = calls.flatMap((c) => c.inputs);
          went.push(inputs.map((i) => `${isKindMail(i) ? "mail" : "ask"} ${i.to}`).join());
        },
      });
      return { outcome, typed, went };
    };
    return [await world(false), await world(true)] as const;
  };

  const SEAT = "seat@example.test";
  const ACCOUNT = "account@example.test";
  const held = (sends: number) => Array.from({ length: sends }, () => "skipped unconfirmed");
  const AS_OPEN = "as without the stop";
  it.each<
    [string, (wedding: Wedding) => Promise<void>, string[], string[], string[] | typeof AS_OPEN]
  >([
    [
      "sends at once, again within 10 minutes and again after",
      async ({ sends }) => {
        for (const minute of [0, 5, 11]) await sends(minute);
      },
      [`mail ${SEAT}`, "", `mail ${SEAT}`],
      ["", "", ""],
      held(3),
    ],
    [
      "types the account's address, then the same with a tag, at a provider not known to fold spellings",
      async ({ db, linked, gives, sends }) => {
        await gives(linked, ACCOUNT);
        await gives(await seat(db, household(db), null), "account+probe@example.test");
        await sends(0);
        await sends(8 * 24 * 60);
      },
      Array.from({ length: 2 }, () => `mail ${ACCOUNT},mail account+probe@example.test`),
      Array.from({ length: 2 }, () => `ask ${ACCOUNT},mail account+probe@example.test`),
      AS_OPEN,
    ],
    [
      "gives the address to a second seat of the household between two sends",
      async ({ db, gives, sends }) => {
        const home = household(db);
        const first = await seat(db, home, null);
        await gives(await seat(db, home, null), ACCOUNT);
        await sends(0);
        await gives(first, ACCOUNT, 1);
        for (const minute of [2, 11, 13]) await sends(minute);
      },
      [`mail ${SEAT},mail ${ACCOUNT}`, `mail ${ACCOUNT}`, `mail ${SEAT}`, ""],
      [`ask ${ACCOUNT}`, "", "", ""],
      held(4),
    ],
    [
      "has a seat nobody stopped, with the same address, after the stopped one",
      async ({ db, home, linked, gives, sends }) => {
        await seat(db, home, SEAT, { givenAt: LINKED_AT });
        await sends(0);
        await sends(1);
        await gives(linked, "other@example.test", 2);
        await sends(3);
      },
      [`mail ${SEAT}`, "", `mail ${SEAT}`],
      [`mail ${SEAT}`, "", "mail other@example.test"],
      [...held(2), "sent null"],
    ],
    [
      "gives the address again to a second seat of its household",
      async ({ db, home, gives, sends }) => {
        await gives(await seat(db, home, null), SEAT);
        await sends(0);
      },
      [`mail ${SEAT}`],
      [`ask ${SEAT}`],
      held(1),
    ],
    [
      "sends with delivery off, twice, then on",
      async ({ sends }) => {
        await sends(0, "off");
        await sends(1, "off");
        await sends(2);
      },
      ["", "", `mail ${SEAT}`],
      ["", "", ""],
      held(3),
    ],
    [
      "types the account's address and sends with delivery off, then on, again within 10 minutes, off after, and on",
      async ({ linked, gives, sends }) => {
        await gives(linked, ACCOUNT);
        await sends(0, "off");
        for (const minute of [1, 5]) await sends(minute);
        await sends(12, "off");
        await sends(14);
      },
      ["", `mail ${ACCOUNT}`, "", "", `mail ${ACCOUNT}`],
      ["", `ask ${ACCOUNT}`, "", "", ""],
      AS_OPEN,
    ],
    [
      "types the account's address on seats of two households and sends with delivery off, then on",
      async ({ db, gives, sends }) => {
        for (let i = 0; i < 2; i += 1) await gives(await seat(db, household(db), null), ACCOUNT);
        await sends(0, "off");
        await sends(1);
      },
      ["", `mail ${SEAT},mail ${ACCOUNT},mail ${ACCOUNT}`],
      ["", `ask ${ACCOUNT}`],
      held(2),
    ],
    [
      "sends in a batch Resend refuses, then again",
      async ({ db, linked, gives, sends }) => {
        await gives(linked, ACCOUNT);
        await seat(db, household(db), "bo@example.test");
        await sends(0, new EmailError({ reason: "dispatch_failed", status: 422 }));
        await sends(1);
      },
      Array.from({ length: 2 }, () => `mail ${ACCOUNT},mail bo@example.test`),
      Array.from({ length: 2 }, () => `ask ${ACCOUNT},mail bo@example.test`),
      AS_OPEN,
    ],
    [
      "sends in a batch Resend does not answer, then again",
      async ({ db, sends }) => {
        await seat(db, household(db), "bo@example.test");
        await sends(0, "hang");
        await sends(1);
      },
      [`mail ${SEAT},mail bo@example.test,mail ${SEAT},mail bo@example.test`, ""],
      ["mail bo@example.test,mail bo@example.test", ""],
      held(2),
    ],
    [
      "gives an address that was already unsubscribed",
      async ({ db, linked, gives, sends }) => {
        await suppress(db, ACCOUNT, "unsubscribed", null, LINKED_AT);
        await gives(linked, ACCOUNT);
        await sends(0);
      },
      [`ask ${ACCOUNT}`],
      [`ask ${ACCOUNT}`],
      held(1),
    ],
    [
      "gives back an address its guest removed",
      async ({ db, linked, gives, sends }) => {
        await run(
          db,
          guestEmailService.removeOwn({
            guestId: linked,
            weddingId: W,
            email: SEAT,
            rsvpClosed: false,
          }),
        );
        await gives(linked, SEAT);
        await sends(0);
      },
      [""],
      [""],
      ["skipped suppressed"],
    ],
    [
      "sends while the address itself is unsubscribed",
      async ({ db, sends }) => {
        const emailHash = mailboxKey(await hashGuestEmail(W, SEAT));
        const row = {
          id: "sup_now",
          weddingId: W,
          emailHash,
          guestId: null,
          createdAt: instantOf(NOW),
        };
        beforeStatement(
          db,
          /^insert into "guest_comms_log"/i,
          () =>
            void db
              .insert(emailSuppressions)
              .values({ ...row, reason: "unsubscribed" })
              .run(),
        );
        await sends(0);
      },
      [""],
      [""],
      held(1),
    ],
  ])(
    "K18 a host who %s is told of the seat a linked account stopped as of any unsubscribe, and of the account's own address, wherever it is typed, as of an address nobody stopped",
    async (_, script, open, stopped, outcome) => {
      const [without, withStop] = await bothWays(script);
      expect(without.went).toEqual(open);
      expect(withStop.went).toEqual(stopped);
      expect(withStop.outcome).toEqual(outcome === AS_OPEN ? without.outcome : outcome);
      expect(withStop.typed).toEqual(without.typed);
    },
  );

  it("K18b a host whose send stops between two batches is told of the seat a linked account stopped as unconfirmed in either, and of the account's own address as of an address nobody stopped", async () => {
    const rateLimited = new EmailError({ reason: "rate_limited", status: 429 });
    const outcomesOf = async (answers: KeyedAnswer[]) => {
      const seen: string[][] = [];
      await bothWays(async ({ db, linked, gives }) => {
        const early = await seat(db, household(db), null);
        await many(db, 120);
        const late = await seat(db, household(db), null);
        await gives(early, ACCOUNT);
        await gives(late, "account+probe@example.test");
        const { calls, layer } = fakeKeyedEmail(
          (call, inputs) => answers[call] ?? acceptAll(inputs),
        );
        const { outcomes } = await send(db, layer, request(), after(1));
        expect(calls).toHaveLength(answers.length);
        seen.push(
          outcomes
            .filter((o) => [linked, early, late].includes(o.guestId))
            .map((o) => `${o.result} ${o.reason}`),
        );
      });
      return seen;
    };
    const taken: KeyedAnswer = { accepted: 100, refused: 0, refusedIndexes: [] };
    const limited = "not_sent rate_limited";
    expect(await outcomesOf([rateLimited])).toEqual([
      [limited, limited, limited],
      ["skipped unconfirmed", limited, limited],
    ]);
    expect(await outcomesOf([taken, rateLimited])).toEqual([
      ["sent null", "sent null", limited],
      ["skipped unconfirmed", "sent null", limited],
    ]);
  });

  it("K18c tells the hosts what it logs of an address a linked account stopped, and mails the rest of its batch", async () => {
    const { db, linked } = await linkedWorld({ linkedAt: LINKED_AT });
    await stop(db, linked);
    db.delete(guestAccountLinks).run();
    const logged = [
      { kind: "save_the_date", result: "skipped", reason: "unconfirmed", via: false },
    ] as const;
    const { calls, layer } = fakeKeyedEmail();
    const { outcomes } = await send(db, layer, request(), after(1));
    expect(outcomes).toMatchObject([{ guestId: linked, result: "skipped", reason: "unconfirmed" }]);
    expect(logFor(db, linked)).toEqual([...logged]);
    expect(calls).toEqual([]);

    const refused = await seat(db, household(db), "refused@example.test");
    const taken = await seat(db, household(db), "taken@example.test");
    const next = fakeKeyedEmail(() => ({ accepted: 1, refused: 1, refusedIndexes: [0] }));
    const second = await send(db, next.layer, request(), after(2));
    expect(sentTo(next.calls)).toEqual(["refused@example.test", "taken@example.test"]);
    expect(second.outcomes).toMatchObject([
      { guestId: linked, result: "skipped", reason: "unconfirmed" },
      { guestId: refused, result: "failed" },
      { guestId: taken, result: "sent" },
    ]);
    expect(logFor(db, linked)).toEqual([...logged, ...logged]);
  });

  it("K19 a stop from an email sent before the account changed its address stops the account and that old mailbox, and leaves the account's new address to every other seat", async () => {
    const NEW = "account.new@example.test";
    const world = async (changed: boolean) => {
      sequence = 0;
      const { db, linked } = await linkedWorld({ linkedAt: LINKED_AT });
      const other = await seat(db, household(db), NEW);
      const old = await seat(db, household(db), "account@example.test");
      if (changed) db.update(guestAccountLinks).set({ accountEmail: NEW }).run();
      await stop(db, linked);
      const newMailbox = mailboxKey(await hashGuestEmail(W, NEW));
      const { calls, layer } = fakeKeyedEmail();
      await send(db, layer, request(), after(1));
      const roster = await run(db, claimService.getAllGuests(W));
      return {
        link: db
          .select({
            accountEmail: guestAccountLinks.accountEmail,
            stopped: guestAccountLinks.mailStoppedAt,
          })
          .from(guestAccountLinks)
          .all()
          .map(({ accountEmail, stopped }) => [accountEmail, stopped !== null]),
        emails: [other, old].map(
          (id) => db.select().from(guests).where(eq(guests.id, id)).get()?.email ?? null,
        ),
        unsubscribed: [linked, other, old].map(
          (id) => roster.find((r) => r.guestId === id)?.emailUnsubscribed,
        ),
        stopsOfNew: db
          .select()
          .from(emailSuppressions)
          .all()
          .filter((r) => r.emailHash.endsWith(newMailbox)).length,
        mailed: sentTo(calls),
      };
    };
    const before = await world(false);
    const changed = await world(true);
    expect(changed).toEqual(before);
    expect(changed).toEqual({
      link: [[null, true]],
      emails: [NEW, "account@example.test"],
      unsubscribed: [true, false, false],
      stopsOfNew: 0,
      mailed: [NEW, "account@example.test"],
    });
  });

  it("K18d logs what it held of the account's own address, typed on another seat, as account_stopped, beside the request to confirm, and tells the hosts it went", async () => {
    const { db, linked } = await linkedWorld({ linkedAt: LINKED_AT });
    await stop(db, linked);
    db.delete(guestAccountLinks).run();
    const typed = await seat(db, household(db), null);
    await give(db, typed, "account@example.test");
    const open = await seat(db, household(db), "open@example.test");
    const { calls, layer } = fakeKeyedEmail();
    const { outcomes } = await send(db, layer, request(), after(1));
    expect(outcomes).toEqual([
      { guestId: linked, kind: "save_the_date", result: "skipped", reason: "unconfirmed" },
      { guestId: typed, kind: "save_the_date", result: "sent", reason: null },
      { guestId: open, kind: "save_the_date", result: "sent", reason: null },
    ]);
    expect([logFor(db, typed), logFor(db, open)]).toEqual([
      [
        { kind: "address_confirmation", result: "sent", reason: null, via: false },
        { kind: "save_the_date", result: "skipped", reason: "account_stopped", via: false },
      ],
      [{ kind: "save_the_date", result: "sent", reason: null, via: false }],
    ]);
    expect(
      calls.flatMap((c) => c.inputs).map((i) => [isKindMail(i) ? "mail" : "ask", i.to]),
    ).toEqual([
      ["ask", "account@example.test"],
      ["mail", "open@example.test"],
    ]);
  });

  it("K14 an address stopped at one seat stops the link that keeps it elsewhere, mails that seat nothing, and tells the hosts of it as before", async () => {
    const world = async (stopped: boolean) => {
      sequence = 0;
      const { db, linked } = await linkedWorld({ linkedAt: LINKED_AT });
      const other = await seat(db, household(db), "account@example.test");
      if (stopped) await stop(db, other, { osnAccountId: null });
      const { calls, layer } = fakeKeyedEmail();
      const seen = await preview(db, layer, request(), after(1));
      const { outcomes } = await send(db, layer, request(), after(1));
      return { db, linked, seen, calls, ofLinked: outcomes.filter((o) => o.guestId === linked) };
    };
    const before = await world(false);
    const { db, linked, seen, calls, ofLinked } = await world(true);
    expect(sentTo(before.calls)).toEqual(["account@example.test", "account@example.test"]);
    expect(calls).toEqual([]);
    expect(accountEmails(db)).toEqual({ [linked]: null });
    expect(db.select().from(guests).where(eq(guests.id, linked)).get()?.email).toBe(
      "seat@example.test",
    );
    expect([before.seen.linkedAccount, seen.linkedAccount]).toEqual([1, 1]);
    expect(seen).toMatchObject({ toSend: 0, noAddress: 1, skipped: { unconfirmed: 0 } });
    expect(ofLinked).toEqual(before.ofLinked);
    expect(ofLinked).toEqual([
      { guestId: linked, kind: "save_the_date", result: "linked_account", reason: null },
    ]);
  });

  it.each([
    ["the one it had", null, null],
    ["another given since", "new@example.test", "mail"],
    ["the one it had, given again since", "seat@example.test", "ask"],
  ])(
    "K15 mails a stopped account's seat at its own address only when that was given after the stop: %s",
    async (_, given, got) => {
      const { db, linked } = await linkedWorld({ linkedAt: LINKED_AT });
      await stop(db, linked);
      if (given !== null) await give(db, linked, given);
      const { calls, layer } = fakeKeyedEmail();
      const mailed = got === "mail" ? 1 : 0;
      expect(await preview(db, layer, request(), after(1))).toMatchObject({
        linkedAccount: 0,
        toSend: mailed,
        skipped: { unconfirmed: 1 - mailed },
      });
      const { outcomes } = await send(db, layer, request(), after(1));
      expect(
        calls.flatMap((c) => c.inputs).map((i) => `${isKindMail(i) ? "mail" : "ask"} ${i.to}`),
      ).toEqual(got === null ? [] : [`${got} ${given}`]);
      expect(outcomes).toEqual([
        {
          guestId: linked,
          kind: "save_the_date",
          ...(mailed === 1
            ? { result: "sent", reason: null }
            : { result: "skipped", reason: "unconfirmed" }),
        },
      ]);
    },
  );

  it("K16 asks a mailbox once, where an account's link and another seat have it", async () => {
    const { db, linked } = await linkedWorld({ linkedAt: LINKED_AT });
    const typed = await seat(db, household(db), "account@example.test");
    const before = new Date(LINKED_AT.getTime() - 1000);
    await suppress(db, "account@example.test", "unsubscribed", null, before);
    const { calls, layer } = fakeKeyedEmail();
    const { outcomes } = await send(db, layer);
    expect(sentTo(calls)).toEqual(["account@example.test"]);
    expect(outcomes).toEqual([
      { guestId: linked, kind: "save_the_date", result: "linked_account", reason: null },
      { guestId: typed, kind: "save_the_date", result: "skipped", reason: "unconfirmed" },
    ]);
  });

  it.each<[string, number, (db: TestDb) => void]>([
    [
      "the address is unsubscribed again",
      0,
      (db) =>
        void db
          .update(emailSuppressions)
          .set({ createdAt: instantOf(NOW) })
          .run(),
    ],
    ["the address is confirmed", 0, (db) => void db.delete(emailSuppressions).run()],
    [
      "the link is stopped",
      0,
      (db) =>
        void db
          .update(guestAccountLinks)
          .set({ mailStoppedAt: instantOf(NOW) })
          .run(),
    ],
    ["the link goes", 0, (db) => void db.delete(guestAccountLinks).run()],
    ["nothing else happens", 1, () => undefined],
  ])("K17 after %s since the send read it, asks the account %d times", async (_, asks, change) => {
    const { db } = await linkedWorld({ linkedAt: LINKED_AT });
    const before = new Date(LINKED_AT.getTime() - 1000);
    await suppress(db, "account@example.test", "unsubscribed", null, before);
    beforeStatement(db, /^insert into "email_confirmation_asks"/i, () => change(db));
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(sentTo(calls)).toHaveLength(asks);
  });

  it.each<[string, number, (db: TestDb, row: { emailHash: string; guestId: string }) => void]>([
    [
      "the address is unsubscribed again",
      0,
      (db) =>
        void db
          .update(emailSuppressions)
          .set({ createdAt: instantOf(NOW) })
          .run(),
    ],
    [
      "its guest removes it and the hosts add it back",
      0,
      (db, row) =>
        void db
          .insert(emailSuppressions)
          .values({
            ...row,
            id: "sup_own",
            weddingId: W,
            reason: "guest_removed_own",
            createdAt: Temporal.Instant.fromEpochMilliseconds(NOW.getTime() - MINUTE_MS),
          })
          .run(),
    ],
    ["nothing else happens", 1, () => undefined],
  ])(
    "K17b after %s since the send read it, asks a seat's own address %d times",
    async (_, asks, change) => {
      const db = freshDb();
      const guestId = await seat(db, household(db), "ada@example.test");
      await unsubscribed(db, "ada@example.test");
      const emailHash = addressKey(await hashGuestEmail(W, "ada@example.test"));
      beforeStatement(db, /^insert into "email_confirmation_asks"/i, () =>
        change(db, { emailHash, guestId }),
      );
      const { calls, layer } = fakeKeyedEmail();
      await send(db, layer);
      expect(sentTo(calls)).toHaveLength(asks);
    },
  );

  it("K11 a withdrawn household's linked seat reads 'linked account' while the link keeps the account's address or a stop from another seat's email took it, and 'withdrawn' once a stop from its account's own email did", async () => {
    const kept = await linkedWorld({}, { withdrawn: true });
    const caught = await linkedWorld(
      { accountEmail: null, mailStoppedAt: NOW },
      { withdrawn: true },
    );
    const stopped = await linkedWorld(
      { accountEmail: null, mailStoppedAt: NOW },
      { withdrawn: true },
    );
    markStoppedByItsAccount(stopped.db, stopped.linked, NOW);
    for (const [{ db, linked }, via] of [
      [kept, true],
      [caught, true],
      [stopped, false],
    ] as const) {
      const { calls, layer } = fakeKeyedEmail();
      expect(await preview(db, layer)).toMatchObject({
        linkedAccount: 0,
        skipped: { withdrawn: 1 },
        noAddress: 0,
      });
      const result = await send(db, layer);
      expect(calls).toEqual([]);
      expect(logFor(db, linked)).toEqual([
        { kind: "save_the_date", result: "skipped", reason: "withdrawn", via },
      ]);
      expect(result.outcomes).toEqual([
        via
          ? { guestId: linked, kind: "save_the_date", result: "linked_account", reason: null }
          : { guestId: linked, kind: "save_the_date", result: "skipped", reason: "withdrawn" },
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

  async function removedWorld(remove: Remove, stopped: boolean) {
    const world = await linkedWorld({ linkedAt: LINKED_AT });
    const shares = await seat(world.db, household(world.db), "seat@example.test");
    if (stopped) await stop(world.db, world.linked);
    await Effect.runPromise(
      remove(world.home, world.linked).pipe(
        Effect.provideService(DbService, world.db),
        Effect.asVoid,
      ),
    );
    expect(world.db.select().from(guestAccountLinks).all()).toEqual([]);
    return { ...world, shares };
  }

  describe.each(removals)("when %s", (_, remove) => {
    it("K13 a stop from the account outlives the link, at its address and the seat's own, for every seat given either", async () => {
      const { db, linked, shares } = await removedWorld(remove, true);
      await give(db, linked, "seat@example.test");
      await give(db, shares, "account@example.test");
      const { calls, layer } = fakeKeyedEmail();
      await send(db, layer, request(), after(1));
      expect(calls.flatMap((c) => c.inputs).map((i) => [i.to, isConfirmation(i)])).toEqual([
        ["seat@example.test", true],
        ["account@example.test", true],
      ]);
    });

    it("K13b a link nobody stopped leaves no stop behind", async () => {
      const { db, linked } = await removedWorld(remove, false);
      expect(db.select().from(emailSuppressions).all()).toEqual([]);
      const { calls, layer } = fakeKeyedEmail();
      await send(db, layer);
      expect(logFor(db, linked)[0]).toMatchObject({ result: "sent", via: false });
      expect(sentTo(calls)).toEqual(["seat@example.test", "seat@example.test"]);
    });
  });

  it("K12 neither a sign-in nor linking again restarts a stopped account's mail: linking again asks, and the mailbox's answer does", async () => {
    const { db, home, linked } = await linkedWorld({ linkedAt: LINKED_AT });
    await asked(db, "account@example.test", 3, new Date(NOW.getTime() - 8 * DAY_MS));
    await stop(db, linked);
    const signIn = async () => {
      const { token } = await run(
        db,
        organiserSessionService.create(
          {
            osnProfileId: "usr_ada",
            osnSub: "pw_ada",
            email: "Account@example.test",
            handle: null,
            displayName: null,
            avatarUrl: null,
          },
          Temporal.Now.instant(),
        ),
      );
      return run(db, organiserSessionService.validate(token));
    };
    const session = await signIn();
    expect(accountEmails(db)).toEqual({ [linked]: null });
    const seatLink = { familyId: home, guestId: linked, osnAccountId: "acc_ada" };
    await run(db, accountLinkService.unlink(seatLink));
    await run(
      db,
      accountLinkService.link({
        ...seatLink,
        osnProfileId: "usr_ada",
        emailNoticeVersion: ACCOUNT_EMAIL_NOTICE.version,
        signIn: session,
        confirmed: true,
      }),
    );
    await signIn();
    expect(accountEmails(db)).toEqual({ [linked]: "account@example.test" });

    const first = fakeKeyedEmail();
    await send(db, first.layer, request(), after(1));
    const inputs = first.calls.flatMap((c) => c.inputs);
    expect(inputs.map((i) => [i.to, isConfirmation(i)])).toEqual([["account@example.test", true]]);
    expect(await askRow(db, "account@example.test")).toMatchObject({ requests: 1 });

    const { confirmUrl } = inputs[0]!.data as { confirmUrl: string };
    const token = new URL(confirmUrl).searchParams.get("t")!;
    const target = await openGuestLink((await LINKS.keys()).confirm, token);
    expect(await run(db, guestCommsService.confirm(target!))).toBe("confirmed");
    const second = fakeKeyedEmail();
    await send(db, second.layer, request(), after(2));
    expect(second.calls.flatMap((c) => c.inputs).map((i) => [i.to, isKindMail(i)])).toEqual([
      ["account@example.test", true],
    ]);
  });
});

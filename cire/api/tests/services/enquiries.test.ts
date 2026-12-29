import { afterEach, describe, expect, it, setSystemTime } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  budgetItems,
  directoryVendors,
  vendorEnquiries,
  vendorEnquirySends,
  vendors,
  weddingHosts,
  weddings,
} from "@cire/db";
import type { SendEmailInput } from "@shared/email";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Cause, Effect, Exit, Fiber, Option } from "effect";
import { TestClock } from "effect/testing";

import { DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import {
  decodeEnquiryCursor,
  type EnquiryCursor,
  type EnquiryPageRequest,
} from "../../src/lib/enquiry-page";
import { CIRE_METRICS, type EnquiryRouting, type EnquiryRoutingAt } from "../../src/metrics";
import { DELETED_PROFILE } from "../../src/services/account-erasure";
import { type BillingBinding, createBillingClient } from "../../src/services/billing";
import { claimReviewService } from "../../src/services/claim-review";
import type { DirectoryVendorRow } from "../../src/services/directory";
import {
  coupleEmails,
  CoupleEmailMissing,
  CoupleEmailUnavailable,
  createEnquiryService,
  EnquiryAwaitingVendor,
  EnquiryNoReplyAddress,
  type EnquiryRow,
  type EmailOutcome,
  flushBufferedEnquiry,
  listingEnquiriesQuery,
  MAX_INBOX_LISTINGS,
  QuoteCurrencyChanged,
  type VendorInboxArm,
  weddingEnquiriesQuery,
  ZapUnavailable,
} from "../../src/services/enquiries";
import type { EnquiryRefused } from "../../src/services/enquiry-limit";
import {
  cacheProfileDisplayResolver,
  type OsnOrganiserEmailLookup,
  type OsnProfileDisplayResolver,
} from "../../src/services/osn-bridge";
import { ZapCallFailed, type ZapChatClient, ZapChatRejected } from "../../src/services/zap-bridge";
import { beforeStatement, failStatements, recordStatements } from "../test-helpers";
import { type BillingBindingCall, fakeBillingBinding } from "../test-helpers/billing-binding";
import { captureLogs } from "../test-helpers/capture-logs";
import { fakeZapChats } from "../test-helpers/fake-zap";
import { counterValue } from "../test-helpers/metrics-harness";
import { everyoneHasAProfile } from "../test-helpers/profiles";
import { insertWedding } from "../test-helpers/wedding";

const CLAIMED_VENDOR_ID = "dv_claimed";
const UNCLAIMED_VENDOR_ID = "dv_unclaimed";
const VENDOR_PROFILE_ID = "usr_vendor";
const CLAIMED_ORG = "org_claimed";
const ORGANISER_PROFILE_ID = "usr_organiser";

function db0(): TestDb {
  const db = createDb(":memory:");
  seedDb(db);
  const now = Temporal.Now.instant();
  db.insert(weddingHosts)
    .values({
      id: "whost_organiser",
      weddingId: BOOTSTRAP_WEDDING_ID,
      osnProfileId: ORGANISER_PROFILE_ID,
      addedByOsnProfileId: ORGANISER_PROFILE_ID,
      role: "editor",
      createdAt: now,
    })
    .run();
  db.insert(directoryVendors)
    .values({
      id: CLAIMED_VENDOR_ID,
      name: "Bloom & Co",
      email: "claimed@vendor.test",
      phone: "0400000001",
      ownerOrgId: CLAIMED_ORG,
      claimedByProfileId: VENDOR_PROFILE_ID,
      leadForwardEmail: null,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(directoryVendors)
    .values({
      id: UNCLAIMED_VENDOR_ID,
      name: "Wildflower Studio",
      email: "unclaimed@vendor.test",
      phone: "0400000002",
      claimedByProfileId: null,
      leadForwardEmail: "leads@wildflower.test",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  return db;
}

const run = <A, E>(db: TestDb, eff: Effect.Effect<A, E, DbService>) =>
  Effect.runPromiseExit(eff.pipe(Effect.provideService(DbService, db)));

function fakeEmail(refuses = false) {
  const sent: SendEmailInput[] = [];
  const refused: SendEmailInput[] = [];
  const sendEmail = (msg: SendEmailInput): Effect.Effect<EmailOutcome> =>
    Effect.sync(() => {
      (refuses ? refused : sent).push(msg);
      return refuses ? "refused" : "taken";
    });
  return { sendEmail, sent, refused };
}

const LINKS = {
  vendorPortalOrigin: "https://vendor.cireweddings.test",
  organiserOrigin: "https://host.cireweddings.test/",
};
const VENDOR_LINK = "https://vendor.cireweddings.test/#/enquiries";
const COUPLE_LINK = `https://host.cireweddings.test/#/w/${BOOTSTRAP_WEDDING_ID}/vendors/enquiries`;

const LISTING_BY_VENDOR_ID: Record<string, DirectoryVendorRow> = {
  [CLAIMED_VENDOR_ID]: {
    id: CLAIMED_VENDOR_ID,
    ownerOrgId: CLAIMED_ORG,
    reviewOrgId: null,
    email: "claimed@vendor.test",
    name: "Bloom & Co",
    phone: "0400000001",
    claimedByProfileId: VENDOR_PROFILE_ID,
    leadForwardEmail: null,
    listed: "live",
  },
  [UNCLAIMED_VENDOR_ID]: {
    id: UNCLAIMED_VENDOR_ID,
    ownerOrgId: null,
    reviewOrgId: null,
    email: "unclaimed@vendor.test",
    name: "Wildflower Studio",
    phone: "0400000002",
    claimedByProfileId: null,
    leadForwardEmail: "leads@wildflower.test",
    listed: "live",
  },
};

const openInput = (
  over: Partial<Parameters<ReturnType<typeof createEnquiryService>["open"]>[0]> = {},
) => {
  const directoryVendorId = over.directoryVendorId ?? CLAIMED_VENDOR_ID;
  return {
    weddingId: BOOTSTRAP_WEDDING_ID,
    weddingName: "Alex & Sam",
    directoryVendorId,
    category: "florist",
    message: "Are you free on our date?",
    createdBy: ORGANISER_PROFILE_ID,
    listing: LISTING_BY_VENDOR_ID[directoryVendorId] ?? null,
    claimLink: Effect.succeed("https://claim.test/abc"),
    repliesByEmailShown: true,
    ...over,
  };
};

function readEnquiry(db: TestDb, id: string): EnquiryRow {
  const row = db.select().from(vendorEnquiries).where(eq(vendorEnquiries.id, id)).get();
  if (!row) throw new Error(`enquiry ${id} not found`);
  return row as unknown as EnquiryRow;
}

const asBuffered = (db: TestDb, id: string) =>
  Object.assign(readEnquiry(db, id), { weddingName: "Alex & Sam", willEmail: false });

const FIRST_PAGE: EnquiryPageRequest = { limit: 50, after: null };

const at = (s: number) => Temporal.Instant.fromEpochMilliseconds(s * 1000);

const inboxService = () =>
  createEnquiryService({ zap: null, sendEmail: fakeEmail().sendEmail, ...LINKS });

function seedCoupleEnquiry(db: TestDb, id: string, lastMessageAt: Temporal.Instant): void {
  const now = Temporal.Now.instant();
  const vendorId = `ven_${id}`;
  db.insert(vendors)
    .values({
      id: vendorId,
      weddingId: BOOTSTRAP_WEDDING_ID,
      directoryVendorId: `dv_${id}`,
      name: `Vendor ${id}`,
      category: "florist",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(vendorEnquiries)
    .values({
      id,
      weddingId: BOOTSTRAP_WEDDING_ID,
      directoryVendorId: `dv_${id}`,
      vendorId,
      status: "open",
      createdBy: ORGANISER_PROFILE_ID,
      lastMessageAt: lastMessageAt,
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

function inboxDb(): TestDb {
  return createDb(":memory:");
}

function seedListing(db: TestDb, id: string, ownerOrgId: string): void {
  const now = Temporal.Now.instant();
  db.insert(directoryVendors)
    .values({
      id,
      ownerOrgId,
      name: `Listing ${id}`,
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

function seedVendorEnquiry(
  db: TestDb,
  e: { id: string; listing: string; wedding: string; s: number },
): void {
  const now = Temporal.Now.instant();
  if (!db.select().from(weddings).where(eq(weddings.id, e.wedding)).get()) {
    insertWedding(db, {
      id: e.wedding,
      slug: e.wedding,
      displayName: `Wedding ${e.wedding}`,
      owners: [ORGANISER_PROFILE_ID],
    });
  }
  const vendorId = `ven_${e.id}`;
  db.insert(vendors)
    .values({
      id: vendorId,
      weddingId: e.wedding,
      directoryVendorId: e.listing,
      name: `CRM ${e.wedding}`,
      category: "photography",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(vendorEnquiries)
    .values({
      id: e.id,
      weddingId: e.wedding,
      directoryVendorId: e.listing,
      vendorId,
      status: "open",
      createdBy: ORGANISER_PROFILE_ID,
      lastMessageAt: at(e.s),
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

async function inbox(db: TestDb, orgIds: string[], page: EnquiryPageRequest) {
  const res = await run(db, inboxService().vendorInbox(orgIds, page));
  if (!Exit.isSuccess(res)) throw new Error("vendorInbox failed");
  return res.value;
}

async function walk(
  read: (
    after: EnquiryCursor | null,
  ) => Promise<{ enquiries: { id: string }[]; nextCursor: string | null }>,
): Promise<{ ids: string[]; pages: number }> {
  const ids: string[] = [];
  let after: EnquiryCursor | null = null;
  let pages = 0;
  for (;;) {
    // eslint-disable-next-line no-await-in-loop
    const page = await read(after);
    pages++;
    ids.push(...page.enquiries.map((e) => e.id));
    if (page.nextCursor === null) return { ids, pages };
    after = decodeEnquiryCursor(page.nextCursor);
    if (after === null) throw new Error(`unreadable cursor ${page.nextCursor}`);
    if (pages > 50) throw new Error("walk did not end");
  }
}

function planOf(db: TestDb, query: { toSQL(): { sql: string; params: unknown[] } }): string {
  const { sql, params } = query.toSQL();
  return (
    db.$client.query(`EXPLAIN QUERY PLAN ${sql}`).all(...(params as never[])) as Array<{
      detail: string;
    }>
  )
    .map((r) => r.detail)
    .join("\n");
}

describe("enquiryService.open", () => {
  it("on an owned listing provisions a chat, sends the first message, emails the vendor", async () => {
    const db = db0();
    const zap = fakeZapChats();
    const email = fakeEmail();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: email.sendEmail,
      ...LINKS,
    });

    const res = await run(db, svc.open(openInput()));
    if (!Exit.isSuccess(res)) throw new Error("open failed");

    expect(zap.provisions).toHaveLength(1);
    expect(zap.provisions[0]!.memberProfileIds).toEqual([ORGANISER_PROFILE_ID]);
    expect(zap.provisions[0]!.createdByProfileId).toBe(ORGANISER_PROFILE_ID);
    expect(zap.posted).toHaveLength(1);
    expect(zap.posted[0]!.body).toBe("Are you free on our date?");

    const enq = readEnquiry(db, res.value.id);
    expect(enq.zapChatId).toBe("chat_1");
    expect(enq.pendingBody).toBeNull();
    expect(enq.status).toBe("open");

    const ven = db
      .select()
      .from(vendors)
      .where(eq(vendors.directoryVendorId, CLAIMED_VENDOR_ID))
      .get();
    expect(ven).toBeTruthy();
    expect(ven!.directoryVendorId).toBe(CLAIMED_VENDOR_ID);
    expect(enq.vendorId).toBe(ven!.id);

    expect(email.sent).toHaveLength(1);
    expect(email.sent[0]!.template).toBe("enquiry-new");
    expect(email.sent[0]!.to).toBe("claimed@vendor.test");
    const data = email.sent[0]!.data as { unclaimed: boolean };
    expect(data.unclaimed).toBe(false);
  });

  it("on a listing nobody owns buffers pendingBody, leaves zapChatId null, emails with claim CTA", async () => {
    const db = db0();
    const zap = fakeZapChats();
    const email = fakeEmail();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: email.sendEmail,
      ...LINKS,
    });

    const res = await run(db, svc.open(openInput({ directoryVendorId: UNCLAIMED_VENDOR_ID })));
    if (!Exit.isSuccess(res)) throw new Error("open failed");

    expect(zap.provisions).toHaveLength(0);
    expect(zap.posted).toHaveLength(0);

    const enq = readEnquiry(db, res.value.id);
    expect(enq.zapChatId).toBeNull();
    expect(enq.pendingBody).toBe("Are you free on our date?");

    const news = email.sent.filter((m) => m.template === "enquiry-new");
    expect(news.length).toBeGreaterThanOrEqual(1);
    const primary = news.find((m) => m.to === "unclaimed@vendor.test")!;
    expect(primary).toBeTruthy();
    const data = primary.data as { unclaimed: boolean; claimUrl?: string };
    expect(data.unclaimed).toBe(true);
    expect(data.claimUrl).toBe("https://claim.test/abc");
    expect(email.sent.map((m) => m.to)).toEqual(["unclaimed@vendor.test"]);
  });

  it.each([
    [
      "to its own address when it has both",
      "own@vendor.test",
      "leads@vendor.test",
      "own@vendor.test",
    ],
    ["to its lead address when it has no other", null, "leads@vendor.test", "leads@vendor.test"],
    ["to its lead address when its own is blank", "", "leads@vendor.test", "leads@vendor.test"],
  ])("sends a listing nobody owns one email, %s", async (_, email, leadForwardEmail, expected) => {
    const { sendEmail, sent } = fakeEmail();
    const svc = createEnquiryService({ zap: null, sendEmail, ...LINKS });
    const listing = { ...LISTING_BY_VENDOR_ID[UNCLAIMED_VENDOR_ID]!, email, leadForwardEmail };
    const res = await run(
      db0(),
      svc.open(openInput({ directoryVendorId: UNCLAIMED_VENDOR_ID, listing })),
    );
    expect(Exit.isSuccess(res)).toBe(true);
    expect(sent.map((m) => m.to)).toEqual([expected]);
  });

  it.each([CLAIMED_VENDOR_ID, UNCLAIMED_VENDOR_ID])(
    "answers once 5 seconds have passed for the email to %s, and names the enquiry in one line",
    async (directoryVendorId) => {
      const db = db0();
      const started = Promise.withResolvers<void>();
      let sending = 0;
      const svc = createEnquiryService({
        zap: fakeZapChats().client,
        sendEmail: () => {
          sending += 1;
          started.resolve();
          return Effect.never;
        },
        ...LINKS,
      });
      let settledEarly: boolean | undefined;
      let id = "";
      const logs = await captureLogs(async () => {
        id = await Effect.runPromise(
          Effect.gen(function* () {
            const fiber = yield* Effect.forkChild(svc.open(openInput({ directoryVendorId })));
            yield* Effect.promise(() => started.promise);
            yield* TestClock.adjust("4999 millis");
            settledEarly = fiber.pollUnsafe() !== undefined;
            yield* TestClock.adjust("1 millis");
            return (yield* Fiber.join(fiber)).id;
          }).pipe(Effect.provideService(DbService, db), Effect.provide(TestClock.layer())),
        );
      });
      expect(settledEarly).toBe(false);
      expect(sending).toBe(1);
      expect(errorLines(logs).filter((line) => line.includes(id))).toHaveLength(1);
    },
  );

  it("reads the wedding's enquiry only when its caller has not", async () => {
    const statementsOf = async (over: Parameters<typeof openInput>[0]) => {
      const db = db0();
      const statements = recordStatements(db);
      const svc = createEnquiryService({
        zap: fakeZapChats().client,
        sendEmail: fakeEmail().sendEmail,
        ...LINKS,
      });
      expect(Exit.isSuccess(await run(db, svc.open(openInput(over))))).toBe(true);
      return statements.length;
    };
    expect(await statementsOf({ stored: null })).toBe((await statementsOf({})) - 1);
  });
});

describe("enquiryService.reply", () => {
  it("on an unprovisioned enquiry fails EnquiryAwaitingVendor", async () => {
    const db = db0();
    const zap = fakeZapChats();
    const email = fakeEmail();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: email.sendEmail,
      ...LINKS,
    });
    const opened = await run(db, svc.open(openInput({ directoryVendorId: UNCLAIMED_VENDOR_ID })));
    if (!Exit.isSuccess(opened)) throw new Error("open failed");
    const enq = readEnquiry(db, opened.value.id);

    const res = await run(
      db,
      svc.reply({
        enquiry: enq,
        side: "couple",
        senderProfileId: ORGANISER_PROFILE_ID,
        senderName: "Alex",
        recipientEmail: "unclaimed@vendor.test",
        recipientName: "Wildflower Studio",
        message: "ping",
      }),
    );
    expect(Exit.isFailure(res)).toBe(true);
    if (Exit.isFailure(res)) {
      expect(
        Option.getOrUndefined(Cause.findErrorOption(res.cause)) instanceof EnquiryAwaitingVendor,
      ).toBe(true);
    }
  });

  it("on a provisioned enquiry sends to zap + emails the other party", async () => {
    const db = db0();
    const zap = fakeZapChats();
    const email = fakeEmail();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: email.sendEmail,
      ...LINKS,
    });
    const opened = await run(db, svc.open(openInput()));
    if (!Exit.isSuccess(opened)) throw new Error("open failed");
    const enq = readEnquiry(db, opened.value.id);

    const before = zap.posted.length;
    const emailBefore = email.sent.length;
    const res = await run(
      db,
      svc.reply({
        enquiry: enq,
        side: "vendor",
        senderProfileId: VENDOR_PROFILE_ID,
        senderName: "Bloom & Co",
        recipientEmail: "couple@wedding.test",
        recipientName: "Alex",
        message: "Yes we are free!",
      }),
    );
    if (!Exit.isSuccess(res)) throw new Error("reply failed");

    expect(zap.posted.length).toBe(before + 1);
    expect(zap.posted.at(-1)!.body).toBe("Yes we are free!");
    expect(res.value.body).toBe("Yes we are free!");

    const replyEmails = email.sent.slice(emailBefore).filter((m) => m.template === "enquiry-reply");
    expect(replyEmails).toHaveLength(1);
    expect(replyEmails[0]!.to).toBe("couple@wedding.test");
  });
});

describe("enquiryService.getMessages", () => {
  it("returns the zap messages when provisioned", async () => {
    const db = db0();
    const zap = fakeZapChats();
    const email = fakeEmail();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: email.sendEmail,
      ...LINKS,
    });
    const opened = await run(db, svc.open(openInput()));
    if (!Exit.isSuccess(opened)) throw new Error("open failed");
    const enq = readEnquiry(db, opened.value.id);

    const res = await run(db, svc.getMessages(enq, ORGANISER_PROFILE_ID));
    if (!Exit.isSuccess(res)) throw new Error("getMessages failed");
    expect(res.value.ended).toBe(false);
    expect(res.value.messages).toHaveLength(1);
    expect(res.value.messages[0]!.body).toBe("Are you free on our date?");
    expect(res.value.messages[0]!.id).not.toBe("pending");

    expect(zap.listed).toEqual([{ chatId: enq.zapChatId!, limit: 50 }]);
  });
});

describe("enquiryService.quote", () => {
  it("sets vendor_enquiries.quotedMinor AND vendors.quotedMinor, status 'quoted', emails couple", async () => {
    const db = db0();
    const zap = fakeZapChats();
    const email = fakeEmail();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: email.sendEmail,
      ...LINKS,
    });
    const opened = await run(db, svc.open(openInput()));
    if (!Exit.isSuccess(opened)) throw new Error("open failed");
    const enq = readEnquiry(db, opened.value.id);

    const res = await run(
      db,
      svc.quote({
        enquiry: enq,
        senderProfileId: VENDOR_PROFILE_ID,
        amountMinor: 250000,
        seenMinor: null,
        note: "Includes setup",
        coupleEmail: "couple@wedding.test",
        vendorName: "Bloom & Co",
        currency: "AUD",
      }),
    );
    if (!Exit.isSuccess(res)) throw new Error("quote failed");

    const updated = readEnquiry(db, enq.id);
    expect(updated.quotedMinor).toBe(250000);
    expect(updated.status).toBe("quoted");

    const ven = db.select().from(vendors).where(eq(vendors.id, enq.vendorId)).get();
    expect(ven!.quotedMinor).toBe(250000);

    const quoteEmails = email.sent.filter((m) => m.template === "enquiry-quote");
    expect(quoteEmails).toHaveLength(1);
    expect(quoteEmails[0]!.to).toBe("couple@wedding.test");
  });

  it("fails EnquiryAwaitingVendor when the enquiry is unprovisioned", async () => {
    const db = db0();
    const zap = fakeZapChats();
    const email = fakeEmail();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: email.sendEmail,
      ...LINKS,
    });
    const opened = await run(db, svc.open(openInput({ directoryVendorId: UNCLAIMED_VENDOR_ID })));
    if (!Exit.isSuccess(opened)) throw new Error("open failed");
    const enq = readEnquiry(db, opened.value.id);

    const res = await run(
      db,
      svc.quote({
        enquiry: enq,
        senderProfileId: VENDOR_PROFILE_ID,
        amountMinor: 100,
        seenMinor: null,
        coupleEmail: "couple@wedding.test",
        vendorName: "Wildflower Studio",
        currency: "AUD",
      }),
    );
    expect(Exit.isFailure(res)).toBe(true);
    if (Exit.isFailure(res)) {
      expect(
        Option.getOrUndefined(Cause.findErrorOption(res.cause)) instanceof EnquiryAwaitingVendor,
      ).toBe(true);
    }
  });
});

const setWeddingCurrency = (db: TestDb, currency: string) =>
  db.update(weddings).set({ currency }).where(eq(weddings.id, BOOTSTRAP_WEDDING_ID)).run();

describe("enquiryService.quote stores nothing it cannot be sure of", () => {
  async function openedEnquiry() {
    const db = db0();
    const zap = fakeZapChats();
    const email = fakeEmail();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: email.sendEmail,
      ...LINKS,
    });
    const opened = await run(db, svc.open(openInput()));
    if (!Exit.isSuccess(opened)) throw new Error("open failed");
    const enquiry = readEnquiry(db, opened.value.id);
    const quote = () =>
      run(
        db,
        svc.quote({
          enquiry,
          senderProfileId: VENDOR_PROFILE_ID,
          amountMinor: 50_000,
          seenMinor: null,
          coupleEmail: "couple@wedding.test",
          vendorName: "Bloom & Co",
          currency: "AUD",
        }),
      );
    const crmQuote = () =>
      db.select().from(vendors).where(eq(vendors.id, enquiry.vendorId)).get()!.quotedMinor;
    const said = () => ({
      chat: zap.posted.filter((c) => c.body.startsWith("Quote:")).length,
      email: email.sent.filter((m) => m.template === "enquiry-quote").length,
    });
    return { db, enquiry, quote, crmQuote, said };
  }

  it("refuses a quote in a currency the wedding no longer uses, and answers the one it does", async () => {
    const { db, enquiry, quote, crmQuote, said } = await openedEnquiry();
    setWeddingCurrency(db, "JPY");

    const res = await quote();
    if (!Exit.isFailure(res)) throw new Error("quote was stored");
    const refused = Option.getOrUndefined(Cause.findErrorOption(res.cause));
    expect(refused).toBeInstanceOf(QuoteCurrencyChanged);
    expect((refused as QuoteCurrencyChanged).currency).toBe("JPY");

    const after = readEnquiry(db, enquiry.id);
    expect([after.quotedMinor, after.status, after.updatedAt]).toEqual([
      null,
      "open",
      enquiry.updatedAt,
    ]);
    expect(crmQuote()).toBeNull();
    expect(said()).toEqual({ chat: 0, email: 0 });
  });

  it("answers not found, and leaves the couple's vendor alone, once the enquiry is gone", async () => {
    const { db, enquiry, quote, crmQuote, said } = await openedEnquiry();
    db.delete(vendorEnquiries).where(eq(vendorEnquiries.id, enquiry.id)).run();

    const res = await quote();
    if (!Exit.isFailure(res)) throw new Error("quote was stored");
    expect(Option.getOrUndefined(Cause.findErrorOption(res.cause))).toMatchObject({
      _tag: "EnquiryNotFound",
    });
    expect(crmQuote()).toBeNull();
    expect(said()).toEqual({ chat: 0, email: 0 });
  });

  it.each([
    [
      "the wedding was deleted",
      (db: TestDb) =>
        db
          .update(weddings)
          .set({ deletedAt: Temporal.Now.instant() })
          .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
          .run(),
    ],
    [
      "the enquiry was closed",
      (db: TestDb) => db.update(vendorEnquiries).set({ status: "closed" }).run(),
    ],
  ])("answers not found once %s after the enquiry was read", async (_, change) => {
    const { db, enquiry, quote, crmQuote, said } = await openedEnquiry();
    change(db);
    const before = said();
    const res = await quote();
    if (!Exit.isFailure(res)) throw new Error("quote was stored");
    expect(Cause.squash(res.cause)).toMatchObject({ _tag: "EnquiryNotFound" });
    const [after] = db
      .select()
      .from(vendorEnquiries)
      .where(eq(vendorEnquiries.id, enquiry.id))
      .all();
    expect(after!.quotedMinor).toBeNull();
    expect(crmQuote()).toBeNull();
    expect(said()).toEqual(before);
  });
});

const intl = (major: number, currency: string): string =>
  new Intl.NumberFormat(undefined, { style: "currency", currency }).format(major);

describe("enquiryService.quote prints the amount in the wedding currency's own minor unit", () => {
  it.each([
    { currency: "JPY", amountMinor: 50_000, major: 50_000, note: null },
    { currency: "KWD", amountMinor: 1500, major: 1.5, note: null },
    { currency: "AUD", amountMinor: 250_000, major: 2500, note: "Includes setup" },
  ])(
    "$currency: $amountMinor minor units in the chat message and the email",
    async ({ currency, amountMinor, major, note }) => {
      const db = db0();
      const zap = fakeZapChats();
      const email = fakeEmail();
      const svc = createEnquiryService({
        zap: zap.client,
        sendEmail: email.sendEmail,
        ...LINKS,
      });
      setWeddingCurrency(db, currency);
      const opened = await run(db, svc.open(openInput()));
      if (!Exit.isSuccess(opened)) throw new Error("open failed");

      const res = await run(
        db,
        svc.quote({
          enquiry: readEnquiry(db, opened.value.id),
          senderProfileId: VENDOR_PROFILE_ID,
          amountMinor,
          seenMinor: null,
          coupleEmail: "couple@wedding.test",
          vendorName: "Bloom & Co",
          currency,
          ...(note !== null && { note }),
        }),
      );
      if (!Exit.isSuccess(res)) throw new Error("quote failed");

      const amount = intl(major, currency);
      const quoteMessages = zap.posted.filter((c) => c.body.startsWith("Quote:"));
      expect(quoteMessages.map((c) => c.body)).toEqual([
        note === null ? `Quote: ${amount}` : `Quote: ${amount}\n${note}`,
      ]);

      const quoteEmails = email.sent.filter((m) => m.template === "enquiry-quote");
      expect(quoteEmails).toHaveLength(1);
      const { amountFormatted } = quoteEmails[0]!.data as { amountFormatted: string };
      expect(amountFormatted).toBe(amount);
    },
  );
});

describe("enquiryService.addToBudget", () => {
  it("inserts a budget_items row with quotedMinor from the enquiry", async () => {
    const db = db0();
    const zap = fakeZapChats();
    const email = fakeEmail();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: email.sendEmail,
      ...LINKS,
    });
    const opened = await run(db, svc.open(openInput()));
    if (!Exit.isSuccess(opened)) throw new Error("open failed");
    await run(
      db,
      svc.quote({
        enquiry: readEnquiry(db, opened.value.id),
        senderProfileId: VENDOR_PROFILE_ID,
        amountMinor: 250000,
        seenMinor: null,
        coupleEmail: "couple@wedding.test",
        vendorName: "Bloom & Co",
        currency: "AUD",
      }),
    );
    const enq = readEnquiry(db, opened.value.id);

    db.update(vendors)
      .set({ name: "Bloom & Co", category: "florals", quotedMinor: 999 })
      .where(eq(vendors.id, enq.vendorId))
      .run();

    const res = await run(db, svc.addToBudget({ enquiry: enq }));
    if (!Exit.isSuccess(res)) throw new Error("addToBudget failed");

    expect(res.value.created).toBe(true);
    const item = db.select().from(budgetItems).where(eq(budgetItems.id, res.value.item.id)).get();
    expect(item).toBeTruthy();
    expect(item!.name).toBe("Bloom & Co");
    expect(item!.category).toBe("florals");
    expect(item!.quotedMinor).toBe(250000);
    expect(item!.estimateMinor).toBeNull();
    expect(item!.vendorId).toBe(enq.vendorId);
  });

  it("makes a line with no quote from an enquiry with none, whatever the vendor's own is", async () => {
    const db = db0();
    const svc = createEnquiryService({
      zap: fakeZapChats().client,
      sendEmail: fakeEmail().sendEmail,
      ...LINKS,
    });
    const opened = await run(db, svc.open(openInput()));
    if (!Exit.isSuccess(opened)) throw new Error("open failed");
    const enq = readEnquiry(db, opened.value.id);
    db.update(vendors).set({ quotedMinor: 999 }).where(eq(vendors.id, enq.vendorId)).run();

    const res = await run(db, svc.addToBudget({ enquiry: enq }));
    if (!Exit.isSuccess(res)) throw new Error("addToBudget failed");

    expect(enq.quotedMinor).toBeNull();
    expect(res.value.item).toMatchObject({ vendorId: enq.vendorId, quotedMinor: null });
  });
});

describe("flushBufferedEnquiry", () => {
  it("leaves the enquiry buffered when provisioning fails", async () => {
    const db = db0();
    const zap = fakeZapChats();
    const email = fakeEmail();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: email.sendEmail,
      ...LINKS,
    });
    const opened = await run(db, svc.open(openInput({ directoryVendorId: UNCLAIMED_VENDOR_ID })));
    if (!Exit.isSuccess(opened)) throw new Error("open failed");
    const failing: ZapChatClient = {
      ...zap.client,
      provisionC2bChat: async () => {
        throw new Error("zap down");
      },
    };
    const res = await run(db, flushBufferedEnquiry(failing, asBuffered(db, opened.value.id)));
    expect(Exit.isSuccess(res) ? res.value : res).toBeNull();
    expect(readEnquiry(db, opened.value.id).pendingBody).toBe("Are you free on our date?");
    expect(zap.posted).toHaveLength(0);
  });

  it("does not provision for an enquiry with nothing buffered", async () => {
    const db = db0();
    const zap = fakeZapChats();
    const res = await run(
      db,
      flushBufferedEnquiry(zap.client, {
        id: "enq_x",
        createdBy: "usr_x",
        pendingBody: null,
        handoffChatId: null,
        handoffUntil: null,
        weddingName: "Alex & Sam",
        willEmail: false,
      }),
    );
    expect(Exit.isSuccess(res) ? res.value : res).toBeNull();
    expect(zap.provisions).toHaveLength(0);
  });

  it("does nothing for an enquiry already handed over", async () => {
    const db = db0();
    const zap = fakeZapChats();
    const email = fakeEmail();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: email.sendEmail,
      ...LINKS,
    });
    const opened = await run(db, svc.open(openInput({ directoryVendorId: UNCLAIMED_VENDOR_ID })));
    if (!Exit.isSuccess(opened)) throw new Error("open failed");
    const stale = asBuffered(db, opened.value.id);
    await run(db, flushBufferedEnquiry(zap.client, stale));

    const second = await run(db, flushBufferedEnquiry(zap.client, stale));
    expect(Exit.isSuccess(second) ? second.value : second).toBeNull();
    const after = readEnquiry(db, opened.value.id);
    expect(after.zapChatId).toBe("chat_1");
    expect(after.handoffChatId).toBeNull();
  });

  it("drops a reused chat zap refuses for good, so the next attempt provisions afresh", async () => {
    const db = db0();
    const zap = fakeZapChats();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: fakeEmail().sendEmail,
      ...LINKS,
    });
    const opened = await run(db, svc.open(openInput({ directoryVendorId: UNCLAIMED_VENDOR_ID })));
    if (!Exit.isSuccess(opened)) throw new Error("open failed");
    db.update(vendorEnquiries)
      .set({ handoffChatId: "chat_gone" })
      .where(eq(vendorEnquiries.id, opened.value.id))
      .run();
    const lost: ZapChatClient = {
      ...zap.client,
      listC2bMessages: async () => {
        throw new ZapChatRejected(404, "zap-api GET returned 404");
      },
    };

    await run(db, flushBufferedEnquiry(lost, asBuffered(db, opened.value.id)));
    expect(readEnquiry(db, opened.value.id).handoffChatId).toBeNull();

    const res = await run(db, flushBufferedEnquiry(zap.client, asBuffered(db, opened.value.id)));
    expect(Exit.isSuccess(res) && res.value).toMatchObject({ chatId: "chat_1" });
    expect(readEnquiry(db, opened.value.id).zapChatId).toBe("chat_1");
  });

  it("keeps a reused chat through a transient failure", async () => {
    const db = db0();
    const zap = fakeZapChats();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: fakeEmail().sendEmail,
      ...LINKS,
    });
    const opened = await run(db, svc.open(openInput({ directoryVendorId: UNCLAIMED_VENDOR_ID })));
    if (!Exit.isSuccess(opened)) throw new Error("open failed");
    db.update(vendorEnquiries)
      .set({ handoffChatId: "chat_kept" })
      .where(eq(vendorEnquiries.id, opened.value.id))
      .run();
    const flaky: ZapChatClient = {
      ...zap.client,
      listC2bMessages: async () => {
        throw new Error("zap-api GET returned 503");
      },
    };
    await run(db, flushBufferedEnquiry(flaky, asBuffered(db, opened.value.id)));
    expect(readEnquiry(db, opened.value.id).handoffChatId).toBe("chat_kept");
  });

  it.each([
    { fails: "a transient failure", error: () => new Error("connection reset") },
    { fails: "a refused chat", error: () => new ZapChatRejected(404, "gone") },
  ])(
    "leaves the claim and chat of the writer that took over when $fails comes after its own claim ran out",
    async ({ error }) => {
      const db = db0();
      const zap = fakeZapChats();
      const svc = createEnquiryService({
        zap: zap.client,
        sendEmail: fakeEmail().sendEmail,
        ...LINKS,
      });
      const opened = await run(db, svc.open(openInput({ directoryVendorId: UNCLAIMED_VENDOR_ID })));
      if (!Exit.isSuccess(opened)) throw new Error("open failed");
      const id = opened.value.id;
      const claimedUntil = (until: Temporal.Instant, handoffChatId: string | null) =>
        db
          .update(vendorEnquiries)
          .set({ handoffUntil: until, handoffChatId })
          .where(eq(vendorEnquiries.id, id))
          .run();
      claimedUntil(at(1_000), null);
      const late: ZapChatClient = {
        ...zap.client,
        sendC2bMessage: async () => {
          claimedUntil(at(2_000), "chat_second");
          throw error();
        },
      };

      const res = await run(db, flushBufferedEnquiry(late, asBuffered(db, id)));
      expect(Exit.isSuccess(res) ? res.value : res).toBeNull();
      const after = readEnquiry(db, id);
      expect(after.handoffChatId).toBe("chat_second");
      expect(after.handoffUntil).toEqual(at(2_000));
    },
  );

  it("does not re-send when a delivered send is followed by a failure", async () => {
    const db = db0();
    const zap = fakeZapChats();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: fakeEmail().sendEmail,
      ...LINKS,
    });
    const opened = await run(db, svc.open(openInput({ directoryVendorId: UNCLAIMED_VENDOR_ID })));
    if (!Exit.isSuccess(opened)) throw new Error("open failed");
    const landsThenFails: ZapChatClient = {
      ...zap.client,
      sendC2bMessage: async (chatId, input) => {
        await zap.client.sendC2bMessage(chatId, input);
        throw new Error("connection reset");
      },
    };
    await run(db, flushBufferedEnquiry(landsThenFails, asBuffered(db, opened.value.id)));
    expect(readEnquiry(db, opened.value.id).handoffChatId).toBe("chat_1");

    const res = await run(db, flushBufferedEnquiry(zap.client, asBuffered(db, opened.value.id)));
    expect(Exit.isSuccess(res) && res.value).toMatchObject({ chatId: "chat_1" });
    expect(zap.posted).toHaveLength(1);
    expect(zap.provisions).toHaveLength(1);
    expect(readEnquiry(db, opened.value.id).zapChatId).toBe("chat_1");
  });

  it("does not send twice when an earlier run sent but failed to record it", async () => {
    const db = db0();
    const zap = fakeZapChats();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: fakeEmail().sendEmail,
      ...LINKS,
    });
    const opened = await run(db, svc.open(openInput({ directoryVendorId: UNCLAIMED_VENDOR_ID })));
    if (!Exit.isSuccess(opened)) throw new Error("open failed");
    zap.hold("chat_staged", [ORGANISER_PROFILE_ID]);
    await zap.client.sendC2bMessage("chat_staged", {
      senderProfileId: ORGANISER_PROFILE_ID,
      body: "Are you free on our date?",
      side: "consumer",
    });
    db.update(vendorEnquiries)
      .set({ handoffChatId: "chat_staged" })
      .where(eq(vendorEnquiries.id, opened.value.id))
      .run();

    const res = await run(db, flushBufferedEnquiry(zap.client, asBuffered(db, opened.value.id)));
    expect(Exit.isSuccess(res) && res.value).toMatchObject({ chatId: "chat_staged" });
    expect(zap.posted).toHaveLength(1);
    expect(zap.provisions).toHaveLength(0);
    expect(readEnquiry(db, opened.value.id).zapChatId).toBe("chat_staged");
  });
});

describe("enquiryService.list", () => {
  it("never returns more than the page it was asked for, and says where the next one starts", async () => {
    const db = db0();
    for (let n = 0; n < 5; n++) seedCoupleEnquiry(db, `enq_cap_${n}`, at(100 + n));

    const res = await run(db, inboxService().list(BOOTSTRAP_WEDDING_ID, { limit: 2, after: null }));
    if (!Exit.isSuccess(res)) throw new Error("list failed");
    expect(res.value.enquiries.map((e) => e.id)).toEqual(["enq_cap_4", "enq_cap_3"]);
    expect(res.value.nextCursor).toBe(`${100 + 3}.enq_cap_3`);
  });

  it("asks the database for a page and one row, not the whole inbox", async () => {
    const db = db0();
    for (let n = 0; n < 5; n++) seedCoupleEnquiry(db, `enq_lim_${n}`, at(100 + n));

    const statements = recordStatements(db);
    const res = await run(db, inboxService().list(BOOTSTRAP_WEDDING_ID, { limit: 2, after: null }));
    if (!Exit.isSuccess(res)) throw new Error("list failed");
    expect(statements).toHaveLength(1);
    expect(statements[0]!.rowCounts).toEqual([3]);
  });

  it("walks every enquiry exactly once when a page boundary falls inside one second", async () => {
    const db = db0();
    const expected = [
      ["enq_t_z", 300],
      ["enq_t_d", 200],
      ["enq_t_c", 200],
      ["enq_t_b", 200],
      ["enq_t_a", 200],
      ["enq_t_y", 100],
      ["enq_t_x", 50],
    ] as const;
    for (const [id, s] of expected.toReversed()) seedCoupleEnquiry(db, id, at(s));

    const seen = await walk(async (after) => {
      const res = await run(db, inboxService().list(BOOTSTRAP_WEDDING_ID, { limit: 2, after }));
      if (!Exit.isSuccess(res)) throw new Error("list failed");
      return res.value;
    });
    expect(seen.pages).toBe(4);
    expect(seen.ids).toEqual(expected.map(([id]) => id));
  });

  it("ends on an exact multiple of the page size without a phantom empty page", async () => {
    const db = db0();
    for (let n = 0; n < 4; n++) seedCoupleEnquiry(db, `enq_ex_${n}`, at(100 + n));

    const seen = await walk(async (after) => {
      const res = await run(db, inboxService().list(BOOTSTRAP_WEDDING_ID, { limit: 2, after }));
      if (!Exit.isSuccess(res)) throw new Error("list failed");
      return res.value;
    });
    expect(seen.pages).toBe(2);
    expect(seen.ids).toHaveLength(4);
  });

  it("reads one statement through the keyset index, with no sort", () => {
    const db = db0();
    for (const after of [null, { lastMessageAt: 100, id: "enq_x" }]) {
      const plan = planOf(
        db,
        weddingEnquiriesQuery(db, BOOTSTRAP_WEDDING_ID, { limit: 50, after }),
      );
      expect(plan).toMatch(
        after
          ? /SEARCH vendor_enquiries USING INDEX vendor_enquiries_wedding_last_msg_idx \(wedding_id=\? AND \(last_message_at,id\)<\(\?,\?\)\)/
          : /SEARCH vendor_enquiries USING INDEX vendor_enquiries_wedding_last_msg_idx \(wedding_id=\?\)/,
      );
      expect(plan).not.toContain("TEMP B-TREE");
    }
  });
});

describe("whether the couple is told their message went by email to a listing nobody owns", () => {
  const listed = async (db: TestDb) => {
    const page = await run(db, inboxService().list(BOOTSTRAP_WEDDING_ID, FIRST_PAGE));
    if (!Exit.isSuccess(page)) throw new Error("list failed");
    return page.value.enquiries.map((row) => row.emailedUnclaimed);
  };
  const opened = async (db: TestDb, over: Parameters<typeof openInput>[0]) => {
    const { svc, email } = routedService({ enforced: false });
    const exit = await run(db, svc.open(openInput(over)));
    if (!Exit.isSuccess(exit)) throw new Error("open failed");
    return { said: exit.value.emailedUnclaimed, sent: email.sent.length };
  };
  const unclaimed = LISTING_BY_VENDOR_ID[UNCLAIMED_VENDOR_ID]!;

  it.each([
    ["is yes when it went to its own address", unclaimed.email, "leads@vendor.test", true],
    ["is yes when it went to its lead address alone", null, "leads@vendor.test", true],
    ["is no when it has no address", null, null, false],
  ])("%s", async (_, email, leadForwardEmail, expected) => {
    const db = db0();
    db.update(directoryVendors)
      .set({ email, leadForwardEmail })
      .where(eq(directoryVendors.id, UNCLAIMED_VENDOR_ID))
      .run();
    const input = {
      directoryVendorId: UNCLAIMED_VENDOR_ID,
      listing: { ...unclaimed, email, leadForwardEmail },
    };
    const first = await opened(db, input);
    expect([first.said, first.sent]).toEqual([expected, expected ? 1 : 0]);
    expect(await opened(db, input)).toEqual({ said: expected, sent: 0 });
    expect(await listed(db)).toEqual([expected]);
  });

  it.each<[string, () => Effect.Effect<EmailOutcome>, boolean]>([
    ["is no when the mail service refuses the email", () => Effect.succeed("refused"), false],
    [
      "is no when the mail service does not answer for the email",
      () => Effect.succeed("unknown"),
      false,
    ],
    [
      "is no when sending throws",
      () => {
        throw new Error("template broke");
      },
      false,
    ],
    ["is yes when the mail service takes the email", () => Effect.succeed("taken"), true],
  ])("%s", async (_, sendEmail, expected) => {
    const db = db0();
    const svc = createEnquiryService({ zap: null, sendEmail, ...LINKS });
    let exit: Exit.Exit<{ emailedUnclaimed: boolean }, unknown> | undefined;
    const logs = await captureLogs(async () => {
      exit = await run(db, svc.open(openInput({ directoryVendorId: UNCLAIMED_VENDOR_ID })));
    });
    expect(exit && Exit.isSuccess(exit) && exit.value.emailedUnclaimed).toBe(expected);
    expect(await listed(db)).toEqual([expected]);
    expect(await opened(db, { directoryVendorId: UNCLAIMED_VENDOR_ID })).toEqual({
      said: expected,
      sent: 0,
    });
    const [row] = enquiryRows(db);
    expect([row!.unclaimedEmailedAt !== null, row!.emailedAt]).toEqual([expected, null]);
    expect(errorLines(logs)).toHaveLength(expected ? 0 : 1);
    for (const line of errorLines(logs)) expect(line).toContain(row!.id);
  });

  it("stays no when the listing gains an address after the enquiry", async () => {
    const db = db0();
    const mute = { email: null, leadForwardEmail: null };
    await opened(db, {
      directoryVendorId: UNCLAIMED_VENDOR_ID,
      listing: { ...unclaimed, ...mute },
    });
    expect(await listed(db)).toEqual([false]);
    expect(await opened(db, { directoryVendorId: UNCLAIMED_VENDOR_ID })).toEqual({
      said: false,
      sent: 0,
    });
  });

  it("is no, and the enquiry is still opened, when that it was emailed cannot be stored", async () => {
    const db = db0();
    beforeStatement(db, /^update "vendor_enquiries" set "unclaimed_emailed_at"/, () => {
      throw new Error("disk full");
    });
    let answer: Awaited<ReturnType<typeof opened>> | undefined;
    const logs = await captureLogs(async () => {
      answer = await opened(db, { directoryVendorId: UNCLAIMED_VENDOR_ID });
    });
    expect(answer).toEqual({ said: false, sent: 1 });
    expect(await listed(db)).toEqual([false]);
    expect(errorLines(logs)).toHaveLength(1);
  });

  it("is no for a listing an organisation owns, with a chat or while it waits for one", async () => {
    const db = db0();
    expect((await opened(db, {})).said).toBe(false);
    expect(await listed(db)).toEqual([false]);
    db.update(vendorEnquiries).set({ zapChatId: null, pendingBody: MESSAGE }).run();
    expect(await listed(db)).toEqual([false]);
  });

  it.each([
    ["it has a chat", { zapChatId: "chat_1" }],
    ["it is closed", { status: "closed" }],
    ["it goes by email", { routing: "email" }],
  ] as const)("is no once %s", async (_, change) => {
    const db = db0();
    await opened(db, { directoryVendorId: UNCLAIMED_VENDOR_ID });
    db.update(vendorEnquiries).set(change).run();
    expect(await listed(db)).toEqual([false]);
  });

  it("gives the couple neither the listing's addresses nor its owner, from one statement", async () => {
    const db = db0();
    await opened(db, { directoryVendorId: UNCLAIMED_VENDOR_ID });
    db.update(directoryVendors)
      .set({ ownerOrgId: "org_secret" })
      .where(eq(directoryVendors.id, UNCLAIMED_VENDOR_ID))
      .run();
    const statements = recordStatements(db);
    const page = JSON.stringify(
      await run(db, inboxService().list(BOOTSTRAP_WEDDING_ID, FIRST_PAGE)),
    );
    expect(statements).toHaveLength(1);
    expect(page).toContain("emailedUnclaimed");
    for (const hidden of ["unclaimed@vendor.test", "leads@wildflower.test", "org_secret"]) {
      expect(page).not.toContain(hidden);
    }
  });
});

describe("enquiryService.vendorInbox", () => {
  it("lists only the enquiries on listings the caller's organisations own", async () => {
    const db = inboxDb();
    seedListing(db, "dv_mine", "org_mine");
    seedListing(db, "dv_theirs", "org_theirs");
    seedVendorEnquiry(db, { id: "enq_mine", listing: "dv_mine", wedding: "wed_a", s: 100 });
    seedVendorEnquiry(db, { id: "enq_theirs", listing: "dv_theirs", wedding: "wed_a", s: 200 });

    const page = await inbox(db, ["org_mine", "org_none"], FIRST_PAGE);
    expect(page.enquiries.map((e) => e.id)).toEqual(["enq_mine"]);
    expect(page.enquiries[0]).toMatchObject({
      directoryVendorId: "dv_mine",
      weddingName: "Wedding wed_a",
      vendorName: "CRM wed_a",
      category: "photography",
      lastMessageAt: at(100).epochMilliseconds,
    });
    expect(page.nextCursor).toBeNull();
  });

  describe("whether an email about it will come", () => {
    const LISTING_EMAIL = "hello@listing.test";
    type Row = typeof vendorEnquiries.$inferInsert;
    const seedWaiting = (
      db: TestDb,
      id: string,
      over: { listingEmail?: string | null; row?: Partial<Row> } = {},
    ) => {
      seedListing(db, `dv_${id}`, `org_${id}`);
      db.update(directoryVendors)
        .set({ email: over.listingEmail === undefined ? LISTING_EMAIL : over.listingEmail })
        .where(eq(directoryVendors.id, `dv_${id}`))
        .run();
      seedVendorEnquiry(db, { id, listing: `dv_${id}`, wedding: `wed_${id}`, s: 100 });
      db.update(vendors)
        .set({ email: "typed-by@couple.test" })
        .where(eq(vendors.id, `ven_${id}`))
        .run();
      db.update(vendorEnquiries)
        .set({ pendingBody: `body ${id}`, ...over.row })
        .where(eq(vendorEnquiries.id, id))
        .run();
    };
    const willEmail = async (db: TestDb, ...ids: string[]) => {
      const { enquiries } = await inbox(
        db,
        ids.map((id) => `org_${id}`),
        FIRST_PAGE,
      );
      return new Map(enquiries.map((e) => [e.id, e.willEmail]));
    };

    it("is yes for a thread with no chat, when the listing has an address and no email has gone", async () => {
      const db = inboxDb();
      seedWaiting(db, "enq_waits");
      expect(await willEmail(db, "enq_waits")).toEqual(new Map([["enq_waits", true]]));
    });

    const REFUSALS: Array<[string, Parameters<typeof seedWaiting>[2]]> = [
      ["it goes by email", { row: { routing: "email" } }],
      ["it has a chat", { row: { zapChatId: "chat_1", pendingBody: null } }],
      ["it is closed", { row: { status: "closed" } }],
      ["an email about it has gone", { row: { emailedAt: at(50) } }],
      ["the listing has no address", { listingEmail: null }],
      ["the listing's address is blank", { listingEmail: "" }],
      ["its sender has no seat on the wedding", { row: { createdBy: "usr_left" } }],
    ];
    for (const [when, over] of REFUSALS) {
      it(`is no when ${when}`, async () => {
        const db = inboxDb();
        seedWaiting(db, "enq_x", over);
        expect(await willEmail(db, "enq_x")).toEqual(new Map([["enq_x", false]]));
      });
    }

    it("is no for every enquiry while the vendor gate is enforced, and billing is not asked", async () => {
      const db = inboxDb();
      seedWaiting(db, "enq_waits");
      const billing = fakeBillingBinding(checkAnswers("yes"));
      const said = async (enforced: boolean) => {
        const svc = createEnquiryService({
          zap: null,
          sendEmail: fakeEmail().sendEmail,
          ...LINKS,
          gate: {
            billing: createBillingClient(billing.binding, "https://id.musubi.test"),
            enforced,
          },
        });
        const page = await run(db, svc.vendorInbox(["org_enq_waits"], FIRST_PAGE));
        return Exit.isSuccess(page) && page.value.enquiries.map((e) => e.willEmail);
      };
      expect(await said(true)).toEqual([false]);
      expect(await said(false)).toEqual([true]);
      expect(billing.calls).toEqual([]);
    });

    it("is yes for exactly the enquiries the daily run then emails about", async () => {
      const db = inboxDb();
      seedWaiting(db, "enq_waits");
      const refused = REFUSALS.map(([, over], n) => {
        seedWaiting(db, `enq_no_${n}`, over);
        return `enq_no_${n}`;
      });
      const said = new Map([
        ...(await willEmail(db, "enq_waits")),
        ...(await willEmail(db, ...refused)),
      ]);
      const email = fakeEmail();
      await run(
        db,
        claimReviewService.sweep(fakeZapChats().client, {
          resolveDisplays: everyoneHasAProfile,
          vendorMail: { sendEmail: email.sendEmail, enquiriesUrl: VENDOR_LINK },
        }),
      );
      expect([...said].filter(([, yes]) => yes).map(([id]) => `body ${id}`)).toEqual(
        email.sent.map((sent) => (sent.data as { message: string }).message),
      );
      expect(said.size).toBe(1 + REFUSALS.length);
      expect(email.sent).toHaveLength(1);
    });

    it("sends the vendor no address with it, from one statement", async () => {
      const db = inboxDb();
      seedWaiting(db, "enq_waits");
      const statements = recordStatements(db);
      const page = await inbox(db, ["org_enq_waits"], FIRST_PAGE);
      expect(statements).toHaveLength(1);
      expect(JSON.stringify(page)).not.toContain("@");
    });
  });

  it("answers an empty page from one statement when the organisations own no listing", async () => {
    const db = inboxDb();
    seedListing(db, "dv_theirs", "org_theirs");
    seedVendorEnquiry(db, { id: "enq_theirs", listing: "dv_theirs", wedding: "wed_a", s: 200 });

    const statements = recordStatements(db);
    const page = await inbox(db, ["org_mine"], FIRST_PAGE);
    expect(page).toEqual({ enquiries: [], nextCursor: null });
    expect(statements).toHaveLength(1);
  });

  it("walks one listing's inbox exactly once across a boundary inside one second", async () => {
    const db = inboxDb();
    seedListing(db, "dv_mine", "org_mine");
    const expected = [
      ["enq_v_9", 500],
      ["enq_v_4", 400],
      ["enq_v_3", 400],
      ["enq_v_2", 400],
      ["enq_v_1", 300],
    ] as const;
    for (const [id, s] of expected.toReversed()) {
      seedVendorEnquiry(db, { id, listing: "dv_mine", wedding: `wed_${id}`, s });
    }

    const seen = await walk((after) => inbox(db, ["org_mine"], { limit: 2, after }));
    expect(seen.ids).toEqual(expected.map(([id]) => id));
    expect(seen.pages).toBe(3);
  });

  it("merges several listings into one newest-first inbox, page by page", async () => {
    const db = inboxDb();
    seedListing(db, "dv_one", "org_one");
    seedListing(db, "dv_two", "org_two");
    const rows = [
      ["enq_1a", "dv_one", 100],
      ["enq_2a", "dv_two", 150],
      ["enq_1b", "dv_one", 200],
      ["enq_2b", "dv_two", 200],
      ["enq_2c", "dv_two", 250],
      ["enq_1c", "dv_one", 300],
    ] as const;
    for (const [id, listing, s] of rows) {
      seedVendorEnquiry(db, { id, listing, wedding: `wed_${id}`, s });
    }

    const seen = await walk((after) => inbox(db, ["org_one", "org_two"], { limit: 2, after }));
    expect(seen.ids).toEqual(["enq_1c", "enq_2c", "enq_2b", "enq_1b", "enq_2a", "enq_1a"]);
  });

  it("reads at most five listings per statement and at most a page and one from each", async () => {
    const db = inboxDb();
    const orgs: string[] = [];
    for (let n = 0; n < 6; n++) {
      seedListing(db, `dv_${n}`, `org_${n}`);
      orgs.push(`org_${n}`);
      for (let k = 0; k < 3; k++) {
        seedVendorEnquiry(db, {
          id: `enq_${n}_${k}`,
          listing: `dv_${n}`,
          wedding: `wed_${n}_${k}`,
          s: 1000 + n * 10 + k,
        });
      }
    }

    const statements = recordStatements(db);
    const page = await inbox(db, orgs, { limit: 1, after: null });
    expect(page.enquiries.map((e) => e.id)).toEqual(["enq_5_2"]);
    expect(page.nextCursor).toBe("1052.enq_5_2");

    const reads = statements.filter((s) => s.sql.includes('"vendor_enquiries"'));
    expect(statements).toHaveLength(3);
    expect(reads.map((s) => s.sql.split(" union all ").length).toSorted()).toEqual([1, 5]);
    expect(reads.flatMap((s) => s.rowCounts).reduce((a, b) => a + b, 0)).toBe(12);
  });

  it("reads up to five organisations in one statement, each arm finding its own listing", async () => {
    const db = inboxDb();
    seedListing(db, "dv_one", "org_one");
    seedListing(db, "dv_two", "org_two");
    seedVendorEnquiry(db, { id: "enq_1", listing: "dv_one", wedding: "wed_1", s: 100 });
    seedVendorEnquiry(db, { id: "enq_2", listing: "dv_two", wedding: "wed_2", s: 200 });

    const statements = recordStatements(db);
    const page = await inbox(db, ["org_two", "org_none", "org_one", "org_two"], FIRST_PAGE);
    expect(page.enquiries.map((e) => e.id)).toEqual(["enq_2", "enq_1"]);
    expect(statements).toHaveLength(1);
    expect(statements[0]!.sql.split(" union all ")).toHaveLength(3);
  });

  it("reads at most MAX_INBOX_LISTINGS listings, and says when it left some out", async () => {
    const db = inboxDb();
    const orgs: string[] = [];
    for (let n = 0; n <= MAX_INBOX_LISTINGS; n++) {
      const id = String(n).padStart(3, "0");
      seedListing(db, `dv_${id}`, `org_${id}`);
      orgs.push(`org_${id}`);
    }
    seedVendorEnquiry(db, { id: "enq_kept", listing: "dv_000", wedding: "wed_k", s: 100 });
    seedVendorEnquiry(db, {
      id: "enq_dropped",
      listing: `dv_${String(MAX_INBOX_LISTINGS).padStart(3, "0")}`,
      wedding: "wed_d",
      s: 200,
    });

    const statements = recordStatements(db);
    let page: Awaited<ReturnType<typeof inbox>> | undefined;
    const logs = await captureLogs(async () => {
      page = await inbox(db, orgs, FIRST_PAGE);
    });
    expect(page!.enquiries.map((e) => e.id)).toEqual(["enq_kept"]);
    expect(statements).toHaveLength(1 + MAX_INBOX_LISTINGS / 5);
    expect(logs).toContain("[enquiries] vendor inbox read the first listings only");
  });

  it("leaves out a soft-deleted wedding's enquiries without short-filling the page", async () => {
    const db = inboxDb();
    seedListing(db, "dv_mine", "org_mine");
    seedVendorEnquiry(db, { id: "enq_live_1", listing: "dv_mine", wedding: "wed_1", s: 100 });
    seedVendorEnquiry(db, { id: "enq_gone", listing: "dv_mine", wedding: "wed_2", s: 200 });
    seedVendorEnquiry(db, { id: "enq_live_3", listing: "dv_mine", wedding: "wed_3", s: 300 });
    db.update(weddings)
      .set({ deletedAt: at(400) })
      .where(eq(weddings.id, "wed_2"))
      .run();

    const page = await inbox(db, ["org_mine"], { limit: 2, after: null });
    expect(page.enquiries.map((e) => e.id)).toEqual(["enq_live_3", "enq_live_1"]);
    expect(page.nextCursor).toBeNull();
  });

  it("reads each listing through the keyset index, with no sort", () => {
    const db = inboxDb();
    const shapes: Array<[VendorInboxArm, ...VendorInboxArm[]]> = [
      [{ listingId: "dv_a" }],
      [{ listingId: "dv_a" }, { listingId: "dv_b" }, { listingId: "dv_c" }],
      [{ ownerOrgId: "org_a" }, { ownerOrgId: "org_b" }],
    ];
    for (const listings of shapes) {
      for (const after of [null, { lastMessageAt: 100, id: "enq_x" }]) {
        const plan = planOf(db, listingEnquiriesQuery(db, listings, { limit: 50, after }));
        const seeks = plan.match(
          after
            ? /SEARCH vendor_enquiries USING INDEX vendor_enquiries_directory_last_msg_idx \(directory_vendor_id=\? AND \(last_message_at,id\)<\(\?,\?\)\)/g
            : /SEARCH vendor_enquiries USING INDEX vendor_enquiries_directory_last_msg_idx \(directory_vendor_id=\?\)/g,
        );
        expect(seeks).toHaveLength(listings.length);
        expect(plan).not.toContain("TEMP B-TREE");
        expect(plan).not.toMatch(/SCAN vendor_enquiries/);
      }
    }
  });
});

const BILLING_ISSUER = "https://id.musubi.test";
const SUBSCRIBER_ORG = "org_bloom";
const COUPLE_EMAIL = "alex@couple.test";
const FALLBACK_LINE = "billing could not answer";

const errorLines = (logs: string): string[] =>
  logs.split("\n").filter((line) => line.includes("ERROR"));

const routedAs = (routing: EnquiryRouting, stage: EnquiryRoutingAt) =>
  counterValue(CIRE_METRICS.enquiryRouting, { routing, at: stage });

type Gate = "yes" | "no" | "unavailable";

function checkAnswers(...answers: [Gate, ...Gate[]]): Partial<BillingBinding> {
  let asked = 0;
  return {
    check: async () => {
      const answer = answers[Math.min(asked, answers.length - 1)]!;
      asked += 1;
      if (answer === "unavailable") return { ok: false, error: "unavailable" };
      return answer === "yes"
        ? { ok: true, allowed: true, reason: "subscription", status: "active", until: null }
        : { ok: true, allowed: false, reason: "none", status: null, until: null };
    },
  };
}

function fakeLookup(answer: "address" | "down" | "no_address" = "address") {
  const asked: string[][] = [];
  const lookup: OsnOrganiserEmailLookup = async (profileIds) => {
    asked.push([...profileIds]);
    if (answer === "down") return { answered: false, emails: new Map() };
    if (answer === "no_address") return { answered: true, emails: new Map() };
    return { answered: true, emails: new Map(profileIds.map((id) => [id, COUPLE_EMAIL])) };
  };
  return { lookup, asked };
}

function ownedListing(
  db: TestDb,
  id: string,
  over: { ownerOrgId?: string; claimant?: string | null; email?: string | null } = {},
): DirectoryVendorRow {
  const row: DirectoryVendorRow = {
    id,
    ownerOrgId: over.ownerOrgId ?? SUBSCRIBER_ORG,
    reviewOrgId: null,
    email: over.email === undefined ? `${id}@vendor.test` : over.email,
    name: `Listing ${id}`,
    phone: null,
    claimedByProfileId: over.claimant === undefined ? VENDOR_PROFILE_ID : over.claimant,
    leadForwardEmail: null,
    listed: "live",
  };
  const now = Temporal.Now.instant();
  db.insert(directoryVendors)
    .values({ ...row, createdAt: now, updatedAt: now })
    .run();
  return row;
}

interface RoutedOptions {
  answers?: [Gate, ...Gate[]];
  enforced?: boolean;
  noBilling?: boolean;
  noZap?: boolean;
  lookup?: "address" | "down" | "no_address" | "absent";
  emailRefused?: boolean;
  senders?: OsnProfileDisplayResolver;
}

function routedService(options: RoutedOptions = {}) {
  const zap = fakeZapChats();
  const email = fakeEmail(options.emailRefused);
  const billing = fakeBillingBinding(options.answers ? checkAnswers(...options.answers) : {});
  const lookup = fakeLookup(options.lookup === "absent" ? "address" : options.lookup);
  const svc = createEnquiryService({
    zap: options.noZap ? null : zap.client,
    sendEmail: email.sendEmail,
    ...LINKS,
    gate: {
      billing: options.noBilling ? null : createBillingClient(billing.binding, BILLING_ISSUER),
      enforced: options.enforced ?? true,
    },
    ...(options.lookup === "absent" ? {} : { organiserEmail: lookup.lookup }),
    ...(options.senders ? { resolveSenders: options.senders } : {}),
  });
  return { svc, zap, email, billing, lookup };
}

const checks = (calls: readonly BillingBindingCall[]) =>
  calls.filter((call) => call.method === "check");

const enquiryRows = (db: TestDb) => db.select().from(vendorEnquiries).all();
const crmRows = (db: TestDb, directoryVendorId: string) =>
  db.select().from(vendors).where(eq(vendors.directoryVendorId, directoryVendorId)).all();

describe("enquiryService.open: the vendor gate", () => {
  it("opens a thread and never asks billing while the gate is not enforced", async () => {
    const db = db0();
    const listing = ownedListing(db, "dv_owned");
    const { svc, zap, billing } = routedService({ enforced: false });
    const exit = await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(Exit.isSuccess(exit) && exit.value.routing).toBe("thread");
    expect(zap.provisions).toHaveLength(1);
    expect(billing.calls).toEqual([]);
  });

  it("opens a thread for an organisation that holds vendor_pro", async () => {
    const db = db0();
    const listing = ownedListing(db, "dv_owned");
    const { svc, zap, billing, email } = routedService({ answers: ["yes"] });
    const threads = await routedAs("thread", "open");
    let routing: string | undefined;
    const logs = await captureLogs(async () => {
      const exit = await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
      routing = Exit.isSuccess(exit) ? exit.value.routing : undefined;
    });
    expect(routing).toBe("thread");
    expect(await routedAs("thread", "open")).toBe(threads + 1);
    expect(errorLines(logs)).toEqual([]);
    expect(zap.posted.map((s) => s.body)).toEqual(["Are you free on our date?"]);
    expect(checks(billing.calls)).toEqual([
      {
        method: "check",
        input: { ref: `${BILLING_ISSUER}:${SUBSCRIBER_ORG}`, feature: "vendor_pro" },
      },
    ]);
    expect(email.sent.map((m) => m.replyTo)).toEqual([undefined]);
  });

  it("emails the whole enquiry to an organisation without vendor_pro, replying to the couple, with no Zap call", async () => {
    const began = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000) * 1000;
    const db = db0();
    const listing = ownedListing(db, "dv_owned");
    const { svc, zap, email, lookup } = routedService({ answers: ["no"] });
    const emailed = await routedAs("email", "open");
    const exit = await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(Exit.isSuccess(exit) && exit.value.routing).toBe("email");
    expect(await routedAs("email", "open")).toBe(emailed + 1);
    expect(zap.provisions).toEqual([]);
    expect(zap.posted).toEqual([]);
    expect(lookup.asked).toEqual([[ORGANISER_PROFILE_ID]]);
    const [row] = enquiryRows(db);
    expect(row).toMatchObject({
      routing: "email",
      zapChatId: null,
      pendingBody: "Are you free on our date?",
      status: "open",
      emailDueAt: null,
      emailCarriesAddress: true,
      emailAttempts: 1,
      emailFailedAt: null,
    });
    expect(row!.emailedAt!.epochMilliseconds).toBeGreaterThanOrEqual(began);
    expect(row!.emailedAt!.epochMilliseconds).toBeLessThanOrEqual(
      Temporal.Now.instant().epochMilliseconds,
    );
    expect(email.sent).toEqual([
      {
        template: "enquiry-new",
        to: listing.email!,
        replyTo: COUPLE_EMAIL,
        data: {
          emailOnly: true,
          vendorName: listing.name,
          weddingName: "Alex & Sam",
          message: "Are you free on our date?",
          coupleEmail: COUPLE_EMAIL,
        },
      },
    ]);
  });

  it("keeps the enquiry and owes its email when the transport refuses it, and still answers it routed by email", async () => {
    const db = db0();
    const listing = ownedListing(db, "dv_owned");
    const { svc, zap, email } = routedService({ answers: ["no"], emailRefused: true });
    const before = Temporal.Now.instant().epochMilliseconds;
    const exit = await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(Exit.isSuccess(exit) && exit.value.routing).toBe("email");
    expect(email.refused).toHaveLength(1);
    const [row] = enquiryRows(db);
    expect(row).toMatchObject({
      routing: "email",
      zapChatId: null,
      pendingBody: "Are you free on our date?",
      status: "open",
      emailCarriesAddress: true,
      emailAttempts: 1,
      emailedAt: null,
    });
    expect(row!.emailDueAt!.epochMilliseconds).toBeGreaterThanOrEqual(before + 15 * 60 * 1000);
    expect(zap.provisions).toEqual([]);
  });

  it("asks twice when billing cannot answer, then opens a thread and writes one error line", async () => {
    const db = db0();
    const listing = ownedListing(db, "dv_owned");
    const { svc, zap, email, billing } = routedService({ answers: ["unavailable"] });
    const fallbacks = await routedAs("fallback", "open");
    const threads = await routedAs("thread", "open");
    let exit: Awaited<ReturnType<typeof run>> | undefined;
    const logs = await captureLogs(async () => {
      exit = await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    });
    expect(exit && Exit.isSuccess(exit)).toBe(true);
    expect(await routedAs("fallback", "open")).toBe(fallbacks + 1);
    expect(await routedAs("thread", "open")).toBe(threads);
    expect(enquiryRows(db)[0]?.routing).toBe("thread");
    expect(zap.provisions).toHaveLength(1);
    expect(checks(billing.calls)).toHaveLength(2);
    expect(logs.split("\n").filter((line) => line.includes(FALLBACK_LINE))).toHaveLength(1);
    expect(logs).not.toContain(SUBSCRIBER_ORG);
    expect(email.sent.some((m) => m.replyTo !== undefined)).toBe(false);
  });

  it("takes the second answer when the first could not be had: yes opens a thread with no error line", async () => {
    const db = db0();
    const listing = ownedListing(db, "dv_owned");
    const { svc, billing } = routedService({ answers: ["unavailable", "yes"] });
    const logs = await captureLogs(async () => {
      await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    });
    expect(enquiryRows(db)[0]?.routing).toBe("thread");
    expect(checks(billing.calls)).toHaveLength(2);
    expect(logs).not.toContain(FALLBACK_LINE);
  });

  it("takes the second answer when the first could not be had: no sends the email", async () => {
    const db = db0();
    const listing = ownedListing(db, "dv_owned");
    const { svc, zap } = routedService({ answers: ["unavailable", "no"] });
    await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(enquiryRows(db)[0]?.routing).toBe("email");
    expect(zap.provisions).toEqual([]);
  });

  it("routes each enquiry by the answer when it opens: a thread while subscribed, an email after", async () => {
    const db = db0();
    insertWedding(db, { id: "wed_second", slug: "wed-second", displayName: "Jo & Lee" });
    const listing = ownedListing(db, "dv_owned");
    const { svc } = routedService({ answers: ["yes", "no"] });
    await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    await run(
      db,
      svc.open(
        openInput({
          weddingId: "wed_second",
          weddingName: "Jo & Lee",
          directoryVendorId: listing.id,
          listing,
        }),
      ),
    );
    expect(
      enquiryRows(db)
        .map((row) => [row.weddingId, row.routing])
        .toSorted(),
    ).toEqual(
      [
        [BOOTSTRAP_WEDDING_ID, "thread"],
        ["wed_second", "email"],
      ].toSorted(),
    );
  });

  it("refuses an email enquiry to a listing with no address before any write", async () => {
    const db = db0();
    const listing = ownedListing(db, "dv_owned", { email: null });
    const { svc, email } = routedService({ answers: ["no"] });
    const exit = await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBeInstanceOf(EnquiryNoReplyAddress);
    expect(enquiryRows(db)).toEqual([]);
    expect(crmRows(db, listing.id)).toEqual([]);
    expect(email.sent).toEqual([]);
  });

  it.each([
    ["osn-api does not answer", "down", CoupleEmailUnavailable],
    ["no lookup is wired", "absent", CoupleEmailUnavailable],
    ["the couple's account holds no address", "no_address", CoupleEmailMissing],
  ] as const)(
    "refuses an email enquiry when %s, before any write",
    async (_label, lookup, refusal) => {
      const db = db0();
      const listing = ownedListing(db, "dv_owned");
      const { svc, email } = routedService({ answers: ["no"], lookup });
      const exit = await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
      expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBeInstanceOf(refusal);
      expect(enquiryRows(db)).toEqual([]);
      expect(crmRows(db, listing.id)).toEqual([]);
      expect(email.sent).toEqual([]);
    },
  );

  it("sends the email enquiry with no Zap client at all", async () => {
    const db = db0();
    const listing = ownedListing(db, "dv_owned");
    const { svc, email } = routedService({ answers: ["no"], noZap: true });
    const exit = await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(Exit.isSuccess(exit) && exit.value.routing).toBe("email");
    expect(email.sent).toHaveLength(1);
  });

  it("opens a thread and writes one error line when enforced with no billing bound", async () => {
    const db = db0();
    const listing = ownedListing(db, "dv_owned");
    const { svc, zap } = routedService({ noBilling: true });
    const logs = await captureLogs(async () => {
      await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    });
    expect(enquiryRows(db)[0]?.routing).toBe("thread");
    expect(zap.provisions).toHaveLength(1);
    expect(logs.split("\n").filter((line) => line.includes(FALLBACK_LINE))).toHaveLength(1);
  });

  it.each([true, false])(
    "leaves an unclaimed listing with no owner as before, enforced %p: buffered, one claim email, billing never asked",
    async (enforced) => {
      const db = db0();
      const { svc, zap, email, billing } = routedService({ enforced, answers: ["no"] });
      const exit = await run(db, svc.open(openInput({ directoryVendorId: UNCLAIMED_VENDOR_ID })));
      expect(Exit.isSuccess(exit) && exit.value.routing).toBe("thread");
      expect(enquiryRows(db)[0]).toMatchObject({
        routing: "thread",
        zapChatId: null,
        pendingBody: "Are you free on our date?",
      });
      expect(zap.provisions).toEqual([]);
      expect(email.sent.map((m) => [m.to, m.replyTo])).toEqual([
        ["unclaimed@vendor.test", undefined],
      ]);
      expect(billing.calls).toEqual([]);
    },
  );

  it("emails an enquiry to an owned listing with no claimant when the organisation does not subscribe", async () => {
    const db = db0();
    const listing = ownedListing(db, "dv_owned_open", { claimant: null });
    const { svc, zap, email } = routedService({ answers: ["no"] });
    await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(enquiryRows(db)[0]?.routing).toBe("email");
    expect(zap.provisions).toEqual([]);
    expect(email.sent.map((m) => m.replyTo)).toEqual([COUPLE_EMAIL]);
  });

  it("gives each email enquiry an id of its own", async () => {
    const db = db0();
    const { svc } = routedService({ answers: ["no"] });
    for (const id of ["dv_owned_a", "dv_owned_b"]) {
      const listing = ownedListing(db, id, { ownerOrgId: `org_${id}` });
      const exit = await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
      expect(Exit.isSuccess(exit)).toBe(true);
    }
    const ids = enquiryRows(db).map((row) => row.id);
    expect(new Set(ids).size).toBe(2);
    for (const id of ids) expect(id).toMatch(/^enq_[0-9a-f-]{36}$/);
  });

  it("opens a chat with the couple's sender alone for an owned listing nobody claimed", async () => {
    const db = db0();
    const listing = ownedListing(db, "dv_owned_open", { claimant: null });
    const { svc, zap, email } = routedService({ answers: ["yes"] });
    const threads = await routedAs("thread", "open");
    await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(await routedAs("thread", "open")).toBe(threads + 1);
    expect(enquiryRows(db)[0]).toMatchObject({
      routing: "thread",
      zapChatId: "chat_1",
      pendingBody: null,
      handoffChatId: null,
    });
    expect(zap.provisions).toEqual([
      {
        memberProfileIds: [ORGANISER_PROFILE_ID],
        createdByProfileId: ORGANISER_PROFILE_ID,
        title: "Alex & Sam",
      },
    ]);
    expect(zap.posted).toEqual([
      {
        chatId: "chat_1",
        senderProfileId: ORGANISER_PROFILE_ID,
        body: "Are you free on our date?",
        side: "consumer",
      },
    ]);
    expect(email.sent).toEqual([
      {
        template: "enquiry-new",
        to: listing.email!,
        data: {
          vendorName: listing.name,
          weddingName: "Alex & Sam",
          message: "Are you free on our date?",
          threadUrl: VENDOR_LINK,
          unclaimed: false,
        },
      },
    ]);
  });

  it.each([true, false])(
    "keeps an enquiry to a listing with no owner waiting, whoever its claimant is, enforced %p",
    async (enforced) => {
      const db = db0();
      const listing = {
        ...LISTING_BY_VENDOR_ID[UNCLAIMED_VENDOR_ID]!,
        claimedByProfileId: VENDOR_PROFILE_ID,
      };
      const { svc, zap, email, billing } = routedService({ enforced, answers: ["no"] });
      const buffered = await routedAs("buffered", "open");
      const logs = await captureLogs(async () => {
        await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
      });
      expect(enquiryRows(db)[0]).toMatchObject({
        routing: "thread",
        zapChatId: null,
        pendingBody: "Are you free on our date?",
      });
      expect(await routedAs("buffered", "open")).toBe(buffered + 1);
      expect(zap.calls).toEqual([]);
      expect(billing.calls).toEqual([]);
      expect(errorLines(logs)).toEqual([]);
      expect(email.sent.map((m) => [m.to, (m.data as { claimUrl?: string }).claimUrl])).toEqual([
        ["unclaimed@vendor.test", "https://claim.test/abc"],
      ]);
    },
  );
});

describe("enquiryService.open: two opens of one listing at once", () => {
  const rivalOpens = (db: TestDb, directoryVendorId: string, routing: "email" | "thread") =>
    beforeStatement(db, /^insert into "vendor_enquiries"/, () => {
      const [crm] = crmRows(db, directoryVendorId);
      const now = Temporal.Now.instant();
      db.insert(vendorEnquiries)
        .values({
          id: "enq_rival",
          weddingId: BOOTSTRAP_WEDDING_ID,
          directoryVendorId,
          vendorId: crm!.id,
          zapChatId: null,
          pendingBody: "Are you free on our date?",
          routing,
          emailDueAt: routing === "email" ? now.add({ minutes: 15 }) : null,
          status: "open",
          createdBy: ORGANISER_PROFILE_ID,
          lastMessageAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    });

  it("answers the enquiry the other open stored, sending no email, when both route it by email", async () => {
    const db = db0();
    const listing = ownedListing(db, "dv_owned");
    const { svc, email } = routedService({ answers: ["no"] });
    const emailed = await routedAs("email", "open");
    rivalOpens(db, listing.id, "email");

    const exit = await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(Exit.isSuccess(exit) && exit.value).toMatchObject({ id: "enq_rival", routing: "email" });
    expect(enquiryRows(db).map((row) => row.id)).toEqual(["enq_rival"]);
    expect(email.sent).toEqual([]);
    expect(await routedAs("email", "open")).toBe(emailed);
  });

  it("answers the enquiry the other open stored, sending no email, when both buffer it for its vendor", async () => {
    const db = db0();
    const { svc, email } = routedService({ enforced: false });
    const buffered = await routedAs("buffered", "open");
    rivalOpens(db, UNCLAIMED_VENDOR_ID, "thread");

    const exit = await run(db, svc.open(openInput({ directoryVendorId: UNCLAIMED_VENDOR_ID })));
    expect(Exit.isSuccess(exit) && exit.value).toMatchObject({
      id: "enq_rival",
      routing: "thread",
    });
    expect(enquiryRows(db).map((row) => row.id)).toEqual(["enq_rival"]);
    expect(email.sent).toEqual([]);
    expect(await routedAs("buffered", "open")).toBe(buffered);
  });
});

describe("enquiryService.open: two opens of an owned listing at once", () => {
  const heldAtZap = (zapFails: boolean) => {
    const db = db0();
    const zap = fakeZapChats();
    const reached = Promise.withResolvers<void>();
    const held = Promise.withResolvers<void>();
    const slowZap: ZapChatClient = {
      ...zap.client,
      provisionC2bChat: async (input) => {
        reached.resolve();
        await held.promise;
        if (zapFails) throw new Error("zap-api returned 503");
        return zap.client.provisionC2bChat(input);
      },
    };
    const email = fakeEmail();
    const opening = (client: ZapChatClient) =>
      run(
        db,
        createEnquiryService({ zap: client, sendEmail: email.sendEmail, ...LINKS }).open(
          openInput(),
        ),
      );
    const first = opening(slowZap);
    return { db, zap, email, first, reached: reached.promise, release: held.resolve, opening };
  };

  it.each([
    { how: "leave one chat holding the message, and send one email", zapFails: false },
    { how: "leave one row waiting, with one error line, when Zap is down", zapFails: true },
  ])("$how", async ({ zapFails }) => {
    const race = heldAtZap(zapFails);
    const { db, zap, email } = race;
    let first: Awaited<typeof race.first> | undefined;
    let second: Awaited<typeof race.first> | undefined;
    const logs = await captureLogs(async () => {
      await race.reached;
      second = await race.opening(zap.client);
      expect(zap.calls).toEqual([]);
      race.release();
      first = await race.first;
    });

    if (!first || !Exit.isSuccess(first) || !second || !Exit.isSuccess(second)) {
      throw new Error("open failed");
    }
    const { id } = first.value;
    const chatId = zapFails ? null : "chat_1";
    expect(first.value).toMatchObject({ zapChatId: chatId, created: true });
    expect(second.value).toMatchObject({ id, zapChatId: null, created: false });
    expect(enquiryRows(db).map((row) => [row.id, row.zapChatId, row.pendingBody])).toEqual([
      [id, chatId, zapFails ? MESSAGE : null],
    ]);
    expect([...zap.messagesByChat].map(([chat, held]) => [chat, held.map((m) => m.body)])).toEqual(
      zapFails ? [] : [["chat_1", [MESSAGE]]],
    );
    expect(email.sent.map((m) => m.to)).toEqual(zapFails ? [] : ["claimed@vendor.test"]);
    expect(errorLines(logs)).toHaveLength(zapFails ? 1 : 0);
    if (zapFails) expect(errorLines(logs)[0]).toContain(id);
  });

  it("is delivered once when the daily run comes while the open is still delivering it", async () => {
    const { db, zap, email, first, reached, release } = heldAtZap(false);
    await reached;
    const swept = await run(
      db,
      claimReviewService.sweep(zap.client, {
        resolveDisplays: everyoneHasAProfile,
        vendorMail: { sendEmail: email.sendEmail, enquiriesUrl: VENDOR_LINK },
      }),
    );
    expect(Exit.isSuccess(swept) && swept.value.handedOff).toBe(0);
    release();
    await first;
    expect(zap.provisions).toHaveLength(1);
    expect(zap.posted.map((m) => m.body)).toEqual([MESSAGE]);
    expect(email.sent).toHaveLength(1);
    expect(enquiryRows(db)[0]).toMatchObject({ zapChatId: "chat_1", handoffUntil: null });
  });

  it("opens no chat when the enquiry cannot be stored", async () => {
    const db = db0();
    const { svc, zap, email } = routedService({ enforced: false });
    beforeStatement(db, /^insert into "vendor_enquiries"/, () => {
      db.delete(vendors).where(eq(vendors.directoryVendorId, CLAIMED_VENDOR_ID)).run();
    });
    const exit = await run(db, svc.open(openInput()));
    expect(Exit.isSuccess(exit)).toBe(false);
    expect(enquiryRows(db)).toEqual([]);
    expect(zap.calls).toEqual([]);
    expect(email.sent).toEqual([]);
  });
});

describe("enquiryService.open: an email enquiry opened again", () => {
  async function emailEnquiry(claimant: string | null = VENDOR_PROFILE_ID, emailRefused = false) {
    const db = db0();
    const listing = ownedListing(db, "dv_owned", { claimant });
    const first = routedService({ answers: ["no"], emailRefused });
    await run(db, first.svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(enquiryRows(db)[0]?.routing).toBe("email");
    return { db, listing };
  }

  it("returns it as it is, with no write and no second email, while the organisation still does not subscribe", async () => {
    const { db, listing } = await emailEnquiry();
    const before = enquiryRows(db);
    const { svc, zap, email } = routedService({ answers: ["no"] });
    const statements = recordStatements(db);
    const exit = await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(Exit.isSuccess(exit) && exit.value.routing).toBe("email");
    expect(enquiryRows(db)).toEqual(before);
    expect(statements.filter((s) => !/^\s*select/i.test(s.sql))).toEqual([]);
    expect(email.sent).toEqual([]);
    expect(zap.provisions).toEqual([]);
  });

  it("opens its thread once the organisation subscribes, and posts the stored message into it once", async () => {
    const { db, listing } = await emailEnquiry();
    const { svc, zap, email, billing } = routedService({ answers: ["yes"] });
    const threads = await routedAs("thread", "reopen");
    const exit = await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(Exit.isSuccess(exit) && exit.value).toMatchObject({
      routing: "thread",
      zapChatId: "chat_1",
    });
    expect(await routedAs("thread", "reopen")).toBe(threads + 1);
    expect(zap.provisions.map((p) => p.memberProfileIds)).toEqual([[ORGANISER_PROFILE_ID]]);
    expect(zap.posted.map((s) => s.body)).toEqual(["Are you free on our date?"]);
    expect(enquiryRows(db)[0]).toMatchObject({
      routing: "thread",
      pendingBody: null,
      handoffUntil: null,
    });
    expect(enquiryRows(db)[0]!.emailedAt).not.toBeNull();
    expect(email.sent).toEqual([]);

    await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(checks(billing.calls)).toHaveLength(1);
    expect(zap.provisions).toHaveLength(1);
    expect(zap.posted).toHaveLength(1);
  });

  it("opens its chat when the subscribing organisation has no claimant", async () => {
    const { db, listing } = await emailEnquiry(null);
    const { svc, zap } = routedService({ answers: ["yes"] });
    const threads = await routedAs("thread", "reopen");
    await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(enquiryRows(db)[0]).toMatchObject({
      routing: "thread",
      zapChatId: "chat_1",
      pendingBody: null,
      handoffUntil: null,
    });
    expect(zap.provisions.map((p) => p.memberProfileIds)).toEqual([[ORGANISER_PROFILE_ID]]);
    expect(zap.posted.map((m) => m.side)).toEqual(["consumer"]);
    expect(await routedAs("thread", "reopen")).toBe(threads + 1);
  });

  it.each([VENDOR_PROFILE_ID, null])(
    "returns it as it is when there is no Zap client to deliver its thread, claimant %p",
    async (claimant) => {
      const { db, listing } = await emailEnquiry(claimant);
      const before = enquiryRows(db);
      const { svc, billing } = routedService({ answers: ["yes"], noZap: true });
      const exit = await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
      expect(Exit.isSuccess(exit) && exit.value.routing).toBe("email");
      expect(enquiryRows(db)).toEqual(before);
      expect(billing.calls).toEqual([]);
      expect(
        svc.secondSend(
          { ...before[0]!, weddingEmailAt: null, emailAt: null, senderSeated: true },
          listing,
          "subscribed",
        ),
      ).toBe("stands");
    },
  );

  it("returns it as it is, after asking twice, while billing cannot answer", async () => {
    const { db, listing } = await emailEnquiry();
    const before = enquiryRows(db);
    const { svc, zap, billing } = routedService({ answers: ["unavailable"] });
    const exit = await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(Exit.isSuccess(exit) && exit.value.routing).toBe("email");
    expect(checks(billing.calls)).toHaveLength(2);
    expect(enquiryRows(db)).toEqual(before);
    expect(zap.provisions).toEqual([]);
  });

  it("opens its thread when billing answers yes the second time it is asked", async () => {
    const { db, listing } = await emailEnquiry();
    const { svc, zap } = routedService({ answers: ["unavailable", "yes"] });
    await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(enquiryRows(db)[0]?.routing).toBe("thread");
    expect(zap.posted.map((s) => s.body)).toEqual(["Are you free on our date?"]);
  });

  it("asks billing nothing for a closed email enquiry, and returns it as it is", async () => {
    const { db, listing } = await emailEnquiry();
    db.update(vendorEnquiries).set({ status: "closed" }).run();
    const { svc, billing } = routedService({ answers: ["yes"] });
    const exit = await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(Exit.isSuccess(exit) && exit.value).toMatchObject({
      routing: "email",
      status: "closed",
    });
    expect(billing.calls).toEqual([]);
  });

  it("posts nothing when another re-open makes it a thread while billing is being asked", async () => {
    const { db, listing } = await emailEnquiry();
    const zap = fakeZapChats();
    const billing = fakeBillingBinding({
      check: async () => {
        db.update(vendorEnquiries).set({ routing: "thread" }).run();
        return { ok: true, allowed: true, reason: "subscription", status: "active", until: null };
      },
    });
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: fakeEmail().sendEmail,
      ...LINKS,
      gate: { billing: createBillingClient(billing.binding, BILLING_ISSUER), enforced: true },
      organiserEmail: fakeLookup().lookup,
    });
    const threads = await routedAs("thread", "reopen");
    await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(zap.provisions).toEqual([]);
    expect(zap.posted).toEqual([]);
    expect(await routedAs("thread", "reopen")).toBe(threads);
  });

  it("posts nothing when a sweep claims the owed email while billing is being asked", async () => {
    const { db, listing } = await emailEnquiry(VENDOR_PROFILE_ID, true);
    db.update(vendorEnquiries)
      .set({
        emailDueAt: Temporal.Instant.fromEpochMilliseconds(
          Temporal.Now.instant().epochMilliseconds - 60_000,
        ),
      })
      .run();
    const zap = fakeZapChats();
    let claimed: ReturnType<typeof enquiryRows> = [];
    const billing = fakeBillingBinding({
      check: async () => {
        db.update(vendorEnquiries)
          .set({
            emailDueAt: Temporal.Instant.fromEpochMilliseconds(
              Temporal.Now.instant().epochMilliseconds + 15 * 60_000,
            ),
          })
          .run();
        claimed = enquiryRows(db);
        return { ok: true, allowed: true, reason: "subscription", status: "active", until: null };
      },
    });
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: fakeEmail().sendEmail,
      ...LINKS,
      gate: { billing: createBillingClient(billing.binding, BILLING_ISSUER), enforced: true },
      organiserEmail: fakeLookup().lookup,
    });
    await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(claimed).toHaveLength(1);
    expect(enquiryRows(db)).toEqual(claimed);
    expect(zap.provisions).toEqual([]);
    expect(zap.posted).toEqual([]);
  });

  it("opens its thread for an email still owed once its due time has passed, posts the message once, and owes nothing", async () => {
    const { db, listing } = await emailEnquiry(VENDOR_PROFILE_ID, true);
    db.update(vendorEnquiries)
      .set({
        emailDueAt: Temporal.Instant.fromEpochMilliseconds(
          Temporal.Now.instant().epochMilliseconds - 60_000,
        ),
      })
      .run();
    const { svc, zap } = routedService({ answers: ["yes"] });
    await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(enquiryRows(db)[0]).toMatchObject({
      routing: "thread",
      zapChatId: "chat_1",
      pendingBody: null,
      emailDueAt: null,
    });
    expect(zap.posted.map((s) => s.body)).toEqual(["Are you free on our date?"]);
  });

  it("tells the vendor once when a re-open opens the chat and no email about it reached them", async () => {
    const { db, listing } = await emailEnquiry(VENDOR_PROFILE_ID, true);
    db.update(vendorEnquiries)
      .set({
        emailDueAt: Temporal.Now.instant().subtract({ minutes: 1 }),
        sharedGuestCount: 120,
      })
      .run();
    const { svc, email } = routedService({ answers: ["yes"] });
    const input = openInput({ directoryVendorId: listing.id, listing });
    await run(db, svc.open(input));
    expect(enquiryRows(db)[0]).toMatchObject({ zapChatId: "chat_1", emailedAt: null });
    expect(email.sent).toEqual([
      {
        template: "enquiry-new",
        to: listing.email!,
        data: {
          vendorName: listing.name,
          weddingName: "Alex & Sam",
          message: MESSAGE,
          threadUrl: VENDOR_LINK,
          unclaimed: false,
          details: [{ label: "Guests", values: [expect.stringContaining("120")] }],
        },
      },
    ]);
    await run(db, svc.open(input));
    expect(email.sent).toHaveLength(1);
  });

  it.each<[string, OsnProfileDisplayResolver | undefined, boolean]>([
    ["osn-api knows no such profile", async () => new Map(), false],
    [
      "the sender's account is being deleted",
      async (ids) =>
        new Map(
          ids.map((id) => [
            id,
            { handle: "deleted_0123456789ab", displayName: null, avatarUrl: null },
          ]),
        ),
      false,
    ],
    ["osn-api does not answer", () => Promise.reject(new Error("osn-api down")), true],
    ["no lookup is wired", undefined, true],
  ])("stays as it is for a co-host while %s", async (_, senders, warns) => {
    const { db, listing } = await emailEnquiry(VENDOR_PROFILE_ID, true);
    db.update(vendorEnquiries)
      .set({ emailDueAt: Temporal.Now.instant().subtract({ minutes: 1 }) })
      .run();
    const before = enquiryRows(db);
    const { svc, zap, email } = routedService({ answers: ["yes"], ...(senders && { senders }) });
    let exit: Exit.Exit<{ routing: string; created: boolean }, unknown> | undefined;
    const logs = await captureLogs(async () => {
      exit = await run(
        db,
        svc.open(
          openInput({ directoryVendorId: listing.id, listing, createdBy: COHOST_PROFILE_ID }),
        ),
      );
    });
    expect(exit && Exit.isSuccess(exit) && exit.value).toMatchObject({
      routing: "email",
      created: false,
    });
    expect(enquiryRows(db)).toEqual(before);
    expect(zap.calls).toEqual([]);
    expect(email.sent).toEqual([]);
    expect(logs.includes("WARN")).toBe(warns);
    expect(logs).not.toContain(ORGANISER_PROFILE_ID);
  });

  it("opens its chat for its sender: a co-host's asking looks them up, their own does not", async () => {
    const cases: Array<[string, string[][]]> = [
      [COHOST_PROFILE_ID, [[ORGANISER_PROFILE_ID]]],
      [ORGANISER_PROFILE_ID, []],
    ];
    for (const [createdBy, looked] of cases) {
      // eslint-disable-next-line no-await-in-loop
      const { db, listing } = await emailEnquiry();
      const asked: string[][] = [];
      const { svc, zap } = routedService({
        answers: ["yes"],
        senders: (ids) => {
          asked.push([...ids]);
          return everyoneHasAProfile(ids);
        },
      });
      const input = openInput({ directoryVendorId: listing.id, listing, createdBy });
      // eslint-disable-next-line no-await-in-loop
      expect(Exit.isSuccess(await run(db, svc.open(input)))).toBe(true);
      expect(zap.provisions.map((p) => p.memberProfileIds)).toEqual([[ORGANISER_PROFILE_ID]]);
      expect(asked).toEqual(looked);
    }
  });

  it("opens the chat of a stored message longer than Zap takes, sending and emailing its start", async () => {
    const { db, listing } = await emailEnquiry(VENDOR_PROFILE_ID, true);
    db.update(vendorEnquiries)
      .set({
        emailDueAt: Temporal.Now.instant().subtract({ minutes: 1 }),
        pendingBody: "x".repeat(8_001),
      })
      .run();
    const { svc, zap, email } = routedService({ answers: ["yes"] });
    const input = openInput({ directoryVendorId: listing.id, listing });
    await run(db, svc.open(input));
    await run(db, svc.open(input));
    const cut = "\n\n[This message was too long to send whole. The end is missing.]";
    const delivered = `${"x".repeat(8_000 - cut.length)}${cut}`;
    expect(zap.provisions).toHaveLength(1);
    expect(zap.posted.map((m) => m.body)).toEqual([delivered]);
    expect(email.sent.map((m) => (m.data as { message: string }).message)).toEqual([delivered]);
    expect(enquiryRows(db)[0]).toMatchObject({
      routing: "thread",
      zapChatId: "chat_1",
      pendingBody: null,
      handoffChatId: null,
      handoffUntil: null,
    });
  });

  it("writes one error line with the enquiry's id when the mail service refuses the email about its opened chat", async () => {
    const { db, listing } = await emailEnquiry(VENDOR_PROFILE_ID, true);
    db.update(vendorEnquiries)
      .set({ emailDueAt: Temporal.Now.instant().subtract({ minutes: 1 }) })
      .run();
    const { svc, email } = routedService({ answers: ["yes"], emailRefused: true });
    const input = openInput({ directoryVendorId: listing.id, listing });
    const logs = await captureLogs(async () => {
      await run(db, svc.open(input));
      await run(db, svc.open(input));
    });
    const [row] = enquiryRows(db);
    expect(row).toMatchObject({ zapChatId: "chat_1", pendingBody: null });
    expect(email.refused).toHaveLength(1);
    expect(errorLines(logs)).toHaveLength(1);
    expect(errorLines(logs)[0]).toContain(row!.id);
    expect(logs).not.toContain(MESSAGE);
  });

  it("tells the vendor nothing when their email arrived while billing was being asked", async () => {
    const { db, listing } = await emailEnquiry(VENDOR_PROFILE_ID, true);
    db.update(vendorEnquiries)
      .set({ emailDueAt: Temporal.Now.instant().subtract({ minutes: 1 }) })
      .run();
    const billing = fakeBillingBinding({
      check: async () => {
        db.update(vendorEnquiries)
          .set({ emailDueAt: null, emailedAt: Temporal.Now.instant() })
          .run();
        return { ok: true, allowed: true, reason: "subscription", status: "active", until: null };
      },
    });
    const email = fakeEmail();
    const svc = createEnquiryService({
      zap: fakeZapChats().client,
      sendEmail: email.sendEmail,
      ...LINKS,
      gate: { billing: createBillingClient(billing.binding, BILLING_ISSUER), enforced: true },
      organiserEmail: fakeLookup().lookup,
    });
    await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(enquiryRows(db)[0]).toMatchObject({ routing: "thread", zapChatId: "chat_1" });
    expect(email.sent).toEqual([]);
  });

  it("tells the vendor nothing yet when Zap does not take a re-opened enquiry", async () => {
    const { db, listing } = await emailEnquiry(VENDOR_PROFILE_ID, true);
    db.update(vendorEnquiries)
      .set({ emailDueAt: Temporal.Now.instant().subtract({ minutes: 1 }) })
      .run();
    const email = fakeEmail();
    const svc = createEnquiryService({
      zap: {
        ...fakeZapChats().client,
        provisionC2bChat: () => Promise.reject(new Error("zap-api returned 503")),
      },
      sendEmail: email.sendEmail,
      ...LINKS,
    });
    await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(enquiryRows(db)[0]).toMatchObject({ routing: "thread", zapChatId: null });
    expect(email.sent).toEqual([]);
  });

  it("returns an owed email enquiry as it is while a send may still be in flight", async () => {
    const { db, listing } = await emailEnquiry(VENDOR_PROFILE_ID, true);
    const before = enquiryRows(db);
    expect(before[0]!.emailDueAt!.epochMilliseconds).toBeGreaterThan(
      Temporal.Now.instant().epochMilliseconds,
    );
    const { svc, zap, billing } = routedService({ answers: ["yes"] });
    const exit = await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(Exit.isSuccess(exit) && exit.value.routing).toBe("email");
    expect(enquiryRows(db)).toEqual(before);
    expect(billing.calls).toEqual([]);
    expect(zap.provisions).toEqual([]);
  });

  it("opens its thread once the gate is no longer enforced", async () => {
    const { db, listing } = await emailEnquiry();
    const { svc, zap, billing } = routedService({ enforced: false });
    await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(enquiryRows(db)[0]?.routing).toBe("thread");
    expect(zap.posted).toHaveLength(1);
    expect(billing.calls).toEqual([]);
  });

  it("refuses a reply or a quote on it, and shows the stored message to both sides", async () => {
    const { db, listing } = await emailEnquiry();
    const { svc, billing } = routedService({ answers: ["yes"] });
    const enquiry = readEnquiry(db, enquiryRows(db)[0]!.id);
    const reply = await run(
      db,
      svc.reply({
        enquiry,
        side: "couple",
        senderProfileId: ORGANISER_PROFILE_ID,
        senderName: "The couple",
        recipientEmail: null,
        recipientName: "there",
        message: "Following up",
      }),
    );
    expect(Exit.isFailure(reply) && Cause.squash(reply.cause)).toBeInstanceOf(
      EnquiryAwaitingVendor,
    );
    const quote = await run(
      db,
      svc.quote({
        enquiry,
        senderProfileId: VENDOR_PROFILE_ID,
        amountMinor: 100_00,
        seenMinor: null,
        coupleEmail: null,
        vendorName: listing.name,
        currency: "AUD",
      }),
    );
    expect(Exit.isFailure(quote) && Cause.squash(quote.cause)).toBeInstanceOf(
      EnquiryAwaitingVendor,
    );
    const messages = await run(db, svc.getMessages(enquiry, ORGANISER_PROFILE_ID));
    expect(Exit.isSuccess(messages) && messages.value.messages.map((m) => m.body)).toEqual([
      "Are you free on our date?",
    ]);
    expect(billing.calls).toEqual([]);
  });

  it("is handed off once when the daily sweep runs while the re-open hands it off", async () => {
    const { db, listing } = await emailEnquiry();
    const zap = fakeZapChats();
    let swept = false;
    let held: Temporal.Instant | null = null;
    const racing: ZapChatClient = {
      ...zap.client,
      async provisionC2bChat(input) {
        if (!swept) {
          swept = true;
          held = enquiryRows(db)[0]!.handoffUntil;
          await Effect.runPromise(
            claimReviewService
              .sweep(zap.client, { resolveDisplays: everyoneHasAProfile })
              .pipe(Effect.provideService(DbService, db)),
          );
        }
        return zap.client.provisionC2bChat(input);
      },
    };
    const billing = fakeBillingBinding(checkAnswers("yes"));
    const svc = createEnquiryService({
      zap: racing,
      sendEmail: fakeEmail().sendEmail,
      ...LINKS,
      gate: { billing: createBillingClient(billing.binding, BILLING_ISSUER), enforced: true },
      organiserEmail: fakeLookup().lookup,
    });

    const started = Temporal.Now.instant().epochMilliseconds;
    await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(swept).toBe(true);
    expect(held!.epochMilliseconds).toBeGreaterThanOrEqual(started + 15 * 60 * 1000);
    expect(zap.provisions).toHaveLength(1);
    expect(zap.posted.map((s) => s.body)).toEqual(["Are you free on our date?"]);
    expect(enquiryRows(db)[0]).toMatchObject({
      routing: "thread",
      zapChatId: "chat_1",
      handoffUntil: null,
    });
  });

  it("reuses the chat an earlier hand-off left, and posts nothing that chat already holds", async () => {
    const { db, listing } = await emailEnquiry();
    db.update(vendorEnquiries).set({ handoffChatId: "chat_kept" }).run();
    const { svc, zap } = routedService({ answers: ["yes"] });
    zap.hold("chat_kept", [ORGANISER_PROFILE_ID]);
    await zap.client.sendC2bMessage("chat_kept", {
      senderProfileId: ORGANISER_PROFILE_ID,
      body: "Are you free on our date?",
      side: "consumer",
    });

    await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(zap.provisions).toEqual([]);
    expect(zap.posted).toHaveLength(1);
    expect(enquiryRows(db)[0]).toMatchObject({
      routing: "thread",
      zapChatId: "chat_kept",
      handoffChatId: null,
      pendingBody: null,
    });
  });

  it("never gets a chat recorded by a buffered hand-off, which records threads only", async () => {
    const { db } = await emailEnquiry();
    const zap = fakeZapChats();
    const row = enquiryRows(db)[0]!;
    const exit = await run(db, flushBufferedEnquiry(zap.client, asBuffered(db, row.id)));
    expect(Exit.isSuccess(exit) ? exit.value : exit).toBeNull();
    expect(enquiryRows(db)[0]).toMatchObject({ routing: "email", zapChatId: null });
  });
});

describe("coupleEmails", () => {
  it("answers null when the lookup throws", async () => {
    const lookup: OsnOrganiserEmailLookup = () => Promise.reject(new Error("osn-api down"));
    expect(await Effect.runPromise(coupleEmails(lookup, [ORGANISER_PROFILE_ID]))).toBeNull();
  });

  it("answers null, after its timeout, when the lookup never settles", async () => {
    const lookup: OsnOrganiserEmailLookup = () => new Promise(() => {});
    const answer = await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(coupleEmails(lookup, [ORGANISER_PROFILE_ID]));
        yield* TestClock.withLive(Effect.sleep("20 millis"));
        yield* TestClock.adjust("3 seconds");
        return yield* Fiber.join(fiber);
      }).pipe(Effect.provide(TestClock.layer())),
    );
    expect(answer).toBeNull();
  });
});

const MESSAGE = "Are you free on our date?";
const COHOST_PROFILE_ID = "usr_cohost";
const COLLEAGUE_PROFILE_ID = "usr_colleague";

type Replying = Parameters<ReturnType<typeof createEnquiryService>["reply"]>[0];

const failureOf = (exit: Exit.Exit<unknown, unknown>): unknown =>
  Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;

const replyFrom = (
  enquiry: EnquiryRow,
  side: Replying["side"],
  senderProfileId: string,
  over: Partial<Replying> = {},
): Replying => ({
  enquiry,
  side,
  senderProfileId,
  senderName: side === "vendor" ? "The vendor" : "The couple",
  recipientEmail: "other-side@example.test",
  recipientName: "there",
  message: "Hello from this side",
  ...over,
});

const quoteOf = (enquiry: EnquiryRow, senderProfileId: string) => ({
  enquiry,
  senderProfileId,
  amountMinor: 250_000,
  seenMinor: enquiry.quotedMinor,
  coupleEmail: "couple@wedding.test",
  vendorName: "Bloom & Co",
  currency: "AUD",
});

async function openThread(resolveDisplays?: OsnProfileDisplayResolver) {
  const db = db0();
  const zap = fakeZapChats();
  const email = fakeEmail();
  const serviceWith = (client: ZapChatClient | null) =>
    createEnquiryService({
      zap: client,
      sendEmail: email.sendEmail,
      ...LINKS,
      ...(resolveDisplays ? { resolveDisplays } : {}),
    });
  const svc = serviceWith(zap.client);
  const opened = await run(db, svc.open(openInput()));
  if (!Exit.isSuccess(opened)) throw new Error("open failed");
  const enquiry = readEnquiry(db, opened.value.id);
  zap.calls.length = 0;
  email.sent.length = 0;
  const stored = () => [enquiryRows(db), crmRows(db, CLAIMED_VENDOR_ID)];
  return { db, zap, email, svc, serviceWith, enquiry, chatId: enquiry.zapChatId!, stored };
}

describe("enquiryService.open: an email the mail service refuses", () => {
  it("opens the chat, tries the email once, and writes one error line with the enquiry's id", async () => {
    const db = db0();
    const { svc, zap, email } = routedService({ enforced: false, emailRefused: true });
    const logs = await captureLogs(async () => {
      await run(db, svc.open(openInput()));
      await run(db, svc.open(openInput()));
    });
    const [row] = enquiryRows(db);
    expect(row).toMatchObject({ zapChatId: "chat_1", pendingBody: null });
    expect(zap.posted).toHaveLength(1);
    expect(email.refused).toHaveLength(1);
    expect(errorLines(logs)).toHaveLength(1);
    expect(errorLines(logs)[0]).toContain(row!.id);
    expect(logs).not.toContain(MESSAGE);
  });

  it("keeps an enquiry to a listing nobody owns, and writes one error line with its id for the email refused", async () => {
    const db = db0();
    const { svc, zap, email } = routedService({ enforced: false, emailRefused: true });
    const logs = await captureLogs(async () => {
      await run(db, svc.open(openInput({ directoryVendorId: UNCLAIMED_VENDOR_ID })));
    });
    const [row] = enquiryRows(db);
    expect(row).toMatchObject({ zapChatId: null, pendingBody: MESSAGE });
    expect(zap.calls).toEqual([]);
    expect(email.refused.map((m) => m.to)).toEqual(["unclaimed@vendor.test"]);
    expect(errorLines(logs)).toHaveLength(1);
    expect(errorLines(logs)[0]).toContain(row!.id);
    expect(logs).not.toContain(MESSAGE);
    expect(logs).not.toContain("unclaimed@vendor.test");
  });
});

describe("enquiryService.open: an enquiry Zap does not take", () => {
  const down = () => new Error("zap-api POST returned 503");
  const cases: Array<{
    when: string;
    client: (zap: ReturnType<typeof fakeZapChats>) => ZapChatClient | null;
    keepsChat: string | null;
  }> = [
    {
      when: "refuses the chat",
      client: (zap) => ({ ...zap.client, provisionC2bChat: () => Promise.reject(down()) }),
      keepsChat: null,
    },
    {
      when: "does not answer the chat in time",
      client: (zap) => ({
        ...zap.client,
        provisionC2bChat: () =>
          Promise.reject(new DOMException("The operation timed out.", "TimeoutError")),
      }),
      keepsChat: null,
    },
    {
      when: "fails the first message",
      client: (zap) => ({ ...zap.client, sendC2bMessage: () => Promise.reject(down()) }),
      keepsChat: "chat_1",
    },
    {
      when: "refuses the first message for good",
      client: (zap) => ({
        ...zap.client,
        sendC2bMessage: () => Promise.reject(new ZapChatRejected(409, "zap-api returned 409")),
      }),
      keepsChat: null,
    },
    {
      when: "takes the first message but its answer is lost",
      client: (zap) => ({
        ...zap.client,
        sendC2bMessage: async (chatId, input) => {
          await zap.client.sendC2bMessage(chatId, input);
          throw new Error("connection reset");
        },
      }),
      keepsChat: "chat_1",
    },
    { when: "is not configured", client: () => null, keepsChat: null },
  ];

  it.each(cases)(
    "is kept when Zap $when, and the daily run delivers it and emails the vendor, once",
    async ({ client, keepsChat }) => {
      const db = db0();
      db.update(weddings)
        .set({ displayName: "Alex & Sam" })
        .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
        .run();
      const zap = fakeZapChats();
      const email = fakeEmail();
      const svc = createEnquiryService({
        zap: client(zap),
        sendEmail: email.sendEmail,
        ...LINKS,
      });
      const buffered = await routedAs("buffered", "open");
      const threads = await routedAs("thread", "open");
      let opened:
        | Exit.Exit<{ id: string; zapChatId: string | null; created: boolean }, unknown>
        | undefined;
      const logs = await captureLogs(async () => {
        opened = await run(db, svc.open(openInput()));
      });
      if (!opened || !Exit.isSuccess(opened)) throw new Error("open failed");
      const { id } = opened.value;
      expect(opened.value).toMatchObject({ zapChatId: null, created: true });
      expect(readEnquiry(db, id)).toMatchObject({
        routing: "thread",
        zapChatId: null,
        pendingBody: MESSAGE,
        handoffChatId: keepsChat,
        handoffUntil: null,
      });
      expect(await routedAs("buffered", "open")).toBe(buffered + 1);
      expect(await routedAs("thread", "open")).toBe(threads);
      expect(errorLines(logs)).toHaveLength(1);
      expect(errorLines(logs)[0]).toContain(id);
      expect(logs).not.toContain(MESSAGE);
      expect(email.sent).toEqual([]);

      const daily = () =>
        run(
          db,
          claimReviewService.sweep(zap.client, {
            resolveDisplays: everyoneHasAProfile,
            vendorMail: { sendEmail: email.sendEmail, enquiriesUrl: VENDOR_LINK },
          }),
        );
      await daily();
      await daily();
      const delivered = readEnquiry(db, id);
      expect(delivered).toMatchObject({ pendingBody: null, handoffChatId: null });
      expect([...zap.membersByChat.get(delivered.zapChatId!)!]).toEqual([ORGANISER_PROFILE_ID]);
      expect(zap.provisions.at(-1)!.title).toBe("Alex & Sam");
      expect(zap.posted).toEqual([
        {
          chatId: delivered.zapChatId!,
          senderProfileId: ORGANISER_PROFILE_ID,
          body: MESSAGE,
          side: "consumer",
        },
      ]);
      expect(email.sent.map((m) => [m.template, m.to])).toEqual([
        ["enquiry-new", "claimed@vendor.test"],
      ]);
    },
  );

  it("writes the status Zap answered on its error line", async () => {
    const db = db0();
    const zap = fakeZapChats();
    const svc = createEnquiryService({
      zap: {
        ...zap.client,
        sendC2bMessage: () => Promise.reject(new ZapChatRejected(409, "refused")),
      },
      sendEmail: fakeEmail().sendEmail,
      ...LINKS,
    });
    const logs = await captureLogs(() => run(db, svc.open(openInput())));
    expect(errorLines(logs)[0]).toContain("409");
  });
});

describe("enquiryService.reply: joining", () => {
  it.each([
    ["vendor", COLLEAGUE_PROFILE_ID, "business"],
    ["couple", COHOST_PROFILE_ID, "consumer"],
  ] as const)(
    "someone new on the %s side joins with their first message, which is sent once",
    async (side, profileId, zapSide) => {
      const { db, zap, svc, enquiry, chatId } = await openThread();
      const first = await run(db, svc.reply(replyFrom(enquiry, side, profileId)));
      expect(zap.calls).toEqual(["send", "join", "send"]);
      expect([...zap.membersByChat.get(chatId)!]).toEqual([ORGANISER_PROFILE_ID, profileId]);
      expect(zap.posted.slice(1)).toEqual([
        { chatId, senderProfileId: profileId, body: "Hello from this side", side: zapSide },
      ]);
      expect(Exit.isSuccess(first) && first.value).toEqual({
        id: "msg_2",
        side,
        mine: true,
        senderName: null,
        body: "Hello from this side",
        createdAt: expect.any(Number),
      });

      zap.calls.length = 0;
      await run(db, svc.reply(replyFrom(enquiry, side, profileId, { message: "And again" })));
      expect(zap.calls).toEqual(["send"]);
    },
  );

  const refusals = [
    { why: "an outage", error: () => new Error("zap-api returned 503") },
    { why: "a refusal", error: () => new ZapChatRejected(409, "zap-api returned 409") },
    {
      why: "no answer in time",
      error: () => new DOMException("The operation timed out.", "TimeoutError"),
    },
  ];
  const steps = [
    { step: "join", method: "addC2bMember" },
    { step: "message", method: "sendC2bMessage" },
  ] as const;

  it.each(steps.flatMap((step) => refusals.map((refusal) => Object.assign({}, step, refusal))))(
    "fails ZapUnavailable and changes no row when the $step meets $why",
    async ({ method, error }) => {
      const { db, zap, email, serviceWith, enquiry, stored } = await openThread();
      const svc = serviceWith({ ...zap.client, [method]: () => Promise.reject(error()) });
      const before = stored();
      let exit: Exit.Exit<unknown, unknown> | undefined;
      const logs = await captureLogs(async () => {
        exit = await run(db, svc.reply(replyFrom(enquiry, "vendor", COLLEAGUE_PROFILE_ID)));
      });
      expect(failureOf(exit!)).toBeInstanceOf(ZapUnavailable);
      expect(stored()).toEqual(before);
      expect(zap.posted).toHaveLength(1);
      expect(email.sent).toEqual([]);
      expect(errorLines(logs)).toHaveLength(1);
      expect(errorLines(logs)[0]).toContain(enquiry.id);
      expect(logs).not.toContain("Hello from this side");
    },
  );

  it("joins once, then fails ZapUnavailable, when Zap still refuses the sender after the join", async () => {
    const { db, zap, serviceWith, enquiry, stored } = await openThread();
    const svc = serviceWith({
      ...zap.client,
      addC2bMember: async () => {
        zap.calls.push("join");
      },
    });
    const before = stored();
    const exit = await run(db, svc.reply(replyFrom(enquiry, "vendor", COLLEAGUE_PROFILE_ID)));
    expect(failureOf(exit)).toBeInstanceOf(ZapUnavailable);
    expect(zap.calls).toEqual(["send", "join", "send"]);
    expect(stored()).toEqual(before);
  });

  it.each([
    ["vendor", COUPLE_LINK],
    ["couple", VENDOR_LINK],
  ] as const)(
    "a reply from the %s side emails the other side its own portal's link",
    async (side, link) => {
      const { db, email, svc, enquiry } = await openThread();
      await run(db, svc.reply(replyFrom(enquiry, side, ORGANISER_PROFILE_ID)));
      expect(email.sent.map((m) => (m.data as { threadUrl: string }).threadUrl)).toEqual([link]);
    },
  );
});

describe("enquiryService: an enquiry with no chat", () => {
  it("with a chat, fails ZapUnavailable for a reply from either side and a quote while no Zap is wired, and changes no row", async () => {
    const { db, email, serviceWith, enquiry, stored } = await openThread();
    const svc = serviceWith(null);
    const before = stored();
    for (const exit of [
      await run(db, svc.reply(replyFrom(enquiry, "couple", ORGANISER_PROFILE_ID))),
      await run(db, svc.reply(replyFrom(enquiry, "vendor", COLLEAGUE_PROFILE_ID))),
      await run(db, svc.quote(quoteOf(enquiry, COLLEAGUE_PROFILE_ID))),
    ]) {
      expect(failureOf(exit)).toBeInstanceOf(ZapUnavailable);
    }
    expect(stored()).toEqual(before);
    expect(email.sent).toEqual([]);
  });

  it("refuses a reply from either side and a quote, calls Zap for none, and changes no row", async () => {
    const { db, zap, svc, enquiry, stored } = await openThread();
    db.update(vendorEnquiries).set({ zapChatId: null, pendingBody: MESSAGE }).run();
    const waiting = readEnquiry(db, enquiry.id);
    const before = stored();
    for (const exit of [
      await run(db, svc.reply(replyFrom(waiting, "couple", ORGANISER_PROFILE_ID))),
      await run(db, svc.reply(replyFrom(waiting, "vendor", COLLEAGUE_PROFILE_ID))),
      await run(db, svc.quote(quoteOf(waiting, COLLEAGUE_PROFILE_ID))),
    ]) {
      expect(failureOf(exit)).toBeInstanceOf(EnquiryAwaitingVendor);
    }
    expect(zap.calls).toEqual([]);
    expect(stored()).toEqual(before);
  });

  it("shows the waiting message on the couple's side, theirs only for the host who sent it", async () => {
    const { db, svc, enquiry } = await openThread();
    db.update(vendorEnquiries).set({ zapChatId: null, pendingBody: MESSAGE }).run();
    const waiting = readEnquiry(db, enquiry.id);
    const read = async (reader: string) => {
      const exit = await run(db, svc.getMessages(waiting, reader));
      return Exit.isSuccess(exit) ? exit.value : null;
    };
    const pending = {
      id: "pending",
      side: "couple" as const,
      senderName: null,
      body: MESSAGE,
      createdAt: waiting.createdAt.epochMilliseconds,
    };
    expect(await read(ORGANISER_PROFILE_ID)).toEqual({
      messages: [{ ...pending, mine: true }],
      ended: false,
    });
    expect(await read(COHOST_PROFILE_ID)).toEqual({
      messages: [{ ...pending, mine: false }],
      ended: false,
    });
  });
});

describe("enquiryService: a chat Zap no longer has", () => {
  it("reads as ended, with an info line and no error", async () => {
    const { db, zap, svc, enquiry, chatId } = await openThread();
    zap.forget(chatId);
    let exit: Exit.Exit<unknown, unknown> | undefined;
    const logs = await captureLogs(async () => {
      exit = await run(db, svc.getMessages(enquiry, ORGANISER_PROFILE_ID));
    });
    expect(exit && Exit.isSuccess(exit) && exit.value).toEqual({ messages: [], ended: true });
    expect(errorLines(logs)).toEqual([]);
    expect(logs).toContain(enquiry.id);
  });

  it("does not read as ended when the read fails for another reason", async () => {
    const { db, zap, serviceWith, enquiry } = await openThread();
    for (const [error, status] of [
      [new ZapCallFailed(503, "zap-api GET returned 503"), "503"],
      [new ZapCallFailed(404, "zap-api GET returned 404"), "404"],
      [new DOMException("The operation timed out.", "TimeoutError"), "none"],
    ] as const) {
      const svc = serviceWith({ ...zap.client, listC2bMessages: () => Promise.reject(error) });
      let exit: Exit.Exit<unknown, unknown> | undefined;
      // eslint-disable-next-line no-await-in-loop
      const logs = await captureLogs(async () => {
        exit = await run(db, svc.getMessages(enquiry, ORGANISER_PROFILE_ID));
      });
      expect(failureOf(exit!)).toBeInstanceOf(ZapUnavailable);
      expect(errorLines(logs)).toHaveLength(1);
      expect(errorLines(logs)[0]).toContain(enquiry.id);
      expect(errorLines(logs)[0]).toContain(status);
      expect(logs).not.toContain(MESSAGE);
    }
  });

  it.each([404, 410])(
    "refuses a reply and a quote as ended on a %p, changing no row and logging no error",
    async (status) => {
      const { db, zap, email, serviceWith, enquiry, stored } = await openThread();
      const gone = () => Promise.reject(new ZapChatRejected(status, `zap-api returned ${status}`));
      const svc = serviceWith({ ...zap.client, sendC2bMessage: gone, addC2bMember: gone });
      const before = stored();
      const exits: Exit.Exit<unknown, unknown>[] = [];
      const logs = await captureLogs(async () => {
        exits.push(
          await run(db, svc.reply(replyFrom(enquiry, "couple", ORGANISER_PROFILE_ID))),
          await run(db, svc.quote(quoteOf(enquiry, COLLEAGUE_PROFILE_ID))),
        );
      });
      expect(exits.map(failureOf)).toEqual([
        expect.objectContaining({ _tag: "ConversationEnded" }),
        expect.objectContaining({ _tag: "ConversationEnded" }),
      ]);
      expect(stored()).toEqual(before);
      expect(email.sent).toEqual([]);
      expect(errorLines(logs)).toEqual([]);
    },
  );

  it("refuses a reply as ended when the chat goes between the refusal and the join", async () => {
    const { db, zap, serviceWith, enquiry, chatId, stored } = await openThread();
    const svc = serviceWith({
      ...zap.client,
      addC2bMember: async (chat, profileId) => {
        zap.forget(chatId);
        return zap.client.addC2bMember(chat, profileId);
      },
    });
    const before = stored();
    const exit = await run(db, svc.reply(replyFrom(enquiry, "vendor", COLLEAGUE_PROFILE_ID)));
    expect(failureOf(exit)).toMatchObject({ _tag: "ConversationEnded" });
    expect(stored()).toEqual(before);
  });
});

describe("enquiryService: a message sent again under its key", () => {
  const lostOnce = (client: ZapChatClient): ZapChatClient => {
    let lost = false;
    return {
      ...client,
      sendC2bMessage: async (chatId, input) => {
        const sent = await client.sendC2bMessage(chatId, input);
        if (lost) return sent;
        lost = true;
        throw new Error("connection reset");
      },
    };
  };

  it.each([
    ["vendor", COLLEAGUE_PROFILE_ID],
    ["couple", ORGANISER_PROFILE_ID],
  ] as const)(
    "a %s's reply whose answer was lost is in the thread once, and the retry answers it",
    async (side, profileId) => {
      const { db, zap, serviceWith, enquiry, chatId } = await openThread();
      zap.membersByChat.get(chatId)!.add(profileId);
      const svc = serviceWith(lostOnce(zap.client));
      const send = (over: Partial<Replying> = {}) =>
        run(db, svc.reply(replyFrom(enquiry, side, profileId, { key: "draft_1", ...over })));
      expect(failureOf(await send())).toBeInstanceOf(ZapUnavailable);

      const again = await send({ message: "Other words" });
      const [stored] = zap.messagesByChat.get(chatId)!.slice(1);
      expect(Exit.isSuccess(again) && again.value).toEqual({
        id: stored!.id,
        side,
        mine: true,
        senderName: null,
        body: "Hello from this side",
        createdAt: stored!.createdAt,
      });
      expect(zap.posted.map((m) => m.body)).toEqual([MESSAGE, "Hello from this side"]);

      expect(Exit.isSuccess(await send({ key: "draft_2" }))).toBe(true);
      expect(Exit.isSuccess(await send({ key: undefined }))).toBe(true);
      expect(Exit.isSuccess(await send({ key: undefined }))).toBe(true);
      expect(zap.posted).toHaveLength(5);
    },
  );

  it("a quote whose answer was lost is in the thread once, and the retry answers its message", async () => {
    const { db, zap, serviceWith, enquiry, chatId } = await openThread();
    const svc = serviceWith(lostOnce(zap.client));
    const quote = () =>
      run(
        db,
        svc.quote({
          ...quoteOf(readEnquiry(db, enquiry.id), COLLEAGUE_PROFILE_ID),
          seenMinor: null,
          key: "draft_1",
        }),
      );
    expect(failureOf(await quote())).toBeInstanceOf(ZapUnavailable);
    const again = await quote();
    const stored = zap.messagesByChat.get(chatId)!.at(-1)!;
    expect(Exit.isSuccess(again) && again.value).toEqual({
      enquiry: expect.objectContaining({ id: enquiry.id, status: "quoted", quotedMinor: 250_000 }),
      message: {
        id: stored.id,
        side: "vendor",
        mine: true,
        senderName: null,
        body: "Quote: A$2,500.00",
        createdAt: stored.createdAt,
      },
    });
    expect(zap.posted.map((m) => m.body)).toEqual([MESSAGE, "Quote: A$2,500.00"]);
    expect(crmRows(db, CLAIMED_VENDOR_ID).map((row) => row.quotedMinor)).toEqual([250_000]);
  });

  it("a quote whose answer was lost does not go in over a colleague's that followed it, until its sender has seen theirs", async () => {
    const { db, zap, serviceWith, enquiry } = await openThread();
    const svc = serviceWith(lostOnce(zap.client));
    const quote = (profileId: string, amountMinor: number, seenMinor: number | null) =>
      run(
        db,
        svc.quote({
          ...quoteOf(readEnquiry(db, enquiry.id), profileId),
          amountMinor,
          seenMinor,
          key: "draft_1",
        }),
      );
    const prices = () => [
      enquiryRows(db)[0]!.quotedMinor,
      crmRows(db, CLAIMED_VENDOR_ID)[0]!.quotedMinor,
    ];
    const said = () => zap.posted.map((m) => m.body).slice(1);
    expect(failureOf(await quote(COLLEAGUE_PROFILE_ID, 80_000, null))).toBeInstanceOf(
      ZapUnavailable,
    );
    expect(Exit.isSuccess(await quote(VENDOR_PROFILE_ID, 90_000, 80_000))).toBe(true);

    expect(failureOf(await quote(COLLEAGUE_PROFILE_ID, 80_000, null))).toMatchObject({
      _tag: "QuoteChanged",
      quotedMinor: 90_000,
    });
    expect(prices()).toEqual([90_000, 90_000]);
    expect(said()).toEqual(["Quote: A$800.00", "Quote: A$900.00"]);

    expect(Exit.isSuccess(await quote(COLLEAGUE_PROFILE_ID, 80_000, 90_000))).toBe(true);
    expect(prices()).toEqual([80_000, 80_000]);
    expect(said()).toEqual(["Quote: A$800.00", "Quote: A$900.00", "Quote: A$800.00"]);
  });

  it("another amount under the key of a quote whose answer was lost is another quote", async () => {
    const { db, zap, serviceWith, enquiry } = await openThread();
    const svc = serviceWith(lostOnce(zap.client));
    const quote = (amountMinor: number) =>
      run(
        db,
        svc.quote({
          ...quoteOf(readEnquiry(db, enquiry.id), COLLEAGUE_PROFILE_ID),
          amountMinor,
          key: "draft_1",
        }),
      );
    expect(failureOf(await quote(250_000))).toBeInstanceOf(ZapUnavailable);
    const changed = await quote(300_000);
    expect(Exit.isSuccess(changed) && changed.value).toMatchObject({
      enquiry: { quotedMinor: 300_000 },
      message: { body: "Quote: A$3,000.00" },
    });
    expect(zap.posted.map((m) => m.body).slice(1)).toEqual([
      "Quote: A$2,500.00",
      "Quote: A$3,000.00",
    ]);
    expect(crmRows(db, CLAIMED_VENDOR_ID).map((row) => row.quotedMinor)).toEqual([300_000]);
  });

  it("answers with the words that were sent when Zap does not give back the ones it stored", async () => {
    const { db, zap, serviceWith, enquiry } = await openThread();
    const svc = serviceWith({
      ...zap.client,
      sendC2bMessage: () => Promise.resolve({ messageId: "msg_old", createdAt: 1700 }),
    });
    const reply = await run(db, svc.reply(replyFrom(enquiry, "couple", ORGANISER_PROFILE_ID)));
    expect(Exit.isSuccess(reply) && reply.value).toMatchObject({
      id: "msg_old",
      body: "Hello from this side",
    });
  });

  it("the first message goes under its enquiry's id", async () => {
    const { zap, enquiry } = await openThread();
    expect(zap.keys).toEqual([enquiry.id]);
  });
});

describe("enquiryService.quote: joining", () => {
  it("joins, then sends the quote from the vendor's side and links the couple to their enquiries", async () => {
    const { db, zap, email, svc, enquiry, chatId } = await openThread();
    const exit = await run(db, svc.quote(quoteOf(enquiry, COLLEAGUE_PROFILE_ID)));
    expect(Exit.isSuccess(exit)).toBe(true);
    expect(zap.calls).toEqual(["join", "send"]);
    expect(zap.posted.at(-1)).toMatchObject({
      chatId,
      senderProfileId: COLLEAGUE_PROFILE_ID,
      side: "business",
    });
    expect(email.sent.map((m) => (m.data as { threadUrl: string }).threadUrl)).toEqual([
      COUPLE_LINK,
    ]);
  });

  it("stores nothing when the join is refused", async () => {
    const { db, zap, serviceWith, enquiry, stored } = await openThread();
    const svc = serviceWith({
      ...zap.client,
      addC2bMember: () => Promise.reject(new Error("zap-api returned 422")),
    });
    const before = stored();
    const exit = await run(db, svc.quote(quoteOf(enquiry, COLLEAGUE_PROFILE_ID)));
    expect(failureOf(exit)).toBeInstanceOf(ZapUnavailable);
    expect(stored()).toEqual(before);
    expect(zap.calls).toEqual([]);
  });

  it("stands when its message is refused after the join, and sending it again leaves one price and one message", async () => {
    const { db, zap, email, svc, serviceWith, enquiry } = await openThread();
    const mute = serviceWith({
      ...zap.client,
      sendC2bMessage: () => Promise.reject(new Error("zap-api returned 503")),
    });
    const prices = () => [
      enquiryRows(db).map((row) => [row.quotedMinor, row.status]),
      crmRows(db, CLAIMED_VENDOR_ID).map((row) => row.quotedMinor),
    ];
    const quoted: ReturnType<typeof prices> = [[[250_000, "quoted"]], [250_000]];

    const refused = await run(db, mute.quote(quoteOf(enquiry, COLLEAGUE_PROFILE_ID)));
    expect(failureOf(refused)).toBeInstanceOf(ZapUnavailable);
    expect(prices()).toEqual(quoted);
    expect(email.sent).toEqual([]);

    const again = await run(db, svc.quote(quoteOf(enquiry, COLLEAGUE_PROFILE_ID)));
    expect(Exit.isSuccess(again)).toBe(true);
    expect(prices()).toEqual(quoted);
    expect(zap.posted.filter((m) => m.body.startsWith("Quote:"))).toHaveLength(1);
  });

  const quotedAs = (db: TestDb) => [
    enquiryRows(db).map((row) => [row.quotedMinor, row.status]),
    crmRows(db, CLAIMED_VENDOR_ID).map((row) => row.quotedMinor),
  ];
  const colleagueQuotes = (db: TestDb, quotedMinor: number) => {
    db.update(vendorEnquiries).set({ quotedMinor, status: "quoted" }).run();
    db.update(vendors).set({ quotedMinor }).run();
  };
  const QUOTE_WRITE = /^update "vendor_enquiries" set .*"quoted_minor"/;

  it.each([
    ["the first price", null],
    ["a price in place of an older one", 100_000],
  ])(
    "is refused with the colleague's price when theirs was stored as %s after this one read the enquiry",
    async (_, before) => {
      const { db, zap, svc, enquiry } = await openThread();
      if (before !== null) colleagueQuotes(db, before);
      const read = readEnquiry(db, enquiry.id);
      beforeStatement(db, QUOTE_WRITE, () => colleagueQuotes(db, 900_000));

      const exit = await run(db, svc.quote(quoteOf(read, COLLEAGUE_PROFILE_ID)));
      expect(failureOf(exit)).toMatchObject({ _tag: "QuoteChanged", quotedMinor: 900_000 });
      expect(quotedAs(db)).toEqual([[[900_000, "quoted"]], [900_000]]);
      expect(zap.posted.map((m) => m.body)).toEqual([MESSAGE]);

      const again = await run(
        db,
        svc.quote(quoteOf(readEnquiry(db, enquiry.id), COLLEAGUE_PROFILE_ID)),
      );
      expect(Exit.isSuccess(again)).toBe(true);
      expect(quotedAs(db)).toEqual([[[250_000, "quoted"]], [250_000]]);
    },
  );

  it.each([null, 70_000])(
    "is refused with a colleague's price its sender never saw, having seen %p",
    async (seenMinor) => {
      const { db, zap, svc, enquiry } = await openThread();
      colleagueQuotes(db, 900_000);
      const read = readEnquiry(db, enquiry.id);
      const exit = await run(db, svc.quote({ ...quoteOf(read, COLLEAGUE_PROFILE_ID), seenMinor }));
      expect(failureOf(exit)).toMatchObject({ _tag: "QuoteChanged", quotedMinor: 900_000 });
      expect(quotedAs(db)).toEqual([[[900_000, "quoted"]], [900_000]]);
      expect(zap.posted.map((m) => m.body)).toEqual([MESSAGE]);
    },
  );

  const takenBack = (db: TestDb) => {
    db.update(vendorEnquiries).set({ quotedMinor: null, status: "open" }).run();
    db.update(vendors).set({ quotedMinor: null }).run();
  };

  it.each([
    ["is sent when", false, 250_000],
    ["is not sent, and is to be tried again, when another follows and", true, 900_000],
  ])("%s the price in its way is taken back before it is read", async (_, another, stands) => {
    const { db, zap, svc, enquiry } = await openThread();
    beforeStatement(db, QUOTE_WRITE, () => colleagueQuotes(db, 900_000));
    beforeStatement(db, /^select "weddings"\."currency"/, () => {
      takenBack(db);
      if (another) beforeStatement(db, QUOTE_WRITE, () => colleagueQuotes(db, 900_000));
    });
    const exit = await run(db, svc.quote(quoteOf(enquiry, COLLEAGUE_PROFILE_ID)));
    if (another) expect(failureOf(exit)).toBeInstanceOf(ZapUnavailable);
    else expect(Exit.isSuccess(exit)).toBe(true);
    expect(quotedAs(db)).toEqual([[[stands, "quoted"]], [stands]]);
    expect(zap.posted).toHaveLength(another ? 1 : 2);
  });

  it.each([
    ["the same price was stored", (db: TestDb) => colleagueQuotes(db, 250_000)],
    ["the price it read was taken back", takenBack],
  ])("is sent when %s after this one read the enquiry", async (_, meanwhile) => {
    const { db, zap, svc, enquiry } = await openThread();
    colleagueQuotes(db, 100_000);
    const read = readEnquiry(db, enquiry.id);
    beforeStatement(db, QUOTE_WRITE, () => meanwhile(db));
    const exit = await run(db, svc.quote(quoteOf(read, COLLEAGUE_PROFILE_ID)));
    expect(Exit.isSuccess(exit)).toBe(true);
    expect(quotedAs(db)).toEqual([[[250_000, "quoted"]], [250_000]]);
    expect(zap.posted.at(-1)!.body).toBe("Quote: A$2,500.00");
  });

  it.each([
    ["none was sent", null, null],
    ["the couple keeps another price for the vendor", 100_000, 80_000],
  ])(
    "leaves the prices as they were when the chat goes before its message, and %s",
    async (_, quotedMinor, crmPrice) => {
      const { db, zap, email, serviceWith, enquiry, chatId, stored } = await openThread();
      if (quotedMinor !== null) colleagueQuotes(db, quotedMinor);
      db.update(vendors).set({ quotedMinor: crmPrice }).run();
      const before = stored();
      const svc = serviceWith({
        ...zap.client,
        addC2bMember: async (chat, profileId) => {
          await zap.client.addC2bMember(chat, profileId);
          zap.forget(chatId);
        },
      });
      const exit = await run(
        db,
        svc.quote(quoteOf(readEnquiry(db, enquiry.id), COLLEAGUE_PROFILE_ID)),
      );
      expect(failureOf(exit)).toMatchObject({ _tag: "ConversationEnded" });
      const prices = (rows: ReturnType<typeof stored>) =>
        rows.map((table) => table.map(({ updatedAt: _at, ...row }) => row));
      expect(prices(stored())).toEqual(prices(before));
      expect(email.sent).toEqual([]);
    },
  );

  it("takes back only its own price when the chat goes before its message", async () => {
    const { db, zap, serviceWith, enquiry } = await openThread();
    const svc = serviceWith({
      ...zap.client,
      sendC2bMessage: () => {
        colleagueQuotes(db, 900_000);
        return Promise.reject(new ZapChatRejected(404, "zap-api returned 404"));
      },
    });
    const exit = await run(db, svc.quote(quoteOf(enquiry, COLLEAGUE_PROFILE_ID)));
    expect(failureOf(exit)).toMatchObject({ _tag: "ConversationEnded" });
    expect(quotedAs(db)).toEqual([[[900_000, "quoted"]], [900_000]]);
  });

  it("answers the vendor without the couple's profile id", async () => {
    const { db, svc, enquiry } = await openThread();
    const exit = await run(db, svc.quote(quoteOf(enquiry, COLLEAGUE_PROFILE_ID)));
    expect(Exit.isSuccess(exit) && exit.value).toMatchObject({
      enquiry: { id: enquiry.id, status: "quoted" },
    });
    expect(JSON.stringify(exit)).not.toContain(ORGANISER_PROFILE_ID);
  });
});

describe("enquiryService.getMessages: sides and names", () => {
  const NAMES: Record<string, { handle: string; displayName: string | null }> = {
    [ORGANISER_PROFILE_ID]: { handle: "alex", displayName: "Alex" },
    [COHOST_PROFILE_ID]: { handle: "sam", displayName: "Sam" },
    [COLLEAGUE_PROFILE_ID]: { handle: "rosa", displayName: "Rosa" },
    [VENDOR_PROFILE_ID]: { handle: "bloom", displayName: null },
  };

  function fakeNames() {
    const asked: string[][] = [];
    const resolve: OsnProfileDisplayResolver = async (profileIds) => {
      asked.push([...profileIds]);
      return new Map(
        profileIds.flatMap((id) => (NAMES[id] ? [[id, { ...NAMES[id], avatarUrl: null }]] : [])),
      );
    };
    return { asked, resolve };
  }

  async function busyThread(resolveDisplays?: OsnProfileDisplayResolver) {
    const thread = await openThread(resolveDisplays);
    const say = (side: Replying["side"], profileId: string, message: string) =>
      run(thread.db, thread.svc.reply(replyFrom(thread.enquiry, side, profileId, { message })));
    await say("couple", COHOST_PROFILE_ID, "sam as couple");
    await say("vendor", COLLEAGUE_PROFILE_ID, "rosa as vendor");
    await say("vendor", VENDOR_PROFILE_ID, "bloom as vendor");
    await say("vendor", ORGANISER_PROFILE_ID, "alex as vendor");
    await say("vendor", "usr_nameless", "nameless as vendor");
    return thread;
  }

  const readAs = async (
    thread: Awaited<ReturnType<typeof openThread>>,
    reader: string,
    svc = thread.svc,
  ) => {
    const exit = await run(thread.db, svc.getMessages(thread.enquiry, reader));
    if (!Exit.isSuccess(exit)) throw new Error("getMessages failed");
    return exit.value.messages;
  };

  it("sides each message by where it was sent from, and names the vendor's senders only", async () => {
    const names = fakeNames();
    const thread = await busyThread(names.resolve);
    const messages = await readAs(thread, ORGANISER_PROFILE_ID);
    expect(messages.toReversed().map((m) => [m.body, m.side, m.mine, m.senderName])).toEqual([
      [MESSAGE, "couple", true, null],
      ["sam as couple", "couple", false, null],
      ["rosa as vendor", "vendor", false, "Rosa"],
      ["bloom as vendor", "vendor", false, "@bloom"],
      ["alex as vendor", "vendor", true, "Alex"],
      ["nameless as vendor", "vendor", false, null],
    ]);
    for (const message of messages) {
      expect(Object.keys(message).toSorted()).toEqual([
        "body",
        "createdAt",
        "id",
        "mine",
        "senderName",
        "side",
      ]);
    }
    expect(names.asked.map((ids) => ids.toSorted())).toEqual([
      [COLLEAGUE_PROFILE_ID, "usr_nameless", ORGANISER_PROFILE_ID, VENDOR_PROFILE_ID].toSorted(),
    ]);
  });

  it("asks for no name when only the couple has written", async () => {
    const names = fakeNames();
    const thread = await openThread(names.resolve);
    expect((await readAs(thread, COLLEAGUE_PROFILE_ID)).map((m) => m.senderName)).toEqual([null]);
    expect(names.asked).toEqual([]);
  });

  it.each([
    ["rejects", () => Promise.reject(new Error("osn down"))],
    [
      "throws",
      () => {
        throw new Error("osn down");
      },
    ],
  ] as const)("answers every message with no name when the lookup %s", async (_label, resolve) => {
    const thread = await busyThread(resolve);
    const messages = await readAs(thread, ORGANISER_PROFILE_ID);
    expect(messages).toHaveLength(6);
    expect(messages.every((m) => m.senderName === null)).toBe(true);
  });

  it("answers with no names, and one warning, once the lookup has taken 2 seconds", async () => {
    const asked = Promise.withResolvers<void>();
    const thread = await busyThread(() => {
      asked.resolve();
      return new Promise(() => {});
    });
    let settledEarly: boolean | undefined;
    let messages: readonly { senderName: string | null }[] = [];
    const logs = await captureLogs(async () => {
      messages = await Effect.runPromise(
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(
            thread.svc.getMessages(thread.enquiry, ORGANISER_PROFILE_ID),
          );
          yield* Effect.promise(() => asked.promise);
          yield* TestClock.adjust("1999 millis");
          settledEarly = fiber.pollUnsafe() !== undefined;
          yield* TestClock.adjust("1 millis");
          return (yield* Fiber.join(fiber)).messages;
        }).pipe(Effect.provideService(DbService, thread.db), Effect.provide(TestClock.layer())),
      );
    });
    expect(settledEarly).toBe(false);
    expect(messages).toHaveLength(6);
    expect(messages.every((m) => m.senderName === null)).toBe(true);
    expect(logs.split("\n").filter((line) => line.includes("WARN"))).toHaveLength(1);
    expect(errorLines(logs)).toEqual([]);
  });

  it("stops the lookup itself once 2 seconds have passed, through the cache in front of it", async () => {
    let signal: AbortSignal | undefined;
    const asked = Promise.withResolvers<void>();
    const thread = await busyThread(
      cacheProfileDisplayResolver((_profileIds, options) => {
        signal = options?.signal;
        asked.resolve();
        return new Promise(() => {});
      }),
    );
    let stoppedEarly: boolean | undefined;
    await captureLogs(async () => {
      await Effect.runPromise(
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(
            thread.svc.getMessages(thread.enquiry, ORGANISER_PROFILE_ID),
          );
          yield* Effect.promise(() => asked.promise);
          yield* TestClock.adjust("1999 millis");
          stoppedEarly = signal?.aborted;
          yield* TestClock.adjust("1 millis");
          yield* Fiber.join(fiber);
        }).pipe(Effect.provideService(DbService, thread.db), Effect.provide(TestClock.layer())),
      );
    });
    expect(stoppedEarly).toBe(false);
    expect(signal?.aborted).toBe(true);
  });

  it("sides a page with no sides by who opened the enquiry, and names nobody", async () => {
    const names = fakeNames();
    const thread = await busyThread(names.resolve);
    const older = thread.serviceWith({
      ...thread.zap.client,
      listC2bMessages: async (chatId, opts) => {
        const page = await thread.zap.client.listC2bMessages(chatId, opts);
        return { messages: page.messages.map((m) => Object.assign({}, m, { side: null })) };
      },
    });
    const messages = await readAs(thread, COLLEAGUE_PROFILE_ID, older);
    expect(messages.toReversed().map((m) => [m.body, m.side, m.senderName])).toEqual([
      [MESSAGE, "couple", null],
      ["sam as couple", "vendor", null],
      ["rosa as vendor", "vendor", null],
      ["bloom as vendor", "vendor", null],
      ["alex as vendor", "couple", null],
      ["nameless as vendor", "vendor", null],
    ]);
    expect(names.asked).toEqual([]);
  });

  it("keeps the couple's messages on their side after the sender removed their Cire data", async () => {
    const thread = await openThread(fakeNames().resolve);
    thread.db.update(vendorEnquiries).set({ createdBy: DELETED_PROFILE }).run();
    const enquiry = readEnquiry(thread.db, thread.enquiry.id);
    for (const reader of [COHOST_PROFILE_ID, COLLEAGUE_PROFILE_ID]) {
      const exit = await run(thread.db, thread.svc.getMessages(enquiry, reader));
      expect(Exit.isSuccess(exit) && exit.value.messages).toMatchObject([
        { body: MESSAGE, side: "couple", mine: false, senderName: null },
      ]);
    }
  });
});

const HOLD_BEGINS = Temporal.Instant.from("2027-03-01T04:00:00Z").epochMilliseconds;
const atHour = (hours: number) => setSystemTime(HOLD_BEGINS + hours * 3_600_000);
const instantAt = (hours: number) =>
  Temporal.Instant.fromEpochMilliseconds(HOLD_BEGINS + hours * 3_600_000);

const sendRows = (db: TestDb) =>
  db
    .select()
    .from(vendorEnquirySends)
    .orderBy(vendorEnquirySends.weddingId, vendorEnquirySends.directoryVendorId)
    .all();
const sendTimes = (db: TestDb) =>
  sendRows(db).map((row) => [row.openedAt.toString(), row.emailAt?.toString() ?? null]);
const emailAtOf = (db: TestDb, directoryVendorId: string) =>
  sendRows(db)
    .find((row) => row.directoryVendorId === directoryVendorId)
    ?.emailAt?.toString() ?? null;

const recordSend = (
  db: TestDb,
  directoryVendorId: string,
  openedAt: Temporal.Instant,
  emailAt: Temporal.Instant | null = null,
  weddingId = BOOTSTRAP_WEDDING_ID,
) =>
  db.insert(vendorEnquirySends).values({ weddingId, directoryVendorId, openedAt, emailAt }).run();

const recordOpenings = (db: TestDb, count: number, openedAt: Temporal.Instant) => {
  for (let n = 0; n < count; n++) recordSend(db, `dv_sent_${n}`, openedAt);
};

interface MailingOptions {
  outcomes?: ReadonlyArray<EmailOutcome | (() => Effect.Effect<EmailOutcome>)>;
  subscribed?: boolean;
  zap?: ZapChatClient | null;
}

function mailing(db: TestDb, options: MailingOptions = {}) {
  const outcomes = options.outcomes ?? ["taken"];
  const chats = fakeZapChats();
  const zap = options.zap === undefined ? chats.client : options.zap;
  const sent: string[] = [];
  const heldAtSend: Array<string | null> = [];
  const sendEmail = (msg: SendEmailInput): Effect.Effect<EmailOutcome> =>
    Effect.suspend(() => {
      const outcome = outcomes[Math.min(sent.length, outcomes.length - 1)]!;
      sent.push(msg.to);
      heldAtSend.push(
        sendRows(db)
          .find((row) => row.emailAt !== null)
          ?.emailAt?.toString() ?? null,
      );
      return typeof outcome === "function" ? outcome() : Effect.succeed(outcome);
    });
  const gate = {
    billing: createBillingClient(
      fakeBillingBinding(checkAnswers(options.subscribed ? "yes" : "no")).binding,
      BILLING_ISSUER,
    ),
    enforced: options.subscribed !== undefined,
  };
  const svc = createEnquiryService({
    zap,
    sendEmail,
    ...LINKS,
    gate,
    organiserEmail: fakeLookup().lookup,
  });
  const daily = () =>
    run(
      db,
      claimReviewService.sweep(zap, {
        resolveDisplays: everyoneHasAProfile,
        gate,
        vendorMail: { sendEmail, enquiriesUrl: VENDOR_LINK },
        emailOnly: { sendEmail, lookup: fakeLookup().lookup },
      }),
    );
  return { svc, chats, sent, heldAtSend, daily };
}

const refusingChats = (): ZapChatClient => ({
  ...fakeZapChats().client,
  provisionC2bChat: () => Promise.reject(new Error("zap-api returned 503")),
});

describe("enquiryService.open: 20 new enquiries in 24 hours, and one to a listing", () => {
  afterEach(() => {
    setSystemTime();
  });

  const refusalOf = async (
    db: TestDb,
    opening: ReturnType<typeof openInput>,
    mail: ReturnType<typeof mailing>,
  ) => {
    const refused = failureOf(await run(db, mail.svc.open(opening)));
    expect(refused).toMatchObject({ _tag: "EnquiryRefused" });
    const { reason, nextAt } = refused as EnquiryRefused;
    return [reason, nextAt.toString()];
  };

  it("opens the 20th and records it, and refuses a 21st", async () => {
    atHour(0);
    const db = db0();
    recordOpenings(db, 19, instantAt(-2));
    const mail = mailing(db);
    const opened = await run(db, mail.svc.open(openInput()));
    expect(Exit.isSuccess(opened) && opened.value.created).toBe(true);
    expect(sendRows(db)).toHaveLength(20);

    const second = openInput({ directoryVendorId: UNCLAIMED_VENDOR_ID });
    expect(await refusalOf(db, second, mail)).toEqual(["limit", instantAt(22).toString()]);
    expect(enquiryRows(db)).toHaveLength(1);
    expect(sendRows(db)).toHaveLength(20);
    expect(mail.sent).toEqual(["claimed@vendor.test"]);
    expect(mail.chats.provisions).toHaveLength(1);
  });

  it("opens one at the moment the refusal named", async () => {
    atHour(0);
    const db = db0();
    recordOpenings(db, 20, instantAt(-2));
    atHour(22);
    const opened = await run(db, mailing(db).svc.open(openInput()));
    expect(Exit.isSuccess(opened) && opened.value.created).toBe(true);
  });

  it("refuses a listing written to in the last 24 hours whose enquiry is gone, then opens one and sends one email", async () => {
    atHour(0);
    const db = db0();
    recordSend(db, UNCLAIMED_VENDOR_ID, instantAt(-6), instantAt(-1));
    const mail = mailing(db);
    const input = openInput({ directoryVendorId: UNCLAIMED_VENDOR_ID });
    expect(await refusalOf(db, input, mail)).toEqual(["recent", instantAt(23).toString()]);
    expect(enquiryRows(db)).toEqual([]);
    expect(mail.sent).toEqual([]);

    atHour(23);
    const opened = await run(db, mail.svc.open(input));
    expect(Exit.isSuccess(opened) && opened.value.created).toBe(true);
    expect(mail.sent).toEqual(["unclaimed@vendor.test"]);
    expect(sendTimes(db)).toEqual([[instantAt(23).toString(), instantAt(23).toString()]]);
  });

  const WITH_DETAILS = [
    ["with details", { guestCount: 120 }],
    ["without details", undefined],
  ] as const;

  it.each(WITH_DETAILS)(
    "refuses the enquiry %s that another one of the 20 overtook, emailing nobody",
    async (_, details) => {
      atHour(0);
      const db = db0();
      recordOpenings(db, 19, instantAt(-2));
      beforeStatement(db, /^insert into "vendor_enquiries"/, () =>
        recordSend(db, "dv_overtook", instantAt(0)),
      );
      const mail = mailing(db);
      const input = openInput({ directoryVendorId: UNCLAIMED_VENDOR_ID, stored: null, details });
      expect(await refusalOf(db, input, mail)).toEqual(["limit", instantAt(22).toString()]);
      expect(enquiryRows(db)).toEqual([]);
      expect(sendRows(db)).toHaveLength(20);
      expect(mail.sent).toEqual([]);
    },
  );

  it.each(WITH_DETAILS)(
    "answers the enquiry the other open of the same listing stored and recorded, for one %s",
    async (_, details) => {
      atHour(0);
      const db = db0();
      recordOpenings(db, 19, instantAt(-2));
      const rival = mailing(db);
      const second = mailing(db);
      const input = openInput({ directoryVendorId: UNCLAIMED_VENDOR_ID, stored: null });
      expect(Exit.isSuccess(await run(db, rival.svc.open(input)))).toBe(true);
      const [stored] = enquiryRows(db);
      const exit = await run(db, second.svc.open({ ...input, details }));
      if (details) expect(failureOf(exit)).toMatchObject({ _tag: "AlreadyEnquired" });
      else
        expect(Exit.isSuccess(exit) && exit.value).toMatchObject({
          id: stored!.id,
          created: false,
        });
      expect(enquiryRows(db)).toEqual([stored!]);
      expect(sendRows(db)).toHaveLength(20);
      expect(second.sent).toEqual([]);
    },
  );

  it("dies when nothing was stored, nothing is stored and nothing refuses it", async () => {
    atHour(0);
    const db = db0();
    beforeStatement(db, /^insert into "vendor_enquiries"/, () => {
      recordOpenings(db, 20, instantAt(-1));
      beforeStatement(db, /from \(select 1\)/, () => {
        db.delete(vendorEnquirySends).run();
      });
    });
    const mail = mailing(db);
    const exit = await run(db, mail.svc.open(openInput({ stored: null })));
    expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
    expect(mail.sent).toEqual([]);
  });

  it("deletes the wedding's records that limit nothing any more, and no other", async () => {
    atHour(0);
    const db = db0();
    insertWedding(db, { id: "wed_second", slug: "wed-second", displayName: "Jo & Lee" });
    recordSend(db, "dv_a_old", instantAt(-24));
    recordSend(db, "dv_b_old_and_emailed", instantAt(-50), instantAt(-24));
    recordSend(db, "dv_c_emailed_since", instantAt(-50), instantAt(-23));
    recordSend(db, "dv_d_opened_since", instantAt(-23));
    recordSend(db, "dv_a_old", instantAt(-24), null, "wed_second");
    expect(Exit.isSuccess(await run(db, mailing(db).svc.open(openInput())))).toBe(true);
    expect(sendRows(db).map((row) => [row.weddingId, row.directoryVendorId])).toEqual(
      [
        [BOOTSTRAP_WEDDING_ID, "dv_c_emailed_since"],
        [BOOTSTRAP_WEDDING_ID, CLAIMED_VENDOR_ID],
        [BOOTSTRAP_WEDDING_ID, "dv_d_opened_since"],
        ["wed_second", "dv_a_old"],
      ].toSorted(),
    );
  });

  it.each([
    ["the enquiry", "vendor_enquiries"],
    ["its record", "vendor_enquiry_sends"],
  ])("changes nothing when %s cannot be stored, so that a retry opens it", async (_, table) => {
    atHour(0);
    const db = db0();
    recordOpenings(db, 19, instantAt(-2));
    recordSend(db, "dv_old", instantAt(-24));
    const before = sendRows(db);
    db.run(
      `CREATE TRIGGER refused BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT, 'refused'); END`,
    );
    const mail = mailing(db);
    const exit = await run(db, mail.svc.open(openInput()));
    expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
    expect(enquiryRows(db)).toEqual([]);
    expect(sendRows(db)).toEqual(before);
    expect(mail.sent).toEqual([]);

    db.run("DROP TRIGGER refused");
    const retried = await run(db, mail.svc.open(openInput()));
    expect(Exit.isSuccess(retried) && retried.value.created).toBe(true);
    expect(sendRows(db)).toHaveLength(20);
  });
});

describe("enquiryService.open: when its vendor was emailed", () => {
  afterEach(() => {
    setSystemTime();
  });

  it.each<[string, string, { address?: boolean } & MailingOptions, boolean]>([
    ["an enquiry routed by email", CLAIMED_VENDOR_ID, { subscribed: false }, true],
    ["an enquiry to a listing nobody owns", UNCLAIMED_VENDOR_ID, {}, true],
    [
      "an enquiry to a listing nobody owns, with no address",
      UNCLAIMED_VENDOR_ID,
      { address: false },
      false,
    ],
    ["an enquiry that opened a chat", CLAIMED_VENDOR_ID, { subscribed: true }, true],
    [
      "an enquiry that opened a chat with a listing with no address",
      CLAIMED_VENDOR_ID,
      { subscribed: true, address: false },
      false,
    ],
    [
      "an enquiry Zap did not take",
      CLAIMED_VENDOR_ID,
      { subscribed: true, zap: refusingChats() },
      false,
    ],
    ["an enquiry with no vendor chat wired", CLAIMED_VENDOR_ID, { zap: null }, false],
  ])("is recorded, before the email leaves, for %s", async (_, id, options, emails) => {
    atHour(0);
    const db = db0();
    const { address = true, ...mailOptions } = options;
    const mail = mailing(db, mailOptions);
    const listing = LISTING_BY_VENDOR_ID[id]!;
    const input = openInput({
      directoryVendorId: id,
      listing: address ? listing : { ...listing, email: null, leadForwardEmail: null },
    });
    expect(Exit.isSuccess(await run(db, mail.svc.open(input)))).toBe(true);
    expect(sendRows(db)).toEqual([
      {
        weddingId: BOOTSTRAP_WEDDING_ID,
        directoryVendorId: id,
        openedAt: instantAt(0),
        emailAt: emails ? instantAt(0) : null,
      },
    ]);
    expect(mail.heldAtSend).toEqual(emails ? [instantAt(0).toString()] : []);
  });

  const LISTINGS = [
    ["routed by email", CLAIMED_VENDOR_ID, { subscribed: false }],
    ["to a listing nobody owns", UNCLAIMED_VENDOR_ID, {}],
    ["that opened a chat", CLAIMED_VENDOR_ID, { subscribed: true }],
  ] as const;

  it.each(
    LISTINGS.flatMap(([enquiry, id, options]) =>
      (
        [
          ["taken", true],
          ["refused", false],
          ["unknown", true],
        ] as const
      ).map(([outcome, holds]) => ({ enquiry, id, options, outcome, holds })),
    ),
  )(
    "holds the next one back after an email $enquiry that was $outcome: $holds",
    async ({ id, options, outcome, holds }) => {
      atHour(0);
      const db = db0();
      const mail = mailing(db, { ...options, outcomes: [outcome] });
      await captureLogs(() => run(db, mail.svc.open(openInput({ directoryVendorId: id }))));
      expect(mail.sent).toHaveLength(1);
      expect(sendTimes(db)).toEqual([
        [instantAt(0).toString(), holds ? instantAt(0).toString() : null],
      ]);
    },
  );

  it("holds the next one back when the email ran out of its 5 seconds", async () => {
    const db = db0();
    const started = Promise.withResolvers<void>();
    const never = () => {
      started.resolve();
      return Effect.never;
    };
    const mail = mailing(db, { subscribed: false, outcomes: [never] });
    await captureLogs(() =>
      Effect.runPromise(
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(mail.svc.open(openInput()));
          yield* Effect.promise(() => started.promise);
          yield* TestClock.adjust("5 seconds");
          return yield* Fiber.join(fiber);
        }).pipe(Effect.provideService(DbService, db), Effect.provide(TestClock.layer())),
      ),
    );
    expect(emailAtOf(db, CLAIMED_VENDOR_ID)).not.toBeNull();
    expect(enquiryRows(db)[0]!.emailDueAt).not.toBeNull();
  });

  it.each(["refused", "unknown"] as const)(
    "writes one error line that says whether an email was %s",
    async (outcome) => {
      const said = async (id: string) => {
        const db = db0();
        const mail = mailing(db, { outcomes: [outcome] });
        const logs = await captureLogs(() =>
          run(db, mail.svc.open(openInput({ directoryVendorId: id }))),
        );
        const lines = errorLines(logs);
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain(enquiryRows(db)[0]!.id);
        return lines[0]!.includes("refused");
      };
      expect([await said(CLAIMED_VENDOR_ID), await said(UNCLAIMED_VENDOR_ID)]).toEqual(
        outcome === "refused" ? [true, true] : [false, false],
      );
    },
  );

  it("keeps another send's time when a refusal arrives late", async () => {
    atHour(0);
    const db = db0();
    const overtaken = () =>
      Effect.sync((): EmailOutcome => {
        db.update(vendorEnquirySends)
          .set({ emailAt: instantAt(0).add({ seconds: 1 }) })
          .run();
        return "refused";
      });
    await run(db, mailing(db, { subscribed: false, outcomes: [overtaken] }).svc.open(openInput()));
    expect(emailAtOf(db, CLAIMED_VENDOR_ID)).toBe(instantAt(0).add({ seconds: 1 }).toString());
  });

  it("clears the refused email's own record, and no other wedding's or listing's of the same second", async () => {
    atHour(0);
    const db = db0();
    insertWedding(db, { id: "wed_second", slug: "wed-second", displayName: "Jo & Lee" });
    recordSend(db, CLAIMED_VENDOR_ID, instantAt(0), instantAt(0), "wed_second");
    recordSend(db, UNCLAIMED_VENDOR_ID, instantAt(0), instantAt(0));
    await run(db, mailing(db, { subscribed: false, outcomes: ["refused"] }).svc.open(openInput()));
    expect(
      sendRows(db).map((row) => [row.weddingId, row.directoryVendorId, row.emailAt === null]),
    ).toEqual([
      [BOOTSTRAP_WEDDING_ID, CLAIMED_VENDOR_ID, true],
      [BOOTSTRAP_WEDDING_ID, UNCLAIMED_VENDOR_ID, false],
      ["wed_second", CLAIMED_VENDOR_ID, false],
    ]);
  });

  it("keeps the hold of an enquiry that is gone when its refusal arrives", async () => {
    atHour(0);
    const db = db0();
    const gone = () =>
      Effect.sync((): EmailOutcome => {
        db.delete(vendorEnquiries).run();
        return "refused";
      });
    const mail = mailing(db, { outcomes: [gone] });
    await captureLogs(() =>
      run(db, mail.svc.open(openInput({ directoryVendorId: UNCLAIMED_VENDOR_ID }))),
    );
    expect(emailAtOf(db, UNCLAIMED_VENDOR_ID)).toBe(instantAt(0).toString());
  });

  it.each([
    [CLAIMED_VENDOR_ID, "the email about an opened chat"],
    [UNCLAIMED_VENDOR_ID, "the email about an enquiry to a listing nobody owns"],
  ])("says that nobody answered for the email, and which it was, to %s", async (to, email) => {
    atHour(0);
    const db = db0();
    const mail = mailing(db, { outcomes: ["unknown"] });
    const logs = await captureLogs(() =>
      run(db, mail.svc.open(openInput({ directoryVendorId: to }))),
    );
    expect(errorLines(logs)).toHaveLength(1);
    expect(errorLines(logs)[0]).toContain(`nobody answered for ${email}`);
    expect(errorLines(logs)[0]).toContain(enquiryRows(db)[0]!.id);
  });

  it("says why a refusal could not be recorded", async () => {
    atHour(0);
    const db = db0();
    failStatements(db, (sql) => sql.startsWith('update "vendor_enquiry_sends"'));
    const mail = mailing(db, { subscribed: false, outcomes: ["refused"] });
    const logs = await captureLogs(() => run(db, mail.svc.open(openInput())));
    expect(errorLines(logs)).toHaveLength(1);
    expect(errorLines(logs)[0]).toContain(
      "a refused email still holds its listing's next one back",
    );
    expect(errorLines(logs)[0]).toContain("DrizzleQueryError");
  });

  it("still opens the enquiry, with one error line, when a refusal cannot be recorded", async () => {
    atHour(0);
    const db = db0();
    const broken = failStatements(db, (sql) => sql.startsWith('update "vendor_enquiry_sends"'));
    const mail = mailing(db, { subscribed: false, outcomes: ["refused"] });
    let opened: Exit.Exit<{ created: boolean }, unknown> | undefined;
    const logs = await captureLogs(async () => {
      opened = await run(db, mail.svc.open(openInput()));
    });
    expect(opened && Exit.isSuccess(opened) && opened.value.created).toBe(true);
    expect(broken.failed()).toBe(1);
    expect(errorLines(logs)).toHaveLength(1);
    expect(emailAtOf(db, CLAIMED_VENDOR_ID)).toBe(instantAt(0).toString());
  });

  it.each([
    ["the opened chat", "UPDATE OF zap_chat_id ON vendor_enquiries WHEN NEW.zap_chat_id"],
    ["the email's record", "INSERT ON vendor_enquiry_sends WHEN NEW.email_at"],
  ])(
    "is not recorded, and no email goes, when %s cannot be stored; the next run uses that chat and emails once",
    async (_, write) => {
      atHour(0);
      const db = db0();
      db.run(
        `CREATE TRIGGER refused BEFORE ${write} IS NOT NULL BEGIN SELECT RAISE(ABORT, 'refused'); END`,
      );
      const mail = mailing(db, { subscribed: true });
      await captureLogs(() => run(db, mail.svc.open(openInput())));
      expect(mail.chats.provisions).toHaveLength(1);
      db.run("DROP TRIGGER refused");
      expect(enquiryRows(db)[0]).toMatchObject({
        zapChatId: null,
        handoffChatId: "chat_1",
        pendingBody: expect.any(String),
      });
      expect(emailAtOf(db, CLAIMED_VENDOR_ID)).toBeNull();
      expect(mail.sent).toEqual([]);

      atHour(2);
      await mail.daily();
      await mail.daily();
      expect(enquiryRows(db)[0]).toMatchObject({ zapChatId: "chat_1", handoffChatId: null });
      expect(mail.chats.provisions).toHaveLength(1);
      expect(mail.sent).toEqual(["claimed@vendor.test"]);
      expect(emailAtOf(db, CLAIMED_VENDOR_ID)).toBe(instantAt(2).toString());
    },
  );

  it("is not recorded by a hand-off that found the enquiry already in a chat", async () => {
    atHour(0);
    const db = db0();
    const mail = mailing(db, { zap: null });
    await captureLogs(() => run(db, mail.svc.open(openInput())));
    const stale = { ...asBuffered(db, enquiryRows(db)[0]!.id), willEmail: true };
    const { client } = fakeZapChats();
    const first = await run(db, flushBufferedEnquiry(client, stale));
    expect(Exit.isSuccess(first) && first.value?.emailAt?.toString()).toBe(instantAt(0).toString());
    atHour(1);
    const second = await run(db, flushBufferedEnquiry(client, stale));
    expect(Exit.isSuccess(second) ? second.value : second).toBeNull();
    expect(emailAtOf(db, CLAIMED_VENDOR_ID)).toBe(instantAt(0).toString());
  });

  it("is not recorded by a hand-off that found the enquiry already in the chat it was given", async () => {
    atHour(0);
    const db = db0();
    const mail = mailing(db, { zap: null });
    await captureLogs(() => run(db, mail.svc.open(openInput())));
    const chatId = "chat_held";
    const { client, hold, provisions } = fakeZapChats();
    hold(chatId, [ORGANISER_PROFILE_ID]);
    const stale = {
      ...asBuffered(db, enquiryRows(db)[0]!.id),
      handoffChatId: chatId,
      willEmail: true,
    };
    const first = await run(db, flushBufferedEnquiry(client, stale));
    expect(Exit.isSuccess(first) && first.value?.chatId).toBe(chatId);
    atHour(1);
    const second = await run(db, flushBufferedEnquiry(client, stale));
    expect(Exit.isSuccess(second) ? second.value : second).toBeNull();
    expect(provisions).toEqual([]);
    expect(enquiryRows(db)[0]!.zapChatId).toBe(chatId);
    expect(emailAtOf(db, CLAIMED_VENDOR_ID)).toBe(instantAt(0).toString());
  });
});

describe("enquiryService: an email enquiry moves to a thread only when the vendor may be emailed again", () => {
  afterEach(() => {
    setSystemTime();
  });

  async function emailed(outcome: EmailOutcome) {
    atHour(0);
    const db = db0();
    const first = mailing(db, { subscribed: false, outcomes: [outcome] });
    await captureLogs(() => run(db, first.svc.open(openInput())));
    expect(enquiryRows(db)[0]).toMatchObject({ routing: "email" });
    const second = async (options: MailingOptions = {}) => {
      const mail = mailing(db, { subscribed: true, ...options });
      const stored = await run(db, mail.svc.storedEnquiry(BOOTSTRAP_WEDDING_ID, CLAIMED_VENDOR_ID));
      if (!Exit.isSuccess(stored) || !stored.value) throw new Error("no enquiry stored");
      const listing = LISTING_BY_VENDOR_ID[CLAIMED_VENDOR_ID]!;
      const says = mail.svc.secondSend(stored.value, listing, "subscribed");
      const again = await run(db, mail.svc.open(openInput()));
      if (!Exit.isSuccess(again)) throw new Error("open failed");
      return { says, routing: again.value.routing, sent: mail.sent, mail };
    };
    return { db, second };
  }

  it("moves one whose email was refused once its claim has run out, and emails the vendor", async () => {
    const { db, second } = await emailed("refused");
    atHour(0.1);
    expect(await second()).toMatchObject({ says: "stands", routing: "email", sent: [] });
    atHour(1);
    expect(await second()).toMatchObject({
      says: "can_move",
      routing: "thread",
      sent: ["claimed@vendor.test"],
    });
    expect(emailAtOf(db, CLAIMED_VENDOR_ID)).toBe(instantAt(1).toString());
  });

  it("moves one whose email went, at once, with no second email and no new record", async () => {
    const { db, second } = await emailed("taken");
    atHour(1);
    expect(await second()).toMatchObject({ says: "can_move", routing: "thread", sent: [] });
    expect(emailAtOf(db, CLAIMED_VENDOR_ID)).toBe(instantAt(0).toString());
  });

  it("changes nothing for 24 hours after an email nobody answered for, then moves it and emails the vendor", async () => {
    const { db, second } = await emailed("unknown");
    const before = enquiryRows(db);
    atHour(23.99);
    expect(await second()).toMatchObject({ says: "stands", routing: "email", sent: [] });
    expect(enquiryRows(db)).toEqual(before);
    atHour(24);
    expect(await second()).toMatchObject({
      says: "can_move",
      routing: "thread",
      sent: ["claimed@vendor.test"],
    });
    expect(emailAtOf(db, CLAIMED_VENDOR_ID)).toBe(instantAt(24).toString());
  });

  it("is not held back by an email to another wedding's enquiry, or to another listing", async () => {
    const { db, second } = await emailed("refused");
    insertWedding(db, { id: "wed_second", slug: "wed-second", displayName: "Jo & Lee" });
    atHour(1);
    recordSend(db, CLAIMED_VENDOR_ID, instantAt(1), instantAt(1), "wed_second");
    recordSend(db, UNCLAIMED_VENDOR_ID, instantAt(1), instantAt(1));
    expect(await second()).toMatchObject({ says: "can_move", routing: "thread" });
  });

  it("moves one with no record at all", async () => {
    const { db, second } = await emailed("refused");
    db.delete(vendorEnquirySends).run();
    atHour(1);
    expect(await second()).toMatchObject({ says: "can_move", routing: "thread" });
    expect(sendTimes(db)).toEqual([[instantAt(0).toString(), instantAt(1).toString()]]);
  });

  it("changes nothing for one whose first message is gone", async () => {
    const { db, second } = await emailed("taken");
    db.update(vendorEnquiries).set({ pendingBody: null }).run();
    const before = enquiryRows(db);
    atHour(48);
    const asked = await second();
    expect(asked).toMatchObject({ says: "stands", routing: "email", sent: [] });
    expect(asked.mail.chats.calls).toEqual([]);
    expect(enquiryRows(db)).toEqual(before);
  });

  it.each<[string, (db: TestDb) => void]>([
    [
      "a run emailed the vendor",
      (db) =>
        void db
          .update(vendorEnquirySends)
          .set({ emailAt: instantAt(1) })
          .run(),
    ],
    [
      "its first message went",
      (db) => void db.update(vendorEnquiries).set({ pendingBody: null }).run(),
    ],
  ])("stays as it is when %s while billing was being asked", async (_, change) => {
    const { db } = await emailed("refused");
    atHour(1);
    const zap = fakeZapChats();
    const email = fakeEmail();
    const billing = fakeBillingBinding({
      check: async () => {
        change(db);
        return { ok: true, allowed: true, reason: "subscription", status: "active", until: null };
      },
    });
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: email.sendEmail,
      ...LINKS,
      gate: { billing: createBillingClient(billing.binding, BILLING_ISSUER), enforced: true },
    });
    const exit = await run(db, svc.open(openInput()));
    expect(Exit.isSuccess(exit) && exit.value.routing).toBe("email");
    expect(zap.calls).toEqual([]);
    expect(email.sent).toEqual([]);
  });

  it("holds nothing back when the email was refused and Zap then refuses the chat; the next run delivers it and emails", async () => {
    const { db, second } = await emailed("refused");
    atHour(1);
    await captureLogs(() => second({ zap: refusingChats() }));
    expect(enquiryRows(db)[0]).toMatchObject({ routing: "thread", zapChatId: null });
    expect(emailAtOf(db, CLAIMED_VENDOR_ID)).toBeNull();
    const mail = mailing(db, { subscribed: true });
    atHour(2);
    await mail.daily();
    expect(enquiryRows(db)[0]).toMatchObject({ zapChatId: "chat_1", pendingBody: null });
    expect(mail.sent).toEqual(["claimed@vendor.test"]);
  });

  it("clears the time of a move's email the mail service refused", async () => {
    const { db, second } = await emailed("refused");
    atHour(1);
    await captureLogs(() => second({ outcomes: ["refused"] }));
    expect(enquiryRows(db)[0]).toMatchObject({ zapChatId: "chat_1" });
    expect(emailAtOf(db, CLAIMED_VENDOR_ID)).toBeNull();
  });

  it.each([1, 2, 3, 4, 5])(
    "sends nothing more for 24 hours after try %p that nobody answered for",
    async (tries) => {
      const { db, second } = await emailed("unknown");
      const free = mailing(db, { subscribed: false, outcomes: ["unknown"] });
      await captureLogs(async () => {
        for (let day = 1; day < tries; day++) {
          atHour(day * 24);
          // eslint-disable-next-line no-await-in-loop
          await free.daily();
        }
        expect(free.sent).toHaveLength(tries - 1);
        const last = (tries - 1) * 24;
        const before = enquiryRows(db);
        expect(before[0]).toMatchObject({
          routing: "email",
          emailAttempts: tries,
          emailedAt: null,
        });
        expect(before[0]!.emailFailedAt !== null).toBe(tries === 5);
        for (const hours of [1, 23.99]) {
          atHour(last + hours);
          // eslint-disable-next-line no-await-in-loop
          await free.daily();
          // eslint-disable-next-line no-await-in-loop
          expect(await second()).toMatchObject({ says: "stands", routing: "email", sent: [] });
        }
        expect(free.sent).toHaveLength(tries - 1);
        expect(enquiryRows(db)).toEqual(before);
        expect(emailAtOf(db, CLAIMED_VENDOR_ID)).toBe(instantAt(last).toString());

        atHour(last + 24);
        expect(await second()).toMatchObject({
          says: "can_move",
          routing: "thread",
          sent: ["claimed@vendor.test"],
        });
      });
    },
  );
});

describe("enquiryService.vendorInbox: an enquiry that waits for its email", () => {
  afterEach(() => {
    setSystemTime();
  });

  it("says an email will come, and the first run a day after the last one sends it", async () => {
    atHour(0);
    const db = db0();
    await run(db, mailing(db).svc.open(openInput({ directoryVendorId: UNCLAIMED_VENDOR_ID })));
    db.update(directoryVendors)
      .set({ ownerOrgId: "org_joined" })
      .where(eq(directoryVendors.id, UNCLAIMED_VENDOR_ID))
      .run();
    const mail = mailing(db);
    const willEmail = async () =>
      (await inbox(db, ["org_joined"], FIRST_PAGE)).enquiries.map((row) => row.willEmail);

    atHour(23);
    await mail.daily();
    expect(mail.sent).toEqual([]);
    expect(await willEmail()).toEqual([true]);

    atHour(24);
    await mail.daily();
    expect(mail.sent).toEqual(["unclaimed@vendor.test"]);
    expect(await willEmail()).toEqual([false]);
  });
});

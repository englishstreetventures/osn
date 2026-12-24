import { describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  budgetItems,
  directoryVendors,
  vendorEnquiries,
  vendors,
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
  flushBufferedEnquiry,
  listingEnquiriesQuery,
  MAX_INBOX_LISTINGS,
  QuoteCurrencyChanged,
  type VendorInboxArm,
  weddingEnquiriesQuery,
  ZapUnavailable,
} from "../../src/services/enquiries";
import type { OsnOrganiserEmailLookup } from "../../src/services/osn-bridge";
import { type ZapChatClient, ZapChatRejected } from "../../src/services/zap-bridge";
import { beforeStatement, recordStatements } from "../test-helpers";
import { type BillingBindingCall, fakeBillingBinding } from "../test-helpers/billing-binding";
import { captureLogs } from "../test-helpers/capture-logs";
import { counterValue } from "../test-helpers/metrics-harness";
import { insertWedding } from "../test-helpers/wedding";

const CLAIMED_VENDOR_ID = "dv_claimed";
const UNCLAIMED_VENDOR_ID = "dv_unclaimed";
const VENDOR_PROFILE_ID = "usr_vendor";
const ORGANISER_PROFILE_ID = "usr_organiser";

function db0(): TestDb {
  const db = createDb(":memory:");
  seedDb(db);
  const now = Temporal.Now.instant();
  db.insert(directoryVendors)
    .values({
      id: CLAIMED_VENDOR_ID,
      name: "Bloom & Co",
      email: "claimed@vendor.test",
      phone: "0400000001",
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

interface ProvisionCall {
  memberProfileIds: string[];
  createdByProfileId: string;
  title?: string;
}
interface SendCall {
  chatId: string;
  senderProfileId: string;
  body: string;
}

function fakeZap() {
  const provisionCalls: ProvisionCall[] = [];
  const sendCalls: SendCall[] = [];
  const listCalls: Array<{ chatId: string; opts?: { limit?: number; before?: number } }> = [];
  let chatSeq = 0;
  let msgSeq = 0;
  const listed: Record<
    string,
    Array<{ id: string; senderProfileId: string; body: string; createdAt: number }>
  > = {};
  const client: ZapChatClient = {
    async provisionC2bChat(input) {
      provisionCalls.push(input);
      chatSeq += 1;
      return { chatId: `chat_${chatSeq}` };
    },
    async sendC2bMessage(chatId, input) {
      sendCalls.push({ chatId, senderProfileId: input.senderProfileId, body: input.body });
      msgSeq += 1;
      const createdAt = 1_700_000_000_000 + msgSeq;
      (listed[chatId] ??= []).push({
        id: `msg_${msgSeq}`,
        senderProfileId: input.senderProfileId,
        body: input.body,
        createdAt,
      });
      return { messageId: `msg_${msgSeq}`, createdAt };
    },
    async listC2bMessages(chatId, opts) {
      listCalls.push({ chatId, ...(opts ? { opts } : {}) });
      return { messages: listed[chatId] ?? [] };
    },
  };
  return { client, provisionCalls, sendCalls, listCalls };
}

function fakeEmail(refuses = false) {
  const sent: SendEmailInput[] = [];
  const refused: SendEmailInput[] = [];
  const sendEmail = (msg: SendEmailInput): Effect.Effect<boolean, never, never> =>
    Effect.sync(() => {
      (refuses ? refused : sent).push(msg);
      return !refuses;
    });
  return { sendEmail, sent, refused };
}

const THREAD_BASE = "https://host.cireweddings.test/enquiries";

const LISTING_BY_VENDOR_ID: Record<string, DirectoryVendorRow> = {
  [CLAIMED_VENDOR_ID]: {
    id: CLAIMED_VENDOR_ID,
    ownerOrgId: null,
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
    claimUrl: "https://claim.test/abc",
    repliesByEmailShown: true,
    ...over,
  };
};

function readEnquiry(db: TestDb, id: string): EnquiryRow {
  const row = db.select().from(vendorEnquiries).where(eq(vendorEnquiries.id, id)).get();
  if (!row) throw new Error(`enquiry ${id} not found`);
  return row as unknown as EnquiryRow;
}

const FIRST_PAGE: EnquiryPageRequest = { limit: 50, after: null };

const at = (s: number) => Temporal.Instant.fromEpochMilliseconds(s * 1000);

const inboxService = () =>
  createEnquiryService({ zap: null, sendEmail: fakeEmail().sendEmail, threadBaseUrl: THREAD_BASE });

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
    insertWedding(db, { id: e.wedding, slug: e.wedding, displayName: `Wedding ${e.wedding}` });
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
  it("on a CLAIMED listing provisions a chat, sends the first message, emails the vendor", async () => {
    const db = db0();
    const zap = fakeZap();
    const email = fakeEmail();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: email.sendEmail,
      threadBaseUrl: THREAD_BASE,
    });

    const res = await run(db, svc.open(openInput()));
    if (!Exit.isSuccess(res)) throw new Error("open failed");

    expect(zap.provisionCalls).toHaveLength(1);
    expect(zap.provisionCalls[0]!.memberProfileIds).toEqual([
      ORGANISER_PROFILE_ID,
      VENDOR_PROFILE_ID,
    ]);
    expect(zap.provisionCalls[0]!.createdByProfileId).toBe(ORGANISER_PROFILE_ID);
    expect(zap.sendCalls).toHaveLength(1);
    expect(zap.sendCalls[0]!.body).toBe("Are you free on our date?");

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

  it("on an UNCLAIMED listing buffers pendingBody, leaves zapChatId null, emails with claim CTA", async () => {
    const db = db0();
    const zap = fakeZap();
    const email = fakeEmail();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: email.sendEmail,
      threadBaseUrl: THREAD_BASE,
    });

    const res = await run(db, svc.open(openInput({ directoryVendorId: UNCLAIMED_VENDOR_ID })));
    if (!Exit.isSuccess(res)) throw new Error("open failed");

    expect(zap.provisionCalls).toHaveLength(0);
    expect(zap.sendCalls).toHaveLength(0);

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
    expect(email.sent.some((m) => m.to === "leads@wildflower.test")).toBe(true);
  });

  it("on a CLAIMED listing with zap null fails ZapUnavailable and writes no enquiry/vendor row", async () => {
    const db = db0();
    const email = fakeEmail();
    const svc = createEnquiryService({
      zap: null,
      sendEmail: email.sendEmail,
      threadBaseUrl: THREAD_BASE,
    });

    const res = await run(db, svc.open(openInput({ directoryVendorId: CLAIMED_VENDOR_ID })));

    expect(Exit.isFailure(res)).toBe(true);
    if (Exit.isFailure(res)) {
      expect(
        Option.getOrUndefined(Cause.findErrorOption(res.cause)) instanceof ZapUnavailable,
      ).toBe(true);
    }

    expect(db.select().from(vendorEnquiries).all()).toHaveLength(0);
    expect(
      db.select().from(vendors).where(eq(vendors.directoryVendorId, CLAIMED_VENDOR_ID)).all(),
    ).toHaveLength(0);
    expect(email.sent).toHaveLength(0);
  });
});

describe("enquiryService.reply", () => {
  it("on an unprovisioned enquiry fails EnquiryAwaitingVendor", async () => {
    const db = db0();
    const zap = fakeZap();
    const email = fakeEmail();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: email.sendEmail,
      threadBaseUrl: THREAD_BASE,
    });
    const opened = await run(db, svc.open(openInput({ directoryVendorId: UNCLAIMED_VENDOR_ID })));
    if (!Exit.isSuccess(opened)) throw new Error("open failed");
    const enq = readEnquiry(db, opened.value.id);

    const res = await run(
      db,
      svc.reply({
        enquiry: enq,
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
    const zap = fakeZap();
    const email = fakeEmail();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: email.sendEmail,
      threadBaseUrl: THREAD_BASE,
    });
    const opened = await run(db, svc.open(openInput()));
    if (!Exit.isSuccess(opened)) throw new Error("open failed");
    const enq = readEnquiry(db, opened.value.id);

    const before = zap.sendCalls.length;
    const emailBefore = email.sent.length;
    const res = await run(
      db,
      svc.reply({
        enquiry: enq,
        senderProfileId: VENDOR_PROFILE_ID,
        senderName: "Bloom & Co",
        recipientEmail: "couple@wedding.test",
        recipientName: "Alex",
        message: "Yes we are free!",
      }),
    );
    if (!Exit.isSuccess(res)) throw new Error("reply failed");

    expect(zap.sendCalls.length).toBe(before + 1);
    expect(zap.sendCalls.at(-1)!.body).toBe("Yes we are free!");
    expect(res.value.body).toBe("Yes we are free!");

    const replyEmails = email.sent.slice(emailBefore).filter((m) => m.template === "enquiry-reply");
    expect(replyEmails).toHaveLength(1);
    expect(replyEmails[0]!.to).toBe("couple@wedding.test");
  });
});

describe("enquiryService.getMessages", () => {
  it("returns the zap messages when provisioned", async () => {
    const db = db0();
    const zap = fakeZap();
    const email = fakeEmail();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: email.sendEmail,
      threadBaseUrl: THREAD_BASE,
    });
    const opened = await run(db, svc.open(openInput()));
    if (!Exit.isSuccess(opened)) throw new Error("open failed");
    const enq = readEnquiry(db, opened.value.id);

    const res = await run(db, svc.getMessages(enq));
    if (!Exit.isSuccess(res)) throw new Error("getMessages failed");
    expect(res.value).toHaveLength(1);
    expect(res.value[0]!.body).toBe("Are you free on our date?");
    expect(res.value[0]!.id).not.toBe("pending");

    const listCall = zap.listCalls.find((c) => c.chatId === enq.zapChatId);
    expect(listCall).toBeDefined();
    expect(listCall!.opts?.limit).toBe(50);
  });
});

describe("enquiryService.quote", () => {
  it("sets vendor_enquiries.quotedMinor AND vendors.quotedMinor, status 'quoted', emails couple", async () => {
    const db = db0();
    const zap = fakeZap();
    const email = fakeEmail();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: email.sendEmail,
      threadBaseUrl: THREAD_BASE,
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
    const zap = fakeZap();
    const email = fakeEmail();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: email.sendEmail,
      threadBaseUrl: THREAD_BASE,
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
    const zap = fakeZap();
    const email = fakeEmail();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: email.sendEmail,
      threadBaseUrl: THREAD_BASE,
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
          coupleEmail: "couple@wedding.test",
          vendorName: "Bloom & Co",
          currency: "AUD",
        }),
      );
    const crmQuote = () =>
      db.select().from(vendors).where(eq(vendors.id, enquiry.vendorId)).get()!.quotedMinor;
    const said = () => ({
      chat: zap.sendCalls.filter((c) => c.body.startsWith("Quote:")).length,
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
      const zap = fakeZap();
      const email = fakeEmail();
      const svc = createEnquiryService({
        zap: zap.client,
        sendEmail: email.sendEmail,
        threadBaseUrl: THREAD_BASE,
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
          coupleEmail: "couple@wedding.test",
          vendorName: "Bloom & Co",
          currency,
          ...(note !== null && { note }),
        }),
      );
      if (!Exit.isSuccess(res)) throw new Error("quote failed");

      const amount = intl(major, currency);
      const quoteMessages = zap.sendCalls.filter((c) => c.body.startsWith("Quote:"));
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
    const zap = fakeZap();
    const email = fakeEmail();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: email.sendEmail,
      threadBaseUrl: THREAD_BASE,
    });
    const opened = await run(db, svc.open(openInput()));
    if (!Exit.isSuccess(opened)) throw new Error("open failed");
    await run(
      db,
      svc.quote({
        enquiry: readEnquiry(db, opened.value.id),
        senderProfileId: VENDOR_PROFILE_ID,
        amountMinor: 250000,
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
      zap: fakeZap().client,
      sendEmail: fakeEmail().sendEmail,
      threadBaseUrl: THREAD_BASE,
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
    const zap = fakeZap();
    const email = fakeEmail();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: email.sendEmail,
      threadBaseUrl: THREAD_BASE,
    });
    const opened = await run(db, svc.open(openInput({ directoryVendorId: UNCLAIMED_VENDOR_ID })));
    if (!Exit.isSuccess(opened)) throw new Error("open failed");
    const failing: ZapChatClient = {
      ...zap.client,
      provisionC2bChat: async () => {
        throw new Error("zap down");
      },
    };
    const res = await run(
      db,
      flushBufferedEnquiry(failing, readEnquiry(db, opened.value.id), VENDOR_PROFILE_ID),
    );
    expect(Exit.isSuccess(res) && res.value).toBe(false);
    expect(readEnquiry(db, opened.value.id).pendingBody).toBe("Are you free on our date?");
    expect(zap.sendCalls).toHaveLength(0);
  });

  it("does not provision for an enquiry with nothing buffered", async () => {
    const db = db0();
    const zap = fakeZap();
    const res = await run(
      db,
      flushBufferedEnquiry(
        zap.client,
        {
          id: "enq_x",
          createdBy: "usr_x",
          pendingBody: null,
          handoffChatId: null,
          handoffUntil: null,
        },
        VENDOR_PROFILE_ID,
      ),
    );
    expect(Exit.isSuccess(res) && res.value).toBe(false);
    expect(zap.provisionCalls).toHaveLength(0);
  });

  it("does nothing for an enquiry already handed over", async () => {
    const db = db0();
    const zap = fakeZap();
    const email = fakeEmail();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: email.sendEmail,
      threadBaseUrl: THREAD_BASE,
    });
    const opened = await run(db, svc.open(openInput({ directoryVendorId: UNCLAIMED_VENDOR_ID })));
    if (!Exit.isSuccess(opened)) throw new Error("open failed");
    const stale = readEnquiry(db, opened.value.id);
    await run(db, flushBufferedEnquiry(zap.client, stale, VENDOR_PROFILE_ID));

    const second = await run(db, flushBufferedEnquiry(zap.client, stale, VENDOR_PROFILE_ID));
    expect(Exit.isSuccess(second) && second.value).toBe(false);
    const after = readEnquiry(db, opened.value.id);
    expect(after.zapChatId).toBe("chat_1");
    expect(after.handoffChatId).toBeNull();
  });

  it("drops a reused chat zap refuses for good, so the next attempt provisions afresh", async () => {
    const db = db0();
    const zap = fakeZap();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: fakeEmail().sendEmail,
      threadBaseUrl: THREAD_BASE,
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

    await run(db, flushBufferedEnquiry(lost, readEnquiry(db, opened.value.id), VENDOR_PROFILE_ID));
    expect(readEnquiry(db, opened.value.id).handoffChatId).toBeNull();

    const res = await run(
      db,
      flushBufferedEnquiry(zap.client, readEnquiry(db, opened.value.id), VENDOR_PROFILE_ID),
    );
    expect(Exit.isSuccess(res) && res.value).toBe(true);
    expect(readEnquiry(db, opened.value.id).zapChatId).toBe("chat_1");
  });

  it("keeps a reused chat through a transient failure", async () => {
    const db = db0();
    const zap = fakeZap();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: fakeEmail().sendEmail,
      threadBaseUrl: THREAD_BASE,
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
    await run(db, flushBufferedEnquiry(flaky, readEnquiry(db, opened.value.id), VENDOR_PROFILE_ID));
    expect(readEnquiry(db, opened.value.id).handoffChatId).toBe("chat_kept");
  });

  it.each([
    { fails: "a transient failure", error: () => new Error("connection reset") },
    { fails: "a refused chat", error: () => new ZapChatRejected(404, "gone") },
  ])(
    "leaves the claim and chat of the writer that took over when $fails comes after its own claim ran out",
    async ({ error }) => {
      const db = db0();
      const zap = fakeZap();
      const svc = createEnquiryService({
        zap: zap.client,
        sendEmail: fakeEmail().sendEmail,
        threadBaseUrl: THREAD_BASE,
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

      const res = await run(db, flushBufferedEnquiry(late, readEnquiry(db, id), VENDOR_PROFILE_ID));
      expect(Exit.isSuccess(res) && res.value).toBe(false);
      const after = readEnquiry(db, id);
      expect(after.handoffChatId).toBe("chat_second");
      expect(after.handoffUntil).toEqual(at(2_000));
    },
  );

  it("does not re-send when a delivered send is followed by a failure", async () => {
    const db = db0();
    const zap = fakeZap();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: fakeEmail().sendEmail,
      threadBaseUrl: THREAD_BASE,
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
    await run(
      db,
      flushBufferedEnquiry(landsThenFails, readEnquiry(db, opened.value.id), VENDOR_PROFILE_ID),
    );
    expect(readEnquiry(db, opened.value.id).handoffChatId).toBe("chat_1");

    const res = await run(
      db,
      flushBufferedEnquiry(zap.client, readEnquiry(db, opened.value.id), VENDOR_PROFILE_ID),
    );
    expect(Exit.isSuccess(res) && res.value).toBe(true);
    expect(zap.sendCalls).toHaveLength(1);
    expect(zap.provisionCalls).toHaveLength(1);
    expect(readEnquiry(db, opened.value.id).zapChatId).toBe("chat_1");
  });

  it("does not send twice when an earlier run sent but failed to record it", async () => {
    const db = db0();
    const zap = fakeZap();
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: fakeEmail().sendEmail,
      threadBaseUrl: THREAD_BASE,
    });
    const opened = await run(db, svc.open(openInput({ directoryVendorId: UNCLAIMED_VENDOR_ID })));
    if (!Exit.isSuccess(opened)) throw new Error("open failed");
    await zap.client.sendC2bMessage("chat_staged", {
      senderProfileId: ORGANISER_PROFILE_ID,
      body: "Are you free on our date?",
    });
    db.update(vendorEnquiries)
      .set({ handoffChatId: "chat_staged" })
      .where(eq(vendorEnquiries.id, opened.value.id))
      .run();

    const res = await run(
      db,
      flushBufferedEnquiry(zap.client, readEnquiry(db, opened.value.id), VENDOR_PROFILE_ID),
    );
    expect(Exit.isSuccess(res) && res.value).toBe(true);
    expect(zap.sendCalls).toHaveLength(1);
    expect(zap.provisionCalls).toHaveLength(0);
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
    expect(logs).toContain("vendor inbox read the first listings only");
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
const NO_OWNER_LINE = "no owner organisation";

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
}

function routedService(options: RoutedOptions = {}) {
  const zap = fakeZap();
  const email = fakeEmail(options.emailRefused);
  const billing = fakeBillingBinding(options.answers ? checkAnswers(...options.answers) : {});
  const lookup = fakeLookup(options.lookup === "absent" ? "address" : options.lookup);
  const svc = createEnquiryService({
    zap: options.noZap ? null : zap.client,
    sendEmail: email.sendEmail,
    threadBaseUrl: THREAD_BASE,
    gate: {
      billing: options.noBilling ? null : createBillingClient(billing.binding, BILLING_ISSUER),
      enforced: options.enforced ?? true,
    },
    ...(options.lookup === "absent" ? {} : { organiserEmail: lookup.lookup }),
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
    expect(zap.provisionCalls).toHaveLength(1);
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
    expect(logs).not.toContain(NO_OWNER_LINE);
    expect(zap.sendCalls.map((s) => s.body)).toEqual(["Are you free on our date?"]);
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
    expect(zap.provisionCalls).toEqual([]);
    expect(zap.sendCalls).toEqual([]);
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
    expect(zap.provisionCalls).toEqual([]);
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
    expect(zap.provisionCalls).toHaveLength(1);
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
    expect(zap.provisionCalls).toEqual([]);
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
    expect(zap.provisionCalls).toHaveLength(1);
    expect(logs.split("\n").filter((line) => line.includes(FALLBACK_LINE))).toHaveLength(1);
  });

  it.each([true, false])(
    "leaves an unclaimed listing with no owner as before, enforced %p: buffered, claim email, lead-forward copy, billing never asked",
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
      expect(zap.provisionCalls).toEqual([]);
      expect(email.sent.map((m) => [m.to, m.replyTo])).toEqual([
        ["unclaimed@vendor.test", undefined],
        ["leads@wildflower.test", undefined],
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
    expect(zap.provisionCalls).toEqual([]);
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

  it("buffers an enquiry to an owned listing with no claimant when the organisation subscribes", async () => {
    const db = db0();
    const listing = ownedListing(db, "dv_owned_open", { claimant: null });
    const { svc, zap } = routedService({ answers: ["yes"] });
    const buffered = await routedAs("buffered", "open");
    await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(await routedAs("buffered", "open")).toBe(buffered + 1);
    expect(enquiryRows(db)[0]).toMatchObject({
      routing: "thread",
      zapChatId: null,
      pendingBody: "Are you free on our date?",
    });
    expect(zap.provisionCalls).toEqual([]);
  });

  it("opens a thread for a claimant with no owner organisation, with one error line, and never asks billing", async () => {
    const db = db0();
    const { svc, zap, billing } = routedService({ answers: ["no"] });
    const logs = await captureLogs(async () => {
      await run(db, svc.open(openInput()));
    });
    expect(enquiryRows(db)[0]?.routing).toBe("thread");
    expect(zap.provisionCalls).toHaveLength(1);
    expect(billing.calls).toEqual([]);
    expect(logs).toContain("no owner organisation");
  });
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
    const listing = ownedListing(db, "dv_owned_open", { claimant: null });
    const { svc, email } = routedService({ enforced: false });
    const buffered = await routedAs("buffered", "open");
    rivalOpens(db, listing.id, "thread");

    const exit = await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(Exit.isSuccess(exit) && exit.value).toMatchObject({
      id: "enq_rival",
      routing: "thread",
    });
    expect(enquiryRows(db).map((row) => row.id)).toEqual(["enq_rival"]);
    expect(email.sent).toEqual([]);
    expect(await routedAs("buffered", "open")).toBe(buffered);
  });
});

describe("enquiryService.open: a claimant with no owner organisation", () => {
  it("writes no error line about it while the gate is not enforced", async () => {
    const db = db0();
    const { svc, billing } = routedService({ enforced: false });
    const logs = await captureLogs(async () => {
      await run(db, svc.open(openInput()));
    });
    expect(enquiryRows(db)[0]?.routing).toBe("thread");
    expect(billing.calls).toEqual([]);
    expect(logs).not.toContain(NO_OWNER_LINE);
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
    expect(zap.provisionCalls).toEqual([]);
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
    expect(zap.provisionCalls.map((p) => p.memberProfileIds)).toEqual([
      [ORGANISER_PROFILE_ID, VENDOR_PROFILE_ID],
    ]);
    expect(zap.sendCalls.map((s) => s.body)).toEqual(["Are you free on our date?"]);
    expect(enquiryRows(db)[0]).toMatchObject({
      routing: "thread",
      pendingBody: null,
      handoffUntil: null,
    });
    expect(enquiryRows(db)[0]!.emailedAt).not.toBeNull();
    expect(email.sent).toEqual([]);

    await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(checks(billing.calls)).toHaveLength(1);
    expect(zap.provisionCalls).toHaveLength(1);
    expect(zap.sendCalls).toHaveLength(1);
  });

  it("makes it a buffered thread when the subscribing organisation has no claimant yet", async () => {
    const { db, listing } = await emailEnquiry(null);
    const { svc, zap, billing } = routedService({ answers: ["yes"] });
    const buffered = await routedAs("buffered", "reopen");
    await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(enquiryRows(db)[0]).toMatchObject({
      routing: "thread",
      zapChatId: null,
      pendingBody: "Are you free on our date?",
      handoffUntil: null,
    });
    expect(zap.provisionCalls).toEqual([]);
    expect(await routedAs("buffered", "reopen")).toBe(buffered + 1);

    await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(checks(billing.calls)).toHaveLength(1);
  });

  it("returns it as it is when nothing could deliver its thread: a claimant and no Zap client", async () => {
    const { db, listing } = await emailEnquiry();
    const before = enquiryRows(db);
    const { svc } = routedService({ answers: ["yes"], noZap: true });
    const exit = await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(Exit.isSuccess(exit) && exit.value.routing).toBe("email");
    expect(enquiryRows(db)).toEqual(before);
  });

  it("returns it as it is, after asking twice, while billing cannot answer", async () => {
    const { db, listing } = await emailEnquiry();
    const before = enquiryRows(db);
    const { svc, zap, billing } = routedService({ answers: ["unavailable"] });
    const exit = await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(Exit.isSuccess(exit) && exit.value.routing).toBe("email");
    expect(checks(billing.calls)).toHaveLength(2);
    expect(enquiryRows(db)).toEqual(before);
    expect(zap.provisionCalls).toEqual([]);
  });

  it("opens its thread when billing answers yes the second time it is asked", async () => {
    const { db, listing } = await emailEnquiry();
    const { svc, zap } = routedService({ answers: ["unavailable", "yes"] });
    await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(enquiryRows(db)[0]?.routing).toBe("thread");
    expect(zap.sendCalls.map((s) => s.body)).toEqual(["Are you free on our date?"]);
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
    const zap = fakeZap();
    const billing = fakeBillingBinding({
      check: async () => {
        db.update(vendorEnquiries).set({ routing: "thread" }).run();
        return { ok: true, allowed: true, reason: "subscription", status: "active", until: null };
      },
    });
    const svc = createEnquiryService({
      zap: zap.client,
      sendEmail: fakeEmail().sendEmail,
      threadBaseUrl: THREAD_BASE,
      gate: { billing: createBillingClient(billing.binding, BILLING_ISSUER), enforced: true },
      organiserEmail: fakeLookup().lookup,
    });
    const threads = await routedAs("thread", "reopen");
    await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(zap.provisionCalls).toEqual([]);
    expect(zap.sendCalls).toEqual([]);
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
    const zap = fakeZap();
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
      threadBaseUrl: THREAD_BASE,
      gate: { billing: createBillingClient(billing.binding, BILLING_ISSUER), enforced: true },
      organiserEmail: fakeLookup().lookup,
    });
    await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(claimed).toHaveLength(1);
    expect(enquiryRows(db)).toEqual(claimed);
    expect(zap.provisionCalls).toEqual([]);
    expect(zap.sendCalls).toEqual([]);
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
    expect(zap.sendCalls.map((s) => s.body)).toEqual(["Are you free on our date?"]);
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
    expect(zap.provisionCalls).toEqual([]);
  });

  it("opens its thread once the gate is no longer enforced", async () => {
    const { db, listing } = await emailEnquiry();
    const { svc, zap, billing } = routedService({ enforced: false });
    await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(enquiryRows(db)[0]?.routing).toBe("thread");
    expect(zap.sendCalls).toHaveLength(1);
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
        coupleEmail: null,
        vendorName: listing.name,
        currency: "AUD",
      }),
    );
    expect(Exit.isFailure(quote) && Cause.squash(quote.cause)).toBeInstanceOf(
      EnquiryAwaitingVendor,
    );
    const messages = await run(db, svc.getMessages(enquiry));
    expect(Exit.isSuccess(messages) && messages.value.map((m) => m.body)).toEqual([
      "Are you free on our date?",
    ]);
    expect(billing.calls).toEqual([]);
  });

  it("is handed off once when the daily sweep runs while the re-open hands it off", async () => {
    const { db, listing } = await emailEnquiry();
    const zap = fakeZap();
    let swept = false;
    let held: Temporal.Instant | null = null;
    const racing: ZapChatClient = {
      ...zap.client,
      async provisionC2bChat(input) {
        if (!swept) {
          swept = true;
          held = enquiryRows(db)[0]!.handoffUntil;
          await Effect.runPromise(
            claimReviewService.sweep(zap.client).pipe(Effect.provideService(DbService, db)),
          );
        }
        return zap.client.provisionC2bChat(input);
      },
    };
    const billing = fakeBillingBinding(checkAnswers("yes"));
    const svc = createEnquiryService({
      zap: racing,
      sendEmail: fakeEmail().sendEmail,
      threadBaseUrl: THREAD_BASE,
      gate: { billing: createBillingClient(billing.binding, BILLING_ISSUER), enforced: true },
      organiserEmail: fakeLookup().lookup,
    });

    const started = Temporal.Now.instant().epochMilliseconds;
    await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(swept).toBe(true);
    expect(held!.epochMilliseconds).toBeGreaterThanOrEqual(started + 15 * 60 * 1000);
    expect(zap.provisionCalls).toHaveLength(1);
    expect(zap.sendCalls.map((s) => s.body)).toEqual(["Are you free on our date?"]);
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
    await zap.client.sendC2bMessage("chat_kept", {
      senderProfileId: ORGANISER_PROFILE_ID,
      body: "Are you free on our date?",
    });

    await run(db, svc.open(openInput({ directoryVendorId: listing.id, listing })));
    expect(zap.provisionCalls).toEqual([]);
    expect(zap.sendCalls).toHaveLength(1);
    expect(enquiryRows(db)[0]).toMatchObject({
      routing: "thread",
      zapChatId: "chat_kept",
      handoffChatId: null,
      pendingBody: null,
    });
  });

  it("never gets a chat recorded by a buffered hand-off, which records threads only", async () => {
    const { db } = await emailEnquiry();
    const zap = fakeZap();
    const row = enquiryRows(db)[0]!;
    const exit = await run(db, flushBufferedEnquiry(zap.client, row, VENDOR_PROFILE_ID));
    expect(Exit.isSuccess(exit) && exit.value).toBe(false);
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

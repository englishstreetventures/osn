import { describe, expect, it } from "bun:test";

import { directoryVendors, vendorEnquiries, vendors, weddings } from "@cire/db";
import type { SendEmailInput } from "@shared/email";
import { eq, sql } from "drizzle-orm";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { CIRE_METRICS, type EnquiryRouting } from "../../src/metrics";
import { type BillingBinding, createBillingClient } from "../../src/services/billing";
import {
  claimReviewService,
  type ClaimReviewSweepOptions,
  owedEmailsQuery,
  type PendingClaimsSummary,
} from "../../src/services/claim-review";
import type { OsnOrganiserEmailLookup } from "../../src/services/osn-bridge";
import type { ZapChatClient } from "../../src/services/zap-bridge";
import { fakeBillingBinding } from "../test-helpers/billing-binding";
import { captureLogs } from "../test-helpers/capture-logs";
import { counterValue } from "../test-helpers/metrics-harness";
import { insertWedding } from "../test-helpers/wedding";

const COUPLE = "usr_couple";
const VENDOR = "usr_vendor";

function fakeZap() {
  const provisions: string[][] = [];
  const sent: string[] = [];
  const byChat: Record<string, string[]> = {};
  let seq = 0;
  const client: ZapChatClient = {
    async provisionC2bChat(input) {
      provisions.push(input.memberProfileIds);
      seq += 1;
      return { chatId: `chat_${seq}` };
    },
    async sendC2bMessage(chatId, input) {
      sent.push(input.body);
      (byChat[chatId] ??= []).push(input.body);
      return { messageId: `msg_${seq}`, createdAt: 0 };
    },
    async listC2bMessages(chatId) {
      return {
        messages: (byChat[chatId] ?? []).map((body, i) => ({
          id: `msg_${chatId}_${i}`,
          senderProfileId: COUPLE,
          body,
          createdAt: 0,
        })),
      };
    },
  } as ZapChatClient;
  return { client, provisions, sent };
}

function listing(db: TestDb, id: string, claimedBy: string | null, reviewOrgId: string | null) {
  const now = new Date();
  db.insert(directoryVendors)
    .values({
      id,
      ownerOrgId: claimedBy ? `org_${id}` : null,
      claimedByProfileId: claimedBy,
      reviewOrgId,
      reviewProfileId: reviewOrgId ? VENDOR : null,
      name: id,
      email: `${id}@vendor.test`,
      listed: claimedBy ? "live" : "draft",
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

/** `n` buffered enquiries to `dvId`, one per wedding (one thread per wedding and listing). */
function buffer(db: TestDb, dvId: string, n: number) {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    // Seconds apart: timestamps are stored at second precision.
    const now = new Date(Date.now() + i * 1000);
    const wid = `wed_${dvId}_${i}`;
    insertWedding(db, { id: wid, slug: wid, displayName: wid, owners: [COUPLE], createdAt: now });
    db.insert(vendors)
      .values({
        id: `ven_${wid}`,
        weddingId: wid,
        directoryVendorId: dvId,
        name: "CRM",
        category: "florist",
        status: "researching",
        sortOrder: 0,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const id = `enq_${wid}`;
    db.insert(vendorEnquiries)
      .values({
        id,
        weddingId: wid,
        directoryVendorId: dvId,
        vendorId: `ven_${wid}`,
        zapChatId: null,
        pendingBody: `body ${dvId} ${i}`,
        status: "open",
        createdBy: COUPLE,
        lastMessageAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ids.push(id);
  }
  return ids;
}

function db0() {
  const db = createDb(":memory:");
  seedDb(db);
  return db;
}

const sweep = (db: TestDb, zap: ZapChatClient | null, limit?: number) =>
  sweepWith(db, zap, limit === undefined ? {} : { limit });

const sweepWith = (db: TestDb, zap: ZapChatClient | null, options: ClaimReviewSweepOptions) =>
  Effect.runPromise(
    claimReviewService.sweep(zap, options).pipe(Effect.provideService(DbService, db)),
  );

const enquiry = (db: TestDb, id: string) =>
  db.select().from(vendorEnquiries).where(eq(vendorEnquiries.id, id)).get()!;

describe("claimReviewService.sweep", () => {
  it("hands a confirmed listing's buffered enquiries to its vendor", async () => {
    const db = db0();
    listing(db, "dv_confirmed", VENDOR, null);
    const [id] = buffer(db, "dv_confirmed", 1);
    const zap = fakeZap();

    const res = await sweep(db, zap.client);
    expect(res.handedOff).toBe(1);
    expect(zap.provisions).toEqual([[COUPLE, VENDOR]]);
    expect(zap.sent).toEqual(["body dv_confirmed 0"]);
    expect(enquiry(db, id!).zapChatId).toBe("chat_1");
    expect(enquiry(db, id!).pendingBody).toBeNull();
  });

  it("leaves a soft-deleted wedding's enquiry buffered, and hands it off once restored", async () => {
    const db = db0();
    listing(db, "dv_confirmed", VENDOR, null);
    const [id] = buffer(db, "dv_confirmed", 1);
    const weddingId = enquiry(db, id!).weddingId;
    db.update(weddings)
      .set({ deletedAt: new Date(), deletedByOsnProfileId: COUPLE })
      .where(eq(weddings.id, weddingId))
      .run();
    const zap = fakeZap();

    expect((await sweep(db, zap.client)).handedOff).toBe(0);
    expect(zap.provisions).toHaveLength(0);
    expect(enquiry(db, id!).pendingBody).toBe("body dv_confirmed 0");

    db.update(weddings)
      .set({ deletedAt: null, deletedByOsnProfileId: null })
      .where(eq(weddings.id, weddingId))
      .run();
    expect((await sweep(db, zap.client)).handedOff).toBe(1);
    expect(zap.sent).toEqual(["body dv_confirmed 0"]);
  });

  it("leaves enquiries to unclaimed and pending listings buffered", async () => {
    const db = db0();
    listing(db, "dv_unclaimed", null, null);
    listing(db, "dv_pending", null, "org_pending");
    const ids = [...buffer(db, "dv_unclaimed", 1), ...buffer(db, "dv_pending", 1)];
    const zap = fakeZap();

    const res = await sweep(db, zap.client);
    expect(res).toEqual({ handedOff: 0, pending: 1 });
    expect(zap.provisions).toHaveLength(0);
    for (const id of ids) expect(enquiry(db, id).pendingBody).not.toBeNull();
  });

  it("skips enquiries that are closed or already have a chat", async () => {
    const db = db0();
    listing(db, "dv_confirmed", VENDOR, null);
    const [closed, chatted] = buffer(db, "dv_confirmed", 2);
    db.update(vendorEnquiries)
      .set({ status: "closed" })
      .where(eq(vendorEnquiries.id, closed!))
      .run();
    db.update(vendorEnquiries)
      .set({ zapChatId: "chat_existing" })
      .where(eq(vendorEnquiries.id, chatted!))
      .run();
    const zap = fakeZap();

    expect((await sweep(db, zap.client)).handedOff).toBe(0);
    expect(zap.provisions).toHaveLength(0);
  });

  it("leaves an email enquiry alone: its stored message is never handed to Zap", async () => {
    const db = db0();
    listing(db, "dv_confirmed", VENDOR, null);
    const [emailed] = buffer(db, "dv_confirmed", 1);
    db.update(vendorEnquiries)
      .set({ routing: "email" })
      .where(eq(vendorEnquiries.id, emailed!))
      .run();
    const zap = fakeZap();

    expect((await sweep(db, zap.client)).handedOff).toBe(0);
    expect(zap.provisions).toHaveLength(0);
    expect(enquiry(db, emailed!)).toMatchObject({
      routing: "email",
      zapChatId: null,
      pendingBody: "body dv_confirmed 0",
    });
  });

  it("takes at most `limit` enquiries a run, oldest first, and the rest the next run", async () => {
    const db = db0();
    listing(db, "dv_busy", VENDOR, null);
    const ids = buffer(db, "dv_busy", 12);
    const zap = fakeZap();

    expect((await sweep(db, zap.client, 10)).handedOff).toBe(10);
    expect(enquiry(db, ids[0]!).zapChatId).not.toBeNull();
    expect(enquiry(db, ids[11]!).zapChatId).toBeNull();
    expect((await sweep(db, zap.client, 10)).handedOff).toBe(2);
    expect((await sweep(db, zap.client, 10)).handedOff).toBe(0);
    expect(zap.provisions).toHaveLength(12);
  });

  it("retries an enquiry whose hand-off failed", async () => {
    const db = db0();
    listing(db, "dv_flaky", VENDOR, null);
    const [id] = buffer(db, "dv_flaky", 1);
    const zap = fakeZap();
    const down = {
      ...zap.client,
      sendC2bMessage: async () => {
        throw new Error("zap down");
      },
    } as ZapChatClient;

    expect((await sweep(db, down)).handedOff).toBe(0);
    expect(enquiry(db, id!).pendingBody).not.toBeNull();
    // The failed run left its chat staged, not delivered: no reader sees a
    // thread while the first message waits.
    expect(enquiry(db, id!).zapChatId).toBeNull();
    expect(enquiry(db, id!).handoffChatId).toBe("chat_1");

    expect((await sweep(db, zap.client)).handedOff).toBe(1);
    expect(enquiry(db, id!).pendingBody).toBeNull();
    // The retry reused the staged chat rather than provisioning another.
    expect(zap.provisions).toHaveLength(1);
    expect(enquiry(db, id!).zapChatId).toBe("chat_1");
    expect(enquiry(db, id!).handoffChatId).toBeNull();
  });

  it("emails the operator once a run when claims wait, with counts only", async () => {
    const db = db0();
    listing(db, "dv_p1", null, "org_a");
    listing(db, "dv_p2", null, "org_b");
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000 - 60_000);
    db.update(directoryVendors)
      .set({ reviewRequestedAt: threeDaysAgo })
      .where(eq(directoryVendors.id, "dv_p1"))
      .run();
    db.update(directoryVendors)
      .set({ reviewRequestedAt: new Date() })
      .where(eq(directoryVendors.id, "dv_p2"))
      .run();

    const alerts: PendingClaimsSummary[] = [];
    const alertOperator = (summary: PendingClaimsSummary) =>
      Effect.sync(() => void alerts.push(summary));
    await sweepWith(db, null, { alertOperator });
    expect(alerts).toEqual([{ pending: 2, oldestWaitingDays: 3 }]);
  });

  it("does not email the operator when no claim waits", async () => {
    const db = db0();
    listing(db, "dv_confirmed", VENDOR, null);
    const alerts: PendingClaimsSummary[] = [];
    await sweepWith(db, null, {
      alertOperator: (summary) => Effect.sync(() => void alerts.push(summary)),
    });
    expect(alerts).toHaveLength(0);
  });

  it("without vendor chat, hands nothing off and keeps every enquiry buffered", async () => {
    const db = db0();
    listing(db, "dv_confirmed", VENDOR, null);
    const [id] = buffer(db, "dv_confirmed", 1);

    const logs = await captureLogs(async () => {
      expect((await sweep(db, null)).handedOff).toBe(0);
    });
    expect(enquiry(db, id!).pendingBody).not.toBeNull();
    expect(logs).toContain("vendor chat is not configured");
  });

  it("logs the number of claims waiting for an operator", async () => {
    const db = db0();
    listing(db, "dv_p1", null, "org_a");
    listing(db, "dv_p2", null, "org_b");

    let pending = -1;
    const logs = await captureLogs(async () => {
      pending = (await sweep(db, null)).pending;
    });
    expect(pending).toBe(2);
    expect(logs).toContain("vendor claims awaiting operator review");
  });
});

describe("claimReviewService.sweep: the vendor gate", () => {
  const COUPLE_EMAIL = "couple@couple.test";
  const FALLBACK_LINE = "billing could not answer";
  const CANNOT_EMAIL_LINE = "cannot be sent as an email";
  const NO_CHAT_LINE = "vendor chat is not configured";

  /** How many enquiries the sweep has counted as routed `routing`, so far in this run of the suite. */
  const handedTo = (routing: EnquiryRouting) =>
    counterValue(CIRE_METRICS.enquiryRouting, { routing, at: "handoff" });

  /** A binding whose `check` answers vendor_pro for every organisation as `answer` says. */
  const answering = (answer: "yes" | "no" | "unavailable"): Partial<BillingBinding> => ({
    check: async () =>
      answer === "unavailable"
        ? { ok: false, error: "unavailable" }
        : {
            ok: true,
            allowed: answer === "yes",
            reason: answer === "yes" ? "subscription" : "none",
            status: answer === "yes" ? "active" : null,
            until: null,
          },
  });

  /** The couple's address lookup and a transport; the transport refuses every email when `refuses` is set. */
  function delivery(answer: "address" | "down" | "no_address" = "address", refuses = false) {
    const sent: SendEmailInput[] = [];
    const refused: SendEmailInput[] = [];
    const asked: string[][] = [];
    const lookup: OsnOrganiserEmailLookup = async (ids) => {
      asked.push([...ids]);
      if (answer === "down") return { answered: false, emails: new Map() };
      if (answer === "no_address") return { answered: true, emails: new Map() };
      return { answered: true, emails: new Map(ids.map((id) => [id, COUPLE_EMAIL])) };
    };
    const sendEmail = (msg: SendEmailInput) =>
      Effect.sync(() => {
        (refuses ? refused : sent).push(msg);
        return !refuses;
      });
    return { emailOnly: { lookup, sendEmail }, sent, refused, asked };
  }

  function gated(answer: "yes" | "no" | "unavailable", enforced = true) {
    const billing = fakeBillingBinding(answering(answer));
    return {
      gate: { billing: createBillingClient(billing.binding, "https://id.musubi.test"), enforced },
      calls: billing.calls,
    };
  }

  /** Puts an enquiry's last attempt an hour back, so a bump is visible at second precision. */
  const age = (db: TestDb, id: string) => {
    const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
    db.update(vendorEnquiries).set({ updatedAt: hourAgo }).where(eq(vendorEnquiries.id, id)).run();
    return enquiry(db, id).updatedAt.getTime();
  };

  it("turns a non-subscriber's buffered enquiry into an email replying to the couple, with no Zap call", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    const [id] = buffer(db, "dv_free", 1);
    const zap = fakeZap();
    const { gate, calls } = gated("no");
    const mail = delivery();
    const emailed = await handedTo("email");

    let res = { handedOff: -1, pending: -1 };
    const logs = await captureLogs(async () => {
      res = await sweepWith(db, zap.client, { gate, emailOnly: mail.emailOnly });
    });
    expect(await handedTo("email")).toBe(emailed + 1);
    expect(logs).not.toContain(CANNOT_EMAIL_LINE);
    expect(logs).not.toContain(FALLBACK_LINE);
    expect(res.handedOff).toBe(0);
    expect(zap.provisions).toEqual([]);
    expect(zap.sent).toEqual([]);
    expect(calls).toEqual([
      {
        method: "check",
        input: { ref: "https://id.musubi.test:org_dv_free", feature: "vendor_pro" },
      },
    ]);
    expect(enquiry(db, id!)).toMatchObject({
      routing: "email",
      zapChatId: null,
      pendingBody: "body dv_free 0",
    });
    expect(mail.asked).toEqual([[COUPLE]]);
    expect(mail.sent).toEqual([
      {
        template: "enquiry-new",
        to: "dv_free@vendor.test",
        replyTo: COUPLE_EMAIL,
        data: {
          emailOnly: true,
          vendorName: "dv_free",
          weddingName: "wed_dv_free_0",
          message: "body dv_free 0",
          coupleEmail: COUPLE_EMAIL,
        },
      },
    ]);

    // Done once: the next run finds nothing to hand off or send.
    await sweepWith(db, zap.client, { gate, emailOnly: mail.emailOnly });
    expect(mail.sent).toHaveLength(1);
  });

  it("hands a subscriber's buffered enquiry to its vendor", async () => {
    const db = db0();
    listing(db, "dv_paid", VENDOR, null);
    const [id] = buffer(db, "dv_paid", 1);
    const zap = fakeZap();
    const mail = delivery();
    const threads = await handedTo("thread");
    const fallbacks = await handedTo("fallback");

    let res = { handedOff: -1, pending: -1 };
    const logs = await captureLogs(async () => {
      res = await sweepWith(db, zap.client, {
        gate: gated("yes").gate,
        emailOnly: mail.emailOnly,
      });
    });
    expect(await handedTo("thread")).toBe(threads + 1);
    expect(await handedTo("fallback")).toBe(fallbacks);
    expect(logs).not.toContain(FALLBACK_LINE);
    expect(res.handedOff).toBe(1);
    expect(enquiry(db, id!)).toMatchObject({ routing: "thread", zapChatId: "chat_1" });
    expect(mail.sent).toEqual([]);
  });

  it("hands it to its vendor when billing cannot answer, and writes one error line", async () => {
    const db = db0();
    listing(db, "dv_unknown", VENDOR, null);
    const [id] = buffer(db, "dv_unknown", 1);
    const zap = fakeZap();
    const mail = delivery();
    const { gate, calls } = gated("unavailable");
    const threads = await handedTo("thread");
    const fallbacks = await handedTo("fallback");

    const logs = await captureLogs(async () => {
      await sweepWith(db, zap.client, { gate, emailOnly: mail.emailOnly });
    });
    // Asked once: the next run asks again, so the sweep does not wait on a retry.
    expect(calls).toHaveLength(1);
    expect(await handedTo("fallback")).toBe(fallbacks + 1);
    expect(await handedTo("thread")).toBe(threads);
    expect(enquiry(db, id!).zapChatId).toBe("chat_1");
    expect(mail.sent).toEqual([]);
    expect(logs.split("\n").filter((line) => line.includes(FALLBACK_LINE))).toHaveLength(1);
  });

  it("asks billing once an organisation a run, however many of its enquiries wait", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    buffer(db, "dv_free", 3);
    const { gate, calls } = gated("no");
    const mail = delivery();

    await sweepWith(db, fakeZap().client, { gate, emailOnly: mail.emailOnly });
    expect(calls).toHaveLength(1);
    expect(mail.asked).toEqual([[COUPLE]]);
    expect(mail.sent).toHaveLength(3);
  });

  it("never asks billing while the gate is not enforced", async () => {
    const db = db0();
    listing(db, "dv_confirmed", VENDOR, null);
    const [id] = buffer(db, "dv_confirmed", 1);
    const { gate, calls } = gated("no", false);
    const mail = delivery();

    await sweepWith(db, fakeZap().client, { gate, emailOnly: mail.emailOnly });
    expect(calls).toEqual([]);
    expect(enquiry(db, id!).zapChatId).toBe("chat_1");
    expect(mail.sent).toEqual([]);
  });

  it("sends a non-subscriber's enquiry as an email with no vendor chat, and leaves a subscriber's buffered", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    const [free] = buffer(db, "dv_free", 1);
    const mail = delivery();

    const logs = await captureLogs(async () => {
      await sweepWith(db, null, { gate: gated("no").gate, emailOnly: mail.emailOnly });
    });
    expect(enquiry(db, free!).routing).toBe("email");
    expect(mail.sent).toHaveLength(1);
    // Nothing waits on vendor chat: the one enquiry went by email.
    expect(logs).not.toContain(NO_CHAT_LINE);

    const db2 = db0();
    listing(db2, "dv_paid", VENDOR, null);
    const [paid] = buffer(db2, "dv_paid", 1);
    await sweepWith(db2, null, { gate: gated("yes").gate, emailOnly: mail.emailOnly });
    expect(enquiry(db2, paid!)).toMatchObject({ routing: "thread", zapChatId: null });
  });

  it("asks billing nothing for an enquiry to a listing no organisation owns, and hands it to its vendor", async () => {
    const db = db0();
    listing(db, "dv_unowned", VENDOR, null);
    db.update(directoryVendors)
      .set({ ownerOrgId: null })
      .where(eq(directoryVendors.id, "dv_unowned"))
      .run();
    const [id] = buffer(db, "dv_unowned", 1);
    const { gate, calls } = gated("no");
    const mail = delivery();

    await sweepWith(db, fakeZap().client, { gate, emailOnly: mail.emailOnly });
    expect(calls).toEqual([]);
    expect(enquiry(db, id!).zapChatId).toBe("chat_1");
    expect(mail.sent).toEqual([]);
  });

  it("sends nothing for an enquiry handed to its thread while the sweep looked up the couple", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    const [id] = buffer(db, "dv_free", 1);
    const mail = delivery();
    // Another writer hands the enquiry over between the sweep's read and its write.
    const lookup: OsnOrganiserEmailLookup = async (ids) => {
      db.update(vendorEnquiries)
        .set({ zapChatId: "chat_elsewhere", pendingBody: null })
        .where(eq(vendorEnquiries.id, id!))
        .run();
      return mail.emailOnly.lookup(ids);
    };
    const emailed = await handedTo("email");

    await sweepWith(db, fakeZap().client, {
      gate: gated("no").gate,
      emailOnly: { ...mail.emailOnly, lookup },
    });
    expect(mail.sent).toEqual([]);
    expect(await handedTo("email")).toBe(emailed);
    expect(enquiry(db, id!)).toMatchObject({ routing: "thread", zapChatId: "chat_elsewhere" });
  });

  it("sends what it can and moves back only the enquiry it cannot send", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    listing(db, "dv_mute", VENDOR, null);
    db.update(directoryVendors)
      .set({ email: null })
      .where(eq(directoryVendors.id, "dv_mute"))
      .run();
    const [sendable] = buffer(db, "dv_free", 1);
    const [stuck] = buffer(db, "dv_mute", 1);
    const before = age(db, stuck!);
    const mail = delivery();

    const logs = await captureLogs(async () => {
      await sweepWith(db, fakeZap().client, { gate: gated("no").gate, emailOnly: mail.emailOnly });
    });
    expect(enquiry(db, sendable!).routing).toBe("email");
    expect(mail.sent.map((m) => m.to)).toEqual(["dv_free@vendor.test"]);
    expect(enquiry(db, stuck!)).toMatchObject({ routing: "thread", zapChatId: null });
    expect(enquiry(db, stuck!).updatedAt.getTime()).toBeGreaterThan(before);
    expect(logs.split("\n").filter((line) => line.includes(CANNOT_EMAIL_LINE))).toHaveLength(1);
  });

  it.each([
    ["no email delivery is wired", "absent"],
    ["osn-api does not answer", "down"],
    ["the couple's account holds no address", "no_address"],
    ["the listing has no address", "no_listing_email"],
  ] as const)(
    "leaves a non-subscriber's enquiry buffered and moved back, with one warning, when %s",
    async (_label, problem) => {
      const db = db0();
      listing(db, "dv_free", VENDOR, null);
      const [id] = buffer(db, "dv_free", 1);
      if (problem === "no_listing_email") {
        db.update(directoryVendors)
          .set({ email: null })
          .where(eq(directoryVendors.id, "dv_free"))
          .run();
      }
      const before = age(db, id!);
      const mail = delivery(problem === "down" || problem === "no_address" ? problem : "address");
      const zap = fakeZap();

      const logs = await captureLogs(async () => {
        await sweepWith(db, zap.client, {
          gate: gated("no").gate,
          ...(problem === "absent" ? {} : { emailOnly: mail.emailOnly }),
        });
      });
      const after = enquiry(db, id!);
      expect(after).toMatchObject({
        routing: "thread",
        zapChatId: null,
        pendingBody: "body dv_free 0",
      });
      expect(after.updatedAt.getTime()).toBeGreaterThan(before);
      expect(zap.provisions).toEqual([]);
      expect(mail.sent).toEqual([]);
      expect(logs.split("\n").filter((line) => line.includes(CANNOT_EMAIL_LINE))).toHaveLength(1);
      expect(logs).not.toContain(COUPLE_EMAIL);
    },
  );

  // -- An email still owed: the send failed, so the enquiry waits for a later run.

  /** Makes `id` an email enquiry whose email is owed, due at `dueAt`. */
  const owe = (db: TestDb, id: string, dueAt: Date) =>
    db
      .update(vendorEnquiries)
      .set({ routing: "email", emailDueAt: dueAt })
      .where(eq(vendorEnquiries.id, id))
      .run();
  const hourAgo = () => new Date(Date.now() - 60 * 60 * 1000);
  const inAnHour = () => new Date(Date.now() + 60 * 60 * 1000);

  it("sends an owed email once its due time has passed, replying to the couple, and owes nothing after", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    const [id] = buffer(db, "dv_free", 1);
    owe(db, id!, hourAgo());
    const { gate, calls } = gated("no");
    const mail = delivery();
    const zap = fakeZap();
    const emailed = await handedTo("email");

    await sweepWith(db, zap.client, { gate, emailOnly: mail.emailOnly });
    // A retry is not a new routing: the enquiry was counted when it became an email.
    expect(await handedTo("email")).toBe(emailed);
    expect(mail.sent).toEqual([
      {
        template: "enquiry-new",
        to: "dv_free@vendor.test",
        replyTo: COUPLE_EMAIL,
        data: {
          emailOnly: true,
          vendorName: "dv_free",
          weddingName: "wed_dv_free_0",
          message: "body dv_free 0",
          coupleEmail: COUPLE_EMAIL,
        },
      },
    ]);
    expect(enquiry(db, id!)).toMatchObject({
      routing: "email",
      emailDueAt: null,
      zapChatId: null,
      pendingBody: "body dv_free 0",
    });
    // The gate chose email when the enquiry was routed; a retry does not ask again.
    expect(calls).toEqual([]);
    expect(zap.provisions).toEqual([]);

    await sweepWith(db, zap.client, { gate, emailOnly: mail.emailOnly });
    expect(mail.sent).toHaveLength(1);
  });

  it("leaves an owed email alone until its due time has passed", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    const [id] = buffer(db, "dv_free", 1);
    owe(db, id!, inAnHour());
    const was = enquiry(db, id!).emailDueAt;
    const mail = delivery();

    await sweepWith(db, fakeZap().client, { gate: gated("no").gate, emailOnly: mail.emailOnly });
    expect(mail.sent).toEqual([]);
    expect(enquiry(db, id!).emailDueAt).toEqual(was);
  });

  it("owes the email when the send that turns a buffered enquiry into one fails, and a later run sends it once", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    const [id] = buffer(db, "dv_free", 1);
    const zap = fakeZap();
    const down = delivery("address", true);
    const before = Date.now();

    await sweepWith(db, zap.client, { gate: gated("no").gate, emailOnly: down.emailOnly });
    expect(down.refused).toHaveLength(1);
    const owed = enquiry(db, id!);
    expect(owed).toMatchObject({
      routing: "email",
      zapChatId: null,
      pendingBody: "body dv_free 0",
    });
    // Not tried again for the 15 minutes the claim holds.
    expect(owed.emailDueAt!.getTime()).toBeGreaterThanOrEqual(before + 15 * 60 * 1000);
    expect(zap.provisions).toEqual([]);

    // A later run, once the claim has run out.
    owe(db, id!, hourAgo());
    const up = delivery();
    await sweepWith(db, zap.client, { gate: gated("no").gate, emailOnly: up.emailOnly });
    expect(up.sent.map((m) => m.to)).toEqual(["dv_free@vendor.test"]);
    expect(enquiry(db, id!).emailDueAt).toBeNull();
    expect(zap.provisions).toEqual([]);
  });

  it("moves an owed email's due time later when its retry fails again", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    const [id] = buffer(db, "dv_free", 1);
    owe(db, id!, hourAgo());
    const down = delivery("address", true);

    await sweepWith(db, fakeZap().client, { gate: gated("no").gate, emailOnly: down.emailOnly });
    expect(down.refused).toHaveLength(1);
    expect(enquiry(db, id!).routing).toBe("email");
    expect(enquiry(db, id!).emailDueAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it("sends nothing for an owed email another run claimed after this one read it", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    const [id] = buffer(db, "dv_free", 1);
    owe(db, id!, hourAgo());
    const mail = delivery();
    // The other run claims the row between this run's read and its write.
    const lookup: OsnOrganiserEmailLookup = async (ids) => {
      owe(db, id!, inAnHour());
      return mail.emailOnly.lookup(ids);
    };

    await sweepWith(db, fakeZap().client, {
      gate: gated("no").gate,
      emailOnly: { ...mail.emailOnly, lookup },
    });
    expect(mail.sent).toEqual([]);
  });

  it.each([
    ["no email delivery is wired", "absent"],
    ["osn-api does not answer", "down"],
    ["the couple's account holds no address", "no_address"],
    ["the listing has no address", "no_listing_email"],
  ] as const)(
    "keeps an owed email owed and moves it back, with one warning, when %s",
    async (_label, problem) => {
      const db = db0();
      listing(db, "dv_free", VENDOR, null);
      const [id] = buffer(db, "dv_free", 1);
      owe(db, id!, hourAgo());
      if (problem === "no_listing_email") {
        db.update(directoryVendors)
          .set({ email: null })
          .where(eq(directoryVendors.id, "dv_free"))
          .run();
      }
      const mail = delivery(problem === "down" || problem === "no_address" ? problem : "address");

      const logs = await captureLogs(async () => {
        await sweepWith(db, fakeZap().client, {
          gate: gated("no").gate,
          ...(problem === "absent" ? {} : { emailOnly: mail.emailOnly }),
        });
      });
      const after = enquiry(db, id!);
      expect(after).toMatchObject({ routing: "email", pendingBody: "body dv_free 0" });
      expect(after.emailDueAt!.getTime()).toBeGreaterThan(Date.now());
      expect(mail.sent).toEqual([]);
      expect(logs.split("\n").filter((line) => line.includes(CANNOT_EMAIL_LINE))).toHaveLength(1);
    },
  );

  it("sends no owed email for a closed enquiry or a soft-deleted wedding", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    const [closed, deleted] = buffer(db, "dv_free", 2);
    owe(db, closed!, hourAgo());
    owe(db, deleted!, hourAgo());
    db.update(vendorEnquiries)
      .set({ status: "closed" })
      .where(eq(vendorEnquiries.id, closed!))
      .run();
    db.update(weddings)
      .set({ deletedAt: new Date(), deletedByOsnProfileId: COUPLE })
      .where(eq(weddings.id, enquiry(db, deleted!).weddingId))
      .run();
    const mail = delivery();

    await sweepWith(db, fakeZap().client, { gate: gated("no").gate, emailOnly: mail.emailOnly });
    expect(mail.sent).toEqual([]);
  });

  it("reads the owed emails through their partial index, with no scan of the table", () => {
    const db = db0();
    const { sql: text, params } = owedEmailsQuery(db, new Date(), 50).toSQL();
    const plan = (
      db.$client.query(`EXPLAIN QUERY PLAN ${text}`).all(...(params as never[])) as Array<{
        detail: string;
      }>
    )
      .map((row) => row.detail)
      .join("\n");
    expect(plan).toMatch(/SEARCH vendor_enquiries USING INDEX vendor_enquiries_email_due_idx/);
    expect(plan).not.toMatch(/SCAN vendor_enquiries/);
  });

  it("hands the other vendors' enquiries off when a database write for one of the emails fails", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    listing(db, "dv_mute", VENDOR, null);
    listing(db, "dv_paid", VENDOR, null);
    db.update(directoryVendors)
      .set({ email: null })
      .where(eq(directoryVendors.id, "dv_mute"))
      .run();
    const [free] = buffer(db, "dv_free", 1);
    const [mute] = buffer(db, "dv_mute", 1);
    const [paid] = buffer(db, "dv_paid", 1);
    // Every write to the two free vendors' enquiries fails: the email claim
    // for dv_free, and the move to the back for dv_mute, which has no address.
    db.run(
      sql.raw(
        "CREATE TRIGGER d1_down BEFORE UPDATE ON vendor_enquiries WHEN OLD.directory_vendor_id IN ('dv_free', 'dv_mute') BEGIN SELECT RAISE(ABORT, 'D1 is down'); END",
      ),
    );
    const billing = fakeBillingBinding({
      check: async (ref) => {
        const allowed = ref.endsWith(":org_dv_paid");
        return {
          ok: true,
          allowed,
          reason: allowed ? "subscription" : "none",
          status: allowed ? "active" : null,
          until: null,
        };
      },
    });
    const mail = delivery();
    const zap = fakeZap();

    const logs = await captureLogs(async () => {
      await sweepWith(db, zap.client, {
        gate: {
          billing: createBillingClient(billing.binding, "https://id.musubi.test"),
          enforced: true,
        },
        emailOnly: mail.emailOnly,
      });
    });
    expect(enquiry(db, paid!).zapChatId).toBe("chat_1");
    expect(enquiry(db, free!)).toMatchObject({
      routing: "thread",
      zapChatId: null,
      pendingBody: "body dv_free 0",
    });
    expect(enquiry(db, mute!)).toMatchObject({ routing: "thread", zapChatId: null });
    expect(mail.sent).toEqual([]);
    expect(
      logs.split("\n").filter((line) => line.includes("could not be sent as an email")),
    ).toHaveLength(1);
  });
});

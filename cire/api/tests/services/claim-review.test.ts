import { afterEach, describe, expect, it, setSystemTime } from "bun:test";

import {
  directoryVendors,
  vendorEnquiries,
  vendorEnquirySends,
  vendors,
  weddingHosts,
  weddings,
} from "@cire/db";
import { epochSecondsToInstant } from "@cire/db/instant";
import { memoryDeletionRecordBucket, SWEEP_STOP_KEY } from "@shared/db-utils/deletion-replay";
import type { SendEmailInput } from "@shared/email";
import { Temporal } from "@shared/temporal";
import { and, eq, sql } from "drizzle-orm";
import { Clock, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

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
  perRunCap,
  waitingEnquiriesQuery,
} from "../../src/services/claim-review";
import type { EmailOutcome } from "../../src/services/enquiries";
import type {
  OsnOrganiserEmailLookup,
  OsnProfileDisplayResolver,
} from "../../src/services/osn-bridge";
import { MAX_MESSAGE_LENGTH, type ZapChatClient } from "../../src/services/zap-bridge";
import { beforeStatement, failStatements, recordStatements } from "../test-helpers";
import { fakeBillingBinding } from "../test-helpers/billing-binding";
import { captureLogs } from "../test-helpers/capture-logs";
import { fakeZapChats } from "../test-helpers/fake-zap";
import { counterValue } from "../test-helpers/metrics-harness";
import { everyoneHasAProfile } from "../test-helpers/profiles";
import { insertWedding } from "../test-helpers/wedding";

const COUPLE = "usr_couple";
const VENDOR = "usr_vendor";

const VENDOR_LINK = "https://vendor.cireweddings.test/#/enquiries";

function fakeZap() {
  const zap = fakeZapChats();
  return {
    client: zap.client,
    get provisions() {
      return zap.provisions.map((p) => p.memberProfileIds);
    },
    get sent() {
      return zap.posted.map((m) => m.body);
    },
    get sides() {
      return zap.posted.map((m) => m.side);
    },
  };
}

function listing(db: TestDb, id: string, claimedBy: string | null, reviewOrgId: string | null) {
  const now = Temporal.Now.instant();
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

const MAKER = "usr_maker";

function buffer(db: TestDb, dvId: string, n: number, madeBy = MAKER) {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const now = Temporal.Instant.fromEpochMilliseconds(
      Temporal.Now.instant().epochMilliseconds + i * 1000,
    );
    const wid = `wed_${dvId}_${i}`;
    insertWedding(db, { id: wid, slug: wid, displayName: wid, owners: [COUPLE], createdAt: now });
    db.update(weddingHosts)
      .set({ addedByOsnProfileId: madeBy })
      .where(eq(weddingHosts.weddingId, wid))
      .run();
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
    claimReviewService
      .sweep(zap, { resolveDisplays: everyoneHasAProfile, ...options })
      .pipe(Effect.provideService(DbService, db)),
  );

const enquiry = (db: TestDb, id: string) =>
  db.select().from(vendorEnquiries).where(eq(vendorEnquiries.id, id)).get()!;

const sit = (db: TestDb, id: string, osnProfileId: string) =>
  db
    .insert(weddingHosts)
    .values({
      id: `whost_${osnProfileId}_${id}`,
      weddingId: enquiry(db, id).weddingId,
      osnProfileId,
      addedByOsnProfileId: COUPLE,
      role: "editor",
      createdAt: Temporal.Now.instant(),
    })
    .run();

const seatOf = (db: TestDb, id: string) =>
  and(eq(weddingHosts.weddingId, enquiry(db, id).weddingId), eq(weddingHosts.osnProfileId, COUPLE));

const giveRole = (db: TestDb, id: string, role: typeof weddingHosts.$inferInsert.role) =>
  db.update(weddingHosts).set({ role }).where(seatOf(db, id)).run();

const LOSES_ENQUIRIES: Array<[string, (db: TestDb, id: string) => unknown]> = [
  ["has left the wedding", (db, id) => db.delete(weddingHosts).where(seatOf(db, id)).run()],
  ["is a helper", (db, id) => giveRole(db, id, "helper")],
];

describe("claimReviewService.sweep", () => {
  it.each([
    ["its claimant", VENDOR],
    ["no claimant", null],
  ])("hands an owned listing's buffered enquiries to its vendor, with %s", async (_, claimant) => {
    const db = db0();
    listing(db, "dv_confirmed", VENDOR, null);
    db.update(directoryVendors).set({ claimedByProfileId: claimant }).run();
    const [id] = buffer(db, "dv_confirmed", 1);
    const zap = fakeZap();

    const res = await sweep(db, zap.client);
    expect(res.handedOff).toBe(1);
    expect(zap.provisions).toEqual([[COUPLE]]);
    expect(zap.sent).toEqual(["body dv_confirmed 0"]);
    expect(zap.sides).toEqual(["consumer"]);
    expect(enquiry(db, id!).zapChatId).toBe("chat_1");
    expect(enquiry(db, id!).pendingBody).toBeNull();
  });

  it("hands nothing over while a restore's stop stands, still counts the claims that wait, and hands over once it lifts", async () => {
    const db = db0();
    listing(db, "dv_confirmed", VENDOR, null);
    listing(db, "dv_waiting", null, "org_waiting");
    db.update(directoryVendors)
      .set({ reviewRequestedAt: Temporal.Now.instant() })
      .where(eq(directoryVendors.id, "dv_waiting"))
      .run();
    const [id] = buffer(db, "dv_confirmed", 1);
    const zap = fakeZap();
    const bucket = memoryDeletionRecordBucket();
    const run = () => sweepWith(db, zap.client, { restoreStop: { bucket, deployed: true } });

    await bucket.put(SWEEP_STOP_KEY, "restore");
    expect(await run()).toEqual({ handedOff: 0, pending: 1 });
    expect(zap.sent).toEqual([]);
    expect(enquiry(db, id!).pendingBody).toBe("body dv_confirmed 0");

    await bucket.delete(SWEEP_STOP_KEY);
    expect(await run()).toEqual({ handedOff: 1, pending: 1 });
    expect(zap.sent).toEqual(["body dv_confirmed 0"]);
  });

  it("leaves a soft-deleted wedding's enquiry buffered, and hands it off once restored", async () => {
    const db = db0();
    listing(db, "dv_confirmed", VENDOR, null);
    const [id] = buffer(db, "dv_confirmed", 1);
    const weddingId = enquiry(db, id!).weddingId;
    db.update(weddings)
      .set({ deletedAt: Temporal.Now.instant(), deletedByOsnProfileId: COUPLE })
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
    expect(enquiry(db, id!).zapChatId).toBeNull();
    expect(enquiry(db, id!).handoffChatId).toBe("chat_1");

    expect((await sweep(db, zap.client)).handedOff).toBe(1);
    expect(enquiry(db, id!).pendingBody).toBeNull();
    expect(zap.provisions).toHaveLength(1);
    expect(enquiry(db, id!).zapChatId).toBe("chat_1");
    expect(enquiry(db, id!).handoffChatId).toBeNull();
  });

  it("emails the operator once a run when claims wait, with counts only", async () => {
    const db = db0();
    listing(db, "dv_p1", null, "org_a");
    listing(db, "dv_p2", null, "org_b");
    const threeDaysAgo = Temporal.Instant.fromEpochMilliseconds(
      Temporal.Now.instant().epochMilliseconds - 3 * 24 * 60 * 60 * 1000 - 60_000,
    );
    db.update(directoryVendors)
      .set({ reviewRequestedAt: threeDaysAgo })
      .where(eq(directoryVendors.id, "dv_p1"))
      .run();
    db.update(directoryVendors)
      .set({ reviewRequestedAt: Temporal.Now.instant() })
      .where(eq(directoryVendors.id, "dv_p2"))
      .run();

    const alerts: PendingClaimsSummary[] = [];
    const alertOperator = (summary: PendingClaimsSummary) =>
      Effect.sync(() => void alerts.push(summary));
    await sweepWith(db, null, { alertOperator });
    expect(alerts).toEqual([{ pending: 2, oldestWaitingDays: 3 }]);
  });

  const HANDLES = { usr_here: "here", usr_leaving: "deleted_0123456789ab" };
  const displays =
    (handles: Record<string, string>): OsnProfileDisplayResolver =>
    async (ids) =>
      new Map(
        ids.flatMap((id) =>
          handles[id] ? [[id, { handle: handles[id], displayName: null, avatarUrl: null }]] : [],
        ),
      );

  it("delivers a waiting enquiry only for a sender who still has a profile, and lets the others wait", async () => {
    const db = db0();
    listing(db, "dv_senders", VENDOR, null);
    const [gone, leaving, here] = buffer(db, "dv_senders", 3);
    for (const [id, createdBy, waited] of [
      [gone!, "usr_gone", 3],
      [leaving!, "usr_leaving", 2],
      [here!, "usr_here", 1],
    ] as const) {
      const updatedAt = Temporal.Now.instant().subtract({ hours: waited });
      db.update(vendorEnquiries)
        .set({ createdBy, updatedAt })
        .where(eq(vendorEnquiries.id, id))
        .run();
      sit(db, id, createdBy);
    }
    const waiting = [gone!, leaving!].map((id) => enquiry(db, id));
    const mailed: SendEmailInput[] = [];
    const zap = fakeZap();
    const daily = (handles: Record<string, string>, limit = 10) =>
      sweepWith(db, zap.client, {
        limit,
        resolveDisplays: displays(handles),
        vendorMail: {
          enquiriesUrl: VENDOR_LINK,
          sendEmail: (msg) => Effect.sync(() => (mailed.push(msg), "taken")),
        },
      });

    expect((await daily(HANDLES, 2)).handedOff).toBe(0);
    expect((await daily(HANDLES, 1)).handedOff).toBe(1);
    expect(zap.provisions).toEqual([["usr_here"]]);
    expect(zap.sent).toEqual(["body dv_senders 2"]);
    expect(mailed).toHaveLength(1);
    for (const before of waiting) {
      expect(enquiry(db, before.id)).toEqual({ ...before, updatedAt: expect.anything() });
    }

    expect((await daily({ ...HANDLES, usr_leaving: "back" })).handedOff).toBe(1);
    expect(zap.sent).toEqual(["body dv_senders 2", "body dv_senders 1"]);
  });

  it.each<[string, OsnProfileDisplayResolver | undefined, boolean]>([
    ["is not configured", undefined, false],
    [
      "does not answer",
      async (_, options) => {
        options?.unanswered?.();
        return new Map();
      },
      false,
    ],
    ["throws", () => Promise.reject(new Error("osn-api down")), false],
    ["names no profile", async () => new Map(), true],
  ])("delivers nothing while the profile lookup %s", async (_, resolveDisplays, answered) => {
    const db = db0();
    listing(db, "dv_senders", VENDOR, null);
    const [id] = buffer(db, "dv_senders", 1);
    const zap = fakeZapChats();
    let swept: Awaited<ReturnType<typeof sweepWith>> | undefined;
    const logs = await captureLogs(async () => {
      swept = await sweepWith(db, zap.client, { resolveDisplays });
    });
    expect(swept!.handedOff).toBe(0);
    expect(zap.calls).toEqual([]);
    expect(enquiry(db, id!)).toMatchObject({
      routing: "thread",
      zapChatId: null,
      handoffUntil: null,
      pendingBody: "body dv_senders 0",
    });
    expect(logs).toContain("WARN");
    expect(logs).toMatch(new RegExp(`osnAnswered\\W+${answered}\\b`));
    expect(logs).not.toContain(COUPLE);
  });

  it.each(LOSES_ENQUIRIES)(
    "leaves waiting an enquiry whose sender %s, and gives its place to one it may deliver",
    async (_, loses) => {
      const db = db0();
      listing(db, "dv_seats", VENDOR, null);
      const [left, here] = buffer(db, "dv_seats", 2);
      loses(db, left!);
      const updatedAt = Temporal.Now.instant().subtract({ hours: 3 });
      db.update(vendorEnquiries).set({ updatedAt }).where(eq(vendorEnquiries.id, left!)).run();
      const before = enquiry(db, left!);
      const asked: string[][] = [];
      const zap = fakeZap();
      const daily = () =>
        sweepWith(db, zap.client, {
          limit: 1,
          resolveDisplays: async (ids) => {
            asked.push([...ids]);
            return everyoneHasAProfile(ids);
          },
        });

      let first: Awaited<ReturnType<typeof daily>> | undefined;
      const logs = await captureLogs(async () => {
        first = await daily();
      });
      expect(first!.handedOff).toBe(1);
      expect(asked).toEqual([[COUPLE]]);
      expect(zap.sent).toEqual(["body dv_seats 1"]);
      expect(enquiry(db, here!).zapChatId).toBe("chat_1");
      expect(logs).toContain("WARN");
      expect(logs).toMatch(/withoutASeat\D+1\b/);
      expect(logs).not.toContain(COUPLE);
      expect(enquiry(db, left!)).toEqual({ ...before, updatedAt: expect.anything() });
      expect(enquiry(db, left!).updatedAt.epochMilliseconds).toBeGreaterThan(
        updatedAt.epochMilliseconds,
      );

      asked.length = 0;
      expect((await daily()).handedOff).toBe(0);
      expect(asked).toEqual([]);
      expect(zap.provisions).toHaveLength(1);

      db.delete(weddingHosts).where(seatOf(db, left!)).run();
      sit(db, left!, COUPLE);
      expect((await daily()).handedOff).toBe(1);
      expect(zap.sent).toEqual(["body dv_seats 1", "body dv_seats 0"]);
    },
  );

  it("fills its places with enquiries it may deliver, however many older ones it may not", async () => {
    const db = db0();
    listing(db, "dv_seats", VENDOR, null);
    const ids = buffer(db, "dv_seats", 14);
    for (const id of ids.slice(0, 12)) {
      db.delete(weddingHosts).where(seatOf(db, id)).run();
      const updatedAt = Temporal.Now.instant().subtract({ hours: 3 });
      db.update(vendorEnquiries).set({ updatedAt }).where(eq(vendorEnquiries.id, id)).run();
    }
    const zap = fakeZap();
    expect((await sweep(db, zap.client, 2)).handedOff).toBe(2);
    expect(zap.sent.toSorted()).toEqual(["body dv_seats 12", "body dv_seats 13"]);
  });

  it("delivers an enquiry whose sender may now only view the wedding", async () => {
    const db = db0();
    listing(db, "dv_seats", VENDOR, null);
    const [id] = buffer(db, "dv_seats", 1);
    giveRole(db, id!, "viewer");
    expect((await sweep(db, fakeZap().client)).handedOff).toBe(1);
  });

  it.each(LOSES_ENQUIRIES)(
    "opens no chat when the sender %s between the run's read and its claim",
    async (_, loses) => {
      const db = db0();
      listing(db, "dv_seats", VENDOR, null);
      const [id] = buffer(db, "dv_seats", 1);
      beforeStatement(db, /^update "vendor_enquiries" set "handoff_until"/, () => {
        loses(db, id!);
      });
      const before = enquiry(db, id!);
      const zap = fakeZapChats();
      expect((await sweep(db, zap.client)).handedOff).toBe(0);
      expect(zap.calls).toEqual([]);
      expect(enquiry(db, id!)).toEqual(before);
    },
  );

  it("delivers 10 enquiries a run when nothing else is set, and counts what is left", async () => {
    const db = db0();
    listing(db, "dv_busy", VENDOR, null);
    buffer(db, "dv_busy", 13);
    const zap = fakeZap();
    const daily = async () => {
      let handedOff = 0;
      const logs = await captureLogs(async () => {
        ({ handedOff } = await sweep(db, zap.client));
      });
      return { handedOff, capped: capLines(logs) };
    };
    const first = await daily();
    expect(first.handedOff).toBe(10);
    expect(first.capped).toHaveLength(1);
    expect(first.capped[0]).toMatch(/handOffsLeft\D+3\b/);
    expect(first.capped[0]).toMatch(/emailsLeft\D+0\b/);
    expect(await daily()).toEqual({ handedOff: 3, capped: [] });
  });

  const capLines = (logs: string) =>
    logs.split("\n").filter((line) => line.includes("hit a per-run cap"));

  it("says nothing of a cap that the last waiting enquiry filled", async () => {
    const db = db0();
    listing(db, "dv_busy", VENDOR, null);
    buffer(db, "dv_busy", 2);
    const logs = await captureLogs(async () => {
      expect((await sweep(db, fakeZap().client, 2)).handedOff).toBe(2);
    });
    expect(capLines(logs)).toEqual([]);
  });

  it("counts nothing while neither cap is filled", async () => {
    const db = db0();
    listing(db, "dv_busy", VENDOR, null);
    buffer(db, "dv_busy", 2);
    const recorded = recordStatements(db);
    expect((await sweep(db, fakeZap().client, 3)).handedOff).toBe(2);
    expect(recorded.filter((r) => /^select count\(\*\).*'thread'/.test(r.sql))).toEqual([]);
  });

  it("delivers what it read when what is left cannot be counted", async () => {
    const db = db0();
    listing(db, "dv_busy", VENDOR, null);
    buffer(db, "dv_busy", 3);
    const broken = failStatements(db, (text) => /^select count\(\*\).*'thread'/.test(text));
    const zap = fakeZap();
    await captureLogs(async () => {
      expect((await sweep(db, zap.client, 2)).handedOff).toBe(2);
    });
    expect(broken.failed()).toBe(1);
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
    expect(logs).toContain(
      "cire.claimReview: waiting enquiries not delivered: vendor chat is not configured",
    );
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
    expect(logs).toContain("cire.claimReview: vendor claims awaiting operator review");
  });
});

describe("claimReviewService.sweep: the vendor gate", () => {
  const COUPLE_EMAIL = "couple@couple.test";
  const FALLBACK_LINE = "billing could not answer";
  const CANNOT_EMAIL_LINE = "cannot be sent as an email";
  const NO_CHAT_LINE = "vendor chat is not configured";
  const ENDED_LINE = "could not be sent and are no longer tried";

  const withoutAddress = (dv: string, i = 0): SendEmailInput => ({
    template: "enquiry-new",
    to: `${dv}@vendor.test`,
    data: {
      emailOnly: true,
      vendorName: dv,
      weddingName: `wed_${dv}_${i}`,
      message: `body ${dv} ${i}`,
    },
  });

  const handedTo = (routing: EnquiryRouting) =>
    counterValue(CIRE_METRICS.enquiryRouting, { routing, at: "handoff" });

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
      Effect.sync((): EmailOutcome => {
        (refuses ? refused : sent).push(msg);
        return refuses ? "refused" : "taken";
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

  const age = (db: TestDb, id: string) => {
    const hourAgo = Temporal.Instant.fromEpochMilliseconds(
      Temporal.Now.instant().epochMilliseconds - 60 * 60 * 1000,
    );
    db.update(vendorEnquiries).set({ updatedAt: hourAgo }).where(eq(vendorEnquiries.id, id)).run();
    return enquiry(db, id).updatedAt.epochMilliseconds;
  };

  it("turns a non-subscriber's buffered enquiry into an email without the couple's address, with no Zap call and no lookup", async () => {
    const began = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000) * 1000;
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
      emailDueAt: null,
      emailCarriesAddress: false,
      emailAttempts: 1,
      emailFailedAt: null,
    });
    const { emailedAt } = enquiry(db, id!);
    expect(emailedAt!.epochMilliseconds).toBeGreaterThanOrEqual(began);
    expect(emailedAt!.epochMilliseconds).toBeLessThanOrEqual(
      Temporal.Now.instant().epochMilliseconds,
    );
    expect(mail.asked).toEqual([]);
    expect(mail.sent).toEqual([withoutAddress("dv_free")]);

    await sweepWith(db, zap.client, { gate, emailOnly: mail.emailOnly });
    expect(mail.sent).toHaveLength(1);
  });

  it("counts a waiting enquiry's own emails from its first, whatever was sent before its listing had an owner", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    const [id] = buffer(db, "dv_free", 1);
    db.update(vendorEnquiries).set({ emailAttempts: 1 }).where(eq(vendorEnquiries.id, id!)).run();
    const { gate } = gated("no");
    const mail = delivery("address", true);
    await captureLogs(() => sweepWith(db, fakeZap().client, { gate, emailOnly: mail.emailOnly }));
    expect(mail.refused).toHaveLength(1);
    expect(enquiry(db, id!)).toMatchObject({
      routing: "email",
      emailAttempts: 1,
      emailFailedAt: null,
    });
    expect(enquiry(db, id!).emailDueAt).not.toBeNull();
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
    expect(mail.asked).toEqual([]);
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
    expect(logs).not.toContain(NO_CHAT_LINE);

    const db2 = db0();
    listing(db2, "dv_paid", VENDOR, null);
    const [paid] = buffer(db2, "dv_paid", 1);
    await sweepWith(db2, null, { gate: gated("yes").gate, emailOnly: mail.emailOnly });
    expect(enquiry(db2, paid!)).toMatchObject({ routing: "thread", zapChatId: null });
  });

  it("leaves an enquiry to a listing no organisation owns waiting, whoever its claimant is, and asks billing nothing", async () => {
    const db = db0();
    listing(db, "dv_unowned", VENDOR, null);
    db.update(directoryVendors)
      .set({ ownerOrgId: null })
      .where(eq(directoryVendors.id, "dv_unowned"))
      .run();
    const [id] = buffer(db, "dv_unowned", 1);
    const before = enquiry(db, id!);
    const { gate, calls } = gated("no");
    const mail = delivery();
    const zap = fakeZap();

    await sweepWith(db, zap.client, {
      gate,
      emailOnly: mail.emailOnly,
      vendorMail: { sendEmail: mail.emailOnly.sendEmail, enquiriesUrl: VENDOR_LINK },
    });
    expect(calls).toEqual([]);
    expect(zap.provisions).toEqual([]);
    expect(enquiry(db, id!)).toEqual(before);
    expect(mail.sent).toEqual([]);
  });

  it("sends nothing for an enquiry handed to its thread between the sweep's read and its claim", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    const [id] = buffer(db, "dv_free", 1);
    const mail = delivery();
    beforeStatement(db, /^update "vendor_enquiries" set "routing"/, () => {
      db.update(vendorEnquiries)
        .set({ zapChatId: "chat_elsewhere", pendingBody: null })
        .where(eq(vendorEnquiries.id, id!))
        .run();
    });
    const emailed = await handedTo("email");

    await sweepWith(db, fakeZap().client, { gate: gated("no").gate, emailOnly: mail.emailOnly });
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
    expect(enquiry(db, stuck!).updatedAt.epochMilliseconds).toBeGreaterThan(before);
    expect(logs.split("\n").filter((line) => line.includes(CANNOT_EMAIL_LINE))).toHaveLength(1);
  });

  it.each([
    ["no email delivery is wired", "absent"],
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
      const mail = delivery();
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
      expect(after.updatedAt.epochMilliseconds).toBeGreaterThan(before);
      expect(zap.provisions).toEqual([]);
      expect(mail.sent).toEqual([]);
      expect(logs.split("\n").filter((line) => line.includes(CANNOT_EMAIL_LINE))).toHaveLength(1);
      expect(logs).not.toContain(COUPLE_EMAIL);
    },
  );

  const owe = (
    db: TestDb,
    id: string,
    dueAt: Temporal.Instant,
    over: { carriesAddress?: boolean; attempts?: number } = {},
  ) =>
    db
      .update(vendorEnquiries)
      .set({
        routing: "email",
        emailDueAt: dueAt,
        emailCarriesAddress: over.carriesAddress ?? true,
        emailAttempts: over.attempts ?? 1,
      })
      .where(eq(vendorEnquiries.id, id))
      .run();
  const hourAgo = () =>
    Temporal.Instant.fromEpochMilliseconds(
      Temporal.Now.instant().epochMilliseconds - 60 * 60 * 1000,
    );
  const inAnHour = () =>
    Temporal.Instant.fromEpochMilliseconds(
      Temporal.Now.instant().epochMilliseconds + 60 * 60 * 1000,
    );
  const expire = (db: TestDb, id: string) =>
    db
      .update(vendorEnquiries)
      .set({ emailDueAt: hourAgo() })
      .where(eq(vendorEnquiries.id, id))
      .run();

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
      emailAttempts: 2,
      emailCarriesAddress: true,
    });
    expect(enquiry(db, id!).emailedAt).not.toBeNull();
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
    const before = Temporal.Now.instant().epochMilliseconds;

    await sweepWith(db, zap.client, { gate: gated("no").gate, emailOnly: down.emailOnly });
    expect(down.refused).toHaveLength(1);
    const owed = enquiry(db, id!);
    expect(owed).toMatchObject({
      routing: "email",
      zapChatId: null,
      pendingBody: "body dv_free 0",
    });
    expect(owed.emailDueAt!.epochMilliseconds).toBeGreaterThanOrEqual(before + 15 * 60 * 1000);
    expect(zap.provisions).toEqual([]);

    expire(db, id!);
    const up = delivery();
    await sweepWith(db, zap.client, { gate: gated("no").gate, emailOnly: up.emailOnly });
    expect(up.sent).toEqual([withoutAddress("dv_free")]);
    expect(up.asked).toEqual([]);
    expect(enquiry(db, id!)).toMatchObject({ emailDueAt: null, emailAttempts: 2 });
    expect(zap.provisions).toEqual([]);
  });

  it("moves an owed email's due time later and counts the try when its retry fails before its last try", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    const [id] = buffer(db, "dv_free", 1);
    owe(db, id!, hourAgo(), { attempts: 3 });
    const down = delivery("address", true);

    const logs = await captureLogs(async () => {
      await sweepWith(db, fakeZap().client, { gate: gated("no").gate, emailOnly: down.emailOnly });
    });
    expect(down.refused).toHaveLength(1);
    expect(enquiry(db, id!)).toMatchObject({
      routing: "email",
      emailAttempts: 4,
      emailFailedAt: null,
    });
    expect(enquiry(db, id!).emailDueAt!.epochMilliseconds).toBeGreaterThan(
      Temporal.Now.instant().epochMilliseconds,
    );
    expect(logs).not.toContain(ENDED_LINE);
  });

  it("gives an owed email up when its last allowed try is refused, and never tries it again", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    const [id] = buffer(db, "dv_free", 1);
    owe(db, id!, hourAgo(), { attempts: 4 });
    const down = delivery("address", true);

    const logs = await captureLogs(async () => {
      await sweepWith(db, fakeZap().client, { gate: gated("no").gate, emailOnly: down.emailOnly });
    });
    expect(down.refused).toHaveLength(1);
    const ended = enquiry(db, id!);
    expect(ended).toMatchObject({
      routing: "email",
      emailDueAt: null,
      emailedAt: null,
      emailAttempts: 5,
      pendingBody: "body dv_free 0",
    });
    expect(ended.emailFailedAt).not.toBeNull();
    const endedLines = logs.split("\n").filter((line) => line.includes(ENDED_LINE));
    expect(endedLines).toHaveLength(1);
    expect(endedLines[0]).toContain('{"enquiries":1}');
    expect(logs).not.toContain(COUPLE_EMAIL);

    const again = delivery();
    const later = await captureLogs(async () => {
      await sweepWith(db, fakeZap().client, { gate: gated("no").gate, emailOnly: again.emailOnly });
    });
    expect(again.sent).toEqual([]);
    expect(later).not.toContain(ENDED_LINE);
  });

  it.each([
    { address: "no address", email: null },
    { address: "an empty address", email: "" },
  ])(
    "gives an owed email up at once when its listing has $address, without a send or a lookup",
    async ({ email }) => {
      const db = db0();
      listing(db, "dv_free", VENDOR, null);
      const [id] = buffer(db, "dv_free", 1);
      owe(db, id!, hourAgo());
      db.update(directoryVendors).set({ email }).where(eq(directoryVendors.id, "dv_free")).run();
      const mail = delivery();

      const logs = await captureLogs(async () => {
        await sweepWith(db, fakeZap().client, {
          gate: gated("no").gate,
          emailOnly: mail.emailOnly,
        });
      });
      expect(mail.sent).toEqual([]);
      expect(mail.asked).toEqual([]);
      expect(enquiry(db, id!)).toMatchObject({ emailDueAt: null, emailAttempts: 1 });
      expect(enquiry(db, id!).emailFailedAt).not.toBeNull();
      expect(logs.split("\n").filter((line) => line.includes(ENDED_LINE))).toHaveLength(1);
    },
  );

  it("does not give up an owed email another run claimed before this one could", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    const [id] = buffer(db, "dv_free", 1);
    owe(db, id!, hourAgo());
    db.update(directoryVendors)
      .set({ email: null })
      .where(eq(directoryVendors.id, "dv_free"))
      .run();
    const claimed = inAnHour();
    beforeStatement(db, /set "email_due_at" = \?, "email_failed_at" = \?/, () => {
      owe(db, id!, claimed);
    });

    const logs = await captureLogs(async () => {
      await sweepWith(db, fakeZap().client, {
        gate: gated("no").gate,
        emailOnly: delivery().emailOnly,
      });
    });
    expect(logs).not.toContain(ENDED_LINE);
    expect(enquiry(db, id!)).toMatchObject({ emailFailedAt: null });
    expect(enquiry(db, id!).emailDueAt!.epochMilliseconds).toBe(
      Math.floor(claimed.epochMilliseconds / 1000) * 1000,
    );
  });

  it("keeps an email owed when its listing gains an address after the sweep read it", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    const [id] = buffer(db, "dv_free", 1);
    owe(db, id!, hourAgo());
    const due = enquiry(db, id!).emailDueAt;
    const setEmail = (email: string | null) =>
      db.update(directoryVendors).set({ email }).where(eq(directoryVendors.id, "dv_free")).run();
    setEmail(null);
    beforeStatement(db, /set "email_due_at" = \?, "email_failed_at" = \?/, () => {
      setEmail("new@vendor.test");
    });
    const mail = delivery();
    const options = { gate: gated("no").gate, emailOnly: mail.emailOnly };

    const logs = await captureLogs(async () => {
      await sweepWith(db, fakeZap().client, options);
    });
    expect(logs).not.toContain(ENDED_LINE);
    expect(enquiry(db, id!).emailFailedAt).toBeNull();
    expect(enquiry(db, id!).emailDueAt).toEqual(due);

    await sweepWith(db, fakeZap().client, options);
    expect(mail.sent.map((m) => m.to)).toEqual(["new@vendor.test"]);
  });

  it("does not email an enquiry whose hand-off another writer holds", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    const [id] = buffer(db, "dv_free", 1);
    db.update(vendorEnquiries)
      .set({ handoffUntil: inAnHour() })
      .where(eq(vendorEnquiries.id, id!))
      .run();
    const before = enquiry(db, id!);
    const mail = delivery();

    await sweepWith(db, fakeZap().client, { gate: gated("no").gate, emailOnly: mail.emailOnly });
    expect(mail.sent).toEqual([]);
    expect(enquiry(db, id!)).toEqual(before);
  });

  it("tries the owed email tried least recently first, so emails that keep failing cannot hold every slot", async () => {
    const db = db0();
    for (const dv of ["dv_a", "dv_b", "dv_c", "dv_d", "dv_e", "dv_ok"])
      listing(db, dv, VENDOR, null);
    const failing = ["dv_a", "dv_b", "dv_c", "dv_d", "dv_e"].map((dv) => buffer(db, dv, 1)[0]!);
    const [waiting] = buffer(db, "dv_ok", 1);
    for (const id of failing) owe(db, id, hourAgo());
    owe(
      db,
      waiting!,
      Temporal.Instant.fromEpochMilliseconds(Temporal.Now.instant().epochMilliseconds - 60 * 1000),
    );
    db.update(vendorEnquiries)
      .set({
        updatedAt: Temporal.Instant.fromEpochMilliseconds(
          Temporal.Now.instant().epochMilliseconds - 2 * 60 * 60 * 1000,
        ),
      })
      .where(eq(vendorEnquiries.id, waiting!))
      .run();
    const sent: string[] = [];
    const refusing = {
      lookup: delivery().emailOnly.lookup,
      sendEmail: (msg: SendEmailInput) =>
        Effect.sync((): EmailOutcome => {
          sent.push(msg.to);
          return msg.to === "dv_ok@vendor.test" ? "taken" : "refused";
        }),
    };
    for (const id of failing) {
      db.update(vendorEnquiries)
        .set({
          updatedAt: Temporal.Instant.fromEpochMilliseconds(
            Temporal.Now.instant().epochMilliseconds - 30 * 60 * 1000,
          ),
        })
        .where(eq(vendorEnquiries.id, id))
        .run();
    }
    await sweepWith(db, null, { gate: gated("no").gate, emailOnly: refusing });
    expect(sent).toHaveLength(5);
    expect(sent).toContain("dv_ok@vendor.test");
    expect(enquiry(db, waiting!).emailDueAt).toBeNull();
    const left = failing.filter((id) => enquiry(db, id).emailAttempts === 1);
    expect(left).toHaveLength(1);
    const [first] = await owedEmailsQuery(
      db,
      Temporal.Instant.fromEpochMilliseconds(
        Temporal.Now.instant().epochMilliseconds + 60 * 60 * 1000,
      ),
      1,
    ).all();
    expect(first?.id).toBe(left[0]);
  });

  it("sends nothing for an owed email another run claimed after this one read it", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    const [id] = buffer(db, "dv_free", 1);
    owe(db, id!, hourAgo());
    const mail = delivery();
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
    ["osn-api does not answer, for an email that carries the couple's address", "down"],
  ] as const)(
    "keeps an owed email owed and moves it back, with its due time and tries as they were and one warning, when %s",
    async (_label, problem) => {
      const db = db0();
      listing(db, "dv_free", VENDOR, null);
      const [id] = buffer(db, "dv_free", 1);
      owe(db, id!, hourAgo());
      const was = enquiry(db, id!).emailDueAt;
      const before = age(db, id!);
      const mail = delivery(problem === "down" ? "down" : "address");

      const logs = await captureLogs(async () => {
        await sweepWith(db, fakeZap().client, {
          gate: gated("no").gate,
          ...(problem === "absent" ? {} : { emailOnly: mail.emailOnly }),
        });
      });
      const after = enquiry(db, id!);
      expect(after).toMatchObject({
        routing: "email",
        pendingBody: "body dv_free 0",
        emailAttempts: 1,
        emailFailedAt: null,
      });
      expect(after.emailDueAt).toEqual(was);
      expect(after.updatedAt.epochMilliseconds).toBeGreaterThan(before);
      expect(mail.sent).toEqual([]);
      expect(logs.split("\n").filter((line) => line.includes(CANNOT_EMAIL_LINE))).toHaveLength(1);
    },
  );

  it("sends an owed email routed by the sweep without the couple's address, and asks osn-api nothing", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    const [id] = buffer(db, "dv_free", 1);
    owe(db, id!, hourAgo(), { carriesAddress: false });
    const mail = delivery();

    await sweepWith(db, fakeZap().client, { gate: gated("no").gate, emailOnly: mail.emailOnly });
    expect(mail.sent).toEqual([withoutAddress("dv_free")]);
    expect(mail.asked).toEqual([]);
    expect(enquiry(db, id!).emailDueAt).toBeNull();
  });

  it.each(LOSES_ENQUIRIES)(
    "sends an owed email without the couple's address when the sender %s, and asks osn-api nothing for them",
    async (_, loses) => {
      const db = db0();
      listing(db, "dv_free", VENDOR, null);
      const [id] = buffer(db, "dv_free", 1);
      owe(db, id!, hourAgo());
      loses(db, id!);
      const mail = delivery();

      await sweepWith(db, fakeZap().client, { gate: gated("no").gate, emailOnly: mail.emailOnly });
      expect(mail.sent).toEqual([withoutAddress("dv_free")]);
      expect(mail.asked).toEqual([]);
      expect(enquiry(db, id!)).toMatchObject({ emailDueAt: null, emailCarriesAddress: false });
    },
  );

  it("sends an owed email without the couple's address when their account no longer holds one", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    const [id] = buffer(db, "dv_free", 1);
    owe(db, id!, hourAgo());
    const mail = delivery("no_address");

    await sweepWith(db, fakeZap().client, { gate: gated("no").gate, emailOnly: mail.emailOnly });
    expect(mail.asked).toEqual([[COUPLE]]);
    expect(mail.sent).toEqual([withoutAddress("dv_free")]);
    expect(enquiry(db, id!)).toMatchObject({ emailDueAt: null, emailCarriesAddress: false });
  });

  it("turns a thread into an email for a sender who has left the wedding too", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    const [id] = buffer(db, "dv_free", 1);
    db.delete(weddingHosts)
      .where(eq(weddingHosts.weddingId, enquiry(db, id!).weddingId))
      .run();
    const mail = delivery();
    await sweepWith(db, fakeZap().client, { gate: gated("no").gate, emailOnly: mail.emailOnly });
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]).not.toHaveProperty("replyTo");
    expect(mail.asked).toEqual([]);
  });

  it("sends by email, in its turn, an enquiry whose sender has left, and no more in all than the cap", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    const ids = buffer(db, "dv_free", 4);
    const [left] = ids;
    db.delete(weddingHosts)
      .where(eq(weddingHosts.weddingId, enquiry(db, left!).weddingId))
      .run();
    const mail = delivery();
    const daily = () =>
      sweepWith(db, fakeZap().client, {
        limit: 2,
        gate: gated("no").gate,
        emailOnly: mail.emailOnly,
      });
    await daily();
    expect(mail.sent).toEqual([withoutAddress("dv_free", 0), withoutAddress("dv_free", 1)]);
    await daily();
    expect(mail.sent).toHaveLength(4);
  });

  it("asks billing about at most five more organisations than its cap", async () => {
    const db = db0();
    for (let n = 0; n < 12; n++) {
      listing(db, `dv_seat_${n}`, VENDOR, null);
      listing(db, `dv_left_${n}`, VENDOR, null);
      buffer(db, `dv_seat_${n}`, 1);
      const [left] = buffer(db, `dv_left_${n}`, 1);
      db.delete(weddingHosts)
        .where(eq(weddingHosts.weddingId, enquiry(db, left!).weddingId))
        .run();
    }
    const { gate, calls } = gated("yes");
    const zap = fakeZap();
    expect((await sweepWith(db, zap.client, { limit: 3, gate })).handedOff).toBe(3);
    expect(calls).toHaveLength(8);
  });

  it("sends 5 owed emails a run when nothing else is set, as many as it is told to, and counts what is left", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    for (const id of buffer(db, "dv_free", 9)) owe(db, id, hourAgo());
    const mail = delivery();
    const daily = (options: ClaimReviewSweepOptions = {}) =>
      captureLogs(async () => {
        await sweepWith(db, fakeZap().client, { emailOnly: mail.emailOnly, ...options });
      });
    const logs = await daily();
    expect(mail.sent).toHaveLength(5);
    const line = logs.split("\n").find((text) => text.includes("hit a per-run cap"));
    expect(line).toMatch(/handOffsLeft\D+0\b/);
    expect(line).toMatch(/emailsLeft\D+4\b/);
    await daily({ owedEmailLimit: 1 });
    expect(mail.sent).toHaveLength(6);
    await daily({ owedEmailLimit: 20 });
    expect(mail.sent).toHaveLength(9);
  });

  it("counts what each cap left, when both left as many", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    const [first, second] = buffer(db, "dv_free", 4);
    for (const id of [first!, second!]) owe(db, id, hourAgo());
    const logs = await captureLogs(async () => {
      await sweepWith(db, fakeZap().client, {
        limit: 1,
        owedEmailLimit: 1,
        emailOnly: delivery().emailOnly,
      });
    });
    const line = logs.split("\n").find((text) => text.includes("hit a per-run cap"));
    expect(line).toMatch(/handOffsLeft\D+1\b/);
    expect(line).toMatch(/emailsLeft\D+1\b/);
  });

  it("starts each email at least the pause after the one before, and times it from its start", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    for (const id of buffer(db, "dv_free", 3)) owe(db, id, hourAgo());
    const starts: number[] = [];
    const swept = Effect.gen(function* () {
      yield* TestClock.adjust("1 hour");
      const fiber = yield* Effect.forkChild(
        claimReviewService.sweep(null, {
          emailPauseMs: 4_000,
          emailOnly: {
            lookup: async () => ({ answered: true, emails: new Map() }),
            sendEmail: () =>
              Effect.gen(function* () {
                starts.push(yield* Clock.currentTimeMillis);
                yield* Effect.sleep("3 seconds");
                return "taken" as const;
              }),
          },
        }),
      );
      for (let second = 0; second < 15; second += 1) {
        yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 0)));
        yield* TestClock.adjust("1 second");
      }
      return yield* Fiber.join(fiber);
    });
    await Effect.runPromise(
      swept.pipe(Effect.provideService(DbService, db), Effect.provide(TestClock.layer())),
    );
    expect(starts).toHaveLength(3);
    expect(starts.map((at) => at - starts[0]!)).toEqual([0, 4_000, 8_000]);
    expect(
      db
        .select()
        .from(vendorEnquiries)
        .all()
        .filter((row) => row.emailedAt === null),
    ).toEqual([]);
  });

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
      .set({ deletedAt: Temporal.Now.instant(), deletedByOsnProfileId: COUPLE })
      .where(eq(weddings.id, enquiry(db, deleted!).weddingId))
      .run();
    const mail = delivery();

    await sweepWith(db, fakeZap().client, { gate: gated("no").gate, emailOnly: mail.emailOnly });
    expect(mail.sent).toEqual([]);
  });

  it("reads the owed emails in order from their partial index, with no scan of the table and no sort", () => {
    const db = db0();
    const { sql: text, params } = owedEmailsQuery(db, Temporal.Now.instant(), 50).toSQL();
    const plan = (
      db.$client.query(`EXPLAIN QUERY PLAN ${text}`).all(...(params as never[])) as Array<{
        detail: string;
      }>
    )
      .map((row) => row.detail)
      .join("\n");
    expect(plan).toMatch(/vendor_enquiries USING INDEX vendor_enquiries_email_due_idx/);
    expect(plan).not.toMatch(/SCAN vendor_enquiries\b(?! USING INDEX)/);
    expect(plan).not.toMatch(/TEMP B-TREE/);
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
    const emailed = await handedTo("email");

    const logs = await captureLogs(async () => {
      await sweepWith(db, zap.client, {
        gate: {
          billing: createBillingClient(billing.binding, "https://id.musubi.test"),
          enforced: true,
        },
        emailOnly: mail.emailOnly,
      });
    });
    expect(await handedTo("email")).toBe(emailed);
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

  it("folds its email writes: two claims and one clear for three conversions and two owed emails", async () => {
    const db = db0();
    for (const dv of ["dv_a", "dv_b", "dv_c", "dv_d", "dv_e"]) listing(db, dv, VENDOR, null);
    buffer(db, "dv_a", 1);
    buffer(db, "dv_b", 1);
    buffer(db, "dv_c", 1);
    const [owedOne] = buffer(db, "dv_d", 1);
    const [owedTwo] = buffer(db, "dv_e", 1);
    owe(db, owedOne!, hourAgo(), { carriesAddress: false });
    owe(db, owedTwo!, hourAgo(), { carriesAddress: false });
    const mail = delivery();
    const recorded = recordStatements(db);

    await sweepWith(db, null, { gate: gated("no").gate, emailOnly: mail.emailOnly });
    expect(mail.sent).toHaveLength(5);
    const writes = recorded.filter((r) => r.sql.startsWith('update "vendor_enquiries"'));
    expect(writes).toHaveLength(3);
    expect(writes.filter((r) => / returning /.test(r.sql))).toHaveLength(2);
  });

  it("clears only the claims this run still holds after its sends", async () => {
    const db = db0();
    listing(db, "dv_a", VENDOR, null);
    listing(db, "dv_b", VENDOR, null);
    const [kept] = buffer(db, "dv_a", 1);
    const [taken] = buffer(db, "dv_b", 1);
    owe(db, kept!, hourAgo(), { carriesAddress: false });
    owe(db, taken!, hourAgo(), { carriesAddress: false });
    const later = inAnHour();
    beforeStatement(db, /set "email_due_at" = \?, .*"emailed_at" = COALESCE/, () => {
      owe(db, taken!, later, { carriesAddress: false });
    });

    await sweepWith(db, null, { gate: gated("no").gate, emailOnly: delivery().emailOnly });
    expect(enquiry(db, kept!).emailDueAt).toBeNull();
    expect(enquiry(db, taken!).emailDueAt!.epochMilliseconds).toBe(
      Math.floor(later.epochMilliseconds / 1000) * 1000,
    );
  });

  it("records a sent email's enquiry routed to email again without sending it twice", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    const [id] = buffer(db, "dv_free", 1);
    const sentAt = hourAgo();
    db.update(vendorEnquiries)
      .set({ emailedAt: sentAt, emailAttempts: 1, emailCarriesAddress: true })
      .where(eq(vendorEnquiries.id, id!))
      .run();
    const mail = delivery();
    const emailed = await handedTo("email");

    await sweepWith(db, fakeZap().client, { gate: gated("no").gate, emailOnly: mail.emailOnly });
    expect(mail.sent).toEqual([]);
    expect(await handedTo("email")).toBe(emailed + 1);
    expect(enquiry(db, id!)).toMatchObject({
      routing: "email",
      emailDueAt: null,
      emailFailedAt: null,
      emailCarriesAddress: true,
    });
    expect(enquiry(db, id!).emailedAt).toEqual(
      epochSecondsToInstant(Math.floor(sentAt.epochMilliseconds / 1000)),
    );
  });

  it("keeps the chat an earlier hand-off left when it turns the thread into an email", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    const [id] = buffer(db, "dv_free", 1);
    db.update(vendorEnquiries)
      .set({ handoffChatId: "chat_left" })
      .where(eq(vendorEnquiries.id, id!))
      .run();

    await sweepWith(db, fakeZap().client, {
      gate: gated("no").gate,
      emailOnly: delivery().emailOnly,
    });
    expect(enquiry(db, id!)).toMatchObject({ routing: "email", handoffChatId: "chat_left" });
  });

  it("keeps an email owed when its send dies, and still sends and clears the others", async () => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    const [dies, sends] = buffer(db, "dv_free", 2);
    const sent: SendEmailInput[] = [];
    const dying = {
      ...delivery().emailOnly,
      sendEmail: (msg: SendEmailInput) =>
        (msg.data as { message: string }).message === "body dv_free 0"
          ? Effect.die(new Error("template broke"))
          : Effect.sync((): EmailOutcome => {
              sent.push(msg);
              return "taken";
            }),
    };

    const logs = await captureLogs(async () => {
      await sweepWith(db, fakeZap().client, { gate: gated("no").gate, emailOnly: dying });
    });
    expect(sent).toEqual([withoutAddress("dv_free", 1)]);
    const owed = enquiry(db, dies!);
    expect(owed).toMatchObject({ routing: "email", emailedAt: null, emailFailedAt: null });
    expect(owed.emailDueAt!.epochMilliseconds).toBeGreaterThan(
      Temporal.Now.instant().epochMilliseconds,
    );
    expect(enquiry(db, sends!)).toMatchObject({ routing: "email", emailDueAt: null });
    expect(enquiry(db, sends!).emailedAt).not.toBeNull();
    expect(
      logs.split("\n").filter((line) => line.includes("could not be sent as an email")),
    ).toHaveLength(1);
  });

  it.each([
    {
      run: "one accepted conversion and nothing owed: the thread claim, its record and the clear",
      owes: false,
      refuses: false,
      writes: [
        'update "vendor_enquiries"',
        'insert into "vendor_enquiry_sends"',
        'update "vendor_enquiries"',
      ],
    },
    {
      run: "one owed email refused before its last try: the owed claim, its record and its end",
      owes: true,
      refuses: true,
      writes: [
        'update "vendor_enquiries"',
        'insert into "vendor_enquiry_sends"',
        'update "vendor_enquiry_sends"',
      ],
    },
  ])("writes only what the run needs, $run", async ({ owes, refuses, writes }) => {
    const db = db0();
    listing(db, "dv_free", VENDOR, null);
    const [id] = buffer(db, "dv_free", 1);
    if (owes) owe(db, id!, hourAgo(), { carriesAddress: false, attempts: 2 });
    const mail = delivery("address", refuses);
    const recorded = recordStatements(db);

    const logs = await captureLogs(async () => {
      await sweepWith(db, fakeZap().client, { gate: gated("no").gate, emailOnly: mail.emailOnly });
    });
    expect([...mail.sent, ...mail.refused]).toHaveLength(1);
    expect(
      recorded.flatMap((r) => /^(?:insert into|update|delete from) "\w+"/.exec(r.sql)?.[0] ?? []),
    ).toEqual([...writes]);
    expect(logs).not.toContain(ENDED_LINE);
  });
});

describe("claimReviewService.sweep: one hand-off at a time", () => {
  it("leaves an enquiry alone while another writer's hand-off claim holds", async () => {
    const db = db0();
    listing(db, "dv_confirmed", VENDOR, null);
    const [id] = buffer(db, "dv_confirmed", 1);
    db.update(vendorEnquiries)
      .set({
        handoffUntil: Temporal.Instant.fromEpochMilliseconds(
          Temporal.Now.instant().epochMilliseconds + 15 * 60 * 1000,
        ),
      })
      .where(eq(vendorEnquiries.id, id!))
      .run();
    const zap = fakeZap();

    const res = await sweep(db, zap.client);
    expect(res.handedOff).toBe(0);
    expect(zap.provisions).toEqual([]);
    expect(enquiry(db, id!).zapChatId).toBeNull();
  });

  it("hands an enquiry off once a claim another writer left has run out", async () => {
    const db = db0();
    listing(db, "dv_confirmed", VENDOR, null);
    const [id] = buffer(db, "dv_confirmed", 1);
    db.update(vendorEnquiries)
      .set({
        handoffUntil: Temporal.Instant.fromEpochMilliseconds(
          Temporal.Now.instant().epochMilliseconds - 60 * 1000,
        ),
      })
      .where(eq(vendorEnquiries.id, id!))
      .run();
    const zap = fakeZap();

    await sweep(db, zap.client);
    expect(enquiry(db, id!)).toMatchObject({ zapChatId: "chat_1", handoffUntil: null });
  });

  it("hands nothing off, with one error line, when the hand-off claim cannot be written", async () => {
    const db = db0();
    listing(db, "dv_confirmed", VENDOR, null);
    const [id] = buffer(db, "dv_confirmed", 1);
    db.run(
      sql.raw(
        "CREATE TRIGGER d1_down BEFORE UPDATE ON vendor_enquiries BEGIN SELECT RAISE(ABORT, 'D1 is down'); END",
      ),
    );
    const zap = fakeZap();

    let res: { handedOff: number } | undefined;
    const logs = await captureLogs(async () => {
      res = await sweep(db, zap.client);
    });
    expect(res?.handedOff).toBe(0);
    expect(zap.provisions).toEqual([]);
    expect(enquiry(db, id!)).toMatchObject({ zapChatId: null, handoffUntil: null });
    expect(
      logs.split("\n").filter((line) => line.includes("could not be claimed for hand-off")),
    ).toHaveLength(1);
  });

  it("hands an enquiry off once when two runs overlap", async () => {
    const db = db0();
    listing(db, "dv_confirmed", VENDOR, null);
    const [id] = buffer(db, "dv_confirmed", 1);
    const zap = fakeZap();
    let overlapped = false;
    let held: Temporal.Instant | null = null;
    const overlapping: ZapChatClient = {
      ...zap.client,
      async provisionC2bChat(input) {
        if (!overlapped) {
          overlapped = true;
          held = enquiry(db, id!).handoffUntil;
          await sweep(db, zap.client);
        }
        return zap.client.provisionC2bChat(input);
      },
    };

    const started = Temporal.Now.instant().epochMilliseconds;
    await sweep(db, overlapping);
    expect(overlapped).toBe(true);
    expect(held!.epochMilliseconds).toBeGreaterThanOrEqual(started + 15 * 60 * 1000);
    expect(zap.provisions).toHaveLength(1);
    expect(zap.sent).toEqual(["body dv_confirmed 0"]);
    expect(enquiry(db, id!)).toMatchObject({ zapChatId: "chat_1", handoffUntil: null });
  });
});

describe("claimReviewService.sweep: telling the vendor", () => {
  const owned = (db: TestDb, id: string) => {
    listing(db, id, null, null);
    db.update(directoryVendors)
      .set({ ownerOrgId: `org_${id}`, listed: "live" })
      .where(eq(directoryVendors.id, id))
      .run();
  };

  function vendorMail(
    send: (msg: SendEmailInput) => Effect.Effect<EmailOutcome> = () => Effect.succeed("taken"),
  ) {
    const sent: SendEmailInput[] = [];
    return {
      sent,
      vendorMail: {
        enquiriesUrl: VENDOR_LINK,
        sendEmail: (msg: SendEmailInput) =>
          Effect.suspend(() => {
            sent.push(msg);
            return send(msg);
          }),
      },
    };
  }

  it("delivers a waiting enquiry to an owned listing nobody claimed, and emails its vendor once", async () => {
    const db = db0();
    owned(db, "dv_owned");
    const [id] = buffer(db, "dv_owned", 1);
    db.update(vendorEnquiries)
      .set({ sharedGuestCount: 120 })
      .where(eq(vendorEnquiries.id, id!))
      .run();
    const zap = fakeZap();
    const mail = vendorMail();

    expect((await sweepWith(db, zap.client, { vendorMail: mail.vendorMail })).handedOff).toBe(1);
    expect(zap.provisions).toEqual([[COUPLE]]);
    expect(enquiry(db, id!)).toMatchObject({ zapChatId: "chat_1", pendingBody: null });
    expect(mail.sent).toEqual([
      {
        template: "enquiry-new",
        to: "dv_owned@vendor.test",
        data: {
          vendorName: "dv_owned",
          weddingName: "wed_dv_owned_0",
          message: "body dv_owned 0",
          threadUrl: VENDOR_LINK,
          unclaimed: false,
          details: [{ label: "Guests", values: [expect.stringContaining("120")] }],
        },
      },
    ]);

    await sweepWith(db, zap.client, { vendorMail: mail.vendorMail });
    expect(mail.sent).toHaveLength(1);
  });

  const CUT = "\n\n[This message was too long to send whole. The end is missing.]";
  const kept = MAX_MESSAGE_LENGTH - CUT.length;

  it.each([
    {
      stored: "one character past what Zap takes",
      body: "x".repeat(8_001),
      delivers: `${"x".repeat(kept)}${CUT}`,
    },
    {
      stored: "past it with a surrogate pair where the cut falls",
      body: `${"x".repeat(kept - 1)}\u{1F600}${"y".repeat(8_000)}`,
      delivers: `${"x".repeat(kept - 1)}${CUT}`,
    },
    {
      stored: "past it with a surrogate pair just before the cut",
      body: `${"x".repeat(kept - 2)}\u{1F600}${"y".repeat(8_000)}`,
      delivers: `${"x".repeat(kept - 2)}\u{1F600}${CUT}`,
    },
    {
      stored: "exactly what Zap takes",
      body: "x".repeat(8_000),
      delivers: "x".repeat(8_000),
    },
  ])(
    "delivers a stored message $stored as one message and one email",
    async ({ body, delivers }) => {
      const db = db0();
      owned(db, "dv_owned");
      const [id] = buffer(db, "dv_owned", 1);
      db.update(vendorEnquiries)
        .set({ pendingBody: body })
        .where(eq(vendorEnquiries.id, id!))
        .run();
      const zap = fakeZap();
      const mail = vendorMail();
      const daily = () => sweepWith(db, zap.client, { vendorMail: mail.vendorMail });

      expect((await daily()).handedOff).toBe(1);
      await daily();
      expect(zap.provisions).toHaveLength(1);
      expect(zap.sent).toEqual([delivers]);
      expect(delivers.length).toBeLessThanOrEqual(8_000);
      expect(mail.sent.map((m) => (m.data as { message: string }).message)).toEqual([delivers]);
      expect(enquiry(db, id!)).toMatchObject({
        zapChatId: "chat_1",
        pendingBody: null,
        handoffChatId: null,
        handoffUntil: null,
      });
    },
  );

  it("delivers without a second email when one about the enquiry already reached the vendor", async () => {
    const db = db0();
    owned(db, "dv_owned");
    const [told] = buffer(db, "dv_owned", 2);
    db.update(vendorEnquiries)
      .set({ emailedAt: Temporal.Now.instant() })
      .where(eq(vendorEnquiries.id, told!))
      .run();
    const mail = vendorMail();

    expect((await sweepWith(db, fakeZap().client, { vendorMail: mail.vendorMail })).handedOff).toBe(
      2,
    );
    expect(enquiry(db, told!).zapChatId).not.toBeNull();
    expect(mail.sent.map((m) => (m.data as { message: string }).message)).toEqual([
      "body dv_owned 1",
    ]);
  });

  it("sends no second email when one reached the vendor between the run's read and its claim", async () => {
    const db = db0();
    owned(db, "dv_owned");
    const [told, untold] = buffer(db, "dv_owned", 2);
    beforeStatement(db, /^update "vendor_enquiries" set "handoff_until"/, () => {
      db.update(vendorEnquiries)
        .set({ emailedAt: Temporal.Now.instant() })
        .where(eq(vendorEnquiries.id, told!))
        .run();
    });
    const mail = vendorMail();

    expect((await sweepWith(db, fakeZap().client, { vendorMail: mail.vendorMail })).handedOff).toBe(
      2,
    );
    for (const id of [told, untold]) expect(enquiry(db, id!).zapChatId).not.toBeNull();
    expect(enquiry(db, told!).emailedAt).not.toBeNull();
    expect(mail.sent.map((m) => (m.data as { message: string }).message)).toEqual([
      "body dv_owned 1",
    ]);
  });

  it("delivers and emails the message its claim returns, in the chat another writer opened between the run's read and its claim", async () => {
    const db = db0();
    owned(db, "dv_owned");
    const [id] = buffer(db, "dv_owned", 1);
    const zap = fakeZapChats();
    beforeStatement(db, /^update "vendor_enquiries" set "handoff_until"/, () => {
      zap.hold("chat_left", [COUPLE]);
      db.update(vendorEnquiries)
        .set({ handoffChatId: "chat_left", pendingBody: "body at the claim" })
        .where(eq(vendorEnquiries.id, id!))
        .run();
    });
    const mail = vendorMail();

    expect((await sweepWith(db, zap.client, { vendorMail: mail.vendorMail })).handedOff).toBe(1);
    expect(zap.provisions).toEqual([]);
    expect(zap.posted.map((m) => [m.chatId, m.body])).toEqual([["chat_left", "body at the claim"]]);
    expect(enquiry(db, id!)).toMatchObject({
      zapChatId: "chat_left",
      handoffChatId: null,
      pendingBody: null,
    });
    expect(mail.sent.map((m) => (m.data as { message: string }).message)).toEqual([
      "body at the claim",
    ]);
  });

  it("emails the vendor of each enquiry it delivered, and of none it could not", async () => {
    const db = db0();
    owned(db, "dv_good");
    owned(db, "dv_bad");
    buffer(db, "dv_good", 1);
    const [failed] = buffer(db, "dv_bad", 1);
    const zap = fakeZap();
    const flaky: ZapChatClient = {
      ...zap.client,
      sendC2bMessage: async (chatId, input) => {
        if (input.body === "body dv_bad 0") throw new Error("zap down");
        return zap.client.sendC2bMessage(chatId, input);
      },
    };
    const mail = vendorMail();

    expect((await sweepWith(db, flaky, { vendorMail: mail.vendorMail })).handedOff).toBe(1);
    expect(mail.sent.map((m) => m.to)).toEqual(["dv_good@vendor.test"]);
    expect(enquiry(db, failed!).pendingBody).toBe("body dv_bad 0");
  });

  it("ends, with every enquiry delivered, when the mail service never answers", async () => {
    const db = db0();
    owned(db, "dv_a");
    owned(db, "dv_b");
    listing(db, "dv_pending", null, "org_pending");
    const waiting = [...buffer(db, "dv_a", 1), ...buffer(db, "dv_b", 1)];
    const [owed] = buffer(db, "dv_pending", 1);
    db.update(vendorEnquiries)
      .set({ routing: "email", emailDueAt: Temporal.Now.instant().subtract({ hours: 1 }) })
      .where(eq(vendorEnquiries.id, owed!))
      .run();
    const started = Array.from({ length: 4 }, () => Promise.withResolvers<void>());
    let sends = 0;
    const hangs = Effect.suspend(() => {
      started[sends]!.resolve();
      sends += 1;
      return Effect.never;
    });
    const zap = fakeZap();

    const swept = await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(
          claimReviewService.sweep(zap.client, {
            resolveDisplays: everyoneHasAProfile,
            alertOperator: () => hangs,
            emailOnly: {
              lookup: async () => ({ answered: true, emails: new Map() }),
              sendEmail: () => hangs,
            },
            vendorMail: { enquiriesUrl: VENDOR_LINK, sendEmail: () => hangs },
          }),
        );
        for (const last of [0, 1, 3]) {
          yield* Effect.promise(() => started[last]!.promise);
          yield* TestClock.adjust("5 seconds");
        }
        return yield* Fiber.join(fiber);
      }).pipe(Effect.provideService(DbService, db), Effect.provide(TestClock.layer())),
    );
    expect(swept).toEqual({ handedOff: 2, pending: 1 });
    expect(zap.sent.toSorted()).toEqual(["body dv_a 0", "body dv_b 0"]);
    for (const id of waiting) expect(enquiry(db, id).pendingBody).toBeNull();
    expect(enquiry(db, owed!)).toMatchObject({ emailedAt: null, emailFailedAt: null });
  });

  it("emails nobody for a listing with no address, and still delivers", async () => {
    const db = db0();
    owned(db, "dv_mute");
    db.update(directoryVendors)
      .set({ email: null })
      .where(eq(directoryVendors.id, "dv_mute"))
      .run();
    const [id] = buffer(db, "dv_mute", 1);
    const mail = vendorMail();

    await sweepWith(db, fakeZap().client, { vendorMail: mail.vendorMail });
    expect(enquiry(db, id!).zapChatId).toBe("chat_1");
    expect(mail.sent).toEqual([]);
  });

  it("writes one error line with the enquiry's id when the mail service refuses the email, and tries it once", async () => {
    const db = db0();
    owned(db, "dv_owned");
    const [id] = buffer(db, "dv_owned", 1);
    const mail = vendorMail(() => Effect.succeed("refused"));
    const daily = () => sweepWith(db, fakeZap().client, { vendorMail: mail.vendorMail });

    let handedOff = -1;
    const logs = await captureLogs(async () => {
      ({ handedOff } = await daily());
      await daily();
    });
    expect(handedOff).toBe(1);
    expect(enquiry(db, id!)).toMatchObject({ zapChatId: "chat_1", pendingBody: null });
    expect(mail.sent).toHaveLength(1);
    const errors = logs.split("\n").filter((line) => line.includes("ERROR"));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(id!);
    expect(logs).not.toContain("body dv_owned 0");
  });

  it("counts every enquiry as delivered, and emails the other vendor, when one email dies", async () => {
    const db = db0();
    owned(db, "dv_a");
    owned(db, "dv_b");
    buffer(db, "dv_a", 1);
    buffer(db, "dv_b", 1);
    const mail = vendorMail((msg) =>
      msg.to === "dv_a@vendor.test"
        ? Effect.die(new Error("template broke"))
        : Effect.succeed("taken"),
    );

    let handedOff = -1;
    const logs = await captureLogs(async () => {
      ({ handedOff } = await sweepWith(db, fakeZap().client, { vendorMail: mail.vendorMail }));
    });
    expect(handedOff).toBe(2);
    expect(mail.sent.map((m) => m.to).toSorted()).toEqual(["dv_a@vendor.test", "dv_b@vendor.test"]);
    expect(logs.split("\n").filter((line) => line.includes("ERROR"))).toHaveLength(1);
  });
});

describe("claimReviewService.sweep: one email to a listing in 24 hours", () => {
  const BEGINS = Temporal.Instant.from("2027-03-01T04:00:00Z").epochMilliseconds;
  const atHour = (hours: number) => setSystemTime(BEGINS + hours * 3_600_000);
  const instantAt = (hours: number) =>
    Temporal.Instant.fromEpochMilliseconds(BEGINS + hours * 3_600_000);
  afterEach(() => {
    setSystemTime();
  });

  const LISTING = "dv_flowers";
  const lines = (logs: string) => logs.split("\n").filter((line) => /WARN|ERROR/.test(line));

  function waiting(openedAt: number, emailAt: number | null | "no record") {
    atHour(openedAt);
    const db = db0();
    listing(db, LISTING, VENDOR, null);
    const [id] = buffer(db, LISTING, 1);
    if (emailAt !== "no record") {
      db.insert(vendorEnquirySends)
        .values({
          weddingId: enquiry(db, id!).weddingId,
          directoryVendorId: LISTING,
          openedAt: instantAt(openedAt),
          emailAt: emailAt === null ? null : instantAt(emailAt),
        })
        .run();
    }
    return { db, id: id! };
  }

  const owe = (db: TestDb) =>
    db
      .update(vendorEnquiries)
      .set({ routing: "email", emailDueAt: Temporal.Now.instant(), emailAttempts: 1 })
      .run();

  const records = (db: TestDb) =>
    db
      .select()
      .from(vendorEnquirySends)
      .all()
      .map((row) => [row.directoryVendorId, row.openedAt.toString(), row.emailAt?.toString()]);
  const emailAt = (db: TestDb) =>
    db.select().from(vendorEnquirySends).get()?.emailAt?.toString() ?? null;

  function mailbox(outcome: (to: string) => EmailOutcome = () => "taken") {
    const sent: string[] = [];
    const sendEmail = (msg: SendEmailInput) =>
      Effect.sync((): EmailOutcome => {
        sent.push((msg.data as { message: string }).message);
        return outcome(msg.to);
      });
    return { sent, sendEmail };
  }

  function runs(subscribed: boolean, mail: ReturnType<typeof mailbox>, zap = fakeZapChats()) {
    const billing = fakeBillingBinding({
      check: async () =>
        subscribed
          ? { ok: true, allowed: true, reason: "subscription", status: "active", until: null }
          : { ok: true, allowed: false, reason: "none", status: null, until: null },
    });
    const daily = (
      db: TestDb,
      client: ZapChatClient = zap.client,
      caps: Pick<ClaimReviewSweepOptions, "limit" | "owedEmailLimit"> = {},
    ) =>
      sweepWith(db, client, {
        ...caps,
        gate: {
          billing: createBillingClient(billing.binding, "https://id.musubi.test"),
          enforced: true,
        },
        vendorMail: { enquiriesUrl: VENDOR_LINK, sendEmail: mail.sendEmail },
        emailOnly: {
          lookup: async () => ({ answered: true, emails: new Map() }),
          sendEmail: mail.sendEmail,
        },
      });
    return { daily, zap, calls: billing.calls };
  }

  const PATHS = [
    { path: "a chat it opens", subscribed: true, owed: false },
    { path: "a thread it turns into an email", subscribed: false, owed: false },
    { path: "an email still owed", subscribed: false, owed: true },
  ] as const;

  it.each(PATHS)("records the email about $path before it leaves", async ({ subscribed, owed }) => {
    const { db } = waiting(-60, "no record");
    if (owed) owe(db);
    atHour(0);
    const held: Array<string | null> = [];
    const mail = mailbox(() => {
      held.push(emailAt(db));
      return "taken";
    });
    await runs(subscribed, mail).daily(db);
    expect(mail.sent).toEqual([`body ${LISTING} 0`]);
    expect(held).toEqual([instantAt(0).toString()]);
    expect(records(db)).toEqual([[LISTING, instantAt(-60).toString(), instantAt(0).toString()]]);
  });

  it.each(PATHS)(
    "takes none of the 20 for a late email about $path, with the record still there",
    async ({ subscribed, owed }) => {
      const { db } = waiting(-60, null);
      if (owed) owe(db);
      atHour(0);
      await runs(subscribed, mailbox()).daily(db);
      expect(records(db)).toEqual([[LISTING, instantAt(-60).toString(), instantAt(0).toString()]]);
    },
  );

  it.each(PATHS)(
    "sends and records nothing about $path once the enquiry is gone",
    async ({ subscribed, owed }) => {
      const { db } = waiting(-60, "no record");
      if (owed) owe(db);
      atHour(0);
      beforeStatement(db, /^update "vendor_enquiries"/, () => {
        db.delete(vendorEnquiries).run();
      });
      const mail = mailbox();
      const { daily, zap } = runs(subscribed, mail);
      await daily(db);
      expect(mail.sent).toEqual([]);
      expect(zap.calls).toEqual([]);
      expect(records(db)).toEqual([]);
    },
  );

  describe("across the weddings one person made", () => {
    function waitingFrom(count: number, madeBy = COUPLE) {
      atHour(-60);
      const db = db0();
      listing(db, LISTING, VENDOR, null);
      const ids = buffer(db, LISTING, count, madeBy);
      return { db, ids };
    }
    const oweOne = (db: TestDb, id: string) =>
      db
        .update(vendorEnquiries)
        .set({ routing: "email", emailDueAt: instantAt(-59), emailAttempts: 1 })
        .where(eq(vendorEnquiries.id, id))
        .run();
    const emailedAbout = (db: TestDb, id: string, at: number) =>
      db
        .insert(vendorEnquirySends)
        .values({
          weddingId: enquiry(db, id).weddingId,
          directoryVendorId: LISTING,
          openedAt: instantAt(-60),
          emailAt: instantAt(at),
        })
        .run();
    const NEW_WEDDING = "wed_new";
    const opensOnAnother = (db: TestDb, at: number, madeBy = COUPLE) => {
      insertWedding(db, {
        id: NEW_WEDDING,
        slug: NEW_WEDDING,
        displayName: NEW_WEDDING,
        owners: [madeBy],
      });
      db.insert(vendorEnquirySends)
        .values({
          weddingId: NEW_WEDDING,
          directoryVendorId: LISTING,
          openedAt: instantAt(at),
          emailAt: instantAt(at),
        })
        .run();
    };
    const body = (n: number) => `body ${LISTING} ${n}`;

    it.each(PATHS)(
      "sends one email about $path when two wait, leaves the other untouched, and takes it a full 24 hours later",
      async ({ subscribed, owed }) => {
        const { db, ids } = waitingFrom(2);
        if (owed) for (const id of ids) oweOne(db, id);
        const left = enquiry(db, ids[1]!);
        atHour(0);
        const mail = mailbox();
        const { daily, zap } = runs(subscribed, mail);
        const logs = await captureLogs(() => daily(db));
        expect(mail.sent).toEqual([body(0)]);
        expect(zap.provisions).toHaveLength(subscribed ? 1 : 0);
        expect(enquiry(db, ids[1]!)).toEqual(left);
        expect(lines(logs)).toEqual([]);

        atHour(23);
        await daily(db);
        expect(mail.sent).toEqual([body(0)]);
        expect(enquiry(db, ids[1]!)).toEqual(left);

        atHour(24);
        await daily(db);
        expect(mail.sent).toEqual([body(0), body(1)]);
        expect(zap.provisions).toHaveLength(subscribed ? 2 : 0);
      },
    );

    it.each(PATHS)(
      "sends one email about $path, and leaves the other, when the maker now edits one of the weddings",
      async ({ subscribed, owed }) => {
        const { db, ids } = waitingFrom(2);
        if (owed) for (const id of ids) oweOne(db, id);
        giveRole(db, ids[0]!, "editor");
        const left = enquiry(db, ids[1]!);
        atHour(0);
        const mail = mailbox();
        await runs(subscribed, mail).daily(db);
        expect(mail.sent).toEqual([body(0)]);
        expect(enquiry(db, ids[1]!)).toEqual(left);
      },
    );

    it.each([true, false])(
      "takes a waiting enquiry before an owed email, which spends no attempt, with the vendor subscribing: %s",
      async (subscribed) => {
        const { db, ids } = waitingFrom(2);
        oweOne(db, ids[0]!);
        const owedRow = enquiry(db, ids[0]!);
        atHour(0);
        const mail = mailbox();
        const { daily } = runs(subscribed, mail);
        await daily(db);
        expect(mail.sent).toEqual([body(1)]);
        expect(enquiry(db, ids[0]!)).toEqual(owedRow);
      },
    );

    it.each(PATHS)(
      "sends both emails about $path when two people made the weddings, or neither is their sender",
      async ({ subscribed, owed }) => {
        const makers = waitingFrom(2);
        const second = enquiry(makers.db, makers.ids[1]!);
        makers.db
          .update(weddingHosts)
          .set({ osnProfileId: "usr_second", addedByOsnProfileId: "usr_second" })
          .where(eq(weddingHosts.weddingId, second.weddingId))
          .run();
        makers.db
          .update(vendorEnquiries)
          .set({ createdBy: "usr_second" })
          .where(eq(vendorEnquiries.id, second.id))
          .run();
        for (const { db, ids } of [makers, waitingFrom(2, MAKER)]) {
          if (owed) for (const id of ids) oweOne(db, id);
          atHour(0);
          const mail = mailbox();
          // eslint-disable-next-line no-await-in-loop
          await runs(subscribed, mail).daily(db);
          expect(mail.sent.toSorted()).toEqual([body(0), body(1)]);
        }
      },
    );

    it("opens the chat of an enquiry whose own email has gone, beside another's email", async () => {
      const { db, ids } = waitingFrom(2);
      db.update(vendorEnquiries)
        .set({ emailedAt: instantAt(-50) })
        .where(eq(vendorEnquiries.id, ids[1]!))
        .run();
      atHour(0);
      const mail = mailbox();
      const { daily, zap } = runs(true, mail);
      await daily(db);
      expect(zap.posted.map((m) => m.body).toSorted()).toEqual([body(0), body(1)]);
      expect(mail.sent).toEqual([body(0)]);
    });

    it("opens the chat of an enquiry whose own email has gone an hour after an email about another wedding", async () => {
      const { db, ids } = waitingFrom(2);
      db.update(vendorEnquiries)
        .set({ emailedAt: instantAt(-50) })
        .where(eq(vendorEnquiries.id, ids[1]!))
        .run();
      emailedAbout(db, ids[0]!, -1);
      atHour(0);
      const mail = mailbox();
      const { daily, zap } = runs(true, mail);
      await daily(db);
      expect(zap.posted.map((m) => m.body)).toEqual([body(1)]);
      expect(mail.sent).toEqual([]);
    });

    it.each(PATHS)(
      "claims nothing for $path once an enquiry from another of them lands after the run's read",
      async ({ subscribed, owed }) => {
        const { db, ids } = waitingFrom(1);
        if (owed) oweOne(db, ids[0]!);
        const before = enquiry(db, ids[0]!);
        atHour(0);
        beforeStatement(db, /^update "vendor_enquiries"/, () => opensOnAnother(db, 0));
        const mail = mailbox();
        const { daily, zap } = runs(subscribed, mail);
        await daily(db);
        expect(mail.sent).toEqual([]);
        expect(zap.calls).toEqual([]);
        expect(enquiry(db, ids[0]!)).toEqual(before);
      },
    );

    it("claims one whose own email has gone, though another of them writes after the run's read", async () => {
      for (const { subscribed } of PATHS.filter(({ owed }) => !owed)) {
        const { db, ids } = waitingFrom(1);
        db.update(vendorEnquiries)
          .set({ emailedAt: instantAt(-50) })
          .run();
        atHour(0);
        beforeStatement(db, /^update "vendor_enquiries"/, () => opensOnAnother(db, 0));
        const mail = mailbox();
        // eslint-disable-next-line no-await-in-loop
        await runs(subscribed, mail).daily(db);
        expect(mail.sent).toEqual([]);
        expect(enquiry(db, ids[0]!)).toMatchObject(
          subscribed ? { zapChatId: expect.any(String) } : { routing: "email", emailDueAt: null },
        );
      }
    });

    it("claims one while the other wedding is somebody else's", async () => {
      const { db } = waitingFrom(1);
      atHour(0);
      opensOnAnother(db, 0, MAKER);
      const mail = mailbox();
      await runs(true, mail).daily(db);
      expect(mail.sent).toEqual([body(0)]);
    });

    it("sends an owed email though an enquiry beside it waits for a sender with no profile", async () => {
      const { db, ids } = waitingFrom(2);
      oweOne(db, ids[1]!);
      atHour(0);
      const mail = mailbox();
      await captureLogs(() =>
        sweepWith(db, fakeZapChats().client, {
          resolveDisplays: async () => new Map(),
          emailOnly: {
            lookup: async () => ({ answered: true, emails: new Map() }),
            sendEmail: mail.sendEmail,
          },
        }),
      );
      expect(mail.sent).toEqual([body(1)]);
    });

    it("sends an owed email though one beside it has no message left to send", async () => {
      const { db, ids } = waitingFrom(2);
      for (const id of ids) oweOne(db, id);
      db.update(vendorEnquiries)
        .set({ pendingBody: null })
        .where(eq(vendorEnquiries.id, ids[0]!))
        .run();
      atHour(0);
      const mail = mailbox();
      await captureLogs(() => runs(false, mail).daily(db));
      expect(mail.sent).toEqual([body(1)]);
      expect(enquiry(db, ids[0]!)).toMatchObject({ emailDueAt: null, emailedAt: null });
      expect(enquiry(db, ids[0]!).emailFailedAt?.toString()).toBe(instantAt(0).toString());
    });

    it("opens both chats, and sends no email, for a listing with no address", async () => {
      const { db } = waitingFrom(2);
      db.update(directoryVendors).set({ email: null }).run();
      atHour(0);
      const mail = mailbox();
      const { daily, zap } = runs(true, mail);
      await daily(db);
      expect(zap.posted.map((m) => m.body).toSorted()).toEqual([body(0), body(1)]);
      expect(mail.sent).toEqual([]);
    });

    it("does not count the one it leaves as cut off by the run's cap", async () => {
      const { db } = waitingFrom(2);
      atHour(0);
      const logs = await captureLogs(() => sweep(db, fakeZapChats().client, 2));
      expect(logs).not.toContain("hit a per-run cap");
    });

    const fromSomebodyElse = (db: TestDb, id: string) => {
      const { weddingId } = enquiry(db, id);
      db.update(weddingHosts)
        .set({ osnProfileId: "usr_second", addedByOsnProfileId: "usr_second" })
        .where(eq(weddingHosts.weddingId, weddingId))
        .run();
      db.update(vendorEnquiries)
        .set({ createdBy: "usr_second" })
        .where(eq(vendorEnquiries.id, id))
        .run();
    };

    it.each([true, false])(
      "sends an owed email on the run whose hand-off to the same listing Zap refuses, whichever is older: %s",
      async (owedFirst) => {
        const { db, ids } = waitingFrom(3);
        const [owedId, handOffId] = owedFirst ? ids : [ids[1], ids[0]];
        fromSomebodyElse(db, ids[2]!);
        for (const id of [owedId!, ids[2]!]) oweOne(db, id);
        atHour(0);
        const mail = mailbox();
        const { daily, zap } = runs(true, mail);
        await captureLogs(() =>
          daily(
            db,
            {
              ...zap.client,
              sendC2bMessage: () => Promise.reject(new Error("the fake zap-api is down")),
            },
            { owedEmailLimit: 1 },
          ),
        );
        expect(mail.sent).toEqual([owedFirst ? body(0) : body(1)]);
        expect(enquiry(db, owedId!)).toMatchObject({ emailDueAt: null, emailAttempts: 2 });
        expect(enquiry(db, handOffId!)).toMatchObject({ routing: "thread", zapChatId: null });
      },
    );

    const capLine = (logs: string) =>
      logs.split("\n").find((line) => line.includes("hit a per-run cap"));

    it.each(PATHS)(
      "gives the place of one it leaves to another sender's, and counts it apart, for $path",
      async ({ subscribed, owed }) => {
        const { db, ids } = waitingFrom(3);
        fromSomebodyElse(db, ids[2]!);
        if (owed) for (const id of ids) oweOne(db, id);
        const left = enquiry(db, ids[1]!);
        atHour(0);
        const mail = mailbox();
        const { daily, zap } = runs(subscribed, mail);
        const logs = await captureLogs(() =>
          daily(db, zap.client, { limit: 2, owedEmailLimit: 2 }),
        );
        expect(mail.sent.toSorted()).toEqual([body(0), body(2)]);
        expect(enquiry(db, ids[1]!)).toEqual(left);
        const [hers, theirs] = owed ? ["emails", "handOffs"] : ["handOffs", "emails"];
        expect(capLine(logs)).toMatch(new RegExp(`${hers}Left\\D+1\\b`));
        expect(capLine(logs)).toMatch(new RegExp(`${hers}Held\\D+1\\b`));
        expect(capLine(logs)).toMatch(new RegExp(`${theirs}Left\\D+0\\b`));
        expect(capLine(logs)).toMatch(new RegExp(`${theirs}Held\\D+0\\b`));
      },
    );

    it.each([true, false])(
      "gives an owed email's place to another sender's once a hand-off has written to its listing, with the vendor subscribing: %s",
      async (subscribed) => {
        const { db, ids } = waitingFrom(3);
        fromSomebodyElse(db, ids[2]!);
        for (const id of [ids[0]!, ids[2]!]) oweOne(db, id);
        const left = enquiry(db, ids[0]!);
        atHour(0);
        const mail = mailbox();
        const { daily, zap } = runs(subscribed, mail);
        await daily(db, zap.client, { owedEmailLimit: 1 });
        expect(mail.sent.toSorted()).toEqual([body(1), body(2)]);
        expect(enquiry(db, ids[0]!)).toEqual(left);
      },
    );

    it("keeps an owed email's place beside a hand-off of another pair", async () => {
      const { db, ids } = waitingFrom(3, MAKER);
      fromSomebodyElse(db, ids[2]!);
      for (const id of [ids[0]!, ids[2]!]) oweOne(db, id);
      atHour(0);
      const mail = mailbox();
      const { daily, zap } = runs(true, mail);
      await daily(db, zap.client, { owedEmailLimit: 1 });
      expect(mail.sent.toSorted()).toEqual([body(0), body(1)]);
    });

    it("opens the chat of the one whose sender may read enquiries there, though an older one of theirs is where they may not", async () => {
      const { db, ids } = waitingFrom(2);
      giveRole(db, ids[0]!, "helper");
      const left = enquiry(db, ids[0]!);
      atHour(0);
      const mail = mailbox();
      const { daily } = runs(true, mail);
      expect((await daily(db)).handedOff).toBe(1);
      expect(mail.sent).toEqual([body(1)]);
      expect(enquiry(db, ids[0]!)).toEqual(left);
    });

    it.each(PATHS)(
      "says what it left when more wait than it reads, for $path",
      async ({ subscribed, owed }) => {
        const { db, ids } = waitingFrom(24);
        if (owed) for (const id of ids) oweOne(db, id);
        atHour(0);
        const mail = mailbox();
        const { daily, zap } = runs(subscribed, mail);
        const logs = await captureLogs(() =>
          daily(db, zap.client, { limit: 2, owedEmailLimit: 2 }),
        );
        expect(mail.sent).toEqual([body(0)]);
        const lane = owed ? "emails" : "handOffs";
        expect(capLine(logs)).toMatch(new RegExp(`${lane}Left\\D+23\\b`));
        expect(capLine(logs)).toMatch(new RegExp(`${lane}Held\\D+21\\b`));
      },
    );

    it("finds each record and each seat by an index, in both reads", () => {
      const { db, ids } = waitingFrom(2);
      emailedAbout(db, ids[0]!, -1);
      for (const query of [
        waitingEnquiriesQuery(db, instantAt(0), 10),
        owedEmailsQuery(db, instantAt(0), 10),
      ]) {
        const { sql: text, params } = query.toSQL();
        const plan = (
          db.$client.query(`EXPLAIN QUERY PLAN ${text}`).all(...(params as never[])) as Array<{
            detail: string;
          }>
        ).map((row) => row.detail);
        const reads = plan.filter((line) => /vendor_enquiry_sends|wedding_hosts/.test(line));
        expect(reads.some((line) => line.includes("wedding_hosts"))).toBe(true);
        expect(reads.filter((line) => !line.startsWith("SEARCH"))).toEqual([]);
      }
    });
  });

  describe("an enquiry deleted once the run has claimed it", () => {
    const EMAILS = PATHS.filter((path) => !path.subscribed);
    const CHECK = /^select "id" from "vendor_enquiries" where/;
    const gone = (db: TestDb, id: string) =>
      db.delete(vendorEnquiries).where(eq(vendorEnquiries.id, id)).run();

    function several(count: number) {
      atHour(-60);
      const db = db0();
      listing(db, LISTING, VENDOR, null);
      const ids = buffer(db, LISTING, count);
      return { db, ids };
    }

    it.each(EMAILS)("is not emailed: $path", async ({ subscribed, owed }) => {
      const { db, ids } = several(2);
      if (owed) owe(db);
      atHour(0);
      const mail = mailbox(() => {
        gone(db, ids[1]!);
        return "taken";
      });
      const billing = fakeBillingBinding({
        check: async () => ({
          ok: true,
          allowed: subscribed,
          reason: "none",
          status: null,
          until: null,
        }),
      });
      await sweepWith(db, fakeZapChats().client, {
        emailPauseMs: 30,
        gate: {
          billing: createBillingClient(billing.binding, "https://id.musubi.test"),
          enforced: true,
        },
        emailOnly: {
          lookup: async () => ({ answered: true, emails: new Map() }),
          sendEmail: mail.sendEmail,
        },
      });
      expect(mail.sent).toEqual([`body ${LISTING} 0`]);
      expect(db.select().from(vendorEnquiries).all()).toMatchObject([
        { id: ids[0], emailDueAt: null },
      ]);
    });

    it("has no chat opened for it", async () => {
      const { db, ids } = several(6);
      atHour(0);
      const mail = mailbox();
      const zap = fakeZapChats();
      const client: ZapChatClient = {
        ...zap.client,
        sendC2bMessage: async (chatId, input) => {
          gone(db, ids[5]!);
          return zap.client.sendC2bMessage(chatId, input);
        },
      };
      await runs(true, mail, zap).daily(db, client);
      expect(zap.provisions).toHaveLength(5);
      expect(zap.posted.map((m) => m.body)).not.toContain(`body ${LISTING} 5`);
      expect(mail.sent).toHaveLength(5);
    });

    it.each([
      ["opened by this run", null, ["provision"]],
      ["left by an earlier one", "chat_left", ["list"]],
    ])("has no message put in its chat, %s", async (_, left, calls) => {
      const { db, id } = waiting(-60, "no record");
      const zap = fakeZapChats();
      if (left !== null) zap.hold(left, [COUPLE]);
      db.update(vendorEnquiries).set({ handoffChatId: left }).run();
      atHour(0);
      const mail = mailbox();
      const client: ZapChatClient = {
        ...zap.client,
        provisionC2bChat: async (input) => {
          gone(db, id);
          return zap.client.provisionC2bChat(input);
        },
        listC2bMessages: async (chatId, opts) => {
          gone(db, id);
          return zap.client.listC2bMessages(chatId, opts);
        },
      };
      const { daily } = runs(true, mail, zap);
      expect((await daily(db, client)).handedOff).toBe(0);
      expect(zap.calls).toEqual(calls as typeof zap.calls);
      expect(zap.posted).toEqual([]);
      expect(mail.sent).toEqual([]);
      expect(db.select().from(vendorEnquiries).all()).toEqual([]);
    });

    it("leaves alone an enquiry that another writer has claimed since", async () => {
      const { db, id } = waiting(-60, "no record");
      atHour(0);
      const zap = fakeZapChats();
      const client: ZapChatClient = {
        ...zap.client,
        provisionC2bChat: async (input) => {
          db.update(vendorEnquiries)
            .set({ handoffUntil: instantAt(5) })
            .run();
          return zap.client.provisionC2bChat(input);
        },
      };
      const mail = mailbox();
      await runs(true, mail, zap).daily(db, client);
      expect(zap.posted).toEqual([]);
      expect(mail.sent).toEqual([]);
      expect(enquiry(db, id)).toMatchObject({ zapChatId: null, pendingBody: `body ${LISTING} 0` });
      expect(enquiry(db, id).handoffUntil?.toString()).toBe(instantAt(5).toString());
    });

    it.each(PATHS)(
      "sends nothing about $path while nobody can say whether it stands, and sends it later",
      async ({ subscribed, owed }) => {
        const { db } = waiting(-60, "no record");
        if (owed) owe(db);
        db.update(vendorEnquiries).set({ emailAttempts: 4 }).run();
        atHour(0);
        const broken = failStatements(db, (text) => CHECK.test(text));
        const mail = mailbox();
        const { daily, zap } = runs(subscribed, mail);
        await captureLogs(() => daily(db));
        expect(broken.failed()).toBe(1);
        expect(mail.sent).toEqual([]);
        expect(zap.calls).toEqual([]);
        expect(emailAt(db)).toBeNull();

        broken.restore();
        atHour(1);
        await daily(db);
        expect(mail.sent).toEqual([`body ${LISTING} 0`]);
      },
    );

    it("costs one read for an email, and two for a chat and its message", async () => {
      for (const { subscribed, owed } of PATHS) {
        const { db } = waiting(-60, "no record");
        if (owed) owe(db);
        atHour(0);
        const recorded = recordStatements(db);
        // eslint-disable-next-line no-await-in-loop
        await runs(subscribed, mailbox()).daily(db);
        expect(recorded.filter((r) => CHECK.test(r.sql))).toHaveLength(subscribed ? 2 : 1);
      }
    });
  });

  it.each(PATHS)(
    "leaves an enquiry waiting while an email of the last 24 hours holds, and then sends one: $path",
    async ({ subscribed, owed }) => {
      const { db, id } = waiting(0, 0);
      if (owed) owe(db);
      const mail = mailbox();
      const { daily, zap, calls } = runs(subscribed, mail);
      const before = enquiry(db, id);
      for (const hours of [3, 23.999]) {
        atHour(hours);
        // eslint-disable-next-line no-await-in-loop
        const logs = await captureLogs(() => daily(db));
        expect(lines(logs)).toEqual([]);
        expect(enquiry(db, id)).toEqual(before);
      }
      expect(mail.sent).toEqual([]);
      expect(zap.calls).toEqual([]);
      expect(calls).toEqual([]);

      atHour(24);
      await daily(db);
      await daily(db);
      expect(mail.sent).toEqual([`body ${LISTING} 0`]);
      expect(enquiry(db, id)).toMatchObject(
        subscribed
          ? { routing: "thread", zapChatId: "chat_1" }
          : { routing: "email", zapChatId: null, emailDueAt: null },
      );
      expect(enquiry(db, id).emailedAt?.toString()).toBe(
        subscribed ? undefined : instantAt(24).toString(),
      );
      expect(emailAt(db)).toBe(instantAt(24).toString());
    },
  );

  it("leaves an email that nobody answered for to the run after the next, when the next is 24 hours after the last began", async () => {
    const { db } = waiting(-1, null);
    const mail = mailbox(() => "unknown");
    atHour(0);
    const { daily } = runs(false, mail);
    await sweepWith(db, null, {
      gate: {
        billing: createBillingClient(
          fakeBillingBinding({
            check: async () => {
              setSystemTime(BEGINS + 7_000);
              return { ok: true, allowed: false, reason: "none", status: null, until: null };
            },
          }).binding,
          "https://id.musubi.test",
        ),
        enforced: true,
      },
      emailOnly: {
        lookup: async () => ({ answered: true, emails: new Map() }),
        sendEmail: mail.sendEmail,
      },
    });
    expect(mail.sent).toHaveLength(1);
    expect(emailAt(db)).toBe(instantAt(0).add({ seconds: 7 }).toString());
    atHour(24);
    await daily(db);
    expect(mail.sent).toHaveLength(1);
    atHour(48);
    await daily(db);
    expect(mail.sent).toHaveLength(2);
  });

  it("delivers an enquiry whose vendor already has its email, however recent, with no second email and no new record", async () => {
    const { db, id } = waiting(0, 0);
    db.update(vendorEnquiries)
      .set({ emailedAt: instantAt(0) })
      .run();
    atHour(1);
    const mail = mailbox();
    await runs(true, mail).daily(db);
    expect(enquiry(db, id).zapChatId).toBe("chat_1");
    expect(mail.sent).toEqual([]);
    expect(emailAt(db)).toBe(instantAt(0).toString());
  });

  it("records nothing for a thread that turns into an email its vendor already has", async () => {
    const { db, id } = waiting(-60, -40);
    db.update(vendorEnquiries)
      .set({ emailedAt: instantAt(-40) })
      .run();
    atHour(0);
    const mail = mailbox();
    await runs(false, mail).daily(db);
    expect(enquiry(db, id).routing).toBe("email");
    expect(mail.sent).toEqual([]);
    expect(emailAt(db)).toBe(instantAt(-40).toString());
  });

  it("is not held back by an email to another wedding's enquiry", async () => {
    const { db, id } = waiting(0, null);
    insertWedding(db, { id: "wed_second", slug: "wed-second", displayName: "Jo & Lee" });
    db.insert(vendorEnquirySends)
      .values({
        weddingId: "wed_second",
        directoryVendorId: LISTING,
        openedAt: instantAt(0),
        emailAt: instantAt(0),
      })
      .run();
    atHour(1);
    await runs(true, mailbox()).daily(db);
    expect(enquiry(db, id).zapChatId).toBe("chat_1");
  });

  it.each([null, -30])(
    "records nothing when Zap refuses the chat, last emailed %p; the next run delivers it and emails",
    async (last) => {
      const { db, id } = waiting(-40, last);
      atHour(0);
      const mail = mailbox();
      const { daily, zap } = runs(true, mail);
      await captureLogs(() =>
        daily(db, {
          ...zap.client,
          provisionC2bChat: () => Promise.reject(new Error("zap-api returned 503")),
        }),
      );
      expect(emailAt(db)).toBe(last === null ? null : instantAt(last).toString());
      expect(mail.sent).toEqual([]);
      atHour(1);
      await daily(db);
      expect(enquiry(db, id).zapChatId).toBe("chat_1");
      expect(mail.sent).toHaveLength(1);
      expect(emailAt(db)).toBe(instantAt(1).toString());
    },
  );

  it.each([
    ["the chat", "UPDATE OF zap_chat_id ON vendor_enquiries WHEN NEW.zap_chat_id"],
    ["the email's record", "INSERT ON vendor_enquiry_sends WHEN NEW.email_at"],
  ])(
    "stores neither the chat nor the email's record when %s is refused; the next run uses that chat and emails once",
    async (_, write) => {
      const { db, id } = waiting(-40, null);
      atHour(0);
      db.run(
        `CREATE TRIGGER refused BEFORE ${write} IS NOT NULL BEGIN SELECT RAISE(ABORT, 'refused'); END`,
      );
      const mail = mailbox();
      const { daily, zap } = runs(true, mail);
      await captureLogs(() => daily(db));
      expect(zap.provisions).toHaveLength(1);
      db.run("DROP TRIGGER refused");
      expect(enquiry(db, id)).toMatchObject({
        zapChatId: null,
        handoffChatId: "chat_1",
        pendingBody: expect.any(String),
      });
      expect(emailAt(db)).toBeNull();
      expect(mail.sent).toEqual([]);
      atHour(1);
      await daily(db);
      expect(zap.provisions).toHaveLength(1);
      expect(mail.sent).toHaveLength(1);
    },
  );

  it.each<[string, (db: TestDb) => void, boolean]>([
    [
      "the listing has no address",
      (db) => void db.update(directoryVendors).set({ email: null }).run(),
      true,
    ],
    [
      "the listing's address is blank",
      (db) => void db.update(directoryVendors).set({ email: "" }).run(),
      true,
    ],
    ["no vendor email is wired", () => {}, false],
  ])("records nothing for a chat it opens when %s", async (_, change, wired) => {
    const { db, id } = waiting(-40, null);
    change(db);
    atHour(0);
    const mail = mailbox();
    await sweepWith(
      db,
      fakeZapChats().client,
      wired ? { vendorMail: { enquiriesUrl: VENDOR_LINK, sendEmail: mail.sendEmail } } : {},
    );
    expect(enquiry(db, id).zapChatId).toBe("chat_1");
    expect(emailAt(db)).toBeNull();
    expect(mail.sent).toEqual([]);
  });

  it.each(PATHS.filter((path) => !path.subscribed))(
    "tries an email the mail service refused again on the next run: $path",
    async ({ owed }) => {
      const { db } = waiting(-40, null);
      if (owed) owe(db);
      atHour(0);
      let answer: EmailOutcome = "refused";
      const mail = mailbox(() => answer);
      const { daily } = runs(false, mail);
      await daily(db);
      expect(emailAt(db)).toBeNull();
      answer = "taken";
      atHour(1);
      await daily(db);
      expect(mail.sent).toHaveLength(2);
      expect(emailAt(db)).toBe(instantAt(1).toString());
    },
  );

  it("clears the refused emails of a run in one statement, whichever way they went, and keeps the rest", async () => {
    atHour(-40);
    const db = db0();
    const listings = ["dv_chat_no", "dv_chat_yes", "dv_mail_no", "dv_mail_yes", "dv_mail_lost"];
    for (const id of listings) {
      listing(db, id, VENDOR, null);
      buffer(db, id, 1);
    }
    atHour(0);
    const mail = mailbox((to) =>
      to.includes("_no@") ? "refused" : to.includes("_lost@") ? "unknown" : "taken",
    );
    const recorded = recordStatements(db);
    const swept = await sweepWith(db, fakeZapChats().client, {
      gate: {
        billing: createBillingClient(
          fakeBillingBinding({
            check: async (ref) =>
              ref.includes("dv_chat")
                ? { ok: true, allowed: true, reason: "subscription", status: "active", until: null }
                : { ok: true, allowed: false, reason: "none", status: null, until: null },
          }).binding,
          "https://id.musubi.test",
        ),
        enforced: true,
      },
      vendorMail: { enquiriesUrl: VENDOR_LINK, sendEmail: mail.sendEmail },
      emailOnly: {
        lookup: async () => ({ answered: true, emails: new Map() }),
        sendEmail: mail.sendEmail,
      },
    });
    expect(swept.handedOff).toBe(2);
    expect(mail.sent).toHaveLength(5);
    expect(recorded.filter((r) => r.sql.startsWith('update "vendor_enquiry_sends"'))).toHaveLength(
      1,
    );
    expect(
      records(db)
        .filter(([, , at]) => at === undefined)
        .map(([id]) => id)
        .toSorted(),
    ).toEqual(["dv_chat_no", "dv_mail_no"]);
  });

  it("clears a refused email with no vendor chat wired too", async () => {
    const { db } = waiting(-40, null);
    atHour(0);
    const mail = mailbox(() => "refused");
    await sweepWith(db, null, {
      gate: {
        billing: createBillingClient(
          fakeBillingBinding({
            check: async () => ({
              ok: true,
              allowed: false,
              reason: "none",
              status: null,
              until: null,
            }),
          }).binding,
          "https://id.musubi.test",
        ),
        enforced: true,
      },
      emailOnly: {
        lookup: async () => ({ answered: true, emails: new Map() }),
        sendEmail: mail.sendEmail,
      },
    });
    expect(mail.sent).toHaveLength(1);
    expect(emailAt(db)).toBeNull();
  });

  it("holds the next email back when one dies on its way, on either path", async () => {
    for (const subscribed of [true, false]) {
      const { db } = waiting(-40, null);
      atHour(0);
      const dying = {
        sent: [],
        sendEmail: () => Effect.die(new Error("template broke")),
      };
      // eslint-disable-next-line no-await-in-loop
      await captureLogs(() => runs(subscribed, dying).daily(db));
      expect(emailAt(db)).toBe(instantAt(0).toString());
    }
  });

  it("names the enquiry whose email died as its chat opened, and why", async () => {
    const { db, id } = waiting(-40, null);
    atHour(0);
    const dying = { sent: [], sendEmail: () => Effect.die(new Error("template broke")) };
    const logs = await captureLogs(() => runs(true, dying).daily(db));
    expect(lines(logs)).toHaveLength(1);
    expect(lines(logs)[0]).toContain(id);
    expect(lines(logs)[0]).toContain("template broke");
  });

  it("gives up an email that dies on its last try", async () => {
    const { db, id } = waiting(-40, null);
    owe(db);
    db.update(vendorEnquiries).set({ emailAttempts: 4 }).run();
    atHour(0);
    const dying = { sent: [], sendEmail: () => Effect.die(new Error("template broke")) };
    await captureLogs(() => runs(false, dying).daily(db));
    expect(enquiry(db, id)).toMatchObject({ emailAttempts: 5, emailDueAt: null });
    expect(enquiry(db, id).emailFailedAt).not.toBeNull();
  });

  it("does not give up an email the mail service took on its last try, when that cannot be stored", async () => {
    const { db, id } = waiting(-40, null);
    owe(db);
    db.update(vendorEnquiries).set({ emailAttempts: 4 }).run();
    atHour(0);
    const broken = failStatements(db, (text) =>
      /^update "vendor_enquiries" set .*"emailed_at" = COALESCE/.test(text),
    );
    const mail = mailbox();
    await captureLogs(() => runs(false, mail).daily(db));
    expect(broken.failed()).toBe(1);
    expect(mail.sent).toHaveLength(1);
    expect(enquiry(db, id)).toMatchObject({ emailAttempts: 5, emailFailedAt: null });
  });

  it("reads the waiting enquiries in order from their partial index, and each record by its key", async () => {
    const { db } = waiting(-40, null);
    const recorded = recordStatements(db);
    await sweep(db, null);
    const read = recorded.find((r) => /'thread'.* union all /.test(r.sql));
    const plan = (
      db.$client
        .query(`EXPLAIN QUERY PLAN ${read!.sql}`)
        .all(...(read!.params as never[])) as Array<{
        detail: string;
      }>
    )
      .map((row) => row.detail)
      .join("\n");
    expect(read!.sql).toContain('"vendor_enquiry_sends"');
    expect(plan.match(/vendor_enquiries USING INDEX vendor_enquiries_buffered_idx/g)).toHaveLength(
      2,
    );
    expect(plan).toMatch(
      /SEARCH vendor_enquiry_sends USING INDEX sqlite_autoindex_vendor_enquiry_sends_1 \(wedding_id=\? AND directory_vendor_id=\?\)/,
    );
    expect(plan).not.toMatch(/SCAN vendor_enquir(y_send|ie)s\b(?! USING INDEX)/);
    expect(plan).not.toMatch(/TEMP B-TREE/);
  });
});

describe("claimReviewService.sweep: what its reads cost", () => {
  const planOf = (db: TestDb, { sql: text, params }: { sql: string; params: unknown[] }) =>
    (
      db.$client.query(`EXPLAIN QUERY PLAN ${text}`).all(...(params as never[])) as Array<{
        detail: string;
      }>
    )
      .map((row) => row.detail)
      .join("\n");

  it("looks for a listing's last email only once the listing is known to have an owner", () => {
    const db = db0();
    const { sql: text } = waitingEnquiriesQuery(db, Temporal.Now.instant(), 10).toSQL();
    expect(text).toMatch(
      /"vendor_enquiry_sends"\."directory_vendor_id" = "directory_vendors"\."id"/,
    );
  });

  it("counts the claims that wait for an operator from their index", async () => {
    const db = db0();
    const recorded = recordStatements(db);
    await sweep(db, null);
    const read = recorded.find((r) => /min\(.*review_requested_at/.test(r.sql));
    expect(planOf(db, read!)).toMatch(
      /SEARCH directory_vendors USING (COVERING )?INDEX directory_vendors_review_org_uniq/,
    );
  });
});

describe("perRunCap", () => {
  it.each<[string | undefined, number | "invalid"]>([
    [undefined, 10],
    ["", 10],
    ["  ", 10],
    ["1", 1],
    ["20", 20],
    ["100", 100],
    ["0", "invalid"],
    ["101", "invalid"],
    ["-1", "invalid"],
    ["1.5", "invalid"],
    ["ten", "invalid"],
    ["0x14", "invalid"],
    ["2e1", "invalid"],
    ["+5", "invalid"],
    [" 7 ", 7],
  ])("reads %p as %p", (raw, cap) => {
    expect(perRunCap(raw, 10)).toBe(cap);
  });
});

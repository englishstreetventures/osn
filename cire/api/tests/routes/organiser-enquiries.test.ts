import { beforeAll, describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  directoryVendors,
  events,
  families,
  guests,
  vendorClaims,
  vendorEnquiries,
  vendors,
  weddingHosts,
} from "@cire/db";
import { EmailError, EmailService, makeLogEmailLive } from "@shared/email";
import { createRateLimiter } from "@shared/rate-limit";
import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";

import { type AppOptions, createApp } from "../../src/app";
import type { Db } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import { ENQUIRY_PAGE_MAX } from "../../src/lib/enquiry-page";
import { CIRE_METRICS } from "../../src/metrics";
import type { BillingBinding } from "../../src/services/billing";
import type { OsnOrganiserEmailLookup } from "../../src/services/osn-bridge";
import type { Tier } from "../../src/services/tiers";
import type { ZapChatClient } from "../../src/services/zap-bridge";
import { appRequest, beforeStatement, jsonBody, setTier } from "../test-helpers";
import { fakeBillingBinding, vendorProAnswer } from "../test-helpers/billing-binding";
import { captureSpans } from "../test-helpers/capture-spans";
import { counterValue } from "../test-helpers/metrics-harness";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { insertWedding } from "../test-helpers/wedding";

// Owner of the seeded sample wedding (DEV_OWNER_PROFILE_ID).
const BOOTSTRAP_OWNER = "usr_dev_bootstrap_owner";
const OTHER_WEDDING_ID = "wed_other";
const OTHER_OWNER = "usr_bob";

// Directory listings seeded per app: one CLAIMED (chat provisions eagerly), one
// UNCLAIMED (first message buffers), plus a listing owned by the OTHER wedding's
// enquiry for the cross-tenant test.
const DV_CLAIMED = "dv_claimed";
const DV_UNCLAIMED = "dv_unclaimed";
const DV_OTHER = "dv_other";
const VENDOR_PROFILE = "usr_vendor_claimer";

let auth: OsnTestAuth;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

/**
 * An in-memory fake ZapChatClient: provisions sequential chat ids, records sent
 * messages, and lists them back. Enough to exercise open/reply/getMessages.
 */
function makeFakeZap() {
  let chatSeq = 0;
  let msgSeq = 0;
  const messagesByChat = new Map<
    string,
    Array<{ id: string; senderProfileId: string; body: string; createdAt: number }>
  >();
  const client: ZapChatClient = {
    async provisionC2bChat() {
      const chatId = `chat_${++chatSeq}`;
      messagesByChat.set(chatId, []);
      return { chatId };
    },
    async sendC2bMessage(chatId, input) {
      const messageId = `msg_${++msgSeq}`;
      const createdAt = Date.now();
      const arr = messagesByChat.get(chatId) ?? [];
      arr.push({
        id: messageId,
        senderProfileId: input.senderProfileId,
        body: input.body,
        createdAt,
      });
      messagesByChat.set(chatId, arr);
      return { messageId, createdAt };
    },
    async listC2bMessages(chatId) {
      return { messages: messagesByChat.get(chatId) ?? [] };
    },
  };
  return { client, messagesByChat };
}

function seedOtherWedding(db: Db) {
  const now = new Date();
  insertWedding(db, {
    id: OTHER_WEDDING_ID,
    slug: "other-wedding",
    displayName: "Other Wedding",
    createdAt: now,
    updatedAt: now,
    owners: [OTHER_OWNER],
  });
  db.insert(events)
    .values({
      id: "evt_other",
      weddingId: OTHER_WEDDING_ID,
      slug: "other-party",
      name: "Other Party",
      description: "",
      startAt: "2027-01-01T16:00:00+10:00",
      endAt: "2027-01-01T22:00:00+10:00",
      timezone: "Australia/Sydney",
      sortOrder: 0,
    })
    .run();
  db.insert(families)
    .values({
      id: "fam_other",
      weddingId: OTHER_WEDDING_ID,
      publicId: "OTHER-ZZZ-0000",
      familyName: "Other",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(guests)
    .values({
      id: "gst_other",
      familyId: "fam_other",
      firstName: "Olive",
      lastName: "Other",
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

/** Seed the three directory listings used across the enquiry tests. */
function seedListings(db: Db) {
  const now = new Date();
  db.insert(directoryVendors)
    .values([
      {
        id: DV_CLAIMED,
        ownerOrgId: "org_photos",
        name: "Claimed Photography",
        description: null,
        email: "claimed@vendor.test",
        phone: null,
        website: null,
        instagram: null,
        locationText: null,
        priceBand: null,
        priceMinMinor: null,
        priceMaxMinor: null,
        listed: "live",
        leadForwardEmail: "leads@vendor.test",
        claimedByProfileId: VENDOR_PROFILE,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: DV_UNCLAIMED,
        ownerOrgId: null,
        name: "Unclaimed Florals",
        description: null,
        email: "unclaimed@vendor.test",
        phone: null,
        website: null,
        instagram: null,
        locationText: null,
        priceBand: null,
        priceMinMinor: null,
        priceMaxMinor: null,
        listed: "live",
        leadForwardEmail: null,
        claimedByProfileId: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: DV_OTHER,
        ownerOrgId: "org_other",
        name: "Other Vendor",
        description: null,
        email: "other@vendor.test",
        phone: null,
        website: null,
        instagram: null,
        locationText: null,
        priceBand: null,
        priceMinMinor: null,
        priceMaxMinor: null,
        listed: "live",
        leadForwardEmail: null,
        claimedByProfileId: VENDOR_PROFILE,
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();
}

interface BuildOpts {
  /** Further app options: the vendor gate's binding, flag and address lookup. */
  app?: Partial<AppOptions>;
  zap?: ZapChatClient | null;
  enquiryLimiter?: ReturnType<typeof createRateLimiter>;
  enquiryReachLimiter?: ReturnType<typeof createRateLimiter>;
  /** The bootstrap wedding's tier. Every enquiry route needs Crimson; only the
   *  tests of the tier gate itself ask for less. */
  tier?: Tier;
}

function buildApp(opts: BuildOpts = {}) {
  const db = createDb(":memory:");
  seedDb(db);
  seedOtherWedding(db);
  seedListings(db);
  setTier(db, BOOTSTRAP_WEDDING_ID, opts.tier ?? "crimson");
  const email = makeLogEmailLive();
  const fake = makeFakeZap();
  const zap = opts.zap === undefined ? fake.client : opts.zap;
  const app = createApp(db, {
    osnTestKey: auth.key,
    enquiryZapClient: zap,
    enquiryEmailLayer: email.layer,
    ...(opts.enquiryLimiter ? { enquiryLimiter: opts.enquiryLimiter } : {}),
    ...(opts.enquiryReachLimiter ? { enquiryReachLimiter: opts.enquiryReachLimiter } : {}),
    ...opts.app,
  });
  return { db, app, email, fakeZap: fake };
}

async function req(
  app: ReturnType<typeof buildApp>["app"],
  path: string,
  init: RequestInit & { profileId?: string } = {},
) {
  const { profileId, ...rest } = init;
  const headers = new Headers(rest.headers);
  if (profileId) headers.set("Authorization", `Bearer ${await auth.sign(profileId)}`);
  if (rest.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  return appRequest(app, path, { ...rest, headers });
}

const enquiriesPath = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/enquiries`;

/** Open a claimed-vendor enquiry and return its id (helper for reply/budget tests). */
async function openClaimed(app: ReturnType<typeof buildApp>["app"]) {
  const res = await req(app, enquiriesPath, {
    method: "POST",
    profileId: BOOTSTRAP_OWNER,
    body: JSON.stringify({
      directoryVendorId: DV_CLAIMED,
      category: "photography",
      message: "Are you free on our date?",
    }),
  });
  const body = (await res.json()) as { enquiry: { id: string } };
  return { status: res.status, id: body.enquiry.id };
}

describe("GET /api/organiser/weddings/:weddingId/enquiries", () => {
  it("is 401 without a token", async () => {
    const { app } = buildApp();
    const res = await req(app, enquiriesPath);
    expect(res.status).toBe(401);
  });

  it("lists only this wedding's enquiries (cross-tenant hidden)", async () => {
    const { app, db } = buildApp();
    // Open one enquiry in the bootstrap wedding.
    const opened = await openClaimed(app);
    expect(opened.status).toBe(201);

    // Plant a foreign enquiry directly under the OTHER wedding — it must NOT
    // appear in the bootstrap owner's list.
    const now = new Date();
    db.insert(directoryVendors)
      .values({
        id: "dv_foreign",
        ownerOrgId: null,
        name: "Foreign Vendor",
        listed: "live",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    // Vendor CRM row for the foreign enquiry (FK target).
    db.run(
      `INSERT INTO vendors (id, wedding_id, directory_vendor_id, name, category, status, sort_order, created_at, updated_at)
       VALUES ('ven_foreign', '${OTHER_WEDDING_ID}', 'dv_foreign', 'Foreign', 'florals', 'researching', 0, ${now.getTime()}, ${now.getTime()})`,
    );
    db.insert(vendorEnquiries)
      .values({
        id: "enq_foreign",
        weddingId: OTHER_WEDDING_ID,
        directoryVendorId: "dv_foreign",
        vendorId: "ven_foreign",
        zapChatId: null,
        pendingBody: "hi",
        status: "open",
        createdBy: OTHER_OWNER,
        quotedMinor: null,
        lastMessageAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const res = await req(app, enquiriesPath, { profileId: BOOTSTRAP_OWNER });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { enquiries: { id: string; weddingId: string }[] };
    expect(body.enquiries).toHaveLength(1);
    expect(body.enquiries[0]!.id).toBe(opened.id);
    expect(body.enquiries.every((e) => e.weddingId === BOOTSTRAP_WEDDING_ID)).toBe(true);
  });

  it("never answers more than a page, however large the limit asked for", async () => {
    const { app, db } = buildApp();
    seedInboxRows(db, ENQUIRY_PAGE_MAX + 1);

    const res = await req(app, `${enquiriesPath}?limit=999`, { profileId: BOOTSTRAP_OWNER });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { enquiries: { id: string }[]; nextCursor: string | null };
    expect(body.enquiries).toHaveLength(ENQUIRY_PAGE_MAX);
    expect(body.nextCursor).not.toBeNull();
  });

  it("pages through the inbox by nextCursor, each enquiry once, newest first", async () => {
    const { app, db } = buildApp();
    const ids = seedInboxRows(db, 5);

    const seen: string[] = [];
    let url = `${enquiriesPath}?limit=2`;
    for (let pages = 1; ; pages++) {
      // Sequential by nature: each page's cursor comes from the one before.
      // eslint-disable-next-line no-await-in-loop
      const res = await req(app, url, { profileId: BOOTSTRAP_OWNER });
      expect(res.status).toBe(200);
      // eslint-disable-next-line no-await-in-loop
      const body = (await res.json()) as { enquiries: { id: string }[]; nextCursor: string | null };
      expect(body.enquiries.length).toBeLessThanOrEqual(2);
      seen.push(...body.enquiries.map((e) => e.id));
      if (body.nextCursor === null) break;
      expect(pages).toBeLessThan(5);
      url = `${enquiriesPath}?limit=2&cursor=${encodeURIComponent(body.nextCursor)}`;
    }
    expect(seen).toEqual(ids.toReversed());
  });

  it("is 401 for a bearer that is not a token", async () => {
    const { app } = buildApp();
    const res = await appRequest(app, enquiriesPath, {
      headers: { Authorization: "Bearer not-a-token" },
    });
    expect(res.status).toBe(401);
  });

  it("answers 500, and no rows, when the inbox cannot be read", async () => {
    const { app, db } = buildApp();
    seedInboxRows(db, 2);
    db.run("DROP TABLE vendor_enquiries");
    const res = await req(app, enquiriesPath, { profileId: BOOTSTRAP_OWNER });
    expect(res.status).toBe(500);
    expect(await jsonBody(res)).toEqual({ error: "Internal error" });
  });

  it("refuses a cursor it did not write with 400 invalid_cursor", async () => {
    const { app } = buildApp();
    const res = await req(app, `${enquiriesPath}?cursor=page-two`, { profileId: BOOTSTRAP_OWNER });
    expect(res.status).toBe(400);
    expect(await jsonBody(res)).toEqual({ error: "invalid_cursor" });
  });
});

/**
 * `count` enquiries in the bootstrap wedding, one a second apart, each against
 * its own listing. Returns their ids oldest first.
 */
function seedInboxRows(db: Db, count: number): string[] {
  const ids: string[] = [];
  for (let n = 0; n < count; n++) {
    const id = `enq_page_${String(n).padStart(3, "0")}`;
    const at = new Date((1_784_000_000 + n) * 1000);
    db.insert(vendors)
      .values({
        id: `ven_page_${n}`,
        weddingId: BOOTSTRAP_WEDDING_ID,
        directoryVendorId: `dv_page_${n}`,
        name: `Vendor ${n}`,
        category: "florals",
        createdAt: at,
        updatedAt: at,
      })
      .run();
    db.insert(vendorEnquiries)
      .values({
        id,
        weddingId: BOOTSTRAP_WEDDING_ID,
        directoryVendorId: `dv_page_${n}`,
        vendorId: `ven_page_${n}`,
        status: "open",
        createdBy: BOOTSTRAP_OWNER,
        lastMessageAt: at,
        createdAt: at,
        updatedAt: at,
      })
      .run();
    ids.push(id);
  }
  return ids;
}

describe("POST /api/organiser/weddings/:weddingId/enquiries", () => {
  it("is 403 read_only_role for a viewer co-host (weddingEditor gate)", async () => {
    const { app, db } = buildApp();
    db.insert(weddingHosts)
      .values({
        id: "whost_enq_viewer",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: "usr_viewer_enq",
        addedByOsnProfileId: BOOTSTRAP_OWNER,
        role: "viewer",
        createdAt: new Date(),
      })
      .run();
    const res = await req(app, enquiriesPath, {
      method: "POST",
      profileId: "usr_viewer_enq",
      body: JSON.stringify({
        directoryVendorId: DV_CLAIMED,
        category: "photography",
        message: "hi",
      }),
    });
    expect(res.status).toBe(403);
    expect((await res.json()) as { error: string }).toEqual({ error: "read_only_role" });
  });

  it("opens a thread and is idempotent on repeat (same id)", async () => {
    const { app } = buildApp();
    const first = await openClaimed(app);
    expect(first.status).toBe(201);
    expect(first.id).toMatch(/^enq_/);

    const second = await openClaimed(app);
    // Idempotent — same enquiry id, no second thread.
    expect(second.id).toBe(first.id);
  });

  it("returns 400 for a missing message", async () => {
    const { app } = buildApp();
    const res = await req(app, enquiriesPath, {
      method: "POST",
      profileId: BOOTSTRAP_OWNER,
      body: JSON.stringify({ directoryVendorId: DV_CLAIMED, category: "photography" }),
    });
    expect(res.status).toBe(400);
  });

  it("returns 503 when the zap client is disabled and the listing is claimed", async () => {
    const { app } = buildApp({ zap: null });
    const res = await req(app, enquiriesPath, {
      method: "POST",
      profileId: BOOTSTRAP_OWNER,
      body: JSON.stringify({
        directoryVendorId: DV_CLAIMED,
        category: "photography",
        message: "hi",
      }),
    });
    expect(res.status).toBe(503);
  });
});

describe("enquiry-new email links (host/path correctness)", () => {
  // The default createApp origins apply here (buildApp injects no override):
  //   organiserOrigin = https://host.cireweddings.com  (thread deep-link)
  //   vendorPortalOrigin = https://vendor.cireweddings.com (claim CTA)
  const ORGANISER_ORIGIN = "https://host.cireweddings.com";
  const VENDOR_PORTAL_ORIGIN = "https://vendor.cireweddings.com";

  it("unclaimed listing: claim CTA is a consumable vendor-portal /claim/?token= link", async () => {
    const { app, email } = buildApp();
    const res = await req(app, enquiriesPath, {
      method: "POST",
      profileId: BOOTSTRAP_OWNER,
      body: JSON.stringify({
        directoryVendorId: DV_UNCLAIMED,
        category: "florals",
        message: "hello unclaimed vendor",
      }),
    });
    expect(res.status).toBe(201);

    // The enquiry-new email to the unclaimed listing carries the claim CTA.
    const sent = email.recorded().find((e) => e.to === "unclaimed@vendor.test");
    expect(sent).toBeDefined();
    expect(sent!.template).toBe("enquiry-new");

    // CTA lives on the vendor portal origin and uses the canonical token flow —
    // consumable by POST /api/vendor/claims/:token/consume. Assert the exact
    // consumable shape and reject the old dead-link shape.
    const claimRe = new RegExp(
      `${VENDOR_PORTAL_ORIGIN.replace(/[.]/g, "\\.")}/claim/\\?token=[A-Za-z0-9_-]+`,
    );
    expect(sent!.text).toMatch(claimRe);
    expect(sent!.html).toMatch(claimRe);
    // NOT the guest invite origin, and NOT the hand-rolled ?listing= URL.
    expect(sent!.text).not.toContain("?listing=");
    expect(sent!.text).not.toContain("/vendor/claim?listing=");
    expect(sent!.text).not.toContain("localhost:4321");
    expect(sent!.text).not.toContain("invite.cireweddings.com");
  });

  it("listing with a claim awaiting an operator: no claim CTA, no new token, message buffered", async () => {
    const { app, db, email } = buildApp();
    db.update(directoryVendors)
      .set({ reviewOrgId: "org_pending", reviewProfileId: "usr_pending" })
      .where(eq(directoryVendors.id, DV_UNCLAIMED))
      .run();
    const res = await req(app, enquiriesPath, {
      method: "POST",
      profileId: BOOTSTRAP_OWNER,
      body: JSON.stringify({
        directoryVendorId: DV_UNCLAIMED,
        category: "florals",
        message: "hello pending vendor",
      }),
    });
    expect(res.status).toBe(201);
    const sent = email.recorded().find((e) => e.to === "unclaimed@vendor.test");
    expect(sent).toBeDefined();
    // No claim link in either form: `token=` appears in these emails only there.
    expect(sent!.text).not.toContain("token=");
    expect(sent!.html).not.toContain("token=");
    expect(
      db.select().from(vendorClaims).where(eq(vendorClaims.directoryVendorId, DV_UNCLAIMED)).all(),
    ).toHaveLength(0);
    const [enq] = db
      .select()
      .from(vendorEnquiries)
      .where(eq(vendorEnquiries.directoryVendorId, DV_UNCLAIMED))
      .all();
    expect(enq!.zapChatId).toBeNull();
    expect(enq!.pendingBody).toBe("hello pending vendor");
  });

  it("claimed listing: Reply link is a thread URL on the organiser origin", async () => {
    const { app, email } = buildApp();
    const opened = await openClaimed(app);
    expect(opened.status).toBe(201);

    const sent = email.recorded().find((e) => e.to === "claimed@vendor.test");
    expect(sent).toBeDefined();
    expect(sent!.template).toBe("enquiry-new");

    // The thread deep-link is an ORGANISER surface → host.cireweddings.com,
    // never the guest invite origin.
    const threadRe = new RegExp(
      `${ORGANISER_ORIGIN.replace(/[.]/g, "\\.")}/vendors/enquiries/${opened.id}`,
    );
    expect(sent!.text).toMatch(threadRe);
    expect(sent!.html).toMatch(threadRe);
    expect(sent!.text).not.toContain("localhost:4321");
    expect(sent!.text).not.toContain("invite.cireweddings.com");
  });
});

describe("POST /api/organiser/weddings/:weddingId/enquiries to a vendor without vendor_pro", () => {
  const COUPLE_EMAIL = "owner@couple.test";
  const withAddress: OsnOrganiserEmailLookup = async (ids) => ({
    answered: true,
    emails: new Map(ids.map((id) => [id, COUPLE_EMAIL])),
  });
  const noAddress: OsnOrganiserEmailLookup = async () => ({ answered: true, emails: new Map() });

  const gated = (lookup?: OsnOrganiserEmailLookup) =>
    buildApp({
      app: {
        billingBinding: fakeBillingBinding(vendorProAnswer(false)).binding,
        vendorBillingEnforced: true,
        ...(lookup ? { organiserEmailLookup: lookup } : {}),
      },
      // Its own budget: the default limiter is shared by every case in the file.
      enquiryLimiter: createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
    });

  /** Open an enquiry to the claimed listing; `shown` is what the composer says it showed, `absent` says nothing. */
  const open = (app: ReturnType<typeof buildApp>["app"], shown: boolean | "absent" = true) =>
    req(app, enquiriesPath, {
      method: "POST",
      profileId: BOOTSTRAP_OWNER,
      body: JSON.stringify({
        directoryVendorId: DV_CLAIMED,
        category: "photography",
        message: "Are you free on our date?",
        ...(shown === "absent" ? {} : { repliesByEmailShown: shown }),
      }),
    });

  it.each([
    ["sends no confirmation", "absent"],
    ["says the notice was not shown", false],
  ] as const)(
    "refuses an email enquiry, 409 replies_by_email, when the composer %s, and writes and sends nothing",
    async (_label, shown) => {
      const { app, db, email, fakeZap } = gated(withAddress);
      const refusedBefore = await counterValue(CIRE_METRICS.enquiryDisclosureRefused);
      let res: Response | undefined;
      const spans = await captureSpans(async () => {
        res = await open(app, shown);
      });
      expect(res!.status).toBe(409);
      expect(await res!.json()).toEqual({ error: "replies_by_email" });
      expect(spans.find((span) => span.name === "cire.enquiries.open")?.attributes.refused).toBe(
        "replies_by_email",
      );
      expect(db.select().from(vendorEnquiries).all()).toEqual([]);
      expect(
        db.select().from(vendors).where(eq(vendors.directoryVendorId, DV_CLAIMED)).all(),
      ).toEqual([]);
      expect(email.recorded()).toEqual([]);
      expect(fakeZap.messagesByChat.size).toBe(0);
      expect(await counterValue(CIRE_METRICS.enquiryDisclosureRefused)).toBe(refusedBefore + 1);
    },
  );

  it.each([["true"], [1], [null]] as const)(
    "refuses a confirmation that is not a boolean (%p) with 400, writing and sending nothing",
    async (shown) => {
      const { app, db, email } = gated(withAddress);
      const res = await req(app, enquiriesPath, {
        method: "POST",
        profileId: BOOTSTRAP_OWNER,
        body: JSON.stringify({
          directoryVendorId: DV_CLAIMED,
          category: "photography",
          message: "Are you free on our date?",
          repliesByEmailShown: shown,
        }),
      });
      expect(res.status).toBe(400);
      expect(db.select().from(vendorEnquiries).all()).toEqual([]);
      expect(email.recorded()).toEqual([]);
    },
  );

  it("answers a stored email enquiry opened again without the confirmation, sending nothing more", async () => {
    const { app, email } = gated(withAddress);
    const first = await open(app);
    expect(first.status).toBe(201);
    const { enquiry } = (await first.json()) as { enquiry: { id: string; routing: string } };
    expect(enquiry.routing).toBe("email");
    const again = await open(app, "absent");
    expect(again.status).toBe(201);
    expect(((await again.json()) as { enquiry: { id: string } }).enquiry.id).toBe(enquiry.id);
    expect(email.recorded()).toHaveLength(1);
  });

  it("sends the enquiry as an email replying to the couple, and answers it routed by email", async () => {
    const { app, db, email, fakeZap } = gated(withAddress);
    const res = await open(app);
    expect(res.status).toBe(201);
    expect((await res.json()) as unknown).toMatchObject({
      enquiry: { routing: "email", emailed: true, emailCarriesAddress: true, emailFailed: false },
    });
    expect(fakeZap.messagesByChat.size).toBe(0);
    expect(email.recorded().map((sent) => [sent.to, sent.replyTo])).toEqual([
      ["claimed@vendor.test", COUPLE_EMAIL],
    ]);
    // Sent: nothing is owed.
    expect(
      db
        .select()
        .from(vendorEnquiries)
        .all()
        .map((row) => row.emailDueAt),
    ).toEqual([null]);
  });

  // The statement that records the email as sent, guarded on this request's claim.
  const SENT_CLEAR = /^update "vendor_enquiries" set .*"emailed_at" = COALESCE/i;

  it("answers what the row holds when another writer moved it while its email was in flight", async () => {
    const { app, db } = gated(withAddress);
    beforeStatement(db, SENT_CLEAR, () => {
      // A re-open, once the claim ran out, made it a thread.
      db.update(vendorEnquiries).set({ routing: "thread", emailDueAt: null }).run();
    });
    const res = await open(app);
    expect(res.status).toBe(201);
    expect((await res.json()) as unknown).toMatchObject({
      enquiry: { routing: "thread", emailed: false },
    });
    expect(
      db
        .select()
        .from(vendorEnquiries)
        .all()
        .map((row) => row.emailedAt),
    ).toEqual([null]);
  });

  it("answers 404 when the enquiry was erased while its email was in flight", async () => {
    const { app, db } = gated(withAddress);
    beforeStatement(db, SENT_CLEAR, () => {
      db.delete(vendorEnquiries).run();
    });
    const res = await open(app);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "enquiry_not_found" });
  });

  it("lists an email the sweep gave up as failed", async () => {
    const { app, db } = buildApp({
      app: {
        billingBinding: fakeBillingBinding(vendorProAnswer(false)).binding,
        vendorBillingEnforced: true,
        organiserEmailLookup: withAddress,
        enquiryEmailLayer: Layer.succeed(EmailService, {
          send: () => Effect.fail(new EmailError({ reason: "api_unreachable" })),
        }),
      },
      // Its own budget: the default limiter is shared by every case in the file.
      enquiryLimiter: createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
    });
    expect((await open(app)).status).toBe(201);
    // The sweep's give-up, after the last refused try.
    db.update(vendorEnquiries).set({ emailDueAt: null, emailFailedAt: new Date() }).run();
    const list = await req(app, enquiriesPath, { profileId: BOOTSTRAP_OWNER });
    expect(list.status).toBe(200);
    expect((await list.json()) as unknown).toMatchObject({
      enquiries: [{ routing: "email", emailed: false, emailFailed: true }],
    });
  });

  it.each([
    ["refuses it", () => Effect.fail(new EmailError({ reason: "api_unreachable" }))],
    ["dies sending it", () => Effect.die(new Error("transport crashed"))],
  ] as const)(
    "answers 201 routed by email and keeps the email owed when the transport %s",
    async (_label, send) => {
      const { app, db } = buildApp({
        app: {
          billingBinding: fakeBillingBinding(vendorProAnswer(false)).binding,
          vendorBillingEnforced: true,
          organiserEmailLookup: withAddress,
          enquiryEmailLayer: Layer.succeed(EmailService, { send }),
        },
        // Its own budget: the default limiter is shared by every case in the file.
        enquiryLimiter: createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
      });
      const res = await open(app);
      expect(res.status).toBe(201);
      // Not sent yet: the couple's thread says it is still going out.
      expect((await res.json()) as unknown).toMatchObject({
        enquiry: { routing: "email", emailed: false },
      });
      const [row] = db.select().from(vendorEnquiries).all();
      expect(row).toMatchObject({ routing: "email", pendingBody: "Are you free on our date?" });
      expect(row!.emailDueAt).not.toBeNull();
    },
  );

  it("opens a thread, asking billing nothing, while VENDOR_BILLING_ENFORCED is unset", async () => {
    const billing = fakeBillingBinding(vendorProAnswer(false));
    const { app } = buildApp({
      app: { billingBinding: billing.binding, organiserEmailLookup: withAddress },
      // Its own budget: the default limiter is shared by every case in the file.
      enquiryLimiter: createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
    });
    const res = await open(app);
    expect(res.status).toBe(201);
    expect(((await res.json()) as { enquiry: { routing: string } }).enquiry.routing).toBe("thread");
    expect(billing.calls).toEqual([]);
  });

  it("answers 503 couple_email_unavailable when no address lookup is wired", async () => {
    const res = await open(gated().app);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "couple_email_unavailable" });
  });

  it("answers 409 couple_email_missing when the couple's account holds no address", async () => {
    const res = await open(gated(noAddress).app);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "couple_email_missing" });
  });

  it("answers 409 vendor_cannot_receive when the listing has no address", async () => {
    const { app, db } = gated(withAddress);
    db.update(directoryVendors)
      .set({ email: null })
      .where(eq(directoryVendors.id, DV_CLAIMED))
      .run();
    const res = await open(app);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "vendor_cannot_receive" });
  });
});

describe("POST /api/organiser/weddings/:weddingId/enquiries/:id/messages (reply)", () => {
  it("posts a reply into a provisioned thread → 201", async () => {
    const { app } = buildApp();
    const opened = await openClaimed(app);
    const res = await req(app, `${enquiriesPath}/${opened.id}/messages`, {
      method: "POST",
      profileId: BOOTSTRAP_OWNER,
      body: JSON.stringify({ message: "Following up!" }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { message: { body: string } };
    expect(body.message.body).toBe("Following up!");
  });

  it("returns 409 awaiting_vendor on an unprovisioned (unclaimed) enquiry", async () => {
    const { app } = buildApp();
    // Open against the UNCLAIMED listing — buffers, no zapChatId.
    const opened = await req(app, enquiriesPath, {
      method: "POST",
      profileId: BOOTSTRAP_OWNER,
      body: JSON.stringify({
        directoryVendorId: DV_UNCLAIMED,
        category: "florals",
        message: "buffered first message",
      }),
    });
    expect(opened.status).toBe(201);
    const id = ((await opened.json()) as { enquiry: { id: string } }).enquiry.id;

    const res = await req(app, `${enquiriesPath}/${id}/messages`, {
      method: "POST",
      profileId: BOOTSTRAP_OWNER,
      body: JSON.stringify({ message: "any second reply" }),
    });
    expect(res.status).toBe(409);
    expect((await res.json()) as { error: string }).toEqual({ error: "awaiting_vendor" });
  });
});

describe("GET /api/organiser/weddings/:weddingId/enquiries/:id/messages", () => {
  it("returns the buffered pending message for an unprovisioned enquiry", async () => {
    const { app } = buildApp();
    const opened = await req(app, enquiriesPath, {
      method: "POST",
      profileId: BOOTSTRAP_OWNER,
      body: JSON.stringify({
        directoryVendorId: DV_UNCLAIMED,
        category: "florals",
        message: "the buffered body",
      }),
    });
    const id = ((await opened.json()) as { enquiry: { id: string } }).enquiry.id;
    const res = await req(app, `${enquiriesPath}/${id}/messages`, { profileId: BOOTSTRAP_OWNER });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { messages: { body: string }[] };
    expect(body.messages).toHaveLength(1);
    expect(body.messages[0]!.body).toBe("the buffered body");
  });

  it("answers 503 vendor_chat_unavailable for a thread with a chat while no vendor chat is wired", async () => {
    const { app, db } = buildApp({ zap: null });
    const now = new Date();
    db.insert(vendors)
      .values({
        id: "ven_chat",
        weddingId: BOOTSTRAP_WEDDING_ID,
        directoryVendorId: DV_CLAIMED,
        name: "Claimed Photography",
        category: "photography",
        status: "researching",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(vendorEnquiries)
      .values({
        id: "enq_chat",
        weddingId: BOOTSTRAP_WEDDING_ID,
        directoryVendorId: DV_CLAIMED,
        vendorId: "ven_chat",
        zapChatId: "chat_provisioned",
        status: "open",
        createdBy: BOOTSTRAP_OWNER,
        lastMessageAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const res = await req(app, `${enquiriesPath}/enq_chat/messages`, {
      profileId: BOOTSTRAP_OWNER,
    });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "vendor_chat_unavailable" });
  });

  it("returns 404 for another wedding's enquiry (cross-tenant)", async () => {
    const { app, db } = buildApp();
    // Plant an enquiry under the OTHER wedding.
    const now = new Date();
    db.run(
      `INSERT INTO vendors (id, wedding_id, directory_vendor_id, name, category, status, sort_order, created_at, updated_at)
       VALUES ('ven_x', '${OTHER_WEDDING_ID}', '${DV_OTHER}', 'Other', 'photography', 'researching', 0, ${now.getTime()}, ${now.getTime()})`,
    );
    db.insert(vendorEnquiries)
      .values({
        id: "enq_x",
        weddingId: OTHER_WEDDING_ID,
        directoryVendorId: DV_OTHER,
        vendorId: "ven_x",
        zapChatId: "chat_x",
        pendingBody: null,
        status: "open",
        createdBy: OTHER_OWNER,
        quotedMinor: null,
        lastMessageAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // The bootstrap owner asks for it through THEIR wedding's route → 404.
    const res = await req(app, `${enquiriesPath}/enq_x/messages`, { profileId: BOOTSTRAP_OWNER });
    expect(res.status).toBe(404);
  });
});

describe("POST /api/organiser/weddings/:weddingId/enquiries/:id/add-to-budget", () => {
  it("creates a budget item from the quote → 201", async () => {
    const { app, db } = buildApp();
    const opened = await openClaimed(app);
    // Attach a quote to the enquiry so add-to-budget has an amount to carry.
    db.update(vendorEnquiries)
      .set({ quotedMinor: 250_000, status: "quoted" })
      .where(eq(vendorEnquiries.id, opened.id))
      .run();

    const res = await req(app, `${enquiriesPath}/${opened.id}/add-to-budget`, {
      method: "POST",
      profileId: BOOTSTRAP_OWNER,
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { budgetItemId: string };
    expect(body.budgetItemId).toMatch(/^bit_/);
  });

  it("returns 404 for another wedding's enquiry (cross-tenant)", async () => {
    const { app, db } = buildApp();
    const now = new Date();
    db.run(
      `INSERT INTO vendors (id, wedding_id, directory_vendor_id, name, category, status, sort_order, created_at, updated_at)
       VALUES ('ven_y', '${OTHER_WEDDING_ID}', '${DV_OTHER}', 'Other', 'photography', 'researching', 0, ${now.getTime()}, ${now.getTime()})`,
    );
    db.insert(vendorEnquiries)
      .values({
        id: "enq_y",
        weddingId: OTHER_WEDDING_ID,
        directoryVendorId: DV_OTHER,
        vendorId: "ven_y",
        zapChatId: "chat_y",
        pendingBody: null,
        status: "quoted",
        createdBy: OTHER_OWNER,
        quotedMinor: 100_000,
        lastMessageAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const res = await req(app, `${enquiriesPath}/enq_y/add-to-budget`, {
      method: "POST",
      profileId: BOOTSTRAP_OWNER,
    });
    expect(res.status).toBe(404);
  });
});

describe("POST /api/organiser/weddings/:weddingId/directory/:directoryVendorId/reach (what the composer tells the couple)", () => {
  const COUPLE_EMAIL = "owner@couple.test";
  const withAddress: OsnOrganiserEmailLookup = async (ids) => ({
    answered: true,
    emails: new Map(ids.map((id) => [id, COUPLE_EMAIL])),
  });
  const reachPath = (listingId: string, weddingId = BOOTSTRAP_WEDDING_ID) =>
    `/api/organiser/weddings/${weddingId}/directory/${listingId}/reach`;

  /** An app whose billing binding answers as `over` says, and records every call. */
  const withBilling = (
    over: Partial<BillingBinding>,
    {
      enforced = true,
      tier,
      limit = 100,
    }: { enforced?: boolean; tier?: Tier; limit?: number } = {},
  ) => {
    const billing = fakeBillingBinding(over);
    const built = buildApp({
      app: {
        billingBinding: billing.binding,
        vendorBillingEnforced: enforced,
        organiserEmailLookup: withAddress,
      },
      enquiryLimiter: createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
      enquiryReachLimiter: createRateLimiter({ maxRequests: limit, windowMs: 60_000 }),
      ...(tier ? { tier } : {}),
    });
    return { ...built, billing };
  };

  const reach = (
    app: ReturnType<typeof buildApp>["app"],
    listingId: string,
    init: RequestInit & { profileId?: string } = { profileId: BOOTSTRAP_OWNER },
  ) => req(app, reachPath(listingId), { method: "POST", ...init });

  const detail = async (app: ReturnType<typeof buildApp>["app"], listingId: string) => {
    const res = await reach(app, listingId);
    return { status: res.status, body: (await res.json()) as unknown };
  };

  // The notice and `open` must agree for every answer billing can give: the
  // notice shows exactly when the enquiry would go by email with the couple's
  // address on it.
  it.each([
    ["holds vendor_pro", vendorProAnswer(true), true, false, "thread", "subscribed"],
    ["does not hold vendor_pro", vendorProAnswer(false), true, true, "email", "free"],
    ["cannot be asked", {}, true, false, "thread", "unavailable"],
    ["is not asked: the gate is off", vendorProAnswer(false), false, false, "thread", "ungated"],
  ] as const)(
    "the vendor that %s: the notice shows only where open routes by email",
    async (_label, over, enforced, repliesByEmail, routing, gate) => {
      const { app } = withBilling(over, { enforced });
      let read: Awaited<ReturnType<typeof detail>> | undefined;
      const spans = await captureSpans(async () => {
        read = await detail(app, DV_CLAIMED);
      });
      expect(read).toEqual({
        status: 200,
        body: { listing: { id: DV_CLAIMED, repliesByEmail, canReceive: true } },
      });
      // The read's span says what the gate answered.
      expect(
        spans.find((span) => span.name === "cire.directory.enquiryRouting")?.attributes.gate,
      ).toBe(gate);
      const opened = await req(app, enquiriesPath, {
        method: "POST",
        profileId: BOOTSTRAP_OWNER,
        body: JSON.stringify({
          directoryVendorId: DV_CLAIMED,
          category: "photography",
          message: "Are you free on our date?",
          repliesByEmailShown: repliesByEmail,
        }),
      });
      expect(opened.status).toBe(201);
      expect(((await opened.json()) as { enquiry: { routing: string } }).enquiry.routing).toBe(
        routing,
      );
    },
  );

  it("answers 500, asking billing nothing, when the listing cannot be read", async () => {
    const { app, db, billing } = withBilling(vendorProAnswer(false));
    db.run("ALTER TABLE directory_vendors RENAME TO directory_vendors_gone");
    const read = await detail(app, DV_CLAIMED);
    expect(read).toEqual({ status: 500, body: { error: "Internal error" } });
    expect(billing.calls).toEqual([]);
  });

  it("asks billing nothing for a listing no organisation owns, or while the gate is off", async () => {
    const enforcedGate = withBilling(vendorProAnswer(false));
    expect(await detail(enforcedGate.app, DV_UNCLAIMED)).toEqual({
      status: 200,
      body: { listing: { id: DV_UNCLAIMED, repliesByEmail: false, canReceive: true } },
    });
    expect(enforcedGate.billing.calls).toEqual([]);
    const gateOff = withBilling(vendorProAnswer(false), { enforced: false });
    expect((await detail(gateOff.app, DV_CLAIMED)).status).toBe(200);
    expect(gateOff.billing.calls).toEqual([]);
  });

  it("answers 404 listing_not_found, asking billing nothing, for a missing or unlisted listing", async () => {
    const { app, db, billing } = withBilling(vendorProAnswer(false));
    db.update(directoryVendors)
      .set({ listed: "draft" })
      .where(eq(directoryVendors.id, DV_OTHER))
      .run();
    for (const listingId of ["dv_missing", DV_OTHER]) {
      expect(await detail(app, listingId)).toEqual({
        status: 404,
        body: { error: "listing_not_found" },
      });
    }
    expect(billing.calls).toEqual([]);
  });

  it("and the send refuses a new enquiry to a listing that is not live the same way, asking billing nothing and writing nothing", async () => {
    const { app, db, billing, email } = withBilling(vendorProAnswer(false));
    for (const listingId of [DV_CLAIMED, DV_UNCLAIMED]) {
      db.update(directoryVendors)
        .set({ listed: "draft" })
        .where(eq(directoryVendors.id, listingId))
        .run();
      const res = await req(app, enquiriesPath, {
        method: "POST",
        profileId: BOOTSTRAP_OWNER,
        body: JSON.stringify({
          directoryVendorId: listingId,
          category: "photography",
          message: "Are you free on our date?",
          repliesByEmailShown: true,
        }),
      });
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "enquiry_not_found" });
    }
    expect(billing.calls).toEqual([]);
    expect(db.select().from(vendorEnquiries).all()).toEqual([]);
    // No CRM row either.
    expect(
      db
        .select()
        .from(vendors)
        .all()
        .filter(
          (row) => row.directoryVendorId === DV_CLAIMED || row.directoryVendorId === DV_UNCLAIMED,
        ),
    ).toEqual([]);
    // No claim token for the unowned listing nobody may enquire with.
    expect(
      db.select().from(vendorClaims).where(eq(vendorClaims.directoryVendorId, DV_UNCLAIMED)).all(),
    ).toEqual([]);
    expect(email.recorded()).toEqual([]);
  });

  it("opens an enquiry stored while its listing was live again once the listing is hidden", async () => {
    const { app, db } = withBilling(vendorProAnswer(true));
    const first = await openClaimed(app);
    expect(first.status).toBe(201);
    db.update(directoryVendors)
      .set({ listed: "draft" })
      .where(eq(directoryVendors.id, DV_CLAIMED))
      .run();
    const again = await openClaimed(app);
    expect(again).toEqual(first);
  });

  it("says a vendor billing would route by email cannot receive while its listing has no address", async () => {
    const free = withBilling(vendorProAnswer(false));
    free.db
      .update(directoryVendors)
      .set({ email: null })
      .where(eq(directoryVendors.id, DV_CLAIMED))
      .run();
    expect(await detail(free.app, DV_CLAIMED)).toEqual({
      status: 200,
      body: { listing: { id: DV_CLAIMED, repliesByEmail: false, canReceive: false } },
    });
    // A subscriber takes enquiries in a thread, address or none.
    const subscribed = withBilling(vendorProAnswer(true));
    subscribed.db
      .update(directoryVendors)
      .set({ email: null })
      .where(eq(directoryVendors.id, DV_CLAIMED))
      .run();
    expect(await detail(subscribed.app, DV_CLAIMED)).toEqual({
      status: 200,
      body: { listing: { id: DV_CLAIMED, repliesByEmail: false, canReceive: true } },
    });
  });

  it("refuses below Crimson, a viewer, a stranger and a caller over the limiter, asking billing nothing", async () => {
    const gold = withBilling(vendorProAnswer(false), { tier: "gold" });
    expect((await detail(gold.app, DV_CLAIMED)).status).toBe(402);
    expect(gold.billing.calls).toEqual([]);

    const roles = withBilling(vendorProAnswer(false));
    roles.db
      .insert(weddingHosts)
      .values({
        id: "whost_detail_viewer",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: "usr_detail_viewer",
        addedByOsnProfileId: BOOTSTRAP_OWNER,
        role: "viewer",
        createdAt: new Date(),
      })
      .run();
    const viewer = await reach(roles.app, DV_CLAIMED, { profileId: "usr_detail_viewer" });
    expect(viewer.status).toBe(403);
    expect(await viewer.json()).toEqual({ error: "read_only_role" });
    const stranger = await reach(roles.app, DV_CLAIMED, { profileId: OTHER_OWNER });
    expect(stranger.status).toBe(403);
    expect(roles.billing.calls).toEqual([]);

    const limited = withBilling(vendorProAnswer(false), { limit: 1 });
    expect((await detail(limited.app, DV_CLAIMED)).status).toBe(200);
    const callsAfterFirst = limited.billing.calls.length;
    expect((await detail(limited.app, DV_CLAIMED)).status).toBe(429);
    expect(limited.billing.calls).toHaveLength(callsAfterFirst);
  });

  it.each([
    ["no credential", {}],
    ["a bearer that is not a token", { Authorization: "Bearer not-a-token" }],
    ["a cookie naming no live session", { cookie: "cire_org_session=not-a-live-session-token" }],
  ] as const)("answers 401 to %s, asking billing nothing", async (_label, headers) => {
    const { app, billing } = withBilling(vendorProAnswer(false));
    const res = await reach(app, DV_CLAIMED, { headers });
    expect(res.status).toBe(401);
    expect(billing.calls).toEqual([]);
  });

  it("answers an editor signed in with the portal's session cookie", async () => {
    const { app, db } = withBilling(vendorProAnswer(false));
    const token = await seedOrganiserSession(db, BOOTSTRAP_OWNER);
    const res = await reach(app, DV_CLAIMED, { headers: { cookie: `cire_org_session=${token}` } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      listing: { id: DV_CLAIMED, repliesByEmail: true, canReceive: true },
    });
  });

  it("refuses a request another site's page makes with the editor's cookie, asking billing nothing", async () => {
    const { app, db, billing } = withBilling(vendorProAnswer(false));
    const token = await seedOrganiserSession(db, BOOTSTRAP_OWNER);
    const res = await reach(app, DV_CLAIMED, {
      headers: { cookie: `cire_org_session=${token}`, origin: "https://elsewhere.example" },
    });
    expect(res.status).toBe(403);
    expect(billing.calls).toEqual([]);
  });

  it("keeps its budget apart from the enquiry writes', both ways", async () => {
    const send = async (app: ReturnType<typeof buildApp>["app"]) =>
      (
        await req(app, enquiriesPath, {
          method: "POST",
          profileId: BOOTSTRAP_OWNER,
          body: JSON.stringify({
            directoryVendorId: DV_CLAIMED,
            category: "photography",
            message: "Are you free on our date?",
          }),
        })
      ).status;
    // The composer's reads used up: sending still goes ahead.
    const readsSpent = buildApp({
      app: {
        billingBinding: fakeBillingBinding(vendorProAnswer(true)).binding,
        vendorBillingEnforced: true,
      },
      enquiryLimiter: createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
      enquiryReachLimiter: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
    });
    expect((await detail(readsSpent.app, DV_CLAIMED)).status).toBe(200);
    expect((await detail(readsSpent.app, DV_CLAIMED)).status).toBe(429);
    expect(await send(readsSpent.app)).toBe(201);

    // The writes used up: the composer still reads the listing.
    const writesSpent = buildApp({
      app: {
        billingBinding: fakeBillingBinding(vendorProAnswer(true)).binding,
        vendorBillingEnforced: true,
      },
      enquiryLimiter: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
      enquiryReachLimiter: createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
    });
    expect(await send(writesSpent.app)).toBe(201);
    expect(await send(writesSpent.app)).toBe(429);
    expect((await detail(writesSpent.app, DV_CLAIMED)).status).toBe(200);
  });
});

describe("POST enquiries is rate-limited per user", () => {
  it("429s once the per-user open limit is exceeded (limiter maxRequests=1)", async () => {
    const { app } = buildApp({
      enquiryLimiter: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
    });
    const first = await req(app, enquiriesPath, {
      method: "POST",
      profileId: BOOTSTRAP_OWNER,
      body: JSON.stringify({
        directoryVendorId: DV_CLAIMED,
        category: "photography",
        message: "one",
      }),
    });
    expect(first.status).toBe(201);
    const second = await req(app, enquiriesPath, {
      method: "POST",
      profileId: BOOTSTRAP_OWNER,
      body: JSON.stringify({
        directoryVendorId: DV_UNCLAIMED,
        category: "florals",
        message: "two",
      }),
    });
    expect(second.status).toBe(429);
  });
});

describe("Crimson tier gate", () => {
  // Enquiries belong to the vendors module, so a wedding below Crimson gets the
  // same 402 its sibling vendor and directory routes give — Gold included. The
  // portal never shows these routes to such a wedding; this is the answer to a
  // direct API call. The gate runs before the handler, so any enquiry id will
  // do.
  const paymentRequired = { error: "payment_required", tier: "crimson" };
  const threadPath = `${enquiriesPath}/enq_any/messages`;

  it("GET /enquiries → 402 for the owner of a Gold wedding", async () => {
    const { app } = buildApp({ tier: "gold" });
    const res = await req(app, enquiriesPath, { profileId: BOOTSTRAP_OWNER });
    expect(res.status).toBe(402);
    expect(await jsonBody(res)).toEqual(paymentRequired);
  });

  it("GET /enquiries/:id/messages → 402 for the owner of a Gold wedding", async () => {
    const { app } = buildApp({ tier: "gold" });
    const res = await req(app, threadPath, { profileId: BOOTSTRAP_OWNER });
    expect(res.status).toBe(402);
    expect(await jsonBody(res)).toEqual(paymentRequired);
  });

  it("POST /enquiries → 402, and sends no vendor email and opens no chat", async () => {
    const { app, email, fakeZap } = buildApp({ tier: "gold" });
    const res = await req(app, enquiriesPath, {
      method: "POST",
      profileId: BOOTSTRAP_OWNER,
      body: JSON.stringify({
        directoryVendorId: DV_CLAIMED,
        category: "photography",
        message: "Are you free on our date?",
      }),
    });
    expect(res.status).toBe(402);
    expect(await jsonBody(res)).toEqual(paymentRequired);
    expect(email.recorded()).toHaveLength(0);
    expect(fakeZap.messagesByChat.size).toBe(0);
  });

  it("POST /enquiries/:id/messages → 402 for the owner of a Gold wedding", async () => {
    const { app } = buildApp({ tier: "gold" });
    const res = await req(app, threadPath, {
      method: "POST",
      profileId: BOOTSTRAP_OWNER,
      body: JSON.stringify({ message: "Following up" }),
    });
    expect(res.status).toBe(402);
    expect(await jsonBody(res)).toEqual(paymentRequired);
  });

  it("POST /enquiries/:id/add-to-budget → 402 for the owner of a Gold wedding", async () => {
    const { app } = buildApp({ tier: "gold" });
    const res = await req(app, `${enquiriesPath}/enq_any/add-to-budget`, {
      method: "POST",
      profileId: BOOTSTRAP_OWNER,
    });
    expect(res.status).toBe(402);
    expect(await jsonBody(res)).toEqual(paymentRequired);
  });

  it("the role gate answers first: a viewer on a write route gets 403, not 402", async () => {
    const { app, db } = buildApp({ tier: "gold" });
    db.insert(weddingHosts)
      .values({
        id: "whost_enq_viewer_unentitled",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: "usr_viewer_unentitled",
        addedByOsnProfileId: BOOTSTRAP_OWNER,
        role: "viewer",
        createdAt: new Date(),
      })
      .run();
    const res = await req(app, enquiriesPath, {
      method: "POST",
      profileId: "usr_viewer_unentitled",
      body: JSON.stringify({
        directoryVendorId: DV_CLAIMED,
        category: "photography",
        message: "hi",
      }),
    });
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "read_only_role" });
  });

  it("the role gate answers first on reads too: a stranger gets 403, not 402", async () => {
    // A 402 here would tell a stranger which weddings have paid for vendors.
    const { app } = buildApp({ tier: "gold" });
    const res = await req(app, enquiriesPath, { profileId: OTHER_OWNER });
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "forbidden" });
  });

  it("authentication answers first: no token is 401, not 402", async () => {
    const { app } = buildApp({ tier: "gold" });
    const res = await req(app, enquiriesPath);
    expect(res.status).toBe(401);
  });

  it("the limiter sits after the gate, so a wedding below Crimson never spends its budget", async () => {
    const { app } = buildApp({
      tier: "gold",
      enquiryLimiter: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
    });
    const open = () =>
      req(app, enquiriesPath, {
        method: "POST",
        profileId: BOOTSTRAP_OWNER,
        body: JSON.stringify({
          directoryVendorId: DV_CLAIMED,
          category: "photography",
          message: "hi",
        }),
      });
    expect((await open()).status).toBe(402);
    // With the limiter ahead of the gate this second call would be a 429.
    expect((await open()).status).toBe(402);
  });
});

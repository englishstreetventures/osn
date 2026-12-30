import { afterEach, beforeAll, describe, expect, it, setSystemTime } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  budgetItems,
  directoryVendorCategories,
  directoryVendors,
  events,
  families,
  guests,
  vendorClaims,
  vendorEnquiries,
  vendorEnquirySends,
  vendors,
  weddingHosts,
} from "@cire/db";
import { EmailError, EmailService, makeLogEmailLive } from "@shared/email";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { and, eq, sql } from "drizzle-orm";
import { Effect, Layer } from "effect";

import { type AppOptions, createApp } from "../../src/app";
import type { Db } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import { ENQUIRY_PAGE_MAX } from "../../src/lib/enquiry-page";
import { SERVICE_CATEGORY_KEYS } from "../../src/lib/service-categories";
import { CIRE_METRICS } from "../../src/metrics";
import { DELETED_PROFILE } from "../../src/services/account-erasure";
import type { BillingBinding } from "../../src/services/billing";
import type {
  OsnOrganiserEmailLookup,
  OsnProfileDisplayResolver,
} from "../../src/services/osn-bridge";
import type { Tier } from "../../src/services/tiers";
import type { ZapChatClient } from "../../src/services/zap-bridge";
import { appRequest, beforeStatement, jsonBody, setTier } from "../test-helpers";
import { fakeBillingBinding, vendorProAnswer } from "../test-helpers/billing-binding";
import { captureLogs } from "../test-helpers/capture-logs";
import { captureSpans } from "../test-helpers/capture-spans";
import { BAD_KEYS, fakeZapChats } from "../test-helpers/fake-zap";
import { counterValue } from "../test-helpers/metrics-harness";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { everyoneHasAProfile } from "../test-helpers/profiles";
import { insertWedding } from "../test-helpers/wedding";

const BOOTSTRAP_OWNER = "usr_dev_bootstrap_owner";
const OTHER_WEDDING_ID = "wed_other";
const OTHER_OWNER = "usr_bob";

const DV_CLAIMED = "dv_claimed";
const DV_UNCLAIMED = "dv_unclaimed";
const DV_OTHER = "dv_other";
const VENDOR_PROFILE = "usr_vendor_claimer";

let auth: OsnTestAuth;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

function seedOtherWedding(db: Db) {
  const now = Temporal.Now.instant();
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

function seedListings(db: Db) {
  const now = Temporal.Now.instant();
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
  app?: Partial<AppOptions>;
  zap?: ZapChatClient | null;
  enquiryLimiter?: ReturnType<typeof createRateLimiter>;
  enquiryReachLimiter?: ReturnType<typeof createRateLimiter>;
  tier?: Tier;
}

function buildApp(opts: BuildOpts = {}) {
  const db = createDb(":memory:");
  seedDb(db);
  seedOtherWedding(db);
  seedListings(db);
  setTier(db, BOOTSTRAP_WEDDING_ID, opts.tier ?? "crimson");
  const email = makeLogEmailLive();
  const fake = fakeZapChats();
  const zap = opts.zap === undefined ? fake.client : opts.zap;
  const app = createApp(db, {
    osnTestKey: auth.key,
    enquiryZapClient: zap,
    enquiryEmailLayer: email.layer,
    enquiryLimiter:
      opts.enquiryLimiter ?? createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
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
    const opened = await openClaimed(app);
    expect(opened.status).toBe(201);

    const now = Temporal.Now.instant();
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
    db.run(
      `INSERT INTO vendors (id, wedding_id, directory_vendor_id, name, category, status, sort_order, created_at, updated_at)
       VALUES ('ven_foreign', '${OTHER_WEDDING_ID}', 'dv_foreign', 'Foreign', 'florals', 'researching', 0, ${now.epochMilliseconds}, ${now.epochMilliseconds})`,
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

function seedInboxRows(db: Db, count: number): string[] {
  const ids: string[] = [];
  for (let n = 0; n < count; n++) {
    const id = `enq_page_${String(n).padStart(3, "0")}`;
    const at = Temporal.Instant.fromEpochMilliseconds((1_784_000_000 + n) * 1000);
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
        createdAt: Temporal.Now.instant(),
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

  describe("an enquiry's category is one of the service categories", () => {
    const openUnder = async (app: ReturnType<typeof buildApp>["app"], category: unknown) =>
      req(app, enquiriesPath, {
        method: "POST",
        profileId: BOOTSTRAP_OWNER,
        body: JSON.stringify({ directoryVendorId: DV_CLAIMED, category, message: "Hello" }),
      });

    it.each(["florist", "Florals", " florals", "", 7, null])(
      "answers 400 for %j, writing and sending nothing",
      async (category) => {
        const { app, db, email, fakeZap } = buildApp();
        const res = await openUnder(app, category);
        expect(res.status).toBe(400);
        expect(await jsonBody(res)).toEqual({ error: "Missing or invalid fields" });
        for (const table of [vendors, vendorClaims, vendorEnquiries, vendorEnquirySends]) {
          expect(db.select().from(table).all()).toEqual([]);
        }
        expect(email.recorded()).toEqual([]);
        expect(fakeZap.calls).toEqual([]);
      },
    );

    it.each(SERVICE_CATEGORY_KEYS)(
      "takes %s, whatever the listing's own are, and files the vendor under it",
      async (category) => {
        const { app, db } = buildApp();
        db.insert(directoryVendorCategories)
          .values({ directoryVendorId: DV_CLAIMED, category: "photography" })
          .run();
        expect((await openUnder(app, category)).status).toBe(201);
        expect(db.select({ category: vendors.category }).from(vendors).all()).toEqual([
          { category },
        ]);
      },
    );
  });

  it.each([DV_CLAIMED, DV_UNCLAIMED])(
    "returns 400 for a message past 8,000 characters to %s, writing and sending nothing, and takes one at the limit",
    async (directoryVendorId) => {
      const { app, db, email, fakeZap } = buildApp();
      const open = (length: number) =>
        req(app, enquiriesPath, {
          method: "POST",
          profileId: BOOTSTRAP_OWNER,
          body: JSON.stringify({
            directoryVendorId,
            category: "photography",
            message: "a".repeat(length),
          }),
        });
      const crm = db.select().from(vendors).all();
      const refused = await open(8_001);
      expect(refused.status).toBe(400);
      expect(await refused.json()).toEqual({ error: "Missing or invalid fields" });
      expect(db.select().from(vendorEnquiries).all()).toEqual([]);
      expect(db.select().from(vendors).all()).toEqual(crm);
      expect(db.select().from(vendorClaims).all()).toEqual([]);
      expect(fakeZap.calls).toEqual([]);
      expect(email.recorded()).toEqual([]);

      expect((await open(8_000)).status).toBe(201);
    },
  );

  it.each([
    ["takes", () => Effect.void, true],
    ["refuses", () => Effect.fail(new EmailError({ reason: "api_unreachable" })), false],
  ] as const)(
    "says in its answer and in the inbox whether a listing nobody owns was emailed, when the mail service %s it",
    async (_, send, emailedUnclaimed) => {
      const { app } = buildApp({
        app: { enquiryEmailLayer: Layer.succeed(EmailService, { send }) },
      });
      let res: Response | undefined;
      await captureLogs(async () => {
        res = await req(app, enquiriesPath, {
          method: "POST",
          profileId: BOOTSTRAP_OWNER,
          body: JSON.stringify({
            directoryVendorId: DV_UNCLAIMED,
            category: "florals",
            message: "Are you free on our date?",
          }),
        });
      });
      expect(res!.status).toBe(201);
      expect((await res!.json()) as unknown).toMatchObject({ enquiry: { emailedUnclaimed } });
      const inbox = await req(app, enquiriesPath, { profileId: BOOTSTRAP_OWNER });
      expect((await inbox.json()) as unknown).toMatchObject({ enquiries: [{ emailedUnclaimed }] });
    },
  );

  it("keeps the enquiry and answers 201 with no vendor chat wired, emailing nobody yet", async () => {
    const { app, db, email } = buildApp({ zap: null });
    let opened: Awaited<ReturnType<typeof openClaimed>> | undefined;
    await captureLogs(async () => {
      opened = await openClaimed(app);
    });
    expect(opened!.status).toBe(201);
    expect(
      db
        .select()
        .from(vendorEnquiries)
        .all()
        .map((row) => [row.id, row.zapChatId, row.pendingBody]),
    ).toEqual([[opened!.id, null, "Are you free on our date?"]]);
    expect(email.recorded()).toEqual([]);
  });
});

describe("enquiry-new email links (host/path correctness)", () => {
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

    const sent = email.recorded().find((e) => e.to === "unclaimed@vendor.test");
    expect(sent).toBeDefined();
    expect(sent!.template).toBe("enquiry-new");

    const claimRe = new RegExp(
      `${VENDOR_PORTAL_ORIGIN.replace(/[.]/g, "\\.")}/claim/\\?token=[A-Za-z0-9_-]+`,
    );
    expect(sent!.text).toMatch(claimRe);
    expect(sent!.html).toMatch(claimRe);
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

  it("owned listing: Reply link is the vendor portal's enquiries", async () => {
    const { app, email } = buildApp();
    const opened = await openClaimed(app);
    expect(opened.status).toBe(201);

    const sent = email.recorded().find((e) => e.to === "claimed@vendor.test");
    expect(sent).toBeDefined();
    expect(sent!.template).toBe("enquiry-new");
    expect(sent!.text.split("\n")).toContain(`${VENDOR_PORTAL_ORIGIN}/#/enquiries`);
    expect(sent!.html).toContain(`href="${VENDOR_PORTAL_ORIGIN}/#/enquiries"`);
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
      enquiryLimiter: createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
    });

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
    expect(
      db
        .select()
        .from(vendorEnquiries)
        .all()
        .map((row) => row.emailDueAt),
    ).toEqual([null]);
  });

  const SENT_CLEAR = /^update "vendor_enquiries" set .*"emailed_at" = COALESCE/i;

  it("answers what the row holds when another writer moved it while its email was in flight", async () => {
    const { app, db } = gated(withAddress);
    beforeStatement(db, SENT_CLEAR, () => {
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
      enquiryLimiter: createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
    });
    expect((await open(app)).status).toBe(201);
    db.update(vendorEnquiries)
      .set({ emailDueAt: null, emailFailedAt: Temporal.Now.instant() })
      .run();
    const list = await req(app, enquiriesPath, { profileId: BOOTSTRAP_OWNER });
    expect(list.status).toBe(200);
    expect((await list.json()) as unknown).toMatchObject({
      enquiries: [{ routing: "email", emailed: false, emailFailed: true }],
    });
  });

  const failing = (error: ConstructorParameters<typeof EmailError>[0]) => () =>
    Effect.fail(new EmailError(error));

  it.each([
    ["cannot be reached", failing({ reason: "api_unreachable" }), true],
    ["cannot be reached, with a status", failing({ reason: "api_unreachable", status: 422 }), true],
    ["fails with a 500", failing({ reason: "dispatch_failed", status: 500 }), true],
    ["fails with a 503", failing({ reason: "dispatch_failed", status: 503 }), true],
    ["fails with no status", failing({ reason: "dispatch_failed" }), true],
    ["dies sending it", () => Effect.die(new Error("transport crashed")), true],
    ["refuses it with a 499", failing({ reason: "dispatch_failed", status: 499 }), false],
    ["refuses it with a 422", failing({ reason: "dispatch_failed", status: 422 }), false],
    ["cannot render it", failing({ reason: "render_failed" }), false],
    ["is over its rate limit", failing({ reason: "rate_limited" }), false],
  ] as const)(
    "answers 201 routed by email and keeps the email owed when the transport %s",
    async (_label, send, holds) => {
      const { app, db } = buildApp({
        app: {
          billingBinding: fakeBillingBinding(vendorProAnswer(false)).binding,
          vendorBillingEnforced: true,
          organiserEmailLookup: withAddress,
          enquiryEmailLayer: Layer.succeed(EmailService, { send }),
        },
        enquiryLimiter: createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
      });
      const res = await open(app);
      expect(res.status).toBe(201);
      expect((await res.json()) as unknown).toMatchObject({
        enquiry: { routing: "email", emailed: false },
      });
      const [row] = db.select().from(vendorEnquiries).all();
      expect(row).toMatchObject({ routing: "email", pendingBody: "Are you free on our date?" });
      expect(row!.emailDueAt).not.toBeNull();
      expect(db.select().from(vendorEnquirySends).all()).toEqual([
        {
          weddingId: BOOTSTRAP_WEDDING_ID,
          directoryVendorId: DV_CLAIMED,
          openedAt: row!.createdAt,
          emailAt: holds ? row!.createdAt : null,
        },
      ]);
    },
  );

  it("opens a thread, asking billing nothing, while VENDOR_BILLING_ENFORCED is unset", async () => {
    const billing = fakeBillingBinding(vendorProAnswer(false));
    const { app } = buildApp({
      app: { billingBinding: billing.binding, organiserEmailLookup: withAddress },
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
  afterEach(() => {
    setSystemTime();
  });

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

  it("answers with the enquiry as the inbox now lists it, at the server's time", async () => {
    const { app, db } = buildApp();
    const { id } = await openClaimed(app);
    const lastYear = Temporal.Now.instant().subtract({ hours: 24 * 365 });
    db.update(vendorEnquiries)
      .set({ lastMessageAt: lastYear, updatedAt: lastYear })
      .where(eq(vendorEnquiries.id, id))
      .run();
    const began = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000) * 1000;
    const res = await req(app, `${enquiriesPath}/${id}/messages`, {
      method: "POST",
      profileId: BOOTSTRAP_OWNER,
      body: JSON.stringify({ message: "Following up!" }),
    });
    expect(res.status).toBe(201);
    const { enquiry } = (await res.json()) as { enquiry: { lastMessageAt: number } };
    expect(enquiry.lastMessageAt).toBeGreaterThanOrEqual(began);
    const inbox = (await (
      await req(app, enquiriesPath, { profileId: BOOTSTRAP_OWNER })
    ).json()) as { enquiries: { id: string; vendorName: string; category: string }[] };
    const {
      vendorName: _name,
      category: _category,
      ...listed
    } = inbox.enquiries.find((row) => row.id === id)!;
    expect(enquiry as unknown).toEqual(listed);
  });

  it("answers with a closed enquiry, as the inbox lists it, when the vendor deletes its listing while the reply is on its way", async () => {
    const { app, db, fakeZap } = buildApp();
    const { id } = await openClaimed(app);
    const { sendC2bMessage } = fakeZap.client;
    fakeZap.client.sendC2bMessage = async (chatId, input) => {
      db.update(vendorEnquiries).set({ status: "closed" }).where(eq(vendorEnquiries.id, id)).run();
      return sendC2bMessage(chatId, input);
    };
    const reply = () =>
      req(app, `${enquiriesPath}/${id}/messages`, {
        method: "POST",
        profileId: BOOTSTRAP_OWNER,
        body: JSON.stringify({ message: "Following up!" }),
      });
    const res = await reply();
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      message: { body: "Following up!" },
      enquiry: { id, status: "closed", closedAfter: "conversation" },
    });
    const posted = fakeZap.posted.length;
    const again = await reply();
    expect([again.status, await again.json()]).toEqual([409, { error: "listing_gone" }]);
    expect(fakeZap.posted).toHaveLength(posted);
  });

  it("is 404 when a co-host deletes the enquiry while the reply is on its way", async () => {
    const { app, db, fakeZap } = buildApp();
    const { id } = await openClaimed(app);
    const { sendC2bMessage } = fakeZap.client;
    fakeZap.client.sendC2bMessage = async (chatId, input) => {
      db.delete(vendorEnquiries).where(eq(vendorEnquiries.id, id)).run();
      return sendC2bMessage(chatId, input);
    };
    const res = await req(app, `${enquiriesPath}/${id}/messages`, {
      method: "POST",
      profileId: BOOTSTRAP_OWNER,
      body: JSON.stringify({ message: "Following up!" }),
    });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "enquiry_not_found" });
    expect(fakeZap.posted.at(-1)).toMatchObject({ body: "Following up!" });
  });

  it("is 400 for a message past 8,000 characters, sending and storing nothing, and takes one at the limit", async () => {
    const { app, db, fakeZap } = buildApp();
    const { id } = await openClaimed(app);
    const reply = (length: number) =>
      req(app, `${enquiriesPath}/${id}/messages`, {
        method: "POST",
        profileId: BOOTSTRAP_OWNER,
        body: JSON.stringify({ message: "a".repeat(length) }),
      });
    const before = db.select().from(vendorEnquiries).all();
    const sent = fakeZap.calls.length;
    expect((await reply(8_001)).status).toBe(400);
    expect(fakeZap.calls).toHaveLength(sent);
    expect(db.select().from(vendorEnquiries).all()).toEqual(before);
    expect((await reply(8_000)).status).toBe(201);
  });

  it("is 413 for a body past 64 KB, as opening an enquiry is, sending and storing nothing", async () => {
    const { app, db, fakeZap } = buildApp();
    const { id } = await openClaimed(app);
    const before = db.select().from(vendorEnquiries).all();
    const sent = fakeZap.calls.length;
    const padding = "a".repeat(65_536);
    for (const [path, body] of [
      [`${enquiriesPath}/${id}/messages`, { message: "Hello" }],
      [enquiriesPath, { directoryVendorId: DV_OTHER, category: "photography", message: "Hello" }],
      [`${weddingPath}/directory/${DV_CLAIMED}/reach`, { for: "thread" }],
    ] as const) {
      // eslint-disable-next-line no-await-in-loop
      const res = await req(app, path, {
        method: "POST",
        profileId: BOOTSTRAP_OWNER,
        body: JSON.stringify({ ...body, padding }),
      });
      expect(res.status).toBe(413);
      // eslint-disable-next-line no-await-in-loop
      expect(await jsonBody(res)).toEqual({ error: "Payload too large" });
    }
    expect(fakeZap.calls).toHaveLength(sent);
    expect(db.select().from(vendorEnquiries).all()).toEqual(before);
  });

  const VIEWER = "usr_viewer_reply";
  it.each<{ caller: string; as: RequestInit & { profileId?: string }; answer: unknown }>([
    {
      caller: "a viewer of the wedding",
      as: { profileId: VIEWER },
      answer: [403, { error: "read_only_role" }],
    },
    {
      caller: "the owner of another wedding",
      as: { profileId: OTHER_OWNER },
      answer: [403, { error: "forbidden" }],
    },
    { caller: "someone signed out", as: {}, answer: [401, { error: "unauthorised" }] },
    {
      caller: "a session that is not live",
      as: { headers: { cookie: `cire_org_session=${"0".repeat(64)}` } },
      answer: [401, { error: "unauthorised" }],
    },
  ])("refuses $caller, asking Zap nothing and changing no row", async ({ as, answer }) => {
    const { app, db, fakeZap } = buildApp();
    const { id } = await openClaimed(app);
    db.insert(weddingHosts)
      .values({
        id: "whost_reply_viewer",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: VIEWER,
        addedByOsnProfileId: BOOTSTRAP_OWNER,
        role: "viewer",
        createdAt: Temporal.Now.instant(),
      })
      .run();
    const before = db.select().from(vendorEnquiries).all();
    const asked = fakeZap.calls.length;
    const reply = (caller: RequestInit & { profileId?: string }) =>
      req(app, `${enquiriesPath}/${id}/messages`, {
        ...caller,
        method: "POST",
        body: JSON.stringify({ message: "Not from the couple" }),
      });
    const refused = await reply(as);
    expect([refused.status, await refused.json()]).toEqual(answer as [number, unknown]);
    expect(fakeZap.calls).toHaveLength(asked);
    expect(db.select().from(vendorEnquiries).all()).toEqual(before);

    const token = await seedOrganiserSession(db, BOOTSTRAP_OWNER);
    const live = { headers: { cookie: `cire_org_session=${token}` } };
    expect((await reply(live)).status).toBe(201);
  });

  it("is 404 for an enquiry of another wedding, asking Zap nothing and changing no row", async () => {
    const { app, db, fakeZap } = buildApp();
    const { id } = await openClaimed(app);
    setTier(db, OTHER_WEDDING_ID, "crimson");
    const before = db.select().from(vendorEnquiries).all();
    const asked = fakeZap.calls.length;
    const res = await req(
      app,
      `/api/organiser/weddings/${OTHER_WEDDING_ID}/enquiries/${id}/messages`,
      {
        method: "POST",
        profileId: OTHER_OWNER,
        body: JSON.stringify({ message: "Not from the couple" }),
      },
    );
    expect(res.status).toBe(404);
    expect(await jsonBody(res)).toEqual({ error: "enquiry_not_found" });
    expect(fakeZap.calls).toHaveLength(asked);
    expect(db.select().from(vendorEnquiries).all()).toEqual(before);
  });

  it("under one key twice is one message, and is 400 for a key that is no key", async () => {
    setSystemTime(Temporal.Now.instant().epochMilliseconds);
    const { app, fakeZap } = buildApp({
      enquiryLimiter: createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
    });
    const { id } = await openClaimed(app);
    const reply = async (key: unknown) => {
      const res = await req(app, `${enquiriesPath}/${id}/messages`, {
        method: "POST",
        profileId: BOOTSTRAP_OWNER,
        body: JSON.stringify({ message: "Following up!", key }),
      });
      return [res.status, await res.json()];
    };
    const first = await reply("draft_1");
    expect(first[0]).toBe(201);
    expect(await reply("draft_1")).toEqual(first);
    expect(fakeZap.posted.map((m) => m.body)).toEqual([expect.any(String), "Following up!"]);

    for (const key of BAD_KEYS) {
      // eslint-disable-next-line no-await-in-loop
      expect(await reply(key)).toEqual([400, { error: "Missing or invalid fields" }]);
    }
    expect(fakeZap.posted).toHaveLength(2);
  });

  it("is sent from the couple's side whatever side its body names", async () => {
    const { app, fakeZap } = buildApp();
    const { id } = await openClaimed(app);
    for (const side of ["vendor", "business"]) {
      // eslint-disable-next-line no-await-in-loop
      const res = await req(app, `${enquiriesPath}/${id}/messages`, {
        method: "POST",
        profileId: BOOTSTRAP_OWNER,
        body: JSON.stringify({ message: "Following up!", side }),
      });
      expect(res.status).toBe(201);
    }
    expect(fakeZap.posted.map((m) => m.side)).toEqual(["consumer", "consumer", "consumer"]);
  });

  it("returns 409 awaiting_vendor on an unprovisioned (unclaimed) enquiry", async () => {
    const { app } = buildApp();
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
    const began = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000) * 1000;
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
    const body = (await res.json()) as { messages: { body: string; createdAt: number }[] };
    expect(body.messages).toHaveLength(1);
    expect(body.messages[0]!.body).toBe("the buffered body");
    expect(body.messages[0]!.createdAt).toBeGreaterThanOrEqual(began);
    expect(body.messages[0]!.createdAt).toBeLessThanOrEqual(
      Temporal.Now.instant().epochMilliseconds,
    );
  });

  it("answers 503 vendor_chat_unavailable for a thread with a chat while no vendor chat is wired", async () => {
    const { app, db } = buildApp({ zap: null });
    const now = Temporal.Now.instant();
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

  it("answers 503 vendor_chat_unavailable when Zap cannot read the thread", async () => {
    const fake = fakeZapChats();
    const { app } = buildApp({
      zap: {
        ...fake.client,
        listC2bMessages: () => Promise.reject(new Error("zap-api GET returned 503")),
      },
    });
    const { id } = await openClaimed(app);
    let res: Response | undefined;
    await captureLogs(async () => {
      res = await req(app, `${enquiriesPath}/${id}/messages`, { profileId: BOOTSTRAP_OWNER });
    });
    expect(res!.status).toBe(503);
    expect(await res!.json()).toEqual({ error: "vendor_chat_unavailable" });
  });

  it("returns 404 for another wedding's enquiry (cross-tenant)", async () => {
    const { app, db } = buildApp();
    const now = Temporal.Now.instant();
    db.run(
      `INSERT INTO vendors (id, wedding_id, directory_vendor_id, name, category, status, sort_order, created_at, updated_at)
       VALUES ('ven_x', '${OTHER_WEDDING_ID}', '${DV_OTHER}', 'Other', 'photography', 'researching', 0, ${now.epochMilliseconds}, ${now.epochMilliseconds})`,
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

    const res = await req(app, `${enquiriesPath}/enq_x/messages`, { profileId: BOOTSTRAP_OWNER });
    expect(res.status).toBe(404);
  });
});

describe("one thread, both portals", () => {
  const VENDOR_ORG = "org_photos";
  const COHOST = "usr_cohost";
  const roomy = () => createRateLimiter({ maxRequests: 100, windowMs: 60_000 });

  async function openThread(app: Partial<AppOptions> = {}) {
    const built = buildApp({
      enquiryLimiter: roomy(),
      app: {
        orgMembership: async (orgId, profileId) =>
          orgId === VENDOR_ORG && [VENDOR_PROFILE, BOOTSTRAP_OWNER].includes(profileId)
            ? "member"
            : null,
        resolveOsnProfileDisplays: async (profileIds) =>
          new Map(
            profileIds.map((id) => [
              id,
              { handle: id, displayName: `Name of ${id}`, avatarUrl: null },
            ]),
          ),
        ...app,
      },
    });
    built.db
      .insert(weddingHosts)
      .values({
        id: "whost_cohost",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: COHOST,
        addedByOsnProfileId: BOOTSTRAP_OWNER,
        role: "editor",
        createdAt: Temporal.Now.instant(),
      })
      .run();
    const { id } = await openClaimed(built.app);
    const couplePath = `${enquiriesPath}/${id}/messages`;
    const vendorPath = `/api/vendor/enquiries/${id}/messages`;
    const say = async (path: string, profileId: string, message: string) => {
      const res = await req(built.app, path, {
        method: "POST",
        profileId,
        body: JSON.stringify({ message }),
      });
      return { status: res.status, body: (await res.json()) as unknown };
    };
    const read = async (path: string, profileId: string) => {
      const res = await req(built.app, path, { profileId });
      expect(res.status).toBe(200);
      const page = (await res.json()) as {
        ended: boolean;
        messages: { body: string; side: string; mine: boolean; senderName: string | null }[];
      };
      expect(page.ended).toBe(false);
      return page.messages.toReversed().map((m) => [m.body, m.side, m.mine, m.senderName]);
    };
    return { ...built, id, couplePath, vendorPath, say, read };
  }

  it("shows a co-host's reply on the couple's side, a vendor's by name, and one person's messages on the side each came from", async () => {
    const { id, couplePath, vendorPath, say, read, fakeZap } = await openThread();
    expect((await say(couplePath, COHOST, "from the co-host")).body).toEqual({
      enquiry: expect.objectContaining({ id, lastMessageAt: expect.any(Number) }),
      message: {
        id: "msg_2",
        side: "couple",
        mine: true,
        senderName: null,
        body: "from the co-host",
        createdAt: expect.any(Number),
      },
    });
    expect((await say(vendorPath, VENDOR_PROFILE, "from the vendor")).status).toBe(201);
    expect((await say(vendorPath, BOOTSTRAP_OWNER, "owner at the vendor")).status).toBe(201);
    expect([...[...fakeZap.membersByChat.values()][0]!]).toEqual([
      BOOTSTRAP_OWNER,
      COHOST,
      VENDOR_PROFILE,
    ]);

    const asSeenBy = (reader: string) => [
      ["Are you free on our date?", "couple", reader === BOOTSTRAP_OWNER, null],
      ["from the co-host", "couple", reader === COHOST, null],
      [
        "from the vendor",
        "vendor",
        reader === VENDOR_PROFILE,
        reader === VENDOR_PROFILE ? null : `Name of ${VENDOR_PROFILE}`,
      ],
      ["owner at the vendor", "vendor", reader === BOOTSTRAP_OWNER, `Name of ${BOOTSTRAP_OWNER}`],
    ];
    expect(await read(couplePath, BOOTSTRAP_OWNER)).toEqual(asSeenBy(BOOTSTRAP_OWNER));
    expect(await read(couplePath, COHOST)).toEqual(asSeenBy(COHOST));
    expect(await read(vendorPath, VENDOR_PROFILE)).toEqual(asSeenBy(VENDOR_PROFILE));
  });

  it("keeps the sender's messages on the couple's side, in both portals, after they removed their Cire data", async () => {
    const { db, couplePath, vendorPath, read } = await openThread();
    db.update(vendorEnquiries).set({ createdBy: DELETED_PROFILE }).run();
    const kept = [["Are you free on our date?", "couple", false, null]];
    expect(await read(couplePath, COHOST)).toEqual(kept);
    expect(await read(vendorPath, VENDOR_PROFILE)).toEqual(kept);
  });

  it("answers the thread with no names when the name lookup fails", async () => {
    const { couplePath, vendorPath, say, read } = await openThread({
      resolveOsnProfileDisplays: () => Promise.reject(new Error("osn down")),
    });
    await say(vendorPath, VENDOR_PROFILE, "from the vendor");
    expect(await read(couplePath, COHOST)).toEqual([
      ["Are you free on our date?", "couple", false, null],
      ["from the vendor", "vendor", false, null],
    ]);
  });

  it("reads as ended once Zap has no chat, and refuses a reply 409 conversation_ended, storing nothing", async () => {
    const { app, db, id, couplePath, say, fakeZap } = await openThread();
    const stored = () => db.select().from(vendorEnquiries).where(eq(vendorEnquiries.id, id)).all();
    fakeZap.forget(stored()[0]!.zapChatId!);
    const before = stored();
    expect(await say(couplePath, BOOTSTRAP_OWNER, "Still there?")).toEqual({
      status: 409,
      body: { error: "conversation_ended" },
    });
    expect(stored()).toEqual(before);
    const res = await req(app, couplePath, { profileId: BOOTSTRAP_OWNER });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ messages: [], ended: true });
  });
});

describe("POST /api/organiser/weddings/:weddingId/enquiries/:id/add-to-budget", () => {
  it("creates a budget item from the quote → 201", async () => {
    const { app, db } = buildApp();
    const opened = await openClaimed(app);
    db.update(vendorEnquiries)
      .set({ quotedMinor: 250_000, status: "quoted" })
      .where(eq(vendorEnquiries.id, opened.id))
      .run();

    const res = await req(app, `${enquiriesPath}/${opened.id}/add-to-budget`, {
      method: "POST",
      profileId: BOOTSTRAP_OWNER,
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      budgetItemId: string;
      created: boolean;
      item: { id: string; quotedMinor: number; vendorId: string };
    };
    expect(body.budgetItemId).toMatch(/^bit_/);
    const [held] = db.select().from(vendorEnquiries).where(eq(vendorEnquiries.id, opened.id)).all();
    expect(body).toMatchObject({
      created: true,
      item: { id: body.budgetItemId, quotedMinor: 250_000, vendorId: held!.vendorId },
    });

    const again = await req(app, `${enquiriesPath}/${opened.id}/add-to-budget`, {
      method: "POST",
      profileId: BOOTSTRAP_OWNER,
    });
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ budgetItemId: body.budgetItemId, created: false });
  });

  it("returns 404, and adds nothing, when the vendor goes while the add is on its way", async () => {
    const { app, db } = buildApp();
    const opened = await openClaimed(app);
    beforeStatement(db, /insert into "budget_items"/i, () => db.delete(vendors).run());
    const res = await req(app, `${enquiriesPath}/${opened.id}/add-to-budget`, {
      method: "POST",
      profileId: BOOTSTRAP_OWNER,
    });
    expect(res.status).toBe(404);
    expect(db.select().from(budgetItems).all()).toEqual([]);
  });

  it("returns 404 for another wedding's enquiry (cross-tenant)", async () => {
    const { app, db } = buildApp();
    const now = Temporal.Now.instant();
    db.run(
      `INSERT INTO vendors (id, wedding_id, directory_vendor_id, name, category, status, sort_order, created_at, updated_at)
       VALUES ('ven_y', '${OTHER_WEDDING_ID}', '${DV_OTHER}', 'Other', 'photography', 'researching', 0, ${now.epochMilliseconds}, ${now.epochMilliseconds})`,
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
    const {
      sharing: _sharing,
      mustWait: _mustWait,
      ...body
    } = (await res.json()) as Record<string, unknown>;
    return { status: res.status, body: body as unknown };
  };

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
    expect(
      db
        .select()
        .from(vendors)
        .all()
        .filter(
          (row) => row.directoryVendorId === DV_CLAIMED || row.directoryVendorId === DV_UNCLAIMED,
        ),
    ).toEqual([]);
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

  it("answers on Gold, and refuses a viewer, a stranger and a caller over the limiter, asking billing nothing", async () => {
    const gold = withBilling(vendorProAnswer(false), { tier: "gold" });
    expect(await detail(gold.app, DV_CLAIMED)).toEqual({
      status: 200,
      body: { listing: { id: DV_CLAIMED, repliesByEmail: true, canReceive: true } },
    });

    const roles = withBilling(vendorProAnswer(false));
    roles.db
      .insert(weddingHosts)
      .values({
        id: "whost_detail_viewer",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: "usr_detail_viewer",
        addedByOsnProfileId: BOOTSTRAP_OWNER,
        role: "viewer",
        createdAt: Temporal.Now.instant(),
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
    expect(await res.json()).toMatchObject({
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

describe("the couple's read budget", () => {
  it("is one budget for the inbox and its threads, per user, apart from the writes'", async () => {
    const { app } = buildApp({
      app: { enquiryReadLimiter: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }) },
    });
    const { id } = await openClaimed(app);
    const thread = `${enquiriesPath}/${id}/messages`;
    const read = async (path: string) =>
      (await req(app, path, { profileId: BOOTSTRAP_OWNER })).status;
    expect(await read(enquiriesPath)).toBe(200);
    expect(await read(enquiriesPath)).toBe(429);
    expect(await read(thread)).toBe(429);
    const reply = await req(app, thread, {
      method: "POST",
      profileId: BOOTSTRAP_OWNER,
      body: JSON.stringify({ message: "Following up!" }),
    });
    expect(reply.status).toBe(201);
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

const PLAN_SEATS = {
  editor: "usr_plan_editor",
  viewer: "usr_plan_viewer",
  helper: "usr_plan_helper",
};

function buildOnPlan(opts: BuildOpts = {}) {
  const built = buildApp(opts);
  for (const [role, osnProfileId] of Object.entries(PLAN_SEATS)) {
    built.db
      .insert(weddingHosts)
      .values({
        id: `whost_plan_${role}`,
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId,
        addedByOsnProfileId: BOOTSTRAP_OWNER,
        role: role as keyof typeof PLAN_SEATS,
        createdAt: Temporal.Now.instant(),
      })
      .run();
  }
  return built;
}

const weddingPath = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}`;

describe("the directory and enquiries, on every plan", () => {
  const ASKED_AT = Temporal.Instant.from("2027-03-01T04:00:00Z").epochMilliseconds;
  afterEach(() => {
    setSystemTime();
  });

  const requests = (enquiryId: string): [string, string, string, unknown?][] => [
    ["browse", "GET", `${weddingPath}/directory`],
    ["calendar", "GET", `${weddingPath}/directory/${DV_CLAIMED}/availability`],
    ["contact", "GET", `${weddingPath}/directory/${DV_CLAIMED}/contact`],
    ["reach", "POST", `${weddingPath}/directory/${DV_OTHER}/reach`],
    [
      "open",
      "POST",
      enquiriesPath,
      { directoryVendorId: DV_OTHER, category: "photography", message: "Are you free?" },
    ],
    ["inbox", "GET", enquiriesPath],
    ["thread", "GET", `${enquiriesPath}/${enquiryId}/messages`],
    ["reply", "POST", `${enquiriesPath}/${enquiryId}/messages`, { message: "Following up" }],
    ["move", "POST", `${enquiriesPath}/${enquiryId}/move`],
    ["delete", "DELETE", `${enquiriesPath}/${enquiryId}`],
  ];

  async function answersTo(tier: Tier, profileId: string | undefined) {
    setSystemTime(ASKED_AT);
    const { app, db, email, fakeZap } = buildOnPlan();
    const { id } = await openClaimed(app);
    setTier(db, BOOTSTRAP_WEDDING_ID, tier);
    setSystemTime(ASKED_AT + 60_000);
    const written = () => ({
      vendors: db.select().from(vendors).all(),
      claims: db.select().from(vendorClaims).all(),
      enquiries: db.select().from(vendorEnquiries).all(),
      sends: db.select().from(vendorEnquirySends).all(),
      emails: email.recorded().length,
      posted: fakeZap.posted.length,
      chats: fakeZap.provisions.length,
    });
    const before = written();
    const answers: Record<string, { status: number; body: unknown }> = {};
    for (const [name, method, path, body] of requests(id)) {
      // eslint-disable-next-line no-await-in-loop
      const res = await req(app, path, {
        method,
        profileId,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      // eslint-disable-next-line no-await-in-loop
      const text = await res.text();
      answers[name] = {
        status: res.status,
        body: JSON.parse(text.replace(/_[0-9a-f]{8}-[0-9a-f-]{27}/g, "_minted")) as unknown,
      };
    }
    return { answers, before, after: written() };
  }

  const inShort = (answers: Awaited<ReturnType<typeof answersTo>>["answers"]) =>
    Object.fromEntries(
      Object.entries(answers).map(([name, { status, body }]) => {
        const { error } = body as { error?: string };
        return [name, error === undefined ? `${status}` : `${status} ${error}`];
      }),
    );
  const all = (answer: string) => ({
    browse: answer,
    calendar: answer,
    contact: answer,
    reach: answer,
    open: answer,
    inbox: answer,
    thread: answer,
    reply: answer,
    move: answer,
    delete: answer,
  });

  describe.each(["ivory", "gold"] as const)("%s", (tier) => {
    it.each([
      ["an owner", BOOTSTRAP_OWNER],
      ["an editor", PLAN_SEATS.editor],
    ])("answers %s as Crimson does", async (_, profileId) => {
      const { answers } = await answersTo(tier, profileId);
      expect(inShort(answers)).toEqual({ ...all("200"), open: "201", reply: "201", move: "201" });
      expect(answers).toEqual((await answersTo("crimson", profileId)).answers);
    });

    it.each([
      [
        "someone who can only view the wedding",
        PLAN_SEATS.viewer,
        {
          ...all("403 read_only_role"),
          browse: "200",
          calendar: "200",
          contact: "200",
          inbox: "200",
          thread: "200",
        },
      ],
      ["a helper", PLAN_SEATS.helper, all("403 forbidden")],
      ["a stranger", OTHER_OWNER, all("403 forbidden")],
      ["a caller with no token", undefined, all("401 unauthorised")],
    ])(
      "answers %s as Crimson does, writing and sending nothing",
      async (_, profileId, expected) => {
        const { answers, before, after } = await answersTo(tier, profileId);
        expect(inShort(answers)).toEqual(expected);
        expect(after).toEqual(before);
        expect(answers).toEqual((await answersTo("crimson", profileId)).answers);
      },
    );

    it("refuses the 21st new enquiry in 24 hours", async () => {
      const { app, db, email, fakeZap } = buildApp({ tier });
      for (let n = 0; n < 20; n++) {
        db.insert(vendorEnquirySends)
          .values({
            weddingId: BOOTSTRAP_WEDDING_ID,
            directoryVendorId: `dv_sent_${n}`,
            openedAt: Temporal.Now.instant().subtract({ minutes: 1 }),
          })
          .run();
      }
      const res = await req(app, enquiriesPath, {
        method: "POST",
        profileId: BOOTSTRAP_OWNER,
        body: JSON.stringify({
          directoryVendorId: DV_CLAIMED,
          category: "photography",
          message: "Are you free?",
        }),
      });
      expect(res.status).toBe(429);
      expect(await jsonBody(res)).toMatchObject({ error: "enquiry_limit", limit: 20 });
      expect(db.select().from(vendorEnquiries).all()).toEqual([]);
      expect(email.recorded()).toEqual([]);
      expect(fakeZap.calls).toEqual([]);
    });
  });

  const limitedToOne = () => createRateLimiter({ maxRequests: 1, windowMs: 60_000 });
  it.each<[string, string, string, Partial<AppOptions>, string[]]>([
    [
      "the directory reads",
      "a helper",
      PLAN_SEATS.helper,
      { directoryLimiter: limitedToOne() },
      ["browse", "calendar", "contact"],
    ],
    [
      "the enquiry reads",
      "a helper",
      PLAN_SEATS.helper,
      { enquiryReadLimiter: limitedToOne() },
      ["inbox", "thread"],
    ],
    [
      "the composer's read",
      "a viewer",
      PLAN_SEATS.viewer,
      { enquiryReachLimiter: limitedToOne() },
      ["reach"],
    ],
    [
      "the enquiry writes",
      "a viewer",
      PLAN_SEATS.viewer,
      { enquiryLimiter: limitedToOne() },
      ["open", "reply", "move", "delete"],
    ],
  ])(
    "on %s the role is checked before the limiter: %s gets 403 however often they ask",
    async (_group, _seat, profileId, app, names) => {
      const built = buildOnPlan({ tier: "ivory", app });
      const statuses: number[] = [];
      for (const [name, method, path, body] of requests("enq_any")) {
        if (!names.includes(name)) continue;
        for (let asked = 0; asked < 2; asked++) {
          // eslint-disable-next-line no-await-in-loop
          const res = await req(built.app, path, {
            method,
            profileId,
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          });
          statuses.push(res.status);
        }
      }
      expect(statuses).toEqual(names.flatMap(() => [403, 403]));
    },
  );

  it("an enquiry on Ivory writes the couple's vendor, which their list shows once the wedding is on Crimson", async () => {
    const { app, db } = buildApp({ tier: "ivory" });
    const browse = async () => {
      const res = await req(app, `${weddingPath}/directory`, { profileId: BOOTSTRAP_OWNER });
      const { listings } = (await res.json()) as {
        listings: { id: string; inWedding: boolean; enquired: boolean }[];
      };
      return listings
        .filter((listing) => listing.inWedding || listing.enquired)
        .map(({ id, inWedding, enquired }) => ({ id, inWedding, enquired }));
    };
    const list = () => req(app, `${weddingPath}/vendors`, { profileId: BOOTSTRAP_OWNER });

    expect(await browse()).toEqual([]);
    expect((await openClaimed(app)).status).toBe(201);
    expect(await browse()).toEqual([{ id: DV_CLAIMED, inWedding: true, enquired: true }]);
    expect((await list()).status).toBe(402);

    setTier(db, BOOTSTRAP_WEDDING_ID, "crimson");
    const res = await list();
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toMatchObject({
      vendors: [{ directoryVendorId: DV_CLAIMED, name: "Claimed Photography" }],
    });
  });
});

describe("adding a quote to the budget stays on Crimson", () => {
  const addToBudget = (
    app: ReturnType<typeof buildApp>["app"],
    profileId: string | undefined = BOOTSTRAP_OWNER,
  ) => req(app, `${enquiriesPath}/enq_any/add-to-budget`, { method: "POST", profileId });

  it.each(["ivory", "gold"] as const)(
    "POST /enquiries/:id/add-to-budget → 402 for the owner of a wedding on %s",
    async (tier) => {
      const { app } = buildApp({ tier });
      const res = await addToBudget(app);
      expect(res.status).toBe(402);
      expect(await jsonBody(res)).toEqual({ error: "payment_required", tier: "crimson" });
    },
  );

  it("the role gate answers first: a viewer gets 403, not 402", async () => {
    const { app } = buildOnPlan({ tier: "gold" });
    const res = await addToBudget(app, PLAN_SEATS.viewer);
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "read_only_role" });
  });

  it("the role gate answers first: a helper and a stranger get 403, not 402", async () => {
    const { app } = buildOnPlan({ tier: "gold" });
    for (const profileId of [PLAN_SEATS.helper, OTHER_OWNER]) {
      // eslint-disable-next-line no-await-in-loop
      const res = await addToBudget(app, profileId);
      expect(res.status).toBe(403);
      // eslint-disable-next-line no-await-in-loop
      expect(await jsonBody(res)).toEqual({ error: "forbidden" });
    }
  });

  it("authentication answers first: no token is 401, not 402", async () => {
    const { app } = buildApp({ tier: "gold" });
    const res = await req(app, `${enquiriesPath}/enq_any/add-to-budget`, { method: "POST" });
    expect(res.status).toBe(401);
  });

  it("the limiter sits after the gate, so a wedding below Crimson never spends its budget", async () => {
    const { app, db } = buildApp({
      tier: "gold",
      enquiryLimiter: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
    });
    expect((await addToBudget(app)).status).toBe(402);
    expect((await addToBudget(app)).status).toBe(402);
    setTier(db, BOOTSTRAP_WEDDING_ID, "crimson");
    expect((await addToBudget(app)).status).toBe(404);
    expect((await addToBudget(app)).status).toBe(429);
  });

  it("spends the same per-user budget as the other enquiry writes", async () => {
    const { app } = buildApp({
      enquiryLimiter: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
    });
    const { status, id } = await openClaimed(app);
    expect(status).toBe(201);
    const added = await req(app, `${enquiriesPath}/${id}/add-to-budget`, {
      method: "POST",
      profileId: BOOTSTRAP_OWNER,
    });
    expect(added.status).toBe(429);
  });
});

describe("20 new enquiries in 24 hours, and one to a listing", () => {
  const BEGINS = Temporal.Instant.from("2027-03-01T04:00:00Z").epochMilliseconds;
  const instantAt = (minutes: number) =>
    Temporal.Instant.fromEpochMilliseconds(BEGINS + minutes * 60_000);
  const atMinute = (minutes: number) => setSystemTime(BEGINS + minutes * 60_000);
  const DAY = 24 * 60;
  const VIEWER = "usr_viewer_limit";
  const CO_HOST = "usr_co_host_limit";
  const COUPLE_EMAIL = "owner@couple.test";
  const coHostSeat = eq(weddingHosts.osnProfileId, CO_HOST);
  const givenRole =
    (role: typeof weddingHosts.$inferInsert.role) =>
    ({ db }: Pick<Built, "db">) =>
      db.update(weddingHosts).set({ role }).where(coHostSeat).run();
  const LOSES_ENQUIRIES: Array<[string, (built: Pick<Built, "db">) => unknown]> = [
    ["has left the wedding", ({ db }) => db.delete(weddingHosts).where(coHostSeat).run()],
    ["is made a helper", givenRole("helper")],
  ];
  afterEach(() => {
    setSystemTime();
  });

  function build(subscribed = true) {
    atMinute(0);
    const billing = fakeBillingBinding(vendorProAnswer(subscribed));
    const lookups: string[][] = [];
    const built = buildApp({
      app: {
        billingBinding: billing.binding,
        vendorBillingEnforced: true,
        organiserEmailLookup: async (ids) => {
          lookups.push([...ids]);
          return { answered: true, emails: new Map(ids.map((id) => [id, COUPLE_EMAIL])) };
        },
      },
      enquiryReachLimiter: createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
    });
    built.db
      .insert(weddingHosts)
      .values(
        [
          { osnProfileId: VIEWER, role: "viewer" as const },
          { osnProfileId: CO_HOST, role: "editor" as const },
        ].map(({ osnProfileId, role }) => ({
          id: `whost_${osnProfileId}`,
          weddingId: BOOTSTRAP_WEDDING_ID,
          osnProfileId,
          addedByOsnProfileId: BOOTSTRAP_OWNER,
          role,
          createdAt: instantAt(0),
        })),
      )
      .run();
    return { ...built, billing, lookups };
  }
  type Built = ReturnType<typeof build>;

  const record = (
    { db }: Built,
    directoryVendorId: string,
    openedAt: Temporal.Instant,
    emailAt: Temporal.Instant | null = null,
    weddingId: string = BOOTSTRAP_WEDDING_ID,
  ) =>
    db.insert(vendorEnquirySends).values({ weddingId, directoryVendorId, openedAt, emailAt }).run();
  const recordTwenty = (built: Built, minutes: number) => {
    for (let n = 0; n < 20; n++) record(built, `dv_sent_${n}`, instantAt(minutes));
  };

  const send = (
    { app }: Built,
    body: Record<string, unknown> = {},
    profileId: string = BOOTSTRAP_OWNER,
    weddingId: string = BOOTSTRAP_WEDDING_ID,
  ) =>
    req(app, `/api/organiser/weddings/${weddingId}/enquiries`, {
      method: "POST",
      profileId,
      body: JSON.stringify({
        directoryVendorId: DV_UNCLAIMED,
        category: "florals",
        message: "Are you free on our date?",
        repliesByEmailShown: true,
        ...body,
      }),
    });

  const everythingIn = ({ db, email, fakeZap, billing, lookups }: Built) => ({
    vendors: db.select().from(vendors).all(),
    claims: db.select().from(vendorClaims).all(),
    enquiries: db.select().from(vendorEnquiries).all(),
    sends: db.select().from(vendorEnquirySends).all(),
    emails: email.recorded().length,
    chats: [...fakeZap.calls],
    billing: [...billing.calls],
    lookups: [...lookups],
  });

  it.each([DV_UNCLAIMED, DV_CLAIMED])(
    "refuses a 21st new enquiry, to %s, 429 enquiry_limit, changing, sending and asking nothing",
    async (directoryVendorId) => {
      const built = build(false);
      recordTwenty(built, -60);
      const before = everythingIn(built);
      const counted = await counterValue(CIRE_METRICS.enquiryRefused, { reason: "limit" });
      let res: Response | undefined;
      const logs = await captureLogs(async () => {
        const spans = await captureSpans(async () => {
          res = await send(built, { directoryVendorId });
        });
        expect(spans.flatMap((span) => span.attributes.refused ?? [])).toEqual(["enquiry_limit"]);
        expect(spans.flatMap((span) => span.attributes.refused_scope ?? [])).toEqual(["wedding"]);
      });
      expect(res!.status).toBe(429);
      expect(res!.headers.get("retry-after")).toBe(String(23 * 60 * 60));
      expect(await jsonBody(res!)).toEqual({
        error: "enquiry_limit",
        limit: 20,
        scope: "wedding",
        nextAt: "2027-03-02T03:00:00Z",
      });
      expect(everythingIn(built)).toEqual(before);
      expect(await counterValue(CIRE_METRICS.enquiryRefused, { reason: "limit" })).toBe(
        counted + 1,
      );
      expect(logs).not.toMatch(/WARN|ERROR/);
    },
  );

  it.each([DV_UNCLAIMED, DV_CLAIMED])(
    "refuses a listing written to in the last 24 hours, %s, 409 enquired_recently, changing, sending and asking nothing",
    async (directoryVendorId) => {
      const built = build(false);
      record(built, directoryVendorId, instantAt(-90), instantAt(-30));
      const before = everythingIn(built);
      const counted = await counterValue(CIRE_METRICS.enquiryRefused, { reason: "recent" });
      let res: Response | undefined;
      const spans = await captureSpans(async () => {
        res = await send(built, { directoryVendorId });
      });
      expect(spans.flatMap((span) => span.attributes.refused ?? [])).toEqual(["enquired_recently"]);
      expect(spans.flatMap((span) => span.attributes.refused_scope ?? [])).toEqual(["wedding"]);
      expect(res!.status).toBe(409);
      expect(res!.headers.get("retry-after")).toBeNull();
      expect(await jsonBody(res!)).toEqual({
        error: "enquired_recently",
        scope: "wedding",
        nextAt: "2027-03-02T03:30:00Z",
      });
      expect(everythingIn(built)).toEqual(before);
      expect(await counterValue(CIRE_METRICS.enquiryRefused, { reason: "recent" })).toBe(
        counted + 1,
      );
    },
  );

  it("says how long to wait in whole seconds, never fewer than one, and takes the enquiry then", async () => {
    const built = build();
    recordTwenty(built, 0);
    setSystemTime(BEGINS + DAY * 60_000 - 1_500);
    expect((await send(built)).headers.get("retry-after")).toBe("2");
    setSystemTime(BEGINS + DAY * 60_000 - 1);
    const refused = await send(built);
    expect([refused.status, refused.headers.get("retry-after")]).toEqual([429, "1"]);
    atMinute(DAY);
    expect((await send(built)).status).toBe(201);
  });

  it("refuses the enquiry another one of the 20 overtook the same way", async () => {
    const built = build();
    for (let n = 0; n < 19; n++) record(built, `dv_sent_${n}`, instantAt(-60));
    beforeStatement(built.db, /^insert into "vendor_enquiries"/, () => {
      record(built, "dv_overtook", instantAt(0));
    });
    const counted = await counterValue(CIRE_METRICS.enquiryRefused, { reason: "limit" });
    let res: Response | undefined;
    const spans = await captureSpans(async () => {
      res = await send(built);
    });
    expect(res!.status).toBe(429);
    expect(await jsonBody(res!)).toMatchObject({ error: "enquiry_limit", limit: 20 });
    expect(spans.find((span) => span.name === "cire.enquiries.open")?.attributes.refused).toBe(
      "enquiry_limit",
    );
    expect(await counterValue(CIRE_METRICS.enquiryRefused, { reason: "limit" })).toBe(counted + 1);
    expect(built.db.select().from(vendorEnquiries).all()).toEqual([]);
    expect(built.email.recorded()).toEqual([]);
  });

  it("answers for an enquiry already stored as below the limit: 201 with created false, or 409 already_enquired with details", async () => {
    const built = build();
    const first = await jsonBody(await send(built));
    recordTwenty(built, 0);
    const before = everythingIn(built);
    const counted = await counterValue(CIRE_METRICS.enquiryRefused, { reason: "limit" });
    const again = await send(built);
    expect(again.status).toBe(201);
    expect(await jsonBody(again)).toEqual({
      ...(first as Record<string, never>),
      created: false,
    });
    const withDetails = await send(built, { details: { guestCount: 120 } });
    expect(withDetails.status).toBe(409);
    expect(await jsonBody(withDetails)).toEqual({ error: "already_enquired" });
    expect(everythingIn(built)).toEqual(before);
    expect(await counterValue(CIRE_METRICS.enquiryRefused, { reason: "limit" })).toBe(counted);
  });

  const openedInAnotherTab = async (built: Built, directoryVendorId: string) => {
    expect((await send(built, { directoryVendorId })).status).toBe(201);
    return {
      vendor: built.db
        .select()
        .from(vendors)
        .where(eq(vendors.directoryVendorId, directoryVendorId))
        .get()!,
      enquiry: built.db.select().from(vendorEnquiries).get()!,
    };
  };
  const refusals = async () => [
    await counterValue(CIRE_METRICS.enquiryRefused, { reason: "limit" }),
    await counterValue(CIRE_METRICS.enquiryRefused, { reason: "recent" }),
  ];
  const LIMIT_READ = /from \(select 1\)/;

  it("answers with an enquiry that another tab stored after this send looked for one, and counts no refusal", async () => {
    const { vendor, enquiry } = await openedInAnotherTab(build(), DV_UNCLAIMED);
    const built = build();
    beforeStatement(built.db, LIMIT_READ, () => {
      built.db.insert(vendors).values(vendor).run();
      built.db.insert(vendorEnquiries).values(enquiry).run();
      record(built, DV_UNCLAIMED, instantAt(0));
    });
    const counted = await refusals();
    const res = await send(built);
    expect(res.status).toBe(201);
    expect(await jsonBody(res)).toMatchObject({ enquiry: { id: enquiry.id }, created: false });
    expect(built.email.recorded()).toEqual([]);
    expect(await refusals()).toEqual(counted);
  });

  it("answers with an enquiry that another tab stored after the write was refused, and counts no refusal", async () => {
    const { enquiry } = await openedInAnotherTab(build(), DV_UNCLAIMED);
    const built = build();
    for (let n = 0; n < 19; n++) record(built, `dv_sent_${n}`, instantAt(-60));
    beforeStatement(built.db, /^insert into "vendor_enquiries"/, () => {
      record(built, "dv_overtook", instantAt(0));
      beforeStatement(built.db, LIMIT_READ, () => {
        const { id: vendorId } = built.db
          .select()
          .from(vendors)
          .where(eq(vendors.directoryVendorId, DV_UNCLAIMED))
          .get()!;
        built.db
          .insert(vendorEnquiries)
          .values({ ...enquiry, vendorId })
          .run();
      });
    });
    const counted = await refusals();
    const res = await send(built);
    expect(res.status).toBe(201);
    expect(await jsonBody(res)).toMatchObject({ enquiry: { id: enquiry.id }, created: false });
    expect(await refusals()).toEqual(counted);
  });

  it.each<[string, { shown?: boolean; address?: null; listingEmail?: null }]>([
    ["the composer did not say that replies come by email", { shown: false }],
    ["the couple has no address", { address: null }],
    ["the listing has no address", { listingEmail: null }],
  ])(
    "answers with an enquiry that another tab stored while billing was asked, though %s",
    async (_, { shown = true, address, listingEmail }) => {
      const { vendor, enquiry } = await openedInAnotherTab(build(false), DV_CLAIMED);
      const built = build(false);
      if (listingEmail === null) {
        built.db
          .update(directoryVendors)
          .set({ email: null })
          .where(eq(directoryVendors.id, DV_CLAIMED))
          .run();
      }
      const billing = fakeBillingBinding({
        check: async () => {
          if (built.db.select().from(vendorEnquiries).all().length === 0) {
            built.db.insert(vendors).values(vendor).run();
            built.db.insert(vendorEnquiries).values(enquiry).run();
          }
          return { ok: true, allowed: false, reason: "none", status: null, until: null };
        },
      });
      const app = createApp(built.db, {
        osnTestKey: auth.key,
        enquiryZapClient: built.fakeZap.client,
        enquiryEmailLayer: built.email.layer,
        billingBinding: billing.binding,
        vendorBillingEnforced: true,
        organiserEmailLookup: async (ids) => ({
          answered: true,
          emails: new Map(address === null ? [] : ids.map((id) => [id, COUPLE_EMAIL])),
        }),
      });
      const counted = await counterValue(CIRE_METRICS.enquiryDisclosureRefused, {});
      const res = await send(
        { ...built, app },
        { directoryVendorId: DV_CLAIMED, repliesByEmailShown: shown },
      );
      expect(res.status).toBe(201);
      expect(await jsonBody(res)).toMatchObject({ enquiry: { id: enquiry.id }, created: false });
      expect(built.email.recorded()).toEqual([]);
      expect(await counterValue(CIRE_METRICS.enquiryDisclosureRefused, {})).toBe(counted);
    },
  );

  describe("the claim link in an email to a listing nobody owns", () => {
    const claims = ({ db }: Built) =>
      db.select().from(vendorClaims).where(eq(vendorClaims.directoryVendorId, DV_UNCLAIMED)).all();
    const reachAt = ({ db }: Built, email: string | null, leadForwardEmail: string | null) =>
      db
        .update(directoryVendors)
        .set({ email, leadForwardEmail })
        .where(eq(directoryVendors.id, DV_UNCLAIMED))
        .run();

    it("is not made for one that the batch refuses", async () => {
      const built = build();
      beforeStatement(built.db, /^insert into "vendor_enquiries"/, () => recordTwenty(built, 0));
      expect((await send(built)).status).toBe(429);
      expect(claims(built)).toEqual([]);
      expect(built.email.recorded()).toEqual([]);
    });

    it("leaves the enquiry stored, with one error line and no email, when it cannot be made", async () => {
      const built = build();
      built.db.run(sql`DROP TABLE vendor_claims`);
      let status = 0;
      const logs = await captureLogs(async () => {
        ({ status } = await send(built));
      });
      expect(status).toBe(201);
      expect(built.db.select().from(vendorEnquiries).all()).toHaveLength(1);
      expect(built.email.recorded()).toEqual([]);
      expect(logs.match(/an enquiry to a listing nobody owns could not be sent/g)).toHaveLength(1);
    });

    it.each([
      ["its own address", "unclaimed@vendor.test", null],
      ["an address that its enquiries go to", null, "leads@vendor.test"],
    ])("is made for a new enquiry when the listing has %s", async (_, email, leadForwardEmail) => {
      const built = build();
      reachAt(built, email, leadForwardEmail);
      expect((await send(built)).status).toBe(201);
      expect(claims(built)).toHaveLength(1);
      expect(built.email.recorded()).toHaveLength(1);
      expect(JSON.stringify(built.email.recorded()[0])).toContain("/claim/");
    });

    it("is not made for a listing with no address, which no email goes to", async () => {
      const built = build();
      reachAt(built, null, null);
      expect((await send(built)).status).toBe(201);
      expect(claims(built)).toEqual([]);
      expect(built.email.recorded()).toEqual([]);
    });

    it("is not made again when the wedding has already written to the listing", async () => {
      const built = build();
      expect((await send(built)).status).toBe(201);
      const first = claims(built);
      expect(await jsonBody(await send(built))).toMatchObject({ created: false });
      expect(claims(built)).toEqual(first);
    });
  });

  describe("40 across the weddings one person made, and one to a listing", () => {
    const SECOND = "wed_second";
    const THIRD = "wed_third";
    const GIVEN = "wed_given";
    const MADE = [BOOTSTRAP_WEDDING_ID, SECOND] as const;

    const seat = (
      { db }: Pick<Built, "db">,
      weddingId: string,
      osnProfileId: string,
      addedByOsnProfileId: string,
      role: "owner" | "editor" = "owner",
    ) =>
      db
        .insert(weddingHosts)
        .values({
          id: `whost_${weddingId}_${osnProfileId}`,
          weddingId,
          osnProfileId,
          addedByOsnProfileId,
          role,
          createdAt: instantAt(0),
        })
        .run();

    function several(subscribed = true) {
      const built = build(subscribed);
      for (const [id, maker] of [
        [SECOND, BOOTSTRAP_OWNER],
        [THIRD, BOOTSTRAP_OWNER],
        [GIVEN, OTHER_OWNER],
      ] as const) {
        insertWedding(built.db, { id, slug: id, displayName: id, owners: [maker] });
      }
      seat(built, GIVEN, BOOTSTRAP_OWNER, OTHER_OWNER);
      return built;
    }
    const recordAcross = (built: Built, count: number, minutes: number) => {
      for (let n = 0; n < count; n++) {
        record(built, `dv_across_${n}`, instantAt(minutes), null, MADE[n % 2]);
      }
    };
    const sendsOf = ({ db }: Built, weddingId: string) =>
      db.select().from(vendorEnquirySends).where(eq(vendorEnquirySends.weddingId, weddingId)).all();

    it.each([DV_UNCLAIMED, DV_CLAIMED])(
      "refuses the 41st, to %s from a wedding that sent none, 429 enquiry_limit, changing, sending and asking nothing, until its time",
      async (directoryVendorId) => {
        const built = several(false);
        recordAcross(built, 40, -60);
        const before = everythingIn(built);
        const counted = await counterValue(CIRE_METRICS.enquiryRefused, { reason: "sender_limit" });
        let res: Response | undefined;
        const spans = await captureSpans(async () => {
          res = await send(built, { directoryVendorId }, BOOTSTRAP_OWNER, THIRD);
        });
        expect(res!.status).toBe(429);
        expect(res!.headers.get("retry-after")).toBe(String(23 * 60 * 60));
        expect(await jsonBody(res!)).toEqual({
          error: "enquiry_limit",
          limit: 40,
          scope: "sender",
          nextAt: "2027-03-02T03:00:00Z",
        });
        expect(spans.flatMap((span) => span.attributes.refused ?? [])).toEqual(["enquiry_limit"]);
        expect(spans.flatMap((span) => span.attributes.refused_scope ?? [])).toEqual(["sender"]);
        expect(everythingIn(built)).toEqual(before);
        expect(await counterValue(CIRE_METRICS.enquiryRefused, { reason: "sender_limit" })).toBe(
          counted + 1,
        );
        atMinute(DAY - 60);
        expect((await send(built, { directoryVendorId }, BOOTSTRAP_OWNER, THIRD)).status).toBe(201);
      },
    );

    it("takes the 40th", async () => {
      const built = several();
      recordAcross(built, 39, -60);
      expect((await send(built, {}, BOOTSTRAP_OWNER, THIRD)).status).toBe(201);
    });

    it("holds the maker alone", async () => {
      const built = several();
      seat(built, THIRD, OTHER_OWNER, BOOTSTRAP_OWNER);
      recordAcross(built, 40, -60);
      expect((await send(built, {}, OTHER_OWNER, THIRD)).status).toBe(201);
    });

    it("takes one from a wedding somebody else made, and counts it for nobody's 40 but its maker's", async () => {
      const built = several();
      recordAcross(built, 39, -60);
      expect((await send(built, {}, BOOTSTRAP_OWNER, GIVEN)).status).toBe(201);
      expect(sendsOf(built, GIVEN)).toHaveLength(1);
      expect((await send(built, {}, BOOTSTRAP_OWNER, THIRD)).status).toBe(201);
      expect(
        (await send(built, { directoryVendorId: DV_CLAIMED }, BOOTSTRAP_OWNER, THIRD)).status,
      ).toBe(429);
      expect(
        (await send(built, { directoryVendorId: DV_CLAIMED }, BOOTSTRAP_OWNER, GIVEN)).status,
      ).toBe(201);
    });

    it("holds a maker who is now an editor on the wedding, which another owner has", async () => {
      const editsNow = (built: Built, weddingId: string) => {
        seat(built, weddingId, OTHER_OWNER, BOOTSTRAP_OWNER);
        built.db
          .update(weddingHosts)
          .set({ role: "editor" })
          .where(
            and(
              eq(weddingHosts.weddingId, weddingId),
              eq(weddingHosts.osnProfileId, BOOTSTRAP_OWNER),
            ),
          )
          .run();
      };
      const full = several();
      recordAcross(full, 40, -60);
      editsNow(full, THIRD);
      const refused = await send(full, {}, BOOTSTRAP_OWNER, THIRD);
      expect(refused.status).toBe(429);
      expect(await jsonBody(refused)).toMatchObject({
        error: "enquiry_limit",
        limit: 40,
        scope: "sender",
      });

      const wrote = several();
      record(wrote, DV_UNCLAIMED, instantAt(-60), null, SECOND);
      editsNow(wrote, SECOND);
      const recent = await send(wrote, {}, BOOTSTRAP_OWNER, THIRD);
      expect(recent.status).toBe(409);
      expect(await jsonBody(recent)).toMatchObject({
        error: "enquired_recently",
        scope: "sender",
        nextAt: "2027-03-02T03:00:00Z",
      });
    });

    it("answers for an enquiry already stored as below the limit", async () => {
      const built = several();
      const first = (await jsonBody(await send(built, {}, BOOTSTRAP_OWNER, THIRD))) as object;
      recordAcross(built, 40, 0);
      const before = everythingIn(built);
      const again = await send(built, {}, BOOTSTRAP_OWNER, THIRD);
      expect([again.status, await jsonBody(again)]).toEqual([201, { ...first, created: false }]);
      expect(everythingIn(built)).toEqual(before);
    });

    it("refuses one that another of the 40 overtook, storing no enquiry", async () => {
      const built = several();
      recordAcross(built, 39, -60);
      beforeStatement(built.db, /^insert into "vendor_enquiries"/, () => {
        record(built, "dv_overtook", instantAt(0), null, SECOND);
      });
      const res = await send(built, {}, BOOTSTRAP_OWNER, THIRD);
      expect(res.status).toBe(429);
      expect(await jsonBody(res)).toMatchObject({ limit: 40, scope: "sender" });
      expect(built.db.select().from(vendorEnquiries).all()).toEqual([]);
      expect(sendsOf(built, THIRD)).toEqual([]);
      expect(built.email.recorded()).toEqual([]);
    });

    const LISTINGS = [
      ["with a chat", DV_CLAIMED, true],
      ["that replies by email", DV_CLAIMED, false],
      ["nobody owns", DV_UNCLAIMED, false],
    ] as const;

    it.each(LISTINGS)(
      "refuses a listing %s that another of them wrote to an hour ago, 409 enquired_recently, changing, sending and asking nothing",
      async (_, directoryVendorId, subscribed) => {
        const built = several(subscribed);
        expect((await send(built, { directoryVendorId })).status).toBe(201);
        atMinute(60);
        const before = everythingIn(built);
        const counted = await counterValue(CIRE_METRICS.enquiryRefused, {
          reason: "sender_recent",
        });
        let res: Response | undefined;
        const spans = await captureSpans(async () => {
          res = await send(built, { directoryVendorId }, BOOTSTRAP_OWNER, SECOND);
        });
        expect(res!.status).toBe(409);
        expect(res!.headers.get("retry-after")).toBeNull();
        expect(await jsonBody(res!)).toEqual({
          error: "enquired_recently",
          scope: "sender",
          nextAt: "2027-03-02T04:00:00Z",
        });
        expect(spans.flatMap((span) => span.attributes.refused_scope ?? [])).toEqual(["sender"]);
        expect(everythingIn(built)).toEqual(before);
        expect(await counterValue(CIRE_METRICS.enquiryRefused, { reason: "sender_recent" })).toBe(
          counted + 1,
        );
        atMinute(DAY);
        expect((await send(built, { directoryVendorId }, BOOTSTRAP_OWNER, SECOND)).status).toBe(
          201,
        );
        expect(built.email.recorded()).toHaveLength(before.emails + 1);
      },
    );

    it.each([
      ["an owner somebody else seated", GIVEN, BOOTSTRAP_WEDDING_ID],
      ["the maker, whose seat on the other wedding somebody else gave", SECOND, GIVEN],
    ])("takes one to a listing written to from another wedding, from %s", async (_, to, wrote) => {
      const built = several();
      expect((await send(built, {}, BOOTSTRAP_OWNER, wrote)).status).toBe(201);
      expect((await send(built, {}, BOOTSTRAP_OWNER, to)).status).toBe(201);
    });

    it("takes one from an editor to a listing another wedding of theirs wrote to", async () => {
      const built = several();
      seat(built, SECOND, OTHER_OWNER, BOOTSTRAP_OWNER, "editor");
      expect((await send(built, {}, OTHER_OWNER, GIVEN)).status).toBe(201);
      expect((await send(built, {}, OTHER_OWNER, SECOND)).status).toBe(201);
    });

    it("refuses one to a listing that another of them wrote to as this one went", async () => {
      const built = several();
      beforeStatement(built.db, /^insert into "vendor_enquiries"/, () => {
        record(built, DV_UNCLAIMED, instantAt(0), instantAt(0), SECOND);
      });
      const res = await send(built, {}, BOOTSTRAP_OWNER, THIRD);
      expect(res.status).toBe(409);
      expect(await jsonBody(res)).toMatchObject({ error: "enquired_recently", scope: "sender" });
      expect(built.db.select().from(vendorEnquiries).all()).toEqual([]);
      expect(built.email.recorded()).toEqual([]);
    });

    it.each([true, false, null])(
      "tells the composer the same refusals, with billing answering %s",
      async (subscribed) => {
        const built = several();
        const billing = fakeBillingBinding(subscribed === null ? {} : vendorProAnswer(subscribed));
        const app = createApp(built.db, {
          osnTestKey: auth.key,
          enquiryZapClient: built.fakeZap.client,
          enquiryEmailLayer: built.email.layer,
          enquiryReachLimiter: createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
          billingBinding: billing.binding,
          vendorBillingEnforced: true,
        });
        const mustWait = async (weddingId: string, directoryVendorId: string = DV_CLAIMED) => {
          const res = await req(
            app,
            `/api/organiser/weddings/${weddingId}/directory/${directoryVendorId}/reach`,
            { method: "POST", profileId: BOOTSTRAP_OWNER },
          );
          return ((await res.json()) as { mustWait: unknown }).mustWait;
        };
        record(built, DV_CLAIMED, instantAt(-60), null, SECOND);
        expect(await mustWait(THIRD)).toEqual({
          error: "enquired_recently",
          scope: "sender",
          nextAt: "2027-03-02T03:00:00Z",
        });
        expect(await mustWait(GIVEN)).toBeNull();
        expect(await mustWait(THIRD, DV_OTHER)).toBeNull();
        recordAcross(built, 40, -30);
        expect(await mustWait(THIRD, DV_OTHER)).toEqual({
          error: "enquiry_limit",
          limit: 40,
          scope: "sender",
          nextAt: "2027-03-02T03:30:00Z",
        });
      },
    );
  });

  describe("what the composer is told a new enquiry would get", () => {
    const reach = async (
      { app }: Built,
      directoryVendorId: string = DV_CLAIMED,
      body?: unknown,
      profileId: string = BOOTSTRAP_OWNER,
    ) => {
      const res = await req(app, `${weddingPath}/directory/${directoryVendorId}/reach`, {
        method: "POST",
        profileId,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return {
        status: res.status,
        body: (await res.json()) as {
          mustWait: unknown;
          listing: unknown;
          sharing: { enquired: string | null; events: unknown[]; guestCountEstimate: unknown };
        },
      };
    };

    it("is nothing to wait for, below the limits", async () => {
      const built = build();
      expect((await reach(built)).body.mustWait).toBeNull();
    });

    it("is the refusal of a wedding that has opened 20 in 24 hours, until the time a send opens", async () => {
      const built = build();
      recordTwenty(built, -60);
      const { body } = await reach(built);
      expect(body.mustWait).toEqual({
        error: "enquiry_limit",
        limit: 20,
        scope: "wedding",
        nextAt: "2027-03-02T03:00:00Z",
      });
      expect(body.mustWait).toEqual(
        (await jsonBody(await send(built, { directoryVendorId: DV_CLAIMED }))) as object,
      );
      atMinute(DAY - 60);
      expect((await reach(built)).body.mustWait).toBeNull();
    });

    it("is the refusal of a listing written to in the last 24 hours, and of no other", async () => {
      const built = build();
      record(built, DV_CLAIMED, instantAt(-90), instantAt(-30));
      expect((await reach(built)).body.mustWait).toEqual({
        error: "enquired_recently",
        scope: "wedding",
        nextAt: "2027-03-02T03:30:00Z",
      });
      expect((await reach(built, DV_OTHER)).body.mustWait).toBeNull();
    });

    it("is said while an enquiry is stored too, and counts no refusal", async () => {
      const built = build();
      expect((await send(built, { directoryVendorId: DV_CLAIMED })).status).toBe(201);
      const counted = await counterValue(CIRE_METRICS.enquiryRefused, { reason: "recent" });
      const { body } = await reach(built);
      expect(body.sharing).toEqual({ enquired: "stands", events: [], guestCountEstimate: null });
      expect(body.mustWait).toEqual({
        error: "enquired_recently",
        scope: "wedding",
        nextAt: "2027-03-02T04:00:00Z",
      });
      expect(await counterValue(CIRE_METRICS.enquiryRefused, { reason: "recent" })).toBe(counted);
    });

    describe("asked for the thread", () => {
      const THREAD = { for: "thread" };

      const askedOver = (built: Built, billingBinding: BillingBinding) =>
        createApp(built.db, {
          osnTestKey: auth.key,
          enquiryZapClient: built.fakeZap.client,
          enquiryEmailLayer: built.email.layer,
          enquiryReachLimiter: createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
          billingBinding,
          vendorBillingEnforced: true,
        });

      async function sentByEmail(sender: string = BOOTSTRAP_OWNER) {
        const built = build(false);
        const sent = await send(built, { directoryVendorId: DV_CLAIMED }, sender);
        expect(sent.status).toBe(201);
        built.billing.calls.length = 0;
        return built;
      }

      it("asks billing about an enquiry that could move, and says when it can", async () => {
        const built = await sentByEmail();
        expect((await reach(built, DV_CLAIMED, THREAD)).body).toMatchObject({
          listing: { id: DV_CLAIMED, repliesByEmail: true, canReceive: true },
          sharing: { enquired: "stands" },
        });
        expect(built.billing.calls).not.toEqual([]);

        const subscribed = askedOver(built, fakeBillingBinding(vendorProAnswer(true)).binding);
        const { body } = await reach({ ...built, app: subscribed }, DV_CLAIMED, THREAD);
        expect(body.sharing.enquired).toBe("can_move");
      });

      it.each<[string, Partial<typeof vendorEnquiries.$inferInsert>]>([
        ["is a conversation already", { routing: "thread" }],
        ["is closed", { status: "closed" }],
        ["is being emailed", { emailedAt: null, emailDueAt: instantAt(15) }],
      ])("asks billing nothing about an enquiry that %s", async (_, change) => {
        const built = await sentByEmail();
        built.db.update(vendorEnquiries).set(change).run();
        const { status, body } = await reach(built, DV_CLAIMED, THREAD);
        expect(status).toBe(200);
        expect(body.sharing.enquired).toBe("stands");
        expect(built.billing.calls).toEqual([]);
        expect((await reach(built)).body.sharing.enquired).toBe("stands");
        expect(built.billing.calls).not.toEqual([]);
      });

      it.each(LOSES_ENQUIRIES)(
        "says sender_left once its sender %s, to the composer and the thread, which asks billing nothing",
        async (_, loses) => {
          const built = await sentByEmail(CO_HOST);
          const app = askedOver(built, {
            ...built.billing.binding,
            check: vendorProAnswer(true).check!,
          });
          const asked = { ...built, app };
          expect((await reach(asked, DV_CLAIMED, THREAD)).body.sharing.enquired).toBe("can_move");
          expect((await reach(asked)).body.sharing.enquired).toBe("can_move");

          loses(built);
          expect((await reach(asked)).body.sharing.enquired).toBe("sender_left");
          built.billing.calls.length = 0;
          const left = askedOver(built, built.billing.binding);
          expect(
            (await reach({ ...built, app: left }, DV_CLAIMED, THREAD)).body.sharing.enquired,
          ).toBe("sender_left");
          expect(built.billing.calls).toEqual([]);

          built.db.update(vendorEnquiries).set({ status: "closed" }).run();
          expect((await reach(asked, DV_CLAIMED, THREAD)).body.sharing.enquired).toBe("stands");
        },
      );

      it("says whether an enquiry can move from this wedding's own emails", async () => {
        const built = await sentByEmail();
        insertWedding(built.db, {
          id: "wed_second",
          slug: "wed_second",
          displayName: "wed_second",
          owners: [BOOTSTRAP_OWNER],
        });
        built.db.update(vendorEnquiries).set({ emailedAt: null }).run();
        built.db.update(vendorEnquirySends).set({ emailAt: null }).run();
        const app = askedOver(built, fakeBillingBinding(vendorProAnswer(true)).binding);
        const answers = async () => [
          await reach({ ...built, app }, DV_CLAIMED, THREAD, CO_HOST),
          await reach({ ...built, app }, DV_CLAIMED, undefined, CO_HOST),
        ];
        const before = await answers();
        for (const { body } of before) expect(body.sharing.enquired).toBe("can_move");

        record(built, DV_CLAIMED, instantAt(-3 * DAY), instantAt(-60), "wed_second");
        expect(await answers()).toEqual(before);

        built.db
          .update(vendorEnquirySends)
          .set({ emailAt: instantAt(-60) })
          .where(eq(vendorEnquirySends.weddingId, BOOTSTRAP_WEDDING_ID))
          .run();
        for (const { body } of await answers()) expect(body.sharing.enquired).toBe("stands");
      });

      it("answers as the composer's when no enquiry is stored", async () => {
        const built = build(false);
        expect(await reach(built, DV_CLAIMED, THREAD)).toEqual(await reach(built));
      });

      it.each<[string, unknown]>([
        ["a word it does not know", { for: "someone else" }],
        ["a number", { for: 1 }],
        ["a list", []],
        ["a string", "thread"],
      ])("answers 400, asking billing nothing, to %s", async (_, body) => {
        const built = build(false);
        expect((await reach(built, DV_CLAIMED, body)).status).toBe(400);
        expect(built.billing.calls).toEqual([]);
      });
    });
  });

  describe("DELETE /enquiries/:id", () => {
    const remove = (
      { app }: Pick<Built, "app">,
      id: string,
      init: { profileId?: string } = { profileId: BOOTSTRAP_OWNER },
    ) => req(app, `${enquiriesPath}/${id}`, { method: "DELETE", ...init });

    async function opened(subscribed = true) {
      const built = build(subscribed);
      expect((await send(built, { directoryVendorId: DV_CLAIMED })).status).toBe(201);
      return { ...built, id: built.db.select().from(vendorEnquiries).get()!.id };
    }

    it("removes the enquiry with what was sent, and keeps the vendor, its budget line and the record of the send", async () => {
      const built = await opened();
      const added = await req(built.app, `${enquiriesPath}/${built.id}/add-to-budget`, {
        method: "POST",
        profileId: BOOTSTRAP_OWNER,
      });
      expect(added.status).toBe(201);
      const kept = () => ({
        vendors: built.db.select().from(vendors).all(),
        lines: built.db.select().from(budgetItems).all(),
        sends: built.db.select().from(vendorEnquirySends).all(),
        chats: [...built.fakeZap.calls],
        emails: built.email.recorded().length,
      });
      const before = kept();
      expect(before.sends).toHaveLength(1);

      const res = await remove(built, built.id);
      expect(res.status).toBe(200);
      expect(await jsonBody(res)).toEqual({ ok: true });
      expect(built.db.select().from(vendorEnquiries).all()).toEqual([]);
      expect(kept()).toEqual(before);
    });

    it("lets the couple write again only when the listing may be written to again", async () => {
      const built = await opened();
      expect((await remove(built, built.id)).status).toBe(200);
      const soon = await send(built, { directoryVendorId: DV_CLAIMED });
      expect([soon.status, await jsonBody(soon)]).toEqual([
        409,
        { error: "enquired_recently", scope: "wedding", nextAt: "2027-03-02T04:00:00Z" },
      ]);
      atMinute(DAY);
      const later = await send(built, { directoryVendorId: DV_CLAIMED });
      expect(later.status).toBe(201);
      expect(await jsonBody(later)).toMatchObject({ created: true });
    });

    it("answers 404 the second time, and for one that never was or belongs to another wedding, removing nothing", async () => {
      const built = await opened();
      expect((await remove(built, "enq_never")).status).toBe(404);
      expect((await remove(built, built.id)).status).toBe(200);
      const again = await remove(built, built.id);
      expect([again.status, await jsonBody(again)]).toEqual([404, { error: "enquiry_not_found" }]);

      const other = await opened();
      other.db.update(vendorEnquiries).set({ weddingId: OTHER_WEDDING_ID }).run();
      expect((await remove(other, other.id)).status).toBe(404);
      expect(other.db.select().from(vendorEnquiries).all()).toHaveLength(1);
    });

    it.each([
      ["someone who can only view the wedding", { profileId: VIEWER }, 403, "read_only_role"],
      ["a stranger", { profileId: OTHER_OWNER }, 403, "forbidden"],
      ["no token", {}, 401, "unauthorised"],
    ] as const)("refuses %s, removing nothing", async (_, init, status, error) => {
      const built = await opened();
      const res = await remove(built, built.id, init);
      expect([res.status, await jsonBody(res)]).toEqual([status, { error }]);
      expect(built.db.select().from(vendorEnquiries).all()).toHaveLength(1);
    });

    it("spends the same per-user budget as a send", async () => {
      const built = await opened();
      const app = createApp(built.db, {
        osnTestKey: auth.key,
        enquiryLimiter: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
      });
      expect((await remove({ app }, "enq_never")).status).toBe(404);
      expect((await remove({ app }, built.id)).status).toBe(429);
      expect(built.db.select().from(vendorEnquiries).all()).toHaveLength(1);
    });

    it("answers 500 when it cannot be removed", async () => {
      const built = await opened();
      built.db.run(
        `CREATE TRIGGER kept BEFORE DELETE ON vendor_enquiries BEGIN SELECT RAISE(ABORT, 'kept'); END`,
      );
      const res = await remove(built, built.id);
      expect([res.status, await jsonBody(res)]).toEqual([500, { error: "Internal error" }]);
    });
  });

  it("answers 404 for a listing that is not live, and 400 for a body it cannot read, at the limit too", async () => {
    const built = build();
    recordTwenty(built, -60);
    built.db.update(directoryVendors).set({ listed: "draft" }).run();
    expect((await send(built)).status).toBe(404);
    expect((await send(built, { directoryVendorId: "dv_missing" })).status).toBe(404);
    expect((await send(built, { message: 7 })).status).toBe(400);
  });

  it("refuses at the limit before it reads the details", async () => {
    const built = build();
    recordTwenty(built, -60);
    const res = await send(built, {
      details: { events: [{ id: "evt_missing", date: "2027-01-01" }] },
    });
    expect(res.status).toBe(429);
  });

  it("answers someone who can only view the wedding 403 read_only_role, at the limit too", async () => {
    const built = build();
    recordTwenty(built, -60);
    const before = everythingIn(built);
    const res = await send(built, {}, VIEWER);
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "read_only_role" });
    expect(everythingIn(built)).toEqual(before);
  });

  it("answers 500 and stores no enquiry when its record cannot be written, and takes a retry", async () => {
    const built = build();
    built.db.run(
      `CREATE TRIGGER sends_refused BEFORE INSERT ON vendor_enquiry_sends BEGIN SELECT RAISE(ABORT, 'refused'); END`,
    );
    const res = await send(built);
    expect(res.status).toBe(500);
    expect(await jsonBody(res)).toEqual({ error: "Internal error" });
    expect(built.db.select().from(vendorEnquiries).all()).toEqual([]);
    expect(built.db.select().from(vendorEnquirySends).all()).toEqual([]);
    expect(built.email.recorded()).toEqual([]);

    built.db.run("DROP TRIGGER sends_refused");
    expect((await send(built)).status).toBe(201);
  });

  describe("whether the inbox says that an enquiry's sender has left", () => {
    const said = async ({ app }: Built, profileId: string = BOOTSTRAP_OWNER) => {
      const res = await req(app, enquiriesPath, { profileId });
      return ((await res.json()) as { enquiries: { senderLeft: boolean }[] }).enquiries.map(
        (row) => row.senderLeft,
      );
    };

    it.each(LOSES_ENQUIRIES)(
      "is yes for one that waits, or went by email, once the co-host who sent it %s",
      async (_, loses) => {
        for (const subscribed of [true, false]) {
          const built = build(subscribed);
          // eslint-disable-next-line no-await-in-loop
          const sent = await send(built, { directoryVendorId: DV_CLAIMED }, CO_HOST);
          // eslint-disable-next-line no-await-in-loop
          expect(await jsonBody(sent)).toMatchObject({ enquiry: { senderLeft: false } });
          built.db.update(vendorEnquiries).set({ zapChatId: null }).run();
          // eslint-disable-next-line no-await-in-loop
          expect(await said(built)).toEqual([false]);
          loses(built);
          // eslint-disable-next-line no-await-in-loop
          expect(await said(built)).toEqual([true]);
          // eslint-disable-next-line no-await-in-loop
          expect(await said(built, VIEWER)).toEqual([true]);
        }
      },
    );

    it.each([
      ["has a chat", { zapChatId: "chat_open" }],
      ["is closed", { zapChatId: null, status: "closed" }],
    ] as const)("is no for one that %s", async (_, change) => {
      const built = build();
      await send(built, { directoryVendorId: DV_CLAIMED }, CO_HOST);
      LOSES_ENQUIRIES[0]![1](built);
      built.db.update(vendorEnquiries).set(change).run();
      expect(await said(built)).toEqual([false]);
    });

    it("is no while its sender may only look", async () => {
      const built = build();
      await send(built, { directoryVendorId: DV_CLAIMED }, CO_HOST);
      built.db.update(vendorEnquiries).set({ zapChatId: null }).run();
      givenRole("viewer")(built);
      expect(await said(built)).toEqual([false]);
    });
  });

  describe("POST /enquiries/:id/move", () => {
    const move = (
      app: Built["app"],
      id: string,
      init: RequestInit & { profileId?: string } = { profileId: BOOTSTRAP_OWNER },
    ) => req(app, `${enquiriesPath}/${id}/move`, { method: "POST", ...init });

    const FLIP = /^update "vendor_enquiries" set "routing"/;

    async function emailed(
      subscribed: boolean | null,
      {
        limiter,
        sender = BOOTSTRAP_OWNER,
        profiles = everyoneHasAProfile,
      }: {
        limiter?: ReturnType<typeof createRateLimiter>;
        sender?: string;
        profiles?: OsnProfileDisplayResolver;
      } = {},
    ) {
      const built = build(false);
      expect((await send(built, { directoryVendorId: DV_CLAIMED }, sender)).status).toBe(201);
      const [row] = built.db.select().from(vendorEnquiries).all();
      expect(row!.routing).toBe("email");
      expect(row!.emailedAt?.toString()).toBe(instantAt(0).toString());
      const later = fakeBillingBinding(subscribed === null ? {} : vendorProAnswer(subscribed));
      const app = createApp(built.db, {
        osnTestKey: auth.key,
        enquiryZapClient: built.fakeZap.client,
        enquiryEmailLayer: built.email.layer,
        billingBinding: later.binding,
        vendorBillingEnforced: true,
        resolveOsnProfileDisplays: profiles,
        enquiryLimiter: limiter ?? createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
      });
      return { ...built, app, billing: later, id: row!.id, row: row! };
    }

    it("moves an enquiry that went by email to a thread once its vendor subscribes, spending none of the 20", async () => {
      const built = await emailed(true);
      recordTwenty(built, 0);
      const sends = built.db.select().from(vendorEnquirySends).all();
      atMinute(5);
      const res = await move(built.app, built.id);
      expect(res.status).toBe(201);
      const body = await jsonBody(res);
      expect(body).toMatchObject({
        enquiry: { id: built.id, routing: "thread", emailed: true, status: "open" },
      });
      expect(Object.keys(body as object).toSorted()).toEqual(["enquiry", "outcome"]);
      expect((body as { outcome: string }).outcome).toBe("moved");
      expect(built.fakeZap.posted.map((message) => message.body)).toEqual([
        "Are you free on our date?",
      ]);
      expect(built.db.select().from(vendorEnquirySends).all()).toEqual(sends);
      expect(built.email.recorded()).toHaveLength(1);
      expect(built.db.select().from(vendorEnquiries).all()).toHaveLength(1);
    });

    it("answers moved for an enquiry that is a conversation already, asking billing nothing", async () => {
      const built = await emailed(true);
      const moved = await jsonBody(await move(built.app, built.id));
      built.billing.calls.length = 0;
      const again = await move(built.app, built.id);
      expect([again.status, await jsonBody(again)]).toEqual([201, moved]);
      expect(built.billing.calls).toEqual([]);
      expect(built.fakeZap.posted).toHaveLength(1);
    });

    it("answers the enquiry as a second send does", async () => {
      const built = await emailed(true);
      const moved = (await jsonBody(await move(built.app, built.id))) as Record<string, never>;
      const sent = await jsonBody(await send(built, { directoryVendorId: DV_CLAIMED }));
      expect(sent).toEqual({ enquiry: moved.enquiry!, created: false });
    });

    it("moves a co-host's enquiry, opening its chat in their name", async () => {
      const built = await emailed(true, { sender: CO_HOST });
      const res = await move(built.app, built.id);
      expect(res.status).toBe(201);
      expect(await jsonBody(res)).toMatchObject({
        enquiry: { id: built.id, routing: "thread", createdBy: CO_HOST },
        outcome: "moved",
      });
      expect(built.fakeZap.provisions).toHaveLength(1);
      expect(JSON.stringify(built.fakeZap.provisions[0])).toContain(CO_HOST);
      expect(JSON.stringify(built.fakeZap.provisions[0])).not.toContain(BOOTSTRAP_OWNER);
      expect(built.fakeZap.posted.map((message) => message.senderProfileId)).toEqual([CO_HOST]);
    });

    it.each(["viewer", "host"] as const)(
      "moves an enquiry whose sender's role is now %s, who may read it still",
      async (role) => {
        const built = await emailed(true, { sender: CO_HOST });
        givenRole(role)(built);
        const res = await move(built.app, built.id);
        expect([res.status, await jsonBody(res)]).toMatchObject([201, { outcome: "moved" }]);
        expect(built.fakeZap.posted.map((message) => message.senderProfileId)).toEqual([CO_HOST]);
      },
    );

    it.each(LOSES_ENQUIRIES)(
      "answers sender_left, changing nothing and asking nobody, once the co-host who sent it %s",
      async (_, loses) => {
        const profiles: string[][] = [];
        const built = await emailed(true, {
          sender: CO_HOST,
          profiles: async (ids) => {
            profiles.push([...ids]);
            return everyoneHasAProfile(ids);
          },
        });
        loses(built);
        const before = everythingIn(built);
        const res = await move(built.app, built.id);
        expect(res.status).toBe(201);
        expect(await jsonBody(res)).toMatchObject({
          enquiry: { id: built.id, routing: "email", createdBy: CO_HOST, senderLeft: true },
          outcome: "sender_left",
        });
        expect(everythingIn(built)).toEqual(before);
        expect(profiles).toEqual([]);

        const again = await send(built, { directoryVendorId: DV_CLAIMED });
        expect([again.status, await jsonBody(again)]).toMatchObject([
          201,
          { enquiry: { id: built.id, routing: "email" }, created: false },
        ]);
        expect(built.fakeZap.calls).toEqual([]);
      },
    );

    it.each<[string, OsnProfileDisplayResolver]>([
      ["names no profile", async () => new Map()],
      [
        "names a handle it keeps for a deleted account",
        async (ids) =>
          new Map(
            ids.map((id) => [
              id,
              { handle: "deleted_0123456789ab", displayName: null, avatarUrl: null },
            ]),
          ),
      ],
    ])(
      "answers sender_left, changing nothing, when osn-api %s for the co-host who sent it",
      async (_, profiles) => {
        const built = await emailed(true, { sender: CO_HOST, profiles });
        const before = everythingIn(built);
        const res = await move(built.app, built.id);
        expect([res.status, await jsonBody(res)]).toMatchObject([
          201,
          { enquiry: { id: built.id, routing: "email" }, outcome: "sender_left" },
        ]);
        expect({ ...everythingIn(built), billing: before.billing }).toEqual(before);
      },
    );

    it.each(LOSES_ENQUIRIES)(
      "opens no chat when the co-host who sent it %s while billing is being asked",
      async (_, loses) => {
        const built = await emailed(true, { sender: CO_HOST });
        beforeStatement(built.db, FLIP, () => {
          loses(built);
        });
        const res = await move(built.app, built.id);
        expect([res.status, await jsonBody(res)]).toMatchObject([201, { outcome: "sender_left" }]);
        expect(built.db.select().from(vendorEnquiries).all()).toEqual([built.row]);
        expect(built.fakeZap.calls).toEqual([]);
      },
    );

    describe("when the first email did not reach the vendor", () => {
      async function notTaken(reason: "rate_limited" | "api_unreachable") {
        const built = build(false);
        built.db.run(
          `UPDATE weddings SET display_name = 'Ada and Grace' WHERE id = '${BOOTSTRAP_WEDDING_ID}'`,
        );
        const appWith = (subscribed: boolean, layer: AppOptions["enquiryEmailLayer"]) => {
          const billing = fakeBillingBinding(vendorProAnswer(subscribed));
          const app = createApp(built.db, {
            osnTestKey: auth.key,
            enquiryZapClient: built.fakeZap.client,
            enquiryEmailLayer: layer!,
            billingBinding: billing.binding,
            vendorBillingEnforced: true,
            organiserEmailLookup: async (ids) => ({
              answered: true,
              emails: new Map(ids.map((id) => [id, COUPLE_EMAIL])),
            }),
          });
          return { app, billing };
        };
        const failing = Layer.succeed(EmailService, {
          send: () => Effect.fail(new EmailError({ reason })),
        });
        const first = { ...built, app: appWith(false, failing).app };
        expect((await send(first, { directoryVendorId: DV_CLAIMED })).status).toBe(201);
        const row = built.db.select().from(vendorEnquiries).get()!;
        expect(row).toMatchObject({ routing: "email", emailedAt: null });
        return { ...built, ...appWith(true, built.email.layer), id: row.id };
      }
      const outcomeOf = async (built: Pick<Built, "app"> & { id: string }) => {
        const res = await move(built.app, built.id);
        const body = (await res.json()) as { outcome?: string; error?: string };
        return [res.status, body.outcome ?? body.error];
      };
      const delivered = (built: Built) => ({
        chats: built.fakeZap.provisions.map((chat) => chat.title),
        emails: built.email
          .recorded()
          .map((sent) => [sent.to, JSON.stringify(sent).includes("Ada and Grace")]),
        recorded: built.db.select().from(vendorEnquirySends).get()?.emailAt?.toString(),
      });

      it("a refused one moves an hour later, with one email that names the wedding", async () => {
        const built = await notTaken("rate_limited");
        atMinute(60);
        expect(await outcomeOf(built)).toEqual([201, "moved"]);
        expect(delivered(built)).toEqual({
          chats: ["Ada and Grace"],
          emails: [["claimed@vendor.test", true]],
          recorded: instantAt(60).toString(),
        });
      });

      it("one that nobody answered for moves 24 hours after it went, and not before, when billing is not asked", async () => {
        const built = await notTaken("api_unreachable");
        setSystemTime(BEGINS + DAY * 60_000 - 1_000);
        expect(await outcomeOf(built)).toEqual([503, "move_undecided"]);
        expect(built.billing.calls).toEqual([]);
        expect(delivered(built)).toEqual({
          chats: [],
          emails: [],
          recorded: instantAt(0).toString(),
        });
        atMinute(DAY);
        expect(await outcomeOf(built)).toEqual([201, "moved"]);
        expect(delivered(built)).toEqual({
          chats: ["Ada and Grace"],
          emails: [["claimed@vendor.test", true]],
          recorded: instantAt(DAY).toString(),
        });
      });
    });

    it("takes no message: what a body holds goes nowhere", async () => {
      const built = await emailed(true);
      const res = await move(built.app, built.id, {
        profileId: BOOTSTRAP_OWNER,
        body: JSON.stringify({ message: "Another question", directoryVendorId: DV_OTHER }),
      });
      expect(res.status).toBe(201);
      expect(built.fakeZap.posted.map((message) => message.body)).toEqual([
        "Are you free on our date?",
      ]);
      expect(built.db.select().from(vendorEnquiries).all()).toHaveLength(1);
    });

    it("answers by_email, changing nothing, for an enquiry whose vendor does not subscribe", async () => {
      const built = await emailed(false);
      atMinute(5);
      const res = await move(built.app, built.id);
      expect(res.status).toBe(201);
      expect(await jsonBody(res)).toMatchObject({
        enquiry: { id: built.id, routing: "email" },
        outcome: "by_email",
      });
      expect(built.db.select().from(vendorEnquiries).all()).toEqual([built.row]);
      expect(built.fakeZap.calls).toEqual([]);
      expect(built.email.recorded()).toHaveLength(1);
    });

    it("answers by_email with the stored enquiry, asking nobody, once its listing has been deleted", async () => {
      const built = await emailed(true);
      built.db.delete(directoryVendors).where(eq(directoryVendors.id, DV_CLAIMED)).run();
      const before = everythingIn(built);
      expect(before.enquiries).toHaveLength(1);
      const res = await move(built.app, built.id);
      expect(res.status).toBe(201);
      expect(await jsonBody(res)).toMatchObject({
        enquiry: { id: built.id, routing: "email", directoryVendorId: DV_CLAIMED },
        outcome: "by_email",
      });
      expect(everythingIn(built)).toEqual(before);
    });

    it.each<[string, boolean]>([
      ["with vendor chat configured", true],
      ["without it", false],
    ])(
      "makes it wait for an owner, opening no chat, once nobody owns its listing, %s",
      async (_, chat) => {
        const built = await emailed(true);
        built.db
          .update(directoryVendors)
          .set({ ownerOrgId: null })
          .where(eq(directoryVendors.id, DV_CLAIMED))
          .run();
        const app = createApp(built.db, {
          osnTestKey: auth.key,
          enquiryZapClient: chat ? built.fakeZap.client : null,
          enquiryEmailLayer: built.email.layer,
          billingBinding: built.billing.binding,
          vendorBillingEnforced: true,
        });
        const res = await move(app, built.id);
        expect(res.status).toBe(201);
        expect(await jsonBody(res)).toMatchObject({
          enquiry: { routing: "thread", zapChatId: null },
          outcome: "moved",
        });
        expect(built.fakeZap.calls).toEqual([]);
        expect(built.billing.calls).toEqual([]);
        expect(built.db.select().from(vendorEnquiries).get()).toMatchObject({
          pendingBody: "Are you free on our date?",
          handoffUntil: null,
        });
      },
    );

    it("answers by_email for a closed enquiry, asking nobody", async () => {
      const built = await emailed(true);
      built.db.update(vendorEnquiries).set({ status: "closed" }).run();
      const res = await move(built.app, built.id);
      expect([res.status, await jsonBody(res)]).toMatchObject([201, { outcome: "by_email" }]);
      expect(built.billing.calls).toEqual([]);
    });

    describe("answers 503 move_undecided, changing nothing", () => {
      const undecided = async (built: Awaited<ReturnType<typeof emailed>>) => {
        const before = everythingIn(built);
        const res = await move(built.app, built.id);
        expect([res.status, await jsonBody(res)]).toEqual([503, { error: "move_undecided" }]);
        expect({ ...everythingIn(built), billing: before.billing }).toEqual(before);
      };

      it("while billing does not answer", async () => {
        const built = await emailed(null);
        await undecided(built);
        expect(built.billing.calls).not.toEqual([]);
      });

      it.each<[string, OsnProfileDisplayResolver]>([
        [
          "does not answer",
          async () => {
            throw new Error("osn-api is away");
          },
        ],
        [
          "answers with an error",
          async (_, options) => {
            options?.unanswered?.();
            return new Map();
          },
        ],
      ])("while osn-api %s", async (_, profiles) => {
        await undecided(await emailed(true, { sender: CO_HOST, profiles }));
      });

      const HELD = { emailedAt: null, emailDueAt: instantAt(15) };

      const SECOND = "wed_second";
      const emailedAboutAnother = (built: Awaited<ReturnType<typeof emailed>>, made: boolean) => {
        insertWedding(built.db, {
          id: SECOND,
          slug: SECOND,
          displayName: SECOND,
          owners: [made ? BOOTSTRAP_OWNER : OTHER_OWNER],
        });
        built.db.update(vendorEnquiries).set({ emailedAt: null }).run();
        built.db.update(vendorEnquirySends).set({ emailAt: null }).run();
        record(built, DV_CLAIMED, instantAt(-3 * DAY), instantAt(-60), SECOND);
      };

      it("while the vendor's last email is about another wedding its sender made", async () => {
        const built = await emailed(true);
        emailedAboutAnother(built, true);
        await undecided(built);
        expect(built.billing.calls).toEqual([]);
        atMinute(DAY - 60);
        const res = await move(built.app, built.id);
        expect([res.status, await jsonBody(res)]).toMatchObject([201, { outcome: "moved" }]);
        expect(built.email.recorded()).toHaveLength(2);
      });

      it("when that email goes while billing is being asked", async () => {
        const built = await emailed(true);
        emailedAboutAnother(built, true);
        built.db.delete(vendorEnquirySends).where(eq(vendorEnquirySends.weddingId, SECOND)).run();
        beforeStatement(built.db, FLIP, () => {
          record(built, DV_CLAIMED, instantAt(0), instantAt(0), SECOND);
        });
        const res = await move(built.app, built.id);
        expect([res.status, await jsonBody(res)]).toEqual([503, { error: "move_undecided" }]);
        expect(built.fakeZap.calls).toEqual([]);
      });

      it("but not when somebody else made the other wedding, or this enquiry's own email has gone", async () => {
        const theirs = await emailed(true);
        emailedAboutAnother(theirs, false);
        expect((await move(theirs.app, theirs.id)).status).toBe(201);
        const told = await emailed(true);
        emailedAboutAnother(told, true);
        told.db
          .update(vendorEnquiries)
          .set({ emailedAt: instantAt(0) })
          .run();
        expect((await move(told.app, told.id)).status).toBe(201);
      });

      it("while the daily run holds the enquiry, asking billing nothing", async () => {
        const built = await emailed(true);
        built.db.update(vendorEnquiries).set(HELD).run();
        await undecided(built);
        expect(built.billing.calls).toEqual([]);
      });

      it("when the daily run takes the enquiry while billing is being asked", async () => {
        const built = await emailed(true);
        beforeStatement(built.db, FLIP, () => {
          built.db.update(vendorEnquiries).set(HELD).run();
        });
        const res = await move(built.app, built.id);
        expect([res.status, await jsonBody(res)]).toEqual([503, { error: "move_undecided" }]);
        expect(built.fakeZap.calls).toEqual([]);
      });
    });

    it("answers 404, opening no chat, when the enquiry is deleted while billing is being asked", async () => {
      const built = await emailed(true);
      beforeStatement(built.db, FLIP, () => {
        built.db.delete(vendorEnquiries).run();
      });
      const res = await move(built.app, built.id);
      expect([res.status, await jsonBody(res)]).toEqual([404, { error: "enquiry_not_found" }]);
      expect(built.fakeZap.calls).toEqual([]);
    });

    it.each<[string, (built: Awaited<ReturnType<typeof emailed>>) => string]>([
      ["that never was", () => "enq_never"],
      [
        "that is gone",
        ({ db, id }) => {
          db.delete(vendorEnquiries).run();
          return id;
        },
      ],
      [
        "of another wedding",
        ({ db, id }) => {
          db.update(vendorEnquiries).set({ weddingId: OTHER_WEDDING_ID }).run();
          return id;
        },
      ],
    ])("answers 404 for an enquiry %s, changing and asking nothing", async (_, change) => {
      const built = await emailed(true);
      const id = change(built);
      const before = everythingIn(built);
      const res = await move(built.app, id);
      expect(res.status).toBe(404);
      expect(await jsonBody(res)).toEqual({ error: "enquiry_not_found" });
      expect(everythingIn(built)).toEqual(before);
    });

    it.each([
      ["someone who can only view the wedding", { profileId: VIEWER }, 403],
      ["a stranger", { profileId: OTHER_OWNER }, 403],
      ["no token", {}, 401],
    ] as const)("refuses %s, changing and asking nothing", async (_, init, status) => {
      const built = await emailed(true);
      const before = everythingIn(built);
      expect((await move(built.app, built.id, init)).status).toBe(status);
      expect(everythingIn(built)).toEqual(before);
    });

    it("spends the same per-user budget as a send", async () => {
      const built = await emailed(true, {
        limiter: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
      });
      expect((await send(built, { directoryVendorId: DV_CLAIMED })).status).toBe(201);
      expect((await move(built.app, built.id)).status).toBe(429);
    });

    it("answers 500 when the enquiry cannot be read", async () => {
      const built = await emailed(true);
      built.db.run("DROP TABLE vendor_enquiry_sends");
      const res = await move(built.app, built.id);
      expect(res.status).toBe(500);
      expect(await jsonBody(res)).toEqual({ error: "Internal error" });
    });
  });
});

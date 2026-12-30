import { beforeAll, describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  directoryVendors,
  vendorEnquiries,
  vendors,
  weddingHosts,
  weddings,
} from "@cire/db";
import { makeLogEmailLive } from "@shared/email";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { generateKeyPair } from "jose";

import { createApp } from "../../src/app";
import type { Db } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import { ENQUIRY_PAGE_MAX } from "../../src/lib/enquiry-page";
import type {
  OsnOrgMembershipResolver,
  OsnProfileDisplayResolver,
  OsnProfileOrgsResolver,
} from "../../src/services/osn-bridge";
import {
  type ChatMessagePage,
  createZapChatClient,
  type ZapChatClient,
  ZapChatRejected,
} from "../../src/services/zap-bridge";
import {
  appRequest,
  beforeStatement,
  boundParameterCount,
  jsonBody,
  recordStatements,
} from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { captureSpans } from "../test-helpers/capture-spans";
import { BAD_KEYS, fakeZapChats } from "../test-helpers/fake-zap";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { everyoneHasAProfile } from "../test-helpers/profiles";
import { insertWedding } from "../test-helpers/wedding";

const VENDOR = "usr_vendor";
const COLLEAGUE = "usr_colleague";

const ORG_OK = "org_ok";
const ORG_X = "org_x";

const VENDOR_MANY = "usr_vendor_many";

const DV_CLAIMED = "dv_claimed";
const DV_OTHER = "dv_other";

const COUPLE = "usr_couple";
const OTHER_OWNER = "usr_bob";
const OTHER_WEDDING_ID = "wed_other";

const stubOrgMembership: OsnOrgMembershipResolver = async (orgId, profileId) => {
  if (orgId === ORG_OK && profileId === VENDOR) return "admin";
  if (orgId === ORG_OK && profileId === COLLEAGUE) return "member";
  return null;
};

function orgSummary(id: string, handle: string, name: string) {
  return {
    id,
    handle,
    name,
    description: null,
    avatarUrl: null,
    ownerId: VENDOR,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

const stubProfileOrgs: OsnProfileOrgsResolver = async (profileId) => {
  if (profileId === VENDOR) return [orgSummary(ORG_OK, "ok-events", "OK Events")];
  if (profileId === VENDOR_MANY) {
    return [
      orgSummary(ORG_OK, "ok-events", "OK Events"),
      ...Array.from({ length: 99 }, (_, i) =>
        orgSummary(`org_filler_${i}`, `filler-${i}`, "Filler"),
      ),
    ];
  }
  return [];
};

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

function makeFakeZap() {
  const zap = fakeZapChats();
  zap.hold("chat_seeded", [COUPLE]);
  return zap;
}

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
}

function seedListings(db: Db) {
  const now = Temporal.Now.instant();
  db.insert(directoryVendors)
    .values([
      {
        id: DV_CLAIMED,
        ownerOrgId: ORG_OK,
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
        leadForwardEmail: null,
        claimedByProfileId: VENDOR,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: DV_OTHER,
        ownerOrgId: ORG_X,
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
        claimedByProfileId: "usr_other_vendor",
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();
}

interface BuildOpts {
  zap?: ZapChatClient | null;
  enquiryLimiter?: ReturnType<typeof createRateLimiter>;
  enquiryReadLimiter?: ReturnType<typeof createRateLimiter>;
  profileOrgs?: OsnProfileOrgsResolver;
  orgMembership?: OsnOrgMembershipResolver;
  displays?: OsnProfileDisplayResolver;
}

function buildApp(opts: BuildOpts = {}) {
  const db = createDb(":memory:");
  seedDb(db);
  seedOtherWedding(db);
  seedListings(db);
  const email = makeLogEmailLive();
  const fake = makeFakeZap();
  const zap = opts.zap === undefined ? fake.client : opts.zap;
  const app = createApp(db, {
    osnTestKey: auth.key,
    orgMembership: opts.orgMembership ?? stubOrgMembership,
    profileOrgs: opts.profileOrgs ?? stubProfileOrgs,
    enquiryZapClient: zap,
    enquiryEmailLayer: email.layer,
    ...(opts.displays ? { resolveOsnProfileDisplays: opts.displays } : {}),
    ...(opts.enquiryLimiter ? { enquiryLimiter: opts.enquiryLimiter } : {}),
    ...(opts.enquiryReadLimiter ? { enquiryReadLimiter: opts.enquiryReadLimiter } : {}),
  });
  return { db, app, email, fakeZap: fake };
}

async function req(
  app: ReturnType<typeof buildApp>["app"],
  method: string,
  path: string,
  profileId?: string,
  body?: unknown,
) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (profileId) headers.Authorization = `Bearer ${await auth.sign(profileId)}`;
  return appRequest(app, path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function seedProvisionedEnquiry(
  db: Db,
  opts: {
    directoryVendorId?: string;
    weddingId?: string;
    vendorId?: string;
    enquiryId?: string;
    lastMessageAt?: Temporal.Instant;
  } = {},
) {
  const now = Temporal.Now.instant();
  const lastMessageAt = opts.lastMessageAt ?? now;
  const directoryVendorId = opts.directoryVendorId ?? DV_CLAIMED;
  const weddingId = opts.weddingId ?? BOOTSTRAP_WEDDING_ID;
  const vendorId = opts.vendorId ?? `ven_${crypto.randomUUID()}`;
  const enquiryId = opts.enquiryId ?? `enq_${crypto.randomUUID()}`;
  db.insert(vendors)
    .values({
      id: vendorId,
      weddingId,
      directoryVendorId,
      name: "CRM Vendor",
      category: "photography",
      status: "researching",
      contactName: null,
      email: null,
      phone: null,
      notes: null,
      quotedMinor: null,
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(vendorEnquiries)
    .values({
      id: enquiryId,
      weddingId,
      directoryVendorId,
      vendorId,
      zapChatId: "chat_seeded",
      pendingBody: null,
      status: "open",
      createdBy: COUPLE,
      quotedMinor: null,
      lastMessageAt: lastMessageAt,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  return { directoryVendorId, weddingId, vendorId, enquiryId };
}

function seedManyWeddingsEnquiring(db: Db, count: number): string[] {
  const ids: string[] = [];
  for (let n = 0; n < count; n++) {
    const weddingId = `wed_many_${n}`;
    insertWedding(db, { id: weddingId, slug: `many-${n}`, displayName: `Couple ${n}` });
    const { enquiryId } = seedProvisionedEnquiry(db, {
      directoryVendorId: DV_CLAIMED,
      weddingId,
      enquiryId: `enq_many_${String(n).padStart(3, "0")}`,
      lastMessageAt: Temporal.Instant.fromEpochMilliseconds((1_780_000_000 + n) * 1000),
    });
    ids.push(enquiryId);
  }
  return ids;
}

describe("GET /api/vendor/enquiries", () => {
  it("is 401 without a token", async () => {
    const { app } = buildApp();
    const res = await req(app, "GET", "/api/vendor/enquiries");
    expect(res.status).toBe(401);
  });

  it("lists only enquiries on the caller's own org's listings (scoped, not full scan)", async () => {
    const { app, db } = buildApp();
    const mine = seedProvisionedEnquiry(db, { directoryVendorId: DV_CLAIMED });
    seedProvisionedEnquiry(db, {
      directoryVendorId: DV_OTHER,
      weddingId: OTHER_WEDDING_ID,
      enquiryId: "enq_foreign",
    });

    const res = await req(app, "GET", "/api/vendor/enquiries", VENDOR);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      enquiries: { id: string; directoryVendorId: string; weddingName: string }[];
    };
    expect(body.enquiries).toHaveLength(1);
    expect(body.enquiries[0]!.id).toBe(mine.enquiryId);
    expect(body.enquiries.every((e) => e.directoryVendorId === DV_CLAIMED)).toBe(true);
    const item = body.enquiries[0] as {
      id: string;
      directoryVendorId: string;
      weddingName: string;
    };
    expect(typeof item.weddingName).toBe("string");
    expect(item.weddingName.length).toBeGreaterThan(0);
  });

  it("says the caller can reply to an enquiry with a chat, whoever claimed the listing, and to none without", async () => {
    const { app, db } = buildApp();
    seedProvisionedEnquiry(db);
    const canReply = async (claimedByProfileId: string | null, zapChatId: string | null) => {
      db.update(directoryVendors)
        .set({ claimedByProfileId })
        .where(eq(directoryVendors.id, DV_CLAIMED))
        .run();
      db.update(vendorEnquiries).set({ zapChatId }).run();
      const res = await req(app, "GET", "/api/vendor/enquiries", VENDOR);
      const { enquiries } = (await res.json()) as { enquiries: Record<string, unknown>[] };
      expect(JSON.stringify(enquiries)).not.toContain("usr_someone");
      return enquiries.map((e) => e.canReply);
    };
    for (const claimant of [VENDOR, "usr_someone", null]) {
      // eslint-disable-next-line no-await-in-loop
      expect(await canReply(claimant, "chat_seeded")).toEqual([true]);
      // eslint-disable-next-line no-await-in-loop
      expect(await canReply(claimant, null)).toEqual([false]);
    }
  });

  it("gives each enquiry its own wedding's currency", async () => {
    const { app, db } = buildApp();
    const now = Temporal.Now.instant();
    for (const currency of ["JPY", "KWD"]) {
      const weddingId = `wed_${currency}`;
      insertWedding(db, {
        id: weddingId,
        slug: weddingId.toLowerCase().replace("_", "-"),
        displayName: `${currency} Wedding`,
        currency,
        createdAt: now,
        updatedAt: now,
        owners: [COUPLE],
      });
      seedProvisionedEnquiry(db, { weddingId, enquiryId: `enq_${currency}` });
    }
    const res = await req(app, "GET", "/api/vendor/enquiries", VENDOR);
    const body = (await res.json()) as { enquiries: { id: string; currency: string }[] };
    expect(Object.fromEntries(body.enquiries.map((e) => [e.id, e.currency]))).toEqual({
      enq_JPY: "JPY",
      enq_KWD: "KWD",
    });
  });

  it("binds the caller's org ids as one parameter, however many orgs they are in", async () => {
    const { app, db } = buildApp();
    const mine = seedProvisionedEnquiry(db, { directoryVendorId: DV_CLAIMED });

    const statements = recordStatements(db);
    const res = await req(app, "GET", "/api/vendor/enquiries", VENDOR_MANY);

    expect(res.status).toBe(200);
    const body = (await res.json()) as { enquiries: { id: string }[] };
    expect(body.enquiries.map((e) => e.id)).toEqual([mine.enquiryId]);
    const reads = statements.filter((s) =>
      s.sql.includes('"directory_vendors"."owner_org_id" in ('),
    );
    expect(reads).toHaveLength(1);
    expect(boundParameterCount(reads[0]!.sql)).toBe(1);
  });

  it("never answers more than a page, however large the limit asked for", async () => {
    const { app, db } = buildApp();
    seedManyWeddingsEnquiring(db, ENQUIRY_PAGE_MAX + 1);

    const res = await req(app, "GET", "/api/vendor/enquiries?limit=999", VENDOR);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { enquiries: { id: string }[]; nextCursor: string | null };
    expect(body.enquiries).toHaveLength(ENQUIRY_PAGE_MAX);
    expect(body.nextCursor).not.toBeNull();
  });

  it("pages by nextCursor through the caller's enquiries only, each once, newest first", async () => {
    const { app, db } = buildApp();
    const mine = seedManyWeddingsEnquiring(db, 5);
    for (let n = 0; n < 5; n++) {
      seedProvisionedEnquiry(db, {
        directoryVendorId: DV_OTHER,
        weddingId: `wed_many_${n}`,
        enquiryId: `enq_foreign_${n}`,
        lastMessageAt: Temporal.Instant.fromEpochMilliseconds((1_790_000_000 + n) * 1000),
      });
    }

    const seen: string[] = [];
    let path = "/api/vendor/enquiries?limit=2";
    for (let pages = 1; ; pages++) {
      // eslint-disable-next-line no-await-in-loop
      const res = await req(app, "GET", path, VENDOR);
      expect(res.status).toBe(200);
      // eslint-disable-next-line no-await-in-loop
      const body = (await res.json()) as { enquiries: { id: string }[]; nextCursor: string | null };
      expect(body.enquiries.length).toBeLessThanOrEqual(2);
      seen.push(...body.enquiries.map((e) => e.id));
      if (body.nextCursor === null) break;
      expect(pages).toBeLessThan(5);
      path = `/api/vendor/enquiries?limit=2&cursor=${encodeURIComponent(body.nextCursor)}`;
    }
    expect(seen).toEqual(mine.toReversed());
  });

  it("is 401 for a bearer that is not a token", async () => {
    const { app } = buildApp();
    const res = await appRequest(app, "/api/vendor/enquiries", {
      headers: { Authorization: "Bearer not-a-token" },
    });
    expect(res.status).toBe(401);
  });

  it("answers 500, and no rows, when the inbox cannot be read", async () => {
    const { app, db } = buildApp();
    seedProvisionedEnquiry(db, { directoryVendorId: DV_CLAIMED });
    db.run("DROP TABLE vendor_enquiries");
    const res = await req(app, "GET", "/api/vendor/enquiries", VENDOR);
    expect(res.status).toBe(500);
    expect(await jsonBody(res)).toEqual({ error: "Internal error" });
  });

  it("answers 500 when the caller's organisations cannot be read", async () => {
    const { app } = buildApp({ profileOrgs: () => Promise.reject(new Error("osn down")) });
    const res = await req(app, "GET", "/api/vendor/enquiries", VENDOR);
    expect(res.status).toBe(500);
    expect(await jsonBody(res)).toEqual({ error: "Internal error" });
  });

  it("refuses a cursor it did not write with 400 invalid_cursor", async () => {
    const { app } = buildApp();
    const res = await req(app, "GET", "/api/vendor/enquiries?cursor=page-two", VENDOR);
    expect(res.status).toBe(400);
    expect(await jsonBody(res)).toEqual({ error: "invalid_cursor" });
  });

  it("fails closed to an empty list when the caller resolves to no orgs", async () => {
    const { app, db } = buildApp();
    seedProvisionedEnquiry(db, { directoryVendorId: DV_CLAIMED });
    seedProvisionedEnquiry(db, {
      directoryVendorId: DV_OTHER,
      weddingId: OTHER_WEDDING_ID,
      enquiryId: "enq_foreign",
    });

    const res = await req(app, "GET", "/api/vendor/enquiries", OTHER_OWNER);
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ enquiries: [], nextCursor: null });
  });
});

describe("GET /api/vendor/enquiries/:id/messages", () => {
  it("returns 404 for an enquiry outside the caller's org (cross-tenant)", async () => {
    const { app, db } = buildApp();
    const foreign = seedProvisionedEnquiry(db, {
      directoryVendorId: DV_OTHER,
      weddingId: OTHER_WEDDING_ID,
      enquiryId: "enq_foreign",
    });
    const res = await req(
      app,
      "GET",
      `/api/vendor/enquiries/${foreign.enquiryId}/messages`,
      VENDOR,
    );
    expect(res.status).toBe(404);
  });

  it("returns the thread for the caller's own enquiry", async () => {
    const { app, db, fakeZap } = buildApp();
    const mine = seedProvisionedEnquiry(db);
    await fakeZap.client.sendC2bMessage("chat_seeded", {
      senderProfileId: COUPLE,
      body: "hi vendor",
      side: "consumer",
    });
    const res = await req(app, "GET", `/api/vendor/enquiries/${mine.enquiryId}/messages`, VENDOR);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { messages: { body: string }[] };
    expect(body.messages.map((m) => m.body)).toContain("hi vendor");
  });

  it("is 401 with no credential or a session that is not live, asking Zap nothing, and 200 with one that is", async () => {
    const { app, db, fakeZap } = buildApp();
    const { enquiryId } = seedProvisionedEnquiry(db);
    const read = (headers: Record<string, string> = {}) =>
      appRequest(app, `/api/vendor/enquiries/${enquiryId}/messages`, { headers });
    expect((await read()).status).toBe(401);
    expect((await read({ Cookie: `cire_org_session=${"0".repeat(64)}` })).status).toBe(401);
    expect(fakeZap.calls).toEqual([]);

    const live = `cire_org_session=${await seedOrganiserSession(db, VENDOR)}`;
    expect((await read({ Cookie: live })).status).toBe(200);
  });

  it("asks Zap for the messages while osn-api is still asked for the role", async () => {
    const fake = makeFakeZap();
    let asked!: () => void;
    const zapAsked = new Promise<void>((resolve) => (asked = resolve));
    const { app, db } = buildApp({
      zap: {
        ...fake.client,
        listC2bMessages: (...args) => {
          asked();
          return fake.client.listC2bMessages(...args);
        },
      },
      orgMembership: async (orgId, profileId) => {
        await zapAsked;
        return stubOrgMembership(orgId, profileId);
      },
    });
    const { enquiryId } = seedProvisionedEnquiry(db);
    const res = await req(app, "GET", `/api/vendor/enquiries/${enquiryId}/messages`, VENDOR);
    expect(res.status).toBe(200);
  });

  it.each<[string, () => Promise<ChatMessagePage>]>([
    [
      "answers",
      async () => ({
        messages: [
          { id: "m1", senderProfileId: COUPLE, body: "secret", createdAt: 1, side: "consumer" },
        ],
      }),
    ],
    ["fails", () => Promise.reject(new Error("secret: zap-api returned 503"))],
    ["has lost the chat", () => Promise.reject(new ZapChatRejected(404, "secret"))],
    ["never answers", () => new Promise(() => {})],
  ])(
    "is the same 404 for someone with no role when Zap %s, with no word of it logged",
    async (_, answer) => {
      const named: string[] = [];
      const { app, db } = buildApp({
        zap: { ...makeFakeZap().client, listC2bMessages: answer },
        displays: async (ids) => {
          named.push(...ids);
          return new Map();
        },
      });
      const { enquiryId } = seedProvisionedEnquiry(db);
      let res: Response | undefined;
      const logs = await captureLogs(async () => {
        res = await req(app, "GET", `/api/vendor/enquiries/${enquiryId}/messages`, "usr_stranger");
        await Bun.sleep(5);
      });
      expect(res!.status).toBe(404);
      expect(await res!.json()).toEqual({ error: "enquiry_not_found" });
      expect(logs).not.toContain("secret");
      expect(logs).not.toContain(enquiryId);
      expect(named).toEqual([]);
    },
  );

  it("is 503 vendor_chat_unavailable when Zap does not answer", async () => {
    const { app, db } = buildApp({
      zap: {
        ...makeFakeZap().client,
        listC2bMessages: () => Promise.reject(new DOMException("timed out", "TimeoutError")),
      },
    });
    const { enquiryId } = seedProvisionedEnquiry(db);
    let res: Response | undefined;
    await captureLogs(async () => {
      res = await req(app, "GET", `/api/vendor/enquiries/${enquiryId}/messages`, VENDOR);
    });
    expect(res!.status).toBe(503);
    expect(await res!.json()).toEqual({ error: "vendor_chat_unavailable" });
  });
});

describe("the vendor's read budget", () => {
  it("is one budget for the inbox and its threads, per user, apart from the writes'", async () => {
    const one = () => createRateLimiter({ maxRequests: 1, windowMs: 60_000 });
    const { app, db, fakeZap } = buildApp({ enquiryReadLimiter: one(), enquiryLimiter: one() });
    const thread = `/api/vendor/enquiries/${seedProvisionedEnquiry(db).enquiryId}/messages`;
    const status = async (method: string, path: string, profileId: string, body?: unknown) =>
      (await req(app, method, path, profileId, body)).status;

    expect(await status("GET", "/api/vendor/enquiries", VENDOR)).toBe(200);
    expect(await status("GET", "/api/vendor/enquiries", VENDOR)).toBe(429);
    expect(await status("GET", thread, VENDOR)).toBe(429);
    expect(fakeZap.calls).toEqual([]);

    expect(await status("GET", thread, COLLEAGUE)).toBe(200);
    expect(await status("POST", thread, VENDOR, { message: "Hello" })).toBe(201);
    expect(await status("POST", thread, VENDOR, { message: "Hello" })).toBe(429);
  });
});

describe("POST /api/vendor/enquiries/:id/quote", () => {
  it("sets vendors.quoted_minor + enquiry.quoted_minor + status quoted → 201", async () => {
    const { app, db } = buildApp();
    const mine = seedProvisionedEnquiry(db);

    const res = await req(app, "POST", `/api/vendor/enquiries/${mine.enquiryId}/quote`, VENDOR, {
      amountMinor: 250_000,
      currency: "AUD",
      seenMinor: null,
      note: "Full-day coverage",
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { enquiry: { quotedMinor: number; status: string } };
    expect(body.enquiry.quotedMinor).toBe(250_000);
    expect(body.enquiry.status).toBe("quoted");

    const enqRow = db
      .select()
      .from(vendorEnquiries)
      .where(eq(vendorEnquiries.id, mine.enquiryId))
      .get();
    expect(enqRow!.quotedMinor).toBe(250_000);
    expect(enqRow!.status).toBe("quoted");

    const venRow = db.select().from(vendors).where(eq(vendors.id, mine.vendorId)).get();
    expect(venRow!.quotedMinor).toBe(250_000);
  });

  it("is 404 for a cross-tenant enquiry", async () => {
    const { app, db } = buildApp();
    const foreign = seedProvisionedEnquiry(db, {
      directoryVendorId: DV_OTHER,
      weddingId: OTHER_WEDDING_ID,
      enquiryId: "enq_foreign",
    });
    const res = await req(app, "POST", `/api/vendor/enquiries/${foreign.enquiryId}/quote`, VENDOR, {
      amountMinor: 100,
      currency: "AUD",
      seenMinor: null,
    });
    expect(res.status).toBe(404);
  });

  it("formats the quote in the wedding's own currency (USD, not hardcoded AUD)", async () => {
    const { app, db, fakeZap } = buildApp();
    const now = Temporal.Now.instant();
    const usdWeddingId = "wed_usd";
    insertWedding(db, {
      id: usdWeddingId,
      slug: "usd-wedding",
      displayName: "USD Wedding",
      currency: "USD",
      createdAt: now,
      updatedAt: now,
      owners: [COUPLE],
    });
    const mine = seedProvisionedEnquiry(db, {
      weddingId: usdWeddingId,
      enquiryId: "enq_usd",
    });

    const res = await req(app, "POST", `/api/vendor/enquiries/${mine.enquiryId}/quote`, VENDOR, {
      amountMinor: 250_000,
      currency: "USD",
      seenMinor: null,
    });
    expect(res.status).toBe(201);

    const chatMessages = fakeZap.messagesByChat.get("chat_seeded") ?? [];
    const quoteMsg = chatMessages.find((m) => m.body.startsWith("Quote:"));
    expect(quoteMsg).toBeDefined();
    expect(quoteMsg!.body).toContain("$2,500.00");
    expect(quoteMsg!.body).not.toContain("A$");
  });

  const stored = (
    db: ReturnType<typeof buildApp>["db"],
    ids: { enquiryId: string; vendorId: string },
  ) => {
    const enquiry = db
      .select()
      .from(vendorEnquiries)
      .where(eq(vendorEnquiries.id, ids.enquiryId))
      .get()!;
    const vendor = db.select().from(vendors).where(eq(vendors.id, ids.vendorId)).get()!;
    return [enquiry.quotedMinor, enquiry.status, vendor.quotedMinor];
  };

  it("is 409 with the wedding's currency when the quote names another, and stores nothing", async () => {
    const { app, db, fakeZap } = buildApp();
    const mine = seedProvisionedEnquiry(db);
    db.update(weddings).set({ currency: "JPY" }).where(eq(weddings.id, BOOTSTRAP_WEDDING_ID)).run();

    const url = `/api/vendor/enquiries/${mine.enquiryId}/quote`;
    const refused = await req(app, "POST", url, VENDOR, {
      amountMinor: 50_000,
      currency: "AUD",
      seenMinor: null,
    });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: "quote_currency_changed", currency: "JPY" });
    expect(stored(db, mine)).toEqual([null, "open", null]);
    expect(fakeZap.messagesByChat.get("chat_seeded") ?? []).toEqual([]);

    const sent = await req(app, "POST", url, VENDOR, {
      amountMinor: 500,
      currency: "JPY",
      seenMinor: null,
    });
    expect(sent.status).toBe(201);
    expect(stored(db, mine)).toEqual([500, "quoted", 500]);
  });

  it("is 409 with the stored price when a colleague's was stored while this one was being sent", async () => {
    const { app, db, fakeZap } = buildApp();
    const mine = seedProvisionedEnquiry(db);
    beforeStatement(db, /^update "vendor_enquiries" set .*"quoted_minor"/, () => {
      db.update(vendorEnquiries).set({ quotedMinor: 90_000, status: "quoted" }).run();
      db.update(vendors).set({ quotedMinor: 90_000 }).run();
    });
    const url = `/api/vendor/enquiries/${mine.enquiryId}/quote`;
    const refused = await req(app, "POST", url, VENDOR, {
      amountMinor: 80_000,
      currency: "AUD",
      seenMinor: null,
    });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: "quote_changed", quotedMinor: 90_000 });
    expect(stored(db, mine)).toEqual([90_000, "quoted", 90_000]);
    expect(fakeZap.posted).toEqual([]);
  });

  it("is 400 for a note or an amount past its limit, and takes both at it", async () => {
    const { app, db } = buildApp();
    const mine = seedProvisionedEnquiry(db);
    const url = `/api/vendor/enquiries/${mine.enquiryId}/quote`;
    const send = async (amountMinor: number, note: string) =>
      (await req(app, "POST", url, VENDOR, { amountMinor, currency: "AUD", seenMinor: null, note }))
        .status;
    expect(await send(100, "n".repeat(2001))).toBe(400);
    expect(await send(9_000_000_000_001, "")).toBe(400);
    expect(stored(db, mine)).toEqual([null, "open", null]);
    expect(await send(9_000_000_000_000, "n".repeat(2000))).toBe(201);
  });

  it("is 400 for a quote that names no currency, or something that is not a code", async () => {
    const { app, db } = buildApp();
    const mine = seedProvisionedEnquiry(db);
    const url = `/api/vendor/enquiries/${mine.enquiryId}/quote`;
    for (const currency of [undefined, "", "aud", "AUDS", 36]) {
      const res = await req(app, "POST", url, VENDOR, {
        amountMinor: 100,
        currency,
        seenMinor: null,
      });
      expect({ currency, status: res.status }).toEqual({ currency, status: 400 });
    }
    expect(stored(db, mine)).toEqual([null, "open", null]);
  });

  it("is 400 for a quote that does not say which price its sender saw, storing and sending nothing", async () => {
    const { app, db, fakeZap } = buildApp({ enquiryLimiter: roomy() });
    const mine = seedProvisionedEnquiry(db);
    const url = `/api/vendor/enquiries/${mine.enquiryId}/quote`;
    for (const seenMinor of [undefined, "100", 1.5, -1]) {
      // eslint-disable-next-line no-await-in-loop
      const res = await req(app, "POST", url, VENDOR, {
        amountMinor: 100,
        currency: "AUD",
        seenMinor,
      });
      expect({ seenMinor, status: res.status }).toEqual({ seenMinor, status: 400 });
    }
    expect(stored(db, mine)).toEqual([null, "open", null]);
    expect(fakeZap.calls).toEqual([]);
  });

  it("replaces the price its sender read in the thread, and no other", async () => {
    const { app, db } = buildApp({ enquiryLimiter: roomy() });
    const mine = seedProvisionedEnquiry(db);
    const base = `/api/vendor/enquiries/${mine.enquiryId}`;
    const seen = async () =>
      (
        (await (await req(app, "GET", `${base}/messages`, VENDOR)).json()) as {
          quotedMinor: unknown;
        }
      ).quotedMinor;
    const quote = async (amountMinor: number, seenMinor: unknown) =>
      (await req(app, "POST", `${base}/quote`, VENDOR, { amountMinor, currency: "AUD", seenMinor }))
        .status;
    expect(await seen()).toBeNull();
    expect(await quote(80_000, null)).toBe(201);
    expect(await quote(90_000, null)).toBe(409);
    expect(await seen()).toBe(80_000);
    expect(await quote(90_000, 80_000)).toBe(201);
    expect(stored(db, mine)).toEqual([90_000, "quoted", 90_000]);
  });
});

const roomy = () => createRateLimiter({ maxRequests: 100, windowMs: 60_000 });

describe("POST /api/vendor/enquiries/:id/messages (reply)", () => {
  it("appends a reply → 201", async () => {
    const { app, db } = buildApp();
    const mine = seedProvisionedEnquiry(db);
    const res = await req(app, "POST", `/api/vendor/enquiries/${mine.enquiryId}/messages`, VENDOR, {
      message: "Thanks for reaching out!",
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { message: { body: string } };
    expect(body.message.body).toBe("Thanks for reaching out!");
  });

  it("answers a vendor's reply with the message alone, and nothing of the couple's row", async () => {
    const { app, db } = buildApp();
    const { enquiryId } = seedProvisionedEnquiry(db);
    const res = await req(app, "POST", `/api/vendor/enquiries/${enquiryId}/messages`, VENDOR, {
      message: "Thanks for reaching out!",
    });
    expect(Object.keys((await res.json()) as object)).toEqual(["message"]);
  });

  it("is 404 when the couple delete the enquiry while the reply is on its way", async () => {
    const { app, db } = buildApp();
    const { enquiryId } = seedProvisionedEnquiry(db);
    beforeStatement(db, /^update "vendor_enquiries" set .*"last_message_at"/, () => {
      db.delete(vendorEnquiries).where(eq(vendorEnquiries.id, enquiryId)).run();
    });
    const res = await req(app, "POST", `/api/vendor/enquiries/${enquiryId}/messages`, VENDOR, {
      message: "Thanks for reaching out!",
    });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "enquiry_not_found" });
  });

  it("is 404 for a cross-tenant enquiry", async () => {
    const { app, db } = buildApp();
    const foreign = seedProvisionedEnquiry(db, {
      directoryVendorId: DV_OTHER,
      weddingId: OTHER_WEDDING_ID,
      enquiryId: "enq_foreign",
    });
    const path = `/api/vendor/enquiries/${foreign.enquiryId}/messages`;
    expect((await req(app, "POST", path, VENDOR, { message: "Hello" })).status).toBe(404);
  });

  it("is 400 for a message past 8,000 characters, sending and storing nothing, and takes one at the limit", async () => {
    const { app, db, fakeZap } = buildApp();
    const { enquiryId } = seedProvisionedEnquiry(db);
    const path = `/api/vendor/enquiries/${enquiryId}/messages`;
    const before = db.select().from(vendorEnquiries).all();
    const refused = await req(app, "POST", path, VENDOR, { message: "a".repeat(8_001) });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ error: "Missing or invalid fields" });
    expect(fakeZap.calls).toEqual([]);
    expect(db.select().from(vendorEnquiries).all()).toEqual(before);

    const taken = await req(app, "POST", path, VENDOR, { message: "a".repeat(8_000) });
    expect(taken.status).toBe(201);
  });

  it.each([
    { route: "messages", body: { message: "Thanks for reaching out!" } },
    { route: "quote", body: { amountMinor: 250_000, currency: "AUD", seenMinor: null } },
  ])(
    "$route under one key twice is one message, and both answers carry it",
    async ({ route, body }) => {
      const { app, db, fakeZap } = buildApp({ enquiryLimiter: roomy() });
      const { enquiryId } = seedProvisionedEnquiry(db);
      const send = async () => {
        const res = await req(app, "POST", `/api/vendor/enquiries/${enquiryId}/${route}`, VENDOR, {
          ...body,
          key: "draft_1-A",
        });
        return [res.status, ((await res.json()) as { message: { id: string } }).message.id];
      };
      const first = await send();
      expect(first).toEqual([201, fakeZap.messagesByChat.get("chat_seeded")!.at(-1)!.id]);
      expect(await send()).toEqual(first);
      expect(fakeZap.posted).toHaveLength(1);
    },
  );

  it.each([
    { route: "messages", body: { message: "Hello" } },
    { route: "quote", body: { amountMinor: 100, currency: "AUD", seenMinor: null } },
  ])("$route is 400 for a key that is no key, sending nothing", async ({ route, body }) => {
    const { app, db, fakeZap } = buildApp({ enquiryLimiter: roomy() });
    const { enquiryId } = seedProvisionedEnquiry(db);
    const path = `/api/vendor/enquiries/${enquiryId}/${route}`;
    for (const key of BAD_KEYS) {
      // eslint-disable-next-line no-await-in-loop
      expect((await req(app, "POST", path, VENDOR, { ...body, key })).status).toBe(400);
    }
    expect(fakeZap.calls).toEqual([]);
    expect((await req(app, "POST", path, VENDOR, { ...body, key: "a".repeat(64) })).status).toBe(
      201,
    );
  });

  it.each([
    { route: "messages", body: { message: "Hello" } },
    { route: "quote", body: { amountMinor: 100, currency: "AUD", seenMinor: null } },
  ])(
    "$route is 413 for a body past 64 KB, sending and storing nothing",
    async ({ route, body }) => {
      const { app, db, fakeZap } = buildApp({ enquiryLimiter: roomy() });
      const { enquiryId } = seedProvisionedEnquiry(db);
      const before = db.select().from(vendorEnquiries).all();
      const path = `/api/vendor/enquiries/${enquiryId}/${route}`;
      const res = await req(app, "POST", path, VENDOR, { ...body, padding: "a".repeat(65_536) });
      expect(res.status).toBe(413);
      expect(await res.json()).toEqual({ error: "Payload too large" });
      expect(fakeZap.calls).toEqual([]);
      expect(db.select().from(vendorEnquiries).all()).toEqual(before);
    },
  );

  it("takes the longest message with every character escaped", async () => {
    const { app, db, fakeZap } = buildApp({ enquiryLimiter: roomy() });
    const { enquiryId } = seedProvisionedEnquiry(db);
    const res = await appRequest(app, `/api/vendor/enquiries/${enquiryId}/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${await auth.sign(VENDOR)}`,
      },
      body: `{"message":"${"\\u4e16".repeat(8_000)}"}`,
    });
    expect(res.status).toBe(201);
    expect(fakeZap.posted.map((m) => m.body)).toEqual(["\u4e16".repeat(8_000)]);
  });

  it("is 429 once the per-user write limit is exceeded", async () => {
    const { app, db } = buildApp({
      enquiryLimiter: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
    });
    const mine = seedProvisionedEnquiry(db);
    const first = await req(
      app,
      "POST",
      `/api/vendor/enquiries/${mine.enquiryId}/messages`,
      VENDOR,
      {
        message: "one",
      },
    );
    expect(first.status).toBe(201);
    const second = await req(
      app,
      "POST",
      `/api/vendor/enquiries/${mine.enquiryId}/messages`,
      VENDOR,
      { message: "two" },
    );
    expect(second.status).toBe(429);
  });
});

describe("who may reply and quote (POST /api/vendor/enquiries/:id/messages and /quote)", () => {
  const writes = [
    { route: "messages", body: { message: "Hello" } },
    { route: "quote", body: { amountMinor: 100, currency: "AUD", seenMinor: null } },
  ];
  const send = (
    app: ReturnType<typeof buildApp>["app"],
    path: string,
    body: unknown,
    headers: Record<string, string> = {},
  ) =>
    appRequest(app, path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  const rows = (db: Db) => [
    db.select().from(vendorEnquiries).all(),
    db.select().from(vendors).all(),
  ];

  it.each(writes)(
    "$route is 401 with no credential or a session that is not live, and 201 with one that is",
    async ({ route, body }) => {
      const { app, db, fakeZap } = buildApp({ enquiryLimiter: roomy() });
      const mine = seedProvisionedEnquiry(db);
      const path = `/api/vendor/enquiries/${mine.enquiryId}/${route}`;
      const before = rows(db);
      expect((await send(app, path, body)).status).toBe(401);
      const dead = `cire_org_session=${"0".repeat(64)}`;
      expect((await send(app, path, body, { Cookie: dead })).status).toBe(401);
      expect(rows(db)).toEqual(before);
      expect(fakeZap.messagesByChat.get("chat_seeded") ?? []).toEqual([]);

      const live = `cire_org_session=${await seedOrganiserSession(db, VENDOR)}`;
      expect((await send(app, path, body, { Cookie: live })).status).toBe(201);
    },
  );

  it.each(writes)(
    "$route is 409 awaiting_vendor while a listing nobody claimed has no chat",
    async ({ route, body }) => {
      const { app, db, fakeZap } = buildApp({ enquiryLimiter: roomy() });
      const mine = seedProvisionedEnquiry(db);
      db.update(vendorEnquiries).set({ zapChatId: null }).run();
      db.update(directoryVendors)
        .set({ claimedByProfileId: null })
        .where(eq(directoryVendors.id, DV_CLAIMED))
        .run();
      const before = rows(db);
      const res = await req(
        app,
        "POST",
        `/api/vendor/enquiries/${mine.enquiryId}/${route}`,
        VENDOR,
        body,
      );
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "awaiting_vendor" });
      expect(rows(db)).toEqual(before);
      expect(fakeZap.calls).toEqual([]);
    },
  );

  it.each(writes)(
    "$route is 201 for a member of the organisation who did not claim the listing: they join and it is sent",
    async ({ route, body }) => {
      const { app, db, fakeZap } = buildApp({ enquiryLimiter: roomy() });
      const mine = seedProvisionedEnquiry(db);
      const path = `/api/vendor/enquiries/${mine.enquiryId}/${route}`;
      const joined = async () => {
        let status: number | undefined;
        const spans = await captureSpans(async () => {
          ({ status } = await req(app, "POST", path, COLLEAGUE, body));
        });
        const name = route === "quote" ? "cire.enquiries.quote" : "cire.enquiries.reply";
        return [status, spans.find((span) => span.name === name)?.attributes.joined];
      };
      expect(await joined()).toEqual([201, route === "quote" ? undefined : true]);
      expect([...fakeZap.membersByChat.get("chat_seeded")!]).toEqual([COUPLE, COLLEAGUE]);
      expect(fakeZap.posted).toMatchObject([
        { chatId: "chat_seeded", senderProfileId: COLLEAGUE, side: "business" },
      ]);
      if (route === "messages") expect(await joined()).toEqual([201, false]);
    },
  );

  it.each(writes)(
    "$route is 404 for someone outside the organisation, who joins nothing, sends nothing and stores nothing",
    async ({ route, body }) => {
      const { app, db, fakeZap } = buildApp({ enquiryLimiter: roomy() });
      const mine = seedProvisionedEnquiry(db);
      const before = rows(db);
      const path = `/api/vendor/enquiries/${mine.enquiryId}/${route}`;
      for (const profileId of ["usr_left_the_organisation", COUPLE]) {
        // eslint-disable-next-line no-await-in-loop
        const res = await req(app, "POST", path, profileId, body);
        expect(res.status).toBe(404);
        // eslint-disable-next-line no-await-in-loop
        expect(await res.json()).toEqual({ error: "enquiry_not_found" });
      }
      expect(rows(db)).toEqual(before);
      expect(fakeZap.calls).toEqual([]);
    },
  );

  it.each(writes)(
    "$route is 503 vendor_chat_unavailable, and stores nothing, when the sender cannot join",
    async ({ route, body }) => {
      const fake = makeFakeZap();
      const { app, db } = buildApp({
        enquiryLimiter: roomy(),
        zap: { ...fake.client, addC2bMember: () => Promise.reject(new Error("zap down")) },
      });
      const mine = seedProvisionedEnquiry(db);
      const before = rows(db);
      const path = `/api/vendor/enquiries/${mine.enquiryId}/${route}`;
      let res: Response | undefined;
      await captureLogs(async () => {
        res = await req(app, "POST", path, COLLEAGUE, body);
      });
      expect(res!.status).toBe(503);
      expect(await res!.json()).toEqual({ error: "vendor_chat_unavailable" });
      expect(rows(db)).toEqual(before);
      expect(fake.posted).toEqual([]);
    },
  );

  const zapBehind = async (answer: (path: string) => Response) => {
    const { privateKey } = await generateKeyPair("ES256", { extractable: true });
    const paths: string[] = [];
    const client = createZapChatClient({
      zapApiUrl: "https://zap.example",
      arcPrivateKey: privateKey,
      arcKeyId: "kid_test",
      fetchImpl: (async (url: string) => {
        const { pathname } = new URL(url);
        paths.push(pathname.split("/").at(-1)!);
        return answer(pathname);
      }) as unknown as typeof fetch,
    });
    return { client, paths };
  };

  it.each(writes)(
    "$route is 503, not conversation_ended, when a join is answered 404 by a zap-api with no such route",
    async ({ route, body }) => {
      const zap = await zapBehind((path) =>
        path.endsWith("/members")
          ? new Response("NOT_FOUND", { status: 404 })
          : Response.json({ error: "Sender is not a chat member" }, { status: 403 }),
      );
      const { app, db } = buildApp({ enquiryLimiter: roomy(), zap: zap.client });
      const mine = seedProvisionedEnquiry(db);
      const before = rows(db);
      const path = `/api/vendor/enquiries/${mine.enquiryId}/${route}`;
      let res: Response | undefined;
      await captureLogs(async () => {
        res = await req(app, "POST", path, COLLEAGUE, body);
      });
      expect(res!.status).toBe(503);
      expect(await res!.json()).toEqual({ error: "vendor_chat_unavailable" });
      expect(rows(db)).toEqual(before);
      expect(zap.paths).toEqual(route === "quote" ? ["members"] : ["messages", "members"]);
    },
  );

  it("is 503 on a read, a reply and a quote, not an ended conversation, when ZAP_API_URL is not zap-api's", async () => {
    const zap = await zapBehind(() => new Response("<h1>Not found</h1>", { status: 404 }));
    const { app, db } = buildApp({ enquiryLimiter: roomy(), zap: zap.client });
    const base = `/api/vendor/enquiries/${seedProvisionedEnquiry(db).enquiryId}`;
    const before = rows(db);
    const answers: Response[] = [];
    await captureLogs(async () => {
      answers.push(await req(app, "GET", `${base}/messages`, VENDOR));
      for (const { route, body } of writes) {
        // eslint-disable-next-line no-await-in-loop
        answers.push(await req(app, "POST", `${base}/${route}`, VENDOR, body));
      }
    });
    for (const res of answers) {
      expect(res.status).toBe(503);
      // eslint-disable-next-line no-await-in-loop
      expect(await res.json()).toEqual({ error: "vendor_chat_unavailable" });
    }
    expect(rows(db)).toEqual(before);
  });

  it.each(writes)(
    "$route is sent from the vendor's side whatever side its body names",
    async ({ route, body }) => {
      const { app, db, fakeZap } = buildApp({ enquiryLimiter: roomy() });
      const path = `/api/vendor/enquiries/${seedProvisionedEnquiry(db).enquiryId}/${route}`;
      for (const side of ["couple", "consumer"]) {
        // eslint-disable-next-line no-await-in-loop
        expect((await req(app, "POST", path, VENDOR, { ...body, side })).status).toBe(201);
      }
      expect(fakeZap.posted.map((m) => m.side)).toEqual(["business", "business"]);
    },
  );

  it.each(writes)(
    "$route is 409 conversation_ended, and stores nothing, once Zap has no chat",
    async ({ route, body }) => {
      const { app, db, fakeZap } = buildApp({ enquiryLimiter: roomy() });
      const mine = seedProvisionedEnquiry(db);
      fakeZap.forget("chat_seeded");
      const before = rows(db);
      const base = `/api/vendor/enquiries/${mine.enquiryId}`;
      const res = await req(app, "POST", `${base}/${route}`, VENDOR, body);
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "conversation_ended" });
      expect(rows(db)).toEqual(before);

      const read = await req(app, "GET", `${base}/messages`, VENDOR);
      expect(read.status).toBe(200);
      expect(await read.json()).toEqual({ messages: [], ended: true, quotedMinor: null });
    },
  );
});

describe("what the vendor sees of the couple", () => {
  it("never the profile id or the name of who wrote for them: inbox, thread, reply or quote", async () => {
    const asked: string[] = [];
    const { app, db, fakeZap } = buildApp({
      enquiryLimiter: createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
      displays: async (profileIds) => {
        asked.push(...profileIds);
        return new Map(
          profileIds.map((id) => [
            id,
            { handle: id, displayName: `Name of ${id}`, avatarUrl: null },
          ]),
        );
      },
    });
    const mine = seedProvisionedEnquiry(db);
    await fakeZap.client.sendC2bMessage("chat_seeded", {
      senderProfileId: COUPLE,
      body: "hi vendor",
      side: "consumer",
    });
    const base = `/api/vendor/enquiries/${mine.enquiryId}`;
    const answers = [
      await req(app, "POST", `${base}/messages`, COLLEAGUE, { message: "hi couple" }),
      await req(app, "POST", `${base}/quote`, VENDOR, {
        amountMinor: 100,
        currency: "AUD",
        seenMinor: null,
      }),
      await req(app, "GET", "/api/vendor/enquiries", VENDOR),
      await req(app, "GET", `${base}/messages`, VENDOR),
    ];
    expect(answers.map((res) => res.status)).toEqual([201, 201, 200, 200]);
    const [reply, quote, inbox, thread] = await Promise.all(answers.map((res) => res.json()));
    for (const hidden of [COUPLE, "zapChatId", "chat_seeded"]) {
      expect(JSON.stringify([reply, quote, inbox, thread])).not.toContain(hidden);
    }
    expect(asked).toEqual([COLLEAGUE]);
    expect(reply).toEqual({
      message: {
        id: "msg_2",
        side: "vendor",
        mine: true,
        senderName: null,
        body: "hi couple",
        createdAt: expect.any(Number),
      },
    });
    expect(thread).toMatchObject({
      ended: false,
      messages: [
        { side: "vendor", mine: true, senderName: null },
        { side: "vendor", mine: false, senderName: `Name of ${COLLEAGUE}`, body: "hi couple" },
        { side: "couple", mine: false, senderName: null, body: "hi vendor" },
      ],
    });
  });
});

describe("claim hold and hand-off (POST /api/vendor/claims/:token/consume)", () => {
  it("holds the claim with enquiries buffered, then hands them over once an operator confirms", async () => {
    const { app, db, fakeZap } = buildApp();
    const now = Temporal.Now.instant();
    const dvId = "dv_to_claim";
    db.insert(directoryVendors)
      .values({
        id: dvId,
        ownerOrgId: null,
        name: "To Claim Florals",
        description: null,
        email: "toclaim@vendor.test",
        phone: null,
        website: null,
        instagram: null,
        locationText: null,
        priceBand: null,
        priceMinMinor: null,
        priceMaxMinor: null,
        listed: "draft",
        leadForwardEmail: null,
        claimedByProfileId: null,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const { createDirectoryService } = await import("../../src/services/directory");
    const { Effect } = await import("effect");
    const { DbService } = await import("../../src/db");
    const svc = createDirectoryService();
    const claim = await Effect.runPromise(
      svc
        .issueClaimForListing({
          id: dvId,
          ownerOrgId: null,
          reviewOrgId: null,
          email: "toclaim@vendor.test",
          name: "To Claim Florals",
          phone: null,
          claimedByProfileId: null,
          leadForwardEmail: null,
        })
        .pipe(Effect.provideService(DbService, db)),
    );
    expect(claim).not.toBeNull();

    const vendorId = "ven_buffered";
    const enquiryId = "enq_buffered";
    db.insert(vendors)
      .values({
        id: vendorId,
        weddingId: BOOTSTRAP_WEDDING_ID,
        directoryVendorId: dvId,
        name: "CRM Florals",
        category: "florals",
        status: "researching",
        contactName: null,
        email: null,
        phone: null,
        notes: null,
        quotedMinor: null,
        sortOrder: 0,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(weddingHosts)
      .values({
        id: "whost_couple",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: COUPLE,
        addedByOsnProfileId: COUPLE,
        role: "editor",
        createdAt: now,
      })
      .run();
    db.insert(vendorEnquiries)
      .values({
        id: enquiryId,
        weddingId: BOOTSTRAP_WEDDING_ID,
        directoryVendorId: dvId,
        vendorId,
        zapChatId: null,
        pendingBody: "please quote our spring wedding",
        status: "open",
        createdBy: COUPLE,
        quotedMinor: null,
        lastMessageAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const refused = await req(
      app,
      "POST",
      `/api/vendor/claims/${claim!.claimToken}/consume`,
      VENDOR,
      { orgId: ORG_OK },
    );
    expect(refused.status).toBe(409);
    expect((await refused.json()) as unknown).toEqual({ error: "org_has_listing" });
    expect(
      db.select().from(directoryVendors).where(eq(directoryVendors.id, dvId)).get()!.ownerOrgId,
    ).toBeNull();

    db.update(directoryVendors)
      .set({ ownerOrgId: null })
      .where(eq(directoryVendors.ownerOrgId, ORG_OK))
      .run();
    const res = await req(app, "POST", `/api/vendor/claims/${claim!.claimToken}/consume`, VENDOR, {
      orgId: ORG_OK,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { listing: { awaitingConfirmation: boolean } };
    expect(body.listing.awaitingConfirmation).toBe(true);

    const held = db.select().from(directoryVendors).where(eq(directoryVendors.id, dvId)).get();
    expect(held!.claimedByProfileId).toBeNull();
    expect(held!.ownerOrgId).toBeNull();
    expect(held!.reviewOrgId).toBe(ORG_OK);
    expect(held!.reviewProfileId).toBe(VENDOR);
    const buffered = db
      .select()
      .from(vendorEnquiries)
      .where(eq(vendorEnquiries.id, enquiryId))
      .get();
    expect(buffered!.zapChatId).toBeNull();
    expect(buffered!.pendingBody).toBe("please quote our spring wedding");
    expect(fakeZap.provisions).toHaveLength(0);

    const list = await req(app, "GET", "/api/vendor/enquiries", VENDOR);
    expect(list.status).toBe(200);
    const listed = (await list.json()) as { enquiries: { id: string }[] };
    expect(Array.isArray(listed.enquiries)).toBe(true);
    expect(listed.enquiries.map((e) => e.id)).not.toContain(enquiryId);
    const thread = await req(app, "GET", `/api/vendor/enquiries/${enquiryId}/messages`, VENDOR);
    expect(thread.status).toBe(404);

    db.$client.exec(
      `UPDATE directory_vendors SET owner_org_id = review_org_id, claimed_by_profile_id = review_profile_id, listed = 'live', review_org_id = NULL, review_profile_id = NULL, review_requested_at = NULL, updated_at = unixepoch() WHERE id = '${dvId}'`,
    );
    const { claimReviewService } = await import("../../src/services/claim-review");
    const swept = await Effect.runPromise(
      claimReviewService
        .sweep(fakeZap.client, { resolveDisplays: everyoneHasAProfile })
        .pipe(Effect.provideService(DbService, db)),
    );
    expect(swept.handedOff).toBe(1);

    const enqRow = db.select().from(vendorEnquiries).where(eq(vendorEnquiries.id, enquiryId)).get();
    expect(enqRow!.zapChatId).not.toBeNull();
    expect(enqRow!.pendingBody).toBeNull();

    expect(fakeZap.provisions.map((p) => p.memberProfileIds)).toEqual([[COUPLE]]);
    const sent = fakeZap.messagesByChat.get(enqRow!.zapChatId!) ?? [];
    expect(sent.map((m) => m.body)).toContain("please quote our spring wedding");
  });
});

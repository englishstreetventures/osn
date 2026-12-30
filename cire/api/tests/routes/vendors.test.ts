import { afterEach, beforeAll, describe, expect, it, setSystemTime } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  directoryVendors,
  VENDOR_STATUSES,
  vendorClaims,
  weddingHosts,
} from "@cire/db";
import { EmailError, EmailService, makeLogEmailLive, type LogEmailTransport } from "@shared/email";
import { LEGAL_ENTITY } from "@shared/legal";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";

import { createApp } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import { VENDOR_NOTICE_URL } from "../../src/lib/vendor-email";
import { createDirectoryService } from "../../src/services/directory";
import type { Tier } from "../../src/services/tiers";
import type { VendorDto } from "../../src/services/vendors";
import { appRequest, jsonBody, setTier } from "../test-helpers";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { VENDOR_INVITE_SECRET } from "../test-helpers/vendor-invite-tags";
import { insertWedding } from "../test-helpers/wedding";

const OWNER = "usr_dev_bootstrap_owner";
const EDITOR = "usr_editor";
const VIEWER = "usr_viewer";
const STRANGER = "usr_stranger";

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

afterEach(() => {
  setSystemTime();
});

let lastEmail: LogEmailTransport;

function buildApp(options: { tier?: Tier; emailLayer?: Layer.Layer<EmailService> } = {}) {
  return buildWithDb(options).app;
}

function buildWithDb({
  tier = "crimson",
  emailLayer,
  allowance = 1_000,
}: { tier?: Tier; emailLayer?: Layer.Layer<EmailService>; allowance?: number } = {}) {
  const db = createDb(":memory:");
  seedDb(db);
  const now = Temporal.Now.instant();
  db.insert(weddingHosts)
    .values({
      id: "whost_editor",
      weddingId: BOOTSTRAP_WEDDING_ID,
      osnProfileId: EDITOR,
      addedByOsnProfileId: OWNER,
      role: "editor",
      createdAt: now,
    })
    .run();
  db.insert(weddingHosts)
    .values({
      id: "whost_viewer",
      weddingId: BOOTSTRAP_WEDDING_ID,
      osnProfileId: VIEWER,
      addedByOsnProfileId: OWNER,
      role: "viewer",
      createdAt: now,
    })
    .run();
  insertWedding(db, {
    id: "wed_other",
    slug: "other-wedding",
    displayName: "Other",
    createdAt: now,
    updatedAt: now,
    owners: ["usr_bob"],
  });

  setTier(db, BOOTSTRAP_WEDDING_ID, tier);
  setTier(db, "wed_other", "crimson");

  lastEmail = makeLogEmailLive();
  const logEmailLayer = lastEmail.layer;
  const directoryService = createDirectoryService({
    vendorPortalOrigin: "https://vendor.test",
  });

  const app = createApp(db, {
    osnTestKey: auth.key,
    directoryService,
    emailLayer: emailLayer ?? logEmailLayer,
    vendorInviteSecret: VENDOR_INVITE_SECRET,
    vendorWriteLimiter: createRateLimiter({ maxRequests: allowance, windowMs: 60_000 }),
    vendorListingLimiter: createRateLimiter({ maxRequests: allowance, windowMs: 60_000 }),
    vendorPortalLimiter: createRateLimiter({ maxRequests: 1_000, windowMs: 60_000 }),
  });
  return { app, db };
}
type App = ReturnType<typeof buildApp>;

async function req(
  app: App,
  method: string,
  path: string,
  profileId: string | undefined,
  body?: unknown,
): Promise<Response> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (profileId) headers.Authorization = `Bearer ${await auth.sign(profileId)}`;
  return appRequest(app, path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const base = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/vendors`;
const VENDOR = { name: "Hillside Flowers", category: "florals" };

describe("vendor CRM routes", () => {
  it("401 without a token", async () => {
    expect((await req(buildApp(), "GET", base, undefined)).status).toBe(401);
  });

  it("member (viewer) may read the list", async () => {
    const res = await req(buildApp(), "GET", base, VIEWER);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { vendors: VendorDto[] };
    expect(Array.isArray(body.vendors)).toBe(true);
  });

  it("viewer write → 403 read_only_role", async () => {
    const res = await req(buildApp(), "POST", base, VIEWER, VENDOR);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("read_only_role");
  });

  it("stranger is forbidden", async () => {
    expect((await req(buildApp(), "GET", base, STRANGER)).status).toBe(403);
  });

  it("editor creates, reads back in list, updates, and deletes", async () => {
    const app = buildApp();

    const created = await req(app, "POST", base, EDITOR, VENDOR);
    expect(created.status).toBe(200);
    const { vendor } = (await created.json()) as { vendor: VendorDto };
    expect(vendor.name).toBe("Hillside Flowers");
    expect(vendor.category).toBe("florals");
    expect(vendor.status).toBe("researching");

    const list = await req(app, "GET", base, VIEWER);
    expect(list.status).toBe(200);
    const { vendors } = (await list.json()) as { vendors: VendorDto[] };
    expect(vendors.length).toBe(1);
    expect(vendors[0].id).toBe(vendor.id);

    const patched = await req(app, "PATCH", `${base}/${vendor.id}`, EDITOR, {
      status: "booked",
      notes: "Confirmed for the ceremony",
    });
    expect(patched.status).toBe(200);
    const { vendor: updated } = (await patched.json()) as { vendor: VendorDto };
    expect(updated.status).toBe("booked");
    expect(updated.notes).toBe("Confirmed for the ceremony");

    const del = await req(app, "DELETE", `${base}/${vendor.id}`, EDITOR);
    expect(del.status).toBe(200);

    const listAfter = await req(app, "GET", base, VIEWER);
    const { vendors: remaining } = (await listAfter.json()) as { vendors: VendorDto[] };
    expect(remaining.length).toBe(0);
  });

  it("every pipeline stage is accepted on create and on update", async () => {
    const app = buildApp();
    for (const status of VENDOR_STATUSES) {
      const created = await req(app, "POST", base, EDITOR, { ...VENDOR, status });
      expect(created.status).toBe(200);
      const { vendor } = (await created.json()) as { vendor: VendorDto };
      expect(vendor.status).toBe(status);

      const patched = await req(app, "PATCH", `${base}/${vendor.id}`, EDITOR, { status });
      expect(patched.status).toBe(200);
      expect(((await patched.json()) as { vendor: VendorDto }).vendor.status).toBe(status);
    }
  });

  it("400 on unknown category", async () => {
    const res = await req(buildApp(), "POST", base, EDITOR, { name: "X", category: "ufo" });
    expect(res.status).toBe(400);
  });

  it("reorder: literal /reorder registers before /:vendorId", async () => {
    const app = buildApp();
    const a = await req(app, "POST", base, EDITOR, { name: "A", category: "florals" });
    const { vendor: vA } = (await a.json()) as { vendor: VendorDto };
    const b = await req(app, "POST", base, EDITOR, { name: "B", category: "florals" });
    const { vendor: vB } = (await b.json()) as { vendor: VendorDto };

    const reorder = await req(app, "POST", `${base}/reorder`, EDITOR, {
      status: "researching",
      orderedIds: [vB.id, vA.id],
    });
    expect(reorder.status).toBe(200);
    expect(((await reorder.json()) as { ok: boolean }).ok).toBe(true);

    const list = await req(app, "GET", base, OWNER);
    const { vendors } = (await list.json()) as { vendors: VendorDto[] };
    expect(vendors[0].id).toBe(vB.id);
    expect(vendors[1].id).toBe(vA.id);
  });

  it("404 patching a vendor under the wrong wedding (tenancy)", async () => {
    const app = buildApp();
    const created = await req(app, "POST", base, EDITOR, VENDOR);
    const { vendor } = (await created.json()) as { vendor: VendorDto };

    const otherPath = `/api/organiser/weddings/wed_other/vendors/${vendor.id}`;
    const res = await req(app, "PATCH", otherPath, "usr_bob", { name: "hijack" });
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe("vendor_not_found");
  });

  it("list-in-directory seeds a draft listing and emails the claim link to the vendor only", async () => {
    const app = buildApp();
    const created = await req(app, "POST", base, EDITOR, VENDOR);
    const { vendor } = (await created.json()) as { vendor: VendorDto };

    const seedRes = await req(app, "POST", `${base}/${vendor.id}/list-in-directory`, EDITOR, {
      name: "Hillside Flowers",
      email: "contact@hillside.com",
      categories: ["florals"],
      description: null,
      phone: null,
      website: null,
      instagram: null,
      locationText: null,
    });
    expect(seedRes.status).toBe(200);
    const result = (await seedRes.json()) as { directoryVendorId: string; invited: boolean };
    expect(result).toEqual({ directoryVendorId: expect.any(String), invited: true });
    expect(JSON.stringify(result)).not.toContain("token=");

    const [sent] = lastEmail.recorded();
    expect(sent?.to).toBe("contact@hillside.com");
    expect(sent?.template).toBe("vendor-claim-invite");
    expect(sent?.text).toMatch(/https:\/\/vendor\.test\/claim\/\?token=/);

    const list = await req(app, "GET", base, OWNER);
    const { vendors } = (await list.json()) as { vendors: VendorDto[] };
    const linked = vendors.find((v) => v.id === vendor.id);
    expect(linked?.directoryVendorId).toBe(result.directoryVendorId);
  });

  it("list-in-directory answers invited:false, and still no link, when the email fails", async () => {
    const failing = Layer.succeed(EmailService, {
      send: () =>
        Effect.fail(new EmailError({ reason: "api_unreachable", cause: new Error("down") })),
    });
    const app = buildApp({ emailLayer: failing });
    const created = await req(app, "POST", base, EDITOR, VENDOR);
    const { vendor } = (await created.json()) as { vendor: VendorDto };

    const seedRes = await req(app, "POST", `${base}/${vendor.id}/list-in-directory`, EDITOR, {
      name: "Hillside Flowers",
      email: "contact@hillside.com",
      categories: ["florals"],
      description: null,
      phone: null,
      website: null,
      instagram: null,
      locationText: null,
    });
    expect(seedRes.status).toBe(200);
    const result = (await seedRes.json()) as { directoryVendorId: string; invited: boolean };
    expect(result).toEqual({ directoryVendorId: expect.any(String), invited: false });
    expect(JSON.stringify(result)).not.toContain("token=");
  });

  it("list-in-directory with unknown vendor id → 404 vendor_not_found", async () => {
    const res = await req(buildApp(), "POST", `${base}/ven_nonexistent/list-in-directory`, EDITOR, {
      name: "Ghost Vendor",
      email: "ghost@example.com",
      categories: ["florals"],
      description: null,
      phone: null,
      website: null,
      instagram: null,
      locationText: null,
    });
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe("vendor_not_found");
  });

  const crimsonRequired = { error: "payment_required", tier: "crimson" };

  it("GET /vendors → 402 naming Crimson on an Ivory wedding, and on a Gold one", async () => {
    for (const tier of ["ivory", "gold"] as const) {
      const res = await req(buildApp({ tier }), "GET", base, OWNER);
      expect(res.status, tier).toBe(402);
      expect(await jsonBody(res)).toEqual(crimsonRequired);
    }
  });

  it("POST /vendors → 402 naming Crimson on a Gold wedding", async () => {
    const res = await req(buildApp({ tier: "gold" }), "POST", base, EDITOR, VENDOR);
    expect(res.status).toBe(402);
    expect(await jsonBody(res)).toEqual(crimsonRequired);
  });

  it("list-in-directory asks for an editor, then for Crimson, before it looks at the vendor", async () => {
    const path = `${base}/ven_any/list-in-directory`;
    const viewer = await req(buildApp({ tier: "gold" }), "POST", path, VIEWER, {});
    expect(viewer.status).toBe(403);
    expect(await jsonBody(viewer)).toEqual({ error: "read_only_role" });

    const editor = await req(buildApp({ tier: "gold" }), "POST", path, EDITOR, {});
    expect(editor.status).toBe(402);
    expect(await jsonBody(editor)).toEqual(crimsonRequired);
  });

  const INVITE = {
    name: "Hillside Flowers",
    email: "contact@hillside.com",
    categories: ["florals"],
    description: null,
    phone: null,
    website: null,
    instagram: null,
    locationText: null,
  };

  it("list-in-directory takes a live session cookie, and refuses a dead one or none", async () => {
    const { app, db } = buildWithDb();
    const created = await req(app, "POST", base, EDITOR, VENDOR);
    const { vendor } = (await created.json()) as { vendor: VendorDto };
    const list = (cookie: Record<string, string>) =>
      appRequest(app, `${base}/${vendor.id}/list-in-directory`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...cookie },
        body: JSON.stringify(INVITE),
      });
    const listings = () =>
      db.select().from(directoryVendors).where(eq(directoryVendors.email, INVITE.email)).all();

    expect((await list({})).status).toBe(401);
    expect((await list({ cookie: "cire_org_session=not-a-live-session-token" })).status).toBe(401);
    expect(listings()).toEqual([]);
    expect(lastEmail.recorded()).toEqual([]);

    const live = await seedOrganiserSession(db, EDITOR);
    expect((await list({ cookie: `cire_org_session=${live}` })).status).toBe(200);
    expect(listings()).toHaveLength(1);
    expect(lastEmail.recorded()).toHaveLength(1);
  });

  const listedVendor = async (app: App) => {
    const created = await req(app, "POST", base, EDITOR, VENDOR);
    const { vendor } = (await created.json()) as { vendor: VendorDto };
    const res = await req(app, "POST", `${base}/${vendor.id}/list-in-directory`, EDITOR, INVITE);
    expect(res.status).toBe(200);
    return vendor.id;
  };

  it("invite takes a live session cookie, and refuses a dead one or none", async () => {
    const { app, db } = buildWithDb();
    const vendorId = await listedVendor(app);
    const invite = (cookie: Record<string, string>) =>
      appRequest(app, `${base}/${vendorId}/invite`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...cookie },
        body: JSON.stringify({ email: INVITE.email }),
      });
    const held = () => ({
      links: db.select().from(vendorClaims).all().length,
      emails: lastEmail.recorded().length,
    });
    expect(held()).toEqual({ links: 1, emails: 1 });

    expect((await invite({})).status).toBe(401);
    expect((await invite({ cookie: "cire_org_session=not-a-live-session-token" })).status).toBe(
      401,
    );
    expect(held()).toEqual({ links: 1, emails: 1 });

    const live = await seedOrganiserSession(db, EDITOR);
    expect((await invite({ cookie: `cire_org_session=${live}` })).status).toBe(200);
    expect(held()).toEqual({ links: 2, emails: 2 });
  });

  it("invite gives the listing the name the vendor has now", async () => {
    const { app, db } = buildWithDb();
    const vendorId = await listedVendor(app);
    const names = () =>
      db
        .select()
        .from(directoryVendors)
        .all()
        .map(({ name }) => name);
    expect(names()).toEqual(["Hillside Flowers"]);
    await req(app, "PATCH", `${base}/${vendorId}`, EDITOR, { name: "Hillside & Daughters" });

    await req(app, "POST", `${base}/${vendorId}/invite`, EDITOR, { email: INVITE.email });

    expect(names()).toEqual(["Hillside & Daughters"]);
  });

  it("invite keeps the earlier link when the same address is typed in capitals", async () => {
    const { app } = buildWithDb();
    const vendorId = await listedVendor(app);
    const token = /token=([\w-]+)/.exec(lastEmail.recorded()[0]!.text)![1];

    const res = await req(app, "POST", `${base}/${vendorId}/invite`, EDITOR, {
      email: INVITE.email.toUpperCase(),
    });

    expect(res.status).toBe(200);
    expect((await appRequest(app, `/api/vendor/claims/${token}`)).status).toBe(200);
  });

  it("a corrected address past the daily limit stops the old links and is saved, with nothing sent", async () => {
    setSystemTime(Temporal.Instant.from("2026-12-24T23:00:00Z").epochMilliseconds);
    const { app, db } = buildWithDb();
    const vendorId = await listedVendor(app);
    const invite = (email: string, as = EDITOR) =>
      req(app, "POST", `${base}/${vendorId}/invite`, as, { email });
    for (const as of [EDITOR, OWNER]) expect((await invite(INVITE.email, as)).status).toBe(200);
    setSystemTime(Temporal.Instant.from("2026-12-25T01:00:00Z").epochMilliseconds);
    for (const as of [EDITOR, OWNER]) expect((await invite(INVITE.email, as)).status).toBe(200);
    const tokens = lastEmail.recorded().map(({ text }) => /token=([\w-]+)/.exec(text)![1]!);
    const previews = async () =>
      (
        await Promise.all(tokens.map((token) => appRequest(app, `/api/vendor/claims/${token}`)))
      ).map((res) => res.status);
    const stored = () => ({
      listings: db.select().from(directoryVendors).all(),
      claims: db.select().from(vendorClaims).all(),
      emails: lastEmail.recorded().length,
    });
    const before = stored();
    expect(before.claims).toHaveLength(5);
    expect(before.emails).toBe(5);

    const sameAddress = await invite(INVITE.email.toUpperCase());
    expect(sameAddress.status).toBe(429);
    expect(await sameAddress.json()).toEqual({ error: "invite_limit" });
    expect(stored()).toEqual(before);
    expect(await previews()).toEqual([200, 200, 200, 200, 200]);

    const corrected = await invite("right@example.com");
    expect(corrected.status).toBe(429);
    expect(await corrected.json()).toEqual({ error: "invite_limit", addressChanged: true });
    expect(await previews()).toEqual([404, 404, 404, 404, 404]);
    const after = stored();
    expect(after.listings.map((row) => row.email)).toEqual(["right@example.com"]);
    expect(after.claims.map((row) => row.id)).toEqual(before.claims.map((row) => row.id));
    expect(after.claims.map((row) => row.consumedAt)).toEqual([null, null, null, null, null]);
    expect(after.emails).toBe(5);
    const listed = (await (await req(app, "GET", base, EDITOR)).json()) as {
      vendors: { inviteEmail: string | null }[];
    };
    expect(listed.vendors.map((row) => row.inviteEmail)).toEqual(["right@example.com"]);

    const pressedAgain = await invite("right@example.com");
    expect(await pressedAgain.json()).toEqual({ error: "invite_limit" });
    expect(stored()).toEqual(after);
  });

  it("the claim email links the vendors' notice and its mailbox, first time and again", async () => {
    const { app } = buildWithDb();
    const vendorId = await listedVendor(app);
    await req(app, "POST", `${base}/${vendorId}/invite`, EDITOR, { email: INVITE.email });
    const sent = lastEmail.recorded();
    expect(sent).toHaveLength(2);
    for (const { text } of sent) {
      expect(text).toContain(VENDOR_NOTICE_URL);
      expect(text).toContain(LEGAL_ENTITY.privacyEmail);
    }
  });

  it("a request the role or the tier refuses spends none of the caller's allowance", async () => {
    const { app, db } = buildWithDb({ allowance: 1 });
    const listAny = `${base}/ven_any/list-in-directory`;
    const setRole = (role: "editor" | "viewer") =>
      db.update(weddingHosts).set({ role }).where(eq(weddingHosts.osnProfileId, EDITOR)).run();

    setRole("viewer");
    expect((await req(app, "POST", listAny, EDITOR, INVITE)).status).toBe(403);
    expect((await req(app, "POST", base, EDITOR, VENDOR)).status).toBe(403);
    setRole("editor");
    setTier(db, BOOTSTRAP_WEDDING_ID, "gold");
    expect((await req(app, "POST", listAny, EDITOR, INVITE)).status).toBe(402);
    expect((await req(app, "POST", base, EDITOR, VENDOR)).status).toBe(402);
    setTier(db, BOOTSTRAP_WEDDING_ID, "crimson");

    expect((await req(app, "POST", listAny, EDITOR, INVITE)).status).toBe(404);
    expect((await req(app, "POST", listAny, EDITOR, INVITE)).status).toBe(429);
  });

  it("a VIEWER still gets 403 (role wins over 402) on the write route", async () => {
    const res = await req(buildApp({ tier: "ivory" }), "POST", base, VIEWER, VENDOR);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("read_only_role");
  });
});

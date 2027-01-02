import { afterEach, beforeAll, beforeEach, describe, expect, it, setSystemTime } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  directoryVendors,
  vendorClaims,
  vendors,
  weddingHosts,
} from "@cire/db";
import { EmailError, EmailService, makeLogEmailLive } from "@shared/email";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";

import { rejectSql } from "../../../../scripts/cire-vendor-claim-review";
import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import { accountErasureService } from "../../src/services/account-erasure";
import { createDirectoryService } from "../../src/services/directory";
import { maintenanceSweeps } from "../../src/services/maintenance-sweeps";
import type { Tier } from "../../src/services/tiers";
import { appRequest, beforeStatement, jsonBody, setTier } from "../test-helpers";
import { makeOsnTestAuth, type OsnTestAuth } from "../test-helpers/osn-token";
import { VENDOR_INVITE_SECRET } from "../test-helpers/vendor-invite-tags";
import { insertWedding } from "../test-helpers/wedding";

const EDITOR = "usr_editor";
const VIEWER = "usr_viewer";
const OTHER_OWNER = "usr_bob";
const CLAIMANT = "usr_claimant";
const ORG = "org_florist";
const OTHER_WEDDING = "wed_other";
const FIRST = "first@hillside.example";
const SECOND = "second@hillside.example";
const SECOND_MS = 1_000;
const DAY_MS = 24 * 60 * 60 * SECOND_MS;
const START = Temporal.Instant.from("2026-12-24T09:00:00Z");
const afterStart = (ms: number) => START.add({ milliseconds: ms });

const NOT_INVITABLE = { error: "vendor_not_invitable" };
const LIMITED = { error: "Too many requests" };

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});
beforeEach(() => {
  setSystemTime(START.epochMilliseconds);
});
afterEach(() => {
  setSystemTime();
});

const later = (ms: number) => setSystemTime(Temporal.Now.instant().epochMilliseconds + ms);

function setup({
  tier = "crimson",
  writes = 1_000,
  listings = 1_000,
}: { tier?: Tier; writes?: number; listings?: number } = {}) {
  const db = createDb(":memory:");
  seedDb(db);
  setTier(db, BOOTSTRAP_WEDDING_ID, tier);
  for (const [profile, role] of [
    [EDITOR, "editor"],
    [VIEWER, "viewer"],
  ] as const)
    db.insert(weddingHosts)
      .values({
        id: `whost_${profile}`,
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: profile,
        addedByOsnProfileId: "usr_dev_bootstrap_owner",
        role,
        createdAt: START,
      })
      .run();
  insertWedding(db, {
    id: OTHER_WEDDING,
    slug: "other-wedding",
    displayName: "Other",
    owners: [OTHER_OWNER],
  });
  setTier(db, OTHER_WEDDING, "crimson");

  const addVendor = (
    id: string,
    over: Partial<typeof vendors.$inferInsert> = {},
  ): { id: string } => {
    db.insert(vendors)
      .values({
        id,
        weddingId: BOOTSTRAP_WEDDING_ID,
        name: "Hillside Flowers",
        category: "florals",
        email: "crm@hillside.example",
        createdAt: Temporal.Now.instant(),
        updatedAt: Temporal.Now.instant(),
        ...over,
      })
      .run();
    return { id };
  };
  const addListing = (id: string, over: Partial<typeof directoryVendors.$inferInsert> = {}) => {
    db.insert(directoryVendors)
      .values({
        id,
        name: "Hillside Flowers",
        email: FIRST,
        createdAt: Temporal.Now.instant(),
        updatedAt: Temporal.Now.instant(),
        ...over,
      })
      .run();
  };

  const email = makeLogEmailLive();
  const mail = { down: false };
  const transport = Layer.effect(
    EmailService,
    Effect.map(EmailService, (working) => ({
      send: (input) =>
        mail.down
          ? Effect.fail(new EmailError({ reason: "api_unreachable", cause: new Error("down") }))
          : working.send(input),
    })),
  ).pipe(Layer.provide(email.layer));
  const app = createApp(db, {
    osnTestKey: auth.key,
    vendorInviteSecret: VENDOR_INVITE_SECRET,
    directoryService: createDirectoryService({ vendorPortalOrigin: "https://vendor.test" }),
    emailLayer: transport,
    orgMembership: async () => "admin",
    vendorPortalLimiter: createRateLimiter({ maxRequests: 1_000, windowMs: 60_000 }),
    vendorWriteLimiter: createRateLimiter({ maxRequests: writes, windowMs: 60_000 }),
    vendorListingLimiter: createRateLimiter({ maxRequests: listings, windowMs: 60_000 }),
  });
  const req = async (profile: string | null, method: string, path: string, body?: unknown) =>
    appRequest(app, path, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(profile ? { Authorization: `Bearer ${await auth.sign(profile)}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const vendorsOf = (weddingId: string) => `/api/organiser/weddings/${weddingId}/vendors`;
  const list = async (vendorId: string, to = FIRST) =>
    req(EDITOR, "POST", `${vendorsOf(BOOTSTRAP_WEDDING_ID)}/${vendorId}/list-in-directory`, {
      name: "Hillside Flowers",
      email: to,
      categories: ["florals"],
    });
  const invite = (
    vendorId: string,
    to: unknown = SECOND,
    {
      as = EDITOR,
      weddingId = BOOTSTRAP_WEDDING_ID,
    }: { as?: string | null; weddingId?: string } = {},
  ) => req(as, "POST", `${vendorsOf(weddingId)}/${vendorId}/invite`, { email: to });

  const links = () =>
    email.recorded().map(({ to, text }) => ({ to, token: /token=([\w-]+)/.exec(text)?.[1] ?? "" }));
  const lastLink = () => links().at(-1)!;
  const preview = (token: string) => req(null, "GET", `/api/vendor/claims/${token}`);
  const consume = (token: string) =>
    req(CLAIMANT, "POST", `/api/vendor/claims/${token}/consume`, { orgId: ORG });

  const listing = () => {
    const [only, ...others] = db.select().from(directoryVendors).all();
    expect(others).toEqual([]);
    return only!;
  };
  const claims = () => db.select().from(vendorClaims).all();
  const stored = () => ({
    vendors: db.select().from(vendors).all(),
    listings: db.select().from(directoryVendors).all(),
    claims: claims(),
    emails: email.recorded().length,
  });
  const inviteEmails = async (weddingId = BOOTSTRAP_WEDDING_ID, as = EDITOR) => {
    const res = await req(as, "GET", vendorsOf(weddingId));
    const { vendors: rows } = (await res.json()) as {
      vendors: { id: string; inviteEmail: string | null }[];
    };
    return Object.fromEntries(rows.map((row) => [row.id, row.inviteEmail]));
  };
  const refusesWithoutTrace = async (
    send: () => Promise<Response>,
    status: number,
    error: unknown,
  ) => {
    const before = stored();
    const res = await send();
    expect(res.status).toBe(status);
    expect(await jsonBody(res)).toEqual(error as never);
    expect(stored()).toEqual(before);
  };

  return {
    db,
    mail,
    addVendor,
    addListing,
    req,
    list,
    invite,
    links,
    lastLink,
    preview,
    consume,
    listing,
    claims,
    inviteEmails,
    refusesWithoutTrace,
  };
}

describe("sending a vendor's invite again", () => {
  it("mails a new link to the typed address, under the vendor's name as it now is", async () => {
    const s = setup();
    s.addVendor("ven_a");
    await s.list("ven_a");
    s.db.update(vendors).set({ name: "Hillside & Daughters" }).run();
    later(5 * SECOND_MS);

    const res = await s.invite("ven_a", SECOND);

    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ invited: true });
    expect(s.links().map(({ to }) => to)).toEqual([FIRST, SECOND]);
    const { token } = s.lastLink();
    expect(token).not.toBe(s.links()[0]!.token);
    expect(await jsonBody(await s.preview(token))).toMatchObject({
      listing: { name: "Hillside & Daughters" },
    });
    expect(s.listing()).toMatchObject({
      name: "Hillside & Daughters",
      email: SECOND,
      listed: "draft",
    });
    const { createdAt, updatedAt } = s.listing();
    expect([createdAt, updatedAt]).toEqual([START, afterStart(5 * SECOND_MS)]);
    expect(s.db.select().from(vendors).get()).toMatchObject({ email: "crm@hillside.example" });
    expect(s.claims().find((claim) => claim.email === SECOND)).toEqual({
      id: expect.stringMatching(/^clm_/),
      directoryVendorId: s.listing().id,
      tokenHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      email: SECOND,
      createdAt: afterStart(5 * SECOND_MS),
      expiresAt: afterStart(5 * SECOND_MS + 7 * DAY_MS),
      consumedAt: null,
    });
    expect((await s.consume(token)).status).toBe(200);
    expect(s.listing()).toMatchObject({ reviewOrgId: ORG, reviewProfileId: CLAIMANT });
  });

  it("never answers with the link", async () => {
    const s = setup();
    s.addVendor("ven_a");
    await s.list("ven_a");

    const res = await s.invite("ven_a");

    expect(res.status).toBe(200);
    const answer = await res.text();
    expect(answer).not.toContain(s.lastLink().token);
    expect(answer).not.toContain("claim");
  });

  it("stops the link that went to another address, without marking it used", async () => {
    const s = setup();
    s.addVendor("ven_a");
    await s.list("ven_a", FIRST);
    const { token: old } = s.lastLink();

    await s.invite("ven_a", SECOND);

    expect((await s.preview(old)).status).toBe(404);
    expect((await s.consume(old)).status).toBe(410);
    expect(s.claims().map((claim) => claim.consumedAt)).toEqual([null, null]);
    expect((await s.preview(s.lastLink().token)).status).toBe(200);
  });

  it("keeps an earlier link to the same address, whatever its case", async () => {
    const s = setup();
    s.addVendor("ven_a");
    await s.list("ven_a", "First@Hillside.example");
    const { token: old } = s.lastLink();

    expect((await s.invite("ven_a", FIRST)).status).toBe(200);

    expect((await s.preview(old)).status).toBe(200);
    expect((await s.preview(s.lastLink().token)).status).toBe(200);
    expect((await s.consume(old)).status).toBe(200);
    expect((await s.preview(s.lastLink().token)).status).toBe(404);
  });

  it("leaves a link that has already lapsed as it was", async () => {
    const s = setup();
    s.addVendor("ven_a");
    await s.list("ven_a", FIRST);
    const [lapsed] = s.claims();
    later(8 * DAY_MS);

    expect((await s.invite("ven_a", SECOND)).status).toBe(200);

    expect(s.claims().find((claim) => claim.id === lapsed!.id)).toEqual(lapsed!);
  });

  it("changes no other listing and no other listing's links", async () => {
    const s = setup();
    s.addVendor("ven_a");
    s.addVendor("ven_b");
    await s.list("ven_a", FIRST);
    await s.list("ven_b", "band@example.com");
    const { token: band } = s.lastLink();
    const others = () => ({
      listing: s.db
        .select()
        .from(directoryVendors)
        .where(eq(directoryVendors.email, "band@example.com"))
        .all(),
      claims: s.claims().filter((claim) => claim.email === "band@example.com"),
    });
    const before = others();
    later(5 * SECOND_MS);

    expect((await s.invite("ven_a", SECOND)).status).toBe(200);

    expect(others()).toEqual(before);
    expect((await s.preview(band)).status).toBe(200);
  });

  it("sends once the first link has lapsed and been swept", async () => {
    const s = setup();
    s.addVendor("ven_a");
    await s.list("ven_a");
    later(8 * DAY_MS);
    await Effect.runPromise(
      maintenanceSweeps
        .sweepExpiredVendorClaims(Temporal.Now.instant())
        .pipe(Effect.provideService(DbService, s.db)),
    );
    expect(s.claims()).toEqual([]);

    expect((await s.invite("ven_a", FIRST)).status).toBe(200);

    expect((await s.preview(s.lastLink().token)).status).toBe(200);
  });

  it("sends for a vendor listed in the second it was added", async () => {
    const s = setup();
    s.addVendor("ven_quick");
    await s.list("ven_quick");
    expect(s.listing().createdAt).toEqual(START);

    expect((await s.invite("ven_quick")).status).toBe(200);
  });

  it("answers invited: false when the email fails, and sends the next time", async () => {
    const s = setup();
    s.addVendor("ven_a");
    await s.list("ven_a");
    s.mail.down = true;

    const failed = await s.invite("ven_a", SECOND);

    expect(failed.status).toBe(200);
    expect(await jsonBody(failed)).toEqual({ invited: false });
    expect(s.links()).toHaveLength(1);
    expect(await s.inviteEmails()).toEqual({ ven_a: SECOND });

    s.mail.down = false;
    expect(await jsonBody(await s.invite("ven_a", SECOND))).toEqual({ invited: true });
    expect((await s.preview(s.lastLink().token)).status).toBe(200);
  });
});

describe("a vendor that cannot be invited again", () => {
  it("was added from the directory, its listing live or set back to draft", async () => {
    const s = setup();
    s.addListing("dv_added", { listed: "live" });
    later(SECOND_MS);
    s.addVendor("ven_added", { directoryVendorId: "dv_added" });

    await s.refusesWithoutTrace(() => s.invite("ven_added"), 409, NOT_INVITABLE);

    s.db.update(directoryVendors).set({ listed: "draft" }).run();
    await s.refusesWithoutTrace(() => s.invite("ven_added"), 409, NOT_INVITABLE);
    expect(await s.inviteEmails()).toEqual({ ven_added: null });
  });

  it("is in another wedding that added this wedding's listing", async () => {
    const s = setup();
    s.addVendor("ven_a");
    await s.list("ven_a");
    later(SECOND_MS);
    s.addVendor("ven_theirs", {
      weddingId: OTHER_WEDDING,
      directoryVendorId: s.listing().id,
    });
    const theirs = { as: OTHER_OWNER, weddingId: OTHER_WEDDING };

    await s.refusesWithoutTrace(() => s.invite("ven_theirs", SECOND, theirs), 409, NOT_INVITABLE);
    expect(await s.inviteEmails(OTHER_WEDDING, OTHER_OWNER)).toEqual({ ven_theirs: null });
    expect(await s.inviteEmails()).toEqual({ ven_a: FIRST });
  });

  it("was never listed", async () => {
    const s = setup();
    s.addVendor("ven_a");

    await s.refusesWithoutTrace(() => s.invite("ven_a"), 409, { error: "vendor_not_listed" });
    expect(await s.inviteEmails()).toEqual({ ven_a: null });
  });

  it("links to a listing that is gone", async () => {
    const s = setup();
    s.addVendor("ven_a", { directoryVendorId: "dv_gone" });

    await s.refusesWithoutTrace(() => s.invite("ven_a"), 409, NOT_INVITABLE);
    expect(await s.inviteEmails()).toEqual({ ven_a: null });
  });

  it.each([
    ["is live", { listed: "live" }],
    ["has an owner", { ownerOrgId: ORG }],
    ["has a claim waiting for an operator", { reviewOrgId: ORG }],
    ["has a claimant", { claimedByProfileId: CLAIMANT }],
  ])("has a listing that %s", async (_state, held) => {
    const s = setup();
    s.addVendor("ven_a");
    await s.list("ven_a");
    const { token } = s.lastLink();
    s.db.update(directoryVendors).set(held).run();

    await s.refusesWithoutTrace(() => s.invite("ven_a"), 409, NOT_INVITABLE);
    expect(await s.inviteEmails()).toEqual({ ven_a: null });

    s.db
      .update(directoryVendors)
      .set({ listed: "draft", ownerOrgId: null, reviewOrgId: null, claimedByProfileId: null })
      .run();
    expect((await s.preview(token)).status).toBe(200);
  });

  it("has a link used in the last minute, until the minute is over", async () => {
    const s = setup();
    s.addVendor("ven_a");
    await s.list("ven_a");
    s.db.update(vendorClaims).set({ consumedAt: Temporal.Now.instant() }).run();

    later(59 * SECOND_MS);
    await s.refusesWithoutTrace(() => s.invite("ven_a"), 409, NOT_INVITABLE);
    expect(await s.inviteEmails()).toEqual({ ven_a: FIRST });

    later(SECOND_MS);
    expect((await s.invite("ven_a")).status).toBe(200);
  });

  it("is deleted just before the write", async () => {
    const s = setup();
    s.addVendor("ven_a");
    await s.list("ven_a");
    const before = { listing: s.listing(), claims: s.claims() };
    beforeStatement(s.db, /^update "directory_vendors"/, () => {
      s.db.delete(vendors).run();
    });

    const res = await s.invite("ven_a");

    expect(res.status).toBe(404);
    expect(await jsonBody(res)).toEqual({ error: "vendor_not_found" });
    expect({ listing: s.listing(), claims: s.claims() }).toEqual(before);
    expect(s.links()).toHaveLength(1);
  });
});

describe("after a claim that came to nothing", () => {
  const claimed = async () => {
    const s = setup();
    s.addVendor("ven_a");
    await s.list("ven_a");
    expect((await s.consume(s.lastLink().token)).status).toBe(200);
    later(60 * SECOND_MS);
    await s.refusesWithoutTrace(() => s.invite("ven_a"), 409, NOT_INVITABLE);
    return s;
  };

  it("sends again once the operator has rejected it", async () => {
    const s = await claimed();
    s.db.$client.run(rejectSql(s.listing().id, ORG));

    expect(await s.inviteEmails()).toEqual({ ven_a: FIRST });
    expect((await s.invite("ven_a")).status).toBe(200);
    expect((await s.preview(s.lastLink().token)).status).toBe(200);
  });

  it("sends again once the claimant's account is erased", async () => {
    const s = await claimed();
    await Effect.runPromise(
      accountErasureService
        .erase({
          accountId: "acc_claimant",
          profileIds: [CLAIMANT],
          now: Temporal.Now.instant(),
          aiExpected: false,
          supportExpected: false,
        })
        .pipe(Effect.provideService(DbService, s.db)),
    );

    expect(await s.inviteEmails()).toEqual({ ven_a: FIRST });
    expect((await s.invite("ven_a")).status).toBe(200);
  });
});

describe("who may send, and how often", () => {
  it("answers another wedding's vendor as one that does not exist", async () => {
    const s = setup();
    s.addVendor("ven_a");
    await s.list("ven_a");
    const theirs = { as: OTHER_OWNER, weddingId: OTHER_WEDDING };

    await s.refusesWithoutTrace(() => s.invite("ven_a", SECOND, theirs), 404, {
      error: "vendor_not_found",
    });
    await s.refusesWithoutTrace(() => s.invite("ven_none"), 404, { error: "vendor_not_found" });
  });

  it("refuses a viewer, and a request with no session", async () => {
    const s = setup();
    s.addVendor("ven_a");
    await s.list("ven_a");

    await s.refusesWithoutTrace(() => s.invite("ven_a", SECOND, { as: VIEWER }), 403, {
      error: "read_only_role",
    });
    expect((await s.invite("ven_a", SECOND, { as: null })).status).toBe(401);
    expect(s.links()).toHaveLength(1);
  });

  it("asks for Crimson", async () => {
    const s = setup();
    s.addVendor("ven_a");
    await s.list("ven_a");
    setTier(s.db, BOOTSTRAP_WEDDING_ID, "gold");

    await s.refusesWithoutTrace(() => s.invite("ven_a"), 402, {
      error: "payment_required",
      tier: "crimson",
    });
  });

  it.each([[""], ["a@"], [`${"a".repeat(200)}@example.com`], [null], [7]])(
    "refuses %p as an address",
    async (to) => {
      const s = setup();
      s.addVendor("ven_a");
      await s.list("ven_a");

      await s.refusesWithoutTrace(() => s.invite("ven_a", to), 400, {
        error: "Missing or invalid fields",
      });
    },
  );

  it("shares list-in-directory's allowance", async () => {
    const s = setup({ listings: 10 });
    for (let i = 0; i < 6; i++) s.addVendor(`ven_${i}`);
    for (let i = 0; i < 5; i++) {
      const to = `${i}@hillside.example`;
      expect((await s.list(`ven_${i}`, to)).status).toBe(200);
      expect((await s.invite(`ven_${i}`, to)).status).toBe(200);
    }

    await s.refusesWithoutTrace(() => s.invite("ven_0"), 429, LIMITED);
    await s.refusesWithoutTrace(() => s.list("ven_5"), 429, LIMITED);
    expect((await s.invite("ven_0")).headers.get("retry-after")).toBe("60");
  });

  it("spends the allowance every vendor write spends", async () => {
    const s = setup({ writes: 2 });
    s.addVendor("ven_a");
    await s.list("ven_a");
    expect((await s.invite("ven_a")).status).toBe(200);

    await s.refusesWithoutTrace(() => s.invite("ven_a"), 429, LIMITED);
  });

  it("sends one vendor five links in 24 hours, the first listing's included", async () => {
    const s = setup();
    s.addVendor("ven_a");
    s.addVendor("ven_b");
    await s.list("ven_a", "0@hillside.example");
    await s.list("ven_b", "band@example.com");
    for (let i = 1; i < 5; i++) {
      later(SECOND_MS);
      expect((await s.invite("ven_a", `${i}@hillside.example`)).status).toBe(200);
    }

    await s.refusesWithoutTrace(() => s.invite("ven_a", "4@hillside.example"), 429, {
      error: "invite_limit",
    });
    expect(await s.inviteEmails()).toEqual({
      ven_a: "4@hillside.example",
      ven_b: "band@example.com",
    });
    expect((await s.invite("ven_b")).status).toBe(200);

    setSystemTime(START.epochMilliseconds + DAY_MS - SECOND_MS);
    await s.refusesWithoutTrace(() => s.invite("ven_a", "4@hillside.example"), 429, {
      error: "invite_limit",
    });
    setSystemTime(START.epochMilliseconds + DAY_MS);
    expect((await s.invite("ven_a", SECOND)).status).toBe(200);
  });
});

describe("the address an invite can go to again, in the vendor list", () => {
  it("follows the last one used, and is in the list alone", async () => {
    const s = setup();
    s.addVendor("ven_a");
    s.addVendor("ven_plain");
    await s.list("ven_a", FIRST);
    expect(await s.inviteEmails()).toEqual({ ven_a: FIRST, ven_plain: null });

    await s.invite("ven_a", SECOND);

    expect(await s.inviteEmails()).toEqual({ ven_a: SECOND, ven_plain: null });
    const patched = await s.req(
      EDITOR,
      "PATCH",
      `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/vendors/ven_a`,
      { notes: "Rang them" },
    );
    expect(await jsonBody(patched)).not.toHaveProperty("vendor.inviteEmail");
  });
});

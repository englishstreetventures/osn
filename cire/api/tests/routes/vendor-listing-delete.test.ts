import { afterEach, beforeAll, describe, expect, it, setSystemTime } from "bun:test";

import {
  directoryVendorCategories,
  directoryVendorPackages,
  directoryVendorPhotos,
  directoryVendors,
  vendorAvailability,
  vendorClaims,
  vendorEnquiries,
  vendorEnquirySends,
  vendors,
} from "@cire/db";
import {
  type DeletionRecord,
  type DeletionRecordStore,
  memoryDeletionRecordStore,
  missingDeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import { EmailError, EmailService, type SendEmailInput } from "@shared/email";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";

import { type AppOptions, createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { claimReviewService, type ClaimReviewSweepOptions } from "../../src/services/claim-review";
import type { EmailOutcome } from "../../src/services/enquiries";
import { createAssetsStub } from "../../src/services/invite-assets";
import type { OsnOrganiserEmailLookup } from "../../src/services/osn-bridge";
import { type ZapChatClient, ZapChatRejected } from "../../src/services/zap-bridge";
import { afterBatch, appRequest } from "../test-helpers";
import { fakeBillingBinding, vendorProAnswer } from "../test-helpers/billing-binding";
import { fakeZapChats } from "../test-helpers/fake-zap";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { everyoneHasAProfile } from "../test-helpers/profiles";
import { insertWedding } from "../test-helpers/wedding";

const ADMIN = "usr_admin";
const MEMBER = "usr_member";
const STRANGER = "usr_stranger";
const OTHER_ADMIN = "usr_other_admin";
const COUPLE = "usr_couple";
const ORG = "org_fern";
const OTHER_ORG = "org_moss";
const LISTING = "dv_fern";
const OTHER_LISTING = "dv_moss";
const WEDDING = "wed_mine";
const CHAT = "chat_held";
const WORDS = "Are you free on our date?";

const NOW = Temporal.Instant.from("2026-06-20T04:00:00.000Z");
const QUOTED_AT = Temporal.Instant.from("2026-07-01T04:00:00.000Z");

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

afterEach(() => {
  setSystemTime();
});

const roles: Record<string, "admin" | "member"> = {
  [`${ORG} ${ADMIN}`]: "admin",
  [`${ORG} ${MEMBER}`]: "member",
  [`${OTHER_ORG} ${OTHER_ADMIN}`]: "admin",
};

const unlimited = () => createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 });

const coupleAddress: OsnOrganiserEmailLookup = async (ids) => ({
  answered: true,
  emails: new Map(ids.map((id) => [id, `${id}@couple.test`])),
});

type Listing = Partial<typeof directoryVendors.$inferInsert>;

function addListing(db: TestDb, id: string, row: Listing = {}): void {
  db.insert(directoryVendors)
    .values({
      id,
      name: id,
      email: `${id}@vendor.test`,
      listed: "live",
      createdAt: NOW,
      updatedAt: NOW,
      ...row,
    })
    .run();
}

type Enquiry = Partial<typeof vendorEnquiries.$inferInsert>;

function addEnquiry(db: TestDb, id: string, listingId: string, row: Enquiry = {}): string {
  const weddingId = row.weddingId ?? WEDDING;
  const vendorId = `ven_${id}`;
  db.insert(vendors)
    .values({
      id: vendorId,
      weddingId,
      directoryVendorId: listingId,
      name: `Vendor ${listingId}`,
      category: "photography",
      createdAt: NOW,
      updatedAt: NOW,
    })
    .run();
  db.insert(vendorEnquiries)
    .values({
      id,
      weddingId,
      directoryVendorId: listingId,
      vendorId,
      pendingBody: row.zapChatId ? null : WORDS,
      createdBy: COUPLE,
      lastMessageAt: NOW,
      createdAt: NOW,
      updatedAt: NOW,
      ...row,
    })
    .run();
  return id;
}

const enquiryRow = (db: TestDb, id: string) =>
  db.select().from(vendorEnquiries).where(eq(vendorEnquiries.id, id)).get()!;

const everything = (db: TestDb) => ({
  listings: db.select().from(directoryVendors).orderBy(directoryVendors.id).all(),
  photos: db.select().from(directoryVendorPhotos).orderBy(directoryVendorPhotos.id).all(),
  packages: db.select().from(directoryVendorPackages).orderBy(directoryVendorPackages.id).all(),
  categories: db.select().from(directoryVendorCategories).all(),
  calendar: db.select().from(vendorAvailability).all(),
  claims: db.select().from(vendorClaims).orderBy(vendorClaims.id).all(),
  vendors: db.select().from(vendors).orderBy(vendors.id).all(),
  enquiries: db.select().from(vendorEnquiries).orderBy(vendorEnquiries.id).all(),
});

interface Seams {
  onMessage?: () => Promise<void>;
  onEmail?: () => Promise<void>;
  emailFails?: EmailError["reason"];
}

function setup(options: Partial<AppOptions> = {}, listing: Listing = { ownerOrgId: ORG }) {
  const db = createDb(":memory:");
  insertWedding(db, {
    id: WEDDING,
    slug: "mine",
    displayName: "Alex & Sam",
    owners: [COUPLE],
    createdAt: NOW,
  });
  addListing(db, LISTING, listing);
  addListing(db, OTHER_LISTING, { ownerOrgId: OTHER_ORG });

  const seams: Seams = {};
  const records = memoryDeletionRecordStore();
  const written: DeletionRecord[] = [];
  const assets = createAssetsStub();
  const fake = fakeZapChats();
  const zap: ZapChatClient = {
    ...fake.client,
    async sendC2bMessage(chatId, input) {
      await seams.onMessage?.();
      return fake.client.sendC2bMessage(chatId, input);
    },
  };
  const emails: SendEmailInput[] = [];
  const mail = (input: SendEmailInput): Effect.Effect<EmailOutcome> =>
    Effect.promise(async () => {
      emails.push(input);
      await seams.onEmail?.();
      return "taken" as const;
    });
  const app = createApp(db, {
    osnTestKey: auth.key,
    orgMembership: (orgId, profileId) => Promise.resolve(roles[`${orgId} ${profileId}`] ?? null),
    vendorPortalLimiter: unlimited(),
    enquiryLimiter: unlimited(),
    enquiryReadLimiter: unlimited(),
    enquiryZapClient: zap,
    enquiryEmailLayer: Layer.succeed(EmailService, {
      send: (input: SendEmailInput) =>
        Effect.flatMap(mail(input), () =>
          seams.emailFails
            ? Effect.fail(new EmailError({ reason: seams.emailFails }))
            : Effect.void,
        ),
    }),
    organiserEmailLookup: coupleAddress,
    resolveOsnProfileDisplays: everyoneHasAProfile,
    deletionRecords: {
      ...records,
      write: (record) =>
        Effect.suspend(() => {
          written.push(record);
          return records.write(record);
        }),
    },
    assets,
    ...options,
  });

  const send = async (method: string, path: string, caller: string | null, body?: unknown) => {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (caller) headers.authorization = `Bearer ${await auth.sign(caller)}`;
    const response = await appRequest(app, path, {
      method,
      headers,
      ...(body === undefined ? null : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  const remove = (caller: string | null = ADMIN, orgId = ORG, listingId = LISTING) =>
    send("DELETE", `/api/vendor/orgs/${orgId}/listing/${listingId}`, caller);
  const left: number[] = [];
  const couple = `/api/organiser/weddings/${WEDDING}/enquiries`;
  return {
    db,
    app,
    seams,
    records,
    written,
    assets,
    fake,
    zap,
    emails,
    mail,
    send,
    remove,
    left,
    leave: async () => {
      left.push((await remove()).status);
    },
    save: (body: Record<string, unknown>) =>
      send("PUT", `/api/vendor/orgs/${ORG}/listing`, ADMIN, {
        name: "Fern Studio",
        categories: ["photography"],
        ...body,
      }),
    write: (directoryVendorId = LISTING) =>
      send("POST", couple, COUPLE, {
        directoryVendorId,
        category: "photography",
        message: WORDS,
        repliesByEmailShown: true,
      }),
    move: (id: string) => send("POST", `${couple}/${id}/move`, COUPLE),
    reply: (id: string) => send("POST", `${couple}/${id}/messages`, COUPLE, { message: "Hello?" }),
    thread: (id: string) => send("GET", `${couple}/${id}/messages`, COUPLE),
    inbox: async () =>
      (await send("GET", couple, COUPLE)).body.enquiries as Record<string, unknown>[],
    quote: (id: string, amountMinor: number, seenMinor: number | null) =>
      send("POST", `/api/vendor/enquiries/${id}/quote`, ADMIN, {
        amountMinor,
        seenMinor,
        currency: "AUD",
      }),
  };
}

type Built = ReturnType<typeof setup>;

const dailyRun = (built: Built, options: ClaimReviewSweepOptions = {}) =>
  Effect.runPromise(
    claimReviewService
      .sweep(built.zap, {
        resolveDisplays: everyoneHasAProfile,
        vendorMail: { sendEmail: built.mail, enquiriesUrl: "https://vendor.test/#/enquiries" },
        emailOnly: { sendEmail: built.mail, lookup: coupleAddress },
        ...options,
      })
      .pipe(Effect.provideService(DbService, built.db)),
  );

const freeVendor = () => ({
  vendorBillingEnforced: true,
  billingBinding: fakeBillingBinding(vendorProAnswer(false)).binding,
});

const photoKeys = (listingId: string) => [
  `assets/${listingId}/photo-card`,
  `assets/${listingId}/photo-full`,
];

function fill({ db, assets }: Pick<Built, "db" | "assets">, listingId: string): void {
  const [cardImageKey, imageKey] = photoKeys(listingId) as [string, string];
  db.insert(directoryVendorPhotos)
    .values({
      id: `dvp_${listingId}`,
      directoryVendorId: listingId,
      imageKey,
      cardImageKey,
      position: 0,
      createdAt: NOW,
    })
    .run();
  for (const key of [imageKey, cardImageKey]) {
    void assets.put(key, new Uint8Array([1]), { httpMetadata: { contentType: "image/webp" } });
  }
  db.insert(directoryVendorPackages)
    .values({
      id: `dvk_${listingId}`,
      directoryVendorId: listingId,
      name: "Full day",
      position: 0,
    })
    .run();
  db.insert(directoryVendorCategories)
    .values({ directoryVendorId: listingId, category: "photography" })
    .run();
  db.insert(vendorAvailability)
    .values({ directoryVendorId: listingId, date: "2027-01-01", status: "booked" })
    .run();
  db.insert(vendorClaims)
    .values({
      id: `clm_${listingId}`,
      directoryVendorId: listingId,
      tokenHash: `hash_${listingId}`,
      email: "claimed@vendor.test",
      createdAt: NOW,
      expiresAt: NOW,
      consumedAt: NOW,
    })
    .run();
}

describe("who may delete a listing", () => {
  it.each([
    ["a member who is not an admin", MEMBER, ORG, 403, "forbidden"],
    ["someone outside the organisation", STRANGER, ORG, 403, "not_org_member"],
    ["an admin of another, through their own", OTHER_ADMIN, OTHER_ORG, 404, "listing_not_found"],
    ["someone signed out", null, ORG, 401, "unauthorised"],
  ])("not %s, and nothing is recorded", async (_, caller, orgId, status, error) => {
    const built = setup();
    fill(built, LISTING);
    const before = everything(built.db);
    expect(await built.remove(caller, orgId)).toEqual({ status, body: { error } });
    expect(everything(built.db)).toEqual(before);
    expect(built.written).toEqual([]);
  });

  it("not a claimant whose claim waits, and nothing is recorded", async () => {
    const built = setup({}, { reviewOrgId: ORG });
    fill(built, LISTING);
    const before = everything(built.db);
    expect(await built.remove()).toEqual({
      status: 409,
      body: { error: "listing_awaiting_confirmation" },
    });
    expect(everything(built.db)).toEqual(before);
    expect(built.written).toEqual([]);
  });
});

describe("what goes with a deleted listing", () => {
  it("its photos, packages, categories, calendar and claims, and no other listing's", async () => {
    const built = setup();
    fill(built, OTHER_LISTING);
    const { listings: _, ...others } = everything(built.db);
    fill(built, LISTING);
    expect(await built.remove()).toEqual({ status: 200, body: { deleted: true } });
    const { listings, ...rest } = everything(built.db);
    expect(listings.map(({ id }) => id)).toEqual([OTHER_LISTING]);
    expect(rest).toEqual(others);
  });

  it("both objects of each of its photos, and no other listing's", async () => {
    const built = setup();
    fill(built, LISTING);
    fill(built, OTHER_LISTING);
    expect((await built.remove()).status).toBe(200);
    expect([...built.assets._store.keys()].toSorted()).toEqual(photoKeys(OTHER_LISTING));
  });

  it("no vendor or enquiry of a couple's, and only its own enquiries close", async () => {
    const built = setup();
    addEnquiry(built.db, "enq_fern", LISTING, { status: "quoted", quotedMinor: 90_000 });
    addEnquiry(built.db, "enq_moss", OTHER_LISTING);
    const before = everything(built.db);
    expect((await built.remove()).status).toBe(200);
    const after = everything(built.db);
    expect(after.vendors).toEqual(before.vendors);
    expect(after.enquiries.map(({ id, status }) => [id, status])).toEqual([
      ["enq_fern", "closed"],
      ["enq_moss", "open"],
    ]);
    expect(after.enquiries[0]!.quotedMinor).toBe(90_000);
    expect(after.enquiries[1]).toEqual(before.enquiries[1]!);
  });
});

describe("an enquiry whose listing was deleted", () => {
  it("is neither handed over nor emailed by the daily run", async () => {
    const built = setup();
    insertWedding(built.db, { id: "wed_b", slug: "b", displayName: "B", owners: [COUPLE] });
    addEnquiry(built.db, "enq_waiting", LISTING);
    addEnquiry(built.db, "enq_owed", LISTING, {
      weddingId: "wed_b",
      routing: "email",
      emailDueAt: NOW,
    });
    expect((await built.remove()).status).toBe(200);
    expect((await dailyRun(built)).handedOff).toBe(0);
    expect(built.fake.calls).toEqual([]);
    expect(built.emails).toEqual([]);
    expect(everything(built.db).enquiries.map(({ status }) => status)).toEqual([
      "closed",
      "closed",
    ]);
  });

  it("takes no reply, and Zap is not called", async () => {
    const built = setup();
    built.fake.hold(CHAT, [COUPLE]);
    const id = addEnquiry(built.db, "enq_fern", LISTING, { zapChatId: CHAT });
    expect((await built.reply(id)).status).toBe(201);
    const called = built.fake.calls.length;
    expect((await built.remove()).status).toBe(200);
    expect(await built.reply(id)).toEqual({ status: 409, body: { error: "listing_gone" } });
    expect(built.fake.calls).toHaveLength(called);
  });

  it("still shows the couple its messages, as a conversation Zap has", async () => {
    const built = setup();
    built.fake.hold(CHAT, [COUPLE]);
    const id = addEnquiry(built.db, "enq_fern", LISTING, { zapChatId: CHAT });
    expect((await built.reply(id)).status).toBe(201);
    const before = await built.thread(id);
    expect(before.body.messages).toHaveLength(1);
    expect((await built.remove()).status).toBe(200);
    expect(await built.thread(id)).toEqual(before);
    expect(before.body.ended).toBe(false);
  });

  it.each<[string, string, Enquiry]>([
    ["a chat", "conversation", { zapChatId: CHAT }],
    ["a chat and an email with no address", "conversation", { zapChatId: CHAT, emailedAt: NOW }],
    [
      "a chat, once an email with an address",
      "conversation_and_email",
      { zapChatId: CHAT, emailedAt: NOW, emailCarriesAddress: true, emailAttempts: 1 },
    ],
    [
      "an email with an address",
      "email_with_address",
      { routing: "email", emailedAt: NOW, emailCarriesAddress: true, emailAttempts: 1 },
    ],
    [
      "an email with an address, re-opened since and waiting for its chat",
      "email_with_address",
      { routing: "thread", emailedAt: NOW, emailCarriesAddress: true, emailAttempts: 1 },
    ],
    ["an email with no address", "email", { routing: "email", emailedAt: NOW, emailAttempts: 1 }],
    ["an email sent while nobody owned the listing", "email", { unclaimedEmailedAt: NOW }],
    [
      "an email nobody could answer for",
      "email_unsure",
      { routing: "email", emailCarriesAddress: true, emailDueAt: NOW, emailAttempts: 1 },
    ],
    ["neither", "nothing", {}],
  ])("with %s, tells the couple it was closed after %s", async (_, closedAfter, row) => {
    const built = setup();
    const id = addEnquiry(built.db, "enq_fern", LISTING, row);
    addEnquiry(built.db, "enq_moss", OTHER_LISTING, row);
    expect((await built.remove()).status).toBe(200);
    const said = (await built.inbox()).map((one) => [one.id, one.status, one.closedAfter]);
    expect(said.toSorted()).toEqual([
      [id, "closed", closedAfter],
      ["enq_moss", "open", null],
    ]);
  });
});

describe("a quote taken back after the listing was deleted", () => {
  it.each([
    ["the same second, a first quote", 0, "open", null],
    ["the same second, a later quote", 0, "quoted", 90_000],
    ["a later second, a first quote", 5, "open", null],
    ["a later second, a later quote", 5, "quoted", 90_000],
  ] as const)(
    "%s: the enquiry stays closed at the amount it had",
    async (_, seconds, status, quotedMinor) => {
      setSystemTime(QUOTED_AT.epochMilliseconds);
      const built = setup();
      built.fake.hold(CHAT, [COUPLE]);
      const id = addEnquiry(built.db, "enq_fern", LISTING, {
        zapChatId: CHAT,
        status,
        quotedMinor,
      });
      built.db.update(vendors).set({ quotedMinor }).run();
      let closed: ReturnType<typeof enquiryRow> | undefined;
      built.seams.onMessage = async () => {
        setSystemTime(QUOTED_AT.epochMilliseconds + seconds * 1000);
        await built.leave();
        closed = enquiryRow(built.db, id);
        throw new ZapChatRejected(404, "the fake zap-api returned 404");
      };

      expect((await built.quote(id, 120_000, quotedMinor)).body).toEqual({
        error: "conversation_ended",
      });
      expect(built.left).toEqual([200]);
      expect(closed).toMatchObject({ status: "closed", quotedMinor: 120_000 });
      expect(enquiryRow(built.db, id)).toEqual({ ...closed!, quotedMinor });
      expect(built.db.select().from(vendors).get()!.quotedMinor).toBe(quotedMinor);
    },
  );
});

describe("an email accepted while the listing is deleted", () => {
  it("is recorded on the closed enquiry the couple has just sent, and on no other", async () => {
    const built = setup(freeVendor());
    const other = addEnquiry(built.db, "enq_moss", OTHER_LISTING, {
      routing: "email",
      status: "closed",
      emailCarriesAddress: true,
    });
    const before = enquiryRow(built.db, other);
    built.seams.onEmail = built.leave;
    const { status, body } = await built.write();
    expect(built.left).toEqual([200]);
    expect(built.emails).toHaveLength(1);
    expect(enquiryRow(built.db, other)).toEqual(before);
    const row = everything(built.db).enquiries.find(({ id }) => id !== other);
    expect(row).toMatchObject({ status: "closed", emailDueAt: null, emailAttempts: 1 });
    expect(row!.emailedAt).not.toBeNull();
    expect(status).toBe(201);
    expect(body.enquiry).toMatchObject({
      status: "closed",
      emailed: true,
      closedAfter: "email_with_address",
    });
  });

  it("is recorded by the daily run, which sends none it had not yet sent", async () => {
    const built = setup();
    const ids = Array.from({ length: 6 }, (_, n) => {
      const weddingId = `wed_${n}`;
      insertWedding(built.db, {
        id: weddingId,
        slug: weddingId,
        displayName: weddingId,
        owners: [COUPLE],
      });
      built.db.$client.exec(
        `UPDATE wedding_hosts SET added_by_osn_profile_id = 'usr_maker' WHERE wedding_id = '${weddingId}'`,
      );
      return addEnquiry(built.db, `enq_${n}`, LISTING, {
        weddingId,
        routing: "email",
        emailDueAt: NOW,
        emailCarriesAddress: true,
        updatedAt: NOW.add({ seconds: n }),
      });
    });
    const fiveOut = Promise.withResolvers<void>();
    built.seams.onEmail = () => {
      if (built.emails.length === 5) void built.leave().then(fiveOut.resolve);
      return fiveOut.promise;
    };

    await dailyRun(built, { owedEmailLimit: 6 });

    expect(built.left).toEqual([200]);
    expect(built.emails).toHaveLength(5);
    expect(
      ids.map((id) => {
        const { status, emailDueAt, emailedAt } = enquiryRow(built.db, id);
        return { status, emailDueAt, emailed: emailedAt !== null };
      }),
    ).toEqual(ids.map((_, n) => ({ status: "closed" as const, emailDueAt: null, emailed: n < 5 })));
  });
});

describe("an enquiry whose listing is deleted while its first send fails", () => {
  it.each<[string, () => Partial<AppOptions>, (built: Built) => Seams, string]>([
    [
      "the mail service refuses its email",
      freeVendor,
      ({ leave }) => ({ onEmail: leave, emailFails: "rate_limited" }),
      "email_unsure",
    ],
    [
      "nobody can answer for its email",
      freeVendor,
      ({ leave }) => ({ onEmail: leave, emailFails: "api_unreachable" }),
      "email_unsure",
    ],
    [
      "Zap does not take its message",
      () => ({}),
      ({ leave }) => ({
        onMessage: async () => {
          await leave();
          throw new Error("the fake zap-api did not answer");
        },
      }),
      "nothing",
    ],
  ])("answers that it is closed when %s", async (_, options, seams, closedAfter) => {
    const built = setup(options());
    Object.assign(built.seams, seams(built));
    const { status, body } = await built.write();
    expect(built.left).toEqual([200]);
    expect(status).toBe(201);
    expect(body.enquiry).toMatchObject({ status: "closed", closedAfter });
  });
});

describe("an enquiry sent to a listing nobody owned, once its new owner deletes it", () => {
  const closedAfter = async (built: Built) => {
    expect((await built.write()).status).toBe(201);
    expect(built.emails).toHaveLength(1);
    built.db
      .update(directoryVendors)
      .set({ ownerOrgId: ORG })
      .where(eq(directoryVendors.id, LISTING))
      .run();
    expect((await built.remove()).status).toBe(200);
    const [enquiry] = await built.inbox();
    expect(enquiry).toMatchObject({ status: "closed" });
    return enquiry!.closedAfter;
  };

  it.each<[string, Seams, string]>([
    ["the mail service took its email", {}, "email"],
    ["nobody could answer for its email", { emailFails: "api_unreachable" }, "email_unsure"],
    ["the mail service refused its email", { emailFails: "rate_limited" }, "nothing"],
  ])("reads as it stood when %s", async (_, seams, reads) => {
    const built = setup({}, { ownerOrgId: null });
    Object.assign(built.seams, seams);
    expect(await closedAfter(built)).toBe(reads);
  });

  it("reads as unsure when the Worker stops before the mail service answers", async () => {
    const built = setup({}, { ownerOrgId: null });
    const isOut = Promise.withResolvers<void>();
    built.seams.onEmail = () => {
      isOut.resolve();
      return new Promise(() => {});
    };
    void built.write();
    await isOut.promise;
    built.db
      .update(directoryVendors)
      .set({ ownerOrgId: ORG })
      .where(eq(directoryVendors.id, LISTING))
      .run();
    expect((await built.remove()).status).toBe(200);
    expect((await built.inbox())[0]).toMatchObject({
      status: "closed",
      closedAfter: "email_unsure",
    });
  });
});

const OPENS_A_CHAT: [string, (built: Built) => Promise<Record<string, unknown> | null>][] = [
  [
    "the couple's send",
    async (built) => (await built.write()).body.enquiry as Record<string, unknown>,
  ],
  [
    "a move from email",
    async (built) => {
      const id = addEnquiry(built.db, "enq_fern", LISTING, { routing: "email" });
      return (await built.move(id)).body.enquiry as Record<string, unknown>;
    },
  ],
  [
    "the daily run",
    async (built) => {
      addEnquiry(built.db, "enq_fern", LISTING);
      await dailyRun(built);
      return null;
    },
  ],
];

describe("a chat Zap opened while the listing was deleted", () => {
  it.each(OPENS_A_CHAT)("by %s keeps its id on the closed enquiry", async (_, open) => {
    const built = setup();
    built.seams.onMessage = built.leave;
    const answered = await open(built);
    expect(built.left).toEqual([200]);
    expect(built.fake.posted.map(({ chatId, body }) => [chatId, body])).toEqual([
      ["chat_1", WORDS],
    ]);
    const [row] = everything(built.db).enquiries;
    expect(row).toMatchObject({ status: "closed", zapChatId: "chat_1" });
    if (answered) {
      expect(answered).toMatchObject({
        status: "closed",
        zapChatId: "chat_1",
        closedAfter: "conversation",
      });
    }
  });

  it.each(OPENS_A_CHAT)("by %s sends its vendor no email and records none", async (_, open) => {
    const built = setup();
    built.seams.onMessage = built.leave;
    await open(built);
    expect(built.left).toEqual([200]);
    expect(built.fake.posted).toHaveLength(1);
    expect(built.emails).toEqual([]);
    const sends = built.db.select({ emailAt: vendorEnquirySends.emailAt }).from(vendorEnquirySends);
    expect(sends.all().filter(({ emailAt }) => emailAt !== null)).toEqual([]);
  });
});

const PACKAGE = { name: "Stale", description: null, price: null };

describe("a save of a listing's form", () => {
  it("that names a deleted listing makes no new one", async () => {
    const built = setup();
    expect((await built.remove()).status).toBe(200);
    const before = everything(built.db);
    expect(await built.save({ listingId: LISTING, packages: [PACKAGE] })).toEqual({
      status: 409,
      body: { error: "listing_gone" },
    });
    expect(everything(built.db)).toEqual(before);
  });

  it("that names a deleted listing changes nothing of one made since", async () => {
    const built = setup();
    expect((await built.remove()).status).toBe(200);
    const made = await built.save({
      listingId: null,
      packages: [{ name: "Half day", description: null, price: null }],
    });
    expect(made.status).toBe(200);
    expect((made.body.listing as { id: string }).id).not.toBe(LISTING);
    const before = everything(built.db);
    expect(
      await built.save({
        listingId: LISTING,
        name: "Stale",
        categories: ["cake"],
        packages: [PACKAGE],
      }),
    ).toEqual({ status: 409, body: { error: "listing_gone" } });
    expect(everything(built.db)).toEqual(before);
  });

  it("that believes there is none changes nothing of the one there is", async () => {
    const built = setup();
    fill(built, LISTING);
    const before = everything(built.db);
    expect(
      await built.save({
        listingId: null,
        name: "Stale",
        categories: ["cake"],
        packages: [PACKAGE],
      }),
    ).toEqual({ status: 409, body: { error: "listing_exists" } });
    expect(everything(built.db)).toEqual(before);
  });

  it.each([
    ["names the listing", { listingId: LISTING }],
    ["believes there is none", { listingId: null }],
    ["does not say", {}],
  ])("that %s, while a claim waits, is refused for the claim", async (_, says) => {
    const built = setup({}, { reviewOrgId: ORG });
    const before = everything(built.db);
    expect(await built.save(says)).toEqual({
      status: 409,
      body: { error: "listing_awaiting_confirmation" },
    });
    expect(everything(built.db)).toEqual(before);
  });

  it("that believed there was none is told there was one, when that one goes before the answer", async () => {
    const built = setup();
    afterBatch(built.db, () => {
      built.db.delete(directoryVendors).where(eq(directoryVendors.id, LISTING)).run();
    });
    expect(await built.save({ listingId: null })).toEqual({
      status: 409,
      body: { error: "listing_exists" },
    });
    expect(everything(built.db).listings.map(({ id }) => id)).toEqual([OTHER_LISTING]);
  });

  it("that names a listing is refused for its claim, when that claim is approved before the answer", async () => {
    const built = setup({}, { reviewOrgId: ORG });
    afterBatch(built.db, () => {
      built.db
        .update(directoryVendors)
        .set({ ownerOrgId: ORG, reviewOrgId: null })
        .where(eq(directoryVendors.id, LISTING))
        .run();
    });
    expect(await built.save({ listingId: LISTING })).toEqual({
      status: 409,
      body: { error: "listing_awaiting_confirmation" },
    });
    expect(everything(built.db).listings[0]).toMatchObject({ ownerOrgId: ORG, name: LISTING });
  });

  it.each([
    ["names the listing", { listingId: LISTING }],
    ["believes there is none", { listingId: null }],
    ["does not say", {}],
  ])(
    "that %s is refused for the claim that waited, when that claim is turned down before the answer",
    async (_, says) => {
      const built = setup({}, { reviewOrgId: ORG });
      afterBatch(built.db, () => {
        built.db
          .update(directoryVendors)
          .set({ reviewOrgId: null })
          .where(eq(directoryVendors.id, LISTING))
          .run();
      });
      expect(await built.save(says)).toEqual({
        status: 409,
        body: { error: "listing_awaiting_confirmation" },
      });
      expect(everything(built.db).listings[0]).toMatchObject({
        name: LISTING,
        ownerOrgId: null,
        reviewOrgId: null,
      });
    },
  );

  it.each([
    ["names the listing", { listingId: LISTING }],
    ["does not say", {}],
  ])("that %s saves the one there is", async (_, says) => {
    const built = setup();
    fill(built, LISTING);
    const { status, body } = await built.save({ ...says, packages: [PACKAGE] });
    expect(status).toBe(200);
    expect(body.listing).toMatchObject({
      id: LISTING,
      name: "Fern Studio",
      categories: ["photography"],
      packages: [PACKAGE],
    });
  });

  it("that does not say makes the first one", async () => {
    const built = setup();
    built.db.delete(directoryVendors).where(eq(directoryVendors.id, LISTING)).run();
    const { status, body } = await built.save({ packages: [PACKAGE] });
    expect(status).toBe(200);
    expect(body.listing).toMatchObject({
      name: "Fern Studio",
      categories: ["photography"],
      packages: [PACKAGE],
    });
  });
});

describe("a delete that names a listing since replaced", () => {
  it("leaves the new one, and records nothing", async () => {
    const built = setup();
    expect((await built.remove()).status).toBe(200);
    expect((await built.save({ listingId: null })).status).toBe(200);
    const before = everything(built.db);
    expect(await built.remove()).toEqual({ status: 404, body: { error: "listing_not_found" } });
    expect(everything(built.db)).toEqual(before);
    expect(built.written).toHaveLength(1);
  });

  it("leaves one made while its own record was written, and takes that record back", async () => {
    const records = memoryDeletionRecordStore();
    let colleague: (() => Promise<unknown>) | undefined;
    const store: DeletionRecordStore = {
      ...records,
      write: (record) =>
        records.write(record).pipe(
          Effect.tap(() =>
            Effect.promise(async () => {
              const run = colleague;
              colleague = undefined;
              await run?.();
            }),
          ),
        ),
    };
    const built = setup({ deletionRecords: store });
    let made: ReturnType<typeof everything> | undefined;
    colleague = async () => {
      await built.leave();
      await built.save({ listingId: null });
      made = everything(built.db);
    };
    expect(await built.remove()).toEqual({ status: 404, body: { error: "listing_not_found" } });
    expect(built.left).toEqual([200]);
    expect(made!.listings).toHaveLength(2);
    expect(everything(built.db)).toEqual(made!);
    expect(records.records()).toHaveLength(1);
  });
});

describe("an enquiry sent as its listing is deleted", () => {
  it.each([
    [
      "by email",
      (leave: () => Promise<void>): Partial<AppOptions> => ({
        ...freeVendor(),
        organiserEmailLookup: async (ids) => {
          await leave();
          return coupleAddress(ids);
        },
      }),
    ],
    [
      "to a conversation",
      (leave: () => Promise<void>): Partial<AppOptions> => ({
        vendorBillingEnforced: true,
        billingBinding: fakeBillingBinding({
          check: async (ref, feature) => {
            await leave();
            return vendorProAnswer(true).check!(ref, feature);
          },
        }).binding,
      }),
    ],
  ])("%s is not stored, and answers 404", async (_, whileItIsSent) => {
    const built: Built = setup(whileItIsSent(() => built.leave()));
    expect(await built.write()).toEqual({ status: 404, body: { error: "enquiry_not_found" } });
    expect(built.left).toEqual([200]);
    expect(everything(built.db).enquiries).toEqual([]);
    expect(built.db.select().from(vendorEnquirySends).all()).toEqual([]);
    expect(built.fake.calls).toEqual([]);
    expect(built.emails).toEqual([]);
  });
});

describe("the record of a deleted listing", () => {
  it("is written first: without it nothing is deleted", async () => {
    const built = setup({ deletionRecords: missingDeletionRecordStore() });
    fill(built, LISTING);
    addEnquiry(built.db, "enq_fern", LISTING);
    const before = everything(built.db);
    expect(await built.remove()).toEqual({
      status: 503,
      body: { error: "Could not delete listing, try again" },
    });
    expect(everything(built.db)).toEqual(before);
    expect([...built.assets._store.keys()].toSorted()).toEqual(photoKeys(LISTING));
  });

  it("holds the kind, the time and the listing's id, and nothing else", async () => {
    setSystemTime(QUOTED_AT.epochMilliseconds);
    const built = setup();
    expect((await built.remove()).status).toBe(200);
    expect(built.records.records()).toEqual([
      {
        v: 1,
        kind: "vendor_listing_deleted",
        at: QUOTED_AT.epochMilliseconds,
        listingId: LISTING,
      },
    ] as never);
  });
});

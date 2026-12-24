import { beforeAll, describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  directoryVendors,
  events,
  vendorClaims,
  vendorEnquiries,
  vendors,
} from "@cire/db";
import { EVENT_NAMES_CONSENT } from "@cire/dietary/enquiry-details";
import { makeLogEmailLive } from "@shared/email";
import { createRateLimiter } from "@shared/rate-limit";
import { sql } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import type { ZapChatClient } from "../../src/services/zap-bridge";
import { appRequest, setTier } from "../test-helpers";
import { fakeBillingBinding, vendorProAnswer } from "../test-helpers/billing-binding";
import { instantOf } from "../test-helpers/instant";
import { makeOsnTestAuth, type OsnTestAuth } from "../test-helpers/osn-token";

const OWNER = "usr_dev_bootstrap_owner";
const VENDOR = "usr_vendor_claimer";
const ORG = "org_photos";
const LISTING = "dv_claimed";
const VERSION = EVENT_NAMES_CONSENT.version;
const DAY = { id: "evt_nikah", date: "2027-03-06" };
const NAMED = { events: [{ ...DAY, name: "Nikah" }] };
const OUTDATED = [422, { error: "event_names_consent_outdated" }];

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

const zap: ZapChatClient = {
  provisionC2bChat: async () => ({ chatId: "chat_1" }),
  addC2bMember: async () => {},
  sendC2bMessage: async () => ({ messageId: "msg_1", createdAt: 1 }),
  listC2bMessages: async () => ({ messages: [] }),
};

function setup(subscribed = true) {
  const db = createDb(":memory:");
  seedDb(db);
  db.delete(events).run();
  setTier(db, BOOTSTRAP_WEDDING_ID, "crimson");
  db.insert(events)
    .values({
      id: DAY.id,
      weddingId: BOOTSTRAP_WEDDING_ID,
      slug: "nikah",
      name: "Nikah",
      description: "",
      startAt: "2027-03-06T10:00:00+11:00",
      endAt: "",
      timezone: "Australia/Sydney",
      sortOrder: 0,
    })
    .run();
  const now = new Date();
  db.insert(directoryVendors)
    .values({
      id: LISTING,
      ownerOrgId: ORG,
      name: "Claimed Photography",
      email: "claimed@vendor.test",
      listed: "live",
      claimedByProfileId: VENDOR,
      createdAt: instantOf(now),
      updatedAt: instantOf(now),
    })
    .run();
  const mail = makeLogEmailLive();
  const wide = () => createRateLimiter({ maxRequests: 1000, windowMs: 60_000 });
  const app = createApp(db, {
    osnTestKey: auth.key,
    enquiryZapClient: zap,
    enquiryEmailLayer: mail.layer,
    billingBinding: fakeBillingBinding(vendorProAnswer(subscribed)).binding,
    vendorBillingEnforced: true,
    organiserEmailLookup: async (ids) => ({
      answered: true,
      emails: new Map(ids.map((id) => [id, "owner@couple.test"])),
    }),
    orgMembership: async (_orgId, profileId) => (profileId === VENDOR ? "admin" : null),
    profileOrgs: async () => [
      {
        id: ORG,
        handle: "photos",
        name: "Photos",
        description: null,
        avatarUrl: null,
        ownerId: VENDOR,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ],
    enquiryLimiter: wide(),
    enquiryReachLimiter: wide(),
  });
  const call = async (method: string, path: string, profileId: string, body?: unknown) => {
    const res = await appRequest(app, path, {
      method,
      headers: {
        Authorization: `Bearer ${await auth.sign(profileId)}`,
        "Content-Type": "application/json",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, text: await res.text() };
  };
  const enquiries = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/enquiries`;
  return {
    db,
    mail,
    send: async (body: Record<string, unknown>) => {
      const { status, text } = await call("POST", enquiries, OWNER, {
        directoryVendorId: LISTING,
        category: "photography",
        message: "Are you free?",
        repliesByEmailShown: true,
        ...body,
      });
      return { status, text, body: JSON.parse(text) as Record<string, unknown> };
    },
    coupleInbox: () => call("GET", enquiries, OWNER),
    vendorInbox: () => call("GET", "/api/vendor/enquiries", VENDOR),
    held: () =>
      db.all<{ events: string | null; version: string | null }>(
        sql`SELECT shared_events AS events, shared_names_consent_version AS version FROM vendor_enquiries`,
      ),
  };
}

describe("the version of the words a couple saw when they sent an event's name", () => {
  it.each([true, false])("is stored with the name (thread %p)", async (thread) => {
    const s = setup(thread);
    expect((await s.send({ details: NAMED, nameConsentVersion: VERSION })).status).toBe(201);
    expect(s.held()).toEqual([
      { events: '[{"date":"2027-03-06","name":"Nikah"}]', version: VERSION },
    ]);
  });

  it.each([
    ["a date alone", { events: [DAY] }],
    ["an area alone", { area: "Bowral" }],
    ["nothing", undefined],
  ])("is not stored for %s, whatever the portal sends", async (_label, details) => {
    for (const thread of [true, false]) {
      const s = setup(thread);
      // eslint-disable-next-line no-await-in-loop
      const res = await s.send({ details, nameConsentVersion: VERSION });
      expect([res.status, s.held()[0]?.version]).toEqual([201, null]);
    }
  });

  it.each([
    ["missing", {}],
    ["empty", { nameConsentVersion: "" }],
    ["an older one", { nameConsentVersion: "2026-12-01" }],
    ["one the API does not know yet", { nameConsentVersion: "2099-01-01" }],
  ])("%s: the name is refused with 422, and nothing is written or sent", async (_l, version) => {
    const s = setup();
    const res = await s.send({ details: NAMED, ...version });
    expect([res.status, res.body]).toEqual(OUTDATED);
    expect(s.db.select().from(vendorEnquiries).all()).toEqual([]);
    expect(s.db.select().from(vendors).all()).toEqual([]);
    expect(s.db.select().from(vendorClaims).all()).toEqual([]);
    expect(s.mail.recorded()).toEqual([]);
  });

  it("is refused past 64 characters: 400", async () => {
    const s = setup();
    expect((await s.send({ nameConsentVersion: "x".repeat(65) })).status).toBe(400);
    expect(s.held()).toEqual([]);
  });

  it("does not come before the refusal of details for a vendor already written to", async () => {
    const s = setup();
    await s.send({});
    const res = await s.send({ details: NAMED });
    expect([res.status, res.body]).toEqual([409, { error: "already_enquired" }]);
  });

  it.each([true, false])("is in no answer and no email (thread %p)", async (thread) => {
    const s = setup(thread);
    const sent = await s.send({ details: NAMED, nameConsentVersion: VERSION });
    const texts = [
      sent.text,
      (await s.coupleInbox()).text,
      (await s.vendorInbox()).text,
      JSON.stringify(s.mail.recorded()),
    ];
    for (const text of texts) {
      expect(text).toContain("Nikah");
      expect(text).not.toContain(VERSION);
      expect(text).not.toMatch(/consent/i);
    }
  });
});

describe("an enquiry that names some events, or none", () => {
  const WALIMA = { id: "evt_walima", date: "2027-03-07" };
  const withTwo = () => {
    const s = setup();
    const nikah = s.db.select().from(events).get()!;
    s.db
      .insert(events)
      .values({
        ...nikah,
        id: WALIMA.id,
        slug: "walima",
        name: "Walima",
        startAt: "2027-03-07T10:00:00+11:00",
        sortOrder: 1,
      })
      .run();
    return s;
  };

  it.each([
    ["a date alone", { events: [DAY] }],
    ["an area alone", { area: "Bowral" }],
  ])("needs no version for %s", async (_label, details) => {
    const s = setup();
    expect((await s.send({ details })).status).toBe(201);
    expect(s.held()[0]?.version).toBeNull();
  });

  it("stores the version when one of two events is named, and refuses that name without it", async () => {
    const details = { events: [DAY, { ...WALIMA, name: "Walima" }] };
    const refused = withTwo();
    const res = await refused.send({ details });
    expect([res.status, res.body, refused.held()]).toEqual([...OUTDATED, []]);
    const s = withTwo();
    expect((await s.send({ details, nameConsentVersion: VERSION })).status).toBe(201);
    expect(s.held()).toEqual([
      { events: '[{"date":"2027-03-06"},{"date":"2027-03-07","name":"Walima"}]', version: VERSION },
    ]);
  });
});

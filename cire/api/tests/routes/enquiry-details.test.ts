import { beforeAll, describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  directoryVendors,
  events,
  vendorClaims,
  vendorEnquiries,
  vendors,
  weddings,
} from "@cire/db";
import { EVENT_NAMES_CONSENT } from "@cire/dietary/enquiry-details";
import { makeLogEmailLive } from "@shared/email";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import { MAX_EVENTS } from "../../src/schemas/import";
import type { ZapChatClient } from "../../src/services/zap-bridge";
import { appRequest, beforeStatement, recordStatements, setTier } from "../test-helpers";
import { fakeBillingBinding, vendorProAnswer } from "../test-helpers/billing-binding";
import { captureSpans } from "../test-helpers/capture-spans";
import { instantOf } from "../test-helpers/instant";
import { counterValue } from "../test-helpers/metrics-harness";
import { makeOsnTestAuth, type OsnTestAuth } from "../test-helpers/osn-token";
import { insertWedding } from "../test-helpers/wedding";

const OWNER = "usr_dev_bootstrap_owner";
const VENDOR = "usr_vendor_claimer";
const ORG = "org_photos";
const CLAIMED = "dv_claimed";
const UNCLAIMED = "dv_unclaimed";

const CEREMONY = {
  id: "evt_ceremony",
  name: "Garden Ceremony",
  startAt: "2027-03-05T21:00:00.000Z",
  timezone: "Australia/Sydney",
  venueName: "Bendooley Estate",
  address: "3020 Old Hume Highway, Berrima NSW 2577",
  mapsUrl: "https://maps.app.goo.gl/secretpin",
  description: "Bring a hat",
};
const LOCAL_CEREMONY = { ...CEREMONY, startAt: "2027-03-06T08:00:00+11:00" };
const SANGEET = {
  id: "evt_sangeet",
  name: "Sangeet",
  startAt: "2027-03-07T18:00:00+11:00",
  timezone: "Australia/Sydney",
};
const NEVER_SENT = [
  "Bendooley Estate",
  "3020 Old Hume",
  "maps.app.goo.gl",
  "Bring a hat",
  CEREMONY.id,
  SANGEET.id,
];

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

function fakeZap() {
  const sent: string[] = [];
  let chats = 0;
  const client: ZapChatClient = {
    async provisionC2bChat() {
      return { chatId: `chat_${++chats}` };
    },
    async addC2bMember() {},
    async sendC2bMessage(_chatId, input) {
      sent.push(input.body);
      return { messageId: `msg_${sent.length}`, createdAt: 1 };
    },
    async listC2bMessages() {
      return { messages: [] };
    },
  };
  return { client, sent, chats: () => chats };
}

interface EventSeed {
  id: string;
  name: string;
  startAt: string;
  timezone?: string;
  venueName?: string;
  address?: string;
  mapsUrl?: string;
  description?: string;
}

type Db = ReturnType<typeof createDb>;

function addEvent(db: Db, seed: EventSeed, sortOrder: number, weddingId = BOOTSTRAP_WEDDING_ID) {
  db.insert(events)
    .values({
      description: "",
      endAt: "",
      timezone: "Australia/Sydney",
      ...seed,
      weddingId,
      slug: seed.id,
      sortOrder,
    })
    .run();
}

function setup(options: { subscribed?: boolean; events?: EventSeed[] } = {}) {
  const db = createDb(":memory:");
  seedDb(db);
  db.delete(events).run();
  setTier(db, BOOTSTRAP_WEDDING_ID, "crimson");
  (options.events ?? [LOCAL_CEREMONY, SANGEET]).forEach((seed, i) => addEvent(db, seed, i));
  const now = new Date();
  insertWedding(db, {
    id: "wed_other",
    slug: "other",
    displayName: "Other",
    owners: ["usr_bob"],
    createdAt: now,
    updatedAt: now,
  });
  addEvent(
    db,
    { id: "evt_other", name: "Other Party", startAt: "2027-01-01T16:00:00+10:00" },
    0,
    "wed_other",
  );
  db.insert(directoryVendors)
    .values([
      {
        id: CLAIMED,
        ownerOrgId: ORG,
        name: "Claimed Photography",
        email: "claimed@vendor.test",
        listed: "live",
        claimedByProfileId: VENDOR,
        createdAt: instantOf(now),
        updatedAt: instantOf(now),
      },
      {
        id: UNCLAIMED,
        ownerOrgId: null,
        name: "Unclaimed Florals",
        email: "unclaimed@vendor.test",
        leadForwardEmail: "leads@vendor.test",
        listed: "live",
        createdAt: instantOf(now),
        updatedAt: instantOf(now),
      },
    ])
    .run();
  const zap = fakeZap();
  const mail = makeLogEmailLive();
  const billing = fakeBillingBinding(vendorProAnswer(options.subscribed ?? true));
  const wide = () => createRateLimiter({ maxRequests: 1000, windowMs: 60_000 });
  const app = createApp(db, {
    osnTestKey: auth.key,
    enquiryZapClient: zap.client,
    enquiryEmailLayer: mail.layer,
    billingBinding: billing.binding,
    vendorBillingEnforced: true,
    organiserEmailLookup: async (ids) => ({
      answered: true,
      emails: new Map(ids.map((id) => [id, "owner@couple.test"])),
    }),
    orgMembership: async (_orgId, profileId) => (profileId === VENDOR ? "admin" : null),
    profileOrgs: async (profileId) =>
      profileId === VENDOR
        ? [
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
          ]
        : [],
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
    const text = await res.text();
    return { status: res.status, text, body: JSON.parse(text) as Record<string, any> };
  };
  const wedding = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}`;
  return {
    db,
    zap,
    mail,
    billing,
    send: (details?: unknown, listing = CLAIMED) =>
      call("POST", `${wedding}/enquiries`, OWNER, {
        directoryVendorId: listing,
        category: "photography",
        message: "Are you free?",
        repliesByEmailShown: true,
        ...(details === undefined
          ? {}
          : { details, nameConsentVersion: EVENT_NAMES_CONSENT.version }),
      }),
    reach: (listing = CLAIMED) => call("POST", `${wedding}/directory/${listing}/reach`, OWNER),
    coupleInbox: () => call("GET", `${wedding}/enquiries`, OWNER),
    vendorInbox: () => call("GET", "/api/vendor/enquiries", VENDOR),
    quote: (id: string) =>
      call("POST", `/api/vendor/enquiries/${id}/quote`, VENDOR, {
        amountMinor: 100_00,
        currency: "AUD",
        seenMinor: null,
      }),
    row: () => db.select().from(vendorEnquiries).get(),
  };
}

const wroteNothing = (s: ReturnType<typeof setup>) => {
  expect(s.db.select().from(vendorEnquiries).all()).toEqual([]);
  expect(s.db.select().from(vendors).all()).toEqual([]);
  expect(s.db.select().from(vendorClaims).all()).toEqual([]);
  expect(s.mail.recorded()).toEqual([]);
  expect(s.zap.chats()).toBe(0);
  expect(s.billing.calls).toEqual([]);
};

const PICKED = {
  ceremonyDate: { id: CEREMONY.id, date: "2027-03-06" },
  ceremony: { id: CEREMONY.id, date: "2027-03-06", name: "Garden Ceremony" },
  sangeet: { id: SANGEET.id, date: "2027-03-07", name: "Sangeet" },
};

describe("what the composer offers", () => {
  it("lists each event by name and its own calendar day, and Settings' guest number, and no place", async () => {
    const s = setup({ events: [SANGEET, LOCAL_CEREMONY] });
    s.db
      .update(weddings)
      .set({ guestCountEstimate: 140 })
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
      .run();
    const { status, body, text } = await s.reach();
    expect(status).toBe(200);
    expect(body.sharing).toEqual({
      enquired: null,
      events: [
        { id: CEREMONY.id, name: "Garden Ceremony", date: "2027-03-06", canSendName: true },
        { id: SANGEET.id, name: "Sangeet", date: "2027-03-07", canSendName: true },
      ],
      guestCountEstimate: 140,
    });
    for (const words of NEVER_SENT.slice(0, 4)) expect(text).not.toContain(words);
    expect(text).not.toContain("Other Party");
  });

  it("takes the day an event's start is written on, and leaves out one that holds no real date", async () => {
    const s = setup({
      events: [
        { id: "evt_legacy", name: "Legacy", startAt: "2026-11-14T15:00", timezone: "AEST" },
        { id: "evt_bare", name: "Bare", startAt: "2026-11-15" },
        { id: "evt_never", name: "Never", startAt: "2026-02-30T10:00" },
        { id: "evt_blank", name: "Blank", startAt: "" },
      ],
    });
    const { body } = await s.reach();
    expect(body.sharing.events.map((e: { id: string; date: string }) => [e.id, e.date])).toEqual([
      ["evt_legacy", "2026-11-14"],
      ["evt_bare", "2026-11-15"],
    ]);
  });

  it("folds a name to one clean line, and says when a name cannot be sent", async () => {
    const s = setup({
      events: [
        { id: "a", name: "Welcome\n\u202Edrinks", startAt: "2027-03-01T10:00:00+11:00" },
        { id: "b", name: "", startAt: "2027-03-02T10:00:00+11:00" },
        {
          id: "c",
          name: "Lunch at Bendooley Estate",
          venueName: "Bendooley Estate",
          startAt: "2027-03-03T10:00:00+11:00",
        },
        { id: "d", name: "x".repeat(400), startAt: "2027-03-04T10:00:00+11:00" },
      ],
    });
    const { body } = await s.reach();
    expect(body.sharing.events).toEqual([
      { id: "a", name: "Welcome drinks", date: "2027-03-01", canSendName: true },
      { id: "b", name: "", date: "2027-03-02", canSendName: false },
      { id: "c", name: "Lunch at Bendooley Estate", date: "2027-03-03", canSendName: false },
      { id: "d", name: `${"x".repeat(119)}…`, date: "2027-03-04", canSendName: true },
    ]);
    for (const [id, name, date] of [
      ["b", "", "2027-03-02"],
      ["c", "Lunch at Bendooley Estate", "2027-03-03"],
    ]) {
      // eslint-disable-next-line no-await-in-loop
      const refused = await s.send({ events: [{ id, date, name }] });
      expect([refused.status, refused.body]).toEqual([409, { error: "event_details_changed" }]);
    }
    expect((await s.send({ events: [{ id: "c", date: "2027-03-03" }] })).status).toBe(201);
    expect((await s.vendorInbox()).text).not.toContain("Lunch at");
  });

  it("says a second send stands, for a listing no longer live too", async () => {
    const s = setup();
    expect((await s.send()).status).toBe(201);
    expect((await s.reach()).body.sharing.enquired).toBe("stands");
    s.db.update(directoryVendors).set({ listed: "draft" }).run();
    const hidden = await s.reach();
    expect(hidden.status).toBe(200);
    expect(hidden.body.sharing.enquired).toBe("stands");
  });

  it.each([
    ["the vendor still replies by email", false, {}, "stands"],
    ["the vendor subscribed and the email went", true, {}, "can_move"],
    [
      "the email is still being sent",
      true,
      { emailDueAt: Temporal.Now.instant().add({ minutes: 10 }), emailedAt: null },
      "stands",
    ],
    ["the enquiry is closed", true, { status: "closed" as const }, "stands"],
  ])(
    "answers for an email enquiry when %s, as a second send then does",
    async (_l, now, set, says) => {
      const s = setup({ subscribed: false });
      expect((await s.send()).body.enquiry.routing).toBe("email");
      s.db
        .update(vendorEnquiries)
        .set({ emailDueAt: null, ...set })
        .run();
      const next = setupOver(s, now);
      expect((await next.reach()).body.sharing.enquired).toBe(says);
      const again = await next.send();
      expect(again.body.enquiry.routing).toBe(says === "can_move" ? "thread" : "email");
    },
  );
});

function setupOver(s: ReturnType<typeof setup>, subscribed: boolean) {
  const app = createApp(s.db, {
    osnTestKey: auth.key,
    enquiryZapClient: s.zap.client,
    enquiryEmailLayer: s.mail.layer,
    billingBinding: fakeBillingBinding(vendorProAnswer(subscribed)).binding,
    vendorBillingEnforced: true,
    organiserEmailLookup: async () => ({
      answered: true,
      emails: new Map([[OWNER, "owner@couple.test"]]),
    }),
  });
  const post = async (path: string, body?: unknown) => {
    const res = await appRequest(app, `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${await auth.sign(OWNER)}`,
        "Content-Type": "application/json",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  return {
    reach: () => post(`/directory/${CLAIMED}/reach`),
    send: () =>
      post("/enquiries", {
        directoryVendorId: CLAIMED,
        category: "photography",
        message: "Again",
        repliesByEmailShown: true,
      }),
  };
}

const CHOICES = {
  date: { events: [PICKED.ceremonyDate] },
  area: { area: "Bowral" },
  guests: { guestCount: 120 },
};
const WORDS = { date: "6 Mar 2027", area: "Bowral", guests: "About 120" };
const KEYS = { date: "events", area: "area", guests: "guestCount" };
type Choice = keyof typeof CHOICES;
const NAMES: readonly Choice[] = ["date", "area", "guests"];
const subsets = Array.from({ length: 8 }, (_, bits) =>
  NAMES.filter((_n, i) => (bits & (1 << i)) !== 0),
);

describe("the vendor sees what was chosen and nothing else", () => {
  it.each(
    subsets.flatMap((chosen) =>
      [true, false].map(
        (subscribed) => [chosen.join("+") || "nothing", subscribed, chosen] as const,
      ),
    ),
  )(
    "%s, by thread %p: row, vendor list, couple list, quote and mail",
    async (_l, subscribed, chosen) => {
      const s = setup({ subscribed });
      const details = Object.assign({}, ...chosen.map((c) => CHOICES[c])) as object;
      const opened = await s.send(chosen.length === 0 ? undefined : details);
      expect(opened.status).toBe(201);
      const answers = [
        opened.body.enquiry,
        (await s.vendorInbox()).body.enquiries[0],
        (await s.coupleInbox()).body.enquiries[0],
        ...(subscribed ? [(await s.quote(opened.body.enquiry.id)).body.enquiry] : []),
      ];
      for (const enquiry of answers) {
        if (chosen.length === 0) {
          expect(Object.hasOwn(enquiry, "details")).toBe(false);
        } else {
          expect(Object.keys(enquiry.details).toSorted()).toEqual(
            chosen.map((c) => KEYS[c]).toSorted(),
          );
          expect(enquiry.details).toEqual({
            ...details,
            ...(chosen.includes("date") ? { events: [{ date: "2027-03-06" }] } : {}),
          });
        }
        const printed = JSON.stringify(enquiry);
        for (const words of [...NEVER_SENT, "Garden Ceremony", "Sangeet"]) {
          expect(printed).not.toContain(words);
        }
      }
      const mail = s.mail.recorded().find((m) => m.template === "enquiry-new");
      for (const name of NAMES) {
        expect(mail!.text.includes(WORDS[name])).toBe(chosen.includes(name));
        expect(mail!.html.includes(WORDS[name])).toBe(chosen.includes(name));
      }
      for (const words of [...NEVER_SENT, "Garden Ceremony", "Sangeet"]) {
        expect(mail!.text + mail!.html).not.toContain(words);
      }
    },
  );

  it("sends a name only with the event it was asked for", async () => {
    const s = setup();
    expect(
      (await s.send({ events: [PICKED.ceremonyDate, PICKED.sangeet] })).body.enquiry.details,
    ).toEqual({ events: [{ date: "2027-03-06" }, { date: "2027-03-07", name: "Sangeet" }] });
    expect((await s.vendorInbox()).text).not.toContain("Garden Ceremony");
  });

  it.each([true, false])(
    "reads the wedding's enquiry with this vendor once, details chosen: %s",
    async (withDetails) => {
      const s = setup();
      const statements = recordStatements(s.db);
      expect((await s.send(withDetails ? { area: "Bowral" } : undefined)).status).toBe(201);
      const reads = statements.filter(({ sql }) => /^select .* from "vendor_enquiries" /.test(sql));
      expect(reads).toHaveLength(1);
    },
  );

  it("mails an unclaimed listing and its forwarding address the same details", async () => {
    const s = setup();
    expect((await s.send({ events: [PICKED.ceremony], area: "Bowral" }, UNCLAIMED)).status).toBe(
      201,
    );
    const mails = s.mail.recorded();
    expect(mails.map((m) => m.to).toSorted()).toEqual([
      "leads@vendor.test",
      "unclaimed@vendor.test",
    ]);
    for (const m of mails) {
      expect(m.text).toContain("Event: Garden Ceremony on Sat, 6 Mar 2027\nArea: Bowral");
      expect(m.text).not.toContain("Guests");
    }
  });

  it("keeps what was sent when the event is renamed, moved and deleted", async () => {
    const s = setup();
    await s.send({ events: [PICKED.ceremony], area: "Bowral" });
    const sent = { events: [{ date: "2027-03-06", name: "Garden Ceremony" }], area: "Bowral" };
    s.db
      .update(events)
      .set({ name: "Beach Ceremony", startAt: "2027-05-01T10:00:00+10:00" })
      .where(eq(events.id, CEREMONY.id))
      .run();
    expect((await s.vendorInbox()).body.enquiries[0].details).toEqual(sent);
    s.db.delete(events).where(eq(events.id, CEREMONY.id)).run();
    expect((await s.vendorInbox()).body.enquiries[0].details).toEqual(sent);
  });

  it("reads a row with nothing stored, and one whose stored events are not a list, as today", async () => {
    const s = setup();
    await s.send({ events: [PICKED.ceremony] });
    for (const sharedEvents of [
      "",
      "{",
      "null",
      '{"date":"2027-03-06"}',
      '[{"date":"soon"}]',
      "[1]",
      null,
    ]) {
      s.db.update(vendorEnquiries).set({ sharedEvents }).run();
      // eslint-disable-next-line no-await-in-loop
      const { status, body } = await s.vendorInbox();
      expect(status).toBe(200);
      expect(Object.hasOwn(body.enquiries[0], "details")).toBe(false);
    }
  });
});

describe("what a send refuses, before it asks, writes or mails anything", () => {
  it.each([
    ["another wedding's event", { id: "evt_other", date: "2027-01-01", name: "Other Party" }],
    ["an event that is gone", { id: "evt_gone", date: "2027-03-06" }],
    ["a day the event is not on", { id: CEREMONY.id, date: "2027-03-05" }],
    ["a name the event does not have", { ...PICKED.ceremony, name: "Church Ceremony" }],
  ])("%s: 409 event_details_changed", async (_label, event) => {
    const s = setup();
    const spans = await captureSpans(async () => {
      const res = await s.send({ events: [PICKED.sangeet, event] });
      expect([res.status, res.body]).toEqual([409, { error: "event_details_changed" }]);
    });
    expect(spans.some((span) => span.attributes.refused === "event_details_changed")).toBe(true);
    wroteNothing(s);
  });

  it.each([
    ["an area over 80 characters", { area: "x".repeat(81) }],
    ["an area that is not text", { area: 5 }],
    ["no guests", { guestCount: 0 }],
    ["a negative number of guests", { guestCount: -1 }],
    ["half a guest", { guestCount: 1.5 }],
    ["more guests than a wedding holds", { guestCount: 10_001 }],
    ["guests as text", { guestCount: "12" }],
    ["one event twice", { events: [PICKED.ceremony, PICKED.ceremonyDate] }],
    [
      "more events than a wedding holds",
      {
        events: Array.from({ length: MAX_EVENTS + 1 }, (_, i) => ({
          id: `e${i}`,
          date: "2027-01-01",
        })),
      },
    ],
    ["null in place of details", null],
  ])("%s: 400", async (_label, details) => {
    const s = setup();
    expect((await s.send(details)).status).toBe(400);
    wroteNothing(s);
  });

  it.each([
    ["the venue's name", "near Bendooley Estate"],
    ["the street address", "3020 Old Hume Highway, Berrima"],
    ["a map link", "https://maps.app.goo.gl/secretpin"],
  ])("an area holding %s: 400 area_names_place", async (_label, area) => {
    const s = setup();
    const res = await s.send({ area });
    expect([res.status, res.body]).toEqual([400, { error: "area_names_place" }]);
    wroteNothing(s);
  });

  it("stores the area cleaned, and an area with nothing in it as no area", async () => {
    const s = setup();
    const res = await s.send({ area: " Bowral\n\u202ENSW\u0000 " });
    expect(res.body.enquiry.details).toEqual({ area: "Bowral NSW" });
    const blank = setup();
    const opened = await blank.send({ area: " \u200B ", events: [] });
    expect(opened.status).toBe(201);
    expect(Object.hasOwn(opened.body.enquiry, "details")).toBe(false);
    expect(blank.row()).toMatchObject({
      sharedEvents: null,
      sharedArea: null,
      sharedGuestCount: null,
    });
  });
});

describe("details for a vendor already written to", () => {
  it("are refused with 409 already_enquired, ahead of a stale event, and change nothing", async () => {
    const s = setup();
    await s.send({ area: "Bowral" });
    const before = s.row();
    const mails = s.mail.recorded().length;
    for (const details of [
      { guestCount: 90 },
      { events: [{ id: "evt_gone", date: "2027-01-01" }] },
    ]) {
      // eslint-disable-next-line no-await-in-loop
      const again = await s.send(details);
      expect([again.status, again.body]).toEqual([409, { error: "already_enquired" }]);
    }
    expect(s.row()).toEqual(before);
    expect(s.mail.recorded()).toHaveLength(mails);
    expect(s.db.select().from(vendorClaims).all()).toEqual([]);
  });

  it.each([true, false])(
    "are refused when a co-host's send lands first, leaving that one as it was (thread %p)",
    async (subscribed) => {
      const s = setup({ subscribed });
      const now = new Date();
      beforeStatement(s.db, /^insert into "vendor_enquiries"/i, () => {
        const vendorId = s.db.select().from(vendors).get()!.id;
        s.db
          .insert(vendorEnquiries)
          .values({
            id: "enq_first",
            weddingId: BOOTSTRAP_WEDDING_ID,
            directoryVendorId: CLAIMED,
            vendorId,
            routing: "email",
            pendingBody: "The first words",
            createdBy: "usr_cohost",
            lastMessageAt: instantOf(now),
            createdAt: instantOf(now),
            updatedAt: instantOf(now),
          })
          .run();
      });
      const res = await s.send({ area: "Bowral" });
      expect([res.status, res.body]).toEqual([409, { error: "already_enquired" }]);
      expect(s.db.select().from(vendorEnquiries).all()).toHaveLength(1);
      expect(s.row()).toMatchObject({
        id: "enq_first",
        routing: "email",
        zapChatId: null,
        sharedArea: null,
      });
      expect(s.mail.recorded()).toEqual([]);
    },
  );

  it("answers 404, not a refusal of the event, for a listing that is not live", async () => {
    const s = setup();
    s.db.update(directoryVendors).set({ listed: "draft" }).run();
    const res = await s.send({ events: [{ id: "evt_gone", date: "2027-01-01" }] });
    expect([res.status, res.body]).toEqual([404, { error: "enquiry_not_found" }]);
    wroteNothing(s);
  });
});

it("counts each kind of detail once per new enquiry", async () => {
  const kinds = ["event", "event_name", "area", "guests"] as const;
  const read = () =>
    Promise.all(kinds.map((detail) => counterValue(CIRE_METRICS.enquiryDetails, { detail })));
  const before = await read();
  await setup().send({ events: [PICKED.ceremony, PICKED.sangeet], area: "Bowral" });
  await setup().send();
  const after = await read();
  expect(after.map((n, i) => n - before[i]!)).toEqual([1, 1, 1, 0]);
});

function cohostWritesFirst(s: ReturnType<typeof setup>, listing: string, before: RegExp) {
  beforeStatement(s.db, before, () => {
    const now = new Date();
    const vendorId = s.db.select().from(vendors).get()?.id ?? "vnd_cohost";
    s.db
      .insert(vendors)
      .values({
        id: vendorId,
        weddingId: BOOTSTRAP_WEDDING_ID,
        directoryVendorId: listing,
        name: "Unclaimed Florals",
        category: "florals",
        createdAt: instantOf(now),
        updatedAt: instantOf(now),
      })
      .onConflictDoNothing()
      .run();
    s.db
      .insert(vendorEnquiries)
      .values({
        id: "enq_first",
        weddingId: BOOTSTRAP_WEDDING_ID,
        directoryVendorId: listing,
        vendorId,
        routing: "thread",
        pendingBody: "The first words",
        createdBy: "usr_cohost",
        lastMessageAt: instantOf(now),
        createdAt: instantOf(now),
        updatedAt: instantOf(now),
      })
      .run();
  });
}

describe("a co-host's send that lands after the details were checked", () => {
  it("refuses the details rather than dropping them", async () => {
    const s = setup();
    cohostWritesFirst(s, UNCLAIMED, /^insert into "vendor_claims"/i);
    const res = await s.send({ area: "Bowral" }, UNCLAIMED);
    expect([res.status, res.body]).toEqual([409, { error: "already_enquired" }]);
    expect(s.db.select().from(vendorEnquiries).all()).toHaveLength(1);
    expect(s.row()).toMatchObject({ id: "enq_first", sharedArea: null });
    expect(s.mail.recorded()).toEqual([]);
  });

  it.each([
    ["before the enquiry is looked for", /^insert into "vendor_claims"/i],
    ["before the enquiry is written", /^insert into "vendor_enquiries"/i],
  ])("says that a send without details wrote nothing, when it lands %s", async (_l, before) => {
    const s = setup();
    cohostWritesFirst(s, UNCLAIMED, before);
    const res = await s.send(undefined, UNCLAIMED);
    expect([res.status, res.body.created, res.body.enquiry.id]).toEqual([201, false, "enq_first"]);
    expect(Object.hasOwn(res.body.enquiry, "created")).toBe(false);
    expect(s.mail.recorded()).toEqual([]);
  });
});

it.each([true, false])(
  "says whether a send wrote the enquiry or found it (thread %p)",
  async (subscribed) => {
    const s = setup({ subscribed });
    expect((await s.send()).body.created).toBe(true);
    expect((await s.send()).body.created).toBe(false);
  },
);

it.each([
  ["event_details_changed", { events: [{ id: "evt_gone", date: "2027-03-06" }] }],
  ["area_names_place", { area: "Bendooley Estate" }],
  ["Missing or invalid fields", { guestCount: 0 }],
])("mints no claim link for an unclaimed vendor on %s", async (error, details) => {
  const s = setup();
  expect((await s.send(details, UNCLAIMED)).body).toEqual({ error });
  wroteNothing(s);
});

it("reads a name as the vendor would, so a hidden letter carries no venue or link past it", async () => {
  const s = setup({
    events: [
      {
        id: "a",
        name: "Ceremony at Ben\u00ADdooley Estate",
        venueName: "Bendooley Estate",
        startAt: "2027-03-01T10:00:00+11:00",
      },
      { id: "b", name: "RSVP example\u200B.com", startAt: "2027-03-02T10:00:00+11:00" },
      {
        id: "c",
        name: `${"x".repeat(130)} Bendooley Estate`,
        startAt: "2027-03-03T10:00:00+11:00",
      },
      { id: "d", name: "Dinner", startAt: "2027-03-04T10:00:00+11:00" },
    ],
  });
  const { events: offered } = (await s.reach()).body.sharing;
  expect(offered.map((e: { canSendName: boolean }) => e.canSendName)).toEqual([
    false,
    false,
    false,
    true,
  ]);
});

it.each([
  ["80 letters", { area: "x".repeat(80) }],
  ["one guest", { guestCount: 1 }],
  ["10,000 guests", { guestCount: 10_000 }],
])("takes %s, the most or least it allows", async (_label, details) => {
  const res = await setup().send(details);
  expect([res.status, res.body.enquiry.details]).toEqual([201, details]);
});

it("counts the guest number, and the details of an enquiry that goes by email", async () => {
  const read = () =>
    Promise.all(
      ["area", "guests"].map((detail) => counterValue(CIRE_METRICS.enquiryDetails, { detail })),
    );
  const before = await read();
  await setup({ subscribed: false }).send({ area: "Bowral", guestCount: 90 });
  const after = await read();
  expect(after.map((n, i) => n - before[i]!)).toEqual([1, 1]);
});

it.each([
  ["no id", { date: "2027-03-06" }],
  ["a number for its id", { id: 5, date: "2027-03-06" }],
  ["no date", { id: CEREMONY.id }],
  ["a number for its date", { id: CEREMONY.id, date: 20270306 }],
  ["a list for its name", { ...PICKED.ceremonyDate, name: ["Garden Ceremony"] }],
  ["nothing at all", null],
])("refuses a picked event with %s: 400", async (_label, event) => {
  const s = setup();
  expect((await s.send({ events: [event] })).status).toBe(400);
  wroteNothing(s);
});

it("records why an area was refused, and never the area", async () => {
  const spans = await captureSpans(async () => {
    await setup().send({ area: "Bendooley Estate" });
  });
  expect(spans.some((span) => span.attributes.refused === "area_names_place")).toBe(true);
  expect(JSON.stringify(spans.map((span) => span.attributes))).not.toContain("Bendooley");
});

it("says that a send by email wrote nothing when a co-host's lands first", async () => {
  const s = setup({ subscribed: false });
  cohostWritesFirst(s, CLAIMED, /^insert into "vendor_enquiries"/i);
  const res = await s.send();
  expect([res.status, res.body.created, res.body.enquiry.id]).toEqual([201, false, "enq_first"]);
  expect(s.mail.recorded()).toEqual([]);
});

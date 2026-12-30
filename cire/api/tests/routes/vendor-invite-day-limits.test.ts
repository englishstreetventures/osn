import { afterEach, beforeAll, beforeEach, describe, expect, it, setSystemTime } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  directoryVendorCategories,
  directoryVendors,
  vendorClaims,
  vendorInviteCounts,
  vendors,
  weddingHosts,
} from "@cire/db";
import { EmailError, EmailService, makeLogEmailLive, makeNoopEmailLive } from "@shared/email";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";

import { createApp } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import { vendorInviteTagsFor } from "../../src/lib/vendor-invite-tags";
import {
  appRequest,
  beforeStatement,
  boundParameterCount,
  jsonBody,
  type JsonValue,
  recordStatements,
  setTier,
} from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { makeOsnTestAuth, type OsnTestAuth } from "../test-helpers/osn-token";
import { VENDOR_INVITE_SECRET } from "../test-helpers/vendor-invite-tags";
import { insertWedding } from "../test-helpers/wedding";

const ANA = "usr_ana";
const BEN = "usr_ben";
const CAM = "usr_cam";
const OURS = BOOTSTRAP_WEDDING_ID;
const THEIRS = "wed_theirs";
const FLORIST = "florist@hillside.example";
const DAY_LIMIT = { error: "invite_day_limit" };
const SECOND_MS = 1_000;
const HOUR_MS = 60 * 60 * SECOND_MS;
const START = Temporal.Instant.from("2026-12-24T09:00:00Z");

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

function setup({ secret = VENDOR_INVITE_SECRET }: { secret?: string | null } = {}) {
  const db = createDb(":memory:");
  seedDb(db);
  insertWedding(db, { id: THEIRS, slug: "theirs", displayName: "Theirs", owners: ["usr_dee"] });
  for (const weddingId of [OURS, THEIRS]) {
    setTier(db, weddingId, "crimson");
    for (const profile of [ANA, BEN, CAM])
      db.insert(weddingHosts)
        .values({
          id: `whost_${weddingId}_${profile}`,
          weddingId,
          osnProfileId: profile,
          addedByOsnProfileId: "usr_dev_bootstrap_owner",
          role: "editor",
          createdAt: START,
        })
        .run();
  }

  const email = makeLogEmailLive();
  const mail: { layer: Layer.Layer<EmailService> | null } = { layer: null };
  const emailLayer = Layer.succeed(EmailService, {
    send: (input) =>
      EmailService.pipe(
        Effect.flatMap((service) => service.send(input)),
        Effect.provide(mail.layer ?? email.layer),
      ),
  });
  const start = () =>
    createApp(db, {
      osnTestKey: auth.key,
      emailLayer,
      vendorInviteSecret: secret,
      vendorWriteLimiter: createRateLimiter({ maxRequests: 1_000, windowMs: 60_000 }),
      vendorListingLimiter: createRateLimiter({ maxRequests: 1_000, windowMs: 60_000 }),
      vendorPortalLimiter: createRateLimiter({ maxRequests: 1_000, windowMs: 60_000 }),
    });
  const app = start();

  let made = 0;
  const vendorIn = (weddingId: string = OURS, name = "Hillside Flowers") => {
    const id = `ven_${(made += 1)}`;
    const now = Temporal.Now.instant();
    db.insert(vendors)
      .values({ id, weddingId, name, category: "florals", createdAt: now, updatedAt: now })
      .run();
    return { id, weddingId };
  };
  type Vendor = ReturnType<typeof vendorIn>;
  const post = async (
    path: "list-in-directory" | "invite",
    as: string,
    vendor: Vendor,
    body: object,
    on = app,
  ) =>
    appRequest(on, `/api/organiser/weddings/${vendor.weddingId}/vendors/${vendor.id}/${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${await auth.sign(as)}`,
      },
      body: JSON.stringify(body),
    });
  const list = (as: string, vendor: Vendor, to: unknown, on = app, name = "Hillside Flowers") =>
    post("list-in-directory", as, vendor, { name, email: to, categories: ["florals"] }, on);
  const invite = (as: string, vendor: Vendor, to: unknown, on = app) =>
    post("invite", as, vendor, { email: to }, on);
  const sent = async (answer: Promise<Response>) => {
    const res = await answer;
    expect({ status: res.status, body: await jsonBody(res) }).toMatchObject({
      status: 200,
      body: { invited: true },
    });
  };

  const counts = () => db.select().from(vendorInviteCounts).all();
  const stored = () => ({
    vendors: db.select().from(vendors).all(),
    listings: db.select().from(directoryVendors).all(),
    categories: db.select().from(directoryVendorCategories).all(),
    claims: db.select().from(vendorClaims).all(),
    counts: counts(),
    emails: email.recorded().length,
  });
  const refusesWithoutTrace = async (
    send: () => Promise<Response>,
    status: number,
    error: JsonValue,
  ) => {
    const before = stored();
    const res = await send();
    expect({ status: res.status, body: await jsonBody(res) }).toEqual({ status, body: error });
    expect(stored()).toEqual(before);
  };
  const fillMailbox = async (to = FLORIST, as: readonly string[] = [BEN, CAM, BEN]) => {
    for (const [i, profile] of as.entries())
      await sent(list(profile, vendorIn(i % 2 === 0 ? OURS : THEIRS), to));
  };
  const fillOrganiser = async (as = ANA, count = 20) => {
    for (let i = 0; i < count; i++)
      await sent(list(as, vendorIn(i % 2 === 0 ? OURS : THEIRS), `v${i}.${as}@example.com`));
  };
  const fillWedding = async (weddingId: string = OURS, count = 20) => {
    for (let i = 0; i < count; i++)
      await sent(list(i % 2 === 0 ? BEN : CAM, vendorIn(weddingId), `w${i}@example.com`));
  };

  return {
    db,
    app,
    mail,
    email,
    start,
    vendorIn,
    list,
    invite,
    sent,
    counts,
    stored,
    refusesWithoutTrace,
    fillMailbox,
    fillOrganiser,
    fillWedding,
  };
}

describe("one mailbox's three invites a day", () => {
  it("count over every organiser, wedding and vendor: a fourth listing writes nothing and sends nothing", async () => {
    const s = setup();
    await s.fillMailbox();
    const vendor = s.vendorIn();

    await s.refusesWithoutTrace(() => s.list(ANA, vendor, FLORIST), 429, DAY_LIMIT);
    await s.sent(s.list(ANA, vendor, "other@hillside.example"));
  });

  it("count invites sent again too: a fourth writes nothing and sends nothing", async () => {
    const s = setup();
    const vendor = s.vendorIn();
    await s.sent(s.list(ANA, vendor, FLORIST));
    await s.sent(s.invite(BEN, vendor, FLORIST));
    await s.sent(s.invite(CAM, vendor, FLORIST));

    await s.refusesWithoutTrace(() => s.invite(ANA, vendor, FLORIST), 429, DAY_LIMIT);
  });

  it.each([
    [
      "at a domain of its own",
      ["flora@studio.example", " Flora+one@Studio.example "],
      "flora+two+more@studio.example",
    ],
    [
      "at Gmail",
      ["vic.flowers@gmail.com", "VicFlowers+one@googlemail.com"],
      " v.i.c.flowers+two@GMAIL.com ",
    ],
    ["at Proton", ["flora@proton.me", "flora+one@protonmail.com"], "flora@pm.me"],
    ["at iCloud", ["flora@icloud.com", "flora+one@me.com"], "flora@mac.com"],
  ])("count one mailbox %s once, and mail the address as given", async (_at, first, last) => {
    const s = setup();
    for (const [i, to] of first.entries()) await s.fillMailbox(to, [[BEN, CAM][i]!]);
    await s.fillMailbox(last, [BEN]);
    expect(s.email.recorded().map(({ to }) => to)).toEqual(
      [...first, last].map((to) => to.trim().toLowerCase()),
    );

    for (const to of [...first, last]) {
      const fresh = s.vendorIn();
      await s.refusesWithoutTrace(() => s.list(ANA, fresh, to), 429, DAY_LIMIT);
    }
  });

  it("hold whichever profile sends", async () => {
    const s = setup();
    await s.fillMailbox(FLORIST, [CAM, BEN, CAM]);

    for (const profile of [ANA, BEN, CAM]) {
      const fresh = s.vendorIn();
      await s.refusesWithoutTrace(() => s.list(profile, fresh, FLORIST), 429, DAY_LIMIT);
    }
    await s.sent(s.list(ANA, s.vendorIn(), "fresh@hillside.example"));
  });
});

describe("one organiser's two invites a day to one mailbox", () => {
  it("count over both routes, every wedding and vendor", async () => {
    const s = setup();
    const ours = s.vendorIn(OURS);
    await s.sent(s.list(ANA, ours, FLORIST));
    await s.sent(s.list(ANA, s.vendorIn(THEIRS), FLORIST));

    const fresh = s.vendorIn(THEIRS);
    await s.refusesWithoutTrace(() => s.list(ANA, fresh, FLORIST), 429, DAY_LIMIT);
    await s.refusesWithoutTrace(() => s.invite(ANA, ours, FLORIST), 429, DAY_LIMIT);
    await s.sent(s.list(ANA, fresh, "other@hillside.example"));
    await s.sent(s.invite(BEN, ours, FLORIST));
  });
});

describe("one wedding's twenty invites a day", () => {
  it("let a couple list 20 vendors in an evening, and refuse one more on either route", async () => {
    const s = setup();
    const ours = s.vendorIn();
    await s.sent(s.list(BEN, ours, "ours@example.com"));
    await s.fillWedding(OURS, 19);

    const fresh = s.vendorIn();
    await s.refusesWithoutTrace(() => s.list(ANA, fresh, FLORIST), 429, DAY_LIMIT);
    await s.refusesWithoutTrace(() => s.invite(ANA, ours, "ours@example.com"), 429, DAY_LIMIT);
    await s.sent(s.list(ANA, s.vendorIn(THEIRS), FLORIST));
  });

  it("let one organiser list all 20", async () => {
    const s = setup();
    for (let i = 0; i < 20; i++) await s.sent(s.list(ANA, s.vendorIn(), `v${i}@example.com`));
  });
});

describe("one organiser's twenty invites a day", () => {
  it("count over both routes and every wedding, with the answer a full mailbox gets", async () => {
    const s = setup();
    const ours = s.vendorIn(OURS);
    await s.sent(s.list(ANA, ours, "ours@example.com"));
    await s.fillOrganiser(ANA, 18);
    await s.sent(s.invite(ANA, ours, "ours@example.com"));

    const fresh = s.vendorIn(THEIRS);
    await s.refusesWithoutTrace(() => s.list(ANA, fresh, "new@example.com"), 429, DAY_LIMIT);
    await s.refusesWithoutTrace(() => s.invite(ANA, ours, "ours@example.com"), 429, DAY_LIMIT);
    await s.sent(s.invite(BEN, ours, "ours@example.com"));
  });
});

describe("the count is the database's", () => {
  it("holds over two app instances on one database", async () => {
    const s = setup();
    const [one, two] = [s.start(), s.start()];
    await s.sent(s.list(BEN, s.vendorIn(), FLORIST, one));
    await s.sent(s.list(CAM, s.vendorIn(), FLORIST, two));
    await s.sent(s.list(BEN, s.vendorIn(), FLORIST, one));
    for (const app of [one, two]) {
      const fresh = s.vendorIn();
      await s.refusesWithoutTrace(() => s.list(ANA, fresh, FLORIST, app), 429, DAY_LIMIT);
    }

    for (let i = 0; i < 20; i++)
      await s.sent(
        s.list(ANA, s.vendorIn(i % 4 < 2 ? OURS : THEIRS), `v${i}@example.com`, i % 2 ? one : two),
      );
    for (const app of [one, two]) {
      const fresh = s.vendorIn();
      await s.refusesWithoutTrace(
        () => s.list(ANA, fresh, "last@example.com", app),
        429,
        DAY_LIMIT,
      );
    }
  });

  const WRITES = {
    "list-in-directory": /^update "vendors" set "directory_vendor_id"/,
    invite: /^update "directory_vendors"/,
  };
  it.each(
    (Object.keys(WRITES) as (keyof typeof WRITES)[]).flatMap((route) =>
      (
        [
          ["mailbox", 3],
          ["pair", 2],
          ["organiser", 20],
          ["wedding", 20],
        ] as const
      ).map(([ceiling, most]) => [route, ceiling, most] as const),
    ),
  )(
    "refuses %s when the last place of the %s's %i goes just before the write",
    async (route, ceiling, most) => {
      const s = setup();
      const vendor = s.vendorIn();
      if (route === "invite") await s.sent(s.list(BEN, vendor, "listed@example.com"));
      if (route === "invite") await s.sent(s.invite(BEN, vendor, FLORIST));
      const tags = await vendorInviteTagsFor(VENDOR_INVITE_SECRET)!({
        osnProfileId: ANA,
        weddingId: vendor.weddingId,
        email: FLORIST,
      });
      let before = s.stored();
      beforeStatement(s.db, WRITES[route], () => {
        s.db
          .insert(vendorInviteCounts)
          .values({ day: "2026-12-24", tag: tags[ceiling], invites: most })
          .onConflictDoUpdate({
            target: [vendorInviteCounts.day, vendorInviteCounts.tag],
            set: { invites: most },
          })
          .run();
        before = s.stored();
      });

      const res = await (route === "invite"
        ? s.invite(ANA, vendor, FLORIST)
        : s.list(ANA, vendor, FLORIST));

      expect(res.status).toBe(429);
      expect(await jsonBody(res)).toEqual(DAY_LIMIT);
      expect(before.counts).toContainEqual({
        day: "2026-12-24",
        tag: tags[ceiling],
        invites: most,
      });
      expect(s.stored()).toEqual(before);
    },
  );

  it("keeps four tags a day for an invite, and no address or id", async () => {
    const s = setup();
    await s.sent(s.list(ANA, s.vendorIn(), FLORIST));
    const rows = s.counts();

    expect(rows).toEqual(
      Array.from({ length: 4 }, () => ({
        day: "2026-12-24",
        tag: expect.stringMatching(/^[0-9a-f]{64}$/),
        invites: 1,
      })),
    );
    expect(new Set(rows.map(({ tag }) => tag)).size).toBe(4);
  });

  it("starts again with the UTC day, on both routes", async () => {
    const s = setup();
    const listed = s.vendorIn();
    await s.sent(s.list(BEN, listed, FLORIST));
    await s.fillMailbox(FLORIST, [CAM, BEN]);
    const vendor = s.vendorIn();
    setSystemTime(Temporal.Instant.from("2026-12-24T23:59:59Z").epochMilliseconds);
    await s.refusesWithoutTrace(() => s.list(ANA, vendor, FLORIST), 429, DAY_LIMIT);
    await s.refusesWithoutTrace(() => s.invite(ANA, listed, FLORIST), 429, DAY_LIMIT);

    setSystemTime(Temporal.Instant.from("2026-12-25T00:00:00Z").epochMilliseconds);
    await s.sent(s.list(ANA, vendor, FLORIST));
    await s.sent(s.invite(ANA, listed, FLORIST));
  });

  it("reaches every count by primary key, in the one batch each route sends", async () => {
    const s = setup();
    const vendor = s.vendorIn();
    const recorded = recordStatements(s.db);
    const batchOf = async (send: () => Promise<Response>) => {
      const from = recorded.length;
      await s.sent(send());
      return recorded
        .slice(from)
        .filter(({ sql }) => /"?(vendors|directory_vendor|vendor_claims|vendor_invite)/.test(sql));
    };
    const listed = await batchOf(() => s.list(ANA, vendor, FLORIST));
    const again = await batchOf(() => s.invite(ANA, vendor, FLORIST));
    expect([listed.length, again.length]).toEqual([6, 6]);

    for (const { sql, params } of [...listed, ...again]) {
      expect(boundParameterCount(sql)).toBeLessThan(100);
      const plan = s.db.$client
        .prepare(`EXPLAIN QUERY PLAN ${sql}`)
        .all(...(params as never[])) as { detail: string }[];
      const steps = plan.map(({ detail }) => detail).join("\n");
      expect(steps).not.toMatch(/SCAN (vendor_invite_counts|vendor_claims|vendors)/);
      if (/from "?vendor_invite_counts/.test(sql))
        expect(steps).toContain(
          "SEARCH vendor_invite_counts USING INDEX sqlite_autoindex_vendor_invite_counts_1 (day=? AND tag=?)",
        );
    }
  });
});

describe("what spends a place", () => {
  it.each([
    [
      "fails",
      Layer.succeed(EmailService, {
        send: () =>
          Effect.fail(new EmailError({ reason: "api_unreachable", cause: new Error("down") })),
      }),
    ],
    ["is switched off", makeNoopEmailLive()],
  ])("a send that %s does", async (_what, layer) => {
    const s = setup();
    s.mail.layer = layer;
    const vendor = s.vendorIn();
    expect((await s.list(ANA, vendor, FLORIST)).status).toBe(200);
    expect((await s.invite(ANA, vendor, FLORIST)).status).toBe(200);
    expect(s.counts().map(({ invites }) => invites)).toEqual([2, 2, 2, 2]);

    s.mail.layer = null;
    await s.refusesWithoutTrace(() => s.invite(ANA, vendor, FLORIST), 429, DAY_LIMIT);
  });

  it("a request refused for anything else does not", async () => {
    const s = setup();
    const listed = s.vendorIn();
    const unlisted = s.vendorIn();
    const claimed = s.vendorIn();
    await s.sent(s.list(BEN, listed, FLORIST));
    await s.sent(s.list(BEN, claimed, "claimed@example.com"));
    s.db
      .update(directoryVendors)
      .set({ listed: "live" })
      .where(eq(directoryVendors.email, "claimed@example.com"))
      .run();
    const nobody = { id: "ven_none", weddingId: OURS };

    const refused = [
      [() => s.list(ANA, nobody, FLORIST), 404, "vendor_not_found"],
      [() => s.invite(ANA, nobody, FLORIST), 404, "vendor_not_found"],
      [() => s.list(ANA, listed, FLORIST), 409, "vendor_has_listing"],
      [() => s.invite(ANA, unlisted, FLORIST), 409, "vendor_not_listed"],
      [() => s.invite(ANA, claimed, FLORIST), 409, "vendor_not_invitable"],
      [() => s.list(ANA, unlisted, "nobody"), 400, "Missing or invalid fields"],
    ] as const;
    for (const [send, status, error] of refused)
      await s.refusesWithoutTrace(send, status, { error });
  });
});

describe("which refusal is told", () => {
  it("names the vendor's own state before the day's ceilings", async () => {
    const s = setup();
    const listed = s.vendorIn();
    const unlisted = s.vendorIn();
    const claimed = s.vendorIn();
    await s.sent(s.list(BEN, listed, "listed@example.com"));
    await s.sent(s.list(BEN, claimed, "claimed@example.com"));
    s.db
      .update(directoryVendors)
      .set({ listed: "live" })
      .where(eq(directoryVendors.email, "claimed@example.com"))
      .run();
    await s.fillMailbox(FLORIST, [CAM, BEN, CAM]);
    await s.fillOrganiser(ANA);
    const nobody = { id: "ven_none", weddingId: OURS };

    const refused = [
      [() => s.list(ANA, nobody, FLORIST), 404, "vendor_not_found"],
      [() => s.invite(ANA, nobody, FLORIST), 404, "vendor_not_found"],
      [() => s.list(ANA, listed, FLORIST), 409, "vendor_has_listing"],
      [() => s.invite(ANA, unlisted, FLORIST), 409, "vendor_not_listed"],
      [() => s.invite(ANA, claimed, FLORIST), 409, "vendor_not_invitable"],
      [() => s.list(ANA, unlisted, FLORIST), 429, "invite_day_limit"],
    ] as const;
    for (const [send, status, error] of refused)
      await s.refusesWithoutTrace(send, status, { error });
  });

  it("names the listing's own five links in 24 hours before the day's ceilings", async () => {
    const s = setup();
    const vendor = s.vendorIn();
    setSystemTime(Temporal.Instant.from("2026-12-24T22:00:00Z").epochMilliseconds);
    await s.sent(s.list(BEN, vendor, FLORIST));
    for (const as of [BEN, CAM]) await s.sent(s.invite(as, vendor, FLORIST));
    later(3 * HOUR_MS);
    for (const as of [BEN, CAM]) await s.sent(s.invite(as, vendor, FLORIST));

    await s.refusesWithoutTrace(() => s.invite(BEN, vendor, FLORIST), 429, {
      error: "invite_limit",
    });
    await s.fillMailbox(FLORIST, [CAM]);
    await s.refusesWithoutTrace(() => s.invite(BEN, vendor, FLORIST), 429, {
      error: "invite_limit",
    });
  });
});

describe("correcting an address past a ceiling", () => {
  it.each(["mailbox", "pair", "organiser", "wedding"] as const)(
    "at the %s's, the listing takes the address and the old link stops, with no new link and no email",
    async (full) => {
      const s = setup();
      const vendor = s.vendorIn();
      await s.sent(s.list(BEN, vendor, "wrong@example.com"));
      const [listing] = s.stored().listings;
      const token = /token=([\w-]+)/.exec(s.email.recorded()[0]!.text)![1]!;
      const preview = async () => (await appRequest(s.app, `/api/vendor/claims/${token}`)).status;
      expect(await preview()).toBe(200);
      await {
        mailbox: () => s.fillMailbox(),
        pair: () => s.fillMailbox(FLORIST, [ANA, ANA]),
        organiser: () => s.fillOrganiser(ANA),
        wedding: () => s.fillWedding(OURS, 19),
      }[full]();
      const before = s.stored();
      later(5 * SECOND_MS);

      const res = await s.invite(ANA, vendor, FLORIST);

      expect({ status: res.status, body: await jsonBody(res) }).toEqual({
        status: 429,
        body: { ...DAY_LIMIT, addressChanged: true },
      });
      expect(await preview()).toBe(404);
      const after = s.stored();
      expect(after.listings.find(({ id }) => id === listing!.id)?.email).toBe(FLORIST);
      expect(after.claims.map(({ id }) => id)).toEqual(before.claims.map(({ id }) => id));
      expect(after.counts).toEqual(before.counts);
      expect(after.emails).toBe(before.emails);
      await s.refusesWithoutTrace(() => s.invite(ANA, vendor, FLORIST), 429, DAY_LIMIT);
    },
  );
});

describe("with no secret to tag with", () => {
  it.each([[null], ["x".repeat(31)]])(
    "%p: both routes answer 503, write nothing and send nothing",
    async (secret) => {
      const s = setup({ secret });
      const vendor = s.vendorIn();
      const logs = await captureLogs(async () => {
        for (const send of [
          () => s.list(ANA, vendor, FLORIST),
          () => s.invite(ANA, vendor, FLORIST),
        ])
          await s.refusesWithoutTrace(send, 503, { error: "invites_unavailable" });
      });
      expect(logs).toContain("vendor invites are off: no secret to count them under");
      expect(logs).not.toContain(FLORIST);
    },
  );
});

describe("the address", () => {
  it.each([
    ["nobody"],
    ["a b@example.com"],
    ["ana@example"],
    ["ana@example.com, ben@example.com"],
    ["ana@example.com\r\nbcc: ben@example.com"],
    ["Ana <ana@example.com>"],
    [`${"a".repeat(65)}@example.com`],
  ])("%p is refused on both routes, with nothing written or sent", async (to) => {
    const s = setup();
    const listed = s.vendorIn();
    await s.sent(s.list(ANA, listed, FLORIST));
    const refused = { error: "Missing or invalid fields" };

    const fresh = s.vendorIn();
    await s.refusesWithoutTrace(() => s.list(ANA, fresh, to), 400, refused);
    await s.refusesWithoutTrace(() => s.invite(ANA, listed, to), 400, refused);
  });

  it("is stored and mailed trimmed and in lower case", async () => {
    const s = setup();
    const vendor = s.vendorIn();
    await s.sent(s.list(ANA, vendor, " Florist@Hillside.example "));
    await s.sent(s.invite(ANA, vendor, "FLORIST@hillside.example"));

    expect(s.email.recorded().map(({ to }) => to)).toEqual([FLORIST, FLORIST]);
    const { listings, claims } = s.stored();
    expect([...listings, ...claims].map((row) => row.email)).toEqual([FLORIST, FLORIST, FLORIST]);
  });
});

describe("the vendor's name", () => {
  it("is nowhere in the email, on either route", async () => {
    const s = setup();
    const vendor = s.vendorIn(OURS, "Lantern & Fern");
    await s.sent(s.list(ANA, vendor, FLORIST, s.app, "Bloom & Co."));
    await s.sent(s.invite(ANA, vendor, FLORIST));

    const mails = s.email.recorded();
    expect(mails).toHaveLength(2);
    for (const { text, html, subject } of mails) {
      expect(text).toMatch(/^Hi,\n/);
      for (const part of [text, html, subject]) expect(part).not.toMatch(/Bloom|Lantern|Fern/);
    }
  });
});

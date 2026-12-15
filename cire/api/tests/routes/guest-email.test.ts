import { afterEach, describe, it, expect, setSystemTime } from "bun:test";
import { createHash } from "node:crypto";

import {
  BOOTSTRAP_WEDDING_ID,
  emailConfirmationAsks,
  emailConfirmations,
  emailSuppressions,
  families,
  guestCommsLog,
  guests,
  weddings,
} from "@cire/db";
import { GUEST_EMAIL_CONSENT, ORGANISER_EMAIL_ATTESTATION } from "@cire/guest-email";
import {
  DeletionRecordRefused,
  type DeletionRecordStore,
  memoryDeletionRecordStore,
  missingDeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import { createStaticFlags } from "@shared/feature-flags";
import { createRateLimiter } from "@shared/rate-limit";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { parseSessionToken } from "../../src/lib/cookie";
import { CIRE_METRICS } from "../../src/metrics";
import { hashGuestEmail } from "../../src/services/email-suppression";
import { guestEmailService, MAX_OPT_OUTS_PER_SEAT } from "../../src/services/guest-email";
import { hostCodeService } from "../../src/services/host-code";
import { failStatements, jsonBody } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { insertGuestAccountLink } from "../test-helpers/guest-account-link";
import { sendSaveTheDate } from "../test-helpers/guest-comms-send";
import { counterValue } from "../test-helpers/metrics-harness";

const TESTFAMILY = "TESTONE-IVY-AA11";
const SAMPLETON = "TESTTWO-OAK-BB22";
const IP = "203.0.113.9";
const ORIGIN = "http://localhost:4321";
const PATH = "/api/claim/member/email";
const ADDRESS = "cleo.sampleton@example.test";

function buildApp(
  memberStepExcludedWeddings?: ReadonlySet<string>,
  deletionRecords: DeletionRecordStore = memoryDeletionRecordStore(),
) {
  const db = createDb(":memory:");
  seedDb(db);
  const limiter = () => createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 });
  const app = createApp(db, {
    deletionRecords,
    claimLimiter: limiter(),
    claimSessionLimiter: limiter(),
    rsvpLimiter: limiter(),
    plusOneLimiter: limiter(),
    accountLinkLimiter: limiter(),
    flags: createStaticFlags({ "cire.account-linking": false }),
    memberStepExcludedWeddings,
  });
  return { db, app };
}

type App = ReturnType<typeof createApp>;

function call(app: App, method: string, path: string, cookie: string | null, body?: unknown) {
  const headers: Record<string, string> = { "cf-connecting-ip": IP, Origin: ORIGIN };
  if (cookie) headers["Cookie"] = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return app.fetch(
    new Request(`http://localhost${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

async function claim(app: App, publicId: string): Promise<string> {
  const res = await call(app, "POST", "/api/claim", null, { publicId });
  expect(res.status).toBe(200);
  return `cire_session=${parseSessionToken(res.headers.get("Set-Cookie"))}`;
}

function guestId(db: TestDb, firstName: string): string {
  const row = db
    .select({ id: guests.id })
    .from(guests)
    .where(eq(guests.firstName, firstName))
    .get();
  if (!row) throw new Error(`no seeded guest named ${firstName}`);
  return row.id;
}

async function answeringAs(app: App, db: TestDb, firstName: string): Promise<string> {
  const cookie = await claim(app, SAMPLETON);
  const res = await call(app, "POST", "/api/claim/member", cookie, {
    guestId: guestId(db, firstName),
  });
  expect(res.status).toBe(200);
  return cookie;
}

function save(app: App, cookie: string | null, member: string, email: string = ADDRESS) {
  return call(app, "PUT", PATH, cookie, {
    memberGuestId: member,
    email,
    consentVersion: GUEST_EMAIL_CONSENT.version,
  });
}

function remove(app: App, cookie: string | null, member: string) {
  return call(app, "DELETE", PATH, cookie, { memberGuestId: member });
}

function emailRow(db: TestDb, id: string) {
  return db
    .select({
      email: guests.email,
      source: guests.emailSource,
      consentAt: guests.emailConsentAt,
      version: guests.emailConsentVersion,
      attestedBy: guests.emailAttestedByOsnProfileId,
    })
    .from(guests)
    .where(eq(guests.id, id))
    .get();
}

const NOTHING_STORED = {
  email: null,
  source: null,
  consentAt: null,
  version: null,
  attestedBy: null,
};

async function hostsAdded(
  db: TestDb,
  id: string,
  address: string,
  attestedBy: string | null = "usr_owner",
) {
  db.update(guests)
    .set({
      email: address,
      emailHash: await hashGuestEmail(BOOTSTRAP_WEDDING_ID, address),
      emailSource: "organiser_attested",
      emailConsentAt: new Date(0),
      emailConsentVersion: ORGANISER_EMAIL_ATTESTATION.version,
      emailAttestedByOsnProfileId: attestedBy,
    })
    .where(eq(guests.id, id))
    .run();
}

function optOuts(db: TestDb) {
  return db
    .select({
      hash: emailSuppressions.emailHash,
      guestId: emailSuppressions.guestId,
      reason: emailSuppressions.reason,
    })
    .from(emailSuppressions)
    .all();
}

describe("guest email routes — refusals", () => {
  it("refuses a session cookie that names no session", async () => {
    const { db, app } = buildApp();
    const cleo = guestId(db, "Cleo");
    const cookie = "cire_session=no-such-session";
    expect((await save(app, cookie, cleo)).status).toBe(401);
    expect((await remove(app, cookie, cleo)).status).toBe(401);
    expect(emailRow(db, cleo)).toEqual(NOTHING_STORED);
  });

  it("refuses a request with no household session", async () => {
    const { db, app } = buildApp();
    const res = await save(app, null, guestId(db, "Cleo"));
    expect(res.status).toBe(401);
    expect(emailRow(db, guestId(db, "Cleo"))).toEqual(NOTHING_STORED);
  });

  it("refuses the host preview household", async () => {
    const { db, app } = buildApp();
    const { publicId } = await Effect.runPromise(
      hostCodeService
        .ensureForWedding(BOOTSTRAP_WEDDING_ID, "cire-wedding")
        .pipe(Effect.provideService(DbService, db)),
    );
    const cookie = await claim(app, publicId);
    const [hostSeat] = db
      .select({ id: guests.id })
      .from(guests)
      .innerJoin(families, eq(guests.familyId, families.id))
      .where(eq(families.publicId, publicId))
      .all();
    const res = await save(app, cookie, hostSeat!.id);
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "not_a_guest" });
    expect(emailRow(db, hostSeat!.id)?.email).toBeNull();
  });

  it("answers 404 where the member step is off for the wedding", async () => {
    const { db, app } = buildApp(new Set([BOOTSTRAP_WEDDING_ID]));
    const cookie = await claim(app, TESTFAMILY);
    const ada = guestId(db, "Ada");
    const res = await save(app, cookie, ada);
    expect(res.status).toBe(404);
    expect(await jsonBody(res)).toEqual({ error: "Not found" });
    expect(emailRow(db, ada)).toEqual(NOTHING_STORED);
  });

  it("refuses a household that has not said who is answering", async () => {
    const { db, app } = buildApp();
    const cookie = await claim(app, SAMPLETON);
    const cleo = guestId(db, "Cleo");
    const res = await save(app, cookie, cleo);
    expect(res.status).toBe(409);
    expect(await jsonBody(res)).toEqual({ error: "member_required" });
    expect(emailRow(db, cleo)).toEqual(NOTHING_STORED);
  });

  describe("DELETE", () => {
    function seed(db: TestDb, id: string) {
      db.update(guests)
        .set({
          email: ADDRESS,
          emailSource: "guest",
          emailConsentAt: new Date(0),
          emailConsentVersion: GUEST_EMAIL_CONSENT.version,
        })
        .where(eq(guests.id, id))
        .run();
    }

    function expectKept(db: TestDb, id: string) {
      expect(emailRow(db, id)?.email).toBe(ADDRESS);
      expect(db.select().from(emailSuppressions).all()).toEqual([]);
    }

    it("refuses the host preview household", async () => {
      const { db, app } = buildApp();
      const { publicId } = await Effect.runPromise(
        hostCodeService
          .ensureForWedding(BOOTSTRAP_WEDDING_ID, "cire-wedding")
          .pipe(Effect.provideService(DbService, db)),
      );
      const cookie = await claim(app, publicId);
      const [hostSeat] = db
        .select({ id: guests.id })
        .from(guests)
        .innerJoin(families, eq(guests.familyId, families.id))
        .where(eq(families.publicId, publicId))
        .all();
      seed(db, hostSeat!.id);
      const res = await remove(app, cookie, hostSeat!.id);
      expect(res.status).toBe(403);
      expect(await jsonBody(res)).toEqual({ error: "not_a_guest" });
      expectKept(db, hostSeat!.id);
    });

    it("answers 404 where the member step is off for the wedding", async () => {
      const { db, app } = buildApp(new Set([BOOTSTRAP_WEDDING_ID]));
      const cookie = await claim(app, TESTFAMILY);
      const ada = guestId(db, "Ada");
      seed(db, ada);
      const res = await remove(app, cookie, ada);
      expect(res.status).toBe(404);
      expect(await jsonBody(res)).toEqual({ error: "Not found" });
      expectKept(db, ada);
    });

    it("refuses a household that has not said who is answering", async () => {
      const { db, app } = buildApp();
      const cookie = await claim(app, SAMPLETON);
      const cleo = guestId(db, "Cleo");
      seed(db, cleo);
      const res = await remove(app, cookie, cleo);
      expect(res.status).toBe(409);
      expect(await jsonBody(res)).toEqual({ error: "member_required" });
      expectKept(db, cleo);
    });
  });

  it("refuses a body naming a member the session no longer holds", async () => {
    const { db, app } = buildApp();
    const cookie = await answeringAs(app, db, "Bo");
    const cleo = guestId(db, "Cleo");
    const res = await save(app, cookie, cleo);
    expect(res.status).toBe(409);
    expect(await jsonBody(res)).toEqual({ error: "member_changed" });
    expect(emailRow(db, cleo)).toEqual(NOTHING_STORED);
    expect(emailRow(db, guestId(db, "Bo"))).toEqual(NOTHING_STORED);

    const removed = await remove(app, cookie, cleo);
    expect(removed.status).toBe(409);
  });

  it("refuses an invalid address and stores nothing", async () => {
    const { db, app } = buildApp();
    const cookie = await answeringAs(app, db, "Cleo");
    const cleo = guestId(db, "Cleo");
    for (const given of ["Cleo <cleo@example.test>", "cleo+.x@example.test"]) {
      const res = await save(app, cookie, cleo, given);
      expect(res.status).toBe(400);
      expect(await jsonBody(res)).toEqual({ error: "invalid_email" });
    }
    expect(emailRow(db, cleo)).toEqual(NOTHING_STORED);
  });

  it("refuses a consent version that is not the current one, and stores nothing", async () => {
    const { db, app } = buildApp();
    const cookie = await answeringAs(app, db, "Cleo");
    const cleo = guestId(db, "Cleo");
    for (const consentVersion of ["guest-email-2020-01-01", ORGANISER_EMAIL_ATTESTATION.version]) {
      const res = await call(app, "PUT", PATH, cookie, {
        memberGuestId: cleo,
        email: ADDRESS,
        consentVersion,
      });
      expect(res.status).toBe(422);
      expect(await jsonBody(res)).toEqual({ error: "email_consent_outdated" });
    }
    expect(emailRow(db, cleo)).toEqual(NOTHING_STORED);
  });
});

describe("where a member's wedding emails go", () => {
  const ACCOUNT_ADDRESS = "cleo.account@example.test";

  async function stop(
    db: TestDb,
    reason: typeof emailSuppressions.$inferInsert.reason,
    by: string | null,
    address = ADDRESS,
  ) {
    db.insert(emailSuppressions)
      .values({
        id: crypto.randomUUID(),
        weddingId: BOOTSTRAP_WEDDING_ID,
        emailHash: await hashGuestEmail(BOOTSTRAP_WEDDING_ID, address),
        guestId: by === null ? null : guestId(db, by),
        reason,
        createdAt: new Date(0),
      })
      .run();
  }

  const link = (db: TestDb, extra: Partial<Parameters<typeof insertGuestAccountLink>[1]> = {}) =>
    insertGuestAccountLink(db, {
      guestId: guestId(db, "Cleo"),
      osnAccountId: "acc_cleo",
      osnProfileId: "usr_cleo",
      accountEmail: ACCOUNT_ADDRESS,
      ...extra,
    });

  async function answers(prepare: (db: TestDb) => unknown, own: string | null = ADDRESS) {
    const { db, app } = buildApp();
    const cleo = guestId(db, "Cleo");
    if (own !== null) {
      db.update(guests)
        .set({
          email: own,
          emailHash: await hashGuestEmail(BOOTSTRAP_WEDDING_ID, own),
          emailSource: "guest",
          emailConsentAt: new Date(0),
          emailConsentVersion: GUEST_EMAIL_CONSENT.version,
        })
        .where(eq(guests.id, cleo))
        .run();
    }
    await prepare(db);
    const cookie = await claim(app, SAMPLETON);
    const chosen = await call(app, "POST", "/api/claim/member", cookie, { guestId: cleo });
    const restored = await call(app, "GET", "/api/claim/session?slug=cire-wedding", cookie);
    expect([chosen.status, restored.status]).toEqual([200, 200]);
    const texts = [await chosen.text(), await restored.text()];
    for (const text of texts) expect(text).not.toContain(ACCOUNT_ADDRESS);
    const [afterChoice, afterRestore] = texts.map(
      (text) => (JSON.parse(text) as { member: Record<string, unknown> }).member,
    );
    expect(afterRestore).toEqual(afterChoice!);
    const { guestId: answering, ...mail } = afterChoice!;
    expect(answering).toBe(cleo);
    return mail;
  }

  const here = { email: { address: ADDRESS, source: "guest" } };

  it.each([
    ["nothing stopped", () => {}, here],
    [
      "the seat's own stop",
      (db: TestDb) => stop(db, "unsubscribed", "Cleo"),
      { ...here, delivery: "stopped" },
    ],
    [
      "a stop of the same address by another member of the household",
      (db: TestDb) => stop(db, "unsubscribed", "Bo"),
      { ...here, delivery: "stopped" },
    ],
    [
      "a stop of the same address in another household",
      (db: TestDb) => stop(db, "unsubscribed", "Ada"),
      here,
    ],
    ["a stop whose guest is gone", (db: TestDb) => stop(db, "unsubscribed", null), here],
    [
      "a stop carried from a link that is gone",
      (db: TestDb) => stop(db, "account_stopped", "Cleo"),
      { ...here, delivery: "stopped" },
    ],
    [
      "a removal that binds only another seat",
      (db: TestDb) => stop(db, "guest_removed_own", "Bo"),
      here,
    ],
    [
      "a stop of some other address",
      (db: TestDb) => stop(db, "unsubscribed", "Cleo", "old@example.test"),
      here,
    ],
    [
      "a link made before the notice",
      (db: TestDb) => link(db, { emailNoticeVersion: null, accountEmail: null }),
      here,
    ],
  ] as const)(
    "tells a stop of the stored address made in this household, and no other, after %s",
    async (_, prepare, expected) => {
      expect(await answers(prepare)).toEqual(expected);
    },
  );

  it("says the same of every linked seat, so a stop made from the account never shows", async () => {
    const stopped = new Date(1_000);
    for (const prepare of [
      (db: TestDb) => link(db),
      (db: TestDb) => link(db, { mailStoppedAt: stopped }),
      (db: TestDb) => link(db, { accountEmail: null }),
      (db: TestDb) => link(db, { accountEmail: null, mailStoppedAt: stopped }),
      async (db: TestDb) => {
        link(db);
        await stop(db, "unsubscribed", "Cleo");
      },
    ]) {
      expect(await answers(prepare)).toEqual({ ...here, delivery: "account" });
      expect(await answers(prepare, null)).toEqual({ delivery: "account" });
    }
  });

  it("answers a save with what is true after it", async () => {
    const { db, app } = buildApp();
    const cookie = await answeringAs(app, db, "Cleo");
    const cleo = guestId(db, "Cleo");
    const saved = async () => {
      const res = await save(app, cookie, cleo);
      expect(res.status).toBe(200);
      return jsonBody(res);
    };
    await stop(db, "unsubscribed", "Ada");
    expect(await saved()).toEqual(here);
    await stop(db, "unsubscribed", "Cleo");
    expect(await saved()).toEqual(here);
    await stop(db, "unsubscribed", "Bo");
    expect(await saved()).toEqual({ ...here, delivery: "stopped" });
    link(db, { mailStoppedAt: new Date(1_000) });
    expect(await saved()).toEqual({ ...here, delivery: "account" });
  });
});

describe("a stop whose guest was deleted", () => {
  const CONFIRMED_AT = new Date("2026-11-01T00:00:00Z");

  async function built(
    reason: typeof emailSuppressions.$inferInsert.reason = "unsubscribed",
    email = ADDRESS,
  ) {
    const { db, app } = buildApp();
    const emailHash = await hashGuestEmail(BOOTSTRAP_WEDDING_ID, email);
    await hostsAdded(db, guestId(db, "Cleo"), email);
    db.insert(emailConfirmations)
      .values({ weddingId: BOOTSTRAP_WEDDING_ID, emailHash, confirmedAt: CONFIRMED_AT })
      .run();
    db.insert(emailSuppressions)
      .values({
        id: "sup_gone",
        weddingId: BOOTSTRAP_WEDDING_ID,
        emailHash,
        guestId: null,
        reason,
        createdAt: CONFIRMED_AT,
      })
      .run();
    const mailed = async (firstName: string) => {
      const { familyId } = db.select().from(guests).where(eq(guests.firstName, firstName)).get()!;
      db.delete(guestCommsLog).run();
      db.delete(emailConfirmationAsks).run();
      return (await sendSaveTheDate(db, familyId)).mailed;
    };
    return { db, app, emailHash, mailed };
  }

  it("is undone by the guest saving the address again, who then confirms it before any other email", async () => {
    for (const reason of ["unsubscribed", "guest_removed", "guest_corrected"] as const) {
      const { db, app, emailHash, mailed } = await built(reason);
      const cookie = await answeringAs(app, db, "Cleo");
      expect(await mailed("Cleo")).toEqual([]);

      const res = await save(app, cookie, guestId(db, "Cleo"));
      expect(res.status).toBe(200);
      expect(await jsonBody(res)).toEqual({ email: { address: ADDRESS, source: "guest" } });
      expect(optOuts(db)).toEqual([]);
      expect(await mailed("Cleo")).toEqual([{ to: ADDRESS, asks: true }]);

      db.insert(emailConfirmations)
        .values({ weddingId: BOOTSTRAP_WEDDING_ID, emailHash, confirmedAt: new Date() })
        .run();
      expect(await mailed("Cleo")).toEqual([{ to: ADDRESS, asks: false }]);
    }
  });

  it("starts no other seat's emails again before the address is confirmed", async () => {
    const { db, app, mailed } = await built();
    await hostsAdded(db, guestId(db, "Ada"), ADDRESS);
    const cookie = await answeringAs(app, db, "Cleo");
    expect(await mailed("Ada")).toEqual([]);
    expect((await save(app, cookie, guestId(db, "Cleo"))).status).toBe(200);
    expect(await mailed("Ada")).toEqual([{ to: ADDRESS, asks: true }]);
  });

  it("leaves the stop of a guest who is still there", async () => {
    for (const stopper of ["Bo", "Ada"]) {
      const { db, app, emailHash, mailed } = await built();
      db.insert(emailSuppressions)
        .values({
          id: "sup_here",
          weddingId: BOOTSTRAP_WEDDING_ID,
          emailHash,
          guestId: guestId(db, stopper),
          reason: "unsubscribed",
          createdAt: CONFIRMED_AT,
        })
        .run();
      const cookie = await answeringAs(app, db, "Cleo");
      expect((await save(app, cookie, guestId(db, "Cleo"))).status).toBe(200);
      expect(optOuts(db)).toEqual([
        { hash: emailHash, guestId: guestId(db, stopper), reason: "unsubscribed" },
      ]);
      expect(await mailed("Cleo")).toEqual([]);
    }
  });

  it("leaves a stop of another address, and an address confirmed under a removal that binds nobody", async () => {
    const other = await built("unsubscribed", "other@example.test");
    const cookie = await answeringAs(other.app, other.db, "Cleo");
    expect((await save(other.app, cookie, guestId(other.db, "Cleo"))).status).toBe(200);
    expect(optOuts(other.db)).toMatchObject([
      { hash: other.emailHash, guestId: null, reason: "unsubscribed" },
      { guestId: guestId(other.db, "Cleo"), reason: "guest_corrected" },
    ]);
    const own = await built("guest_removed_own");
    const ownCookie = await answeringAs(own.app, own.db, "Cleo");
    expect((await save(own.app, ownCookie, guestId(own.db, "Cleo"))).status).toBe(200);
    expect(await own.mailed("Cleo")).toEqual([{ to: ADDRESS, asks: false }]);
  });

  it("can still be undone after the RSVP deadline, by removing the address and putting it back", async () => {
    const { db, app, mailed } = await built();
    const cookie = await answeringAs(app, db, "Cleo");
    const cleo = guestId(db, "Cleo");
    setDeadline(db, "2020-01-01");
    expect((await remove(app, cookie, cleo)).status).toBe(200);
    expect((await save(app, cookie, cleo)).status).toBe(200);
    expect(optOuts(db)).toEqual([]);
    expect(await mailed("Cleo")).toEqual([{ to: ADDRESS, asks: true }]);
  });
});

function setDeadline(db: TestDb, date: string | null, timezone = "UTC") {
  db.update(weddings)
    .set({ rsvpDeadline: date, rsvpDeadlineTimezone: date === null ? null : timezone })
    .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
    .run();
}

describe("guest email routes — after the RSVP deadline", () => {
  afterEach(() => setSystemTime());

  it("refuses a new address once RSVPs have closed, and stores nothing", async () => {
    const { db, app } = buildApp();
    const cookie = await answeringAs(app, db, "Cleo");
    const cleo = guestId(db, "Cleo");
    setDeadline(db, "2020-01-01");
    const res = await save(app, cookie, cleo);
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "rsvp_closed" });
    expect(emailRow(db, cleo)).toEqual(NOTHING_STORED);
  });

  it("takes an address through the whole deadline day and refuses it the instant after", async () => {
    const { db, app } = buildApp();
    setSystemTime(new Date("2030-06-15T23:59:00.000Z"));
    const cookie = await answeringAs(app, db, "Cleo");
    const cleo = guestId(db, "Cleo");
    setDeadline(db, "2030-06-15");
    expect((await save(app, cookie, cleo)).status).toBe(200);
    setSystemTime(new Date("2030-06-16T00:00:01.000Z"));
    const late = await save(app, cookie, cleo, "cleo.late@example.test");
    expect(late.status).toBe(403);
    expect(emailRow(db, cleo)?.email).toBe(ADDRESS);
  });

  it("measures the deadline day in the wedding's time zone", async () => {
    const { db, app } = buildApp();
    setSystemTime(new Date("2030-06-15T13:59:00.000Z"));
    const cookie = await answeringAs(app, db, "Cleo");
    const cleo = guestId(db, "Cleo");
    setDeadline(db, "2030-06-15", "Australia/Sydney");
    expect((await save(app, cookie, cleo)).status).toBe(200);
    setSystemTime(new Date("2030-06-15T14:00:01.000Z"));
    const late = await save(app, cookie, cleo, "cleo.late@example.test");
    expect(late.status).toBe(403);
    expect(emailRow(db, cleo)?.email).toBe(ADDRESS);
  });

  it("answers a closed wedding before it reads the address or the consent", async () => {
    const { db, app } = buildApp();
    const cookie = await answeringAs(app, db, "Cleo");
    setDeadline(db, "2020-01-01");
    const res = await call(app, "PUT", PATH, cookie, {
      memberGuestId: guestId(db, "Cleo"),
      email: "not an address",
      consentVersion: "guest-email-2020-01-01",
    });
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "rsvp_closed" });
  });

  it("lets a seat give back an address it removed itself, hosts' or its own", async () => {
    const { db, app } = buildApp();
    const cookie = await answeringAs(app, db, "Cleo");
    const cleo = guestId(db, "Cleo");
    await hostsAdded(db, cleo, ADDRESS);
    expect((await remove(app, cookie, cleo)).status).toBe(200);
    expect(optOuts(db)).toHaveLength(1);
    setDeadline(db, "2020-01-01");

    const back = await save(app, cookie, cleo);
    expect(back.status).toBe(200);
    expect(emailRow(db, cleo)?.email).toBe(ADDRESS);
    expect(optOuts(db)).toHaveLength(0);

    setDeadline(db, null);
    const own = "cleo.own@example.test";
    expect((await save(app, cookie, cleo, own)).status).toBe(200);
    expect((await remove(app, cookie, cleo)).status).toBe(200);
    setDeadline(db, "2020-01-01");
    expect((await save(app, cookie, cleo, own)).status).toBe(200);
    expect(emailRow(db, cleo)?.email).toBe(own);
  });

  it("refuses an address the seat did not remove, and one another seat removed", async () => {
    const { db, app } = buildApp();
    const bo = guestId(db, "Bo");
    const cleo = guestId(db, "Cleo");
    await hostsAdded(db, bo, ADDRESS);
    const boCookie = await answeringAs(app, db, "Bo");
    expect((await remove(app, boCookie, bo)).status).toBe(200);
    const cleoCookie = await answeringAs(app, db, "Cleo");
    setDeadline(db, "2020-01-01");

    const other = await save(app, cleoCookie, cleo);
    expect(other.status).toBe(403);
    expect(await jsonBody(other)).toEqual({ error: "rsvp_closed" });
    expect((await save(app, boCookie, bo, "bo.new@example.test")).status).toBe(403);
    expect(emailRow(db, cleo)).toEqual(NOTHING_STORED);
    expect(optOuts(db)).toHaveLength(1);
  });

  it("still lets the guest remove their address", async () => {
    const { db, app } = buildApp();
    const cookie = await answeringAs(app, db, "Cleo");
    const cleo = guestId(db, "Cleo");
    expect((await save(app, cookie, cleo)).status).toBe(200);
    setDeadline(db, "2020-01-01");
    const res = await remove(app, cookie, cleo);
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ email: null });
    expect(emailRow(db, cleo)?.email).toBeNull();
  });

  it("answers a body naming another member with the seat's refusal, not the deadline's", async () => {
    const { db, app } = buildApp();
    const cookie = await answeringAs(app, db, "Bo");
    setDeadline(db, "2020-01-01");
    const res = await save(app, cookie, guestId(db, "Cleo"));
    expect(res.status).toBe(409);
    expect(await jsonBody(res)).toEqual({ error: "member_changed" });
  });

  it("counts the refusal as a deadline block", async () => {
    const { db, app } = buildApp();
    const blocked = () => counterValue(CIRE_METRICS.guestEmailBlocked, { reason: "deadline" });
    const before = await blocked();
    const cookie = await answeringAs(app, db, "Cleo");
    setDeadline(db, "2020-01-01");
    await save(app, cookie, guestId(db, "Cleo"));
    expect(await blocked()).toBe(before + 1);
  });
});

describe("guest email routes — the stored record", () => {
  it("stores the guest's own consent, replacing an organiser's attestation", async () => {
    const { db, app } = buildApp();
    const cleo = guestId(db, "Cleo");
    db.update(guests)
      .set({
        email: "old@example.test",
        emailSource: "organiser_attested",
        emailConsentAt: new Date(0),
        emailConsentVersion: ORGANISER_EMAIL_ATTESTATION.version,
        emailAttestedByOsnProfileId: "usr_owner",
      })
      .where(eq(guests.id, cleo))
      .run();
    const cookie = await answeringAs(app, db, "Cleo");

    const res = await save(app, cookie, cleo, "  Cleo.Sampleton@Example.TEST ");
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ email: { address: ADDRESS, source: "guest" } });
    const row = emailRow(db, cleo)!;
    expect(row).toMatchObject({
      email: ADDRESS,
      source: "guest",
      version: GUEST_EMAIL_CONSENT.version,
      attestedBy: null,
    });
    expect(row.consentAt?.getTime()).toBeGreaterThan(0);
  });

  it("records a withdrawal for this seat only when it removes an address the guest gave", async () => {
    const { db, app } = buildApp();
    const cookie = await answeringAs(app, db, "Cleo");
    const cleo = guestId(db, "Cleo");
    expect((await save(app, cookie, cleo)).status).toBe(200);

    const res = await remove(app, cookie, cleo);
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ email: null });
    expect(emailRow(db, cleo)).toEqual(NOTHING_STORED);
    const ownRow = [
      {
        hash: await hashGuestEmail(BOOTSTRAP_WEDDING_ID, ADDRESS),
        guestId: cleo,
        reason: "guest_removed_own" as const,
      },
    ];
    expect(optOuts(db)).toEqual(ownRow);

    const again = await remove(app, cookie, cleo);
    expect(again.status).toBe(200);
    expect(optOuts(db)).toEqual(ownRow);
  });

  it("turns the seat's own withdrawal into a wedding-wide opt-out when it removes the hosts' re-add", async () => {
    const { db, app } = buildApp();
    const cookie = await answeringAs(app, db, "Cleo");
    const cleo = guestId(db, "Cleo");
    expect((await save(app, cookie, cleo)).status).toBe(200);
    expect((await remove(app, cookie, cleo)).status).toBe(200);
    await hostsAdded(db, cleo, ADDRESS);

    expect((await remove(app, cookie, cleo)).status).toBe(200);
    expect(optOuts(db)).toEqual([
      {
        hash: await hashGuestEmail(BOOTSTRAP_WEDDING_ID, ADDRESS),
        guestId: cleo,
        reason: "guest_removed",
      },
    ]);
  });

  it("records the seat's opt-out when it removes an address the hosts added", async () => {
    const { db, app } = buildApp();
    const cleo = guestId(db, "Cleo");
    await hostsAdded(db, cleo, ADDRESS);
    const cookie = await answeringAs(app, db, "Cleo");

    const res = await remove(app, cookie, cleo);
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ email: null });
    expect(emailRow(db, cleo)).toEqual(NOTHING_STORED);
    const hash = await hashGuestEmail(BOOTSTRAP_WEDDING_ID, ADDRESS);
    expect(
      db
        .select({
          weddingId: emailSuppressions.weddingId,
          hash: emailSuppressions.emailHash,
          guestId: emailSuppressions.guestId,
          reason: emailSuppressions.reason,
        })
        .from(emailSuppressions)
        .all(),
    ).toEqual([{ weddingId: BOOTSTRAP_WEDDING_ID, hash, guestId: cleo, reason: "guest_removed" }]);

    const again = await remove(app, cookie, cleo);
    expect(again.status).toBe(200);
    expect(optOuts(db)).toHaveLength(1);
  });

  it("records the opt-out for a hosts' address whose attesting organiser is no longer named", async () => {
    const { db, app } = buildApp();
    const cleo = guestId(db, "Cleo");
    await hostsAdded(db, cleo, ADDRESS, null);
    const cookie = await answeringAs(app, db, "Cleo");

    expect((await remove(app, cookie, cleo)).status).toBe(200);
    expect(emailRow(db, cleo)).toEqual(NOTHING_STORED);
    expect(optOuts(db)).toEqual([
      {
        hash: await hashGuestEmail(BOOTSTRAP_WEDDING_ID, ADDRESS),
        guestId: cleo,
        reason: "guest_removed",
      },
    ]);
  });

  it("clears an opt-out only when the seat that made it puts the address back", async () => {
    const { db, app } = buildApp();
    const cleo = guestId(db, "Cleo");
    await hostsAdded(db, cleo, ADDRESS);
    const cleoCookie = await answeringAs(app, db, "Cleo");
    expect((await remove(app, cleoCookie, cleo)).status).toBe(200);

    const boCookie = await answeringAs(app, db, "Bo");
    const bo = guestId(db, "Bo");
    expect((await save(app, boCookie, bo)).status).toBe(200);
    expect(
      db
        .select({ guestId: emailSuppressions.guestId })
        .from(emailSuppressions)
        .all()
        .map((r) => r.guestId),
    ).toEqual([cleo]);

    const cleoAgain = await answeringAs(app, db, "Cleo");
    expect((await save(app, cleoAgain, cleo)).status).toBe(200);
    expect(db.select().from(emailSuppressions).all()).toEqual([]);
  });
});

describe("guest email in the claim payload", () => {
  it("carries the chosen member's address and no other member's", async () => {
    const { db, app } = buildApp();
    const bo = guestId(db, "Bo");
    db.update(guests)
      .set({
        email: "bo@example.test",
        emailSource: "organiser_attested",
        emailConsentAt: new Date(),
        emailConsentVersion: ORGANISER_EMAIL_ATTESTATION.version,
        emailAttestedByOsnProfileId: "usr_owner",
      })
      .where(eq(guests.id, bo))
      .run();
    const cookie = await answeringAs(app, db, "Cleo");
    const cleo = guestId(db, "Cleo");
    expect((await save(app, cookie, cleo)).status).toBe(200);

    const restored = await call(app, "GET", "/api/claim/session?slug=cire-wedding", cookie);
    const text = await restored.text();
    expect(JSON.parse(text).member).toEqual({
      guestId: cleo,
      email: { address: ADDRESS, source: "guest" },
    });
    expect(text).not.toContain("bo@example.test");

    const chosen = await call(app, "POST", "/api/claim/member", cookie, { guestId: bo });
    expect(((await jsonBody(chosen)) as { member: unknown }).member).toEqual({
      guestId: bo,
      email: { address: "bo@example.test", source: "organiser_attested" },
    });
  });
});

describe("guest email routes — logs", () => {
  it("never writes the address to a log line", async () => {
    const { db, app } = buildApp();
    const cleo = guestId(db, "Cleo");
    const logs = await captureLogs(async () => {
      const cookie = await claim(app, SAMPLETON);
      await save(app, cookie, cleo, "refused-before-member@example.test");
      await call(app, "POST", "/api/claim/member", cookie, { guestId: cleo });
      await save(app, cookie, cleo, "not an address@example.test");
      await save(app, cookie, cleo);
      await remove(app, cookie, cleo);
    });
    expect(logs).not.toContain("example.test");
  });
});

describe("guest email routes — bodies and failed writes", () => {
  it("refuses a body missing a field or carrying an oversized address", async () => {
    const { db, app } = buildApp();
    const cookie = await answeringAs(app, db, "Cleo");
    const cleo = guestId(db, "Cleo");
    for (const body of [
      { memberGuestId: cleo, email: ADDRESS },
      { email: ADDRESS, consentVersion: GUEST_EMAIL_CONSENT.version },
      {
        memberGuestId: cleo,
        email: `${"a".repeat(1015)}@example.test`,
        consentVersion: GUEST_EMAIL_CONSENT.version,
      },
    ]) {
      const res = await call(app, "PUT", PATH, cookie, body);
      expect(res.status).toBe(400);
      expect(await jsonBody(res)).toEqual({ error: "Missing or invalid fields" });
    }
    const removed = await call(app, "DELETE", PATH, cookie, {});
    expect(removed.status).toBe(400);
    expect(await jsonBody(removed)).toEqual({ error: "Missing or invalid fields" });
    expect(emailRow(db, cleo)).toEqual(NOTHING_STORED);
  });

  it("answers 500 and leaves the stored address as it was when the write fails", async () => {
    const { db, app } = buildApp();
    const cookie = await answeringAs(app, db, "Cleo");
    const cleo = guestId(db, "Cleo");
    expect((await save(app, cookie, cleo)).status).toBe(200);
    db.$client.run(
      "CREATE TRIGGER fail_email BEFORE UPDATE OF email ON guests BEGIN SELECT RAISE(ABORT, 'x'); END;",
    );

    const saved = await save(app, cookie, cleo, "other@example.test");
    expect(saved.status).toBe(500);
    expect(await jsonBody(saved)).toEqual({ error: "Could not save your email" });
    const removed = await remove(app, cookie, cleo);
    expect(removed.status).toBe(500);
    expect(await jsonBody(removed)).toEqual({ error: "Could not remove your email" });
    expect(emailRow(db, cleo)?.email).toBe(ADDRESS);
  });
});

describe("guest email routes — the member step and opt-outs", () => {
  it("lets a guest of an excluded wedding save once account linking is on", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const limiter = () => createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 });
    const app = createApp(db, {
      deletionRecords: memoryDeletionRecordStore(),
      claimLimiter: limiter(),
      claimSessionLimiter: limiter(),
      rsvpLimiter: limiter(),
      plusOneLimiter: limiter(),
      accountLinkLimiter: limiter(),
      resolveOsnAccountId: async (profileId) => ({ ok: true, accountId: `acc_${profileId}` }),
      osnIssuerUrl: "https://id.musubi.test",
      flags: createStaticFlags({ "cire.account-linking": true }),
      memberStepExcludedWeddings: new Set([BOOTSTRAP_WEDDING_ID]),
    });
    const cookie = await claim(app, TESTFAMILY);
    const ada = guestId(db, "Ada");
    const res = await save(app, cookie, ada, "ada@example.test");
    expect(res.status).toBe(200);
    expect(emailRow(db, ada)?.email).toBe("ada@example.test");
  });

  it("removes again after an organiser re-adds a withdrawn address", async () => {
    const { db, app } = buildApp();
    const cleo = guestId(db, "Cleo");
    await hostsAdded(db, cleo, ADDRESS);
    const cookie = await answeringAs(app, db, "Cleo");
    expect((await remove(app, cookie, cleo)).status).toBe(200);
    expect(optOuts(db)).toHaveLength(1);
    await hostsAdded(db, cleo, ADDRESS);

    const res = await remove(app, cookie, cleo);
    expect(res.status).toBe(200);
    expect(emailRow(db, cleo)).toEqual(NOTHING_STORED);
    expect(optOuts(db)).toHaveLength(1);
  });

  it("records the address the row holds when the removal runs", async () => {
    const { db, app } = buildApp();
    const cookie = await answeringAs(app, db, "Cleo");
    const cleo = guestId(db, "Cleo");
    const [family] = db
      .select({ familyId: guests.familyId })
      .from(guests)
      .where(eq(guests.id, cleo))
      .all();
    const readSeat = () =>
      Effect.runPromise(
        guestEmailService
          .resolveSeat({
            familyId: family!.familyId,
            sessionMember: cleo,
            bodyMember: cleo,
            memberStepOff: Promise.resolve(new Set()),
          })
          .pipe(Effect.provideService(DbService, db)),
      );
    const removeOwn = (seat: Awaited<ReturnType<typeof readSeat>>) =>
      Effect.runPromise(
        guestEmailService.removeOwn(seat).pipe(Effect.provideService(DbService, db)),
      );

    expect((await save(app, cookie, cleo)).status).toBe(200);
    const ownRead = await readSeat();
    await hostsAdded(db, cleo, "changed@example.test");
    await removeOwn(ownRead);
    expect(emailRow(db, cleo)).toEqual(NOTHING_STORED);
    const changed = {
      hash: await hashGuestEmail(BOOTSTRAP_WEDDING_ID, "changed@example.test"),
      guestId: cleo,
      reason: "guest_removed" as const,
    };
    expect(optOuts(db)).toEqual([changed]);

    await hostsAdded(db, cleo, "hosts@example.test");
    const hostsRead = await readSeat();
    db.update(guests)
      .set({
        email: ADDRESS,
        emailHash: await hashGuestEmail(BOOTSTRAP_WEDDING_ID, ADDRESS),
        emailSource: "guest",
        emailConsentVersion: GUEST_EMAIL_CONSENT.version,
        emailAttestedByOsnProfileId: null,
      })
      .where(eq(guests.id, cleo))
      .run();
    await removeOwn(hostsRead);
    expect(emailRow(db, cleo)).toEqual(NOTHING_STORED);
    expect(optOuts(db)).toEqual([
      changed,
      {
        hash: await hashGuestEmail(BOOTSTRAP_WEDDING_ID, ADDRESS),
        guestId: cleo,
        reason: "guest_removed_own",
      },
    ]);
  });

  it(`refuses a new address once the seat holds ${MAX_OPT_OUTS_PER_SEAT} opt-outs`, async () => {
    const { db, app } = buildApp();
    const cookie = await answeringAs(app, db, "Cleo");
    const cleo = guestId(db, "Cleo");
    for (let i = 0; i < MAX_OPT_OUTS_PER_SEAT; i += 1) {
      expect((await save(app, cookie, cleo, `cleo${i}@example.test`)).status).toBe(200);
      expect((await remove(app, cookie, cleo)).status).toBe(200);
    }
    const refusedBefore = await counterValue(CIRE_METRICS.guestEmailBlocked, {
      reason: "too_many_changes",
    });
    const res = await save(app, cookie, cleo, "one-more@example.test");
    expect(res.status).toBe(429);
    expect(await counterValue(CIRE_METRICS.guestEmailBlocked, { reason: "too_many_changes" })).toBe(
      refusedBefore + 1,
    );
    expect(await jsonBody(res)).toEqual({ error: "too_many_changes" });
    expect(emailRow(db, cleo)?.email).toBeNull();
    expect(db.select().from(emailSuppressions).all()).toHaveLength(MAX_OPT_OUTS_PER_SEAT);
  });

  it("lets a seat at the cap give back an address it withdrew, and drops that opt-out", async () => {
    const { db, app } = buildApp();
    const cookie = await answeringAs(app, db, "Cleo");
    const cleo = guestId(db, "Cleo");
    for (let i = 0; i < MAX_OPT_OUTS_PER_SEAT; i += 1) {
      expect((await save(app, cookie, cleo, `cleo${i}@example.test`)).status).toBe(200);
      expect((await remove(app, cookie, cleo)).status).toBe(200);
    }
    const res = await save(app, cookie, cleo, "cleo3@example.test");
    expect(res.status).toBe(200);
    expect(emailRow(db, cleo)?.email).toBe("cleo3@example.test");
    const hashes = db
      .select({ hash: emailSuppressions.emailHash })
      .from(emailSuppressions)
      .all()
      .map((r) => r.hash);
    expect(hashes).toHaveLength(MAX_OPT_OUTS_PER_SEAT - 1);
    expect(hashes).not.toContain(await hashGuestEmail(BOOTSTRAP_WEDDING_ID, "cleo3@example.test"));
  });
});

describe("guest email routes — a guest's correction of a hosts' address", () => {
  it("records the hosts' address it replaces as the seat's opt-out", async () => {
    const { db, app } = buildApp();
    const cleo = guestId(db, "Cleo");
    await hostsAdded(db, cleo, "typo@example.test");
    const cookie = await answeringAs(app, db, "Cleo");

    expect((await save(app, cookie, cleo)).status).toBe(200);
    expect(emailRow(db, cleo)?.email).toBe(ADDRESS);
    expect(optOuts(db)).toEqual([
      {
        hash: await hashGuestEmail(BOOTSTRAP_WEDDING_ID, "typo@example.test"),
        guestId: cleo,
        reason: "guest_corrected",
      },
    ]);
  });

  it("records nothing when the guest replaces an address they gave themselves", async () => {
    const { db, app } = buildApp();
    const cookie = await answeringAs(app, db, "Cleo");
    const cleo = guestId(db, "Cleo");
    expect((await save(app, cookie, cleo, "first@example.test")).status).toBe(200);
    expect((await save(app, cookie, cleo)).status).toBe(200);
    expect(emailRow(db, cleo)?.email).toBe(ADDRESS);
    expect(optOuts(db)).toEqual([]);
  });

  it("records nothing when the guest keeps the hosts' address as their own", async () => {
    const { db, app } = buildApp();
    const cleo = guestId(db, "Cleo");
    await hostsAdded(db, cleo, ADDRESS);
    const cookie = await answeringAs(app, db, "Cleo");
    expect((await save(app, cookie, cleo, ADDRESS.toUpperCase())).status).toBe(200);
    expect(emailRow(db, cleo)).toMatchObject({ email: ADDRESS, source: "guest" });
    expect(optOuts(db)).toEqual([]);
  });
});

describe("the suppression hash", () => {
  it("is the SHA-256 hex of the wedding id and the address", async () => {
    expect(await hashGuestEmail("wed_1", "ada@example.test")).toBe(
      createHash("sha256").update("wed_1:ada@example.test").digest("hex"),
    );
  });
});

describe("guest email metrics", () => {
  it("counts each refusal by reason and each change by who made it", async () => {
    const { db, app } = buildApp();
    const blocked = (reason: string) => counterValue(CIRE_METRICS.guestEmailBlocked, { reason });
    const changed = (action: string) =>
      counterValue(CIRE_METRICS.guestEmailChanged, { by: "guest", action });
    const before = {
      required: await blocked("member_required"),
      invalid: await blocked("invalid"),
      outdated: await blocked("consent_outdated"),
      set: await changed("set"),
      cleared: await changed("cleared"),
    };
    const unchosen = await claim(app, SAMPLETON);
    const cleo = guestId(db, "Cleo");
    await save(app, unchosen, cleo);
    const cookie = await answeringAs(app, db, "Cleo");
    await save(app, cookie, cleo, "not an address");
    await call(app, "PUT", PATH, cookie, {
      memberGuestId: cleo,
      email: ADDRESS,
      consentVersion: "guest-email-2020-01-01",
    });
    await save(app, cookie, cleo);
    await remove(app, cookie, cleo);
    expect((await remove(app, cookie, cleo)).status).toBe(200);
    expect(await blocked("member_required")).toBe(before.required + 1);
    expect(await blocked("invalid")).toBe(before.invalid + 1);
    expect(await blocked("consent_outdated")).toBe(before.outdated + 1);
    expect(await changed("set")).toBe(before.set + 1);
    expect(await changed("cleared")).toBe(before.cleared + 1);
  });
});

describe("guest email routes — the deletion record", () => {
  const BO_ADDRESS = "bo.sampleton@example.test";

  async function seated(store: DeletionRecordStore) {
    const { db, app } = buildApp(undefined, store);
    const bo = await answeringAs(app, db, "Bo");
    expect((await save(app, bo, guestId(db, "Bo"), BO_ADDRESS)).status).toBe(200);
    const cleo = await answeringAs(app, db, "Cleo");
    expect((await save(app, cleo, guestId(db, "Cleo"))).status).toBe(200);
    const boUntouched = () => expect(emailRow(db, guestId(db, "Bo"))?.email).toBe(BO_ADDRESS);
    return { db, app, cleo, boUntouched };
  }

  it("records the removal it accepts, with the wedding's and the guest's ids only", async () => {
    const store = memoryDeletionRecordStore();
    const { db, app, cleo, boUntouched } = await seated(store);
    expect((await remove(app, cleo, guestId(db, "Cleo"))).status).toBe(200);
    expect(store.records()).toEqual([
      {
        v: 1,
        kind: "guest_email_removed",
        at: expect.any(Number),
        weddingId: BOOTSTRAP_WEDDING_ID,
        guestId: guestId(db, "Cleo"),
      },
    ]);
    expect(JSON.stringify(store.records())).not.toContain(ADDRESS);
    boUntouched();
  });

  it("records nothing for a seat with no address to remove", async () => {
    const store = memoryDeletionRecordStore();
    const { db, app } = buildApp(undefined, store);
    const dot = await answeringAs(app, db, "Dot");
    expect((await remove(app, dot, guestId(db, "Dot"))).status).toBe(200);
    expect(store.records()).toEqual([]);
  });

  it("keeps the record when the removal's write fails, since it may have landed", async () => {
    const store = memoryDeletionRecordStore();
    const { db, app, cleo } = await seated(store);
    const failing = failStatements(db, (statement) => /^update "guests"/i.test(statement));
    expect((await remove(app, cleo, guestId(db, "Cleo"))).status).toBe(500);
    expect(store.records().map(({ kind }) => kind)).toEqual(["guest_email_removed"]);
    failing.restore();
  });

  it("answers 500, removing nothing, when the record refuses a value", async () => {
    const memory = memoryDeletionRecordStore();
    const refusing: DeletionRecordStore = {
      write: (record) => Effect.fail(new DeletionRecordRefused({ kind: record.kind })),
      discard: memory.discard,
      rewrite: memory.rewrite,
    };
    const { db, app, cleo } = await seated(refusing);
    const res = await remove(app, cleo, guestId(db, "Cleo"));
    expect({ status: res.status, body: await jsonBody(res) }).toEqual({
      status: 500,
      body: { error: "Could not remove your email" },
    });
    expect(emailRow(db, guestId(db, "Cleo"))?.email).toBe(ADDRESS);
  });

  it("refuses the removal with 503, removing nothing, when the record cannot be written", async () => {
    const { db, app, cleo, boUntouched } = await seated(missingDeletionRecordStore());
    const res = await remove(app, cleo, guestId(db, "Cleo"));
    expect({ status: res.status, body: await jsonBody(res) }).toEqual({
      status: 503,
      body: { error: "Could not remove your email, try again" },
    });
    expect(emailRow(db, guestId(db, "Cleo"))?.email).toBe(ADDRESS);
    expect(db.select().from(emailSuppressions).all()).toEqual([]);
    boUntouched();
  });
});

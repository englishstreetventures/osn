import { afterEach, describe, it, expect, setSystemTime } from "bun:test";
import { createHash } from "node:crypto";

import {
  BOOTSTRAP_WEDDING_ID,
  emailConfirmationAsks,
  emailSuppressions,
  families,
  guestCommsLog,
  guests,
  ownerNoticeBudget,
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
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { parseSessionToken } from "../../src/lib/cookie";
import { CIRE_METRICS } from "../../src/metrics";
import {
  addressKey,
  hashGuestEmail,
  mailboxKey,
  seatStopKey,
} from "../../src/services/email-suppression";
import { guestCommsService } from "../../src/services/guest-comms";
import { guestEmailService, MAX_OPT_OUTS_PER_SEAT } from "../../src/services/guest-email";
import { hostCodeService } from "../../src/services/host-code";
import { beforeStatement, failStatements, jsonBody } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { insertGuestAccountLink } from "../test-helpers/guest-account-link";
import { sendSaveTheDate } from "../test-helpers/guest-comms-send";
import { counterValue } from "../test-helpers/metrics-harness";
import { suppressionKey } from "../test-helpers/suppression-key";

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
  return `cire_session=${parseSessionToken(res.headers.get("Set-Cookie"), false)}`;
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

async function answeringAs(
  app: App,
  db: TestDb,
  firstName: string,
  publicId = SAMPLETON,
): Promise<string> {
  const cookie = await claim(app, publicId);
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
      emailConsentAt: Temporal.Instant.fromEpochMilliseconds(0),
      emailConsentVersion: ORGANISER_EMAIL_ATTESTATION.version,
      emailAttestedByOsnProfileId: attestedBy,
    })
    .where(eq(guests.id, id))
    .run();
}

function expectStoppedSince(db: TestDb, began: number) {
  const [stop] = db.select({ at: emailSuppressions.createdAt }).from(emailSuppressions).all();
  expect(stop!.at.epochMilliseconds).toBeGreaterThanOrEqual(began);
  expect(stop!.at.epochMilliseconds).toBeLessThanOrEqual(Temporal.Now.instant().epochMilliseconds);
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
          emailConsentAt: Temporal.Instant.fromEpochMilliseconds(0),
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
    createdAt = Temporal.Instant.fromEpochMilliseconds(0),
    key = suppressionKey(reason, by),
  ) {
    db.insert(emailSuppressions)
      .values({
        id: crypto.randomUUID(),
        weddingId: BOOTSTRAP_WEDDING_ID,
        emailHash: key(await hashGuestEmail(BOOTSTRAP_WEDDING_ID, address)),
        guestId: by === null ? null : guestId(db, by),
        reason,
        createdAt: createdAt,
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
          emailConsentAt: Temporal.Instant.fromEpochMilliseconds(0),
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
      "an unsubscribe from the seat's own email",
      (db: TestDb) => stop(db, "unsubscribed", "Cleo"),
      { ...here, delivery: "unsubscribed" },
    ],
    [
      "an unsubscribe from another member's email",
      (db: TestDb) => stop(db, "unsubscribed", "Bo"),
      { ...here, delivery: "unsubscribed" },
    ],
    ["an unsubscribe in another household", (db: TestDb) => stop(db, "unsubscribed", "Ada"), here],
    ["an unsubscribe that names no guest", (db: TestDb) => stop(db, "unsubscribed", null), here],
    [
      "the seat's own removal",
      (db: TestDb) => stop(db, "guest_removed_own", "Cleo"),
      { ...here, delivery: "stopped" },
    ],
    [
      "another member's removal of the same address",
      (db: TestDb) => stop(db, "guest_removed", "Bo"),
      { ...here, delivery: "stopped" },
    ],
    ["a removal in another household", (db: TestDb) => stop(db, "guest_removed", "Ada"), here],
    [
      "a removal by one member and an unsubscribe from another's email",
      async (db: TestDb) => {
        await stop(db, "unsubscribed", "Cleo");
        await stop(db, "guest_removed", "Bo");
      },
      { ...here, delivery: "stopped" },
    ],
    [
      "a removal that binds only another seat",
      (db: TestDb) => stop(db, "guest_removed_own", "Bo"),
      here,
    ],
    [
      "a stop of the seat's linked account, since unlinked",
      (db: TestDb) => stop(db, "account_stopped", "Cleo"),
      { ...here, delivery: "unsubscribed" },
    ],
    [
      "a stop of the seat's linked account, since unlinked, at an address it stopped beyond the seat",
      async (db: TestDb) => {
        await stop(db, "account_stopped", "Cleo");
        await stop(
          db,
          "account_stopped",
          null,
          ADDRESS,
          Temporal.Instant.fromEpochMilliseconds(0),
          seatStopKey,
        );
      },
      { ...here, delivery: "unsubscribed" },
    ],
    [
      "an unsubscribe from its own email at an address a linked account had stopped before",
      async (db: TestDb) => {
        await stop(db, "account_stopped", null);
        await stop(db, "unsubscribed", "Cleo");
      },
      { ...here, delivery: "unsubscribed" },
    ],
    [
      "a stop of another member's linked account",
      (db: TestDb) => stop(db, "account_stopped", "Bo"),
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

  it.each([
    ["nothing happened", () => {}, {}],
    [
      "an unsubscribe took it away",
      (db: TestDb) => stop(db, "unsubscribed", "Cleo"),
      { delivery: "unsubscribed" },
    ],
    ["an unsubscribe took another member's", (db: TestDb) => stop(db, "unsubscribed", "Bo"), {}],
    ["its guest removed it", (db: TestDb) => stop(db, "guest_removed_own", "Cleo"), {}],
    [
      "its guest gave and removed another since",
      async (db: TestDb) => {
        await stop(db, "account_stopped", "Cleo");
        await stop(
          db,
          "guest_removed_own",
          "Cleo",
          "later@example.test",
          Temporal.Instant.fromEpochMilliseconds(60_000),
        );
      },
      {},
    ],
  ] as const)("says of a seat with no address after %s", async (_, prepare, expected) => {
    expect(await answers(prepare, null)).toEqual(expected);
  });

  it("says the same of every linked seat, so a stop made from the account never shows", async () => {
    const stopped = Temporal.Instant.fromEpochMilliseconds(1_000);
    for (const prepare of [
      (db: TestDb) => link(db),
      (db: TestDb) => link(db, { mailStoppedAt: stopped }),
      (db: TestDb) => link(db, { accountEmail: null }),
      (db: TestDb) => link(db, { accountEmail: null, mailStoppedAt: stopped }),
      async (db: TestDb) => {
        link(db);
        await stop(db, "unsubscribed", "Cleo");
      },
      async (db: TestDb) => {
        link(db, { accountEmail: null, mailStoppedAt: stopped });
        await stop(db, "unsubscribed", null);
      },
    ]) {
      expect(await answers(prepare)).toEqual({ ...here, delivery: "account" });
      expect(await answers(prepare, null)).toEqual({ delivery: "account" });
    }
  });

  it("tells a member nothing of a stop from an email to another member's linked account at the member's own address", async () => {
    expect(
      await answers(async (db) => {
        const bo = guestId(db, "Bo");
        insertGuestAccountLink(db, {
          guestId: bo,
          osnAccountId: "acc_bo",
          osnProfileId: "usr_bo",
          accountEmail: ADDRESS,
        });
        await Effect.runPromise(
          guestCommsService
            .unsubscribe({
              weddingId: BOOTSTRAP_WEDDING_ID,
              guestId: bo,
              emailHash: await hashGuestEmail(BOOTSTRAP_WEDDING_ID, ADDRESS),
              osnAccountId: "acc_bo",
              sentAt: Temporal.Instant.fromEpochMilliseconds(0),
            })
            .pipe(Effect.provideService(DbService, db)),
        );
      }),
    ).toEqual(here);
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
    await stop(db, "guest_removed", "Ada");
    expect(await saved()).toEqual(here);
    await stop(db, "guest_removed_own", "Cleo");
    expect(await saved()).toEqual(here);
    await stop(db, "unsubscribed", "Cleo");
    expect(await saved()).toEqual({ ...here, delivery: "unsubscribed" });
    await stop(db, "guest_removed", "Bo");
    expect(await saved()).toEqual({ ...here, delivery: "stopped" });
    link(db, { mailStoppedAt: Temporal.Instant.fromEpochMilliseconds(1_000) });
    expect(await saved()).toEqual({ ...here, delivery: "account" });
  });
});

describe("a removal whose guest was deleted", () => {
  it("is undone by the guest saving the address again, who is then mailed", async () => {
    for (const reason of ["guest_removed", "guest_corrected", "guest_removed_own"] as const) {
      const { db, app } = buildApp();
      const cleo = guestId(db, "Cleo");
      const emailHash = addressKey(await hashGuestEmail(BOOTSTRAP_WEDDING_ID, ADDRESS));
      await hostsAdded(db, cleo, ADDRESS);
      db.insert(emailSuppressions)
        .values({
          id: "sup_gone",
          weddingId: BOOTSTRAP_WEDDING_ID,
          emailHash,
          guestId: null,
          reason,
          createdAt: Temporal.Instant.fromEpochMilliseconds(0),
        })
        .run();
      const { familyId } = db.select().from(guests).where(eq(guests.id, cleo)).get()!;
      expect((await sendSaveTheDate(db, familyId)).mailed).toEqual([]);

      const cookie = await answeringAs(app, db, "Cleo");
      const res = await save(app, cookie, cleo);
      expect(await jsonBody(res)).toEqual({ email: { address: ADDRESS, source: "guest" } });
      db.delete(guestCommsLog).run();
      expect((await sendSaveTheDate(db, familyId)).mailed).toEqual([{ to: ADDRESS, asks: false }]);
    }
  });

  it("of an address they typed is not undone by another guest saving it, so the hosts' re-add is not mailed", async () => {
    const { db, app } = buildApp();
    const cleo = guestId(db, "Cleo");
    db.insert(emailSuppressions)
      .values({
        id: "sup_gone",
        weddingId: BOOTSTRAP_WEDDING_ID,
        emailHash: addressKey(await hashGuestEmail(BOOTSTRAP_WEDDING_ID, ADDRESS)),
        guestId: null,
        reason: "guest_removed_own",
        createdAt: Temporal.Instant.fromEpochMilliseconds(0),
      })
      .run();
    const ada = guestId(db, "Ada");
    expect((await save(app, await answeringAs(app, db, "Ada", TESTFAMILY), ada)).status).toBe(200);
    await hostsAdded(db, cleo, ADDRESS);
    const { familyId } = db.select().from(guests).where(eq(guests.id, cleo)).get()!;
    expect((await sendSaveTheDate(db, familyId)).mailed).toEqual([]);
  });
});

describe("a save of an unsubscribed address", () => {
  const KEYS = [
    ["whole", (hash: string) => hash],
    ["mailbox", mailboxKey],
    ["seat", seatStopKey],
  ] as const;
  const SEATS = [
    ["has no address", async () => {}, []],
    [
      "has another address the hosts gave",
      (db: TestDb, cleo: string) => hostsAdded(db, cleo, "cleo.other@example.test"),
      ["guest_corrected"],
    ],
    [
      "was given this address by the hosts",
      (db: TestDb, cleo: string) => hostsAdded(db, cleo, ADDRESS),
      [],
    ],
    [
      "removed this address itself",
      async (db: TestDb, cleo: string) => {
        db.insert(emailSuppressions)
          .values({
            id: "removed",
            weddingId: BOOTSTRAP_WEDDING_ID,
            emailHash: addressKey(await hashGuestEmail(BOOTSTRAP_WEDDING_ID, ADDRESS)),
            guestId: cleo,
            reason: "guest_removed_own",
            createdAt: Temporal.Instant.fromEpochMilliseconds(0),
          })
          .run();
      },
      [],
    ],
    [
      "is linked to a Musubi account",
      (db: TestDb, cleo: string) =>
        insertGuestAccountLink(db, {
          guestId: cleo,
          osnAccountId: "acc_cleo",
          osnProfileId: "usr_cleo",
          accountEmail: "cleo.account@example.test",
        }),
      [],
    ],
  ] as const;
  it.each(
    SEATS.flatMap(([seat, prepare, others]) =>
      (["unsubscribed", "account_stopped"] as const).map(
        (reason) => [reason, seat, prepare, others] as const,
      ),
    ),
  )(
    "leaves every %s row of it, under no seat and under the seat, when a seat that %s saves it",
    async (reason, _, prepare, others) => {
      const { db, app } = buildApp();
      const cleo = guestId(db, "Cleo");
      await prepare(db, cleo);
      const hash = await hashGuestEmail(BOOTSTRAP_WEDDING_ID, ADDRESS);
      const stops = KEYS.flatMap(([form, key]) =>
        [null, cleo].map((by) => ({
          id: `${form}-${by === null ? "none" : "seat"}`,
          weddingId: BOOTSTRAP_WEDDING_ID,
          emailHash: key(hash),
          guestId: by,
          reason,
          createdAt: Temporal.Instant.fromEpochMilliseconds(0),
        })),
      );
      db.insert(emailSuppressions).values(stops).run();

      const cookie = await answeringAs(app, db, "Cleo");
      expect((await save(app, cookie, cleo)).status).toBe(200);
      const rows = db
        .select({
          id: emailSuppressions.id,
          hash: emailSuppressions.emailHash,
          reason: emailSuppressions.reason,
        })
        .from(emailSuppressions)
        .all();
      expect(
        rows.filter((r) => r.reason === reason).toSorted((a, b) => a.id.localeCompare(b.id)),
      ).toEqual(
        stops
          .map(({ id, emailHash }) => ({ id, hash: emailHash, reason }))
          .toSorted((a, b) => a.id.localeCompare(b.id)),
      );
      expect(rows.filter((r) => r.reason !== reason).map((r) => r.reason)).toEqual([...others]);
    },
  );
});

describe("an address unsubscribed from the wedding", () => {
  afterEach(() => setSystemTime());

  async function built() {
    const { db, app } = buildApp();
    const emailHash = await hashGuestEmail(BOOTSTRAP_WEDDING_ID, ADDRESS);
    let clock = Temporal.Instant.from("2026-12-01T10:00:00Z").epochMilliseconds;
    const tick = () => {
      clock += 60_000;
      setSystemTime(clock);
    };
    tick();
    const cleo = guestId(db, "Cleo");
    const run = <A, E>(effect: Effect.Effect<A, E, DbService>) => {
      tick();
      return Effect.runPromise(effect.pipe(Effect.provideService(DbService, db)));
    };
    const link = () => ({
      weddingId: BOOTSTRAP_WEDDING_ID,
      guestId: cleo,
      emailHash,
      osnAccountId: null,
      sentAt: Temporal.Now.instant(),
    });
    const request = async (go: (cookie: string) => Response | Promise<Response>, as = "Cleo") => {
      tick();
      const household = as === "Ada" ? TESTFAMILY : SAMPLETON;
      const res = await go(await answeringAs(app, db, as, household));
      expect(res.status).toBe(200);
      return jsonBody(res);
    };
    return {
      db,
      app,
      unsubscribes: () => run(guestCommsService.unsubscribe(link())),
      confirms: () => run(guestCommsService.confirm(link())),
      saves: (as = "Cleo") => request((cookie) => save(app, cookie, guestId(db, as)), as),
      removes: () => request((cookie) => remove(app, cookie, cleo)),
      hostGives: async (to = "Cleo") => {
        tick();
        await hostsAdded(db, guestId(db, to), ADDRESS);
        db.update(guests)
          .set({ emailConsentAt: Temporal.Now.instant() })
          .where(eq(guests.id, guestId(db, to)))
          .run();
      },
      got: async (as = "Cleo") => {
        tick();
        const { familyId } = db.select().from(guests).where(eq(guests.firstName, as)).get()!;
        db.delete(guestCommsLog).run();
        db.delete(emailConfirmationAsks).run();
        db.delete(ownerNoticeBudget).run();
        return (await sendSaveTheDate(db, familyId)).mailed;
      },
    };
  }
  const MAIL = [{ to: ADDRESS, asks: false }];
  const ASK = [{ to: ADDRESS, asks: true }];

  it("stays so when the guest saves it again, until its mailbox confirms", async () => {
    const { db, unsubscribes, saves, confirms, got } = await built();
    await saves();
    expect(await got()).toEqual(MAIL);
    await unsubscribes();
    expect(emailRow(db, guestId(db, "Cleo"))).toEqual(NOTHING_STORED);
    expect(await got()).toEqual([]);
    expect(await saves()).toEqual({
      email: { address: ADDRESS, source: "guest" },
      delivery: "unsubscribed",
    });
    expect(await got()).toEqual(ASK);
    expect(await confirms()).toBe("confirmed");
    expect(await got()).toEqual(MAIL);
  });

  it.each([
    ["another guest saves it", (w: Awaited<ReturnType<typeof built>>) => w.saves("Ada")],
    [
      "a host gives it to another guest",
      (w: Awaited<ReturnType<typeof built>>) => w.hostGives("Ada"),
    ],
  ])("stays so when %s, and tells them nothing of it", async (_, gives) => {
    const world = await built();
    await world.saves();
    await world.unsubscribes();
    const answer = await gives(world);
    if (answer !== undefined) {
      expect(answer).toEqual({ email: { address: ADDRESS, source: "guest" } });
    }
    expect(await world.got("Ada")).toEqual(ASK);
  });

  it.each([
    ["removed, then unsubscribed", ["hostGives", "removes", "unsubscribes", "confirms"]],
    [
      "unsubscribed, given again and removed",
      ["saves", "unsubscribes", "saves", "removes", "confirms"],
    ],
    [
      "unsubscribed, given again by a host and removed",
      ["saves", "unsubscribes", "hostGives", "removes", "confirms"],
    ],
  ] as const)(
    "keeps the guest's own removal once its mailbox confirms: an address %s",
    async (_, steps) => {
      const world = await built();
      for (const step of steps) await world[step]();
      await world.hostGives();
      expect(await world.got()).toEqual([]);
    },
  );

  it("keeps no removal a guest takes back by saving the address again", async () => {
    const world = await built();
    for (const step of ["saves", "unsubscribes", "saves", "removes", "saves"] as const) {
      await world[step]();
    }
    expect(await world.got()).toEqual(ASK);
    await world.confirms();
    expect(await world.got()).toEqual(MAIL);
  });

  it("is named on its guest's seat only until they give another address", async () => {
    const { db, app, unsubscribes, saves } = await built();
    const cleo = guestId(db, "Cleo");
    await saves();
    await unsubscribes();
    expect(optOuts(db)).toMatchObject([{ guestId: cleo, reason: "unsubscribed" }]);
    const cookie = await answeringAs(app, db, "Cleo");
    expect(await jsonBody(await save(app, cookie, cleo, "new@example.test"))).toEqual({
      email: { address: "new@example.test", source: "guest" },
    });
    expect(optOuts(db)).toMatchObject([{ guestId: null, reason: "unsubscribed" }]);
    expect(await jsonBody(await remove(app, cookie, cleo))).toEqual({ email: null });
    const session = await call(app, "GET", "/api/claim/session?slug=cire-wedding", cookie);
    const { member } = (await session.json()) as { member: unknown };
    expect(member).toEqual({ guestId: cleo });
  });

  it("stays named on its guest's seat when they remove it just after the unsubscribe took it", async () => {
    const { db, unsubscribes, saves } = await built();
    const cleo = guestId(db, "Cleo");
    await saves();
    await unsubscribes();
    const seat = { guestId: cleo, weddingId: BOOTSTRAP_WEDDING_ID, email: ADDRESS };
    await Effect.runPromise(
      guestEmailService
        .removeOwn({ ...seat, rsvpClosed: false })
        .pipe(Effect.provideService(DbService, db)),
    );
    expect(optOuts(db)).toMatchObject([{ guestId: cleo, reason: "unsubscribed" }]);
  });

  it("can be given again after the RSVP deadline by the guest it was taken from, and no other address can", async () => {
    const { db, app, unsubscribes, saves, got } = await built();
    const cleo = guestId(db, "Cleo");
    await saves();
    await unsubscribes();
    setDeadline(db, "2020-01-01");
    const cookie = await answeringAs(app, db, "Cleo");
    expect((await save(app, cookie, cleo, "new@example.test")).status).toBe(403);
    const ada = await answeringAs(app, db, "Ada", TESTFAMILY);
    expect((await save(app, ada, guestId(db, "Ada"))).status).toBe(403);
    for (let i = 0; i < 2; i += 1) {
      expect(await jsonBody(await save(app, cookie, cleo))).toMatchObject({
        delivery: "unsubscribed",
      });
    }
    expect(await got()).toEqual(ASK);
  });

  it("can be asked for again after the deadline by a guest a host gave it back to", async () => {
    const { db, app, unsubscribes, saves, hostGives } = await built();
    await saves();
    await unsubscribes();
    await hostGives("Bo");
    setDeadline(db, "2020-01-01");
    const bo = guestId(db, "Bo");
    const cookie = await answeringAs(app, db, "Bo");
    expect((await save(app, cookie, bo)).status).toBe(200);
    expect((await save(app, cookie, bo, "new@example.test")).status).toBe(403);
  });
});

const accountStopped = (db: TestDb, guest: string, emailHash: string) =>
  db
    .insert(emailSuppressions)
    .values({
      id: `sup_${emailHash}`,
      weddingId: BOOTSTRAP_WEDDING_ID,
      emailHash,
      guestId: guest,
      reason: "account_stopped",
      createdAt: Temporal.Instant.fromEpochMilliseconds(0),
    })
    .run();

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
    setSystemTime(Temporal.Instant.from("2030-06-15T23:59:00.000Z").epochMilliseconds);
    const cookie = await answeringAs(app, db, "Cleo");
    const cleo = guestId(db, "Cleo");
    setDeadline(db, "2030-06-15");
    expect((await save(app, cookie, cleo)).status).toBe(200);
    setSystemTime(Temporal.Instant.from("2030-06-16T00:00:01.000Z").epochMilliseconds);
    const late = await save(app, cookie, cleo, "cleo.late@example.test");
    expect(late.status).toBe(403);
    expect(emailRow(db, cleo)?.email).toBe(ADDRESS);
  });

  it("measures the deadline day in the wedding's time zone", async () => {
    const { db, app } = buildApp();
    setSystemTime(Temporal.Instant.from("2030-06-15T13:59:00.000Z").epochMilliseconds);
    const cookie = await answeringAs(app, db, "Cleo");
    const cleo = guestId(db, "Cleo");
    setDeadline(db, "2030-06-15", "Australia/Sydney");
    expect((await save(app, cookie, cleo)).status).toBe(200);
    setSystemTime(Temporal.Instant.from("2030-06-15T14:00:01.000Z").epochMilliseconds);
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

  it("takes back an address a linked account's emails stopped at the seat, as its own", async () => {
    const { db, app } = buildApp();
    const cookie = await answeringAs(app, db, "Cleo");
    const cleo = guestId(db, "Cleo");
    const hash = seatStopKey(await hashGuestEmail(BOOTSTRAP_WEDDING_ID, ADDRESS));
    accountStopped(db, cleo, hash);
    setDeadline(db, "2020-01-01");
    expect((await save(app, cookie, cleo)).status).toBe(200);
    expect(emailRow(db, cleo)?.email).toBe(ADDRESS);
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
        emailConsentAt: Temporal.Instant.fromEpochMilliseconds(0),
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
    expect(row.consentAt?.epochMilliseconds).toBeGreaterThan(0);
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
        hash: addressKey(await hashGuestEmail(BOOTSTRAP_WEDDING_ID, ADDRESS)),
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
        hash: addressKey(await hashGuestEmail(BOOTSTRAP_WEDDING_ID, ADDRESS)),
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

    const began = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000) * 1000;
    const res = await remove(app, cookie, cleo);
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ email: null });
    expect(emailRow(db, cleo)).toEqual(NOTHING_STORED);
    const hash = addressKey(await hashGuestEmail(BOOTSTRAP_WEDDING_ID, ADDRESS));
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

    expectStoppedSince(db, began);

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
        hash: addressKey(await hashGuestEmail(BOOTSTRAP_WEDDING_ID, ADDRESS)),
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
        emailConsentAt: Temporal.Now.instant(),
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
      hash: addressKey(await hashGuestEmail(BOOTSTRAP_WEDDING_ID, "changed@example.test")),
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
        hash: addressKey(await hashGuestEmail(BOOTSTRAP_WEDDING_ID, ADDRESS)),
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
    expect(
      db
        .select()
        .from(emailSuppressions)
        .all()
        .filter((r) => r.reason === "guest_removed_own"),
    ).toHaveLength(MAX_OPT_OUTS_PER_SEAT);
  });

  it("counts no stop of a linked account's address, made from another seat's email, toward the linked seat's cap", async () => {
    const { db, app } = buildApp();
    const cookie = await answeringAs(app, db, "Cleo");
    const cleo = guestId(db, "Cleo");
    for (let i = 0; i < MAX_OPT_OUTS_PER_SEAT - 1; i += 1) {
      expect((await save(app, cookie, cleo, `cleo${i}@example.test`)).status).toBe(200);
      expect((await remove(app, cookie, cleo)).status).toBe(200);
    }
    expect((await save(app, cookie, cleo, "cleo.own@example.test")).status).toBe(200);
    const GUESS = "guess@example.test";
    insertGuestAccountLink(db, {
      guestId: cleo,
      osnAccountId: "acc_cleo",
      osnProfileId: "usr_cleo",
      accountEmail: GUESS,
    });
    const bo = guestId(db, "Bo");
    const emailHash = await hashGuestEmail(BOOTSTRAP_WEDDING_ID, GUESS);
    db.update(guests)
      .set({
        email: GUESS,
        emailHash,
        emailSource: "guest",
        emailConsentAt: Temporal.Instant.fromEpochMilliseconds(0),
      })
      .where(eq(guests.id, bo))
      .run();
    await Effect.runPromise(
      guestCommsService
        .unsubscribe({
          weddingId: BOOTSTRAP_WEDDING_ID,
          guestId: bo,
          emailHash,
          osnAccountId: null,
          sentAt: Temporal.Instant.fromEpochMilliseconds(0),
        })
        .pipe(Effect.provideService(DbService, db)),
    );
    expect((await save(app, cookie, cleo, "one-more@example.test")).status).toBe(200);
  });

  it("counts no row kept for a stopped link toward its seat's cap", async () => {
    const { db, app } = buildApp();
    const cookie = await answeringAs(app, db, "Cleo");
    const cleo = guestId(db, "Cleo");
    for (let i = 0; i < MAX_OPT_OUTS_PER_SEAT - 2; i += 1) {
      expect((await save(app, cookie, cleo, `cleo${i}@example.test`)).status).toBe(200);
      expect((await remove(app, cookie, cleo)).status).toBe(200);
    }
    expect((await save(app, cookie, cleo, "cleo.own@example.test")).status).toBe(200);
    const ACCOUNT = "cleo.account@example.test";
    insertGuestAccountLink(db, {
      guestId: cleo,
      osnAccountId: "acc_cleo",
      osnProfileId: "usr_cleo",
      accountEmail: ACCOUNT,
    });
    await Effect.runPromise(
      guestCommsService
        .unsubscribe({
          weddingId: BOOTSTRAP_WEDDING_ID,
          guestId: cleo,
          emailHash: await hashGuestEmail(BOOTSTRAP_WEDDING_ID, ACCOUNT),
          osnAccountId: "acc_cleo",
          sentAt: Temporal.Instant.fromEpochMilliseconds(0),
        })
        .pipe(Effect.provideService(DbService, db)),
    );
    expect((await save(app, cookie, cleo, "one-more@example.test")).status).toBe(200);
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
    expect(hashes).not.toContain(
      addressKey(await hashGuestEmail(BOOTSTRAP_WEDDING_ID, "cleo3@example.test")),
    );
  });
});

describe("guest email routes — a guest's correction of a hosts' address", () => {
  it("records the hosts' address it replaces as the seat's opt-out", async () => {
    const { db, app } = buildApp();
    const cleo = guestId(db, "Cleo");
    await hostsAdded(db, cleo, "typo@example.test");
    const cookie = await answeringAs(app, db, "Cleo");

    const began = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000) * 1000;
    expect((await save(app, cookie, cleo)).status).toBe(200);
    expect(emailRow(db, cleo)?.email).toBe(ADDRESS);
    expect(optOuts(db)).toEqual([
      {
        hash: addressKey(await hashGuestEmail(BOOTSTRAP_WEDDING_ID, "typo@example.test")),
        guestId: cleo,
        reason: "guest_corrected",
      },
    ]);
    expectStoppedSince(db, began);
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
  it("is the SHA-256 hex of the wedding id and the address, then that of the wedding id and its mailbox after a separator no address holds", async () => {
    const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
    expect(await hashGuestEmail("wed_1", "a.da+1@gmail.com")).toBe(
      sha256("wed_1:a.da+1@gmail.com") + sha256("wed_1:mailbox;ada@gmail.com"),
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

describe("guest email writes against a seat that moved after it was read", () => {
  const changed = (action: "set" | "cleared") =>
    counterValue(CIRE_METRICS.guestEmailChanged, { by: "guest", action });

  it("answers a save as for a seat it cannot find when the seat is removed first", async () => {
    const { db, app } = buildApp();
    const cookie = await answeringAs(app, db, "Cleo");
    const cleo = guestId(db, "Cleo");
    const set = await changed("set");
    const emailHash = await hashGuestEmail(BOOTSTRAP_WEDDING_ID, ADDRESS);
    db.insert(emailSuppressions)
      .values({
        id: "sup_cleo",
        weddingId: BOOTSTRAP_WEDDING_ID,
        emailHash: addressKey(emailHash),
        guestId: cleo,
        reason: "guest_removed",
        createdAt: Temporal.Instant.fromEpochMilliseconds(0),
      })
      .run();
    db.insert(emailConfirmationAsks)
      .values({
        weddingId: BOOTSTRAP_WEDDING_ID,
        mailboxHash: mailboxKey(emailHash),
        requests: 2,
      })
      .run();
    beforeStatement(db, /^update "guests"/i, () => {
      db.delete(guests).where(eq(guests.id, cleo)).run();
    });

    const res = await save(app, cookie, cleo);

    expect(res.status).toBe(409);
    expect(await jsonBody(res)).toEqual({ error: "member_required" });
    expect(await changed("set")).toBe(set);
    expect(
      db
        .select()
        .from(emailSuppressions)
        .all()
        .map(({ id }) => id),
    ).toEqual(["sup_cleo"]);
    expect(
      db
        .select()
        .from(emailConfirmationAsks)
        .all()
        .map(({ requests }) => requests),
    ).toEqual([2]);
  });

  it("answers a removal as for a seat it cannot find when the seat is removed first", async () => {
    const { db, app } = buildApp();
    const cookie = await answeringAs(app, db, "Cleo");
    const cleo = guestId(db, "Cleo");
    expect((await save(app, cookie, cleo)).status).toBe(200);
    const cleared = await changed("cleared");
    beforeStatement(db, /^update "guests"/i, () => {
      db.delete(guests).where(eq(guests.id, cleo)).run();
    });

    const res = await remove(app, cookie, cleo);

    expect(res.status).toBe(409);
    expect(await jsonBody(res)).toEqual({ error: "member_required" });
    expect(await changed("cleared")).toBe(cleared);
  });

  it("answers a removal another device made first, and does not count it again", async () => {
    const { db, app } = buildApp();
    const cookie = await answeringAs(app, db, "Cleo");
    const cleo = guestId(db, "Cleo");
    expect((await save(app, cookie, cleo)).status).toBe(200);
    const cleared = await changed("cleared");
    beforeStatement(db, /^update "guests"/i, () => {
      db.update(guests)
        .set({
          email: null,
          emailHash: null,
          emailSource: null,
          emailConsentAt: null,
          emailConsentVersion: null,
        })
        .where(eq(guests.id, cleo))
        .run();
    });

    const res = await remove(app, cookie, cleo);

    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ email: null });
    expect(emailRow(db, cleo)).toEqual(NOTHING_STORED);
    expect(await changed("cleared")).toBe(cleared);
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

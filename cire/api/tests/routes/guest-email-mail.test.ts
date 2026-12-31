import { describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  emailSuppressions,
  guestCommsLog,
  guestMailWaiting,
  guests,
  ownerNoticeBudget,
  weddings,
} from "@cire/db";
import { GUEST_EMAIL_CONSENT } from "@cire/guest-email";
import { memoryDeletionRecordStore } from "@shared/db-utils/deletion-records";
import { memoryDeletionRecordBucket, SWEEP_STOP_KEY } from "@shared/db-utils/deletion-replay";
import { EmailError, type EmailService } from "@shared/email";
import { createStaticFlags } from "@shared/feature-flags";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import type { Layer } from "effect";

import { type AppOptions, createApp } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { parseSessionToken } from "../../src/lib/cookie";
import { setExecutionCtx } from "../../src/lib/execution-ctx";
import { guestLinkKeysFor, mailboxTag } from "../../src/lib/guest-comms-links";
import { hashGuestEmail, mailboxKey } from "../../src/services/email-suppression";
import { beforeStatement, failStatements } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { fakeKeyedEmail, type KeyedAnswer, unkeyedEmail } from "../test-helpers/fake-keyed-email";
import { insertGuestAccountLink } from "../test-helpers/guest-account-link";
import { sentTo } from "../test-helpers/guest-mail";

const SAMPLETON = "TESTTWO-OAK-BB22";
const SECRET = "guest-link-secret-for-tests-0123456789";
const PATH = "/api/claim/member/email";
const ADA = "ada@example.test";
const BO = "bo@example.test";

function buildApp(emailLayer: Layer.Layer<EmailService> | undefined, over: AppOptions = {}) {
  const db = createDb(":memory:");
  seedDb(db);
  const limiter = () => createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 });
  const app = createApp(db, {
    deletionRecords: memoryDeletionRecordStore(),
    claimLimiter: limiter(),
    claimSessionLimiter: limiter(),
    flags: createStaticFlags({ "cire.account-linking": false }),
    guestLinkSecret: SECRET,
    apiOrigin: "https://api.example.test",
    webOrigin: "http://localhost:4321",
    emailLayer,
    ...over,
  });
  return { db, app };
}

type World = ReturnType<typeof buildApp>;

function call({ app }: World, method: string, path: string, cookie: string, body: unknown) {
  const request = new Request(`http://localhost${path}`, {
    method,
    headers: {
      "cf-connecting-ip": "203.0.113.9",
      Origin: "http://localhost:4321",
      Cookie: cookie,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  return { request, answer: () => app.fetch(request) };
}

const guestId = (db: TestDb, firstName: string): string =>
  db.select({ id: guests.id }).from(guests).where(eq(guests.firstName, firstName)).get()!.id;

async function answeringAs(world: World, firstName: string): Promise<string> {
  const claimed = await call(world, "POST", "/api/claim", "", { publicId: SAMPLETON }).answer();
  const cookie = `cire_session=${parseSessionToken(claimed.headers.get("Set-Cookie"), false)}`;
  const chosen = await call(world, "POST", "/api/claim/member", cookie, {
    guestId: guestId(world.db, firstName),
  }).answer();
  expect(chosen.status).toBe(200);
  return cookie;
}

const saving = (world: World, cookie: string, firstName: string, email: string) =>
  call(world, "PUT", PATH, cookie, {
    memberGuestId: guestId(world.db, firstName),
    email,
    consentVersion: GUEST_EMAIL_CONSENT.version,
  });

async function save(world: World, cookie: string, email: string, firstName = "Cleo") {
  const res = await saving(world, cookie, firstName, email).answer();
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const storedEmail = (db: TestDb, firstName = "Cleo") =>
  db.select({ email: guests.email }).from(guests).where(eq(guests.firstName, firstName)).get()!
    .email;

const own = (address: string) => ({ address, source: "guest" });

describe("saving an address: the email that follows", () => {
  it("R1 answers before the email goes, and keeps the Worker running until it has", async () => {
    let release: (answer: KeyedAnswer) => void = () => {};
    const held = new Promise<KeyedAnswer>((resolve) => {
      release = resolve;
    });
    let asked: () => void = () => {};
    const reached = new Promise<void>((resolve) => {
      asked = resolve;
    });
    const { calls, layer } = fakeKeyedEmail(() => {
      asked();
      return held;
    });
    const world = buildApp(layer);
    const cookie = await answeringAs(world, "Cleo");
    const { request, answer } = saving(world, cookie, "Cleo", ADA);
    const kept: Promise<unknown>[] = [];
    setExecutionCtx(request, { waitUntil: (work: Promise<unknown>) => void kept.push(work) });

    const res = await answer();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ email: own(ADA), emailComing: true });
    await reached;
    expect(calls).toHaveLength(1);

    await new Promise((resolve) => setImmediate(resolve));
    expect(kept.map((work) => Bun.peek.status(work))).toContain("pending");
    release({ accepted: 1, refused: 0, refusedIndexes: [] });
    await Promise.all(kept);
    expect(world.db.select({ result: guestCommsLog.result }).from(guestCommsLog).all()).toEqual([
      { result: "sent" },
    ]);
  });

  it.each<[string, KeyedAnswer]>([
    ["refuses it", new EmailError({ reason: "dispatch_failed", status: 401 })],
    ["is over its limit", new EmailError({ reason: "rate_limited", status: 429 })],
    ["breaks", "die"],
  ])("R2 the save stands, with its answer, when the provider %s", async (_, answer) => {
    const world = buildApp(fakeKeyedEmail(() => answer).layer);
    const cookie = await answeringAs(world, "Cleo");
    expect(await save(world, cookie, ADA)).toEqual({
      status: 200,
      body: { email: own(ADA), emailComing: true },
    });
    expect(storedEmail(world.db)).toBe(ADA);
  });

  it("R2b the save stands while a restore holds every send, and when the log cannot be written", async () => {
    const bucket = memoryDeletionRecordBucket();
    await bucket.put(SWEEP_STOP_KEY, "restore");
    const paused = fakeKeyedEmail();
    const stopped = buildApp(paused.layer, { deletionRecordBucket: bucket });
    const cookie = await answeringAs(stopped, "Cleo");
    expect((await save(stopped, cookie, ADA)).status).toBe(200);
    expect(paused.calls).toEqual([]);

    const broken = fakeKeyedEmail();
    const world = buildApp(broken.layer);
    const session = await answeringAs(world, "Cleo");
    failStatements(world.db, (sql) => /^insert into "guest_comms_log"/i.test(sql));
    const logs = await captureLogs(async () => {
      expect((await save(world, session, ADA)).status).toBe(200);
    });
    expect(storedEmail(world.db)).toBe(ADA);
    expect(broken.calls).toEqual([]);
    expect(logs).not.toContain(ADA);
  });

  it.each<[string, () => World]>([
    ["no transport", () => buildApp(unkeyedEmail().layer)],
    ["no link secret", () => buildApp(fakeKeyedEmail().layer, { guestLinkSecret: null })],
    ["no API origin", () => buildApp(fakeKeyedEmail().layer, { apiOrigin: undefined })],
  ])("R3 with %s: saves, promises nothing, and counts and logs nothing", async (_, build) => {
    const world = build();
    const cookie = await answeringAs(world, "Cleo");
    expect(await save(world, cookie, ADA)).toEqual({ status: 200, body: { email: own(ADA) } });
    expect(world.db.select().from(guestCommsLog).all()).toEqual([]);
    expect(world.db.select().from(ownerNoticeBudget).all()).toEqual([]);
    expect(world.db.select().from(guestMailWaiting).all()).toEqual([]);
  });

  it("R4 answers the same whatever other weddings, other households or a linked account did", async () => {
    const today = Temporal.Now.plainDateISO("UTC").toString();
    const tag = await mailboxTag((await guestLinkKeysFor(SECRET)!()).mailbox, ADA);
    const hash = await hashGuestEmail(BOOTSTRAP_WEDDING_ID, ADA);
    const answerAfter = async (prepare: (db: TestDb) => void) => {
      const { calls, layer } = fakeKeyedEmail();
      const world = buildApp(layer);
      prepare(world.db);
      const cookie = await answeringAs(world, "Cleo");
      return { answer: await save(world, cookie, ADA), mailed: sentTo(calls).length };
    };
    const plain = await answerAfter(() => {});
    expect(plain).toEqual({
      answer: { status: 200, body: { email: own(ADA), emailComing: true } },
      mailed: 1,
    });
    const atItsLimit = await answerAfter((db) => {
      db.insert(ownerNoticeBudget)
        .values({ key: `guest-mail-to:${tag}`, day: today, sent: 5 })
        .run();
    });
    const stoppedElsewhere = await answerAfter((db) => {
      db.insert(emailSuppressions)
        .values({
          id: "elsewhere",
          weddingId: BOOTSTRAP_WEDDING_ID,
          emailHash: mailboxKey(hash),
          guestId: null,
          reason: "unsubscribed",
          createdAt: Temporal.Instant.fromEpochMilliseconds(0),
        })
        .run();
    });
    expect(atItsLimit).toEqual({ answer: plain.answer, mailed: 0 });
    expect(stoppedElsewhere.answer).toEqual(plain.answer);

    const linked = async (mailStoppedAt: Temporal.Instant | null) =>
      answerAfter((db) => {
        insertGuestAccountLink(db, {
          guestId: guestId(db, "Cleo"),
          osnAccountId: "acc_cleo",
          osnProfileId: "usr_cleo",
          accountEmail: mailStoppedAt === null ? "cleo.account@example.test" : null,
          mailStoppedAt,
        });
      });
    const toAccount = { status: 200, body: { email: own(ADA), delivery: "account" } };
    expect(await linked(null)).toEqual({ answer: toAccount, mailed: 1 });
    expect(await linked(Temporal.Now.instant())).toEqual({ answer: toAccount, mailed: 0 });
  });

  it("R5 stores a household's 11th save of a day without an email or a promise of one, whoever makes it", async () => {
    const { calls, layer } = fakeKeyedEmail((n) =>
      n < 3
        ? { accepted: 0, refused: 1, refusedIndexes: [0] }
        : { accepted: 1, refused: 0, refusedIndexes: [] },
    );
    const world = buildApp(layer);
    const cleo = await answeringAs(world, "Cleo");
    for (let n = 0; n < 9; n += 1) {
      expect((await save(world, cleo, `a${n}@example.test`)).body.emailComing).toBe(true);
    }
    const other = world.db
      .select({ firstName: guests.firstName, familyId: guests.familyId })
      .from(guests)
      .all()
      .find((g, _, all) => {
        const home = all.find((x) => x.firstName === "Cleo")!.familyId;
        return g.familyId === home && g.firstName !== "Cleo";
      })!.firstName;
    const housemate = await answeringAs(world, other);
    expect((await save(world, housemate, "b@example.test", other)).body.emailComing).toBe(true);
    expect(calls).toHaveLength(10);
    const last = await save(world, cleo, ADA);
    expect(last).toEqual({ status: 200, body: { email: own(ADA) } });
    expect(storedEmail(world.db)).toBe(ADA);
    expect(calls).toHaveLength(10);
  });

  it("R5b mails one address twice a day for one household, and starts again on a new day", async () => {
    const { calls, layer } = fakeKeyedEmail();
    const world = buildApp(layer);
    const cookie = await answeringAs(world, "Cleo");
    const coming = [];
    for (let n = 0; n < 3; n += 1) coming.push((await save(world, cookie, ADA)).body.emailComing);
    expect(coming).toEqual([true, true, undefined]);
    expect(calls).toHaveLength(2);
    world.db.update(ownerNoticeBudget).set({ day: "2020-01-01" }).run();
    expect((await save(world, cookie, ADA)).body.emailComing).toBe(true);
    expect(calls).toHaveLength(3);
  });

  it("R6 mails a corrected address at once, after the mistyped one", async () => {
    const { calls, layer } = fakeKeyedEmail();
    const world = buildApp(layer);
    const cookie = await answeringAs(world, "Cleo");
    await save(world, cookie, "ada@exmaple.test");
    expect((await save(world, cookie, ADA)).body.emailComing).toBe(true);
    expect(sentTo(calls)).toEqual(["ada@exmaple.test", ADA]);
  });

  it("R7 the email names the wedding and links its page, and holds no code, household or guest", async () => {
    const { calls, layer } = fakeKeyedEmail();
    const world = buildApp(layer);
    world.db
      .update(weddings)
      .set({ slug: "ama-jonah-4f8a1c", displayName: "Ama & Jonah" })
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
      .run();
    const cookie = await answeringAs(world, "Cleo");
    await save(world, cookie, ADA);
    const [input] = calls[0]!.inputs;
    expect(input).toMatchObject({
      template: "guest-address-saved",
      to: ADA,
      data: { invitationUrl: "http://localhost:4321/cire/invite?slug=ama-jonah-4f8a1c" },
    });
    const said = JSON.stringify(input);
    for (const secret of [SAMPLETON, "Sampleton", "Cleo", guestId(world.db, "Cleo")]) {
      expect(said).not.toContain(secret);
    }
  });

  it("R7b leaves out a page link whose slug spells a long number", async () => {
    const { calls, layer } = fakeKeyedEmail();
    const world = buildApp(layer);
    world.db
      .update(weddings)
      .set({ slug: "ring-020-7946-0958" })
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
      .run();
    const cookie = await answeringAs(world, "Cleo");
    await save(world, cookie, ADA);
    expect(calls[0]!.inputs[0]!.data).toMatchObject({ invitationUrl: null });
  });

  it.each([
    ["Ama & Jonah", "ama-jonah-482913", true],
    ["Ama & Jonah 2027", "ama-jonah-2027-48a913", true],
    ["Zoë & José 💍", "zoe-jose-0c41de", true],
    ["Priya & Sam", "ama-jonah-4f8a1c", false],
    ["Ring 020 7946 0958", "ring-020-7946-0958-4f8a1c", false],
    ["Ama & Jonah", "ama-jonah", false],
    ["Ama & Jonah", "ama-jonah-020-794609", false],
  ])("R7c a wedding named %s links its page at %s: %p", async (displayName, slug, linked) => {
    const { calls, layer } = fakeKeyedEmail();
    const world = buildApp(layer);
    world.db
      .update(weddings)
      .set({ slug, displayName })
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
      .run();
    const cookie = await answeringAs(world, "Cleo");
    await save(world, cookie, ADA);
    expect(calls[0]!.inputs[0]!.data).toMatchObject({
      invitationUrl: linked ? `http://localhost:4321/cire/invite?slug=${slug}` : null,
    });
  });

  it("R8 a refused save mails nothing", async () => {
    const { calls, layer } = fakeKeyedEmail();
    const world = buildApp(layer);
    const cookie = await answeringAs(world, "Cleo");
    expect((await save(world, cookie, "not an address")).status).toBe(400);
    const res = await call(world, "PUT", PATH, cookie, {
      memberGuestId: guestId(world.db, "Cleo"),
      email: ADA,
      consentVersion: "an old one",
    }).answer();
    expect(res.status).not.toBe(200);
    expect(calls).toEqual([]);
    expect(storedEmail(world.db)).toBeNull();
  });

  it("R8b a save whose seat is removed first is refused, and leaves no email waiting", async () => {
    const { calls, layer } = fakeKeyedEmail();
    const world = buildApp(layer);
    const cookie = await answeringAs(world, "Cleo");
    const saved = saving(world, cookie, "Cleo", ADA);
    beforeStatement(world.db, /^update "guests"/i, () => {
      world.db.delete(guests).where(eq(guests.firstName, "Cleo")).run();
    });
    const res = await saved.answer();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "member_required" });
    expect(calls).toEqual([]);
    expect(world.db.select().from(guestMailWaiting).all()).toEqual([]);
  });

  it("R9 promises nothing for an address a housemate stopped, and mails nothing", async () => {
    const { calls, layer } = fakeKeyedEmail();
    const world = buildApp(layer);
    const id = guestId(world.db, "Bo");
    world.db
      .update(guests)
      .set({
        email: ADA,
        emailHash: await hashGuestEmail(BOOTSTRAP_WEDDING_ID, ADA),
        emailSource: "organiser_attested",
        emailConsentAt: Temporal.Now.instant(),
      })
      .where(eq(guests.id, id))
      .run();
    const housemate = await answeringAs(world, "Bo");
    const removed = await call(world, "DELETE", PATH, housemate, { memberGuestId: id }).answer();
    expect(removed.status).toBe(200);

    const cookie = await answeringAs(world, "Cleo");
    expect(await save(world, cookie, ADA)).toEqual({
      status: 200,
      body: { email: own(ADA), delivery: "stopped" },
    });
    expect(calls).toEqual([]);
  });

  it("Q12 mails no save on the sample wedding where the tier is deployed", async () => {
    const { calls, layer } = fakeKeyedEmail();
    const world = buildApp(layer, {
      deployed: true,
      deletionRecordBucket: memoryDeletionRecordBucket(),
    });
    const cookie = await answeringAs(world, "Cleo");
    expect(await save(world, cookie, BO)).toEqual({ status: 200, body: { email: own(BO) } });
    expect(calls).toEqual([]);
    expect(world.db.select().from(guestCommsLog).all()).toEqual([]);
    expect(world.db.select().from(guestMailWaiting).all()).toEqual([]);
  });
});

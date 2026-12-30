import { describe, expect, it } from "bun:test";

import {
  emailSuppressions,
  families,
  guestAccountLinks,
  guestCommsLog,
  guests,
  ownerNoticeBudget,
  weddings,
} from "@cire/db";
import {
  type DeletionRecordStore,
  memoryDeletionRecordStore,
  r2DeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import { LEGAL_ENTITY } from "@shared/legal";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { and, eq } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { deriveDigestStopKey, signDigestStopToken } from "../../src/lib/digest-stop";
import { setExecutionCtx } from "../../src/lib/execution-ctx";
import {
  deriveGuestLinkKeys,
  guestLinkKeysFor,
  sealGuestLink,
  type GuestLinkTarget,
} from "../../src/lib/guest-comms-links";
import { CIRE_METRICS } from "../../src/metrics";
import {
  hashGuestEmail,
  leaveSeatsStatement,
  linkStopKey,
  mailboxKey,
  seatStopKey,
  sha256Hex,
} from "../../src/services/email-suppression";
import { guestCommsService } from "../../src/services/guest-comms";
import { guestEmailService } from "../../src/services/guest-email";
import { beforeStatement, failStatements, TEST_CF_IP } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { fakeKeyedEmail } from "../test-helpers/fake-keyed-email";
import { insertGuestAccountLink } from "../test-helpers/guest-account-link";
import { counterValue } from "../test-helpers/metrics-harness";
import { suppressionKey } from "../test-helpers/suppression-key";
import { insertWedding } from "../test-helpers/wedding";

const SECRET = "guest-link-secret-for-tests-0123456789";
const W = "wed_links";
const NOW = Temporal.Instant.from("2026-12-15T10:00:00Z");
const ADDRESS = "ada@example.test";
const ACCOUNT_ADDRESS = "account@example.test";
const HOUR_MS = 3_600_000;

async function build(
  options: {
    secret?: string | null;
    maxRequests?: number | "default";
    records?: DeletionRecordStore;
  } = {},
) {
  const db = createDb(":memory:");
  insertWedding(db, { id: W, slug: "links", displayName: "Ama & Jonah" });
  db.insert(families)
    .values({
      id: "fam_a",
      weddingId: W,
      publicId: "PUB-A",
      familyName: "A",
      createdAt: NOW,
      updatedAt: NOW,
    })
    .run();
  const hash = await hashGuestEmail(W, ADDRESS);
  for (const id of ["gst_x", "gst_y"]) {
    db.insert(guests)
      .values({
        id,
        familyId: "fam_a",
        firstName: id,
        email: ADDRESS,
        emailHash: hash,
        emailSource: "guest",
        createdAt: NOW,
        updatedAt: NOW,
      })
      .run();
  }
  const app = createApp(db, {
    allowedOrigins: ["https://cireweddings.test"],
    guestLinkSecret: options.secret === undefined ? SECRET : options.secret,
    ...(options.records === undefined ? {} : { deletionRecords: options.records }),
    ...(options.maxRequests === "default"
      ? {}
      : {
          guestCommsLinkLimiter: createRateLimiter({
            maxRequests: options.maxRequests ?? 1_000,
            windowMs: 60_000,
          }),
        }),
  });
  return { db, app, hash };
}

async function token(
  kind: "unsubscribe" | "confirm",
  target: Partial<GuestLinkTarget> = {},
  secret = SECRET,
): Promise<string> {
  const keys = await deriveGuestLinkKeys(secret);
  return sealGuestLink(keys[kind], {
    weddingId: W,
    guestId: "gst_x",
    emailHash: await hashGuestEmail(W, ADDRESS),
    osnAccountId: null,
    sentAt: NOW,
    ...target,
  });
}

const accountToken = async (
  kind: "unsubscribe" | "confirm",
  target: Partial<GuestLinkTarget> = {},
) =>
  token(kind, {
    emailHash: await hashGuestEmail(W, ACCOUNT_ADDRESS),
    osnAccountId: "acc_x",
    ...target,
  });

function call(
  app: App,
  method: "GET" | "POST",
  kind: "unsubscribe" | "confirm",
  t: string,
  ip = TEST_CF_IP,
): Promise<Response> {
  return Promise.resolve(
    app.fetch(
      new Request(`http://localhost/api/guest-comms/${kind}?t=${encodeURIComponent(t)}`, {
        method,
        headers: { "cf-connecting-ip": ip },
      }),
    ),
  );
}

type App = Awaited<ReturnType<typeof build>>["app"];

const counted = (link: "unsubscribe" | "confirm", outcome: string) =>
  counterValue(CIRE_METRICS.guestCommsLinks, { link, outcome });

const suppress = (
  db: TestDb,
  emailHash: string,
  reason: typeof emailSuppressions.$inferInsert.reason,
  guestId: string | null,
  { createdAt = NOW, weddingId = W } = {},
) =>
  db
    .insert(emailSuppressions)
    .values({
      id: crypto.randomUUID(),
      weddingId,
      emailHash: suppressionKey(reason, guestId)(emailHash),
      guestId,
      reason,
      createdAt: createdAt,
    })
    .run();

const suppressions = (db: TestDb) =>
  db
    .select({ guestId: emailSuppressions.guestId, reason: emailSuppressions.reason })
    .from(emailSuppressions)
    .all();

const addresses = (db: TestDb) =>
  Object.fromEntries(
    db
      .select({ id: guests.id, email: guests.email })
      .from(guests)
      .all()
      .map((r) => [r.id, r.email]),
  );

const addGuest = async (
  db: TestDb,
  guestId: string,
  weddingId: string,
  email: string | null = null,
) => {
  const familyId = `fam_${guestId}`;
  db.insert(families)
    .values({
      id: familyId,
      weddingId,
      publicId: `PUB-${guestId}`,
      familyName: guestId,
      createdAt: NOW,
      updatedAt: NOW,
    })
    .run();
  db.insert(guests)
    .values({
      id: guestId,
      familyId,
      firstName: guestId,
      email,
      emailHash: email === null ? null : await hashGuestEmail(weddingId, email),
      emailSource: email === null ? null : "guest",
      createdAt: NOW,
      updatedAt: NOW,
    })
    .run();
};

const saves = (db: TestDb, guestId: string, email: string) =>
  Effect.runPromise(
    guestEmailService
      .setOwn(
        { guestId, familyId: "fam", weddingId: W, email: null, rsvpClosed: false, optOuts: 0 },
        email,
      )
      .pipe(Effect.provideService(DbService, db)),
  );

const removes = (db: TestDb, guestId: string) =>
  Effect.runPromise(
    guestEmailService
      .removeOwn({ guestId, weddingId: W, email: "held", rsvpClosed: false })
      .pipe(Effect.provideService(DbService, db)),
  );

const hostGives = async (db: TestDb, guestId: string, email: string) =>
  db
    .update(guests)
    .set({
      email,
      emailHash: await hashGuestEmail(W, email),
      emailSource: "organiser_attested",
      emailConsentAt: Temporal.Now.instant(),
    })
    .where(eq(guests.id, guestId))
    .run();

const withBatchAfter = (db: TestDb, change: () => Promise<void>): TestDb =>
  Object.assign(Object.create(db) as TestDb, {
    batch: async (statements: readonly PromiseLike<unknown>[]) => {
      await change();
      const answers: unknown[] = [];
      for (const statement of statements) answers.push(await statement);
      return answers;
    },
  });

const inputsOf = ({ calls }: Awaited<ReturnType<typeof sendOnce>>) =>
  calls.flatMap((c) =>
    c.inputs.map((i) => [i.to, (i.data as { confirmUrl: string }).confirmUrl !== KIND_URL]),
  );

const KIND_URL = "https://kind.example.test";

async function sendOnce(db: TestDb, now = NOW, households: readonly string[] | "all" = "all") {
  const { calls, layer } = fakeKeyedEmail();
  const result = await Effect.runPromise(
    guestCommsService
      .send(
        {
          weddingId: W,
          kind: "save_the_date",
          households,
          hostOsnProfileId: "usr_host",
          compose: () => ({
            template: "guest-address-confirmation",
            data: { confirmUrl: KIND_URL },
          }),
        },
        {
          links: {
            apiOrigin: "http://localhost",
            keys: guestLinkKeysFor(SECRET)!,
            privacyNoticeUrl: "https://invite.example.test/privacy",
          },
          now: now,
          restoreStop: { bucket: undefined, deployed: false },
        },
      )
      .pipe(Effect.provideService(DbService, db), Effect.provide(layer)),
  );
  return { calls, result };
}

const titleOf = (body: string) => /<title>(.*?)<\/title>/.exec(body)?.[1];
const PRIVACY_LINK = `<a href="mailto:${LEGAL_ENTITY.privacyEmail}">${LEGAL_ENTITY.privacyEmail}</a>`;

describe("guest comms links", () => {
  it("R1 GET shows a page and writes nothing, for either link", async () => {
    const { db, app } = await build();
    for (const kind of ["unsubscribe", "confirm"] as const) {
      const res = await call(app, "GET", kind, await token(kind));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("referrer-policy")).toBe("no-referrer");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
      expect(await res.text()).toContain('<form method="post">');
    }
    expect(suppressions(db)).toEqual([]);
    expect(addresses(db)).toEqual({ gst_x: ADDRESS, gst_y: ADDRESS });
  });

  it("R2 R3 R12 the link in a sent email unsubscribes in one POST with no Origin; only the mailbox's own confirmation starts the emails again", async () => {
    const { db, app } = await build();
    const before = await counted("unsubscribe", "done");
    const first = await sendOnce(db);
    const input = first.calls[0]!.inputs[0]!;
    const url = new URL((input.data as { unsubscribeUrl: string }).unsubscribeUrl);
    const post = (to: string | URL) =>
      app.fetch(new Request(to, { method: "POST", headers: { "cf-connecting-ip": TEST_CF_IP } }));
    const res = await post(url);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("<h1>Emails stopped</h1>");
    expect(body).toContain("add the address again on your invitation, under “Wedding emails”");
    expect(body).toContain(
      "We will then ask you, by email, to confirm that you want these emails.",
    );
    expect((await counted("unsubscribe", "done")) - before).toBe(1);
    expect(addresses(db)).toEqual({ gst_x: null, gst_y: null });
    expect(suppressions(db)).toEqual([
      { guestId: "gst_x", reason: "unsubscribed" },
      { guestId: "gst_y", reason: "unsubscribed" },
    ]);
    const later = (hours: number) =>
      Temporal.Instant.fromEpochMilliseconds(
        Temporal.Now.instant().epochMilliseconds + hours * HOUR_MS,
      );
    expect((await sendOnce(db, later(1))).calls).toEqual([]);

    await saves(db, "gst_x", ADDRESS);
    const asked = await sendOnce(db, later(1));
    expect(inputsOf(asked)).toEqual([[ADDRESS, true]]);
    const confirm = await post(
      (asked.calls[0]!.inputs[0]!.data as { confirmUrl: string }).confirmUrl,
    );
    expect(await confirm.text()).toContain("<h1>Thank you</h1>");
    expect(suppressions(db)).toEqual([]);
    expect(inputsOf(await sendOnce(db, later(2)))).toEqual([[ADDRESS, false]]);
  });

  it("R4 refuses a changed token, the other link's token and a digest token, and writes nothing", async () => {
    const { db, app } = await build();
    const good = await token("unsubscribe");
    const changed = `${good.slice(0, -2)}${good.endsWith("AA") ? "BB" : "AA"}`;
    const digest = await signDigestStopToken(await deriveDigestStopKey(SECRET), {
      weddingId: W,
      osnProfileId: "usr_x",
      seatId: "whost_x",
      generation: 0,
    });
    const before = await counted("unsubscribe", "invalid");
    for (const [kind, t] of [
      ["unsubscribe", changed],
      ["unsubscribe", await token("confirm")],
      ["confirm", await token("unsubscribe")],
      ["unsubscribe", digest],
      ["confirm", await token("confirm", {}, `${SECRET}-other`)],
      ["unsubscribe", ""],
    ] as const) {
      const res = await call(app, "POST", kind, t);
      expect(res.status).toBe(400);
      const body = await res.text();
      expect(body.includes("remove your email address on your invitation")).toBe(
        kind === "unsubscribe",
      );
      expect(body.includes("unlink it there as well")).toBe(kind === "unsubscribe");
      expect(body.includes("press “Confirm my email” again")).toBe(kind === "confirm");
    }
    expect((await counted("unsubscribe", "invalid")) - before).toBe(4);
    expect(suppressions(db)).toEqual([]);
  });

  it("R4b GET shows each link's own question, and the not-recognised page for a bad or missing token", async () => {
    const { db, app } = await build();
    const unsubscribe = await call(app, "GET", "unsubscribe", await token("unsubscribe"));
    const stop = await unsubscribe.text();
    expect(stop).toContain("<h1>Stop emails about this wedding?</h1>");
    expect(stop).toContain("We take this address off this wedding’s guest list");
    expect(titleOf(stop)).toBe("Stop emails about this wedding");
    const ofAccount = await (
      await call(app, "GET", "unsubscribe", await accountToken("unsubscribe"))
    ).text();
    expect(ofAccount).toContain("<h1>Stop emails about this wedding?</h1>");
    expect(ofAccount).toContain(
      "We delete the address we keep from your musubi account for this wedding, and you get no more of its emails.",
    );
    expect(ofAccount).not.toContain("guest list");
    expect(titleOf(ofAccount)).toBe("Stop emails about this wedding");
    const confirm = await call(app, "GET", "confirm", await token("confirm"));
    const ask = await confirm.text();
    expect(ask).toContain("<h1>Confirm your email?</h1>");
    expect(titleOf(ask)).toBe("Confirm your email");
    const accountAsk = await (
      await call(app, "GET", "confirm", await accountToken("confirm"))
    ).text();
    expect(accountAsk).toContain("<h1>Confirm your email?</h1>");
    const wrongLink = await call(app, "GET", "unsubscribe", await token("confirm"));
    for (const res of [
      wrongLink.clone(),
      await app.handle(
        new Request("http://localhost/api/guest-comms/confirm", {
          headers: { "cf-connecting-ip": TEST_CF_IP },
        }),
      ),
    ]) {
      expect(res.status).toBe(400);
      const body = await res.text();
      expect(body).toContain("<h1>This link is not recognised</h1>");
      expect(titleOf(body)).toBe("Link not recognised");
    }
    expect(await wrongLink.text()).toContain(PRIVACY_LINK);
    expect(suppressions(db)).toEqual([]);
  });

  it("R4f refuses a POST with no token", async () => {
    const { db, app } = await build();
    const res = await app.handle(
      new Request("http://localhost/api/guest-comms/unsubscribe", {
        method: "POST",
        headers: { "cf-connecting-ip": TEST_CF_IP },
      }),
    );
    expect(res.status).toBe(400);
    expect(suppressions(db)).toEqual([]);
  });

  it("R4d answers 500 with no done page when the write fails", async () => {
    const { db, app } = await build();
    const before = await counted("unsubscribe", "failed");
    const failing = failStatements(db, (q) => /email_suppressions/i.test(q) && /insert/i.test(q));
    const res = await call(app, "POST", "unsubscribe", await token("unsubscribe"));
    expect(failing.failed()).toBeGreaterThan(0);
    failing.restore();
    expect(res.status).toBe(500);
    const body = await res.text();
    expect(body).not.toContain("Emails stopped");
    expect(body).not.toContain("Nothing was changed");
    expect(titleOf(body)).toBe("Something went wrong");
    expect(body).toContain("We could not stop these emails just now.");
    expect(body).toContain("remove your email address on your invitation");
    expect((await counted("unsubscribe", "failed")) - before).toBe(1);
    expect(suppressions(db)).toEqual([]);
    expect(addresses(db)).toEqual({ gst_x: ADDRESS, gst_y: ADDRESS });
  });

  it("R4g says the confirming failed, and names no way to stop emails, when that write fails", async () => {
    const { db, app, hash } = await build();
    suppress(db, hash, "unsubscribed", null, {
      createdAt: Temporal.Instant.fromEpochMilliseconds(NOW.epochMilliseconds - HOUR_MS),
    });
    const failing = failStatements(db, (q) => /^delete from "email_suppressions"/i.test(q));
    const res = await call(app, "POST", "confirm", await token("confirm"));
    expect(failing.failed()).toBeGreaterThan(0);
    failing.restore();
    expect(res.status).toBe(500);
    const body = await res.text();
    expect(titleOf(body)).toBe("Something went wrong");
    expect(body).toContain("We could not confirm your email just now.");
    expect(body).not.toContain("remove your email address");
    expect(suppressions(db)).toHaveLength(1);
  });

  it("R4e acts on a POST whatever body the mail client sends", async () => {
    const { db, app } = await build();
    const res = await app.handle(
      new Request(
        `http://localhost/api/guest-comms/unsubscribe?t=${encodeURIComponent(await token("unsubscribe"))}`,
        {
          method: "POST",
          headers: { "cf-connecting-ip": TEST_CF_IP, "content-type": "application/json" },
          body: "List-Unsubscribe=One-Click",
        },
      ),
    );
    expect(res.status).toBe(200);
    expect(suppressions(db)).toHaveLength(2);
  });

  it("R5 answers 503 with no key, or one under 32 characters", async () => {
    const before = await counted("unsubscribe", "unavailable");
    for (const secret of [null, "x".repeat(31)]) {
      const { app } = await build({ secret });
      for (const method of ["GET", "POST"] as const) {
        expect((await call(app, method, "unsubscribe", await token("unsubscribe"))).status).toBe(
          503,
        );
      }
    }
    expect((await counted("unsubscribe", "unavailable")) - before).toBe(2);
  });

  it("R5b with no key, tells each link's reader what holds for them", async () => {
    const { app } = await build({ secret: null });
    const text = async (kind: "unsubscribe" | "confirm") =>
      (await call(app, "GET", kind, "any")).text();
    const unsubscribe = await text("unsubscribe");
    expect(titleOf(unsubscribe)).toBe("Not available");
    expect(unsubscribe).toContain("remove your email address on your invitation");
    const confirm = await text("confirm");
    expect(titleOf(confirm)).toBe("Not available");
    expect(confirm).toContain(
      "Until you confirm, we send no other wedding emails to this address.",
    );
    expect(confirm).not.toContain("remove your email address");
  });

  it("R6 limits each address, and answers with a page that says nothing changed", async () => {
    const { db, app } = await build({ maxRequests: 1 });
    const t = await token("unsubscribe");
    const shown = await call(app, "GET", "unsubscribe", t);
    expect(shown.status).toBe(200);
    for (const [method, kind] of [
      ["POST", "unsubscribe"],
      ["GET", "unsubscribe"],
      ["GET", "confirm"],
      ["POST", "confirm"],
    ] as const) {
      const res = await call(app, method, kind, t);
      expect(res.status).toBe(429);
      expect(res.headers.get("retry-after")).toBe("60");
      for (const header of ["content-type", "cache-control", "content-security-policy"]) {
        expect(res.headers.get(header)).toBe(shown.headers.get(header));
      }
      const body = await res.text();
      expect(body).toContain("<h1>Please wait a minute</h1>");
      expect(titleOf(body)).toBe("Too many tries");
      expect(body).toContain("Nothing was changed.");
    }
    expect(suppressions(db)).toEqual([]);
  });

  it("R6b limits each address to 30 a minute by default", async () => {
    const { app } = await build({ maxRequests: "default" });
    const t = await token("unsubscribe");
    for (let i = 0; i < 30; i += 1) {
      expect((await call(app, "GET", "unsubscribe", t, "203.0.113.77")).status).toBe(200);
    }
    expect((await call(app, "POST", "unsubscribe", t, "203.0.113.77")).status).toBe(429);
    expect((await call(app, "GET", "confirm", t, "203.0.113.78")).status).toBe(400);
  });

  it("R7 takes the address off every seat of the wedding that holds it, and off nobody else", async () => {
    const { db, app, hash } = await build();
    insertWedding(db, { id: "wed_other", slug: "other", displayName: "Other" });
    await addGuest(db, "gst_household", W, ADDRESS);
    await addGuest(db, "gst_another", W, "bo@example.test");
    await addGuest(db, "gst_elsewhere", "wed_other", ADDRESS);
    suppress(db, hash, "guest_removed_own", "gst_x");
    const t = await token("unsubscribe");
    for (let i = 0; i < 2; i += 1) {
      expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
      expect(suppressions(db)).toEqual([
        { guestId: "gst_x", reason: "guest_removed_own" },
        { guestId: "gst_x", reason: "unsubscribed" },
        { guestId: "gst_y", reason: "unsubscribed" },
        { guestId: "gst_household", reason: "unsubscribed" },
      ]);
    }
    expect(addresses(db)).toEqual({
      gst_x: null,
      gst_y: null,
      gst_household: null,
      gst_another: "bo@example.test",
      gst_elsewhere: ADDRESS,
    });
    expect(db.select().from(guests).where(eq(guests.id, "gst_y")).get()).toMatchObject({
      emailHash: null,
      emailSource: null,
      emailConsentAt: null,
      emailConsentVersion: null,
      emailAttestedByOsnProfileId: null,
    });
  });

  it.each([
    ["nobody holds it any more", null],
    ["its guest removed it", "guest_removed_own"],
  ] as const)("R8 stops the address for the wedding, once, though %s", async (_, removed) => {
    const { db, app, hash } = await build();
    if (removed !== null) suppress(db, hash, removed, "gst_x");
    db.delete(guests).run();
    const t = await token("unsubscribe");
    for (let i = 0; i < 2; i += 1) {
      expect(await (await call(app, "POST", "unsubscribe", t)).text()).toContain(
        "<h1>Emails stopped</h1>",
      );
    }
    expect(suppressions(db)).toEqual([
      ...(removed === null ? [] : [{ guestId: null, reason: removed }]),
      { guestId: null, reason: "unsubscribed" },
    ]);
  });

  it("R7b a repeat moves the stop's time on, so a confirmation asked for in between lifts nothing", async () => {
    for (const guestId of ["gst_x", null]) {
      const { db, app, hash } = await build();
      suppress(db, hash, "unsubscribed", guestId, {
        createdAt: Temporal.Instant.fromEpochMilliseconds(NOW.epochMilliseconds - HOUR_MS),
      });
      db.update(guests).set({ email: null, emailHash: null }).run();
      const between = await token("confirm");
      const before = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000) * 1000;
      expect((await call(app, "POST", "unsubscribe", await token("unsubscribe"))).status).toBe(200);
      const rows = db.select().from(emailSuppressions).all();
      expect(rows).toHaveLength(1);
      expect(rows[0]!.createdAt.epochMilliseconds).toBeGreaterThanOrEqual(before);
      const body = await (await call(app, "POST", "confirm", between)).text();
      expect(body).toContain("<h1>Emails to this address are still stopped</h1>");
      expect(suppressions(db)).toHaveLength(1);
    }
  });

  it("R9 a deleted wedding's link says nothing was there to change, and writes nothing", async () => {
    const { db, app } = await build();
    const links = [
      ["unsubscribe", await token("unsubscribe")],
      ["unsubscribe", await accountToken("unsubscribe")],
      ["confirm", await token("confirm")],
    ] as const;
    db.delete(weddings).where(eq(weddings.id, W)).run();
    for (const [link, t] of links) {
      const before = await counted(link, "nothing");
      const res = await call(app, "POST", link, t);
      expect(res.status).toBe(200);
      const body = await res.text();
      expect(body).toContain("<h1>This link no longer applies</h1>");
      expect(titleOf(body)).toBe("Link no longer applies");
      expect(body).toContain(
        link === "confirm"
          ? "This wedding is no longer on Cire, so there is nothing to confirm."
          : "This wedding is no longer on Cire, so there are no emails to stop.",
      );
      expect((await counted(link, "nothing")) - before).toBe(1);
    }
    expect(suppressions(db)).toEqual([]);
  });

  it("R10 confirming lifts that address's unsubscribe, at every seat it names, and no other stop", async () => {
    const { db, app, hash } = await build();
    const before = {
      createdAt: Temporal.Instant.fromEpochMilliseconds(NOW.epochMilliseconds - HOUR_MS),
    };
    const other = await hashGuestEmail(W, "bo@example.test");
    insertWedding(db, { id: "wed_other", slug: "other", displayName: "Other" });
    for (const guestId of ["gst_x", "gst_y", null]) {
      suppress(db, hash, "unsubscribed", guestId, before);
    }
    suppress(db, other, "unsubscribed", null, before);
    suppress(db, hash, "unsubscribed", null, { ...before, weddingId: "wed_other" });
    suppress(db, other, "guest_removed", "gst_y", before);
    const t = await token("confirm");
    for (let i = 0; i < 2; i += 1) {
      const body = await (await call(app, "POST", "confirm", t)).text();
      expect(body).toContain("<h1>Thank you</h1>");
      expect(body).toContain("the next time your hosts send some");
      expect(
        db
          .select({ weddingId: emailSuppressions.weddingId, reason: emailSuppressions.reason })
          .from(emailSuppressions)
          .all(),
      ).toEqual([
        { weddingId: W, reason: "unsubscribed" },
        { weddingId: "wed_other", reason: "unsubscribed" },
        { weddingId: W, reason: "guest_removed" },
      ]);
    }
  });

  it("R10d confirming lifts no row of the mailbox's key that is not an unsubscribe", async () => {
    const { db, app, hash } = await build();
    db.insert(emailSuppressions)
      .values({
        id: crypto.randomUUID(),
        weddingId: W,
        emailHash: mailboxKey(hash),
        guestId: null,
        reason: "guest_removed",
        createdAt: Temporal.Instant.fromEpochMilliseconds(NOW.epochMilliseconds - HOUR_MS),
      })
      .run();
    expect((await call(app, "POST", "confirm", await token("confirm"))).status).toBe(200);
    expect(suppressions(db)).toEqual([{ guestId: null, reason: "guest_removed" }]);
  });

  it.each([
    ["unsubscribed again since the email went", "unsubscribed", "gst_y", 1000, true],
    ["unsubscribed again in the second it went", "unsubscribed", null, 0, true],
    ["removed by its own guest", "guest_removed_own", "gst_x", 1000, true],
    ["removed by another guest, for their own seat", "guest_removed_own", "gst_y", 1000, false],
  ] as const)(
    "R10b a confirmation of an address %s promises mail only where none is stopped",
    async (_, reason, guestId, after, stopped) => {
      const { db, app, hash } = await build();
      suppress(db, hash, reason, guestId, {
        createdAt: Temporal.Instant.fromEpochMilliseconds(NOW.epochMilliseconds + after),
      });
      const res = await call(app, "POST", "confirm", await token("confirm"));
      expect(res.status).toBe(200);
      const body = await res.text();
      expect(body.includes("<h1>Emails to this address are still stopped</h1>")).toBe(stopped);
      expect(body.includes("add it again on your invitation, under “Wedding emails”")).toBe(
        stopped,
      );
      expect(body.includes("<h1>Thank you</h1>")).toBe(!stopped);
      expect(suppressions(db)).toEqual([{ guestId, reason }]);
    },
  );

  it("R10c confirming an account's address says nothing of the seat it is linked to", async () => {
    const answer = async (linked: boolean) => {
      const { db, app } = await build();
      const emailHash = await hashGuestEmail(W, ACCOUNT_ADDRESS);
      const before = {
        createdAt: Temporal.Instant.fromEpochMilliseconds(NOW.epochMilliseconds - HOUR_MS),
      };
      suppress(db, emailHash, "unsubscribed", null, before);
      if (linked) {
        suppress(db, emailHash, "guest_removed_own", "gst_x");
        insertGuestAccountLink(db, {
          guestId: "gst_x",
          osnAccountId: "acc_x",
          osnProfileId: "usr_x",
          accountEmail: null,
          mailStoppedAt: NOW,
        });
      }
      const body = await (await call(app, "POST", "confirm", await accountToken("confirm"))).text();
      expect(body).toContain("<h1>Thank you</h1>");
      return body;
    };
    expect(await answer(true)).toBe(await answer(false));
  });

  it("R11 no save, removal or delete lifts an unsubscribe, whichever seat makes it", async () => {
    const { db, app } = await build();
    const inAnHour = Temporal.Instant.fromEpochMilliseconds(
      Temporal.Now.instant().epochMilliseconds + HOUR_MS,
    );
    expect((await call(app, "POST", "unsubscribe", await token("unsubscribe"))).status).toBe(200);
    const y = { guestId: "gst_y", weddingId: W, email: ADDRESS, rsvpClosed: false, optOuts: 0 };
    await saves(db, "gst_y", ADDRESS);
    await Effect.runPromise(
      guestEmailService.removeOwn(y).pipe(Effect.provideService(DbService, db)),
    );
    await saves(db, "gst_y", ADDRESS);
    db.delete(guests).where(eq(guests.id, "gst_x")).run();
    await addGuest(db, "gst_again", W, ADDRESS);
    expect(inputsOf(await sendOnce(db, inAnHour))).toEqual([[ADDRESS, true]]);
  });

  const later = (hours: number) =>
    Temporal.Instant.fromEpochMilliseconds(
      Temporal.Now.instant().epochMilliseconds + hours * HOUR_MS,
    );
  const stops = (db: TestDb) =>
    Object.fromEntries(
      db
        .select({
          guestId: guestAccountLinks.guestId,
          email: guestAccountLinks.accountEmail,
          at: guestAccountLinks.mailStoppedAt,
        })
        .from(guestAccountLinks)
        .all()
        .map((r) => [r.guestId, [r.email, r.at] as const]),
    );

  it("K5 K9 an account's unsubscribe stops each of its links in the wedding, at the address it kept and each seat's own, and no other account's", async () => {
    const { db, app, hash } = await build();
    await hostGives(db, "gst_x", ADDRESS);
    insertWedding(db, { id: "wed_other", slug: "other", displayName: "Other" });
    await addGuest(db, "gst_second", W, "second@example.test");
    await addGuest(db, "gst_z", W, "zed@example.test");
    await addGuest(db, "gst_elsewhere", "wed_other", ADDRESS);
    const links: Record<string, string> = {};
    for (const [guestId, osnAccountId] of [
      ["gst_x", "acc_x"],
      ["gst_second", "acc_x"],
      ["gst_z", "acc_other"],
      ["gst_elsewhere", "acc_x"],
    ] as const) {
      links[guestId] = insertGuestAccountLink(db, {
        guestId,
        osnAccountId,
        osnProfileId: `usr_${guestId}`,
        accountEmail: osnAccountId === "acc_x" ? ACCOUNT_ADDRESS : "other@example.test",
      });
    }
    const t = await accountToken("unsubscribe");
    const res = await call(app, "POST", "unsubscribe", t);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("<h1>Emails stopped</h1>");
    expect(body).toContain("We have deleted the address we kept from your musubi account");
    expect(body).toContain("unlink your musubi account on your invitation, then link it again");
    expect(addresses(db)).toEqual({
      gst_x: ADDRESS,
      gst_y: ADDRESS,
      gst_second: "second@example.test",
      gst_z: "zed@example.test",
      gst_elsewhere: ADDRESS,
    });
    expect(
      db
        .select({
          guestId: emailSuppressions.guestId,
          emailHash: emailSuppressions.emailHash,
          reason: emailSuppressions.reason,
        })
        .from(emailSuppressions)
        .orderBy(emailSuppressions.guestId, emailSuppressions.id)
        .all()
        .map((r) => `${r.guestId} ${r.reason} ${r.emailHash}`)
        .toSorted(),
    ).toEqual(
      [
        `null account_stopped ${mailboxKey(await hashGuestEmail(W, ACCOUNT_ADDRESS))}`,
        `null account_stopped ${seatStopKey(hash)}`,
        `gst_second account_stopped ${seatStopKey(await hashGuestEmail(W, "second@example.test"))}`,
        `gst_x account_stopped ${seatStopKey(hash)}`,
        `gst_second account_stopped ${linkStopKey(links.gst_second!)}`,
        `gst_x account_stopped ${linkStopKey(links.gst_x!)}`,
      ].toSorted(),
    );
    const after = stops(db);
    expect(after).toMatchObject({
      gst_z: ["other@example.test", null],
      gst_elsewhere: [ACCOUNT_ADDRESS, null],
    });
    expect(after.gst_x).toEqual([null, expect.any(Temporal.Instant)]);
    expect(after.gst_second).toEqual(after.gst_x!);

    const first = Temporal.Instant.from("2026-01-01T00:00:00Z");
    db.update(guestAccountLinks)
      .set({ mailStoppedAt: first })
      .where(eq(guestAccountLinks.guestId, "gst_x"))
      .run();
    expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
    expect(stops(db).gst_x![1]!.epochMilliseconds).toBeGreaterThan(first.epochMilliseconds);
  });

  it("K9f an address's unsubscribe stops every link that keeps it, mails their seats nothing while linked, and tells the hosts nothing of them", async () => {
    const { db, app } = await build();
    await addGuest(db, "gst_second", W, "second@example.test");
    for (const [guestId, osnAccountId, accountEmail] of [
      ["gst_second", "acc_x", ADDRESS],
      ["gst_y", "acc_other", "other@example.test"],
    ] as const) {
      insertGuestAccountLink(db, {
        guestId,
        osnAccountId,
        osnProfileId: `usr_${guestId}`,
        accountEmail,
      });
    }
    expect((await call(app, "POST", "unsubscribe", await token("unsubscribe"))).status).toBe(200);
    expect(stops(db)).toEqual({
      gst_second: [null, expect.any(Temporal.Instant)],
      gst_y: ["other@example.test", null],
    });
    expect(addresses(db)).toEqual({
      gst_x: null,
      gst_y: null,
      gst_second: "second@example.test",
    });
    expect(suppressions(db)).toEqual([
      { guestId: "gst_x", reason: "unsubscribed" },
      { guestId: "gst_y", reason: "unsubscribed" },
    ]);
    const linked = await sendOnce(db, later(1));
    expect(inputsOf(linked)).toEqual([["other@example.test", false]]);
    expect(linked.result.outcomes.find((o) => o.guestId === "gst_second")).toMatchObject({
      result: "linked_account",
    });
    db.delete(guestAccountLinks).run();
    expect(inputsOf(await sendOnce(db, later(2)))).toEqual([["second@example.test", false]]);
  });

  it("K9y an address's unsubscribe stops the links that keep it when its batch runs, not when the read before it ran", async () => {
    const { db, app } = await build();
    for (const [guestId, accountEmail] of [
      ["gst_moves", ADDRESS],
      ["gst_takes", "takes@example.test"],
    ] as const) {
      await addGuest(db, guestId, W);
      insertGuestAccountLink(db, {
        guestId,
        osnAccountId: `acc_${guestId}`,
        osnProfileId: `usr_${guestId}`,
        accountEmail,
      });
    }
    const signsIn = (guestId: string, accountEmail: string) =>
      db
        .update(guestAccountLinks)
        .set({ accountEmail })
        .where(eq(guestAccountLinks.guestId, guestId))
        .run();
    beforeStatement(db, /^update "email_suppressions"/i, () => {
      signsIn("gst_moves", "moved@example.test");
      signsIn("gst_takes", ADDRESS);
    });
    expect((await call(app, "POST", "unsubscribe", await token("unsubscribe"))).status).toBe(200);
    expect(stops(db)).toEqual({
      gst_moves: ["moved@example.test", null],
      gst_takes: [null, expect.any(Temporal.Instant)],
    });
  });

  const ago = (minutes: number) =>
    Temporal.Instant.fromEpochMilliseconds(
      Temporal.Now.instant().epochMilliseconds - minutes * 60_000,
    );
  const gaveLongAgo = async (db: TestDb, guestId: string, address: string) => {
    await saves(db, guestId, address);
    db.update(guests).set({ emailConsentAt: NOW }).where(eq(guests.id, guestId)).run();
  };
  const ownStop = async (db: TestDb, guestId: string, address: string) => {
    await gaveLongAgo(db, guestId, address);
    insertGuestAccountLink(db, {
      guestId,
      osnAccountId: "acc_x",
      osnProfileId: "usr_x",
      accountEmail: ACCOUNT_ADDRESS,
    });
  };

  it("K9g an account's unsubscribe stops an address its guest typed at that seat alone, however often, and leaves another guest who has it their emails and their confirmation", async () => {
    const { db, app, hash } = await build();
    await ownStop(db, "gst_x", ADDRESS);
    const t = await accountToken("unsubscribe");
    expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
    expect(addresses(db)).toEqual({ gst_x: ADDRESS, gst_y: ADDRESS });
    const row = and(
      eq(emailSuppressions.emailHash, seatStopKey(hash)),
      eq(emailSuppressions.weddingId, W),
    );
    const ofAddress = () =>
      db
        .select({ guestId: emailSuppressions.guestId, reason: emailSuppressions.reason })
        .from(emailSuppressions)
        .where(row)
        .all();
    expect(ofAddress()).toEqual([{ guestId: "gst_x", reason: "account_stopped" }]);
    expect(inputsOf(await sendOnce(db, later(1)))).toEqual([[ADDRESS, false]]);

    db.delete(emailSuppressions).where(row).run();
    suppress(db, hash, "unsubscribed", null, {
      createdAt: Temporal.Instant.fromEpochMilliseconds(
        Temporal.Now.instant().epochMilliseconds - HOUR_MS,
      ),
    });
    const confirm = await token("confirm", {
      guestId: "gst_y",
      sentAt: Temporal.Instant.fromEpochMilliseconds(Temporal.Now.instant().epochMilliseconds - 1),
    });
    await gaveLongAgo(db, "gst_x", ADDRESS);
    expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
    expect(await (await call(app, "POST", "confirm", confirm)).text()).toContain(
      "<h1>Thank you</h1>",
    );
    expect(addresses(db)).toEqual({ gst_x: ADDRESS, gst_y: ADDRESS });
    expect(inputsOf(await sendOnce(db, later(2)))).toEqual([[ADDRESS, false]]);

    db.delete(guestAccountLinks).run();
    db.delete(ownerNoticeBudget).run();
    await saves(db, "gst_x", ADDRESS);
    expect(inputsOf(await sendOnce(db, later(3)))).toEqual([
      [ADDRESS, true],
      [ADDRESS, false],
    ]);
    expect(inputsOf(await sendOnce(db, later(27)))).toEqual([[ADDRESS, false]]);
  });

  it.each([
    ["its guest saves it again", (db: TestDb) => saves(db, "gst_x", ADDRESS)],
    [
      "its guest gives another, then it again",
      async (db: TestDb) => {
        await saves(db, "gst_x", "other@example.test");
        await saves(db, "gst_x", ADDRESS);
      },
    ],
    [
      "its guest saves it, removes it and saves it again",
      async (db: TestDb) => {
        await saves(db, "gst_x", ADDRESS);
        await removes(db, "gst_x");
        await saves(db, "gst_x", ADDRESS);
      },
    ],
    ["the hosts add it", async (db: TestDb) => hostGives(db, "gst_x", ADDRESS)],
    [
      "the hosts add it, and its guest removes it and saves it",
      async (db: TestDb) => {
        await hostGives(db, "gst_x", ADDRESS);
        await removes(db, "gst_x");
        await saves(db, "gst_x", ADDRESS);
      },
    ],
    [
      "the hosts add it, and its guest corrects it and changes their mind",
      async (db: TestDb) => {
        await hostGives(db, "gst_x", ADDRESS);
        await saves(db, "gst_x", "other@example.test");
        await saves(db, "gst_x", ADDRESS);
      },
    ],
    [
      "the guest is deleted and added again with it",
      async (db: TestDb) => {
        db.delete(guests).where(eq(guests.id, "gst_x")).run();
        await addGuest(db, "gst_again", W);
        await hostGives(db, "gst_again", ADDRESS);
      },
    ],
    [
      "the guest is deleted and added again, and saves it",
      async (db: TestDb) => {
        db.delete(guests).where(eq(guests.id, "gst_x")).run();
        await addGuest(db, "gst_again", W);
        await saves(db, "gst_again", ADDRESS);
      },
    ],
  ] as const)(
    "K9h a seat's own address, stopped by an account's unsubscribe, gets nothing until it is given again, and is then asked to confirm, when %s",
    async (_, gives) => {
      const { db, app } = await build();
      db.delete(guests).where(eq(guests.id, "gst_y")).run();
      await ownStop(db, "gst_x", ADDRESS);
      expect(
        (await call(app, "POST", "unsubscribe", await accountToken("unsubscribe"))).status,
      ).toBe(200);
      db.delete(guestAccountLinks).run();
      expect(inputsOf(await sendOnce(db, later(0.5)))).toEqual([]);
      await gives(db);
      const asked = await sendOnce(db, later(1));
      expect(inputsOf(asked)).toEqual([[ADDRESS, true]]);
      const { confirmUrl } = asked.calls[0]!.inputs[0]!.data as { confirmUrl: string };
      const t = new URL(confirmUrl).searchParams.get("t")!;
      expect(await (await call(app, "POST", "confirm", t)).text()).toContain("<h1>Thank you</h1>");
      expect(inputsOf(await sendOnce(db, later(2)))).toEqual([[ADDRESS, false]]);
    },
  );

  it.each([
    ["its guest removes it", (db: TestDb) => removes(db, "gst_x"), []],
    [
      "the account's link is used again",
      async (db: TestDb, app: App) => {
        insertGuestAccountLink(db, {
          guestId: "gst_x",
          osnAccountId: "acc_x",
          osnProfileId: "usr_x",
          accountEmail: ACCOUNT_ADDRESS,
        });
        const t = await accountToken("unsubscribe");
        expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
        db.delete(guestAccountLinks).run();
      },
      [[ADDRESS, true]],
    ],
  ])("K9i a confirmation on its way starts nothing once %s", async (_, stopsAgain, onceGiven) => {
    const { db, app, hash } = await build();
    db.delete(guests).where(eq(guests.id, "gst_y")).run();
    suppress(db, hash, "account_stopped", "gst_x", { createdAt: ago(10) });
    const t = await token("confirm", { sentAt: ago(5) });
    await stopsAgain(db, app);
    expect(await (await call(app, "POST", "confirm", t)).text()).toContain(
      "<h1>Emails to this address are still stopped</h1>",
    );
    await hostGives(db, "gst_x", ADDRESS);
    expect(inputsOf(await sendOnce(db, later(1)))).toEqual(onceGiven);
  });

  it("K9k an address an account's unsubscribe stopped at its seat stays that seat's to stop when its guest removes it, and the wedding's once the hosts had added it", async () => {
    const { db, hash } = await build();
    suppress(db, hash, "account_stopped", "gst_x");
    await saves(db, "gst_x", ADDRESS);
    await removes(db, "gst_x");
    await saves(db, "gst_y", ADDRESS);
    expect(inputsOf(await sendOnce(db, later(1)))).toEqual([[ADDRESS, false]]);
    await hostGives(db, "gst_x", ADDRESS);
    await removes(db, "gst_x");
    expect(inputsOf(await sendOnce(db, later(2)))).toEqual([]);
    db.delete(guests).where(eq(guests.id, "gst_y")).run();
    await saves(db, "gst_x", ADDRESS);
    expect(inputsOf(await sendOnce(db, later(3)))).toEqual([[ADDRESS, true]]);
  });

  it("K9o an account's unsubscribe stops its seat's own address, though its guest had corrected another spelling of it", async () => {
    const { db, app } = await build();
    db.delete(guests).where(eq(guests.id, "gst_y")).run();
    await hostGives(db, "gst_x", "adaexample@gmail.com");
    await ownStop(db, "gst_x", "ada.example@gmail.com");
    const t = await accountToken("unsubscribe");
    expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
    db.delete(guestAccountLinks).run();
    expect(inputsOf(await sendOnce(db, later(1)))).toEqual([]);
  });

  it("K9q an account's unsubscribe stops the address the hosts gave its seat for every seat given it later, though it was stopped at another seat before and the account keeps no address now", async () => {
    const { db, app } = await build();
    await ownStop(db, "gst_x", ADDRESS);
    const t = await accountToken("unsubscribe");
    expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
    db.delete(guestAccountLinks).run();
    await hostGives(db, "gst_y", ADDRESS);
    insertGuestAccountLink(db, {
      guestId: "gst_y",
      osnAccountId: "acc_y",
      osnProfileId: "usr_y",
      accountEmail: null,
    });
    const ofY = { guestId: "gst_y", osnAccountId: "acc_y" };
    expect(
      (await call(app, "POST", "unsubscribe", await accountToken("unsubscribe", ofY))).status,
    ).toBe(200);
    await addGuest(db, "gst_z", W);
    await hostGives(db, "gst_z", ADDRESS);
    expect(inputsOf(await sendOnce(db, later(1)))).toEqual([[ADDRESS, true]]);
  });

  it("K9r an account keeps its emails when another account stops the same address on its own seat", async () => {
    const { db, app } = await build();
    db.delete(guests).where(eq(guests.id, "gst_x")).run();
    await hostGives(db, "gst_y", ADDRESS);
    db.update(guests).set({ emailConsentAt: NOW }).run();
    await addGuest(db, "gst_z", W);
    for (const [guestId, osnAccountId, accountEmail] of [
      ["gst_y", "acc_x", ACCOUNT_ADDRESS],
      ["gst_z", "acc_z", ADDRESS],
    ] as const) {
      insertGuestAccountLink(db, {
        guestId,
        osnAccountId,
        osnProfileId: `usr_${guestId}`,
        accountEmail,
        linkedAt: NOW,
      });
    }
    const t = await accountToken("unsubscribe");
    expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
    expect(stops(db).gst_z).toEqual([ADDRESS, null]);
    expect(inputsOf(await sendOnce(db, later(1)))).toEqual([[ADDRESS, false]]);
  });

  it("K9s an account's unsubscribe stops its address at a seat that is given it with an earlier time while it runs", async () => {
    const { db, app } = await build();
    db.delete(guests).where(eq(guests.id, "gst_y")).run();
    await ownStop(db, "gst_x", ADDRESS);
    await addGuest(db, "gst_z", W);
    const t = await accountToken("unsubscribe");
    expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
    await gaveLongAgo(db, "gst_z", ACCOUNT_ADDRESS);
    expect(inputsOf(await sendOnce(db, later(1)))).toEqual([]);
    await hostGives(db, "gst_z", ACCOUNT_ADDRESS);
    expect(inputsOf(await sendOnce(db, later(2)))).toEqual([[ACCOUNT_ADDRESS, true]]);
  });

  it("K9t a second use of an account's stop link frees its address for no account linked since the first", async () => {
    const { db, app } = await build();
    await ownStop(db, "gst_x", ADDRESS);
    db.update(guestAccountLinks)
      .set({ linkedAt: ago(20) })
      .run();
    const t = await accountToken("unsubscribe");
    expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
    db.update(emailSuppressions)
      .set({ createdAt: ago(10) })
      .run();
    insertGuestAccountLink(db, {
      guestId: "gst_y",
      osnAccountId: "acc_y",
      osnProfileId: "usr_y",
      accountEmail: null,
      linkedAt: ago(5),
    });
    const listed = suppressions(db);
    expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
    expect(suppressions(db)).toEqual(listed);
    db.update(guestAccountLinks)
      .set({ accountEmail: ACCOUNT_ADDRESS })
      .where(eq(guestAccountLinks.guestId, "gst_y"))
      .run();
    expect(inputsOf(await sendOnce(db, later(1)))).toEqual([]);
    expect(
      db
        .select({ result: guestCommsLog.result, reason: guestCommsLog.reason })
        .from(guestCommsLog)
        .where(eq(guestCommsLog.guestId, "gst_y"))
        .all(),
    ).toEqual([{ result: "skipped", reason: "unconfirmed" }]);
    expect(
      await (
        await call(app, "POST", "confirm", await accountToken("confirm", { sentAt: ago(1) }))
      ).text(),
    ).toContain("<h1>Emails to this address are still stopped</h1>");
  });

  it("K9w an address the hosts gave a seat, stopped by an account's unsubscribe, is asked to confirm at an account linked since, and a confirmation asked for before starts nothing", async () => {
    const { db, app } = await build();
    await hostGives(db, "gst_x", ADDRESS);
    db.update(guests)
      .set({ emailConsentAt: ago(30) })
      .where(eq(guests.id, "gst_x"))
      .run();
    insertGuestAccountLink(db, {
      guestId: "gst_x",
      osnAccountId: "acc_x",
      osnProfileId: "usr_x",
      accountEmail: ACCOUNT_ADDRESS,
    });
    const t = await accountToken("unsubscribe");
    expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
    const stoppedAt = ago(10);
    db.update(emailSuppressions).set({ createdAt: stoppedAt }).run();
    insertGuestAccountLink(db, {
      guestId: "gst_y",
      osnAccountId: "acc_y",
      osnProfileId: "usr_y",
      accountEmail: ADDRESS,
      linkedAt: stoppedAt,
    });
    const ofY = { guestId: "gst_y", osnAccountId: "acc_y", sentAt: ago(20) };
    const confirm = await token("confirm", ofY);
    expect(await (await call(app, "POST", "confirm", confirm)).text()).toContain(
      "<h1>Emails to this address are still stopped</h1>",
    );
    expect(inputsOf(await sendOnce(db, later(1)))).toEqual([[ADDRESS, true]]);
  });

  it("K9x an account's second unsubscribe stops an address the hosts gave its seat since the first for every seat given it later", async () => {
    const { db, app } = await build();
    db.delete(guests).where(eq(guests.id, "gst_y")).run();
    await ownStop(db, "gst_x", ADDRESS);
    const t = await accountToken("unsubscribe");
    expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
    db.update(emailSuppressions)
      .set({ createdAt: ago(10) })
      .run();
    await hostGives(db, "gst_x", ADDRESS);
    expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
    await addGuest(db, "gst_z", W);
    await hostGives(db, "gst_z", ADDRESS);
    expect(inputsOf(await sendOnce(db, later(1)))).toEqual([[ADDRESS, true]]);
  });

  it.each([
    ["its first stop", false, true],
    ["one before it and one since", true, false],
  ])(
    "K9u an address the hosts gave, stopped by an account's unsubscribe, shows its household as unsubscribed, and a confirmation asked for before lifts only what it knew of: %s",
    async (_, stoppedBefore, asks) => {
      const { db, app, hash } = await build();
      suppress(db, hash, "unsubscribed", null, { createdAt: ago(60) });
      await hostGives(db, "gst_x", ADDRESS);
      db.update(guests)
        .set({ emailConsentAt: ago(50) })
        .where(eq(guests.id, "gst_x"))
        .run();
      insertGuestAccountLink(db, {
        guestId: "gst_x",
        osnAccountId: "acc_x",
        osnProfileId: "usr_x",
        accountEmail: null,
      });
      const t = await accountToken("unsubscribe");
      if (stoppedBefore) {
        expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
        db.update(emailSuppressions)
          .set({ createdAt: ago(40) })
          .run();
      }
      const confirm = await token("confirm", { guestId: "gst_y", sentAt: ago(30) });
      expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
      db.delete(guestAccountLinks).run();
      const shown = () =>
        Effect.runPromise(
          guestEmailService.memberMail("fam_a", "gst_x").pipe(Effect.provideService(DbService, db)),
        );
      const stopped = {
        email: { address: ADDRESS, source: "organiser_attested" as const },
        delivery: "unsubscribed" as const,
      };
      expect(await shown()).toEqual(stopped);
      expect(await (await call(app, "POST", "confirm", confirm)).text()).toContain(
        "<h1>Thank you</h1>",
      );
      expect(await shown()).toEqual(stopped);
      db.delete(guests).where(eq(guests.id, "gst_y")).run();
      await addGuest(db, "gst_z", W);
      await hostGives(db, "gst_z", ADDRESS);
      expect(inputsOf(await sendOnce(db, later(1)))).toEqual([[ADDRESS, asks]]);
    },
  );

  it.each([
    ["its own stop, moved to that time", "gst_x", "Emails to this address are still stopped"],
    ["another seat's", "gst_y", "Thank you"],
  ])(
    "K9v the page of a confirmation pressed once its guest is deleted answers for %s",
    async (_, stopped, title) => {
      const { db, app, hash } = await build();
      suppress(db, hash, "account_stopped", stopped, {
        createdAt: ago(stopped === "gst_x" ? 10 : 1),
      });
      const confirm = await token("confirm", { sentAt: ago(5) });
      await leaveSeatsStatement(db, { weddingId: W, guestIds: ["gst_x"] }, Temporal.Now.instant());
      db.delete(guests).where(eq(guests.id, "gst_x")).run();
      expect(await (await call(app, "POST", "confirm", confirm)).text()).toContain(
        `<h1>${title}</h1>`,
      );
    },
  );

  it("K9l an unsubscribe from the address itself binds the wedding, though an account's stopped it at a seat before", async () => {
    const { db, app, hash } = await build();
    db.update(guests).set({ email: null, emailHash: null }).run();
    suppress(db, hash, "account_stopped", "gst_x");
    expect((await call(app, "POST", "unsubscribe", await token("unsubscribe"))).status).toBe(200);
    await saves(db, "gst_y", ADDRESS);
    expect(inputsOf(await sendOnce(db, later(1)))).toEqual([[ADDRESS, true]]);
  });

  it("K9m an address an account's unsubscribe stopped at its seat still gets another account's emails", async () => {
    const { db, hash } = await build();
    db.update(guests).set({ email: null, emailHash: null }).run();
    suppress(db, hash, "account_stopped", "gst_x");
    insertGuestAccountLink(db, {
      guestId: "gst_y",
      osnAccountId: "acc_y",
      osnProfileId: "usr_y",
      accountEmail: ADDRESS,
      linkedAt: Temporal.Instant.fromEpochMilliseconds(
        Temporal.Now.instant().epochMilliseconds + HOUR_MS,
      ),
    });
    expect(inputsOf(await sendOnce(db, later(2)))).toEqual([[ADDRESS, false]]);
  });

  it.each([
    ["links an account that has it", ADDRESS],
    ["links an account whose address becomes it at a sign-in", "before@example.test"],
  ])(
    "K9n a seat's own address, stopped by an account's unsubscribe, is asked to confirm when the seat %s",
    async (_, accountEmail) => {
      const { db, app } = await build();
      db.delete(guests).where(eq(guests.id, "gst_y")).run();
      await ownStop(db, "gst_x", ADDRESS);
      const t = await accountToken("unsubscribe");
      expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
      db.delete(guestAccountLinks).run();
      insertGuestAccountLink(db, {
        guestId: "gst_x",
        osnAccountId: "acc_again",
        osnProfileId: "usr_x",
        accountEmail,
        linkedAt: later(1),
      });
      db.update(guestAccountLinks).set({ accountEmail: ADDRESS }).run();
      const asked = await sendOnce(db, later(2));
      expect(inputsOf(asked)).toEqual([[ADDRESS, true]]);
      const { confirmUrl } = asked.calls[0]!.inputs[0]!.data as { confirmUrl: string };
      const confirm = new URL(confirmUrl).searchParams.get("t")!;
      expect(await (await call(app, "POST", "confirm", confirm)).text()).toContain(
        "<h1>Thank you</h1>",
      );
      expect(inputsOf(await sendOnce(db, later(3)))).toEqual([[ADDRESS, false]]);
    },
  );

  describe("every spelling of a mailbox", () => {
    const TAGGED = "v.i.c+wedding@gmail.com";
    const PLAIN = "vic@gmail.com";
    const OTHER = "vi.c@googlemail.com";
    const ELSEWHERE = "v.i.c@example.test";
    const spelled = async (from: string) => {
      const { db, app } = await build();
      db.delete(guests).run();
      await addGuest(db, "gst_tagged", W, TAGGED);
      await addGuest(db, "gst_plain", W, PLAIN);
      await addGuest(db, "gst_elsewhere", W, ELSEWHERE);
      await addGuest(db, "gst_linked", W);
      insertGuestAccountLink(db, {
        guestId: "gst_linked",
        osnAccountId: "acc_x",
        osnProfileId: "usr_x",
        accountEmail: OTHER,
      });
      const t = await token("unsubscribe", {
        guestId: "gst_tagged",
        emailHash: await hashGuestEmail(W, from),
      });
      expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
      return { db, app };
    };

    it.each([TAGGED, PLAIN, OTHER])(
      "R14 an unsubscribe at %s takes each off the wedding, and one confirmation at any starts them all again",
      async (from) => {
        const { db, app } = await spelled(from);
        expect(addresses(db)).toEqual({
          gst_tagged: null,
          gst_plain: null,
          gst_elsewhere: ELSEWHERE,
          gst_linked: null,
        });
        expect(stops(db).gst_linked).toEqual([null, expect.any(Temporal.Instant)]);
        await saves(db, "gst_tagged", PLAIN);
        const asked = await sendOnce(db, later(1));
        expect(inputsOf(asked)).toEqual([
          [ELSEWHERE, false],
          [PLAIN, true],
        ]);
        const { confirmUrl } = asked.calls[0]!.inputs.find((i) => i.to === PLAIN)!.data as {
          confirmUrl: string;
        };
        const confirm = new URL(confirmUrl).searchParams.get("t")!;
        expect(await (await call(app, "POST", "confirm", confirm)).text()).toContain(
          "<h1>Thank you</h1>",
        );
        await saves(db, "gst_plain", TAGGED);
        db.delete(ownerNoticeBudget).run();
        expect(inputsOf(await sendOnce(db, later(2))).toSorted()).toEqual(
          [ELSEWHERE, TAGGED, PLAIN].map((to) => [to, false]).toSorted(),
        );
      },
    );

    it.each([
      ["a+b@example.test", "a@example.test"],
      ["a@example.test", "a+b@example.test"],
    ])(
      "R14d an unsubscribe at %s, where the provider is not known to fold spellings, leaves %s its address and emails, and a confirmation there lifts nothing of it",
      async (from, other) => {
        const { db, app } = await build();
        db.delete(guests).run();
        await addGuest(db, "gst_from", W, from);
        await addGuest(db, "gst_other", W, other);
        const t = await token("unsubscribe", {
          guestId: "gst_from",
          emailHash: await hashGuestEmail(W, from),
        });
        expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
        expect(addresses(db)).toEqual({ gst_from: null, gst_other: other });
        const confirm = await token("confirm", {
          guestId: "gst_other",
          emailHash: await hashGuestEmail(W, other),
          sentAt: Temporal.Instant.fromEpochMilliseconds(
            Temporal.Now.instant().epochMilliseconds + 1000,
          ),
        });
        expect((await call(app, "POST", "confirm", confirm)).status).toBe(200);
        await saves(db, "gst_from", from);
        expect(inputsOf(await sendOnce(db, later(1))).toSorted()).toEqual(
          [
            [from, true],
            [other, false],
          ].toSorted(),
        );
      },
    );

    it("R14b a removal stops the one it took, and no other", async () => {
      const { db } = await build();
      db.delete(guests).run();
      await addGuest(db, "gst_tagged", W);
      await hostGives(db, "gst_tagged", TAGGED);
      await removes(db, "gst_tagged");
      await hostGives(db, "gst_tagged", TAGGED);
      await addGuest(db, "gst_plain", W, PLAIN);
      expect(inputsOf(await sendOnce(db, later(1)))).toEqual([[PLAIN, false]]);
    });

    it("R14c the stop link of the first email to an address stored before hashes named its mailbox takes every one off", async () => {
      const { db, app } = await build();
      db.delete(guests).run();
      for (const [id, email] of [
        ["gst_plain", PLAIN],
        ["gst_tagged", TAGGED],
        ["gst_tagged_too", "vic+2@gmail.com"],
      ] as const) {
        await addGuest(db, id, W, email);
        db.update(guests)
          .set({ emailHash: await sha256Hex(`${W}:${email}`) })
          .where(eq(guests.id, id))
          .run();
      }
      const first = await sendOnce(db);
      const { unsubscribeUrl } = first.calls[0]!.inputs.find((i) => i.to === TAGGED)!.data as {
        unsubscribeUrl: string;
      };
      const t = new URL(unsubscribeUrl).searchParams.get("t")!;
      expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
      expect(addresses(db)).toEqual({ gst_plain: null, gst_tagged: null, gst_tagged_too: null });
    });

    it("R14d a send to one household renews the stored hashes of every other, so its stop link takes the address off them too", async () => {
      const { db, app } = await build();
      db.delete(guests).run();
      for (const [id, email] of [
        ["gst_tagged", TAGGED],
        ["gst_plain", PLAIN],
      ] as const) {
        await addGuest(db, id, W, email);
        db.update(guests)
          .set({ emailHash: await sha256Hex(`${W}:${email}`) })
          .where(eq(guests.id, id))
          .run();
      }
      const first = await sendOnce(db, NOW, ["fam_gst_tagged"]);
      expect(first.calls.flatMap((c) => c.inputs.map((i) => i.to))).toEqual([TAGGED]);
      const { unsubscribeUrl } = first.calls[0]!.inputs[0]!.data as { unsubscribeUrl: string };
      const t = new URL(unsubscribeUrl).searchParams.get("t")!;
      expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
      expect(addresses(db)).toEqual({ gst_plain: null, gst_tagged: null });
    });
  });

  it.each([
    [
      "its own address is replaced",
      async (db: TestDb) => {
        await gaveLongAgo(db, "gst_x", "newer@example.test");
        return ["gst_x", "newer@example.test"] as const;
      },
    ],
    [
      "the account's second seat is linked",
      async (db: TestDb) => {
        await addGuest(db, "gst_second", W);
        await ownStop(db, "gst_second", "second@example.test");
        return ["gst_second", "second@example.test"] as const;
      },
    ],
  ] as const)(
    "K9j an account's unsubscribe stops each seat's address as it is when it writes, when %s while it runs",
    async (_, change) => {
      const { db } = await build();
      await ownStop(db, "gst_x", ADDRESS);
      const target = {
        weddingId: W,
        guestId: "gst_x",
        emailHash: await hashGuestEmail(W, ACCOUNT_ADDRESS),
        osnAccountId: "acc_x",
        sentAt: NOW,
      };
      let [guestId, given] = ["", ""];
      const changing = withBatchAfter(db, async () => {
        [guestId, given] = await change(db);
      });
      await Effect.runPromise(
        guestCommsService.unsubscribe(target).pipe(Effect.provideService(DbService, changing)),
      );
      db.delete(guestAccountLinks).run();
      expect(inputsOf(await sendOnce(db, later(0.5))).filter(([to]) => to === given)).toEqual([]);
      await saves(db, guestId, given);
      const mailed = inputsOf(await sendOnce(db, later(1)));
      expect(mailed.filter(([to]) => to === given)).toEqual([[given, true]]);
    },
  );

  it.each([
    ["has no link", null],
    ["is linked to another account since", "acc_new"],
  ] as const)(
    "K9b an old email's unsubscribe stops the account's other seat, keeps a stop of its own mailbox and of that link alone, not of the address the account has moved to, and leaves the own address of the seat it names, which %s",
    async (_, linkedTo) => {
      const { db, app } = await build();
      db.update(guests).set({ email: null, emailHash: null }).where(eq(guests.id, "gst_y")).run();
      const link = insertGuestAccountLink(db, {
        guestId: "gst_y",
        osnAccountId: "acc_x",
        osnProfileId: "usr_x",
        accountEmail: "moved@example.test",
      });
      if (linkedTo !== null) {
        insertGuestAccountLink(db, {
          guestId: "gst_x",
          osnAccountId: linkedTo,
          osnProfileId: "usr_new",
          accountEmail: "new@example.test",
        });
      }
      const t = await accountToken("unsubscribe");
      expect(await (await call(app, "POST", "unsubscribe", t)).text()).toContain(
        "<h1>Emails stopped</h1>",
      );
      expect(stops(db).gst_y).toEqual([null, expect.any(Temporal.Instant)]);
      expect(addresses(db).gst_x).toBe(ADDRESS);
      expect(
        db
          .select({ emailHash: emailSuppressions.emailHash })
          .from(emailSuppressions)
          .all()
          .map((r) => r.emailHash)
          .toSorted(),
      ).toEqual(
        [mailboxKey(await hashGuestEmail(W, ACCOUNT_ADDRESS)), linkStopKey(link)].toSorted(),
      );
      const mailed = inputsOf(
        await sendOnce(
          db,
          Temporal.Instant.fromEpochMilliseconds(
            Temporal.Now.instant().epochMilliseconds + HOUR_MS,
          ),
        ),
      );
      expect(mailed).toEqual([[linkedTo === null ? ADDRESS : "new@example.test", false]]);
    },
  );

  describe("the record an unsubscribe leaves outside the database", () => {
    const recorded = (store: ReturnType<typeof memoryDeletionRecordStore>) =>
      store
        .records()
        .map(({ at, ...record }) => ({ record, second: Math.floor(at / 1_000) * 1_000 }));
    const unsubscribedRecord = async (
      address: string,
      osnAccountId: string | null,
      at: Temporal.Instant,
    ) => ({
      record: {
        v: 1 as const,
        kind: "guest_unsubscribed" as const,
        weddingId: W,
        mailbox: mailboxKey(await hashGuestEmail(W, address)),
        osnAccountId,
      },
      second: at.epochMilliseconds,
    });
    const rowTime = async (db: TestDb, address: string) =>
      db
        .select({ at: emailSuppressions.createdAt })
        .from(emailSuppressions)
        .where(eq(emailSuppressions.emailHash, mailboxKey(await hashGuestEmail(W, address))))
        .all()
        .map((r) => r.at);

    it("DR1 a first unsubscribe records the wedding, the mailbox's hash and the account, or none, at its stop's time, and a confirmation records nothing", async () => {
      const records = memoryDeletionRecordStore();
      const { db, app } = await build({ records });
      await addGuest(db, "gst_linked", W);
      insertGuestAccountLink(db, {
        guestId: "gst_linked",
        osnAccountId: "acc_x",
        osnProfileId: "usr_x",
        accountEmail: ACCOUNT_ADDRESS,
      });
      expect((await call(app, "POST", "unsubscribe", await token("unsubscribe"))).status).toBe(200);
      expect(
        (await call(app, "POST", "unsubscribe", await accountToken("unsubscribe"))).status,
      ).toBe(200);
      const [addressAt] = await rowTime(db, ADDRESS);
      const [accountAt] = await rowTime(db, ACCOUNT_ADDRESS);
      expect(recorded(records)).toEqual([
        await unsubscribedRecord(ADDRESS, null, addressAt!),
        await unsubscribedRecord(ACCOUNT_ADDRESS, "acc_x", accountAt!),
      ]);

      expect((await call(app, "POST", "confirm", await token("confirm"))).status).toBe(200);
      expect(records.records()).toHaveLength(2);
    });

    it("DR2 an unsubscribe goes ahead when its record cannot be written, and the failure is logged and counted with no id", async () => {
      const failing = r2DeletionRecordStore({
        put: () => Promise.reject(new Error("R2 unavailable")),
        delete: async () => {},
      });
      const { db, app, hash } = await build({ records: failing });
      const failed = { kind: "guest_unsubscribed", result: "failed" } as const;
      const before = await counterValue(CIRE_METRICS.deletionRecordWrites, failed);
      let res: Response | undefined;
      const lines = await captureLogs(async () => {
        res = await call(app, "POST", "unsubscribe", await token("unsubscribe"));
      });
      expect(res!.status).toBe(200);
      expect(await res!.text()).toContain("<h1>Emails stopped</h1>");
      expect(addresses(db)).toEqual({ gst_x: null, gst_y: null });
      expect(await counterValue(CIRE_METRICS.deletionRecordWrites, failed)).toBe(before + 1);
      expect(lines).toContain("deletion record write failed");
      for (const secret of [ADDRESS, hash, mailboxKey(hash), "gst_x", W]) {
        expect(lines).not.toContain(secret);
      }

      const throwing = r2DeletionRecordStore({
        put: () => {
          throw new Error("R2 binding threw");
        },
        delete: async () => {},
      });
      const thrown = await build({ records: throwing });
      let page: Response | undefined;
      const said = await captureLogs(async () => {
        page = await call(thrown.app, "POST", "unsubscribe", await token("unsubscribe"));
      });
      expect(page!.status).toBe(200);
      expect(addresses(thrown.db)).toEqual({ gst_x: null, gst_y: null });
      expect(said).toContain('deletion record write failed\n{"kind":"guest_unsubscribed"}');
    });

    it("DR3 an unsubscribe from a wedding that is gone records nothing", async () => {
      const records = memoryDeletionRecordStore();
      const { db, app } = await build({ records });
      db.delete(weddings).where(eq(weddings.id, W)).run();
      for (const t of [await token("unsubscribe"), await accountToken("unsubscribe")]) {
        expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
      }
      expect(records.records()).toEqual([]);
    });

    it("DR4 a repeat that changes nothing records nothing, and one from the other kind of email that changes something records itself", async () => {
      const post = async (app: App, t: string) =>
        expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
      const accountsOf = (store: ReturnType<typeof memoryDeletionRecordStore>) =>
        store.records().map((r) => ("osnAccountId" in r ? r.osnAccountId : "not an unsubscribe"));
      const accountAddressToken = await token("unsubscribe", {
        emailHash: await hashGuestEmail(W, ACCOUNT_ADDRESS),
      });

      const once = memoryDeletionRecordStore();
      const repeated = await build({ records: once });
      await post(repeated.app, await token("unsubscribe"));
      await post(repeated.app, await token("unsubscribe"));
      expect(accountsOf(once)).toEqual([null]);

      const records = memoryDeletionRecordStore();
      const { db, app } = await build({ records });
      await hostGives(db, "gst_x", ADDRESS);
      insertGuestAccountLink(db, {
        guestId: "gst_x",
        osnAccountId: "acc_x",
        osnProfileId: "usr_x",
        accountEmail: ACCOUNT_ADDRESS,
      });
      await post(app, accountAddressToken);
      expect(stops(db).gst_x).toEqual([null, expect.any(Temporal.Instant)]);
      await post(app, accountAddressToken);
      expect(accountsOf(records)).toEqual([null]);
      await post(app, await accountToken("unsubscribe"));
      expect(
        [
          ...new Set(
            db
              .select({ hash: emailSuppressions.emailHash })
              .from(emailSuppressions)
              .all()
              .map((r) => r.hash.slice(0, 5))
              .filter((mark) => mark === "seat:" || mark === "link:"),
          ),
        ].toSorted(),
      ).toEqual(["link:", "seat:"]);
      expect(accountsOf(records)).toEqual([null, "acc_x"]);
      await post(app, await accountToken("unsubscribe"));
      expect(accountsOf(records)).toEqual([null, "acc_x"]);

      const other = memoryDeletionRecordStore();
      const second = await build({ records: other });
      await addGuest(second.db, "gst_holds", W, ACCOUNT_ADDRESS);
      await addGuest(second.db, "gst_linked", W);
      insertGuestAccountLink(second.db, {
        guestId: "gst_linked",
        osnAccountId: "acc_x",
        osnProfileId: "usr_x",
        accountEmail: ACCOUNT_ADDRESS,
      });
      await post(second.app, await accountToken("unsubscribe"));
      expect(addresses(second.db).gst_holds).toBe(ACCOUNT_ADDRESS);
      await post(second.app, accountAddressToken);
      expect(addresses(second.db).gst_holds).toBeNull();
      expect(accountsOf(other)).toEqual(["acc_x", null]);
    });

    it("DR4b a repeat a second or more later moves every time it wrote on, changes nothing else and records nothing", async () => {
      const records = memoryDeletionRecordStore();
      const { db, app } = await build({ records });
      insertGuestAccountLink(db, {
        guestId: "gst_x",
        osnAccountId: "acc_x",
        osnProfileId: "usr_x",
        accountEmail: ACCOUNT_ADDRESS,
      });
      const back = Temporal.Instant.fromEpochMilliseconds(
        Math.floor((Temporal.Now.instant().epochMilliseconds - HOUR_MS) / 1_000) * 1_000,
      );
      const moveBack = () => {
        db.update(emailSuppressions).set({ createdAt: back }).run();
        db.update(guestAccountLinks)
          .set({ mailStoppedAt: back })
          .where(eq(guestAccountLinks.guestId, "gst_x"))
          .run();
      };
      const rowTimes = async (address?: string) => {
        const only =
          address === undefined ? undefined : mailboxKey(await hashGuestEmail(W, address));
        return db
          .select({ hash: emailSuppressions.emailHash, at: emailSuppressions.createdAt })
          .from(emailSuppressions)
          .all()
          .filter((row) => only === undefined || row.hash === only)
          .map((row) => row.at.epochMilliseconds);
      };
      const stoppedAt = () =>
        db
          .select({ at: guestAccountLinks.mailStoppedAt })
          .from(guestAccountLinks)
          .where(eq(guestAccountLinks.guestId, "gst_x"))
          .get()?.at?.epochMilliseconds;
      const post = async (t: string) =>
        expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);

      await post(await accountToken("unsubscribe"));
      expect(
        db
          .select({ hash: emailSuppressions.emailHash })
          .from(emailSuppressions)
          .all()
          .map((row) => (row.hash.includes(":") ? row.hash.slice(0, 5) : "mailbox"))
          .toSorted(),
      ).toEqual(["link:", "mailbox", "seat:"]);
      moveBack();
      await post(await accountToken("unsubscribe"));
      expect(records.records()).toHaveLength(1);
      const accountRows = await rowTimes();
      expect(accountRows).toHaveLength(3);
      for (const at of [...accountRows, stoppedAt()])
        expect(at).toBeGreaterThan(back.epochMilliseconds);

      await post(await token("unsubscribe"));
      expect(records.records()).toHaveLength(2);
      moveBack();
      await post(await token("unsubscribe"));
      expect(records.records()).toHaveLength(2);
      const addressRows = await rowTimes(ADDRESS);
      expect(addressRows).toHaveLength(2);
      for (const at of addressRows) expect(at).toBeGreaterThan(back.epochMilliseconds);

      const service = await build();
      insertGuestAccountLink(service.db, {
        guestId: "gst_x",
        osnAccountId: "acc_x",
        osnProfileId: "usr_x",
        accountEmail: ACCOUNT_ADDRESS,
      });
      const unsubscribe = (target: GuestLinkTarget, at: Temporal.Instant) =>
        Effect.runPromise(
          guestCommsService
            .unsubscribe(target, at)
            .pipe(Effect.provideService(DbService, service.db)),
        );
      const first = NOW.add({ hours: 1 });
      const aMinuteOn = first.add({ minutes: 1 });
      const ofAccount = {
        weddingId: W,
        guestId: "gst_x",
        emailHash: await hashGuestEmail(W, ACCOUNT_ADDRESS),
        osnAccountId: "acc_x",
        sentAt: NOW,
      };
      const ofAddress = {
        ...ofAccount,
        emailHash: await hashGuestEmail(W, ADDRESS),
        osnAccountId: null,
      };
      expect((await unsubscribe(ofAccount, first)).changed).toBeGreaterThan(0);
      expect(await unsubscribe(ofAccount, aMinuteOn)).toEqual({ result: "stopped", changed: 0 });
      expect((await unsubscribe(ofAddress, first)).changed).toBeGreaterThan(0);
      expect(await unsubscribe(ofAddress, aMinuteOn)).toEqual({ result: "stopped", changed: 0 });
    });

    it("DR5 an unsubscribe on a Worker with no record store goes ahead and records nothing", async () => {
      const { db, app } = await build();
      const res = await call(app, "POST", "unsubscribe", await token("unsubscribe"));
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("<h1>Emails stopped</h1>");
      expect(addresses(db)).toEqual({ gst_x: null, gst_y: null });
    });

    it("DR6 on a Worker the page answers before the record's put lands, and the Worker waits for the put", async () => {
      const puts: string[] = [];
      let land: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        land = resolve;
      });
      const { db, app } = await build({
        records: r2DeletionRecordStore({
          put: async (_key: string, value: string) => {
            await gate;
            puts.push(value);
            return {};
          },
          delete: async () => {},
        }),
      });
      const request = new Request(
        `http://localhost/api/guest-comms/unsubscribe?t=${encodeURIComponent(await token("unsubscribe"))}`,
        { method: "POST", headers: { "cf-connecting-ip": TEST_CF_IP } },
      );
      const kept: Promise<unknown>[] = [];
      setExecutionCtx(request, { waitUntil: (promise) => kept.push(promise) });

      const res = await app.fetch(request);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("<h1>Emails stopped</h1>");
      expect(addresses(db)).toEqual({ gst_x: null, gst_y: null });
      expect(kept).toHaveLength(1);
      expect(puts).toEqual([]);

      land();
      await Promise.all(kept);
      expect(puts.map((body) => JSON.parse(body) as Record<string, unknown>)).toEqual([
        expect.objectContaining({
          kind: "guest_unsubscribed",
          weddingId: W,
          mailbox: mailboxKey(await hashGuestEmail(W, ADDRESS)),
          osnAccountId: null,
        }),
      ]);
    });

    it("DR7 on a Worker the unsubscribe is held from before its write is sent, and its record is written", async () => {
      const records = memoryDeletionRecordStore();
      const { db, app } = await build({ records });
      const request = new Request(
        `http://localhost/api/guest-comms/unsubscribe?t=${encodeURIComponent(await token("unsubscribe"))}`,
        { method: "POST", headers: { "cf-connecting-ip": TEST_CF_IP } },
      );
      const kept: Promise<unknown>[] = [];
      setExecutionCtx(request, { waitUntil: (promise) => kept.push(promise) });
      let heldAtWrite: number | null = null;
      beforeStatement(db, /"email_suppressions"/i, () => {
        heldAtWrite = kept.length;
      });

      expect((await app.fetch(request)).status).toBe(200);
      expect(heldAtWrite as number | null).toBe(1);
      await kept[0];
      expect(records.records()).toEqual([expect.objectContaining({ kind: "guest_unsubscribed" })]);
    });
  });

  it("R13 no log line of a link holds its token, address, hash, seat or account", async () => {
    const { db, app, hash } = await build();
    const tokens = [
      ["unsubscribe", await token("unsubscribe")],
      ["unsubscribe", await accountToken("unsubscribe")],
      ["confirm", await token("confirm")],
      ["confirm", "not-a-token"],
    ] as const;
    const lines = await captureLogs(async () => {
      for (const [link, t] of tokens) await call(app, "POST", link, t);
      const failing = failStatements(db, (q) => /^delete/i.test(q));
      await call(app, "POST", "confirm", tokens[2][1]);
      failing.restore();
    });
    for (const line of [
      'guest comms link\n{"link":"unsubscribe","outcome":"done"}',
      'guest comms link\n{"link":"confirm","outcome":"done"}',
      'guest comms link\n{"link":"confirm","outcome":"invalid"}',
      'guest comms link write failed\n{"link":"confirm"}',
    ]) {
      expect(lines).toContain(line);
    }
    for (const secret of [
      ...tokens.map(([, t]) => t),
      ADDRESS,
      ACCOUNT_ADDRESS,
      hash,
      "gst_x",
      "acc_x",
      W,
    ]) {
      expect(lines).not.toContain(secret);
    }
  });
});

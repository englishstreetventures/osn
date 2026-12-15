import { describe, expect, it } from "bun:test";

import {
  emailConfirmationAsks,
  emailConfirmations,
  emailSuppressions,
  families,
  guestAccountLinks,
  guests,
  weddings,
} from "@cire/db";
import { LEGAL_ENTITY } from "@shared/legal";
import { createRateLimiter } from "@shared/rate-limit";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { deriveDigestStopKey, signDigestStopToken } from "../../src/lib/digest-stop";
import {
  deriveGuestLinkKeys,
  guestLinkKeysFor,
  sealGuestLink,
  type GuestLinkTarget,
} from "../../src/lib/guest-comms-links";
import { CIRE_METRICS } from "../../src/metrics";
import { hashGuestEmail } from "../../src/services/email-suppression";
import { guestCommsService } from "../../src/services/guest-comms";
import { guestEmailService } from "../../src/services/guest-email";
import { failStatements, TEST_CF_IP } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { fakeKeyedEmail } from "../test-helpers/fake-keyed-email";
import { insertGuestAccountLink } from "../test-helpers/guest-account-link";
import { counterValue } from "../test-helpers/metrics-harness";
import { insertWedding } from "../test-helpers/wedding";

const SECRET = "guest-link-secret-for-tests-0123456789";
const W = "wed_links";
const NOW = new Date("2026-12-15T10:00:00Z");
const ADDRESS = "ada@example.test";

async function build(options: { secret?: string | null; maxRequests?: number | "default" } = {}) {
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
    to: { address: await hashGuestEmail(W, ADDRESS) },
    ...target,
  });
}

function call(
  app: Awaited<ReturnType<typeof build>>["app"],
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

const counted = (link: "unsubscribe" | "confirm", outcome: string) =>
  counterValue(CIRE_METRICS.guestCommsLinks, { link, outcome });

const suppress = (
  db: TestDb,
  emailHash: string,
  reason: typeof emailSuppressions.$inferInsert.reason,
  guestId: string | null,
) =>
  db
    .insert(emailSuppressions)
    .values({ id: crypto.randomUUID(), weddingId: W, emailHash, guestId, reason, createdAt: NOW })
    .run();

const suppressions = (db: TestDb) =>
  db
    .select({ guestId: emailSuppressions.guestId, reason: emailSuppressions.reason })
    .from(emailSuppressions)
    .all();

const confirmations = (db: TestDb) => db.select().from(emailConfirmations).all();

async function sendOnce(db: TestDb, now = NOW) {
  const { calls, layer } = fakeKeyedEmail();
  const result = await Effect.runPromise(
    guestCommsService
      .send(
        {
          weddingId: W,
          kind: "save_the_date",
          households: "all",
          hostOsnProfileId: "usr_host",
          compose: () => ({
            template: "guest-address-confirmation",
            data: { confirmUrl: "https://kind.example.test" },
          }),
        },
        {
          links: {
            apiOrigin: "http://localhost",
            keys: guestLinkKeysFor(SECRET)!,
            privacyNoticeUrl: "https://invite.example.test/privacy",
          },
          now,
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
    expect(confirmations(db)).toEqual([]);
  });

  it("R2 R3 R12 the link in a sent email unsubscribes in one POST with no Origin; the next send skips; the seat saving it again undoes it", async () => {
    const { db, app } = await build();
    db.insert(emailConfirmations)
      .values({ weddingId: W, emailHash: await hashGuestEmail(W, ADDRESS), confirmedAt: NOW })
      .run();
    const before = await counted("unsubscribe", "done");
    const first = await sendOnce(db);
    const input = first.calls[0]!.inputs[0]!;
    const url = new URL((input.data as { unsubscribeUrl: string }).unsubscribeUrl);
    const res = await app.fetch(
      new Request(url, { method: "POST", headers: { "cf-connecting-ip": TEST_CF_IP } }),
    );
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("<h1>Emails stopped</h1>");
    expect(body).toContain("press “Start emails again” under “Wedding emails”");
    expect(body).toContain("If it is not there, save this address there again.");
    expect(suppressions(db)).toEqual([{ guestId: "gst_x", reason: "unsubscribed" }]);
    expect((await counted("unsubscribe", "done")) - before).toBe(1);
    const later = new Date(NOW.getTime() + 3_600_000);
    const second = await sendOnce(db, later);
    expect(second.calls).toEqual([]);

    await Effect.runPromise(
      guestEmailService
        .setOwn(
          { guestId: "gst_x", weddingId: W, email: ADDRESS, rsvpClosed: false, optOuts: 0 },
          ADDRESS,
        )
        .pipe(Effect.provideService(DbService, db)),
    );
    expect(suppressions(db)).toEqual([]);
    const third = await sendOnce(db, later);
    expect(third.calls).toHaveLength(1);
  });

  it("R4 refuses a changed token, the other link's token and a digest token, and writes nothing", async () => {
    const { db, app } = await build();
    const good = await token("unsubscribe");
    const changed = `${good.slice(0, -2)}${good.endsWith("AA") ? "BB" : "AA"}`;
    const digest = await signDigestStopToken(await deriveDigestStopKey(SECRET), {
      weddingId: W,
      osnProfileId: "usr_x",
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
    expect(confirmations(db)).toEqual([]);
  });

  it("R4b GET shows each link's own question, and the not-recognised page for a bad or missing token", async () => {
    const { db, app } = await build();
    const unsubscribe = await call(app, "GET", "unsubscribe", await token("unsubscribe"));
    const stop = await unsubscribe.text();
    expect(stop).toContain("<h1>Stop emails about this wedding?</h1>");
    expect(titleOf(stop)).toBe("Stop emails about this wedding");
    const confirm = await call(app, "GET", "confirm", await token("confirm"));
    const ask = await confirm.text();
    expect(ask).toContain("<h1>Confirm your email?</h1>");
    expect(titleOf(ask)).toBe("Confirm your email");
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

  it("R4c refuses a confirm token that names an account link rather than an address", async () => {
    const { db, app } = await build();
    const res = await call(
      app,
      "POST",
      "confirm",
      await token("confirm", { to: { account: "acc_x" } }),
    );
    expect(res.status).toBe(400);
    expect(confirmations(db)).toEqual([]);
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
  });

  it("R4g says the confirming failed, and names no way to stop emails, when that write fails", async () => {
    const { db, app } = await build();
    const failing = failStatements(db, (q) => /email_confirmations/i.test(q) && /insert/i.test(q));
    const res = await call(app, "POST", "confirm", await token("confirm"));
    expect(failing.failed()).toBeGreaterThan(0);
    failing.restore();
    expect(res.status).toBe(500);
    const body = await res.text();
    expect(titleOf(body)).toBe("Something went wrong");
    expect(body).toContain("We could not confirm your email just now.");
    expect(body).not.toContain("remove your email address");
    expect(confirmations(db)).toEqual([]);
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
    expect(suppressions(db)).toHaveLength(1);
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
    expect(confirm).toContain("Until you confirm, we send no wedding emails to this address.");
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

  it("R7 twice writes one row, and turns the seat's own removal into an unsubscribe", async () => {
    const { db, app, hash } = await build();
    suppress(db, hash, "guest_removed_own", "gst_x");
    const t = await token("unsubscribe");
    expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
    expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
    expect(suppressions(db)).toEqual([{ guestId: "gst_x", reason: "unsubscribed" }]);
  });

  it("R8 a deleted guest's link stops the address wedding-wide, once", async () => {
    const { db, app } = await build();
    const t = await token("unsubscribe");
    db.delete(guests).where(eq(guests.id, "gst_x")).run();
    expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
    expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
    expect(suppressions(db)).toEqual([{ guestId: null, reason: "unsubscribed" }]);
  });

  it("R7b a repeat moves the stop's time on, so a link made in between is stopped too", async () => {
    const { db, app, hash } = await build();
    for (const guestId of ["gst_x", null]) {
      const t = await token("unsubscribe");
      if (guestId === null) db.delete(guests).where(eq(guests.id, "gst_x")).run();
      db.delete(emailSuppressions).run();
      suppress(db, hash, "unsubscribed", guestId);
      const before = Math.floor(Date.now() / 1000) * 1000;
      expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
      const rows = db.select().from(emailSuppressions).all();
      expect(rows).toHaveLength(1);
      expect(rows[0]!.createdAt.getTime()).toBeGreaterThanOrEqual(before);
    }
  });

  it("R8b a deleted guest's link stops the address wedding-wide though that guest had removed it", async () => {
    const { db, app, hash } = await build();
    suppress(db, hash, "guest_removed_own", "gst_x");
    db.insert(emailConfirmations).values({ weddingId: W, emailHash: hash, confirmedAt: NOW }).run();
    const t = await token("unsubscribe");
    db.delete(guests).where(eq(guests.id, "gst_x")).run();
    const res = await call(app, "POST", "unsubscribe", t);
    expect(await res.text()).toContain("<h1>Emails stopped</h1>");
    expect(suppressions(db)).toEqual([
      { guestId: null, reason: "guest_removed_own" },
      { guestId: null, reason: "unsubscribed" },
    ]);
    expect((await sendOnce(db)).calls).toEqual([]);
  });

  it("R9 a deleted wedding's link says nothing was there to change, and writes nothing", async () => {
    const { db, app } = await build();
    const links = [
      ["unsubscribe", await token("unsubscribe")],
      ["unsubscribe", await token("unsubscribe", { to: { account: "acc_x" } })],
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
          : "There was nothing here to stop, and nothing was changed.",
      );
      expect((await counted(link, "nothing")) - before).toBe(1);
    }
    expect(suppressions(db)).toEqual([]);
    expect(confirmations(db)).toEqual([]);
  });

  it("R10 confirm marks the address, a repeat with the later time; the next send delivers", async () => {
    const { db, app, hash } = await build();
    const first = await sendOnce(db);
    const confirmUrl = (first.calls[0]!.inputs[0]!.data as { confirmUrl: string }).confirmUrl;
    const res = await app.fetch(
      new Request(confirmUrl, { method: "POST", headers: { "cf-connecting-ip": TEST_CF_IP } }),
    );
    expect(res.status).toBe(200);
    const [row] = confirmations(db);
    expect(row).toMatchObject({ emailHash: hash });
    expect(db.select().from(emailConfirmationAsks).all()).toMatchObject([{ requests: 1 }]);
    const body = await res.text();
    expect(body).toContain("<h1>Thank you</h1>");
    expect(body).toContain("the next time your hosts send some");
    const stamped = new Date("2026-01-01T00:00:00Z");
    db.update(emailConfirmations)
      .set({ confirmedAt: stamped })
      .where(eq(emailConfirmations.emailHash, hash))
      .run();
    expect((await call(app, "POST", "confirm", await token("confirm"))).status).toBe(200);
    expect(confirmations(db)).toHaveLength(1);
    expect(confirmations(db)[0]!.confirmedAt.getTime()).toBeGreaterThan(stamped.getTime());
    const next = await sendOnce(db);
    expect(next.calls[0]!.inputs.map((i) => i.to)).toEqual([ADDRESS]);
  });

  it.each([
    ["it unsubscribed", "unsubscribed", "gst_y", true],
    ["its own seat removed it", "guest_removed_own", "gst_x", true],
    ["another seat removed it for itself", "guest_removed_own", "gst_y", false],
  ] as const)(
    "R10b confirming an address after %s: marks it, and promises mail only where none is stopped",
    async (_, reason, guestId, stopped) => {
      const { db, app, hash } = await build();
      suppress(db, hash, reason, guestId);
      const res = await call(app, "POST", "confirm", await token("confirm"));
      expect(res.status).toBe(200);
      const body = await res.text();
      expect(body.includes("<h1>Email confirmed, but emails are stopped</h1>")).toBe(stopped);
      expect(body.includes("open your invitation and go to “Wedding emails”")).toBe(stopped);
      expect(body.includes("is not there, save this address there again")).toBe(stopped);
      expect(body.includes("<h1>Thank you</h1>")).toBe(!stopped);
      expect(confirmations(db)).toHaveLength(1);
    },
  );

  it("R10c confirming says nothing of a stop made from the seat's account link", async () => {
    const answer = async (mailStoppedAt: Date | null) => {
      const { db, app } = await build();
      insertGuestAccountLink(db, {
        guestId: "gst_x",
        osnAccountId: "acc_x",
        osnProfileId: "usr_x",
        accountEmail: "account@example.test",
        mailStoppedAt,
      });
      return (await call(app, "POST", "confirm", await token("confirm"))).text();
    };
    expect(await answer(NOW)).toBe(await answer(null));
  });

  it("R11 one seat's unsubscribe holds when another seat removes and re-saves the address", async () => {
    const { db, app, hash } = await build();
    db.insert(emailConfirmations).values({ weddingId: W, emailHash: hash, confirmedAt: NOW }).run();
    expect((await call(app, "POST", "unsubscribe", await token("unsubscribe"))).status).toBe(200);
    const y = { guestId: "gst_y", weddingId: W, email: ADDRESS, rsvpClosed: false, optOuts: 0 };
    await Effect.runPromise(
      guestEmailService.removeOwn(y).pipe(Effect.provideService(DbService, db)),
    );
    await Effect.runPromise(
      guestEmailService.setOwn(y, ADDRESS).pipe(Effect.provideService(DbService, db)),
    );
    const { calls } = await sendOnce(db);
    expect(calls).toEqual([]);
  });

  const stops = (db: TestDb) =>
    Object.fromEntries(
      db
        .select({ guestId: guestAccountLinks.guestId, at: guestAccountLinks.mailStoppedAt })
        .from(guestAccountLinks)
        .all()
        .map((r) => [r.guestId, r.at]),
    );

  it("K5 K9 an account's unsubscribe stops each of its links in the wedding, no other account's, and writes no suppression", async () => {
    const { db, app } = await build();
    insertWedding(db, { id: "wed_other", slug: "other", displayName: "Other" });
    for (const [guestId, weddingId, osnAccountId] of [
      ["gst_x", W, "acc_x"],
      ["gst_second", W, "acc_x"],
      ["gst_z", W, "acc_other"],
      ["gst_elsewhere", "wed_other", "acc_x"],
    ] as const) {
      const familyId = guestId === "gst_x" ? "fam_a" : `fam_${guestId}`;
      if (guestId !== "gst_x") {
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
          .values({ id: guestId, familyId, firstName: guestId, createdAt: NOW, updatedAt: NOW })
          .run();
      }
      insertGuestAccountLink(db, {
        guestId,
        osnAccountId,
        osnProfileId: `usr_${guestId}`,
        accountEmail: `${osnAccountId}@example.test`,
      });
    }
    const t = await token("unsubscribe", { to: { account: "acc_x" } });
    const res = await call(app, "POST", "unsubscribe", t);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("<h1>Emails stopped</h1>");
    expect(body).toContain("You will get no more emails for this invitation.");
    expect(body).toContain("unlink your musubi account on your invitation, then link it again");
    expect(body).not.toContain("Start emails again");
    expect(suppressions(db)).toEqual([]);
    const after = stops(db);
    expect(after).toMatchObject({ gst_z: null, gst_elsewhere: null });
    expect(after.gst_x).toBeInstanceOf(Date);
    expect(after.gst_second).toEqual(after.gst_x!);

    const first = new Date("2026-01-01T00:00:00Z");
    db.update(guestAccountLinks)
      .set({ mailStoppedAt: first })
      .where(eq(guestAccountLinks.guestId, "gst_x"))
      .run();
    expect((await call(app, "POST", "unsubscribe", t)).status).toBe(200);
    expect(stops(db).gst_x).toEqual(first);
  });

  it.each([
    ["has no link", null],
    ["is linked to another account since", "acc_new"],
  ] as const)(
    "K9b an old email's unsubscribe stops the account's other seat and the seat it names, which %s",
    async (_, linkedTo) => {
      const { db, app, hash } = await build();
      db.insert(emailConfirmations)
        .values({ weddingId: W, emailHash: hash, confirmedAt: new Date("2026-12-01T00:00:00Z") })
        .run();
      insertGuestAccountLink(db, {
        guestId: "gst_y",
        osnAccountId: "acc_x",
        osnProfileId: "usr_x",
        accountEmail: "account@example.test",
      });
      if (linkedTo !== null) {
        insertGuestAccountLink(db, {
          guestId: "gst_x",
          osnAccountId: linkedTo,
          osnProfileId: "usr_new",
          accountEmail: "new@example.test",
        });
      }
      const t = await token("unsubscribe", { guestId: "gst_x", to: { account: "acc_x" } });
      expect(await (await call(app, "POST", "unsubscribe", t)).text()).toContain(
        "<h1>Emails stopped</h1>",
      );
      expect(stops(db).gst_y).toBeInstanceOf(Date);
      expect(suppressions(db)).toEqual([{ guestId: "gst_x", reason: "account_stopped" }]);
      const mailedTo = async () =>
        (await sendOnce(db, new Date())).calls.flatMap((c) => c.inputs.map((m) => m.to));
      expect(await mailedTo()).toEqual(linkedTo === null ? [] : ["new@example.test"]);

      db.delete(guestAccountLinks).where(eq(guestAccountLinks.guestId, "gst_x")).run();
      db.delete(emailSuppressions).run();
      const { result } = await sendOnce(db, new Date());
      expect(result.outcomes.filter((o) => o.guestId === "gst_x")).toEqual([
        { guestId: "gst_x", kind: "save_the_date", result: "skipped", reason: "unconfirmed" },
        { guestId: "gst_x", kind: "address_confirmation", result: "asked", reason: null },
      ]);
    },
  );

  it("K9c with the account unlinked, its unsubscribe stops the seat's own address for that seat alone", async () => {
    const { db, app, hash } = await build();
    db.insert(emailConfirmations).values({ weddingId: W, emailHash: hash, confirmedAt: NOW }).run();
    const t = await token("unsubscribe", { to: { account: "acc_x" } });
    for (let i = 0; i < 2; i += 1) {
      expect(await (await call(app, "POST", "unsubscribe", t)).text()).toContain(
        "<h1>Emails stopped</h1>",
      );
    }
    expect(suppressions(db)).toEqual([{ guestId: "gst_x", reason: "account_stopped" }]);
    const { calls, result } = await sendOnce(db);
    expect(calls.flatMap((c) => c.inputs.map((m) => m.to))).toEqual([ADDRESS]);
    expect(result.outcomes.map((o) => [o.guestId, o.result])).toEqual([
      ["gst_x", "skipped"],
      ["gst_y", "sent"],
    ]);
  });

  it("K9e with the account unlinked, its unsubscribe holds at an address the seat had before", async () => {
    const { db, app, hash } = await build();
    db.insert(emailConfirmations)
      .values({ weddingId: W, emailHash: hash, confirmedAt: new Date("2026-12-01T00:00:00Z") })
      .run();
    const address = (email: string | null, emailHash: string | null) =>
      db.update(guests).set({ email, emailHash }).where(eq(guests.id, "gst_x")).run();
    address(null, null);
    await call(
      app,
      "POST",
      "unsubscribe",
      await token("unsubscribe", { to: { account: "acc_x" } }),
    );
    address(ADDRESS, hash);
    const { result } = await sendOnce(db, new Date());
    expect(result.outcomes.map((o) => [o.guestId, o.kind, o.result, o.reason])).toEqual([
      ["gst_x", "save_the_date", "skipped", "same_address"],
      ["gst_y", "save_the_date", "sent", null],
    ]);
  });

  it("K9d with the account unlinked and no address on the seat, says nothing was there to stop", async () => {
    const { db, app } = await build();
    db.update(guests)
      .set({ email: null, emailHash: null, emailSource: null })
      .where(eq(guests.id, "gst_x"))
      .run();
    const before = await counted("unsubscribe", "nothing");
    const res = await call(
      app,
      "POST",
      "unsubscribe",
      await token("unsubscribe", { to: { account: "acc_x" } }),
    );
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).not.toContain("Emails stopped");
    expect(body).toContain("<h1>This link no longer applies</h1>");
    expect((await counted("unsubscribe", "nothing")) - before).toBe(1);
    expect(suppressions(db)).toEqual([]);
  });

  it("R13 no log line of a link holds its token, address, hash, seat or account", async () => {
    const { db, app, hash } = await build();
    const tokens = [
      ["unsubscribe", await token("unsubscribe")],
      ["unsubscribe", await token("unsubscribe", { to: { account: "acc_x" } })],
      ["confirm", await token("confirm")],
      ["confirm", "not-a-token"],
    ] as const;
    const lines = await captureLogs(async () => {
      for (const [link, t] of tokens) await call(app, "POST", link, t);
      const failing = failStatements(db, (q) => /^insert/i.test(q));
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
    for (const secret of [...tokens.map(([, t]) => t), ADDRESS, hash, "gst_x", "acc_x", W]) {
      expect(lines).not.toContain(secret);
    }
  });
});

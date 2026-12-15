import { describe, expect, it } from "bun:test";

import {
  emailConfirmations,
  emailSuppressions,
  families,
  guestAccountLinks,
  guests,
  weddings,
} from "@cire/db";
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
import { hashGuestEmail } from "../../src/services/email-suppression";
import { guestCommsService } from "../../src/services/guest-comms";
import { guestEmailService } from "../../src/services/guest-email";
import { failStatements, TEST_CF_IP } from "../test-helpers";
import { fakeKeyedEmail } from "../test-helpers/fake-keyed-email";
import { insertGuestAccountLink } from "../test-helpers/guest-account-link";
import { insertWedding } from "../test-helpers/wedding";

const SECRET = "guest-link-secret-for-tests-0123456789";
const W = "wed_links";
const NOW = new Date("2026-12-15T10:00:00Z");
const ADDRESS = "ada@example.test";

async function build(options: { secret?: string | null; maxRequests?: number } = {}) {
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
    guestCommsLinkLimiter: createRateLimiter({
      maxRequests: options.maxRequests ?? 1_000,
      windowMs: 60_000,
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
): Promise<Response> {
  return Promise.resolve(
    app.fetch(
      new Request(`http://localhost/api/guest-comms/${kind}?t=${encodeURIComponent(t)}`, {
        method,
        headers: { "cf-connecting-ip": TEST_CF_IP },
      }),
    ),
  );
}

const suppressions = (db: TestDb) =>
  db
    .select({ guestId: emailSuppressions.guestId, reason: emailSuppressions.reason })
    .from(emailSuppressions)
    .all();

const confirmations = (db: TestDb) => db.select().from(emailConfirmations).all();

async function sendOnce(db: TestDb) {
  const { calls, layer } = fakeKeyedEmail();
  const result = await Effect.runPromise(
    guestCommsService
      .send(
        {
          weddingId: W,
          kind: "save_the_date",
          households: "all",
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
          now: NOW,
        },
      )
      .pipe(Effect.provideService(DbService, db), Effect.provide(layer)),
  );
  return { calls, result };
}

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
    const first = await sendOnce(db);
    const input = first.calls[0]!.inputs[0]!;
    const url = new URL((input.data as { unsubscribeUrl: string }).unsubscribeUrl);
    const res = await app.fetch(
      new Request(url, { method: "POST", headers: { "cf-connecting-ip": TEST_CF_IP } }),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("save your address again");
    expect(suppressions(db)).toEqual([{ guestId: "gst_x", reason: "unsubscribed" }]);
    const second = await sendOnce(db);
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
    const third = await sendOnce(db);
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
      expect(await res.text()).toContain("Remove your email address on your invitation");
    }
    expect(suppressions(db)).toEqual([]);
    expect(confirmations(db)).toEqual([]);
  });

  it("R4b GET shows each link's own question, and the not-recognised page for a bad or missing token", async () => {
    const { db, app } = await build();
    const unsubscribe = await call(app, "GET", "unsubscribe", await token("unsubscribe"));
    expect(await unsubscribe.text()).toContain("Stop emails about this wedding?");
    const confirm = await call(app, "GET", "confirm", await token("confirm"));
    expect(await confirm.text()).toContain("Confirm your email?");
    for (const res of [
      await call(app, "GET", "unsubscribe", await token("confirm")),
      await app.handle(
        new Request("http://localhost/api/guest-comms/confirm", {
          headers: { "cf-connecting-ip": TEST_CF_IP },
        }),
      ),
    ]) {
      expect(res.status).toBe(400);
      expect(await res.text()).toContain("This link is not recognised");
    }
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
      await token("confirm", { to: { link: "gal_x" } }),
    );
    expect(res.status).toBe(400);
    expect(confirmations(db)).toEqual([]);
  });

  it("R4d answers 500 with no done page when the write fails", async () => {
    const { db, app } = await build();
    const failing = failStatements(db, (q) => /email_suppressions/i.test(q) && /insert/i.test(q));
    const res = await call(app, "POST", "unsubscribe", await token("unsubscribe"));
    expect(failing.failed()).toBeGreaterThan(0);
    failing.restore();
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("<h1>Done</h1>");
    expect(suppressions(db)).toEqual([]);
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
    for (const secret of [null, "x".repeat(31)]) {
      const { app } = await build({ secret });
      for (const method of ["GET", "POST"] as const) {
        expect((await call(app, method, "unsubscribe", await token("unsubscribe"))).status).toBe(
          503,
        );
      }
    }
  });

  it("R6 limits each address", async () => {
    const { app } = await build({ maxRequests: 1 });
    const t = await token("unsubscribe");
    expect((await call(app, "GET", "unsubscribe", t)).status).toBe(200);
    expect((await call(app, "POST", "unsubscribe", t)).status).toBe(429);
  });

  it("R7 twice writes one row, and turns the seat's own removal into an unsubscribe", async () => {
    const { db, app, hash } = await build();
    db.insert(emailSuppressions)
      .values({
        id: "sup_own",
        weddingId: W,
        emailHash: hash,
        guestId: "gst_x",
        reason: "guest_removed_own",
        createdAt: NOW,
      })
      .run();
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

  it("R9 a deleted wedding's link shows the done page and writes nothing", async () => {
    const { db, app } = await build();
    const unsubscribe = await token("unsubscribe");
    const confirm = await token("confirm");
    db.delete(weddings).where(eq(weddings.id, W)).run();
    expect((await call(app, "POST", "unsubscribe", unsubscribe)).status).toBe(200);
    expect((await call(app, "POST", "confirm", confirm)).status).toBe(200);
    expect(suppressions(db)).toEqual([]);
    expect(confirmations(db)).toEqual([]);
  });

  it("R10 confirm marks the address once; the next send delivers", async () => {
    const { db, app, hash } = await build();
    const first = await sendOnce(db);
    const confirmUrl = (first.calls[0]!.inputs[0]!.data as { confirmUrl: string }).confirmUrl;
    const res = await app.fetch(
      new Request(confirmUrl, { method: "POST", headers: { "cf-connecting-ip": TEST_CF_IP } }),
    );
    expect(res.status).toBe(200);
    const [row] = confirmations(db);
    expect(row).toMatchObject({ emailHash: hash, requests: 1 });
    expect(row!.confirmedAt).not.toBeNull();
    expect(await res.text()).toContain("<h1>Thank you</h1>");
    const stamped = new Date("2026-01-01T00:00:00Z");
    db.update(emailConfirmations)
      .set({ confirmedAt: stamped })
      .where(eq(emailConfirmations.emailHash, hash))
      .run();
    expect((await call(app, "POST", "confirm", await token("confirm"))).status).toBe(200);
    expect(confirmations(db)[0]!.confirmedAt).toEqual(stamped);
    const next = await sendOnce(db);
    expect(next.calls[0]!.inputs.map((i) => i.to)).toEqual([ADDRESS]);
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

  it("K5 K9 an account link's unsubscribe stops that link alone and writes no suppression", async () => {
    const { db, app } = await build();
    const linkId = insertGuestAccountLink(db, {
      guestId: "gst_x",
      osnAccountId: "acc_x",
      osnProfileId: "usr_x",
      accountEmail: "account@example.test",
    });
    const res = await call(
      app,
      "POST",
      "unsubscribe",
      await token("unsubscribe", { to: { link: linkId } }),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("musubi account");
    expect(suppressions(db)).toEqual([]);
    const [link] = db.select().from(guestAccountLinks).all();
    expect(link!.mailStoppedAt).not.toBeNull();

    const other = await call(
      app,
      "POST",
      "unsubscribe",
      await token("unsubscribe", { guestId: "gst_y", to: { link: linkId } }),
    );
    expect(other.status).toBe(200);
    expect(
      await call(app, "POST", "confirm", await token("confirm", { to: { link: linkId } })),
    ).toMatchObject({ status: 400 });
    expect(confirmations(db)).toEqual([]);
  });
});

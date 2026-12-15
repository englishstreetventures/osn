import { describe, expect, it } from "bun:test";

import {
  emailConfirmations,
  emailSuppressions,
  families,
  guestCommsLog,
  guests,
  weddings,
} from "@cire/db";
import { ACCOUNT_EMAIL_NOTICE } from "@cire/guest-email";
import { EmailError, renderTemplate, type EmailService, type SendEmailInput } from "@shared/email";
import { and, eq } from "drizzle-orm";
import { Cause, Effect, Exit, type Layer, Option } from "effect";

import { DbService } from "../../src/db";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { guestLinkKeysFor, openGuestLink } from "../../src/lib/guest-comms-links";
import { accountLinkService } from "../../src/services/account-link";
import { hashGuestEmail } from "../../src/services/email-suppression";
import {
  guestCommsService,
  type GuestCommsLinks,
  type GuestCommsOptions,
  type GuestCommsRequest,
} from "../../src/services/guest-comms";
import { guestEmailService } from "../../src/services/guest-email";
import { organiserSessionService } from "../../src/services/organiser-session";
import {
  beforeStatement,
  boundParameterCount,
  failStatements,
  recordStatements,
} from "../test-helpers";
import { fakeKeyedEmail, unkeyedEmail } from "../test-helpers/fake-keyed-email";
import { accountEmails, insertGuestAccountLink } from "../test-helpers/guest-account-link";
import { insertWedding } from "../test-helpers/wedding";

const W = "wed_comms";
const NOW = new Date("2026-12-15T10:00:00Z");
const DAY_MS = 86_400_000;
const SECRET = "guest-link-secret-for-tests-0123456789";
const SENTINEL = "https://kind.example.test/save-the-date";
const LINKS: GuestCommsLinks = {
  apiOrigin: "https://api.example.test",
  keys: guestLinkKeysFor(SECRET)!,
  privacyNoticeUrl: "https://invite.example.test/privacy",
};

function freshDb(): TestDb {
  const db = createDb(":memory:");
  insertWedding(db, { id: W, slug: "ama-jonah", displayName: "Ama & Jonah" });
  return db;
}

let sequence = 0;
function household(
  db: TestDb,
  opts: { kind?: "guest" | "host"; withdrawn?: boolean; weddingId?: string } = {},
): string {
  sequence += 1;
  const id = `fam_${sequence}`;
  db.insert(families)
    .values({
      id,
      weddingId: opts.weddingId ?? W,
      publicId: `PUB-${sequence}`,
      familyName: `Family ${sequence}`,
      kind: opts.kind ?? "guest",
      deactivatedAt: opts.withdrawn ? NOW : null,
      createdAt: NOW,
      updatedAt: NOW,
    })
    .run();
  return id;
}

async function seat(
  db: TestDb,
  familyId: string,
  email: string | null,
  opts: { hostAdded?: boolean; weddingId?: string } = {},
): Promise<string> {
  sequence += 1;
  const id = `gst_${String(sequence).padStart(5, "0")}`;
  db.insert(guests)
    .values({
      id,
      familyId,
      firstName: `Guest ${sequence}`,
      sortOrder: sequence,
      email,
      emailHash: email ? await hashGuestEmail(opts.weddingId ?? W, email) : null,
      emailSource: email ? (opts.hostAdded ? "organiser_attested" : "guest") : null,
      createdAt: NOW,
      updatedAt: NOW,
    })
    .run();
  return id;
}

async function confirmed(db: TestDb, email: string, weddingId = W): Promise<void> {
  db.insert(emailConfirmations)
    .values({
      weddingId,
      emailHash: await hashGuestEmail(weddingId, email),
      confirmedAt: new Date(NOW.getTime() - DAY_MS),
    })
    .run();
}

async function suppress(
  db: TestDb,
  email: string,
  reason: "guest_removed" | "guest_removed_own" | "unsubscribed",
  guestId: string | null,
): Promise<void> {
  db.insert(emailSuppressions)
    .values({
      id: crypto.randomUUID(),
      weddingId: W,
      emailHash: await hashGuestEmail(W, email),
      guestId,
      reason,
      createdAt: NOW,
    })
    .run();
}

const request = (over: Partial<GuestCommsRequest> = {}): GuestCommsRequest => ({
  weddingId: W,
  kind: "save_the_date",
  households: "all",
  compose: () => ({ template: "guest-address-confirmation", data: { confirmUrl: SENTINEL } }),
  ...over,
});

const provided = <A, E>(
  db: TestDb,
  layer: Layer.Layer<EmailService>,
  effect: Effect.Effect<A, E, DbService | EmailService>,
) => effect.pipe(Effect.provideService(DbService, db), Effect.provide(layer));

const options = (over: Partial<GuestCommsOptions> = {}): GuestCommsOptions => ({
  links: LINKS,
  now: NOW,
  timeout: "30 millis",
  ...over,
});

function send(
  db: TestDb,
  layer: Layer.Layer<EmailService>,
  req = request(),
  opts: Partial<GuestCommsOptions> = {},
) {
  return Effect.runPromise(provided(db, layer, guestCommsService.send(req, options(opts))));
}

function sendExit(
  db: TestDb,
  layer: Layer.Layer<EmailService>,
  req = request(),
  opts: Partial<GuestCommsOptions> = {},
) {
  return Effect.runPromiseExit(provided(db, layer, guestCommsService.send(req, options(opts))));
}

function preview(
  db: TestDb,
  layer: Layer.Layer<EmailService>,
  req = request(),
  opts: Partial<GuestCommsOptions> = {},
) {
  return Effect.runPromise(provided(db, layer, guestCommsService.preview(req, options(opts))));
}

const logFor = (db: TestDb, guestId: string) =>
  db
    .select({
      kind: guestCommsLog.kind,
      result: guestCommsLog.result,
      reason: guestCommsLog.reason,
      via: guestCommsLog.viaAccount,
    })
    .from(guestCommsLog)
    .where(eq(guestCommsLog.guestId, guestId))
    .all()
    .toSorted((a, b) => a.kind.localeCompare(b.kind));

const isKindMail = (input: SendEmailInput) =>
  input.template === "guest-address-confirmation" && input.data.confirmUrl === SENTINEL;
const isConfirmation = (input: SendEmailInput) =>
  input.template === "guest-address-confirmation" && input.data.confirmUrl !== SENTINEL;
const sentTo = (calls: readonly { inputs: readonly SendEmailInput[] }[]) =>
  calls.flatMap((c) => c.inputs.map((i) => i.to));

const confirmationRow = async (db: TestDb, email: string) =>
  db
    .select()
    .from(emailConfirmations)
    .where(
      and(
        eq(emailConfirmations.weddingId, W),
        eq(emailConfirmations.emailHash, await hashGuestEmail(W, email)),
      ),
    )
    .all()[0];

describe("guestCommsService.send — who is mailed", () => {
  it("F1 skips an address the wedding suppressed, whichever seat holds it", async () => {
    const db = freshDb();
    const a = await seat(db, household(db), "ada@example.test");
    await confirmed(db, "ada@example.test");
    await suppress(db, "ada@example.test", "guest_removed", null);
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(calls).toEqual([]);
    expect(logFor(db, a)).toEqual([
      { kind: "save_the_date", result: "skipped", reason: "suppressed", via: false },
    ]);
  });

  it("F2 binds a seat's own opt-out to that seat alone", async () => {
    const db = freshDb();
    const home = household(db);
    const x = await seat(db, home, "shared@example.test");
    const z = await seat(db, home, "shared@example.test");
    await confirmed(db, "shared@example.test");
    await suppress(db, "shared@example.test", "guest_removed_own", x);
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(sentTo(calls)).toEqual(["shared@example.test"]);
    expect(logFor(db, x)[0]).toMatchObject({ result: "skipped", reason: "suppressed" });
    expect(logFor(db, z)[0]).toMatchObject({ result: "sent", reason: null });
  });

  it("F3 F4 never mails the hosts' preview household or a withdrawn one", async () => {
    const db = freshDb();
    const host = await seat(db, household(db, { kind: "host" }), "host@example.test");
    const gone = await seat(db, household(db, { withdrawn: true }), "gone@example.test");
    await confirmed(db, "host@example.test");
    await confirmed(db, "gone@example.test");
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(calls).toEqual([]);
    expect(logFor(db, host)[0]).toMatchObject({ result: "skipped", reason: "host_preview" });
    expect(logFor(db, gone)[0]).toMatchObject({ result: "skipped", reason: "withdrawn" });
  });

  it("F5 sends a confirmed address the composed email and logs it sent", async () => {
    const db = freshDb();
    const a = await seat(db, household(db), "ada@example.test");
    await confirmed(db, "ada@example.test");
    const { calls, layer } = fakeKeyedEmail();
    const result = await send(db, layer);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.inputs.map(isKindMail)).toEqual([true]);
    expect(logFor(db, a)).toEqual([
      { kind: "save_the_date", result: "sent", reason: null, via: false },
    ]);
    expect(result.delivery).toEqual({ state: "on" });
    expect(result.outcomes).toEqual([
      { guestId: a, kind: "save_the_date", result: "sent", reason: null },
    ]);
  });

  it("F6 asks an unconfirmed address to confirm in place of the email, and records the ask", async () => {
    const db = freshDb();
    const a = await seat(db, household(db), "ada@example.test");
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(calls[0]!.inputs.map(isConfirmation)).toEqual([true]);
    expect(logFor(db, a)).toEqual([
      { kind: "address_confirmation", result: "sent", reason: null, via: false },
      { kind: "save_the_date", result: "skipped", reason: "unconfirmed", via: false },
    ]);
    expect(await confirmationRow(db, "ada@example.test")).toMatchObject({
      requests: 1,
      requestedAt: new Date(Math.floor(NOW.getTime() / 1000) * 1000),
      confirmedAt: null,
    });
  });

  it("F7 asks again only after 7 days, and 3 times in all", async () => {
    const db = freshDb();
    await seat(db, household(db), "ada@example.test");
    const { calls, layer } = fakeKeyedEmail();
    const at = (days: number) => ({ now: new Date(NOW.getTime() + days * DAY_MS) });
    for (const days of [0, 6, 7, 13, 14, 21, 28]) await send(db, layer, request(), at(days));
    expect(calls.map((c) => c.inputs.filter(isConfirmation).length)).toEqual([1, 1, 1]);
    expect(await confirmationRow(db, "ada@example.test")).toMatchObject({ requests: 3 });
  });

  it("F7b F7c the guest's own save resets the count, but not the 7-day spacing", async () => {
    const db = freshDb();
    const a = await seat(db, household(db), "ada@example.test");
    const { calls, layer } = fakeKeyedEmail();
    for (const days of [0, 7, 14]) {
      await send(db, layer, request(), { now: new Date(NOW.getTime() + days * DAY_MS) });
    }
    expect(calls).toHaveLength(3);
    await Effect.runPromise(
      guestEmailService
        .setOwn(
          { guestId: a, weddingId: W, email: null, rsvpClosed: false, optOuts: 0 },
          "ada@example.test",
        )
        .pipe(Effect.provideService(DbService, db)),
    );
    expect(await confirmationRow(db, "ada@example.test")).toMatchObject({ requests: 0 });
    await send(db, layer, request(), { now: new Date(NOW.getTime() + 20 * DAY_MS) });
    expect(calls).toHaveLength(3);
    await send(db, layer, request(), { now: new Date(NOW.getTime() + 21 * DAY_MS) });
    expect(calls).toHaveLength(4);
  });

  it("F8 mails an address once per household, and asks it to confirm once per send", async () => {
    const db = freshDb();
    const home = household(db);
    const a = await seat(db, home, "shared@example.test");
    const b = await seat(db, home, "shared@example.test");
    const other = await seat(db, household(db), "shared@example.test");
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(calls[0]!.inputs).toHaveLength(1);
    expect(logFor(db, a).map((r) => r.reason)).toEqual([null, "unconfirmed"]);
    expect(logFor(db, b)).toEqual([
      { kind: "save_the_date", result: "skipped", reason: "same_address", via: false },
    ]);
    expect(logFor(db, other)).toEqual([
      { kind: "save_the_date", result: "skipped", reason: "unconfirmed", via: false },
    ]);

    await confirmed(db, "solo@example.test");
    const pair = household(db);
    await seat(db, pair, "solo@example.test");
    const twin = await seat(db, pair, "solo@example.test");
    const second = fakeKeyedEmail();
    await send(db, second.layer, request({ households: [pair] }));
    expect(second.calls[0]!.inputs.map((i) => i.to)).toEqual(["solo@example.test"]);
    expect(logFor(db, twin)[0]).toMatchObject({ reason: "same_address" });
  });

  it("F17 F18 reaches only the named households of a live wedding", async () => {
    const db = freshDb();
    insertWedding(db, { id: "wed_other", slug: "other", displayName: "Other" });
    const theirs = household(db, { weddingId: "wed_other" });
    await seat(db, theirs, "theirs@example.test", { weddingId: "wed_other" });
    await confirmed(db, "theirs@example.test", "wed_other");
    const mine = household(db);
    const a = await seat(db, mine, "ada@example.test");
    const b = await seat(db, household(db), "bo@example.test");
    await confirmed(db, "ada@example.test");
    await confirmed(db, "bo@example.test");
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer, request({ households: [mine, theirs] }));
    expect(sentTo(calls)).toEqual(["ada@example.test"]);
    expect(logFor(db, b)).toEqual([]);

    db.update(weddings).set({ deletedAt: NOW }).where(eq(weddings.id, W)).run();
    const deleted = fakeKeyedEmail();
    const result = await send(db, deleted.layer);
    expect(deleted.calls).toEqual([]);
    expect(result.outcomes).toEqual([]);
    expect(logFor(db, a)).toHaveLength(1);
  });

  it("F8b logs each skipped seat under its own reason, and answers in seat order", async () => {
    const db = freshDb();
    const home = household(db);
    const mailed = await seat(db, home, "ada@example.test");
    const again = await seat(db, home, "ada@example.test");
    const stopped = await seat(db, household(db), "cy@example.test");
    await confirmed(db, "ada@example.test");
    await confirmed(db, "cy@example.test");
    await suppress(db, "cy@example.test", "unsubscribed", stopped);
    const { layer } = fakeKeyedEmail();
    const result = await send(db, layer);
    expect(logFor(db, again)).toEqual([
      { kind: "save_the_date", result: "skipped", reason: "same_address", via: false },
    ]);
    expect(logFor(db, stopped)).toEqual([
      { kind: "save_the_date", result: "skipped", reason: "suppressed", via: false },
    ]);
    expect(result.outcomes.map((o) => o.guestId)).toEqual([mailed, again, stopped]);
  });

  it("F5b composes each email for its own seat and household", async () => {
    const db = freshDb();
    const home = household(db);
    const a = await seat(db, home, "ada@example.test");
    await confirmed(db, "ada@example.test");
    const seen: unknown[] = [];
    const { layer } = fakeKeyedEmail();
    await send(
      db,
      layer,
      request({
        compose: (target) => {
          seen.push(target);
          return { template: "guest-address-confirmation", data: { confirmUrl: SENTINEL } };
        },
      }),
    );
    expect(seen).toEqual([{ guestId: a, familyId: home }]);
  });

  it("F6b sends no ask that another send claimed first, and logs the seat unconfirmed", async () => {
    const db = freshDb();
    const b = await seat(db, household(db), "bo@example.test");
    const hash = await hashGuestEmail(W, "bo@example.test");
    beforeStatement(db, /^insert into "email_confirmations"/i, () => {
      db.insert(emailConfirmations)
        .values({ weddingId: W, emailHash: hash, requestedAt: NOW, requests: 1 })
        .run();
    });
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(calls.flatMap((c) => c.inputs).filter(isConfirmation)).toEqual([]);
    expect(logFor(db, b)).toEqual([
      { kind: "save_the_date", result: "skipped", reason: "unconfirmed", via: false },
    ]);
  });

  it("counts a seat with no address and logs nothing for it", async () => {
    const db = freshDb();
    const none = await seat(db, household(db), null);
    const { layer } = fakeKeyedEmail();
    const result = await send(db, layer);
    expect(result.noAddress).toBe(1);
    expect(logFor(db, none)).toEqual([]);
  });
});

describe("guestCommsService.send — what every email carries", () => {
  it("F13 F14 an unsubscribe link and header naming the seat and address, the privacy notice, and who gave the address", async () => {
    const db = freshDb();
    const own = await seat(db, household(db), "ada@example.test");
    const added = await seat(db, household(db), "bo@example.test", { hostAdded: true });
    await confirmed(db, "ada@example.test");
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    const keys = await LINKS.keys();
    const byTo = new Map(calls[0]!.inputs.map((i) => [i.to, i]));
    for (const [to, guestId, hostAdded] of [
      ["ada@example.test", own, false],
      ["bo@example.test", added, true],
    ] as const) {
      const input = byTo.get(to)!;
      const out = renderTemplate(input.template, input.data as never);
      const unsubscribe = (input.data as { unsubscribeUrl: string }).unsubscribeUrl;
      expect(out.text).toContain(unsubscribe);
      expect((input.data as { weddingName: string }).weddingName).toBe("Ama & Jonah");
      expect(out.headers?.["List-Unsubscribe"]).toBe(`<${unsubscribe}>`);
      expect(out.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
      expect(out.text).toContain(LINKS.privacyNoticeUrl);
      expect(out.text.includes("hosts added this address")).toBe(hostAdded);
      const token = new URL(unsubscribe).searchParams.get("t")!;
      expect(unsubscribe.startsWith(`${LINKS.apiOrigin}/api/guest-comms/unsubscribe?t=`)).toBe(
        true,
      );
      expect(await openGuestLink(keys.unsubscribe, token)).toEqual({
        weddingId: W,
        guestId,
        to: { address: await hashGuestEmail(W, to) },
      });
    }
    const confirmUrl = (byTo.get("bo@example.test")!.data as { confirmUrl: string }).confirmUrl;
    expect(
      await openGuestLink(keys.confirm, new URL(confirmUrl).searchParams.get("t")!),
    ).toMatchObject({ guestId: added });
  });

  it("F15 keeps no address, hash or token in the log", async () => {
    const db = freshDb();
    await seat(db, household(db), "ada@example.test");
    await seat(db, household(db), "bo@example.test");
    await confirmed(db, "ada@example.test");
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    const dump = JSON.stringify(db.select().from(guestCommsLog).all());
    for (const secret of [
      "ada@example.test",
      "bo@example.test",
      await hashGuestEmail(W, "ada@example.test"),
      ...calls[0]!.inputs.map((i) =>
        new URL((i.data as { unsubscribeUrl: string }).unsubscribeUrl).searchParams.get("t")!,
      ),
    ]) {
      expect(dump).not.toContain(secret);
    }
  });
});

describe("guestCommsService.send — delivery off", () => {
  it("F9 with no keyed transport: sends nothing, asks nothing, logs not_sent", async () => {
    const db = freshDb();
    const a = await seat(db, household(db), "ada@example.test");
    const b = await seat(db, household(db), "bo@example.test");
    await confirmed(db, "ada@example.test");
    const { sent, layer } = unkeyedEmail();
    const result = await send(db, layer);
    expect(sent).toEqual([]);
    expect(result.delivery).toEqual({ state: "off", missing: "transport" });
    expect(logFor(db, a)).toEqual([
      { kind: "save_the_date", result: "not_sent", reason: "delivery_off", via: false },
    ]);
    expect(logFor(db, b)).toEqual([
      { kind: "address_confirmation", result: "not_sent", reason: "delivery_off", via: false },
      { kind: "save_the_date", result: "skipped", reason: "unconfirmed", via: false },
    ]);
    expect(await confirmationRow(db, "bo@example.test")).toBeUndefined();
  });

  it("F9b with delivery off still logs each skipped seat under its reason", async () => {
    const db = freshDb();
    const c = await seat(db, household(db), "cy@example.test");
    await suppress(db, "cy@example.test", "unsubscribed", c);
    const { layer } = unkeyedEmail();
    await send(db, layer);
    expect(logFor(db, c)).toEqual([
      { kind: "save_the_date", result: "skipped", reason: "suppressed", via: false },
    ]);
  });

  it("F10 with no link key: the same, and says why", async () => {
    const db = freshDb();
    await seat(db, household(db), "ada@example.test");
    const { calls, layer } = fakeKeyedEmail();
    const result = await send(db, layer, request(), { links: null });
    expect(calls).toEqual([]);
    expect(result.delivery).toEqual({ state: "off", missing: "links" });
  });
});

describe("guestCommsService.send — what the provider answers", () => {
  async function many(db: TestDb, count: number, confirm = true): Promise<string[]> {
    const home = household(db);
    const ids: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const address = `guest${String(i).padStart(4, "0")}@example.test`;
      ids.push(await seat(db, i % 3 === 0 ? household(db) : home, address));
      if (confirm) await confirmed(db, address);
    }
    return ids;
  }
  const results = (db: TestDb) =>
    db
      .select({ result: guestCommsLog.result, reason: guestCommsLog.reason })
      .from(guestCommsLog)
      .all()
      .reduce<Record<string, number>>((acc, r) => {
        const key = `${r.result}/${r.reason ?? ""}`;
        acc[key] = (acc[key] ?? 0) + 1;
        return acc;
      }, {});

  it("F19 sends 150 addresses in two keyed batches, one after the other", async () => {
    const db = freshDb();
    await many(db, 150);
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(calls.map((c) => c.inputs.length)).toEqual([100, 50]);
    const [first, second] = calls.map((c) => c.idempotencyKey);
    expect(first).toMatch(/^guest-comms\/[0-9a-f-]{36}\/0$/);
    expect(second).toBe(first!.replace(/\/0$/, "/1"));
    expect(results(db)).toEqual({ "sent/": 150 });
  });

  it("F11 F12 a refused batch fails its rows and releases its asks; the next batch still goes; a refused address fails alone", async () => {
    const db = freshDb();
    await many(db, 150, false);
    const { calls, layer } = fakeKeyedEmail((call, inputs) =>
      call === 0
        ? new EmailError({ reason: "dispatch_failed", status: 422 })
        : { accepted: inputs.length - 1, refused: 1, refusedIndexes: [3] },
    );
    await send(db, layer);
    expect(calls).toHaveLength(2);
    expect(results(db)).toEqual({
      "skipped/unconfirmed": 150,
      "failed/dispatch_failed": 100,
      "failed/refused": 1,
      "sent/": 49,
    });
    const asks = db.select().from(emailConfirmations).all();
    expect(asks.filter((r) => r.requestedAt === null && r.requests === 0)).toHaveLength(101);
    expect(asks.filter((r) => r.requests === 1)).toHaveLength(49);
  });

  it("F11b a release leaves an ask another send made since", async () => {
    const db = freshDb();
    await seat(db, household(db), "ada@example.test");
    const hash = await hashGuestEmail(W, "ada@example.test");
    const later = new Date(NOW.getTime() + 60_000);
    beforeStatement(db, /^update "email_confirmations"/i, () => {
      db.update(emailConfirmations)
        .set({ requestedAt: later })
        .where(eq(emailConfirmations.emailHash, hash))
        .run();
    });
    const { layer } = fakeKeyedEmail(
      () => new EmailError({ reason: "dispatch_failed", status: 400 }),
    );
    await send(db, layer);
    expect(await confirmationRow(db, "ada@example.test")).toMatchObject({
      requestedAt: new Date(Math.floor(later.getTime() / 1000) * 1000),
      requests: 1,
    });
  });

  it("F22 stops at a rate limit: that batch and every later one not sent, one call, asks released", async () => {
    const db = freshDb();
    await many(db, 150, false);
    const { calls, layer } = fakeKeyedEmail(
      () => new EmailError({ reason: "rate_limited", status: 429 }),
    );
    const result = await send(db, layer);
    expect(calls).toHaveLength(1);
    expect(results(db)).toEqual({
      "skipped/unconfirmed": 150,
      "not_sent/rate_limited": 150,
    });
    expect(
      db
        .select()
        .from(emailConfirmations)
        .all()
        .every((r) => r.requests === 0),
    ).toBe(true);
    expect(result.outcomes.filter((o) => o.reason === "rate_limited")).toHaveLength(150);
  });

  it("F23 retries an unanswered batch once under the same key, then leaves it unknown and stops", async () => {
    const db = freshDb();
    await many(db, 150, false);
    const { calls, layer } = fakeKeyedEmail(() => "hang");
    await send(db, layer);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.idempotencyKey).toBe(calls[0]!.idempotencyKey);
    expect(calls[1]!.inputs).toEqual(calls[0]!.inputs);
    expect(results(db)).toEqual({
      "skipped/unconfirmed": 150,
      "unknown/timeout": 100,
      "not_sent/send_stopped": 50,
    });
    const asks = db.select().from(emailConfirmations).all();
    expect(asks.filter((r) => r.requests === 1)).toHaveLength(100);
  });

  it("treats a 5xx as unknown and an unreachable API as unknown", async () => {
    for (const [error, reason] of [
      [new EmailError({ reason: "dispatch_failed", status: 503 }), "dispatch_failed"],
      [new EmailError({ reason: "api_unreachable" }), "api_unreachable"],
    ] as const) {
      const db = freshDb();
      const a = await seat(db, household(db), "ada@example.test");
      await confirmed(db, "ada@example.test");
      const { calls, layer } = fakeKeyedEmail(() => error);
      await send(db, layer);
      expect(calls).toHaveLength(2);
      expect(logFor(db, a)[0]).toMatchObject({ result: "unknown", reason });
    }
  });

  it.each([
    [
      "a rate limit named without a status",
      new EmailError({ reason: "rate_limited" }),
      1,
      "not_sent",
      "rate_limited",
    ],
    [
      "a 429",
      new EmailError({ reason: "dispatch_failed", status: 429 }),
      1,
      "not_sent",
      "rate_limited",
    ],
    ["a render failure", new EmailError({ reason: "render_failed" }), 1, "failed", "render_failed"],
    [
      "a 400",
      new EmailError({ reason: "dispatch_failed", status: 400 }),
      1,
      "failed",
      "dispatch_failed",
    ],
    [
      "a 422",
      new EmailError({ reason: "dispatch_failed", status: 422 }),
      1,
      "failed",
      "dispatch_failed",
    ],
    [
      "a refusal with no status",
      new EmailError({ reason: "dispatch_failed" }),
      1,
      "failed",
      "dispatch_failed",
    ],
    [
      "a 409",
      new EmailError({ reason: "dispatch_failed", status: 409 }),
      2,
      "unknown",
      "dispatch_failed",
    ],
    [
      "a 500",
      new EmailError({ reason: "dispatch_failed", status: 500 }),
      2,
      "unknown",
      "dispatch_failed",
    ],
    ["a defect in the transport", "die" as const, 2, "unknown", "dispatch_failed"],
  ])("F26 reads %s", async (_, answer, tries, result, reason) => {
    const db = freshDb();
    const a = await seat(db, household(db), "ada@example.test");
    await confirmed(db, "ada@example.test");
    const { calls, layer } = fakeKeyedEmail(() => answer);
    await send(db, layer);
    expect(calls).toHaveLength(tries);
    expect(logFor(db, a)).toEqual([
      { kind: "save_the_date", result: result as "sent", reason, via: false },
    ]);
  });

  it("F20 F24 stops when the log cannot be written, leaving a sent batch's rows unknown, never absent", async () => {
    const db = freshDb();
    const ids = await many(db, 150);
    const failing = failStatements(db, (sql) => /^update "guest_comms_log"/i.test(sql));
    const { calls, layer } = fakeKeyedEmail();
    const exit = await sendExit(db, layer);
    expect(Exit.isFailure(exit)).toBe(true);
    expect(
      Exit.isFailure(exit) ? Option.getOrThrow(Cause.findErrorOption(exit.cause)) : null,
    ).toMatchObject({ _tag: "GuestCommsWriteError", stage: "log" });
    expect(failing.failed()).toBe(1);
    expect(calls).toHaveLength(1);
    expect(results(db)).toEqual({ "unknown/": calls[0]!.inputs.length });
    expect(ids).toHaveLength(150);
  });

  it("F20c leaves an ask's row unknown when its result cannot be written", async () => {
    const db = freshDb();
    const b = await seat(db, household(db), "bo@example.test");
    failStatements(db, (sql) => /^update "guest_comms_log"/i.test(sql));
    const { calls, layer } = fakeKeyedEmail();
    await sendExit(db, layer);
    expect(calls).toHaveLength(1);
    expect(logFor(db, b)).toEqual([
      { kind: "address_confirmation", result: "unknown", reason: null, via: false },
      { kind: "save_the_date", result: "skipped", reason: "unconfirmed", via: false },
    ]);
  });

  it("F20b stops before any email when the asks cannot be claimed", async () => {
    const db = freshDb();
    await seat(db, household(db), "bo@example.test");
    const failing = failStatements(db, (sql) => /^insert into "email_confirmations"/i.test(sql));
    const { calls, layer } = fakeKeyedEmail();
    const exit = await sendExit(db, layer);
    expect(failing.failed()).toBe(1);
    expect(
      Exit.isFailure(exit) ? Option.getOrThrow(Cause.findErrorOption(exit.cause)) : null,
    ).toMatchObject({ _tag: "GuestCommsWriteError", stage: "claim" });
    expect(calls).toEqual([]);
  });

  it("F21 drops the row of a guest deleted mid-send and goes on", async () => {
    const db = freshDb();
    const gone = await seat(db, household(db), "gone@example.test");
    const stays = await seat(db, household(db), "stays@example.test");
    await confirmed(db, "gone@example.test");
    await confirmed(db, "stays@example.test");
    beforeStatement(db, /^insert into "guest_comms_log"/i, () => {
      db.delete(guests).where(eq(guests.id, gone)).run();
    });
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(calls).toHaveLength(1);
    expect(logFor(db, gone)).toEqual([]);
    expect(logFor(db, stays)[0]).toMatchObject({ result: "sent" });
  });

  it("F25 binds a fixed handful of parameters per statement at 1,000 addresses", async () => {
    const db = freshDb();
    await many(db, 1000, false);
    const statements = recordStatements(db);
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(calls).toHaveLength(10);
    const writes = statements.filter((s) => !/^select/i.test(s.sql));
    expect(writes.length).toBeGreaterThan(10);
    for (const s of statements) expect(boundParameterCount(s.sql)).toBeLessThanOrEqual(8);
  });
});

describe("guestCommsService.preview", () => {
  it("F16b counts an ask only where the send would make one: not at 3 asks, nor within 7 days", async () => {
    const db = freshDb();
    const later = new Date(NOW.getTime() + 30 * DAY_MS);
    const asked = async (email: string, requests: number, daysBeforeLater: number) =>
      db
        .insert(emailConfirmations)
        .values({
          weddingId: W,
          emailHash: await hashGuestEmail(W, email),
          requests,
          requestedAt: new Date(later.getTime() - daysBeforeLater * DAY_MS),
        })
        .run();
    for (const email of ["ada@example.test", "cy@example.test", "gil@example.test"]) {
      await seat(db, household(db), email);
      await confirmed(db, email);
    }
    await seat(db, household(db), "bo@example.test");
    await seat(db, household(db), "dee@example.test");
    await asked("dee@example.test", 3, 8);
    await seat(db, household(db), "eve@example.test");
    await asked("eve@example.test", 1, 1);
    await seat(db, household(db), "fay@example.test");
    await asked("fay@example.test", 2, 8);
    const { layer } = fakeKeyedEmail();
    const seen = await preview(db, layer, request(), { now: later });
    expect(seen.toSend).toBe(3);
    expect(seen.confirmationsToSend).toBe(2);
    expect(seen.skipped.unconfirmed).toBe(4);
  });

  it("F16 writes and sends nothing, and counts what the send then does", async () => {
    const db = freshDb();
    const home = household(db);
    await seat(db, home, "ada@example.test");
    await seat(db, home, "ada@example.test");
    await seat(db, household(db), "bo@example.test");
    await seat(db, household(db, { kind: "host" }), "host@example.test");
    await seat(db, household(db), null);
    await confirmed(db, "bo@example.test");
    const { calls, layer } = fakeKeyedEmail();
    const before = recordStatements(db);
    const seen = await preview(db, layer);
    expect(calls).toEqual([]);
    expect(before.filter((s) => !/^select/i.test(s.sql))).toEqual([]);
    expect(seen).toEqual({
      delivery: { state: "on" },
      toSend: 1,
      confirmationsToSend: 1,
      skipped: { suppressed: 0, host_preview: 1, withdrawn: 0, unconfirmed: 1, same_address: 1 },
      noAddress: 1,
      linkedAccount: 0,
    });
    await send(db, layer);
    expect(calls[0]!.inputs.filter(isKindMail)).toHaveLength(seen.toSend);
    expect(calls[0]!.inputs.filter(isConfirmation)).toHaveLength(seen.confirmationsToSend);
  });
});

describe("guestCommsService — a seat linked to a musubi account", () => {
  const linkedWorld = async (
    link: {
      accountEmail?: string | null;
      emailNoticeVersion?: string | null;
      mailStoppedAt?: Date | null;
    } = {},
    own: { email?: string | null; withdrawn?: boolean } = {},
  ) => {
    const db = freshDb();
    const home = household(db, { withdrawn: own.withdrawn });
    const email = own.email === undefined ? "seat@example.test" : own.email;
    const linked = await seat(db, home, email, { hostAdded: true });
    const linkId = insertGuestAccountLink(db, {
      guestId: linked,
      osnAccountId: "acc_ada",
      osnProfileId: "usr_ada",
      accountEmail: "account@example.test",
      ...link,
    });
    return { db, home, linked, linkId };
  };

  const stopFromLink = (db: TestDb, guestId: string, linkId: string) =>
    Effect.runPromise(
      guestCommsService
        .unsubscribe({ weddingId: W, guestId, to: { link: linkId } }, NOW)
        .pipe(Effect.provideService(DbService, db)),
    );
  const revoke = (db: TestDb) =>
    Effect.runPromise(
      organiserSessionService
        .revokeAllForProfile("usr_ada")
        .pipe(Effect.provideService(DbService, db)),
    );

  it("K4 mails the account's address alone, unasked, with an unsubscribe link naming the link", async () => {
    const { db, linked, linkId } = await linkedWorld();
    const { calls, layer } = fakeKeyedEmail();
    const result = await send(db, layer);
    expect(sentTo(calls)).toEqual(["account@example.test"]);
    const input = calls[0]!.inputs[0]!;
    expect(isKindMail(input)).toBe(true);
    expect((input.data as { hostAdded: boolean }).hostAdded).toBe(false);
    const token = new URL(
      (input.data as { unsubscribeUrl: string }).unsubscribeUrl,
    ).searchParams.get("t")!;
    expect(await openGuestLink((await LINKS.keys()).unsubscribe, token)).toEqual({
      weddingId: W,
      guestId: linked,
      to: { link: linkId },
    });
    expect(db.select().from(emailConfirmations).all()).toEqual([]);
    expect(logFor(db, linked)).toEqual([
      { kind: "save_the_date", result: "sent", reason: null, via: true },
    ]);
    expect(result.outcomes).toEqual([
      { guestId: linked, kind: "save_the_date", result: "linked_account", reason: null },
    ]);
  });

  it("K5 K5b tells the hosts only 'linked account', whatever happened and whatever the suppression list holds", async () => {
    const { db, linked } = await linkedWorld({ mailStoppedAt: NOW });
    await suppress(db, "account@example.test", "guest_removed_own", linked);
    const stopped = fakeKeyedEmail();
    const seen = await preview(db, stopped.layer);
    const result = await send(db, stopped.layer);
    expect(stopped.calls).toEqual([]);
    expect(logFor(db, linked)).toEqual([
      { kind: "save_the_date", result: "skipped", reason: "suppressed", via: true },
    ]);
    expect(result.outcomes).toEqual([
      { guestId: linked, kind: "save_the_date", result: "linked_account", reason: null },
    ]);
    expect(seen.linkedAccount).toBe(1);
    expect(seen.toSend).toBe(0);

    const open = await linkedWorld();
    await suppress(open.db, "account@example.test", "unsubscribed", null);
    const mailed = fakeKeyedEmail();
    const openSeen = await preview(open.db, mailed.layer);
    const openResult = await send(open.db, mailed.layer);
    expect(sentTo(mailed.calls)).toEqual(["account@example.test"]);
    expect(openSeen).toEqual(seen);
    expect(openResult.outcomes).toEqual([
      { guestId: open.linked, kind: "save_the_date", result: "linked_account", reason: null },
    ]);
  });

  it("K6 never folds a linked seat into an unlinked seat's address", async () => {
    const { db, home } = await linkedWorld();
    await seat(db, home, "account@example.test");
    await confirmed(db, "account@example.test");
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(sentTo(calls)).toEqual(["account@example.test", "account@example.test"]);
  });

  it("K7 K1b falls back to the seat's own address when the link kept none, or was made without the notice", async () => {
    for (const link of [{ accountEmail: null }, { emailNoticeVersion: null }]) {
      const { db, linked } = await linkedWorld(link);
      await confirmed(db, "seat@example.test");
      const { calls, layer } = fakeKeyedEmail();
      const result = await send(db, layer);
      expect(sentTo(calls)).toEqual(["seat@example.test"]);
      expect(logFor(db, linked)[0]).toMatchObject({ result: "sent", via: false });
      expect(result.outcomes[0]).toMatchObject({ result: "sent" });
    }
  });

  it.each([
    ["the account's address, confirmed", "account@example.test", true],
    ["another address, confirmed", "seat@example.test", true],
    ["another address, never confirmed", "seat@example.test", false],
    ["no address", null, false],
  ])(
    "K10 a stop from the link holds once a revoke clears the account's address: a seat with %s",
    async (_, email, isConfirmed) => {
      const world = async () => {
        const made = await linkedWorld({}, { email });
        if (email !== null && isConfirmed) await confirmed(made.db, email);
        return made;
      };
      const kept = await world();
      const { layer } = fakeKeyedEmail();
      const keptSeen = await preview(kept.db, layer);
      const keptResult = await send(kept.db, layer);

      const { db, linked, linkId } = await world();
      await stopFromLink(db, linked, linkId);
      await revoke(db);
      expect(accountEmails(db)).toEqual({ [linked]: null });
      const stopped = fakeKeyedEmail();
      expect(await preview(db, stopped.layer)).toEqual(keptSeen);
      const result = await send(db, stopped.layer);
      expect(stopped.calls).toEqual([]);
      expect(result).toEqual({
        ...keptResult,
        outcomes: [
          { guestId: linked, kind: "save_the_date", result: "linked_account", reason: null },
        ],
      });
      expect(keptSeen).toMatchObject({ linkedAccount: 1, noAddress: 0 });
      expect(result.noAddress).toBe(0);
      expect(logFor(db, linked)).toEqual([
        { kind: "save_the_date", result: "skipped", reason: "suppressed", via: true },
      ]);
    },
  );

  it("K11 a withdrawn household's linked seat reads the same to the hosts, stopped or not", async () => {
    const kept = await linkedWorld({}, { withdrawn: true });
    const stopped = await linkedWorld(
      { accountEmail: null, mailStoppedAt: NOW },
      { withdrawn: true },
    );
    for (const { db, linked } of [kept, stopped]) {
      const { calls, layer } = fakeKeyedEmail();
      expect(await preview(db, layer)).toMatchObject({ linkedAccount: 1, noAddress: 0 });
      const result = await send(db, layer);
      expect(calls).toEqual([]);
      expect(logFor(db, linked)).toEqual([
        { kind: "save_the_date", result: "skipped", reason: "withdrawn", via: true },
      ]);
      expect(result.outcomes).toEqual([
        { guestId: linked, kind: "save_the_date", result: "linked_account", reason: null },
      ]);
    }
  });

  it("K12 unlinking and linking again undoes a stop made from the link", async () => {
    const { db, home, linked, linkId } = await linkedWorld();
    await stopFromLink(db, linked, linkId);
    await revoke(db);
    await Effect.runPromise(
      Effect.gen(function* () {
        const seatLink = { familyId: home, guestId: linked, osnAccountId: "acc_ada" };
        yield* accountLinkService.unlink(seatLink);
        yield* accountLinkService.link({
          ...seatLink,
          osnProfileId: "usr_ada",
          emailNoticeVersion: ACCOUNT_EMAIL_NOTICE.version,
          accountEmail: "account@example.test",
        });
      }).pipe(Effect.provideService(DbService, db)),
    );
    const { calls, layer } = fakeKeyedEmail();
    await send(db, layer);
    expect(sentTo(calls)).toEqual(["account@example.test"]);
    expect(logFor(db, linked)).toEqual([
      { kind: "save_the_date", result: "sent", reason: null, via: true },
    ]);
  });
});

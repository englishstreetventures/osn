import { beforeAll, describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  emailConfirmations,
  emailSuppressions,
  events,
  guestAccountLinks,
  guests,
  rsvps,
  weddingHosts,
} from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { guestLinkKeysFor } from "../../src/lib/guest-comms-links";
import { CIRE_METRICS } from "../../src/metrics";
import { hashGuestEmail } from "../../src/services/email-suppression";
import { guestCommsService } from "../../src/services/guest-comms";
import { appRequest, failStatements, jsonBody } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { fakeKeyedEmail } from "../test-helpers/fake-keyed-email";
import { insertGuestAccountLink } from "../test-helpers/guest-account-link";
import { counterValue } from "../test-helpers/metrics-harness";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { guestNamed } from "../test-helpers/plus-one";
import { insertWedding } from "../test-helpers/wedding";

const OWNER = "usr_dev_bootstrap_owner";
const EDITOR = "usr_editor";
const VIEWER = "usr_viewer";
const STRANGER = "usr_stranger";
const W = BOOTSTRAP_WEDDING_ID;
const ADDRESS = "bo@example.test";
const ACCOUNT_ADDRESS = "account@example.test";

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

async function build(options: { maxRequests?: number } = {}) {
  const db = createDb(":memory:");
  seedDb(db);
  const now = new Date();
  for (const [osnProfileId, role] of [
    [EDITOR, "editor"],
    [VIEWER, "viewer"],
  ] as const) {
    db.insert(weddingHosts)
      .values({
        id: `whost_${role}`,
        weddingId: W,
        osnProfileId,
        addedByOsnProfileId: OWNER,
        role,
        createdAt: now,
      })
      .run();
  }
  insertWedding(db, {
    id: "wed_other",
    slug: "other-wedding",
    displayName: "Other Wedding",
    owners: [STRANGER],
  });
  const bo = guestNamed(db, "Bo").id;
  const emailHash = await hashGuestEmail(W, ADDRESS);
  db.update(guests)
    .set({ email: ADDRESS, emailHash, emailSource: "guest" })
    .where(eq(guests.id, bo))
    .run();
  db.insert(emailConfirmations).values({ weddingId: W, emailHash, confirmedAt: now }).run();
  const app = createApp(db, {
    osnTestKey: auth.key,
    guestLinkLimiter: createRateLimiter({
      maxRequests: options.maxRequests ?? 1_000,
      windowMs: 60_000,
    }),
  });
  const link = (mailStoppedAt: Date | null = null) =>
    insertGuestAccountLink(db, {
      guestId: bo,
      osnAccountId: "acc_linker",
      osnProfileId: "usr_linker",
      accountEmail: ACCOUNT_ADDRESS,
      mailStoppedAt,
    });
  const remove = async (as: string | undefined, guestId = bo, weddingId = W) =>
    appRequest(app, `/api/organiser/weddings/${weddingId}/guests/${guestId}/account-link`, {
      method: "DELETE",
      headers: as ? { Authorization: `Bearer ${await auth.sign(as)}` } : {},
    });
  return { db, app, bo, emailHash, link, remove };
}

const links = (db: TestDb) => db.select().from(guestAccountLinks).all();
const confirmations = (db: TestDb) => db.select().from(emailConfirmations).all();
const suppressions = (db: TestDb) =>
  db
    .select({ guestId: emailSuppressions.guestId, reason: emailSuppressions.reason })
    .from(emailSuppressions)
    .all();

async function sendTo(db: TestDb, familyId: string) {
  const { calls, layer } = fakeKeyedEmail();
  await Effect.runPromise(
    guestCommsService
      .send(
        {
          weddingId: W,
          kind: "save_the_date",
          households: [familyId],
          hostOsnProfileId: OWNER,
          compose: () => ({
            template: "guest-address-confirmation",
            data: { confirmUrl: "https://kind.example.test" },
          }),
        },
        {
          links: {
            apiOrigin: "http://localhost",
            keys: guestLinkKeysFor("guest-link-secret-for-tests-0123456789")!,
            privacyNoticeUrl: "https://invite.example.test/privacy",
          },
        },
      )
      .pipe(Effect.provideService(DbService, db), Effect.provide(layer)),
  );
  return calls.flatMap((c) =>
    c.inputs.map((i) => ({
      to: i.to,
      asks: (i.data as { confirmUrl: string }).confirmUrl !== "https://kind.example.test",
    })),
  );
}

describe("DELETE /api/organiser/weddings/:weddingId/guests/:guestId/account-link", () => {
  it.each([OWNER, EDITOR])("lets an owner or an editor remove a seat's link: %s", async (host) => {
    const { db, bo, link, remove } = await build();
    link();
    const event = db.select({ id: events.id }).from(events).get()!.id;
    db.delete(rsvps).run();
    db.insert(rsvps)
      .values({
        id: "rsvp_bo",
        guestId: bo,
        eventId: event,
        status: "attending",
        submittedByGuestId: bo,
        submittedViaLink: true,
        createdAt: new Date(),
      })
      .run();
    const before = await counterValue(CIRE_METRICS.accountLinkUnlinks, {
      result: "ok",
      by: "host",
    });
    const res = await remove(host);
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ linked: false, guestId: bo });
    expect(links(db)).toEqual([]);
    expect(db.select({ v: rsvps.submittedViaLink }).from(rsvps).all()).toEqual([{ v: false }]);
    expect(
      (await counterValue(CIRE_METRICS.accountLinkUnlinks, { result: "ok", by: "host" })) - before,
    ).toBe(1);
  });

  it("refuses everyone else, and a seat or wedding it does not know, and removes nothing", async () => {
    const { db, bo, link, remove } = await build();
    link();
    const refusals = [
      [await remove(undefined), 401, "unauthorised"],
      [await remove(VIEWER), 403, "read_only_role"],
      [await remove(STRANGER), 403, "forbidden"],
      [await remove(OWNER, bo, "wed_nowhere"), 404, "wedding_not_found"],
      [await remove(STRANGER, bo, "wed_other"), 404, "guest_not_found"],
      [await remove(OWNER, "gst_nobody"), 404, "guest_not_found"],
    ] as const;
    for (const [res, status, error] of refusals) {
      expect({ status: res.status, body: await jsonBody(res) }).toEqual({
        status,
        body: { error },
      });
    }
    expect(links(db)).toHaveLength(1);
    expect(confirmations(db)).toHaveLength(1);
  });

  it("limits each host", async () => {
    const { remove } = await build({ maxRequests: 1 });
    expect((await remove(OWNER)).status).toBe(200);
    expect((await remove(OWNER)).status).toBe(429);
    expect((await remove(EDITOR)).status).toBe(200);
  });

  it("answers and logs the same for a link, a stopped link and no link, with nothing of the account", async () => {
    const { db, bo, link, remove } = await build();
    const seen: { status: number; body: unknown; lines: string }[] = [];
    for (const arrange of [() => link(), () => link(new Date()), () => undefined]) {
      arrange();
      let res: Response | undefined;
      const lines = await captureLogs(async () => {
        res = await remove(OWNER);
      });
      seen.push({
        status: res!.status,
        body: await jsonBody(res!),
        lines: lines.replaceAll(/\[[\d:.]+\]|#\d+/g, ""),
      });
    }
    expect(seen[0]).toMatchObject({ status: 200, body: { linked: false, guestId: bo } });
    expect(seen[0]!.lines).toContain("account link removed by a host");
    expect(seen[1]).toEqual(seen[0]!);
    expect(seen[2]).toEqual(seen[0]!);
    for (const secret of ["acc_linker", "usr_linker", ACCOUNT_ADDRESS, ADDRESS, "stopped"]) {
      expect(JSON.stringify(seen)).not.toContain(secret);
    }
    expect(links(db)).toEqual([]);
  });

  it.each([null, new Date("2026-12-01T00:00:00Z")])(
    "asks the seat's own address to confirm afresh before any other email, stopped at %p or not",
    async (stoppedAt) => {
      const { db, link, remove } = await build();
      link(stoppedAt);
      const familyId = guestNamed(db, "Bo").familyId;
      expect((await remove(OWNER)).status).toBe(200);
      expect(confirmations(db)).toEqual([]);
      expect(suppressions(db)).toEqual([]);
      expect(await sendTo(db, familyId)).toEqual([{ to: ADDRESS, asks: true }]);
    },
  );

  it("keeps an unsubscribe at the seat's own address", async () => {
    const { db, bo, emailHash, link, remove } = await build();
    db.insert(emailSuppressions)
      .values({
        id: "sup_bo",
        weddingId: W,
        emailHash,
        guestId: bo,
        reason: "unsubscribed",
        createdAt: new Date(),
      })
      .run();
    link();
    const familyId = guestNamed(db, "Bo").familyId;
    expect((await remove(OWNER)).status).toBe(200);
    expect(suppressions(db)).toEqual([{ guestId: bo, reason: "unsubscribed" }]);
    expect(await sendTo(db, familyId)).toEqual([]);
  });

  it("leaves a seat with no link as it was", async () => {
    const { db, remove } = await build();
    expect((await remove(OWNER)).status).toBe(200);
    expect(confirmations(db)).toHaveLength(1);
  });

  it("answers 500 and removes nothing it can report when the delete fails", async () => {
    const { db, link, remove } = await build();
    link();
    const failing = failStatements(db, (q) => /^delete from "guest_account_links"/i.test(q));
    const res = await remove(OWNER);
    failing.restore();
    expect(res.status).toBe(500);
    expect(await jsonBody(res)).toEqual({ error: "Could not unlink account" });
    expect(links(db)).toHaveLength(1);
  });
});

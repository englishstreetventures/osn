import { beforeAll, describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  emailSuppressions,
  families,
  guestCommsLog,
  guests,
  weddingHosts,
} from "@cire/db";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";

import { createApp, type AppOptions } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import { createRateLimiter } from "../../src/middleware/rate-limit";
import { hashGuestEmail, mailboxKey } from "../../src/services/email-suppression";
import { appRequest, recordStatements } from "../test-helpers";
import { fakeKeyedEmail, unkeyedEmail } from "../test-helpers/fake-keyed-email";
import { insertGuestAccountLink } from "../test-helpers/guest-account-link";
import { instantOf } from "../test-helpers/instant";
import { counterValue } from "../test-helpers/metrics-harness";
import { makeOsnTestAuth, type OsnTestAuth } from "../test-helpers/osn-token";
import { insertWedding } from "../test-helpers/wedding";

const OWNER = "usr_dev_bootstrap_owner";
const EDITOR = "usr_editor";
const VIEWER = "usr_viewer";
const HELPER = "usr_helper";
const STRANGER = "usr_stranger";
const PREVIEW = (weddingId: string) => `/api/organiser/weddings/${weddingId}/invite-email/preview`;

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

function world(options: Partial<AppOptions> = {}) {
  const db = createDb(":memory:");
  seedDb(db);
  insertWedding(db, { id: "wed_other", slug: "other", displayName: "Other", owners: [STRANGER] });
  for (const [id, role] of [
    [EDITOR, "host"],
    [VIEWER, "viewer"],
    [HELPER, "helper"],
  ] as const) {
    db.insert(weddingHosts)
      .values({
        id: `whost_${id}`,
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: id,
        addedByOsnProfileId: OWNER,
        role,
        createdAt: new Date(),
      })
      .run();
  }
  const { calls, layer } = fakeKeyedEmail();
  const app = createApp(db, {
    osnTestKey: auth.key,
    guestEmailLayer: layer,
    guestLinkSecret: "guest-link-secret-for-tests-0123456789",
    apiOrigin: "https://api.example.test",
    ...options,
  });
  return { db, app, calls };
}

async function ask(
  app: ReturnType<typeof world>["app"],
  as: string | null,
  body: unknown = { households: "all" },
  weddingId = BOOTSTRAP_WEDDING_ID,
): Promise<Response> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (as !== null) headers.Authorization = `Bearer ${await auth.sign(as)}`;
  return appRequest(app, PREVIEW(weddingId), {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function household(
  db: TestDb,
  id: string,
  emails: readonly (string | null)[],
  weddingId = BOOTSTRAP_WEDDING_ID,
) {
  const now = new Date();
  db.insert(families)
    .values({
      id,
      weddingId,
      publicId: `CODE-${id}`,
      familyName: id,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  for (const [n, email] of emails.entries()) {
    db.insert(guests)
      .values({
        id: `gst_${id}_${n}`,
        familyId: id,
        firstName: `Guest ${n}`,
        sortOrder: n,
        email,
        emailHash: email === null ? null : await hashGuestEmail(weddingId, email),
        emailSource: email === null ? null : "organiser_attested",
        emailConsentAt: email === null ? null : now,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }
}

describe("POST /api/organiser/weddings/:weddingId/invite-email/preview — who may ask", () => {
  it("I1 answers 401 with no session", async () => {
    const res = await ask(world().app, null);
    expect(res.status).toBe(401);
  });

  it.each([
    ["a viewer", VIEWER, "read_only_role"],
    ["a helper", HELPER, "forbidden"],
    ["another wedding's host", STRANGER, "forbidden"],
  ])("I2 answers 403 to %s", async (_, who, error) => {
    const res = await ask(world().app, who);
    expect([res.status, await res.json()]).toEqual([403, { error }]);
  });

  it("I3 answers 404 for an unknown wedding", async () => {
    const res = await ask(world().app, OWNER, undefined, "wed_unknown");
    expect([res.status, await res.json()]).toEqual([404, { error: "wedding_not_found" }]);
  });

  it("I4 answers 429 past the caller's budget, before the wedding is read, and only to that caller", async () => {
    const { app, db } = world({
      inviteEmailLimiter: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
    });
    expect((await ask(app, OWNER)).status).toBe(200);
    const statements = recordStatements(db);
    expect((await ask(app, OWNER)).status).toBe(429);
    expect(statements.filter((s) => s.sql.includes("wedding_hosts"))).toEqual([]);
    expect((await ask(app, EDITOR)).status).toBe(200);
  });

  it.each([
    ["no JSON", "{"],
    ["no households", {}],
    ["an empty list", { households: [] }],
    ["another word", { households: "some" }],
    ["a number for an id", { households: [1] }],
    ["an empty id", { households: [""] }],
    ["an id too long", { households: ["x".repeat(65)] }],
    ["too many ids", { households: Array.from({ length: 5001 }, (_, i) => `fam_${i}`) }],
  ])("I5 answers 400 to a body with %s, reading no guest", async (_, body) => {
    const { app, db } = world();
    const statements = recordStatements(db);
    const res = await ask(app, OWNER, body);
    expect([res.status, await res.json()]).toEqual([400, { error: "Missing or invalid fields" }]);
    expect(statements.filter((s) => s.sql.includes('"guests"'))).toEqual([]);
  });

  it("I5 takes the most ids a wedding can hold, each as long as one may be", async () => {
    const households = Array.from({ length: 5000 }, (_, i) => String(i).padStart(64, "f"));
    const res = await ask(world().app, OWNER, { households });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ addresses: 0, households: [] });
  });
});

describe("POST …/invite-email/preview — what it answers", () => {
  const PICKED = ["fam_ada", "fam_bo", "fam_cy", "fam_dee"];

  async function filled(options: Partial<AppOptions> = {}) {
    const w = world(options);
    await household(w.db, "fam_ada", ["ada@example.test", "ada2@example.test"]);
    await household(w.db, "fam_bo", [null]);
    await household(w.db, "fam_cy", ["cy@example.test"]);
    await household(w.db, "fam_dee", ["dee@example.test"]);
    await household(w.db, "fam_other", ["eve@example.test"], "wed_other");
    w.db
      .insert(emailSuppressions)
      .values({
        id: "sup_cy",
        weddingId: BOOTSTRAP_WEDDING_ID,
        emailHash: mailboxKey(await hashGuestEmail(BOOTSTRAP_WEDDING_ID, "cy@example.test")),
        guestId: null,
        reason: "unsubscribed",
        createdAt: instantOf(new Date(Date.now() - 86_400_000)),
      })
      .run();
    insertGuestAccountLink(w.db, {
      guestId: "gst_fam_dee_0",
      osnAccountId: "acc_dee",
      osnProfileId: "usr_dee",
      accountEmail: "account@example.test",
    });
    return w;
  }

  const answer = (delivery: "on" | "off") => ({
    delivery,
    addresses: 2,
    linkedAccounts: 1,
    skipped: { suppressed: 0, withdrawn: 0, unconfirmed: 1, same_address: 0, repeat: 0 },
    households: [
      { familyId: "fam_ada", state: "reached", codeReplaced: false },
      { familyId: "fam_bo", state: "no_address", codeReplaced: false },
      { familyId: "fam_cy", state: "skipped", codeReplaced: false },
      { familyId: "fam_dee", state: "reached", codeReplaced: false },
    ],
  });

  it.each([
    ["the owner", OWNER],
    ["an editor", EDITOR],
  ])(
    "I6 I7 I8 answers %s for the picked households, of this wedding alone, and writes and sends nothing",
    async (_, who) => {
      const { app, db, calls } = await filled();
      const before = await counterValue(CIRE_METRICS.guestCommsPreviews, { outcome: "on" });
      const statements = recordStatements(db);
      const res = await ask(app, who, { households: [...PICKED, "fam_other"] });
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const text = await res.text();
      expect(JSON.parse(text)).toEqual(answer("on"));
      expect(text).not.toMatch(/@|CODE-|acc_|usr_/);
      expect(statements.filter((s) => /^(insert|update|delete)/i.test(s.sql))).toEqual([]);
      expect(calls).toEqual([]);
      expect(db.select().from(guestCommsLog).all()).toEqual([]);
      expect(await counterValue(CIRE_METRICS.guestCommsPreviews, { outcome: "on" })).toBe(
        before + 1,
      );
    },
  );

  it("I9 answers for every household of the wedding on request", async () => {
    const { app } = await filled();
    const res = await ask(app, OWNER);
    const { households } = (await res.json()) as { households: { familyId: string }[] };
    const ids = households.map((h) => h.familyId);
    expect(ids).toEqual(expect.arrayContaining(PICKED));
    expect(ids).not.toContain("fam_other");
  });

  it.each<[string, Partial<AppOptions>]>([
    ["no transport", { guestEmailLayer: unkeyedEmail().layer }],
    ["no link secret", { guestLinkSecret: undefined }],
    ["no origin of its own", { apiOrigin: undefined }],
  ])(
    "I20 says delivery is off with %s, and not why, beside the same counts",
    async (_, options) => {
      const { app } = await filled(options);
      const before = await counterValue(CIRE_METRICS.guestCommsPreviews, { outcome: "off" });
      const res = await ask(app, OWNER, { households: PICKED });
      expect(await res.json()).toEqual(answer("off"));
      expect(await counterValue(CIRE_METRICS.guestCommsPreviews, { outcome: "off" })).toBe(
        before + 1,
      );
    },
  );

  it("answers 500 and counts it when the read breaks", async () => {
    const { app, db } = await filled();
    const before = await counterValue(CIRE_METRICS.guestCommsPreviews, { outcome: "error" });
    db.run("alter table guest_comms_log rename to gone");
    const res = await ask(app, OWNER);
    expect([res.status, await res.json()]).toEqual([500, { error: "Internal error" }]);
    expect(await counterValue(CIRE_METRICS.guestCommsPreviews, { outcome: "error" })).toBe(
      before + 1,
    );
  });

  it("answers for a household its host emailed and whose code was replaced since", async () => {
    const { app, db } = await filled();
    const sent = Temporal.Now.instant().subtract({ minutes: 2 });
    db.insert(guestCommsLog)
      .values({
        id: "gcl_1",
        weddingId: BOOTSTRAP_WEDDING_ID,
        guestId: "gst_fam_ada_0",
        kind: "invite_live",
        result: "sent",
        createdAt: sent,
      })
      .run();
    db.update(families)
      .set({ codeChangedAt: new Date(sent.epochMilliseconds + 60_000) })
      .where(eq(families.id, "fam_ada"))
      .run();
    const res = await ask(app, OWNER, { households: ["fam_ada"] });
    expect(await res.json()).toMatchObject({
      addresses: 2,
      households: [{ familyId: "fam_ada", state: "reached", codeReplaced: true }],
    });
  });
});

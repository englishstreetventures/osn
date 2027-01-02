import { Database } from "bun:sqlite";
import { afterEach, beforeAll, beforeEach, describe, expect, it, setSystemTime } from "bun:test";

import {
  aiEndings,
  hostRsvpNotices,
  organiserSessions,
  registrySettings,
  weddingHosts,
  weddings,
} from "@cire/db";
import { generateArcKeyPair } from "@shared/crypto/jwk";
import {
  DELETION_RECORD_MAX_PROFILES,
  DELETION_RECORD_MAX_SEATS,
  type DeletionRecord,
  type DeletionRecordStore,
  DeletionRecordWriteError,
  memoryDeletionRecordStore,
  missingDeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import { makeLogEmailLive } from "@shared/email";
import { Temporal } from "@shared/temporal";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { Effect } from "effect";

import type { AppOptions } from "../../src/app";
import { createApp } from "../../src/app";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { setExecutionCtx } from "../../src/lib/execution-ctx";
import {
  LOCAL_OWNER_NOTICE_MARK_SECRET,
  memoryOwnerNoticeMarkers,
  OwnerNoticeMarkerError,
  type OwnerNoticeMarkerStore,
  r2OwnerNoticeMarkers,
} from "../../src/lib/owner-notice-markers";
import { CIRE_METRICS } from "../../src/metrics";
import {
  MAX_LOWER_SEATS_PER_CALL,
  MAX_OWNED_WEDDINGS_PER_CALL,
} from "../../src/services/account-erasure";
import {
  appRequest,
  beforeStatement,
  failAfterRunning,
  failStatements,
  jsonBody,
  TEST_CF_IP,
} from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { captureSpans } from "../test-helpers/capture-spans";
import { gift } from "../test-helpers/gift";
import { counterValue } from "../test-helpers/metrics-harness";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { KID_SECRET, OSN_HOLDS, OSN_ISSUER, osnArc } from "../test-helpers/osn-arc";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { fakeForgetWorker } from "../test-helpers/support-worker";
import { insertWedding } from "../test-helpers/wedding";

const PREVIEW = "/internal/account-deletion-preview";
const ERASE = "/internal/account-deleted";
const PORTAL = "https://host.example.test";
const P = "usr_erased";
const OTHER = "usr_other_owner";
const EDITOR = "usr_editor";

let arc: Awaited<ReturnType<typeof osnArc>>;
let auth: OsnTestAuth;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
});
beforeEach(async () => {
  arc = await osnArc();
});
afterEach(() => {
  arc.restore();
  setSystemTime();
});

function setup(
  owners: readonly string[] = [P, OTHER],
  osnArcKidSecret?: string,
  deletionRecords: DeletionRecordStore = memoryDeletionRecordStore(),
  extra: Partial<AppOptions> = {},
) {
  const db = createDb(":memory:");
  insertWedding(db, { id: "w1", slug: "slug-w1", displayName: "Ama & Jonah", owners });
  db.insert(weddingHosts)
    .values({
      id: "whost_editor",
      weddingId: "w1",
      osnProfileId: EDITOR,
      addedByOsnProfileId: P,
      role: "editor",
      createdAt: Temporal.Now.instant(),
    })
    .run();
  const app = createApp(db, {
    deletionRecords,
    osnIssuerUrl: OSN_ISSUER,
    osnTestKey: auth.key,
    organiserOrigin: PORTAL,
    osnArcKidSecret,
    ...extra,
  });
  return { db, app };
}

const post = (
  app: ReturnType<typeof createApp>,
  path: string,
  authorization: string | null,
  body: unknown,
  headers: Record<string, string> = {},
) =>
  appRequest(app, path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(authorization ? { authorization } : {}),
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const previewBody = {
  profileIds: [P],
  deletesAt: Math.floor(Temporal.Now.instant().epochMilliseconds / 1000),
};
const eraseBody = {
  accountId: "acc_erased",
  profileIds: [P],
  choices: {},
  deleteEverything: false,
};

const untouched = (db: TestDb) =>
  db.select().from(weddingHosts).where(eq(weddingHosts.osnProfileId, P)).all().length === 1;

describe("ARC on the account-deletion calls (refusals)", () => {
  it("no token is refused, and nothing is written", async () => {
    const { db, app } = setup();
    for (const [path, body] of [
      [PREVIEW, previewBody],
      [ERASE, eraseBody],
    ] as const) {
      const res = await post(app, path, null, body);
      expect({ path, status: res.status }).toEqual({ path, status: 401 });
    }
    expect(untouched(db)).toBe(true);
  });

  it("a token from an issuer other than osn-api is refused", async () => {
    const { db, app } = setup();
    const res = await post(
      app,
      ERASE,
      await arc.token("account:erase", { iss: "zap-api" }),
      eraseBody,
    );
    expect(res.status).toBe(401);
    expect(untouched(db)).toBe(true);
  });

  it("a token for another app's audience is refused", async () => {
    const { db, app } = setup();
    const res = await post(
      app,
      ERASE,
      await arc.token("account:erase", { aud: "zap-api" }),
      eraseBody,
    );
    expect(res.status).toBe(401);
    expect(untouched(db)).toBe(true);
  });

  it("each call needs its own scope", async () => {
    const { db, app } = setup();
    const erase = await post(app, ERASE, await arc.token("account:deletion-preview"), eraseBody);
    expect(erase.status).toBe(401);
    const preview = await post(app, PREVIEW, await arc.token("account:erase"), previewBody);
    expect(preview.status).toBe(401);
    expect(untouched(db)).toBe(true);
  });

  it("with no kid secret, refuses a made-up kid, and remembers it as unknown", async () => {
    const { app } = setup();
    const madeUp = await arc.token("account:erase", { kid: "made-up-kid" });
    expect((await post(app, ERASE, madeUp, eraseBody)).status).toBe(401);
    expect((await post(app, ERASE, madeUp, eraseBody)).status).toBe(401);
    expect(arc.fetches()).toBe(1);
  });

  it("a token signed by another key under osn-api's published kid is refused", async () => {
    const { db, app } = setup();
    const other = await generateArcKeyPair();
    const forged = await arc.token("account:erase", { signWith: other.privateKey });
    expect((await post(app, ERASE, forged, eraseBody)).status).toBe(401);
    expect(untouched(db)).toBe(true);
  });

  it("an expired token is refused", async () => {
    const { db, app } = setup();
    const token = await arc.token("account:erase", { ttl: 1 });
    setSystemTime(Temporal.Now.instant().epochMilliseconds + 10 * 60 * 1000);
    expect((await post(app, ERASE, token, eraseBody)).status).toBe(401);
    expect(untouched(db)).toBe(true);
  });

  it("a valid token sent as a Bearer token is refused", async () => {
    const { db, app } = setup();
    const bearer = (await arc.token("account:erase")).replace(/^ARC /, "Bearer ");
    expect((await post(app, ERASE, bearer, eraseBody)).status).toBe(401);
    expect(untouched(db)).toBe(true);
  });

  const badProfileIds: ReadonlyArray<readonly string[]> = [
    ["not-a-profile"],
    ["xusr_a"],
    ["usr_a-b"],
    Array.from({ length: 101 }, (_, i) => `usr_${i}`),
  ];

  it("an erasure body outside the contract is refused before anything is written", async () => {
    const { db, app } = setup();
    const token = await arc.token("account:erase");
    for (const body of [
      "{not json",
      ...badProfileIds.map((profileIds) => ({ ...eraseBody, profileIds })),
      { ...eraseBody, accountId: "" },
      { ...eraseBody, choices: { "cire:wedding:w1": { choice: "x".repeat(33) } } },
      {
        ...eraseBody,
        choices: Object.fromEntries(
          Array.from({ length: 501 }, (_, i) => [`a${i}`, { choice: "delete" }]),
        ),
      },
    ]) {
      const res = await post(app, ERASE, token, body);
      expect({ body: JSON.stringify(body).slice(0, 60), status: res.status }).toEqual({
        body: JSON.stringify(body).slice(0, 60),
        status: 400,
      });
    }
    expect(untouched(db)).toBe(true);
  });

  it("five hundred answers are within the contract", async () => {
    const { app } = setup();
    const choices = Object.fromEntries(
      Array.from({ length: 500 }, (_, i) => [`a${i}`, { choice: "delete" }]),
    );
    const res = await post(app, ERASE, await arc.token("account:erase"), {
      ...eraseBody,
      choices,
    });
    expect(res.status).toBe(200);
  });

  it("a preview body outside the contract is refused", async () => {
    const { app } = setup();
    const token = await arc.token("account:deletion-preview");
    const { deletesAt } = previewBody;
    for (const body of [
      "{not json",
      ...badProfileIds.map((profileIds) => ({ profileIds, deletesAt })),
      { profileIds: [P] },
      { profileIds: [P], deletesAt: 1.5 },
      { profileIds: [P], deletesAt: -1 },
      { profileIds: [P], deletesAt: 32_503_680_001 },
      { deletesAt },
    ]) {
      const res = await post(app, PREVIEW, token, body);
      expect({ body: JSON.stringify(body).slice(0, 60), status: res.status }).toEqual({
        body: JSON.stringify(body).slice(0, 60),
        status: 400,
      });
      expect(await jsonBody(res)).toEqual({ error: "invalid_request" });
    }
  });

  it("osn-api's calls carry no browser Origin, and the origin guard does not stand in their way", async () => {
    const { app } = setup();
    const token = await arc.token("account:deletion-preview");
    const res = await post(app, PREVIEW, token, previewBody, {
      origin: "https://elsewhere.example",
    });
    expect(res.status).toBe(200);
  });
});

const previews = (result: "ok" | "error") =>
  counterValue(CIRE_METRICS.accountDeletionPreviews, { result });
const erasures = (result: "done" | "not_finished" | "error") =>
  counterValue(CIRE_METRICS.accountDeletionErasures, { result });

describe("ARC on the account-deletion calls, with the kid secret", () => {
  const madeUpKids = (expiry: string) => [
    "made-up-kid",
    crypto.randomUUID(),
    `${crypto.randomUUID()}.${expiry}`,
    `${crypto.randomUUID()}.${expiry}.${"A".repeat(22)}`,
    `${crypto.randomUUID()}.${expiry}.${"A".repeat(22)}.${"A".repeat(22)}`,
  ];

  it("refuses made-up kids, published or not, on both calls, before any fetch", async () => {
    const { db, app } = setup([P, OTHER], KID_SECRET);
    const [, expiry = ""] = arc.kid.split(".");
    for (const kid of madeUpKids(expiry)) {
      for (const [path, scope, body] of [
        [PREVIEW, "account:deletion-preview", previewBody],
        [ERASE, "account:erase", eraseBody],
      ] as const) {
        const res = await post(app, path, await arc.tokenUnderKid(scope, kid), body);
        expect({ kid, path, status: res.status }).toEqual({ kid, path, status: 401 });
      }
    }
    expect(arc.fetches()).toBe(0);
    expect(untouched(db)).toBe(true);
  });

  it("admits osn-api's real key, minted under the same secret, after one fetch", async () => {
    const { app } = setup([P, OTHER], KID_SECRET);
    const preview = await post(
      app,
      PREVIEW,
      await arc.token("account:deletion-preview"),
      previewBody,
    );
    expect(preview.status).toBe(200);
    expect(arc.fetches()).toBe(1);
  });

  it("refuses a key whose kid's only MAC is keyed from the service secret's value, before any fetch", async () => {
    arc.restore();
    arc = await osnArc(OSN_HOLDS["the service secret's value"]);
    const { db, app } = setup([P, OTHER], KID_SECRET);
    const res = await post(app, ERASE, await arc.token("account:erase"), eraseBody);
    expect(res.status).toBe(401);
    expect(arc.fetches()).toBe(0);
    expect(untouched(db)).toBe(true);
  });

  it("without the secret, admits that key, as it admits any kid it cannot check", async () => {
    arc.restore();
    arc = await osnArc(OSN_HOLDS["the service secret's value"]);
    const { app } = setup();
    const res = await post(app, ERASE, await arc.token("account:erase"), eraseBody);
    expect(res.status).toBe(200);
  });
});

describe("the account-deletion calls", () => {
  it("preview answers the contract's shape: a wedding the person alone owns is an action", async () => {
    const { app } = setup([P]);
    const before = await previews("ok");
    const res = await post(app, PREVIEW, await arc.token("account:deletion-preview"), previewBody);
    expect(res.status).toBe(200);
    expect(await previews("ok")).toBe(before + 1);
    expect(await jsonBody(res)).toEqual({
      openActions: [
        {
          id: "cire:wedding:w1",
          kind: "wedding_sole_owner",
          label: expect.any(String),
          choices: [{ choice: "delete", description: expect.any(String), erasedOn: null }],
          defaultChoice: null,
          link: `${PORTAL}/#/w/w1/settings/export`,
        },
      ],
    });
  });

  it("preview lists each wedding whose payout account the person holds as an action that does not block, with the Express line only for an account cire made", async () => {
    const { db, app } = setup();
    for (const [id, type] of [
      ["w_null", null],
      ["w_express", "express"],
      ["w_standard", "standard"],
    ] as const) {
      insertWedding(db, { id, slug: `slug-${id}`, displayName: id, owners: [P, OTHER] });
      db.insert(registrySettings)
        .values({
          weddingId: id,
          stripeAccountId: `acct_${id}`,
          stripeAccountType: type,
          stripeConnectedByOsnProfileId: P,
          createdAt: Temporal.Now.instant(),
          updatedAt: Temporal.Now.instant(),
        })
        .run();
    }
    const res = await post(app, PREVIEW, await arc.token("account:deletion-preview"), previewBody);
    expect(res.status).toBe(200);
    const { openActions } = (await jsonBody(res)) as {
      openActions: {
        id: string;
        kind: string;
        choices: { choice: string; description: string; erasedOn: null }[];
        defaultChoice: string | null;
        link: string | null;
      }[];
    };
    expect(
      openActions.map((a) => ({
        id: a.id,
        kind: a.kind,
        choices: a.choices.map((c) => c.choice),
        defaultChoice: a.defaultChoice,
        link: a.link,
        express: a.choices[0]?.description.includes("connect.stripe.com/express_login"),
      })),
    ).toEqual(
      (
        [
          ["w_express", true],
          ["w_null", true],
          ["w_standard", false],
        ] as const
      ).map(([id, express]) => ({
        id: `cire:payout:${id}`,
        kind: "wedding_payout_account",
        choices: ["close"],
        defaultChoice: "close",
        link: `${PORTAL}/#/w/${id}/registry/settings`,
        express,
      })),
    );
  });

  it("erase removes the person's seat from a wedding another owner keeps, and keeps nothing", async () => {
    const { db, app } = setup();
    const before = await erasures("done");
    const res = await post(app, ERASE, await arc.token("account:erase"), eraseBody);
    expect(res.status).toBe(200);
    expect(await erasures("done")).toBe(before + 1);
    expect(await jsonBody(res)).toEqual({ kept: [] });
    expect(db.select().from(weddingHosts).where(eq(weddingHosts.osnProfileId, P)).all()).toEqual(
      [],
    );
  });

  it("erase answers the held wedding it deleted, linked to the hosts' privacy notice", async () => {
    const { db, app } = setup([P], undefined, undefined, {
      marketingOrigin: "https://cireweddings.com",
    });
    gift(db, "w1", "disputed");
    const res = await post(app, ERASE, await arc.token("account:erase"), eraseBody);
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({
      kept: [
        {
          what: "A deleted wedding you owned, kept until a payment or gift for it settles, then erased in Cire's daily clean-up.",
          erasedOn: null,
          requestUrl: "https://cireweddings.com/privacy/hosts/",
        },
      ],
    });
  });

  it("erase queues the person's support tickets, and asks for them at once, with one time, where that Worker is expected", async () => {
    const worker = fakeForgetWorker();
    const { db, app } = setup(undefined, undefined, undefined, {
      support: { binding: worker.binding, expected: true, open: false },
    });
    const res = await post(app, ERASE, await arc.token("account:erase"), eraseBody);
    expect(res.status).toBe(200);
    const rows = db.all<{ profile: string; before: number }>(
      sql`SELECT id AS profile, asked_at AS before FROM support_forgets`,
    );
    expect(rows).toEqual([{ profile: P, before: expect.any(Number) }]);
    expect(worker.calls).toEqual([{ method: "forgetPeople", input: { people: rows } }]);
  });

  it("erase answers before the support Worker does, and hands the ask to the request's waitUntil", async () => {
    const later: Promise<unknown>[] = [];
    let release = () => {};
    const worker = fakeForgetWorker(
      () => new Promise((resolve) => (release = () => resolve({ ok: true }))),
    );
    const { app } = setup(undefined, undefined, undefined, {
      support: { binding: worker.binding, expected: true, open: false },
    });
    const request = new Request(`http://localhost${ERASE}`, {
      method: "POST",
      headers: {
        "cf-connecting-ip": TEST_CF_IP,
        "content-type": "application/json",
        authorization: await arc.token("account:erase"),
      },
      body: JSON.stringify(eraseBody),
    });
    setExecutionCtx(request, { waitUntil: (work) => void later.push(work) });
    expect((await app.fetch(request)).status).toBe(200);
    let settled = false;
    const asked = Promise.all(later).then(() => (settled = true));
    await new Promise((resolve) => setImmediate(resolve));
    expect({ calls: worker.calls.length, settled }).toEqual({ calls: 1, settled: false });
    release();
    await asked;
  });

  it("erase queues the end of the person's Musubi AI loans where the Worker is expected", async () => {
    const { db, app } = setup(undefined, undefined, undefined, {
      ai: { binding: null, expected: true },
    });
    const res = await post(app, ERASE, await arc.token("account:erase"), eraseBody);
    expect(res.status).toBe(200);
    expect(db.select().from(aiEndings).all()).toEqual([
      { weddingId: "w1", profileId: P, queuedAt: expect.any(Number), failedAt: null },
    ]);
  });

  it.each([
    ["answered delete", { choices: { "cire:wedding:w1": { choice: "delete" } } }],
    ["deleting everything", { deleteEverything: true }],
    ["with no answer stored", { choices: undefined, deleteEverything: undefined }],
    ["with an email address, which is ignored", { email: "person@example.test" }],
  ] as const)(
    "erase deletes a wedding the person alone owns, and keeps nothing, %s",
    async (_label, extra) => {
      const { db, app } = setup([P]);
      const res = await post(app, ERASE, await arc.token("account:erase"), {
        ...eraseBody,
        ...extra,
      });
      expect(res.status).toBe(200);
      expect(await jsonBody(res)).toEqual({ kept: [] });
      const [row] = db.select().from(weddings).where(eq(weddings.id, "w1")).all();
      expect(row?.deletedAt).not.toBeNull();
    },
  );

  it("answers 503 not finished while weddings the person owns remain", async () => {
    const { db, app } = setup();
    for (let i = 0; i < 4; i += 1) {
      insertWedding(db, {
        id: `wx${i}`,
        slug: `slug-wx${i}`,
        displayName: `W${i}`,
        owners: [P, OTHER],
      });
    }
    const token = await arc.token("account:erase");
    const before = await erasures("not_finished");
    const first = await post(app, ERASE, token, eraseBody);
    expect(first.status).toBe(503);
    expect(await jsonBody(first)).toEqual({ error: "not_finished" });
    expect(await erasures("not_finished")).toBe(before + 1);
    const second = await post(app, ERASE, token, eraseBody);
    expect(second.status).toBe(200);
  });

  it.each([
    ["the read of owned weddings", /^select .* from "wedding_hosts"/i],
    ["a wedding's batch", /^update "weddings" set "deleted_at"/i],
    ["the account's clean-up", /^delete from "host_rsvp_notices" where .*NOT EXISTS/i],
  ])("a failure in %s answers 500, and the next call finishes", async (_step, pattern) => {
    const { db, app } = setup([P]);
    const token = await arc.token("account:erase");
    const failing = failStatements(db, (statement) => pattern.test(statement));
    const before = await erasures("error");
    const res = await post(app, ERASE, token, eraseBody);
    expect(res.status).toBe(500);
    expect(await jsonBody(res)).toEqual({ error: "internal_error" });
    expect(await erasures("error")).toBe(before + 1);
    expect(failing.failed()).toBeGreaterThan(0);

    failing.restore();
    expect((await post(app, ERASE, token, eraseBody)).status).toBe(200);
    expect(untouched(db)).toBe(false);
  });

  it("a failed preview answers 500", async () => {
    const { db, app } = setup([P]);
    failStatements(db, (statement) => /from "wedding_hosts"/i.test(statement));
    const before = await previews("error");
    const res = await post(app, PREVIEW, await arc.token("account:deletion-preview"), previewBody);
    expect(res.status).toBe(500);
    expect(await jsonBody(res)).toEqual({ error: "internal_error" });
    expect(await previews("error")).toBe(before + 1);
  });
});

describe("a seat the erased person created", () => {
  it("is listed with no adder, and nobody is looked up for it", async () => {
    const db = createDb(":memory:");
    insertWedding(db, { id: "w1", slug: "slug-w1", displayName: "W", owners: ["usr_owner"] });
    db.insert(weddingHosts)
      .values({
        id: "whost_editor",
        weddingId: "w1",
        osnProfileId: EDITOR,
        addedByOsnProfileId: P,
        role: "editor",
        createdAt: Temporal.Now.instant(),
      })
      .run();
    db.update(weddingHosts)
      .set({ addedByOsnProfileId: OTHER })
      .where(eq(weddingHosts.osnProfileId, "usr_owner"))
      .run();
    const asked: string[] = [];
    const app = createApp(db, {
      deletionRecords: memoryDeletionRecordStore(),
      osnIssuerUrl: OSN_ISSUER,
      osnTestKey: auth.key,
      organiserOrigin: PORTAL,
      resolveOsnProfileDisplays: async (ids) => {
        asked.push(...ids);
        return new Map(
          [EDITOR, OTHER, "usr_owner"].map((id) => [
            id,
            { handle: `h_${id}`, displayName: null, avatarUrl: null },
          ]),
        );
      },
    });
    expect((await post(app, ERASE, await arc.token("account:erase"), eraseBody)).status).toBe(200);

    const res = await appRequest(app, "/api/organiser/weddings/w1/hosts", {
      headers: { Authorization: `Bearer ${await auth.sign("usr_owner")}` },
    });
    expect(res.status).toBe(200);
    const body = (await jsonBody(res)) as {
      hosts: {
        osnProfileId: string;
        handle?: string;
        addedByOsnProfileId?: string;
        addedByHandle?: string;
      }[];
    };
    const editorSeat = body.hosts.find((h) => h.osnProfileId === EDITOR);
    expect(editorSeat).toBeDefined();
    expect(editorSeat && "addedByOsnProfileId" in editorSeat).toBe(false);
    expect(editorSeat && "addedByHandle" in editorSeat).toBe(false);
    expect(editorSeat?.handle).toBe(`h_${EDITOR}`);
    expect(body.hosts.find((h) => h.osnProfileId === "usr_owner")).toMatchObject({
      addedByOsnProfileId: OTHER,
      addedByHandle: `h_${OTHER}`,
    });
    expect(asked).toContain(EDITOR);
    expect(asked).toContain(OTHER);
    expect(asked).not.toContain("deleted");
    expect(asked).not.toContain(P);
  });
});

describe("the deletion record of an erasure", () => {
  const otherSeat = (db: TestDb) =>
    db.select().from(weddingHosts).where(eq(weddingHosts.osnProfileId, OTHER)).all().length;

  it("records the erasure it accepts, with the account's and its profiles' ids only", async () => {
    const store = memoryDeletionRecordStore();
    const { db, app } = setup([P, OTHER], undefined, store);
    const res = await post(app, ERASE, await arc.token("account:erase"), eraseBody);
    expect(res.status).toBe(200);
    expect(store.records()).toEqual([
      {
        v: 1,
        kind: "account_erased",
        at: expect.any(Number),
        accountId: "acc_erased",
        profileIds: [P],
        outcome: {
          deletedWeddings: [],
          removedSeats: [{ weddingId: "w1", profileId: P }],
          unsettledWeddings: [],
          cleanUp: "done",
          finished: true,
          doneAt: expect.any(Number),
        },
      },
    ]);
    expect(JSON.stringify(store.records())).not.toContain(OTHER);
    expect(otherSeat(db)).toBe(1);
  });

  it("records the wedding it deleted when the person owned it alone", async () => {
    const store = memoryDeletionRecordStore();
    const { db, app } = setup([P], undefined, store);
    expect((await post(app, ERASE, await arc.token("account:erase"), eraseBody)).status).toBe(200);
    expect(store.records()).toEqual([
      expect.objectContaining({
        kind: "account_erased",
        outcome: {
          deletedWeddings: ["w1"],
          removedSeats: [{ weddingId: "w1", profileId: P }],
          unsettledWeddings: [],
          cleanUp: "done",
          finished: true,
          doneAt: expect.any(Number),
        },
      }),
    ]);
    expect(db.select().from(weddings).where(eq(weddings.id, "w1")).get()?.deletedAt).not.toBeNull();
  });

  it("records a call that leaves owned weddings for the next as not finished", async () => {
    const store = memoryDeletionRecordStore();
    const { app, db } = setup([P], undefined, store);
    for (const id of ["w2", "w3", "w4"]) {
      insertWedding(db, { id, slug: `slug-${id}`, displayName: id, owners: [P] });
    }
    const res = await post(app, ERASE, await arc.token("account:erase"), eraseBody);
    expect(await jsonBody(res)).toEqual({ error: "not_finished" });
    const [record] = store.records() as Extract<DeletionRecord, { kind: "account_erased" }>[];
    expect(record?.outcome).toEqual(
      expect.objectContaining({ cleanUp: "not_run", finished: false, unsettledWeddings: [] }),
    );
    expect(record?.outcome?.deletedWeddings).toHaveLength(3);
  });

  it("records what the erasure did whether the owners' email to a payout holder's wedding goes or fails", async () => {
    const holds = (db: TestDb) =>
      db
        .insert(registrySettings)
        .values({
          weddingId: "w1",
          stripeAccountId: "acct_w1",
          stripeConnectedByOsnProfileId: P,
          createdAt: Temporal.Now.instant(),
          updatedAt: Temporal.Now.instant(),
        })
        .run();
    for (const lookup of ["answers", "fails"] as const) {
      const store = memoryDeletionRecordStore();
      const mail = makeLogEmailLive();
      const { db, app } = setup([P, OTHER], undefined, store, {
        emailLayer: mail.layer,
        organiserEmailLookup: async (ids) => {
          if (lookup === "fails") throw new Error("osn-api is down");
          return {
            answered: true,
            emails: new Map(ids.map((id) => [id, `${id}@example.test`] as const)),
          };
        },
      });
      holds(db);
      let res: Response | undefined;
      const logs = await captureLogs(async () => {
        res = await post(app, ERASE, await arc.token("account:erase"), eraseBody);
      });
      expect({ lookup, status: res!.status }).toEqual({ lookup, status: 200 });
      expect(store.records()).toEqual([
        expect.objectContaining({
          kind: "account_erased",
          outcome: {
            deletedWeddings: [],
            removedSeats: [{ weddingId: "w1", profileId: P }],
            unsettledWeddings: [],
            cleanUp: "done",
            finished: true,
            doneAt: expect.any(Number),
          },
        }),
      ]);
      expect(mail.recorded()).toHaveLength(lookup === "answers" ? 1 : 0);
      const lines = logs
        .split(/\n(?=\[\d{2}:\d{2}:\d{2}\.\d{3}\])/)
        .filter((line) => !line.includes("[email:log]"));
      for (const named of [P, "acc_erased", `${OTHER}@example.test`]) {
        for (const line of lines) expect(line).not.toContain(named);
      }
      const notice = lines.filter((line) => line.includes("owner notice"));
      if (lookup === "fails") expect(notice.join("\n")).toContain("owner notice not sent");
      for (const line of notice) expect(line).not.toContain("w1");
    }
  });

  it("answers the erasure when its outcome cannot be written, and logs the record by its key alone", async () => {
    const memory = memoryDeletionRecordStore();
    const keys: string[] = [];
    const store: DeletionRecordStore = {
      ...memory,
      write: (record) =>
        memory.write(record).pipe(Effect.tap(({ key }) => Effect.sync(() => keys.push(key)))),
      rewrite: ({ kind, key }) =>
        Effect.fail(new DeletionRecordWriteError({ kind, reason: "timeout", key })),
    };
    const { app } = setup([P, OTHER], undefined, store);
    const token = await arc.token("account:erase");
    let res: Response | undefined;
    const logs = await captureLogs(async () => {
      res = await post(app, ERASE, token, eraseBody);
    });
    expect(res!.status).toBe(200);
    expect(memory.records()).toEqual([expect.not.objectContaining({ outcome: expect.anything() })]);
    expect(keys).toHaveLength(1);
    expect(logs).toContain("deletion record settle failed");
    expect(logs).toContain("kind: account_erased");
    expect(logs).toContain("reason: timeout");
    expect(logs).toContain(`key: ${keys[0]}`);
    for (const named of [P, OTHER, "acc_erased"]) {
      expect(logs).not.toContain(named);
    }
  });

  it("records nothing for a body past the bound on answers", async () => {
    const store = memoryDeletionRecordStore();
    const { app } = setup([P, OTHER], undefined, store);
    const res = await post(app, ERASE, await arc.token("account:erase"), {
      ...eraseBody,
      choices: Object.fromEntries(
        Array.from({ length: 501 }, (_, i) => [`cire:wedding:w${i}`, "delete"]),
      ),
    });
    expect(res.status).toBe(400);
    expect(store.records()).toEqual([]);
  });

  it("records nothing for a caller refused at the token check", async () => {
    const store = memoryDeletionRecordStore();
    const { db, app } = setup([P, OTHER], undefined, store);
    expect((await post(app, ERASE, null, eraseBody)).status).toBe(401);
    expect(
      (await post(app, ERASE, await arc.token("account:erase", { iss: "zap-api" }), eraseBody))
        .status,
    ).toBe(401);
    expect(store.records()).toEqual([]);
    expect(untouched(db)).toBe(true);
  });

  it("answers 500, erasing nothing, for an account id the record refuses", async () => {
    const store = memoryDeletionRecordStore();
    const { db, app } = setup([P, OTHER], undefined, store);
    const res = await post(app, ERASE, await arc.token("account:erase"), {
      ...eraseBody,
      accountId: "acc erased",
    });
    expect({ status: res.status, body: await jsonBody(res) }).toEqual({
      status: 500,
      body: { error: "internal_error" },
    });
    expect(store.records()).toEqual([]);
    expect(untouched(db)).toBe(true);
  });

  it("keeps the record of an erasure that fails part way, saying what it did before", async () => {
    const store = memoryDeletionRecordStore();
    const { db, app } = setup([P], undefined, store);
    const failing = failStatements(db, (statement) =>
      /^delete from "registry_stripe_oauth_states"/i.test(statement),
    );
    const res = await post(app, ERASE, await arc.token("account:erase"), eraseBody);
    failing.restore();
    expect(res.status).toBe(500);
    expect(failing.failed()).toBeGreaterThan(0);
    const [record, ...rest] = store.records();
    expect(rest).toEqual([]);
    expect((record as Extract<DeletionRecord, { kind: "account_erased" }>).outcome).toEqual({
      deletedWeddings: ["w1"],
      removedSeats: [{ weddingId: "w1", profileId: P }],
      unsettledWeddings: [],
      cleanUp: "unsettled",
      finished: false,
      doneAt: expect.any(Number),
    });
  });

  it("an erasure that fails part way names no one in its logs or its spans", async () => {
    const { db, app } = setup([P, OTHER]);
    const token = await arc.token("account:erase");
    const failing = failStatements(db, (statement) =>
      /^delete from "registry_stripe_oauth_states"/i.test(statement),
    );
    let res: Response | undefined;
    let spans: Awaited<ReturnType<typeof captureSpans>> = [];
    const logs = await captureLogs(async () => {
      spans = await captureSpans(async () => {
        res = await post(app, ERASE, token, eraseBody);
      });
    });
    failing.restore();
    expect(res!.status).toBe(500);
    expect(untouched(db)).toBe(false);

    const people = [P, OTHER, EDITOR, "acc_erased"];
    for (const named of people) expect(logs).not.toContain(named);
    const entries = logs.split(/\n(?=\[\d{2}:\d{2}:\d{2}\.\d{3}\])/);
    const failures = entries.filter((entry) => /failed/.test(entry));
    expect(failures.length).toBeGreaterThan(0);
    for (const entry of failures) expect(entry).not.toContain("w1");

    const values = (span: (typeof spans)[number]) => JSON.stringify(span.attributes);
    for (const span of spans) {
      for (const named of people) expect(values(span)).not.toContain(named);
    }
    const failed = spans.filter((span) => "error.type" in span.attributes);
    expect(failed.map((span) => span.attributes["error.type"])).toContain("AccountErasureError");
    for (const span of failed) expect(values(span)).not.toContain("w1");
  });

  const weddingSeatDelete = (statement: string) =>
    /^delete from "wedding_hosts" where \(\("wedding_hosts"."wedding_id" = \?/i.test(statement);

  it("lists a wedding whose batch committed but answered an error as unsettled, naming no one in logs or spans", async () => {
    const store = memoryDeletionRecordStore();
    const { db, app } = setup([P, OTHER], undefined, store);
    const token = await arc.token("account:erase");
    const failing = failAfterRunning(db, weddingSeatDelete);
    let res: Response | undefined;
    let spans: Awaited<ReturnType<typeof captureSpans>> = [];
    const logs = await captureLogs(async () => {
      spans = await captureSpans(async () => {
        res = await post(app, ERASE, token, eraseBody);
      });
    });
    failing.restore();
    expect(res!.status).toBe(500);
    expect(failing.failed()).toBe(1);
    expect(untouched(db)).toBe(false);
    expect(store.records()).toEqual([
      expect.objectContaining({
        kind: "account_erased",
        outcome: {
          deletedWeddings: [],
          removedSeats: [],
          unsettledWeddings: ["w1"],
          cleanUp: "not_run",
          finished: false,
          doneAt: expect.any(Number),
        },
      }),
    ]);
    expect(logs).toContain("account erasure: a wedding's batch failed");
    for (const named of [P, OTHER, EDITOR, "acc_erased"]) {
      expect(logs).not.toContain(named);
      for (const span of spans) expect(JSON.stringify(span.attributes)).not.toContain(named);
    }
  });

  it("answers 500 and records nothing done when ending the sessions fails, before any wedding", async () => {
    const store = memoryDeletionRecordStore();
    const { db, app } = setup([P], undefined, store);
    const failing = failStatements(db, (statement) =>
      /^delete from "organiser_sessions"/i.test(statement),
    );
    const res = await post(app, ERASE, await arc.token("account:erase"), eraseBody);
    failing.restore();
    expect({ status: res.status, body: await jsonBody(res) }).toEqual({
      status: 500,
      body: { error: "internal_error" },
    });
    expect(untouched(db)).toBe(true);
    expect(store.records()).toEqual([
      expect.objectContaining({
        outcome: {
          deletedWeddings: [],
          removedSeats: [],
          unsettledWeddings: [],
          cleanUp: "not_run",
          finished: false,
          doneAt: expect.any(Number),
        },
      }),
    ]);
  });

  it("lists a wedding whose batch failed before it wrote as unsettled", async () => {
    const store = memoryDeletionRecordStore();
    const { db, app } = setup([P], undefined, store);
    const failing = failStatements(db, (statement) =>
      /^update "weddings" set "deleted_at"/i.test(statement),
    );
    const res = await post(app, ERASE, await arc.token("account:erase"), eraseBody);
    failing.restore();
    expect(res.status).toBe(500);
    expect(untouched(db)).toBe(true);
    expect(store.records()).toEqual([
      expect.objectContaining({
        outcome: {
          deletedWeddings: [],
          removedSeats: [],
          unsettledWeddings: ["w1"],
          cleanUp: "not_run",
          finished: false,
          doneAt: expect.any(Number),
        },
      }),
    ]);
  });

  it("leaves a seat added after the call's first read to a later step, which records it", async () => {
    const store = memoryDeletionRecordStore();
    const { db, app } = setup([P], undefined, store);
    const SECOND = "usr_erased_second";
    const body = { ...eraseBody, profileIds: [P, SECOND] };
    const failing = failAfterRunning(db, weddingSeatDelete);
    beforeStatement(
      db,
      /^delete from "wedding_hosts" where \(\("wedding_hosts"."wedding_id" = \?/i,
      () =>
        db
          .insert(weddingHosts)
          .values({
            id: "whost_second",
            weddingId: "w1",
            osnProfileId: SECOND,
            addedByOsnProfileId: P,
            role: "editor",
            createdAt: Temporal.Now.instant(),
          })
          .run(),
    );
    expect((await post(app, ERASE, await arc.token("account:erase"), body)).status).toBe(500);
    failing.restore();
    expect(
      db
        .select({ id: weddingHosts.id })
        .from(weddingHosts)
        .where(eq(weddingHosts.weddingId, "w1"))
        .all(),
    ).toEqual(expect.arrayContaining([{ id: "whost_second" }]));

    expect((await post(app, ERASE, await arc.token("account:erase"), body)).status).toBe(200);
    const [first, second] = store.records() as Extract<
      DeletionRecord,
      { kind: "account_erased" }
    >[];
    expect(first?.outcome).toEqual(
      expect.objectContaining({ unsettledWeddings: ["w1"], removedSeats: [] }),
    );
    expect(second?.outcome?.removedSeats).toEqual([{ weddingId: "w1", profileId: SECOND }]);
    expect(
      db
        .select()
        .from(weddingHosts)
        .where(eq(weddingHosts.weddingId, "w1"))
        .all()
        .map((r) => r.osnProfileId),
    ).not.toEqual(expect.arrayContaining([P]));
    expect(
      db.select().from(weddingHosts).where(eq(weddingHosts.osnProfileId, SECOND)).all(),
    ).toEqual([]);
  });

  it("leaves the notice row of a seat added after the call's first read with that seat", async () => {
    const { db, app } = setup([P, OTHER]);
    const SECOND = "usr_erased_second";
    beforeStatement(
      db,
      /^delete from "host_rsvp_notices" where \(\("host_rsvp_notices"."wedding_id" = \?/i,
      () => {
        db.insert(weddingHosts)
          .values({
            id: "whost_second",
            weddingId: "w1",
            osnProfileId: SECOND,
            addedByOsnProfileId: OTHER,
            role: "owner",
            createdAt: Temporal.Now.instant(),
          })
          .run();
        db.insert(hostRsvpNotices)
          .values({
            weddingId: "w1",
            osnProfileId: SECOND,
            digestEnabled: false,
            updatedAt: Temporal.Now.instant(),
          })
          .run();
      },
    );
    const res = await post(app, ERASE, await arc.token("account:erase"), {
      ...eraseBody,
      profileIds: [P, SECOND],
    });
    expect(await jsonBody(res)).toEqual({ error: "not_finished" });
    expect(
      db.select().from(hostRsvpNotices).where(eq(hostRsvpNotices.osnProfileId, SECOND)).all(),
    ).toEqual([expect.objectContaining({ weddingId: "w1", digestEnabled: false })]);
  });

  it("records a wedding the batch deleted though another request had taken the seats first", async () => {
    const store = memoryDeletionRecordStore();
    const { db, app } = setup([P], undefined, store);
    beforeStatement(
      db,
      /^delete from "wedding_hosts" where \(\("wedding_hosts"."wedding_id" = \?/i,
      () => db.delete(weddingHosts).where(eq(weddingHosts.weddingId, "w1")).run(),
    );
    expect((await post(app, ERASE, await arc.token("account:erase"), eraseBody)).status).toBe(200);
    expect(store.records()).toEqual([
      expect.objectContaining({
        outcome: expect.objectContaining({ deletedWeddings: ["w1"], removedSeats: [] }),
      }),
    ]);
  });

  it("takes seats below owner a bounded share at a time, every share fitting its record", async () => {
    expect(
      MAX_OWNED_WEDDINGS_PER_CALL * DELETION_RECORD_MAX_PROFILES + MAX_LOWER_SEATS_PER_CALL,
    ).toBeLessThanOrEqual(DELETION_RECORD_MAX_SEATS);

    const store = memoryDeletionRecordStore();
    const { db, app } = setup([P], undefined, store);
    await seedOrganiserSession(db, P);
    const sessions = () =>
      db.select().from(organiserSessions).where(eq(organiserSessions.osnProfileId, P)).all();
    const viewed = Array.from({ length: MAX_LOWER_SEATS_PER_CALL + 1 }, (_, i) => `wv${i}`);
    for (const id of viewed) {
      insertWedding(db, { id, slug: `slug-${id}`, displayName: id, owners: [OTHER] });
      db.insert(weddingHosts)
        .values({
          id: `whost_${id}`,
          weddingId: id,
          osnProfileId: P,
          addedByOsnProfileId: OTHER,
          role: "viewer",
          createdAt: Temporal.Now.instant(),
        })
        .run();
    }
    const first = await post(app, ERASE, await arc.token("account:erase"), eraseBody);
    expect(await jsonBody(first)).toEqual({ error: "not_finished" });
    const [firstRecord] = store.records() as Extract<DeletionRecord, { kind: "account_erased" }>[];
    expect(firstRecord?.outcome).toEqual(
      expect.objectContaining({ deletedWeddings: ["w1"], cleanUp: "done", finished: false }),
    );
    expect(firstRecord?.outcome?.removedSeats).toHaveLength(1 + MAX_LOWER_SEATS_PER_CALL);
    expect(sessions()).toEqual([]);

    expect((await post(app, ERASE, await arc.token("account:erase"), eraseBody)).status).toBe(200);
    const second = (store.records() as Extract<DeletionRecord, { kind: "account_erased" }>[])[1];
    expect(second?.outcome).toEqual(
      expect.objectContaining({ deletedWeddings: [], cleanUp: "done", finished: true }),
    );
    expect(second?.outcome?.removedSeats).toHaveLength(1);
    expect(sessions()).toEqual([]);
    expect(db.select().from(weddingHosts).where(eq(weddingHosts.osnProfileId, P)).all()).toEqual(
      [],
    );
  });

  it("answers 503, erasing nothing, when the record cannot be written, so osn-api calls again", async () => {
    const { db, app } = setup([P, OTHER], undefined, missingDeletionRecordStore());
    const before = await erasures("error");
    const res = await post(app, ERASE, await arc.token("account:erase"), eraseBody);
    expect(await erasures("error")).toBe(before + 1);
    expect({ status: res.status, body: await jsonBody(res) }).toEqual({
      status: 503,
      body: { error: "not_recorded" },
    });
    expect(untouched(db)).toBe(true);
    expect(otherSeat(db)).toBe(1);
  });
});

describe("the remaining owners' email, after a restore", () => {
  const THIRD = "usr_third_owner";
  const addressOf = (id: string) => `${id}@example.test`;

  const holds = (db: TestDb) =>
    db
      .insert(registrySettings)
      .values({
        weddingId: "w1",
        stripeAccountId: "acct_w1",
        stripeConnectedByOsnProfileId: P,
        createdAt: Temporal.Now.instant(),
        updatedAt: Temporal.Now.instant(),
      })
      .run();

  function restorable(owners: readonly string[], extra: Partial<AppOptions> = {}) {
    const records = memoryDeletionRecordStore();
    const mail = makeLogEmailLive();
    const options: Partial<AppOptions> = {
      emailLayer: mail.layer,
      organiserEmailLookup: async (ids) => ({
        answered: true,
        emails: new Map(ids.map((id) => [id, addressOf(id)] as const)),
      }),
      ...extra,
    };
    const { db, app } = setup(owners, undefined, records, options);
    holds(db);
    const snapshot = db.$client.serialize();
    const restored = () => {
      const sqlite = Database.deserialize(snapshot);
      sqlite.exec("PRAGMA foreign_keys = ON;");
      const copy = drizzle({ client: sqlite });
      return {
        db: copy,
        app: createApp(copy, {
          deletionRecords: records,
          osnIssuerUrl: OSN_ISSUER,
          osnTestKey: auth.key,
          organiserOrigin: PORTAL,
          ...options,
        }),
      };
    };
    const told = () => mail.recorded().map((m) => [m.template, m.to]);
    return { db, app, records, told, restored };
  }

  const erase = async (app: ReturnType<typeof createApp>) =>
    (await post(app, ERASE, await arc.token("account:erase"), eraseBody)).status;

  const holderSeat = (db: TestDb) =>
    db.select().from(weddingHosts).where(eq(weddingHosts.osnProfileId, P)).all().length;

  const outcome = {
    deletedWeddings: [],
    removedSeats: [{ weddingId: "w1", profileId: P }],
    unsettledWeddings: [],
    cleanUp: "done",
    finished: true,
    doneAt: expect.any(Number),
  };

  it("a first erasure tells each remaining owner once, and marks the wedding and account with ids alone", async () => {
    const markers = memoryOwnerNoticeMarkers();
    const { db, app, records, told } = restorable([P, OTHER, THIRD], {
      ownerNoticeMarkers: markers,
    });
    expect(await erase(app)).toBe(200);
    expect(holderSeat(db)).toBe(0);
    expect(told()).toEqual([
      ["registry-payout-holder-erased", addressOf(OTHER)],
      ["registry-payout-holder-erased", addressOf(THIRD)],
    ]);
    expect(records.records()).toEqual([
      expect.objectContaining({ kind: "account_erased", outcome }),
    ]);
    const [mark, ...more] = markers.markers();
    expect(more).toEqual([]);
    expect(mark).toEqual({
      v: 1,
      kind: "payout_holder_erased",
      at: expect.any(Number),
      weddingId: "w1",
      accountId: "acc_erased",
      told: [
        await Effect.runPromise(markers.digest("w1", OTHER)),
        await Effect.runPromise(markers.digest("w1", THIRD)),
      ].toSorted(),
    });
    for (const named of [OTHER, THIRD, addressOf(OTHER), "Ama & Jonah"]) {
      expect(JSON.stringify(mark)).not.toContain(named);
    }
  });

  it("a call on the database restored to before the email takes the seat again and tells no one", async () => {
    const markers = memoryOwnerNoticeMarkers();
    const { app, records, told, restored } = restorable([P, OTHER], {
      ownerNoticeMarkers: markers,
    });
    expect(await erase(app)).toBe(200);
    expect(told()).toHaveLength(1);

    const after = restored();
    expect(holderSeat(after.db)).toBe(1);
    let status = 0;
    const logs = await captureLogs(async () => {
      status = await erase(after.app);
    });
    expect(status).toBe(200);
    expect(holderSeat(after.db)).toBe(0);
    expect(records.records()).toEqual([
      expect.objectContaining({ kind: "account_erased", outcome }),
      expect.objectContaining({ kind: "account_erased", outcome }),
    ]);
    expect(told()).toHaveLength(1);
    const skipped = logs
      .split(/\n(?=\[\d{2}:\d{2}:\d{2}\.\d{3}\])/)
      .find((entry) => entry.includes("owner notice already sent"));
    expect(skipped).toContain("kind: payout_holder_erased");
    expect(skipped).not.toContain("w1");
    for (const named of [P, OTHER, "acc_erased"]) expect(logs).not.toContain(named);
  });

  it("an owner removed before the first email, whom a restore seats again, is told by the next call, and no one twice", async () => {
    const markers = memoryOwnerNoticeMarkers();
    const { db, app, told, restored } = restorable([P, OTHER, THIRD], {
      ownerNoticeMarkers: markers,
    });
    db.delete(weddingHosts).where(eq(weddingHosts.osnProfileId, THIRD)).run();
    expect(await erase(app)).toBe(200);
    expect(told()).toEqual([["registry-payout-holder-erased", addressOf(OTHER)]]);

    const after = restored();
    expect(
      after.db.select().from(weddingHosts).where(eq(weddingHosts.osnProfileId, THIRD)).all(),
    ).toHaveLength(1);
    let status = 0;
    const logs = await captureLogs(async () => {
      status = await erase(after.app);
    });
    expect(status).toBe(200);
    expect(told()).toEqual([
      ["registry-payout-holder-erased", addressOf(OTHER)],
      ["registry-payout-holder-erased", addressOf(THIRD)],
    ]);
    const [mark] = markers.markers();
    expect(mark?.told).toHaveLength(2);
    const lines = logs
      .split(/\n(?=\[\d{2}:\d{2}:\d{2}\.\d{3}\])/)
      .filter((line) => !line.includes("[email:log]"));
    for (const named of [P, OTHER, THIRD, "acc_erased"]) {
      for (const line of lines) expect(line).not.toContain(named);
    }

    expect(await erase(restored().app)).toBe(200);
    expect(told()).toHaveLength(2);
  });

  it("a marker that cannot be written costs the erasure nothing, and a restore one more email at most", async () => {
    const memory = memoryOwnerNoticeMarkers();
    let failing = 1;
    const flaky: OwnerNoticeMarkerStore = {
      read: memory.read,
      mark: (marker) =>
        failing-- > 0
          ? Effect.fail(new OwnerNoticeMarkerError({ reason: "failed" }))
          : memory.mark(marker),
      digest: memory.digest,
    };
    const { app, records, told, restored } = restorable([P, OTHER], {
      ownerNoticeMarkers: flaky,
    });
    expect(await erase(app)).toBe(200);
    expect(records.records()).toEqual([expect.objectContaining({ outcome })]);
    expect(told()).toHaveLength(1);
    expect(memory.markers()).toEqual([]);

    expect(await erase(restored().app)).toBe(200);
    expect(told()).toHaveLength(2);
    expect(memory.markers()).toHaveLength(1);

    expect(await erase(restored().app)).toBe(200);
    expect(told()).toHaveLength(2);
  });

  it("with the marker store failing and timing out, the owners are still told, and nothing names a person", async () => {
    const markers = r2OwnerNoticeMarkers(
      {
        get: () => Promise.reject(new Error("r2 down for usr_erased")),
        put: () => new Promise(() => undefined),
      },
      { key: LOCAL_OWNER_NOTICE_MARK_SECRET, timeoutMs: 20 },
    );
    const { app, records, told } = restorable([P, OTHER], { ownerNoticeMarkers: markers });
    const counted = (op: "read" | "write") =>
      counterValue(CIRE_METRICS.ownerNoticeMarkerCalls, { op, result: "failed" });
    const before = { read: await counted("read"), write: await counted("write") };
    let status = 0;
    let spans: Awaited<ReturnType<typeof captureSpans>> = [];
    const logs = await captureLogs(async () => {
      spans = await captureSpans(async () => {
        status = await erase(app);
      });
    });
    expect(status).toBe(200);
    expect(records.records()).toEqual([expect.objectContaining({ outcome })]);
    expect(told()).toEqual([["registry-payout-holder-erased", addressOf(OTHER)]]);
    expect({ read: await counted("read"), write: await counted("write") }).toEqual({
      read: before.read + 2,
      write: before.write + 1,
    });

    const entries = logs
      .split(/\n(?=\[\d{2}:\d{2}:\d{2}\.\d{3}\])/)
      .filter((entry) => !entry.includes("[email:log]"));
    const read = entries.find((entry) => entry.includes("owner notice marker read failed"));
    const write = entries.find((entry) => entry.includes("owner notice marker write failed"));
    expect(read).toContain("reason: failed");
    expect(write).toContain("reason: timeout");
    for (const named of [P, OTHER, EDITOR, "acc_erased", addressOf(OTHER)]) {
      for (const entry of entries) expect(entry).not.toContain(named);
    }
    for (const entry of [read, write]) expect(entry).not.toContain("w1");

    const markerSpans = spans.filter((span) => span.name.startsWith("cire.ownerNotice.marker."));
    expect(markerSpans.map((span) => span.name).toSorted()).toEqual([
      "cire.ownerNotice.marker.read",
      "cire.ownerNotice.marker.read",
      "cire.ownerNotice.marker.write",
    ]);
    for (const span of spans) {
      const values = JSON.stringify(span.attributes);
      for (const named of [P, OTHER, EDITOR, "acc_erased"]) expect(values).not.toContain(named);
    }
    for (const span of markerSpans) {
      expect(span.attributes.kind).toBe("payout_holder_erased");
      expect(JSON.stringify(span.attributes)).not.toContain("w1");
    }
  });

  it("a marker store that crashes changes neither the erasure, its record nor its answer, and the owners are still told", async () => {
    const crashing: OwnerNoticeMarkerStore = {
      read: () => Effect.die(new Error("marker store crashed for usr_erased")),
      mark: () => Effect.die(new Error("marker store crashed for usr_erased")),
      digest: () => Effect.die(new Error("marker store crashed for usr_erased")),
    };
    const { app, records, told } = restorable([P, OTHER], { ownerNoticeMarkers: crashing });
    let status = 0;
    const logs = await captureLogs(async () => {
      status = await erase(app);
    });
    expect(status).toBe(200);
    expect(records.records()).toEqual([expect.objectContaining({ outcome })]);
    expect(told()).toEqual([["registry-payout-holder-erased", addressOf(OTHER)]]);
    const entries = logs
      .split(/\n(?=\[\d{2}:\d{2}:\d{2}\.\d{3}\])/)
      .filter((entry) => !entry.includes("[email:log]"));
    const read = entries.find((entry) => entry.includes("owner notice marker read failed"));
    const write = entries.find((entry) => entry.includes("owner notice marker write failed"));
    expect(read).toContain("reason: defect");
    expect(write).toContain("reason: defect");
    for (const named of [P, OTHER, "acc_erased"]) {
      for (const entry of entries) expect(entry).not.toContain(named);
    }
  });

  it("a marker store that throws instead of failing ends only the notice, logged by its tag", async () => {
    const throwing = {
      read: () => Effect.succeed(null),
      digest: memoryOwnerNoticeMarkers().digest,
      mark: () => {
        throw new Error("marker store threw for usr_erased");
      },
    } as OwnerNoticeMarkerStore;
    const { app, records, told } = restorable([P, OTHER], { ownerNoticeMarkers: throwing });
    let status = 0;
    const logs = await captureLogs(async () => {
      status = await erase(app);
    });
    expect(status).toBe(200);
    expect(records.records()).toEqual([expect.objectContaining({ outcome })]);
    const failed = logs
      .split(/\n(?=\[\d{2}:\d{2}:\d{2}\.\d{3}\])/)
      .find((entry) => entry.includes("owner notice failed"));
    expect(failed).toContain("kind: payout_holder_erased");
    expect(failed).toContain("error: defect");
    expect(failed).not.toContain("w1");
    expect(told()).toEqual([["registry-payout-holder-erased", addressOf(OTHER)]]);
    const lines = logs
      .split(/\n(?=\[\d{2}:\d{2}:\d{2}\.\d{3}\])/)
      .filter((line) => !line.includes("[email:log]"));
    for (const named of [P, OTHER, "acc_erased"]) {
      for (const line of lines) expect(line).not.toContain(named);
    }
  });

  it("with no mark key, the owners are told, nothing is written to the bucket, and the gap is logged by its reason", async () => {
    const calls: string[] = [];
    const noKey = r2OwnerNoticeMarkers(
      {
        get: async (key) => {
          calls.push(`get ${key}`);
          return null;
        },
        put: async (key) => {
          calls.push(`put ${key}`);
          return {};
        },
      },
      { key: undefined },
    );
    const { app, records, told } = restorable([P, OTHER], { ownerNoticeMarkers: noKey });
    let status = 0;
    const logs = await captureLogs(async () => {
      status = await erase(app);
    });
    expect(status).toBe(200);
    expect(records.records()).toEqual([expect.objectContaining({ outcome })]);
    expect(told()).toEqual([["registry-payout-holder-erased", addressOf(OTHER)]]);
    expect(calls).toEqual([]);
    const entries = logs.split(/\n(?=\[\d{2}:\d{2}:\d{2}\.\d{3}\])/);
    for (const op of ["read", "write"]) {
      const line = entries.find((entry) => entry.includes(`owner notice marker ${op} failed`));
      expect({ op, line }).toEqual({ op, line: expect.stringContaining("reason: no_key") });
    }
  });

  it("with no marker store given, the owners are still told and the gap is logged", async () => {
    const { app, told } = restorable([P, OTHER]);
    let status = 0;
    const logs = await captureLogs(async () => {
      status = await erase(app);
    });
    expect(status).toBe(200);
    expect(told()).toHaveLength(1);
    const entries = logs.split(/\n(?=\[\d{2}:\d{2}:\d{2}\.\d{3}\])/);
    for (const op of ["read", "write"]) {
      const line = entries.find((entry) => entry.includes(`owner notice marker ${op} failed`));
      expect({ op, line }).toEqual({ op, line: expect.stringContaining("reason: no_bucket") });
    }
  });
});

import { beforeAll, describe, expect, it, spyOn } from "bun:test";
import { createHash } from "node:crypto";

import {
  directoryVendors,
  guestAccountLinks,
  organiserSessions,
  ownerNoticeBudget,
  registrySettings,
  rsvps,
  weddingHosts,
  weddings,
} from "@cire/db";
import {
  type DeletionRecord,
  type DeletionRecordStore,
  DeletionRecordWriteError,
  memoryDeletionRecordStore,
  missingDeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import { makeLogEmailLive } from "@shared/email";
import { createRateLimiter } from "@shared/rate-limit";
import type { HubNamespace } from "@shared/realtime/server";
import { Temporal } from "@shared/temporal";
import { and, eq, inArray, sql } from "drizzle-orm";
import { Effect } from "effect";

import type { AppOptions } from "../../src/app";
import { createApp } from "../../src/app";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { setExecutionCtx } from "../../src/lib/execution-ctx";
import { NO_SUPPORT, type SupportConfig } from "../../src/lib/support-worker";
import { CIRE_METRICS } from "../../src/metrics";
import {
  MAX_LOWER_SEATS_PER_CALL,
  MAX_OWNED_WEDDINGS_PER_CALL,
} from "../../src/services/account-erasure";
import { accountRemovalService } from "../../src/services/account-removal";
import type { OsnRemovalBridge } from "../../src/services/osn-bridge";
import {
  appRequest,
  beforeStatement,
  failStatements,
  jsonBody,
  recordStatements,
} from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { captureSpans } from "../test-helpers/capture-spans";
import { fullWeddingStatements } from "../test-helpers/full-wedding";
import { counterValue } from "../test-helpers/metrics-harness";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { fakeForgetWorker } from "../test-helpers/support-worker";
import { insertWedding } from "../test-helpers/wedding";

const PORTAL = "https://host.example.test";
const ACCOUNT = "acc_person";
const P = "usr_person";
const P2 = "usr_person_second";
const OTHER_ACCOUNT = "acc_other";
const O = "usr_other";
const REQUEST = "req_0123456789abcdef";
const CODE = "code_0123456789abcdefghij";

const ACCOUNT_OF: Readonly<Record<string, string>> = {
  [P]: ACCOUNT,
  [P2]: ACCOUNT,
  [O]: OTHER_ACCOUNT,
};
const ADDRESSES: Readonly<Record<string, string>> = {
  [P]: "person@example.test",
  [P2]: "person-second@example.test",
  [O]: "other@example.test",
};

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

interface BridgeLog {
  begun: { profileId: string; binding: string; returnTo: string }[];
  verified: { profileId: string; requestId: string; binding: string; code: string }[];
}

function stubBridge(log: BridgeLog, overrides: Partial<OsnRemovalBridge> = {}): OsnRemovalBridge {
  return {
    begin: async (input) => {
      log.begun.push({ ...input });
      return { ok: true, requestId: REQUEST };
    },
    verify: async (input) => {
      log.verified.push({ ...input });
      const begun = log.begun.at(-1);
      if (
        !begun ||
        input.requestId !== REQUEST ||
        input.binding !== begun.binding ||
        input.code !== CODE ||
        ACCOUNT_OF[input.profileId] !== ACCOUNT
      ) {
        return { ok: false };
      }
      return { ok: true, accountId: ACCOUNT, profileIds: [P, P2] };
    },
    resolveAccount: async (profileId) =>
      ACCOUNT_OF[profileId]
        ? { ok: true, accountId: ACCOUNT_OF[profileId]! }
        : { ok: false, reason: "profile_not_found" },
    ...overrides,
  };
}

function seat(
  db: TestDb,
  weddingId: string,
  osnProfileId: string,
  role: "owner" | "editor" | "viewer" | "helper",
) {
  db.insert(weddingHosts)
    .values({
      id: `whost_${weddingId}_${osnProfileId}`,
      weddingId,
      osnProfileId,
      addedByOsnProfileId: osnProfileId,
      role,
      createdAt: Temporal.Instant.fromEpochMilliseconds(
        Temporal.Now.instant().epochMilliseconds - 86_400_000,
      ),
    })
    .run();
}

async function setup(
  overrides: Partial<AppOptions> & { bridgeOverrides?: Partial<OsnRemovalBridge> } = {},
) {
  const signalled: { topic: string; revoked: readonly string[] }[] = [];
  const realtimeHub: HubNamespace = {
    getByName: (topic) => ({
      publish: async (_signal, targets) => {
        signalled.push({ topic, revoked: [...(targets?.revoke ?? [])].toSorted() });
        return 1;
      },
      fetch: async () => new Response(null, { status: 426 }),
    }),
  };
  const db = createDb(":memory:");
  const wedding = (id: string, owners: string[], name = id) =>
    insertWedding(db, {
      id,
      slug: `slug-${id}`,
      displayName: name,
      owners,
      createdAt: Temporal.Instant.fromEpochMilliseconds(
        Temporal.Now.instant().epochMilliseconds - 2 * 86_400_000,
      ),
    });
  wedding("w_alone", [P], "Alone");
  wedding("w_sibling", [P2], "Sibling");
  wedding("w_shared", [P, O], "Shared");
  wedding("w_theirs", [O], "Theirs");
  wedding("w_theirs_edit", [O], "Theirs, edited");
  seat(db, "w_theirs_edit", P, "editor");
  const sessions = {
    person: await seedOrganiserSession(db, P),
    other: await seedOrganiserSession(db, O),
  };
  const log: BridgeLog = { begun: [], verified: [] };
  const mail = makeLogEmailLive();
  const { bridgeOverrides, ...appOverrides } = overrides;
  const app = createApp(db, {
    deletionRecords: memoryDeletionRecordStore(),
    osnTestKey: auth.key,
    organiserOrigin: PORTAL,
    accountRemovalLimiter: createRateLimiter({ maxRequests: 1000, windowMs: 60_000 }),
    accountRemovalBridge: stubBridge(log, bridgeOverrides),
    realtimeHub,
    emailLayer: mail.layer,
    organiserEmailLookup: async (ids) => ({
      answered: true,
      emails: new Map(ids.flatMap((id) => (ADDRESSES[id] ? [[id, ADDRESSES[id]] as const] : []))),
    }),
    resolveOsnProfileDisplays: async (ids) => {
      const known = new Map<string, { handle: string; displayName: string; avatarUrl: null }>([
        [P, { handle: "person", displayName: "Pat Person", avatarUrl: null }],
        [P2, { handle: "second", displayName: "Sam Second", avatarUrl: null }],
      ]);
      return new Map([...known].filter(([id]) => ids.includes(id)));
    },
    ...appOverrides,
  });
  const secure = (overrides.webOrigin ?? "").startsWith("https://");
  return { db, app, sessions, log, mail, signalled, secure };
}

type Setup = Awaited<ReturnType<typeof setup>>;

const call = (
  h: Setup,
  method: string,
  path: string,
  opts: { session?: string | null; removal?: string | null; body?: unknown; origin?: string } = {},
) => {
  const sessionName = h.secure ? "__Host-cire_org_session" : "cire_org_session";
  const cookies = [
    opts.session === null ? null : `${sessionName}=${opts.session ?? h.sessions.person}`,
    opts.removal ? opts.removal : null,
  ].filter((c): c is string => c !== null);
  const headers: Record<string, string> = {};
  if (cookies.length > 0) headers.cookie = cookies.join("; ");
  if (opts.origin) headers.origin = opts.origin;
  const init: RequestInit = { method, headers };
  if (opts.body !== undefined) {
    headers["content-type"] = "application/json";
    init.body = JSON.stringify(opts.body);
  }
  return appRequest(h.app, `/api/organiser${path}`, init);
};

async function confirmation(h: Setup): Promise<string> {
  const res = await call(h, "POST", "/account/removal/confirmation");
  expect(res.status).toBe(200);
  const set = res.headers.get("set-cookie") ?? "";
  return set.split(";")[0]!;
}

const remove = (h: Setup, removal: string | null, body: Record<string, unknown>) =>
  call(h, "DELETE", "/account", { removal, body: { code: CODE, ...body } });

const ANSWERS = {
  choices: { "cire:wedding:w_alone": "delete", "cire:wedding:w_sibling": "delete" },
};

const seatsOf = (db: TestDb, weddingId: string) =>
  db
    .select({ profile: weddingHosts.osnProfileId, role: weddingHosts.role })
    .from(weddingHosts)
    .where(eq(weddingHosts.weddingId, weddingId))
    .all()
    .toSorted((a, b) => a.profile.localeCompare(b.profile));

const deletedAt = (db: TestDb, weddingId: string) =>
  db.select({ at: weddings.deletedAt }).from(weddings).where(eq(weddings.id, weddingId)).get()?.at;

type Removal = Extract<DeletionRecord, { kind: "organiser_data_removed" }>;

const bySeat = (a: { weddingId: string; profileId: string }, b: typeof a) =>
  `${a.weddingId} ${a.profileId}`.localeCompare(`${b.weddingId} ${b.profileId}`);

const outcomeOf = (record: DeletionRecord | undefined) => {
  const outcome = (record as Removal | undefined)?.outcome;
  return (
    outcome && {
      ...outcome,
      deletedWeddings: outcome.deletedWeddings.toSorted(),
      removedSeats: outcome.removedSeats.toSorted(bySeat),
    }
  );
};

const seatsList = (...seats: [weddingId: string, profileId: string][]) =>
  seats.map(([weddingId, profileId]) => ({ weddingId, profileId })).toSorted(bySeat);

const sessionsOf = (db: TestDb, profileId: string) =>
  db
    .select({ id: organiserSessions.id })
    .from(organiserSessions)
    .where(eq(organiserSessions.osnProfileId, profileId))
    .all().length;

function untouched(db: TestDb) {
  for (const id of ["w_alone", "w_sibling", "w_shared", "w_theirs", "w_theirs_edit"]) {
    expect({ id, deletedAt: deletedAt(db, id) }).toEqual({ id, deletedAt: null });
  }
  expect(seatsOf(db, "w_shared")).toEqual([
    { profile: O, role: "owner" },
    { profile: P, role: "owner" },
  ]);
  expect(sessionsOf(db, P)).toBe(1);
  expect(sessionsOf(db, O)).toBe(1);
}

describe("a host's removal of their Cire data: refusals", () => {
  it("C1, F37: no organiser session is refused on all five routes", async () => {
    const h = await guestSetup();
    for (const [method, path] of [
      ["POST", "/account/removal/preview"],
      ["POST", "/account/removal/confirmation"],
      ["DELETE", "/account"],
      ["POST", "/account/guest-removal/preview"],
      ["DELETE", "/account/guest-links"],
    ] as const) {
      const res = await call(h, method, path, { session: null, body: {} });
      expect({ method, path, status: res.status }).toEqual({ method, path, status: 401 });
    }
    expect(h.log.begun).toEqual([]);
    expect(h.log.verified).toEqual([]);
    untouched(h.db);
    guestUntouched(h.db);
  });

  it("C2: no confirmation cookie, or one that is not this browser's shape, is refused before osn-api is asked", async () => {
    const h = await setup();
    const refusedBefore = await counterValue(CIRE_METRICS.accountRemovalRequests, {
      result: "confirmation_required",
    });
    for (const removal of [
      null,
      "cire_removal=not-a-pair",
      "cire_removal=a.b.c",
      `cire_removal=${REQUEST}.${"s".repeat(43)}.${"x".repeat(20)}`,
      `cire_removal=${REQUEST}.${"s".repeat(20)} ${"s".repeat(20)}`,
    ]) {
      const res = await remove(h, removal, ANSWERS);
      expect({ removal, status: res.status, body: await jsonBody(res) }).toEqual({
        removal,
        status: 403,
        body: { error: "confirmation_required" },
      });
    }
    expect(h.log.verified).toEqual([]);
    expect(
      await counterValue(CIRE_METRICS.accountRemovalRequests, { result: "confirmation_required" }),
    ).toBe(refusedBefore + 5);
    untouched(h.db);
  });

  it("C2b, F37: a body outside the removal's or a preview's shape is refused 400 before osn-api is asked", async () => {
    const h = await setup();
    const cookie = await confirmation(h);
    for (const body of [
      undefined,
      {},
      { code: CODE, choices: { "cire:wedding:w_alone": "keep" } },
      { code: CODE, deleteEverything: "yes" },
    ]) {
      const res = await call(h, "DELETE", "/account", { removal: cookie, body });
      expect({ body, status: res.status, answer: await jsonBody(res) }).toEqual({
        body,
        status: 400,
        answer: { error: "invalid_body" },
      });
    }
    expect(h.log.verified).toEqual([]);
    for (const body of [{ code: 5 }, { code: "x".repeat(65) }]) {
      const res = await call(h, "POST", "/account/removal/preview", { removal: cookie, body });
      expect({ body, status: res.status, answer: await jsonBody(res) }).toEqual({
        body,
        status: 400,
        answer: { error: "invalid_body" },
      });
    }
    expect(h.log.verified).toEqual([]);
    for (const body of [{ code: 5 }, { code: "x".repeat(65) }]) {
      const res = await guestPreview(h, cookie, body);
      expect({ body, status: res.status, answer: await jsonBody(res) }).toEqual({
        body,
        status: 400,
        answer: { error: "invalid_body" },
      });
    }
    expect(h.log.verified).toEqual([]);
    untouched(h.db);
  });

  it("C3: a confirmation osn-api refuses is 403; osn-api unreachable, or no ARC key, is 503; nothing is written", async () => {
    const refused = await setup();
    const cookie = await confirmation(refused);
    const wrong = await call(refused, "DELETE", "/account", {
      removal: cookie,
      body: { code: "code_not_the_one_confirmed", ...ANSWERS },
    });
    expect(wrong.status).toBe(403);
    untouched(refused.db);

    const down = await setup({
      bridgeOverrides: {
        verify: async () => {
          throw new Error("osn-api unreachable");
        },
      },
    });
    const downCookie = await confirmation(down);
    expect((await remove(down, downCookie, ANSWERS)).status).toBe(503);
    untouched(down.db);

    const keyless = await setup({ accountRemovalBridge: undefined });
    expect((await call(keyless, "POST", "/account/removal/confirmation")).status).toBe(503);
    expect((await remove(keyless, `cire_removal=${REQUEST}.${CODE}`, ANSWERS)).status).toBe(503);
    untouched(keyless.db);
  });

  it("C4: a confirmed account that is not the signed-in profile's is refused", async () => {
    const h = await setup({
      bridgeOverrides: { resolveAccount: async () => ({ ok: true, accountId: OTHER_ACCOUNT }) },
    });
    const cookie = await confirmation(h);
    const res = await remove(h, cookie, ANSWERS);
    expect(res.status).toBe(403);
    untouched(h.db);
  });

  it("C5: a wedding the person's other profile alone owns needs its answer too, and is listed", async () => {
    const h = await setup();
    const cookie = await confirmation(h);
    const res = await remove(h, cookie, { choices: { "cire:wedding:w_alone": "delete" } });
    expect(res.status).toBe(409);
    const body = (await jsonBody(res)) as {
      error: string;
      openActions: { id: string; weddingId: string | null }[];
      weddings: { weddingId: string; soleOwner: boolean }[];
    };
    expect(body.error).toBe("open_actions");
    expect(body.openActions.map((a) => a.weddingId).toSorted()).toEqual(["w_alone", "w_sibling"]);
    expect(body.weddings.find((w) => w.weddingId === "w_sibling")?.soleOwner).toBe(true);
    expect(body.weddings.some((w) => w.weddingId === "w_theirs")).toBe(false);
    expect((await remove(h, cookie, {})).status).toBe(409);
    untouched(h.db);
  });

  it("C5b: the refusal for an unanswered wedding is counted, and reads the sole-owned weddings once", async () => {
    const h = await setup();
    const cookie = await confirmation(h);
    const counted = () =>
      counterValue(CIRE_METRICS.accountRemovalRequests, { result: "open_actions" });
    const before = await counted();
    const statements = recordStatements(h.db);
    const res = await remove(h, cookie, {});
    expect(res.status).toBe(409);
    expect(((await jsonBody(res)) as { error: string }).error).toBe("open_actions");
    expect(await counted()).toBe(before + 1);
    const reads = statements.filter((s) => /^select .* from "wedding_hosts"/i.test(s.sql));
    expect(reads).toHaveLength(3);
    untouched(h.db);
  });

  it("C5c: the removal reads the payout holds and the sole-owned weddings together", async () => {
    const h = await setup();
    const cookie = await confirmation(h);
    const soleRead = Promise.withResolvers<"together">();
    beforeStatement(h.db, /^select .* from "wedding_hosts"/i, () => soleRead.resolve("together"));
    const order: string[] = [];
    const holds = spyOn(accountRemovalService, "payoutHolds").mockImplementation(() =>
      Effect.promise(async () => {
        const apart = new Promise<"apart">((resolve) => setTimeout(() => resolve("apart"), 500));
        order.push(await Promise.race([soleRead.promise, apart]));
        return [];
      }),
    );
    try {
      expect((await remove(h, cookie, {})).status).toBe(409);
    } finally {
      holds.mockRestore();
    }
    expect(order).toEqual(["together"]);
    untouched(h.db);
  });

  it("C14: the routes share one per-person limit, and a refused call asks osn-api nothing", async () => {
    const h = await setup({
      accountRemovalLimiter: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
    });
    expect((await call(h, "POST", "/account/removal/preview", { body: {} })).status).toBe(200);
    expect((await call(h, "POST", "/account/removal/confirmation")).status).toBe(429);
    expect(h.log.begun).toEqual([]);
    expect(h.log.verified).toEqual([]);
  });

  it("C15: a database fault answers 500 on the preview and the removal, and removes nothing", async () => {
    const h = await setup();
    const cookie = await confirmation(h);
    const before = await counterValue(CIRE_METRICS.accountRemovalRequests, { result: "error" });
    h.db.run(sql`DROP TABLE host_rsvp_notices`);
    const preview = await call(h, "POST", "/account/removal/preview", { body: {} });
    expect(preview.status).toBe(200);
    const removal = await remove(h, cookie, ANSWERS);
    expect({ status: removal.status, body: await jsonBody(removal) }).toEqual({
      status: 500,
      body: { error: "Internal error" },
    });
    expect(await counterValue(CIRE_METRICS.accountRemovalRequests, { result: "error" })).toBe(
      before + 1,
    );
    h.db.run(sql`DROP TABLE wedding_hosts`);
    const broken = await call(h, "POST", "/account/removal/preview", { body: {} });
    expect({ status: broken.status, body: await jsonBody(broken) }).toEqual({
      status: 500,
      body: { error: "Internal error" },
    });
  });
});

describe("a host's removal of their Cire data: the holder of a payout account", () => {
  function holds(db: TestDb, weddingId: string, profile: string) {
    const now = Temporal.Now.instant();
    db.insert(registrySettings)
      .values({
        weddingId,
        stripeAccountId: `acct_${weddingId}`,
        stripeConnectedByOsnProfileId: profile,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }

  const connectorOf = (db: TestDb, weddingId: string) =>
    db
      .select({ connector: registrySettings.stripeConnectedByOsnProfileId })
      .from(registrySettings)
      .where(eq(registrySettings.weddingId, weddingId))
      .get()?.connector;

  it("H1: refuses while the person holds a shared wedding's account as an owner, saying how to go on, and removes nothing", async () => {
    const h = await setup();
    holds(h.db, "w_shared", P);
    const cookie = await confirmation(h);
    const before = await counterValue(CIRE_METRICS.accountRemovalRequests, {
      result: "holds_payout_account",
    });
    let res: Response | undefined;
    const logs = await captureLogs(async () => {
      res = await remove(h, cookie, ANSWERS);
    });

    expect(res!.status).toBe(409);
    const body = (await jsonBody(res!)) as {
      error: string;
      message: string;
      weddings: { weddingId: string; name: string }[];
    };
    expect(Object.keys(body).toSorted()).toEqual(["error", "message", "weddings"]);
    expect(body.error).toBe("holds_payout_account");
    expect(body.weddings).toEqual([{ weddingId: "w_shared", name: "Shared" }]);
    expect(body.message).toContain("hand money gifts to another owner");
    expect(body.message).toContain("disconnect");
    expect(body.message).toContain("Money gifts");
    untouched(h.db);
    expect(connectorOf(h.db, "w_shared")).toBe(P);
    expect(seatsOf(h.db, "w_alone")).toEqual([{ profile: P, role: "owner" }]);

    expect(
      await counterValue(CIRE_METRICS.accountRemovalRequests, { result: "holds_payout_account" }),
    ).toBe(before + 1);
    expect(logs).toContain("account removal refused: holds payout account");
    for (const named of ["w_shared", "Shared", P, P2, O, ACCOUNT]) {
      expect(logs).not.toContain(named);
    }
  });

  it("H1b: refuses when the account's other profile holds it", async () => {
    const h = await setup();
    seat(h.db, "w_theirs", P2, "owner");
    holds(h.db, "w_theirs", P2);
    const cookie = await confirmation(h);
    const res = await remove(h, cookie, ANSWERS);
    expect(res.status).toBe(409);
    expect(((await jsonBody(res)) as { weddings: unknown }).weddings).toEqual([
      { weddingId: "w_theirs", name: "Theirs" },
    ]);
    untouched(h.db);
  });

  it("H1c: the preview marks the wedding whose account the person holds, as it marks one they alone own", async () => {
    const h = await setup();
    holds(h.db, "w_shared", P);
    holds(h.db, "w_theirs", O);
    const res = await call(h, "POST", "/account/removal/preview", { body: {} });
    expect(res.status).toBe(200);
    const listed = (
      (await jsonBody(res)) as {
        weddings: { weddingId: string; payoutHolder: boolean }[];
      }
    ).weddings;
    expect(Object.fromEntries(listed.map((w) => [w.weddingId, w.payoutHolder]))).toEqual({
      w_alone: false,
      w_shared: true,
      w_theirs_edit: false,
    });
  });

  it("H1d: an account connected after the route's read keeps the holder's seat; the portal's next call is refused", async () => {
    const store = memoryDeletionRecordStore();
    const h = await setup({ deletionRecords: store });
    seat(h.db, "w_shared", P2, "viewer");
    const cookie = await confirmation(h);
    beforeStatement(h.db, /^update "weddings" set "deleted_at"/i, () => holds(h.db, "w_shared", P));

    const first = await remove(h, cookie, ANSWERS);
    expect(first.status).toBe(202);
    expect(seatsOf(h.db, "w_shared")).toEqual([
      { profile: O, role: "owner" },
      { profile: P, role: "owner" },
    ]);
    expect(connectorOf(h.db, "w_shared")).toBe(P);
    expect(h.signalled.find((sig) => sig.topic === "cire:wedding:w_shared")?.revoked).toEqual([]);
    expect(h.signalled.map((sig) => sig.topic).toSorted()).toEqual(
      ["w_alone", "w_shared", "w_sibling"].map((id) => `cire:wedding:${id}`),
    );
    expect(store.records()).toHaveLength(1);
    expect(outcomeOf(store.records()[0])).toEqual({
      deletedWeddings: ["w_alone", "w_sibling"],
      removedSeats: seatsList(["w_alone", P], ["w_sibling", P2], ["w_shared", P2]),
      unsettledWeddings: [],
      cleanUp: "not_run",
      finished: false,
      doneAt: expect.any(Number),
    });
    expect(sessionsOf(h.db, P)).toBe(1);
    expect(sessionsOf(h.db, O)).toBe(1);
    expect(seatsOf(h.db, "w_theirs")).toEqual([{ profile: O, role: "owner" }]);

    const next = await remove(h, cookie, ANSWERS);
    expect(next.status).toBe(409);
    expect(((await jsonBody(next)) as { weddings: unknown }).weddings).toEqual([
      { weddingId: "w_shared", name: "Shared" },
    ]);
  });

  it("H1e: a removal the payout race stops keeps its record when it removed a seat, and drops it when it removed none", async () => {
    const partStore = memoryDeletionRecordStore();
    const part = await setup({ deletionRecords: partStore });
    const partCookie = await confirmation(part);
    beforeStatement(part.db, /^update "weddings" set "deleted_at"/i, () =>
      holds(part.db, "w_shared", P),
    );
    expect((await remove(part, partCookie, ANSWERS)).status).toBe(202);
    expect(seatsOf(part.db, "w_alone")).toEqual([]);
    expect(partStore.records().map(({ kind }) => kind)).toEqual(["organiser_data_removed"]);
    expect(outcomeOf(partStore.records()[0])).toEqual({
      deletedWeddings: ["w_alone", "w_sibling"],
      removedSeats: seatsList(["w_alone", P], ["w_sibling", P2]),
      unsettledWeddings: [],
      cleanUp: "not_run",
      finished: false,
      doneAt: expect.any(Number),
    });

    const noneStore = memoryDeletionRecordStore();
    const none = await setup({ deletionRecords: noneStore });
    none.db
      .delete(weddingHosts)
      .where(inArray(weddingHosts.weddingId, ["w_alone", "w_sibling"]))
      .run();
    const noneCookie = await confirmation(none);
    beforeStatement(none.db, /^update "weddings" set "deleted_at"/i, () =>
      holds(none.db, "w_shared", P),
    );
    expect((await remove(none, noneCookie, {})).status).toBe(202);
    expect(seatsOf(none.db, "w_shared")).toEqual([
      { profile: O, role: "owner" },
      { profile: P, role: "owner" },
    ]);
    expect(noneStore.records()).toEqual([]);
  });

  it("H1g: a record the store fails to drop still answers 202, and is logged by its key alone", async () => {
    const memory = memoryDeletionRecordStore();
    const keys: string[] = [];
    const store: DeletionRecordStore = {
      ...memory,
      write: (record) =>
        memory.write(record).pipe(Effect.tap(({ key }) => Effect.sync(() => keys.push(key)))),
      discard: ({ kind, key }) =>
        Effect.fail(new DeletionRecordWriteError({ kind, reason: "failed", key })),
    };
    const h = await setup({ deletionRecords: store });
    h.db
      .delete(weddingHosts)
      .where(inArray(weddingHosts.weddingId, ["w_alone", "w_sibling"]))
      .run();
    const cookie = await confirmation(h);
    beforeStatement(h.db, /^update "weddings" set "deleted_at"/i, () => holds(h.db, "w_shared", P));
    let res: Response | undefined;
    const logs = await captureLogs(async () => {
      res = await remove(h, cookie, {});
    });

    expect(res!.status).toBe(202);
    const [record] = memory.records();
    expect(record?.kind).toBe("organiser_data_removed");
    expect(keys).toHaveLength(1);
    expect(logs).toContain("deletion record settle failed");
    expect(logs).toContain("kind: organiser_data_removed");
    expect(logs).toContain("reason: failed");
    expect(logs).toContain(`key: ${keys[0]}`);
    for (const named of [P, P2, O, ACCOUNT, "w_shared"]) {
      expect(logs).not.toContain(named);
    }
  });

  it("H1i: a seat below owner promoted before the batch does not hide the holder's kept seat", async () => {
    const h = await setup();
    seat(h.db, "w_shared", P2, "viewer");
    const cookie = await confirmation(h);
    beforeStatement(h.db, /^update "weddings" set "deleted_at"/i, () => {
      holds(h.db, "w_shared", P);
      h.db
        .update(weddingHosts)
        .set({ role: "owner" })
        .where(and(eq(weddingHosts.weddingId, "w_shared"), eq(weddingHosts.osnProfileId, P2)))
        .run();
    });
    expect((await remove(h, cookie, ANSWERS)).status).toBe(202);
    expect(seatsOf(h.db, "w_shared")).toEqual([
      { profile: O, role: "owner" },
      { profile: P, role: "owner" },
    ]);
    expect(h.signalled.find((sig) => sig.topic === "cire:wedding:w_shared")?.revoked).toEqual([]);
    expect(seatsOf(h.db, "w_theirs_edit")).toEqual([
      { profile: O, role: "owner" },
      { profile: P, role: "editor" },
    ]);
  });

  it("H1j: a seat below owner another request took before the batch does not read as kept", async () => {
    const h = await setup();
    seat(h.db, "w_shared", P2, "viewer");
    const cookie = await confirmation(h);
    beforeStatement(h.db, /^update "weddings" set "deleted_at"/i, () =>
      h.db
        .delete(weddingHosts)
        .where(and(eq(weddingHosts.weddingId, "w_shared"), eq(weddingHosts.osnProfileId, P2)))
        .run(),
    );
    expect((await remove(h, cookie, ANSWERS)).status).toBe(200);
    expect(seatsOf(h.db, "w_shared")).toEqual([{ profile: O, role: "owner" }]);
  });

  it("H1h: an owner seat another request demoted before the batch is listed as removed, not as kept", async () => {
    const store = memoryDeletionRecordStore();
    const h = await setup({ deletionRecords: store });
    seat(h.db, "w_shared", P2, "owner");
    const cookie = await confirmation(h);
    beforeStatement(h.db, /^update "weddings" set "deleted_at"/i, () =>
      h.db
        .update(weddingHosts)
        .set({ role: "viewer" })
        .where(and(eq(weddingHosts.weddingId, "w_shared"), eq(weddingHosts.osnProfileId, P2)))
        .run(),
    );
    expect((await remove(h, cookie, ANSWERS)).status).toBe(200);
    expect(seatsOf(h.db, "w_shared")).toEqual([{ profile: O, role: "owner" }]);
    expect(outcomeOf(store.records()[0])).toEqual({
      deletedWeddings: ["w_alone", "w_sibling"],
      removedSeats: seatsList(
        ["w_alone", P],
        ["w_sibling", P2],
        ["w_shared", P],
        ["w_shared", P2],
        ["w_theirs_edit", P],
      ),
      unsettledWeddings: [],
      cleanUp: "done",
      finished: true,
      doneAt: expect.any(Number),
    });
  });

  it("H1f: a removal for an account that owns no wedding keeps its record", async () => {
    const store = memoryDeletionRecordStore();
    const h = await setup({ deletionRecords: store });
    h.db
      .delete(weddingHosts)
      .where(inArray(weddingHosts.weddingId, ["w_alone", "w_sibling", "w_shared"]))
      .run();
    expect((await remove(h, await confirmation(h), {})).status).toBe(200);
    expect(seatsOf(h.db, "w_theirs_edit")).toEqual([{ profile: O, role: "owner" }]);
    expect(store.records().map(({ kind }) => kind)).toEqual(["organiser_data_removed"]);
  });

  it("H2: asks for the confirmation first, and names the holder ahead of unanswered weddings", async () => {
    const h = await setup();
    holds(h.db, "w_shared", P);
    expect((await remove(h, null, ANSWERS)).status).toBe(403);

    const cookie = await confirmation(h);
    const res = await remove(h, cookie, {});
    expect(res.status).toBe(409);
    expect(((await jsonBody(res)) as { error: string }).error).toBe("holds_payout_account");
    untouched(h.db);
  });

  it("H3: refuses no one who holds no account there as an owner beside another", async () => {
    const theirs = await setup();
    holds(theirs.db, "w_shared", O);
    expect((await remove(theirs, await confirmation(theirs), ANSWERS)).status).toBe(200);
    expect(seatsOf(theirs.db, "w_shared")).toEqual([{ profile: O, role: "owner" }]);
    expect(connectorOf(theirs.db, "w_shared")).toBe(O);

    const own = await setup();
    holds(own.db, "w_alone", P);
    holds(own.db, "w_theirs_edit", P);
    holds(own.db, "w_shared", P);
    own.db
      .update(weddings)
      .set({ deletedAt: Temporal.Now.instant() })
      .where(eq(weddings.id, "w_shared"))
      .run();
    expect((await remove(own, await confirmation(own), ANSWERS)).status).toBe(200);
    expect(seatsOf(own.db, "w_alone")).toEqual([]);
    expect(deletedAt(own.db, "w_alone")).not.toBeNull();
    expect(seatsOf(own.db, "w_theirs_edit")).toEqual([{ profile: O, role: "owner" }]);
    expect(seatsOf(own.db, "w_shared")).toEqual([{ profile: O, role: "owner" }]);
  });
});

describe("a host's removal of their Cire data: what it removes", () => {
  it("C6: removes every seat of both profiles, deletes the weddings left with no owner, ends the person's sessions, and touches no one else's", async () => {
    const h = await setup();
    h.db
      .insert(directoryVendors)
      .values({
        id: "dv_mine",
        name: "Florist",
        claimedByProfileId: P,
        reviewProfileId: P,
        reviewOrgId: "org_mine",
        reviewRequestedAt: Temporal.Now.instant(),
        createdAt: Temporal.Now.instant(),
        updatedAt: Temporal.Now.instant(),
      })
      .run();
    for (const statement of fullWeddingStatements("wed_guest", {
      owner: O,
      now: Temporal.Now.instant(),
    })) {
      h.db.run(statement);
    }
    h.db.run(
      sql.raw(
        `UPDATE guest_account_links SET osn_account_id = '${ACCOUNT}', osn_profile_id = '${P}' WHERE id = 'gal_wed_guest'`,
      ),
    );
    const doneBefore = await counterValue(CIRE_METRICS.accountRemovalRequests, { result: "done" });
    const cookie = await confirmation(h);
    const res = await remove(h, cookie, ANSWERS);

    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ status: "done" });
    const cleared = res.headers.getSetCookie();
    expect(cleared.some((c) => c.startsWith("cire_org_session=;") && /Max-Age=0/i.test(c))).toBe(
      true,
    );
    expect(cleared.some((c) => c.startsWith("cire_removal=;") && /Max-Age=0/i.test(c))).toBe(true);
    expect(await counterValue(CIRE_METRICS.accountRemovalRequests, { result: "done" })).toBe(
      doneBefore + 1,
    );
    const listing = h.db
      .select()
      .from(directoryVendors)
      .where(eq(directoryVendors.id, "dv_mine"))
      .get();
    expect([listing?.claimedByProfileId, listing?.reviewProfileId]).toEqual([P, P]);
    expect(
      h.db.select().from(guestAccountLinks).where(eq(guestAccountLinks.osnProfileId, P)).all(),
    ).toHaveLength(1);
    expect(h.signalled.map((sig) => sig.topic).toSorted()).toEqual(
      ["w_alone", "w_shared", "w_sibling", "w_theirs_edit"].map((id) => `cire:wedding:${id}`),
    );
    expect(h.signalled.every((sig) => sig.revoked.join() === [P, P2].toSorted().join())).toBe(true);

    expect(deletedAt(h.db, "w_alone")).not.toBeNull();
    expect(deletedAt(h.db, "w_sibling")).not.toBeNull();
    expect(seatsOf(h.db, "w_alone")).toEqual([]);
    expect(seatsOf(h.db, "w_sibling")).toEqual([]);
    expect(deletedAt(h.db, "w_shared")).toBeNull();
    expect(seatsOf(h.db, "w_shared")).toEqual([{ profile: O, role: "owner" }]);
    expect(seatsOf(h.db, "w_theirs_edit")).toEqual([{ profile: O, role: "owner" }]);
    expect(sessionsOf(h.db, P)).toBe(0);

    expect(deletedAt(h.db, "w_theirs")).toBeNull();
    expect(seatsOf(h.db, "w_theirs")).toEqual([{ profile: O, role: "owner" }]);
    expect(sessionsOf(h.db, O)).toBe(1);
  });

  it("C7: deleteEverything answers every wedding the person alone owns", async () => {
    const h = await setup();
    const cookie = await confirmation(h);
    const res = await remove(h, cookie, { deleteEverything: true });
    expect(res.status).toBe(200);
    expect(deletedAt(h.db, "w_alone")).not.toBeNull();
    expect(deletedAt(h.db, "w_sibling")).not.toBeNull();
    expect(deletedAt(h.db, "w_theirs")).toBeNull();
  });

  it("C8: past three owned weddings it answers not finished, and the same confirmation finishes it", async () => {
    const h = await setup();
    for (let i = 0; i < MAX_OWNED_WEDDINGS_PER_CALL; i += 1) {
      insertWedding(h.db, {
        id: `w_more_${i}`,
        slug: `slug-more-${i}`,
        displayName: `More ${i}`,
        owners: [P, O],
        createdAt: Temporal.Instant.fromEpochMilliseconds(
          Temporal.Now.instant().epochMilliseconds - 86_400_000,
        ),
      });
    }
    const cookie = await confirmation(h);

    const first = await remove(h, cookie, ANSWERS);
    expect(first.status).toBe(202);
    expect(await jsonBody(first)).toEqual({ status: "not_finished" });
    expect(sessionsOf(h.db, P)).toBe(1);
    expect(h.signalled).toHaveLength(MAX_OWNED_WEDDINGS_PER_CALL);
    expect(h.signalled.some((sig) => sig.topic === "cire:wedding:w_theirs_edit")).toBe(false);

    const second = await remove(h, cookie, ANSWERS);
    expect(second.status).toBe(200);
    expect(h.signalled.some((sig) => sig.topic === "cire:wedding:w_theirs_edit")).toBe(true);
    for (let i = 0; i < MAX_OWNED_WEDDINGS_PER_CALL; i += 1) {
      expect(seatsOf(h.db, `w_more_${i}`)).toEqual([{ profile: O, role: "owner" }]);
    }
    expect(seatsOf(h.db, "w_theirs")).toEqual([{ profile: O, role: "owner" }]);
    expect(sessionsOf(h.db, O)).toBe(1);
  });

  it("C9: the owner who stays on a shared wedding is told the person left; the person is not; no budget row names them", async () => {
    const h = await setup();
    const cookie = await confirmation(h);
    expect((await remove(h, cookie, ANSWERS)).status).toBe(200);

    const sent = h.mail.recorded();
    expect(sent.map((m) => m.to)).toEqual(["other@example.test"]);
    expect(sent[0]?.template).toBe("wedding-owner-change");
    expect(sent[0]?.text).toContain("Pat Person (@person) left Shared");
    const keys = h.db
      .select({ key: ownerNoticeBudget.key })
      .from(ownerNoticeBudget)
      .all()
      .map((r) => r.key);
    expect(keys.filter((key) => key.includes(P))).toEqual([]);
    expect(keys).toContain("wedding:w_shared");
  });

  it("C9b: a wedding a sibling profile shared is told that profile left, never the signed-in one", async () => {
    const h = await setup();
    insertWedding(h.db, {
      id: "w_sibling_shared",
      slug: "slug-w_sibling_shared",
      displayName: "Sibling Shared",
      owners: [P2, O],
      createdAt: Temporal.Instant.fromEpochMilliseconds(
        Temporal.Now.instant().epochMilliseconds - 86_400_000,
      ),
    });
    seat(h.db, "w_sibling_shared", P, "editor");
    const cookie = await confirmation(h);
    expect((await remove(h, cookie, ANSWERS)).status).toBe(202);
    expect((await remove(h, cookie, ANSWERS)).status).toBe(200);
    const told = h.mail.recorded().filter((m) => m.text?.includes("Sibling Shared"));
    expect(told.map((m) => m.to)).toEqual(["other@example.test"]);
    expect(told[0]?.text).toContain("Sam Second (@second) left Sibling Shared");
    expect(told[0]?.text).not.toContain("Pat Person");
  });

  it("C13: the worst case, three owned weddings each told to another owner, stays inside 50 D1 statements", async () => {
    const h = await setup();
    h.db.delete(weddingHosts).where(eq(weddingHosts.osnProfileId, P2)).run();
    h.db.delete(weddingHosts).where(eq(weddingHosts.weddingId, "w_alone")).run();
    seat(h.db, "w_alone", O, "owner");
    seat(h.db, "w_alone", P, "owner");
    seat(h.db, "w_sibling", O, "owner");
    seat(h.db, "w_sibling", P, "owner");
    const cookie = await confirmation(h);
    const statements = recordStatements(h.db);
    const res = await remove(h, cookie, {});
    expect(res.status).toBe(200);
    expect(h.mail.recorded()).toHaveLength(3);
    expect(statements.length).toBeLessThanOrEqual(50);
  });

  it("C13b: three owned weddings each owned by both of the account's profiles, so six notices, stays inside 50 D1 statements", async () => {
    const h = await setup();
    h.db.delete(weddingHosts).where(eq(weddingHosts.weddingId, "w_alone")).run();
    h.db.delete(weddingHosts).where(eq(weddingHosts.weddingId, "w_sibling")).run();
    h.db.delete(weddingHosts).where(eq(weddingHosts.weddingId, "w_shared")).run();
    for (const id of ["w_alone", "w_sibling", "w_shared"]) {
      seat(h.db, id, O, "owner");
      seat(h.db, id, P, "owner");
      seat(h.db, id, P2, "owner");
    }
    const cookie = await confirmation(h);
    const statements = recordStatements(h.db);
    const res = await remove(h, cookie, {});
    expect(res.status).toBe(200);
    expect(h.mail.recorded()).toHaveLength(6);
    expect(statements.length).toBeLessThanOrEqual(50);
  });
});

describe("a host's removal of their Cire data: what one call sends, and how the calls end", () => {
  const PROFILES = [P, P2, "usr_person_3", "usr_person_4", "usr_person_5"];
  const WEDDINGS = ["w_alone", "w_shared", "w_sibling"];

  const seatsLeft = (h: Setup, profiles: readonly string[]) =>
    WEDDINGS.map((id) => seatsOf(h.db, id).filter((s) => profiles.includes(s.profile)).length);

  async function removeAll(
    expected: boolean,
    profiles: readonly string[],
    owned: number,
    support: SupportConfig = NO_SUPPORT,
  ) {
    const h = await setup({
      ai: { binding: null, expected },
      support,
      bridgeOverrides: {
        verify: async () => ({ ok: true, accountId: ACCOUNT, profileIds: [...profiles] }),
      },
    });
    for (const id of WEDDINGS) {
      h.db.delete(weddingHosts).where(eq(weddingHosts.weddingId, id)).run();
      seat(h.db, id, O, "owner");
    }
    for (const id of WEDDINGS.slice(0, owned)) {
      for (const profile of profiles) seat(h.db, id, profile, "owner");
    }
    const cookie = await confirmation(h);
    const statements = recordStatements(h.db);
    const calls: { status: number; sent: number; left: number[] }[] = [];
    do {
      const before = statements.length;
      // oxlint-disable-next-line no-await-in-loop -- each call takes what the last one left
      const { status } = await remove(h, cookie, {});
      calls.push({ status, sent: statements.length - before, left: seatsLeft(h, profiles) });
    } while (calls.at(-1)?.status === 202 && calls.length < 5);
    return { h, calls };
  }

  it.each([
    [false, false, 1, 41],
    [false, false, 2, 50],
    [false, false, 3, 47],
    [false, false, 4, 38],
    [false, false, 5, 41],
    [true, false, 1, 38],
    [true, false, 2, 44],
    [true, false, 3, 50],
    [true, false, 4, 40],
    [true, false, 5, 43],
    [false, true, 1, 42],
    [false, true, 2, 42],
    [false, true, 3, 36],
    [false, true, 4, 39],
    [false, true, 5, 42],
    [true, true, 1, 39],
    [true, true, 2, 45],
    [true, true, 3, 38],
    [true, true, 4, 41],
    [true, true, 5, 44],
  ])(
    "AI Worker expected %j, support Worker expected %j, %i profiles owning one, two or three weddings: at most %i of 50 D1 statements a call",
    async (expected, supported, count, most) => {
      const profiles = PROFILES.slice(0, count);
      const sent: number[] = [];
      for (const owned of [1, 2, 3]) {
        const support = supported
          ? { ...NO_SUPPORT, ...fakeForgetWorker(), expected: true }
          : NO_SUPPORT;
        // oxlint-disable-next-line no-await-in-loop -- one app at a time, so each count is its own
        const { h, calls } = await removeAll(expected, profiles, owned, support);
        sent.push(...calls.map((made) => made.sent));
        expect(calls.at(-1)?.status).toBe(200);
        expect(seatsLeft(h, profiles)).toEqual([0, 0, 0]);
        expect(h.mail.recorded()).toHaveLength(owned * count);
      }
      expect(Math.max(...sent)).toBe(most);
    },
  );

  it.each([false, true])(
    "five profiles owning three weddings lose one wedding a call, whole, and end clean (Worker expected %j)",
    async (expected) => {
      const { h, calls } = await removeAll(expected, PROFILES, 3);
      expect(calls.map(({ status, left }) => ({ status, left }))).toEqual([
        { status: 202, left: [0, 5, 5] },
        { status: 202, left: [0, 0, 5] },
        { status: 200, left: [0, 0, 0] },
      ]);
      for (const id of WEDDINGS) {
        expect(seatsOf(h.db, id)).toEqual([{ profile: O, role: "owner" }]);
        expect(deletedAt(h.db, id)).toBeNull();
      }
      expect(h.mail.recorded()).toHaveLength(15);
      expect(seatsOf(h.db, "w_theirs_edit")).toEqual([{ profile: O, role: "owner" }]);
      expect(sessionsOf(h.db, P)).toBe(0);
      expect(sessionsOf(h.db, O)).toBe(1);
      const queued = h.db.all<{ wedding_id: string; profile_id: string }>(
        sql`SELECT wedding_id, profile_id FROM ai_endings`,
      );
      expect(queued.map((r) => `${r.wedding_id} ${r.profile_id}`).toSorted()).toEqual(
        expected
          ? [
              ...WEDDINGS.flatMap((id) => PROFILES.map((profile) => `${id} ${profile}`)),
              `w_theirs_edit ${P}`,
            ].toSorted()
          : [],
      );
    },
  );

  it("where the support Worker is expected, three profiles on two weddings take two calls, and the last alone asks it to forget them", async () => {
    const worker = fakeForgetWorker();
    const { h, calls } = await removeAll(false, PROFILES.slice(0, 3), 2, {
      binding: worker.binding,
      expected: true,
      open: false,
    });
    expect(calls.map(({ status, left }) => ({ status, left }))).toEqual([
      { status: 202, left: [0, 3, 0] },
      { status: 200, left: [0, 0, 0] },
    ]);
    const queued = h.db.all<{ profile: string; before: number }>(
      sql`SELECT id AS profile, asked_at AS before FROM support_forgets ORDER BY id`,
    );
    expect(queued.map(({ profile }) => profile)).toEqual(PROFILES.slice(0, 3).toSorted());
    expect(worker.calls).toHaveLength(1);
    const [asked] = worker.calls;
    expect(asked).toMatchObject({ method: "forgetPeople" });
    expect(
      asked!.method === "forgetPeople" &&
        asked!.input.people.toSorted((a, b) => a.profile.localeCompare(b.profile)),
    ).toEqual(queued);
  });

  it("where the Worker is expected, a third owned wedding waits for a second call, which finishes", async () => {
    const { calls } = await removeAll(true, [P], 3);
    expect(calls.map(({ status, left }) => ({ status, left }))).toEqual([
      { status: 202, left: [0, 0, 1] },
      { status: 200, left: [0, 0, 0] },
    ]);
  });
});

describe("a host's removal of their Cire data: the preview and the confirmation", () => {
  it("C10: before confirming, the signed-in profile's weddings; after, every profile's; never anyone else's", async () => {
    const h = await setup();
    const before = await call(h, "POST", "/account/removal/preview", { body: {} });
    expect(before.status).toBe(200);
    const unconfirmed = (await jsonBody(before)) as {
      weddings: { weddingId: string; role: string; soleOwner: boolean; deleted: boolean }[];
      confirmed: boolean;
    };
    expect(unconfirmed.confirmed).toBe(false);
    expect(unconfirmed.weddings.map((w) => [w.weddingId, w.role, w.soleOwner])).toEqual([
      ["w_alone", "owner", true],
      ["w_shared", "owner", false],
      ["w_theirs_edit", "editor", false],
    ]);

    const cookie = await confirmation(h);
    const after = await call(h, "POST", "/account/removal/preview", {
      removal: cookie,
      body: { code: CODE },
    });
    const confirmed = (await jsonBody(after)) as {
      weddings: { weddingId: string }[];
      openActions: { id: string }[];
      confirmed: boolean;
    };
    expect(confirmed.confirmed).toBe(true);
    expect(confirmed.weddings.map((w) => w.weddingId)).toEqual([
      "w_alone",
      "w_shared",
      "w_sibling",
      "w_theirs_edit",
    ]);
    expect(confirmed.openActions.map((a) => a.id).toSorted()).toEqual([
      "cire:wedding:w_alone",
      "cire:wedding:w_sibling",
    ]);
  });

  it("C10b: a code osn-api refuses, or a code with no cookie, lists only the signed-in profile's weddings; osn-api down is 503", async () => {
    const h = await setup();
    const cookie = await confirmation(h);
    for (const opts of [
      { removal: cookie, body: { code: "code_not_the_one_confirmed" } },
      { body: { code: CODE } },
    ]) {
      const res = await call(h, "POST", "/account/removal/preview", opts);
      const answer = (await jsonBody(res)) as {
        weddings: { weddingId: string }[];
        confirmed: boolean;
      };
      expect(answer.confirmed).toBe(false);
      expect(answer.weddings.map((w) => w.weddingId)).toEqual([
        "w_alone",
        "w_shared",
        "w_theirs_edit",
      ]);
    }
    const down = await setup({
      bridgeOverrides: {
        verify: async () => {
          throw new Error("osn-api unreachable");
        },
      },
    });
    const downCookie = await confirmation(down);
    const res = await call(down, "POST", "/account/removal/preview", {
      removal: downCookie,
      body: { code: CODE },
    });
    expect({ status: res.status, body: await jsonBody(res) }).toEqual({
      status: 503,
      body: { error: "unavailable" },
    });
  });

  it("C11b: a confirmation osn-api will not begin binds nothing to the browser", async () => {
    for (const [begin, status, error] of [
      [async () => ({ ok: false, reason: "not_found" }) as const, 409, "account_unavailable"],
      [async () => ({ ok: false, reason: "refused" }) as const, 503, "unavailable"],
      [
        async () => {
          throw new Error("osn-api unreachable");
        },
        503,
        "unavailable",
      ],
      [async () => ({ ok: true, requestId: "bad id!" }) as const, 503, "unavailable"],
    ] as const) {
      const h = await setup({ bridgeOverrides: { begin } });
      const res = await call(h, "POST", "/account/removal/confirmation");
      expect({
        status: res.status,
        body: await jsonBody(res),
        cookie: res.headers.get("set-cookie"),
      }).toEqual({
        status,
        body: { error },
        cookie: null,
      });
    }
  });

  it("C11c: on an https tier the cookie is __Host-prefixed and Secure, lasts 15 minutes, and is cleared the same way", async () => {
    const SITE = "https://invites.example.test";
    const h = await setup({ webOrigin: SITE });
    const res = await call(h, "POST", "/account/removal/confirmation", { origin: SITE });
    const set = res.headers.get("set-cookie") ?? "";
    expect(set).toMatch(/^__Host-cire_removal=/);
    for (const attribute of [
      /; Secure/,
      /; HttpOnly/,
      /; SameSite=Lax/,
      /; Path=\//,
      /; Max-Age=900/,
    ]) {
      expect(set).toMatch(attribute);
    }
    const plain = `cire_removal=${set.split(";")[0]!.split("=")[1]}`;
    const removeFrom = (removal: string) =>
      call(h, "DELETE", "/account", { removal, body: { code: CODE, ...ANSWERS }, origin: SITE });
    expect((await removeFrom(plain)).status).toBe(403);
    const removed = await removeFrom(set.split(";")[0]!);
    expect(removed.status).toBe(200);
    const cleared = removed.headers
      .getSetCookie()
      .find((c) => c.startsWith("__Host-cire_removal=;"));
    for (const attribute of [
      /; Secure/,
      /; HttpOnly/,
      /; SameSite=Lax/,
      /; Path=\//,
      /Max-Age=0/,
    ]) {
      expect(cleared).toMatch(attribute);
    }
    const hostSession = removed.headers
      .getSetCookie()
      .find((c) => c.startsWith("__Host-cire_org_session=;"));
    expect(hostSession).toMatch(/; Secure/);
    expect(hostSession).toMatch(/Max-Age=0/);
    const legacySession = removed.headers
      .getSetCookie()
      .find((c) => c.startsWith("cire_org_session=;"));
    expect(legacySession).toMatch(/; Secure/);
    expect(legacySession).toMatch(/Max-Age=0/);
  });

  it("C11: the confirmation keeps its secret in an HttpOnly cookie and sends osn-api only its hash, and the portal's own return address", async () => {
    const h = await setup();
    const res = await call(h, "POST", "/account/removal/confirmation");
    expect(await jsonBody(res)).toEqual({ requestId: REQUEST });
    const set = res.headers.get("set-cookie") ?? "";
    expect(set).toMatch(/^cire_removal=/);
    expect(set).toMatch(/HttpOnly/);
    expect(set).toMatch(/SameSite=Lax/);
    const [requestId, secret] = set.split(";")[0]!.slice("cire_removal=".length).split(".");
    expect(requestId).toBe(REQUEST);
    expect(h.log.begun).toEqual([
      { profileId: P, binding: sha256(secret!), returnTo: `${PORTAL}/#/remove-data` },
    ]);
    expect(JSON.stringify(h.log.begun)).not.toContain(secret!);
  });
});

describe("a host's removal of their Cire data: the deletion record", () => {
  it("records the removal it accepts: the account, its profiles, and the weddings answered delete", async () => {
    const store = memoryDeletionRecordStore();
    const h = await setup({ deletionRecords: store });
    const res = await remove(h, await confirmation(h), ANSWERS);
    expect(res.status).toBe(200);
    const [record, ...rest] = store.records();
    expect(rest).toEqual([]);
    const removed = record as Removal;
    expect({
      ...removed,
      profileIds: removed.profileIds.toSorted(),
      deleteActions: removed.deleteActions.toSorted(),
      outcome: outcomeOf(removed),
    }).toEqual({
      v: 1,
      kind: "organiser_data_removed",
      at: expect.any(Number),
      accountId: ACCOUNT,
      profileIds: [P, P2].toSorted(),
      deleteEverything: false,
      deleteActions: ["cire:wedding:w_alone", "cire:wedding:w_sibling"],
      outcome: {
        deletedWeddings: ["w_alone", "w_sibling"],
        removedSeats: seatsList(
          ["w_alone", P],
          ["w_sibling", P2],
          ["w_shared", P],
          ["w_theirs_edit", P],
        ),
        unsettledWeddings: [],
        cleanUp: "done",
        finished: true,
        doneAt: expect.any(Number),
      },
    });
    expect(JSON.stringify(store.records())).not.toContain(O);
    expect(deletedAt(h.db, "w_theirs")).toBeNull();
    expect(sessionsOf(h.db, O)).toBe(1);
  });

  it("records delete everything as the person answered it", async () => {
    const store = memoryDeletionRecordStore();
    const h = await setup({ deletionRecords: store });
    expect((await remove(h, await confirmation(h), { deleteEverything: true })).status).toBe(200);
    expect(store.records()).toEqual([expect.objectContaining({ deleteEverything: true })]);
  });

  it("records what a removal that fails part way did before it failed", async () => {
    const store = memoryDeletionRecordStore();
    const h = await setup({ deletionRecords: store });
    const cookie = await confirmation(h);
    const failing = failStatements(h.db, (statement) =>
      /^delete from "registry_stripe_oauth_states"/i.test(statement),
    );
    const res = await remove(h, cookie, ANSWERS);
    failing.restore();
    expect(res.status).toBe(500);
    expect(failing.failed()).toBeGreaterThan(0);
    expect(deletedAt(h.db, "w_alone")).not.toBeNull();
    const [record, ...rest] = store.records();
    expect(rest).toEqual([]);
    expect(outcomeOf(record)).toEqual({
      deletedWeddings: ["w_alone", "w_sibling"],
      removedSeats: seatsList(["w_alone", P], ["w_sibling", P2], ["w_shared", P]),
      unsettledWeddings: [],
      cleanUp: "unsettled",
      finished: false,
      doneAt: expect.any(Number),
    });
  });

  it("records a clean-up that ran on a call an owner seat made since its first read leaves unfinished", async () => {
    const store = memoryDeletionRecordStore();
    const h = await setup({ deletionRecords: store });
    seat(h.db, "w_theirs", P2, "viewer");
    const cookie = await confirmation(h);
    beforeStatement(
      h.db,
      /^delete from "host_rsvp_notices" where \(\("host_rsvp_notices"."osn_profile_id" in/i,
      () =>
        h.db
          .update(weddingHosts)
          .set({ role: "owner" })
          .where(and(eq(weddingHosts.weddingId, "w_theirs_edit"), eq(weddingHosts.osnProfileId, P)))
          .run(),
    );
    expect((await remove(h, cookie, ANSWERS)).status).toBe(202);
    expect(seatsOf(h.db, "w_theirs")).toEqual([{ profile: O, role: "owner" }]);
    expect(outcomeOf(store.records()[0])).toEqual({
      deletedWeddings: ["w_alone", "w_sibling"],
      removedSeats: seatsList(["w_alone", P], ["w_sibling", P2], ["w_shared", P], ["w_theirs", P2]),
      unsettledWeddings: [],
      cleanUp: "done",
      finished: false,
      doneAt: expect.any(Number),
    });
  });

  it("takes seats below owner a bounded share at a time, keeping the session for the next call", async () => {
    const store = memoryDeletionRecordStore();
    const h = await setup({ deletionRecords: store });
    for (let i = 0; i <= MAX_LOWER_SEATS_PER_CALL; i += 1) {
      const id = `wv${i}`;
      insertWedding(h.db, { id, slug: `slug-${id}`, displayName: id, owners: [O] });
      seat(h.db, id, P2, "viewer");
    }
    const cookie = await confirmation(h);
    expect((await remove(h, cookie, ANSWERS)).status).toBe(202);
    expect(sessionsOf(h.db, P)).toBe(1);
    expect(outcomeOf(store.records()[0])).toEqual(
      expect.objectContaining({ cleanUp: "done", finished: false }),
    );
    expect((await remove(h, cookie, ANSWERS)).status).toBe(200);
    expect(sessionsOf(h.db, P)).toBe(0);
    expect(outcomeOf(store.records()[1])).toEqual(
      expect.objectContaining({ cleanUp: "done", finished: true }),
    );
  });

  it("a removal that fails part way names no one in its logs or its spans", async () => {
    const h = await setup();
    const cookie = await confirmation(h);
    const failing = failStatements(h.db, (statement) =>
      /^delete from "registry_stripe_oauth_states"/i.test(statement),
    );
    let res: Response | undefined;
    let spans: Awaited<ReturnType<typeof captureSpans>> = [];
    const logs = await captureLogs(async () => {
      spans = await captureSpans(async () => {
        res = await remove(h, cookie, ANSWERS);
      });
    });
    failing.restore();
    expect(res!.status).toBe(500);
    expect(deletedAt(h.db, "w_alone")).not.toBeNull();

    const people = [P, P2, O, ACCOUNT];
    const weddingIds = ["w_alone", "w_sibling", "w_shared", "w_theirs", "w_theirs_edit"];
    for (const named of people) expect(logs).not.toContain(named);
    const entries = logs.split(/\n(?=\[\d{2}:\d{2}:\d{2}\.\d{3}\])/);
    const failures = entries.filter((entry) => /failed/.test(entry));
    expect(failures.length).toBeGreaterThan(0);
    for (const entry of failures) {
      for (const named of weddingIds) expect(entry).not.toContain(named);
    }

    const values = (span: (typeof spans)[number]) => JSON.stringify(span.attributes);
    for (const span of spans) {
      for (const named of people) expect(values(span)).not.toContain(named);
    }
    const failed = spans.filter((span) => "error.type" in span.attributes);
    expect(failed.map((span) => span.attributes["error.type"])).toContain("AccountErasureError");
    for (const span of failed) {
      for (const named of weddingIds) expect(values(span)).not.toContain(named);
    }
  });

  it("finishes with a wedding the person alone owned and deleted already, which needs no answer", async () => {
    const h = await setup();
    insertWedding(h.db, {
      id: "w_gone",
      slug: "slug-w_gone",
      displayName: "Gone",
      owners: [P],
      createdAt: Temporal.Instant.fromEpochMilliseconds(
        Temporal.Now.instant().epochMilliseconds - 2 * 86_400_000,
      ),
      deletedAt: Temporal.Instant.fromEpochMilliseconds(
        Temporal.Now.instant().epochMilliseconds - 86_400_000,
      ),
    });
    const cookie = await confirmation(h);
    expect((await remove(h, cookie, ANSWERS)).status).toBe(202);
    expect((await remove(h, cookie, ANSWERS)).status).toBe(200);
    expect(seatsOf(h.db, "w_gone")).toEqual([]);
  });

  it("keeps a wedding left to the account alone since the answers were read, and asks about it on the next call", async () => {
    const h = await setup();
    beforeStatement(h.db, /^update "weddings" set "deleted_at"/i, () => {
      h.db
        .delete(weddingHosts)
        .where(and(eq(weddingHosts.weddingId, "w_shared"), eq(weddingHosts.osnProfileId, O)))
        .run();
    });
    const cookie = await confirmation(h);
    const first = await remove(h, cookie, ANSWERS);
    expect(first.status).toBe(202);
    expect(deletedAt(h.db, "w_shared")).toBeNull();
    expect(seatsOf(h.db, "w_shared")).toEqual([{ profile: P, role: "owner" }]);

    const next = await remove(h, cookie, ANSWERS);
    expect(next.status).toBe(409);
    expect(await jsonBody(next)).toMatchObject({
      error: "open_actions",
      openActions: [{ id: "cire:wedding:w_shared", weddingId: "w_shared" }],
    });
  });

  it("records nothing for a removal refused for an unanswered wedding", async () => {
    const store = memoryDeletionRecordStore();
    const h = await setup({ deletionRecords: store });
    const res = await remove(h, await confirmation(h), {});
    expect(res.status).toBe(409);
    expect(store.records()).toEqual([]);
  });

  it("refuses the removal with 503, erasing nothing, when the record cannot be written", async () => {
    const h = await setup({ deletionRecords: missingDeletionRecordStore() });
    const before = await counterValue(CIRE_METRICS.accountRemovalRequests, { result: "error" });
    const res = await remove(h, await confirmation(h), ANSWERS);
    expect(await counterValue(CIRE_METRICS.accountRemovalRequests, { result: "error" })).toBe(
      before + 1,
    );
    expect({ status: res.status, body: await jsonBody(res) }).toEqual({
      status: 503,
      body: { error: "deletion_not_recorded" },
    });
    untouched(h.db);
  });
});

type GuestSeat = {
  guestId: string;
  link?: { accountId: string; profileId: string };
};

function household(db: TestDb, weddingId: string, familyId: string, seats: GuestSeat[]) {
  const s = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);
  db.run(
    sql.raw(
      `INSERT OR IGNORE INTO events (id, wedding_id, slug, name, start_at, end_at, timezone) VALUES ('evt_${weddingId}', '${weddingId}', 'ceremony', 'Ceremony', '', '', '')`,
    ),
  );
  db.run(
    sql.raw(
      `INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at) VALUES ('${familyId}', '${weddingId}', 'PUB-${familyId}', 'Family', ${s}, ${s})`,
    ),
  );
  for (const { guestId, link } of seats) {
    db.run(
      sql.raw(
        `INSERT INTO guests (id, family_id, first_name, created_at, updated_at) VALUES ('${guestId}', '${familyId}', 'Ada', ${s}, ${s})`,
      ),
    );
    db.run(
      sql.raw(
        `INSERT INTO rsvps (id, guest_id, event_id, status, dietary, created_at, submitted_by_guest_id, submitted_via_link) VALUES ('rsvp_${guestId}', '${guestId}', 'evt_${weddingId}', 'attending', 'No nuts', ${s}, '${guestId}', 1)`,
      ),
    );
    if (link) {
      db.run(
        sql.raw(
          `INSERT INTO guest_account_links (id, guest_id, family_id, wedding_id, osn_account_id, osn_profile_id, linked_at, updated_at) VALUES ('gal_${guestId}', '${guestId}', '${familyId}', '${weddingId}', '${link.accountId}', '${link.profileId}', ${s}, ${s})`,
        ),
      );
    }
  }
}

async function guestSetup(overrides: Parameters<typeof setup>[0] = {}) {
  const h = await setup(overrides);
  household(h.db, "w_theirs", "fam_g1", [
    { guestId: "gst_p", link: { accountId: ACCOUNT, profileId: P } },
    { guestId: "gst_o", link: { accountId: OTHER_ACCOUNT, profileId: O } },
    { guestId: "gst_never" },
  ]);
  household(h.db, "w_theirs_edit", "fam_g2", [
    { guestId: "gst_p2", link: { accountId: ACCOUNT, profileId: P2 } },
  ]);
  household(h.db, "w_shared", "fam_g3", [
    { guestId: "gst_p2_stale", link: { accountId: "acc_stale", profileId: P2 } },
  ]);
  insertWedding(h.db, {
    id: "w_gone",
    slug: "slug-w_gone",
    displayName: "Gone",
    owners: [O],
    createdAt: Temporal.Instant.fromEpochMilliseconds(
      Temporal.Now.instant().epochMilliseconds - 2 * 86_400_000,
    ),
  });
  household(h.db, "w_gone", "fam_g6", [
    { guestId: "gst_gone", link: { accountId: ACCOUNT, profileId: "usr_gone" } },
  ]);
  return h;
}

const removeGuestLinks = (h: Setup, removal: string | null, body: unknown = { code: CODE }) =>
  call(h, "DELETE", "/account/guest-links", { removal, body });

const guestPreview = (h: Setup, removal: string | null, body: unknown = {}) =>
  call(h, "POST", "/account/guest-removal/preview", { removal, body });

const linksLeft = (db: TestDb) =>
  db
    .select({ guestId: guestAccountLinks.guestId })
    .from(guestAccountLinks)
    .all()
    .map((row) => row.guestId)
    .toSorted();

const replies = (db: TestDb) =>
  Object.fromEntries(
    db
      .select({
        guestId: rsvps.guestId,
        viaLink: rsvps.submittedViaLink,
        status: rsvps.status,
        dietary: rsvps.dietary,
      })
      .from(rsvps)
      .all()
      .map((row) => [row.guestId, row]),
  );

function guestUntouched(db: TestDb) {
  expect(linksLeft(db)).toEqual(["gst_gone", "gst_o", "gst_p", "gst_p2", "gst_p2_stale"]);
  for (const reply of Object.values(replies(db))) expect(reply.viaLink).toBe(true);
}

type GuestRemoval = Extract<DeletionRecord, { kind: "guest_links_removed" }>;

describe("a guest's removal of their Cire data: refusals", () => {
  it("F10: no confirmation cookie is refused, and nothing is removed", async () => {
    const h = await guestSetup();
    const before = await counterValue(CIRE_METRICS.guestRemovalRequests, {
      result: "confirmation_required",
    });
    const res = await removeGuestLinks(h, null);
    expect({ status: res.status, body: await jsonBody(res) }).toEqual({
      status: 403,
      body: { error: "confirmation_required" },
    });
    expect(
      await counterValue(CIRE_METRICS.guestRemovalRequests, { result: "confirmation_required" }),
    ).toBe(before + 1);
    expect(h.log.verified).toEqual([]);
    guestUntouched(h.db);
  });

  it("F11: a code osn-api does not hold for this request is refused", async () => {
    const h = await guestSetup();
    const res = await removeGuestLinks(h, await confirmation(h), {
      code: "code_wrong_0123456789abc",
    });
    expect(res.status).toBe(403);
    guestUntouched(h.db);
  });

  it("F12: a body with no code, or more than a code, is refused as invalid", async () => {
    const h = await guestSetup();
    const removal = await confirmation(h);
    for (const body of [{}, { code: 5 }, { code: "" }, { code: "x".repeat(65) }]) {
      const res = await removeGuestLinks(h, removal, body);
      const { error } = (await jsonBody(res)) as { error?: string };
      expect({ body, status: res.status, error }).toEqual({
        body,
        status: 400,
        error: "invalid_body",
      });
    }
    guestUntouched(h.db);
  });

  it("F15: answers 503 and removes nothing when the deletion record cannot be written", async () => {
    const h = await guestSetup({ deletionRecords: missingDeletionRecordStore() });
    const before = await counterValue(CIRE_METRICS.guestRemovalRequests, { result: "error" });
    const res = await removeGuestLinks(h, await confirmation(h));
    expect({ status: res.status, body: await jsonBody(res) }).toEqual({
      status: 503,
      body: { error: "deletion_not_recorded" },
    });
    expect(await counterValue(CIRE_METRICS.guestRemovalRequests, { result: "error" })).toBe(
      before + 1,
    );
    expect(res.headers.get("set-cookie")).toBeNull();
    guestUntouched(h.db);
  });

  it("F22: answers 503 and removes nothing when osn-api cannot be asked", async () => {
    const h = await guestSetup({
      bridgeOverrides: {
        verify: async () => {
          throw new Error("osn-api is down");
        },
      },
    });
    const removal = await confirmation(h);
    const before = await counterValue(CIRE_METRICS.guestRemovalRequests, { result: "unavailable" });
    for (const res of [
      await removeGuestLinks(h, removal),
      await guestPreview(h, removal, { code: CODE }),
    ]) {
      expect({ status: res.status, body: await jsonBody(res) }).toEqual({
        status: 503,
        body: { error: "unavailable" },
      });
    }
    expect(await counterValue(CIRE_METRICS.guestRemovalRequests, { result: "unavailable" })).toBe(
      before + 1,
    );
    guestUntouched(h.db);
  });
});

describe("a guest's removal of their Cire data: what it removes", () => {
  it("F13, F14, F36: removes every link of the account and its seats' marks, keeps the bystander's, and records ids only", async () => {
    const store = memoryDeletionRecordStore();
    const h = await guestSetup({ deletionRecords: store });
    const before = await counterValue(CIRE_METRICS.guestRemovalRequests, { result: "done" });
    const kept = replies(h.db);

    const res = await removeGuestLinks(h, await confirmation(h));

    expect({ status: res.status, body: await jsonBody(res) }).toEqual({
      status: 200,
      body: { removedLinks: 4, clearedReplies: 4 },
    });
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(await counterValue(CIRE_METRICS.guestRemovalRequests, { result: "done" })).toBe(
      before + 1,
    );
    expect(linksLeft(h.db)).toEqual(["gst_o"]);
    const after = replies(h.db);
    expect(
      Object.fromEntries(Object.entries(after).map(([id, reply]) => [id, reply.viaLink])),
    ).toEqual({
      gst_p: false,
      gst_p2: false,
      gst_p2_stale: false,
      gst_gone: false,
      gst_o: true,
      gst_never: true,
    });
    for (const [id, reply] of Object.entries(after)) {
      expect({ status: reply.status, dietary: reply.dietary }).toEqual({
        status: kept[id]!.status,
        dietary: kept[id]!.dietary,
      });
    }
    const records = store.records() as GuestRemoval[];
    expect(
      records.map(({ v, kind, accountId, profileIds }) => ({ v, kind, accountId, profileIds })),
    ).toEqual([{ v: 1, kind: "guest_links_removed", accountId: ACCOUNT, profileIds: [P, P2] }]);
  });

  it("F16, F17: an account with no links, or a retry after a success, answers zeros and records nothing more", async () => {
    const store = memoryDeletionRecordStore();
    const h = await guestSetup({ deletionRecords: store });
    const removal = await confirmation(h);
    expect((await removeGuestLinks(h, removal)).status).toBe(200);
    const none = await counterValue(CIRE_METRICS.guestRemovalRequests, { result: "none" });

    const again = await removeGuestLinks(h, removal);

    expect({ status: again.status, body: await jsonBody(again) }).toEqual({
      status: 200,
      body: { removedLinks: 0, clearedReplies: 0 },
    });
    expect(await counterValue(CIRE_METRICS.guestRemovalRequests, { result: "none" })).toBe(
      none + 1,
    );
    expect(store.records()).toHaveLength(1);
    expect(linksLeft(h.db)).toEqual(["gst_o"]);
    expect(replies(h.db)["gst_o"]?.viaLink).toBe(true);
  });

  it("a store that breaks as the finish time is written leaves the answer done, and the failure is logged and names no one", async () => {
    const h = await guestSetup({
      deletionRecords: {
        ...memoryDeletionRecordStore(),
        rewrite: () => Effect.die(new Error(`broken for ${ACCOUNT}`)),
      },
    });
    const removal = await confirmation(h);
    let res: Response | undefined;
    const logs = await captureLogs(async () => {
      res = await removeGuestLinks(h, removal);
    });

    expect({ status: res!.status, body: await jsonBody(res!) }).toEqual({
      status: 200,
      body: { removedLinks: 4, clearedReplies: 4 },
    });
    expect(logs).toMatch(
      /ERROR[^\n]*deletion record settle failed\s*\{"kind":"guest_links_removed"\}/,
    );
    expect(logs).not.toContain(ACCOUNT);
  });

  it("F42: links another request removes between the count and the batch leave no record, and the answer is none", async () => {
    const store = memoryDeletionRecordStore();
    const h = await guestSetup({ deletionRecords: store });
    const removal = await confirmation(h);
    beforeStatement(h.db, /^update "rsvps" set "submitted_via_link"/i, () => {
      h.db
        .delete(guestAccountLinks)
        .where(inArray(guestAccountLinks.guestId, ["gst_p", "gst_p2", "gst_p2_stale", "gst_gone"]))
        .run();
    });
    const none = await counterValue(CIRE_METRICS.guestRemovalRequests, { result: "none" });
    const done = await counterValue(CIRE_METRICS.guestRemovalRequests, { result: "done" });

    const res = await removeGuestLinks(h, removal);

    expect({ status: res.status, body: await jsonBody(res) }).toEqual({
      status: 200,
      body: { removedLinks: 0, clearedReplies: 0 },
    });
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(await counterValue(CIRE_METRICS.guestRemovalRequests, { result: "none" })).toBe(
      none + 1,
    );
    expect(await counterValue(CIRE_METRICS.guestRemovalRequests, { result: "done" })).toBe(done);
    expect(store.records()).toEqual([]);
    expect(linksLeft(h.db)).toEqual(["gst_o"]);
  });

  it("F16: an account with no links writes no record, so a record store that is down refuses nothing", async () => {
    const h = await guestSetup({ deletionRecords: missingDeletionRecordStore() });
    h.db
      .delete(guestAccountLinks)
      .where(inArray(guestAccountLinks.guestId, ["gst_p", "gst_p2", "gst_p2_stale", "gst_gone"]))
      .run();
    const none = await counterValue(CIRE_METRICS.guestRemovalRequests, { result: "none" });

    const res = await removeGuestLinks(h, await confirmation(h));

    expect({ status: res.status, body: await jsonBody(res) }).toEqual({
      status: 200,
      body: { removedLinks: 0, clearedReplies: 0 },
    });
    expect(await counterValue(CIRE_METRICS.guestRemovalRequests, { result: "none" })).toBe(
      none + 1,
    );
  });

  it("F18: a host who is also a guest keeps their organiser session, every seat and every wedding", async () => {
    const h = await guestSetup();
    const res = await removeGuestLinks(h, await confirmation(h));
    expect(res.status).toBe(200);
    untouched(h.db);
    expect(seatsOf(h.db, "w_alone")).toEqual([{ profile: P, role: "owner" }]);
    expect(seatsOf(h.db, "w_sibling")).toEqual([{ profile: P2, role: "owner" }]);
    expect(seatsOf(h.db, "w_theirs_edit")).toEqual([
      { profile: O, role: "owner" },
      { profile: P, role: "editor" },
    ]);
  });
});

describe("a guest's removal of their Cire data: the preview", () => {
  it("F19, F36: before confirming, lists the weddings of the signed-in profile's links only", async () => {
    const h = await guestSetup();
    const res = await guestPreview(h, null);
    expect({ status: res.status, body: await jsonBody(res) }).toEqual({
      status: 200,
      body: {
        weddings: [{ name: "Theirs", seats: 1 }],
        more: 0,
        confirmed: false,
      },
    });
    const removal = await confirmation(h);
    for (const again of [
      await call(h, "POST", "/account/guest-removal/preview", { removal: null }),
      await guestPreview(h, removal, {}),
    ]) {
      expect({ status: again.status, body: await jsonBody(again) }).toEqual({
        status: 200,
        body: { weddings: [{ name: "Theirs", seats: 1 }], more: 0, confirmed: false },
      });
    }
    expect(h.log.verified).toEqual([]);
  });

  it("F20, F36: once confirmed, lists every profile's links and the account's own by wedding name and seat count, and no one else's", async () => {
    const h = await guestSetup();
    household(h.db, "w_theirs", "fam_g4", [
      { guestId: "gst_p_again", link: { accountId: ACCOUNT, profileId: P2 } },
    ]);
    household(h.db, "w_alone", "fam_g5", [
      { guestId: "gst_o_only", link: { accountId: OTHER_ACCOUNT, profileId: O } },
    ]);
    const res = await guestPreview(h, await confirmation(h), { code: CODE });
    expect({ status: res.status, body: await jsonBody(res) }).toEqual({
      status: 200,
      body: {
        weddings: [
          { name: "Gone", seats: 1 },
          { name: "Shared", seats: 1 },
          { name: "Theirs", seats: 2 },
          { name: "Theirs, edited", seats: 1 },
        ],
        more: 0,
        confirmed: true,
      },
    });
    const refused = await guestPreview(h, null, { code: CODE });
    expect(((await jsonBody(refused)) as { confirmed?: boolean }).confirmed).toBe(false);
  });
});

describe("a guest's removal of their Cire data: the routes' shared refusals", () => {
  const PREVIEW = "/api/organiser/account/guest-removal/preview";

  const withBearer = async (h: Setup, authorization: string) =>
    appRequest(h.app, PREVIEW, {
      method: "POST",
      headers: { authorization, "content-type": "application/json" },
      body: "{}",
    });

  it("F37: a dead organiser session is refused on both guest routes, and nothing is removed", async () => {
    const h = await guestSetup();
    for (const [method, path] of [
      ["POST", "/account/guest-removal/preview"],
      ["DELETE", "/account/guest-links"],
    ] as const) {
      const res = await call(h, method, path, { session: "oss_not_a_live_session", body: {} });
      expect({ method, path, status: res.status }).toEqual({ method, path, status: 401 });
    }
    expect(h.log.verified).toEqual([]);
    guestUntouched(h.db);
  });

  it("F37: a bearer token alone reaches the preview; a malformed one is refused", async () => {
    const h = await guestSetup();
    const ok = await withBearer(h, `Bearer ${await auth.sign(P)}`);
    expect({ status: ok.status, body: await jsonBody(ok) }).toEqual({
      status: 200,
      body: {
        weddings: [{ name: "Theirs", seats: 1 }],
        more: 0,
        confirmed: false,
      },
    });
    expect((await withBearer(h, "Bearer not-a-jwt")).status).toBe(401);
    guestUntouched(h.db);
  });

  it("F37: a confirmation cookie that is not this browser's shape is refused 403 on the guest removal, before osn-api is asked", async () => {
    const h = await guestSetup();
    for (const removal of [
      "cire_removal=not-a-pair",
      "cire_removal=a.b.c",
      `cire_removal=${REQUEST}.${"s".repeat(43)}.${"x".repeat(20)}`,
      `cire_removal=${REQUEST}.${"s".repeat(20)} ${"s".repeat(20)}`,
    ]) {
      const res = await removeGuestLinks(h, removal);
      expect({ removal, status: res.status, body: await jsonBody(res) }).toEqual({
        removal,
        status: 403,
        body: { error: "confirmation_required" },
      });
    }
    expect(h.log.verified).toEqual([]);
    guestUntouched(h.db);
  });

  it("F37: a confirmation of an account that is not the signed-in profile's is refused on the removal and lists nothing account-wide on the preview", async () => {
    const h = await guestSetup({
      bridgeOverrides: { resolveAccount: async () => ({ ok: true, accountId: OTHER_ACCOUNT }) },
    });
    const cookie = await confirmation(h);
    const res = await removeGuestLinks(h, cookie);
    expect(res.status).toBe(403);
    guestUntouched(h.db);
    const preview = await guestPreview(h, cookie, { code: CODE });
    expect({ status: preview.status, body: await jsonBody(preview) }).toEqual({
      status: 200,
      body: {
        weddings: [{ name: "Theirs", seats: 1 }],
        more: 0,
        confirmed: false,
      },
    });
    guestUntouched(h.db);
  });

  it("F37: the guest routes share the host routes' per-person limit, and a refused call asks osn-api nothing", async () => {
    const limited = () =>
      guestSetup({
        accountRemovalLimiter: createRateLimiter({ maxRequests: 1, windowMs: 60_000 }),
      });

    const first = await limited();
    expect((await guestPreview(first, null)).status).toBe(200);
    const spent = await removeGuestLinks(first, `cire_removal=${REQUEST}.${CODE}`);
    expect(spent.status).toBe(429);
    expect(first.log.verified).toEqual([]);
    guestUntouched(first.db);

    const second = await limited();
    expect((await call(second, "POST", "/account/removal/preview", { body: {} })).status).toBe(200);
    expect((await guestPreview(second, null)).status).toBe(429);
    expect(second.log.verified).toEqual([]);
  });

  it("F37: a database fault answers 500 on the guest removal and keeps the confirmation; a fault on the preview answers 500", async () => {
    const h = await guestSetup();
    const cookie = await confirmation(h);
    const before = await counterValue(CIRE_METRICS.guestRemovalRequests, { result: "error" });
    h.db.run(sql`DROP TABLE rsvps`);
    const res = await removeGuestLinks(h, cookie);
    expect({ status: res.status, body: await jsonBody(res) }).toEqual({
      status: 500,
      body: { error: "Internal error" },
    });
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(await counterValue(CIRE_METRICS.guestRemovalRequests, { result: "error" })).toBe(
      before + 1,
    );
    expect(linksLeft(h.db)).toEqual(["gst_gone", "gst_o", "gst_p", "gst_p2", "gst_p2_stale"]);

    h.db.run(sql`DROP TABLE guest_account_links`);
    const preview = await guestPreview(h, null);
    expect({ status: preview.status, body: await jsonBody(preview) }).toEqual({
      status: 500,
      body: { error: "Internal error" },
    });
  });

  it("F37: a fault reading the links before the record answers 500, counted as an error, and keeps the confirmation", async () => {
    const h = await guestSetup();
    const cookie = await confirmation(h);
    const before = await counterValue(CIRE_METRICS.guestRemovalRequests, { result: "error" });
    h.db.run(sql`DROP TABLE guest_account_links`);

    const res = await removeGuestLinks(h, cookie);

    expect({ status: res.status, body: await jsonBody(res) }).toEqual({
      status: 500,
      body: { error: "Internal error" },
    });
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(await counterValue(CIRE_METRICS.guestRemovalRequests, { result: "error" })).toBe(
      before + 1,
    );
  });

  it("F38: on an https tier guest removal keeps __Host-cire_removal armed so host removal can follow in the same 5-minute window", async () => {
    const origin = "https://cireweddings.test";
    const h = await guestSetup({ webOrigin: origin });
    const begun = await call(h, "POST", "/account/removal/confirmation", { origin });
    expect(begun.status).toBe(200);
    const cookie = (begun.headers.get("set-cookie") ?? "").split(";")[0]!;
    expect(cookie).toMatch(/^__Host-cire_removal=/);
    const res = await call(h, "DELETE", "/account/guest-links", {
      removal: cookie,
      body: { code: CODE },
      origin,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBeNull();

    const hostRes = await call(h, "DELETE", "/account", {
      removal: cookie,
      body: { code: CODE, deleteEverything: true },
      origin,
    });
    expect(hostRes.status).toBe(200);
    expect(hostRes.headers.getSetCookie()).toContainEqual(
      expect.stringMatching(/^__Host-cire_removal=;.*Max-Age=0/),
    );
  });
});

describe("a host's removal of their Cire data: the ask to forget their tickets", () => {
  const removing = async (support: SupportConfig, request?: (request: Request) => void) => {
    const h = await setup({ support });
    const cookie = await confirmation(h);
    if (!request) return { h, res: await remove(h, cookie, ANSWERS) };
    const sent = new Request("http://localhost/api/organiser/account", {
      method: "DELETE",
      headers: {
        "cf-connecting-ip": "203.0.113.7",
        "content-type": "application/json",
        cookie: `cire_org_session=${h.sessions.person}; ${cookie}`,
        origin: "http://localhost:4321",
      },
      body: JSON.stringify({ code: CODE, ...ANSWERS }),
    });
    request(sent);
    return { h, res: await h.app.fetch(sent) };
  };

  it("runs after the answer, which does not wait for the Worker, and is handed to the request's waitUntil", async () => {
    const later: Promise<unknown>[] = [];
    let release = () => {};
    const worker = fakeForgetWorker(
      () => new Promise((resolve) => (release = () => resolve({ ok: true }))),
    );
    const { res } = await removing(
      { binding: worker.binding, expected: true, open: false },
      (request) => setExecutionCtx(request, { waitUntil: (work) => void later.push(work) }),
    );
    expect(res.status).toBe(200);
    let settled = false;
    const asked = Promise.all(later).then(() => (settled = true));
    await new Promise((resolve) => setImmediate(resolve));
    expect({ calls: worker.calls.length, settled }).toEqual({ calls: 1, settled: false });
    release();
    await asked;
  });

  it.each([
    ["throws", fakeForgetWorker(() => Promise.reject(new Error(`${P} is bad`))).binding],
    ["is not bound", null],
  ])("still answers 200, keeps the row and logs no id when the Worker %s", async (_, binding) => {
    let removed: Awaited<ReturnType<typeof removing>> | undefined;
    const logs = await captureLogs(async () => {
      removed = await removing({ binding, expected: true, open: false });
    });
    expect(removed!.res.status).toBe(200);
    expect(
      removed!.h.db.all<{ id: string }>(sql`SELECT id FROM support_forgets ORDER BY id`),
    ).toEqual([{ id: P }, { id: P2 }]);
    const line = logs.split("\n").find((entry) => entry.includes("Musubi support forget failed"));
    expect(line).toBeDefined();
    expect(line).not.toContain(P);
  });

  it("is not made, and nothing is queued, where no Worker is expected", async () => {
    const worker = fakeForgetWorker();
    const { h, res } = await removing({ binding: worker.binding, expected: false, open: false });
    expect(res.status).toBe(200);
    expect(h.db.all(sql`SELECT id FROM support_forgets`)).toEqual([]);
    expect(worker.calls).toEqual([]);
  });
});

import { afterEach, beforeAll, describe, expect, it, setSystemTime } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  families,
  guestAccountLinks,
  guests,
  hostRsvpNotices,
  weddingHosts,
} from "@cire/db";
import {
  type DeletionRecordStore,
  memoryDeletionRecordStore,
  missingDeletionRecordStore,
  r2DeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import { createStaticFlags } from "@shared/feature-flags";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { and, eq } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { parseSessionToken } from "../../src/lib/cookie";
import { deriveDigestStopKey, signDigestStopToken } from "../../src/lib/digest-stop";
import { setExecutionCtx } from "../../src/lib/execution-ctx";
import { CIRE_METRICS } from "../../src/metrics";
import { beforeStatement, jsonBody, TEST_CF_IP } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { insertGuestAccountLink } from "../test-helpers/guest-account-link";
import { counterValue } from "../test-helpers/metrics-harness";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

const W = BOOTSTRAP_WEDDING_ID;
const SECRET = "test-oidc-client-secret";
const ORIGIN = "http://localhost:4321";
const OWNER = "usr_dev_bootstrap_owner";
const EDITOR = "usr_after_editor";
const VIEWER = "usr_after_viewer";
const ACCOUNT = "acc_after";
const PROFILE = "usr_after_guest";
const FAMILY_CODE = "TESTTWO-OAK-BB22";

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});
afterEach(() => {
  setSystemTime();
});

const unlimited = () => createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 });

function build(deletionRecords: DeletionRecordStore) {
  const db = createDb(":memory:");
  seedDb(db);
  for (const [osnProfileId, role] of [
    [EDITOR, "editor"],
    [VIEWER, "viewer"],
  ] as const) {
    db.insert(weddingHosts)
      .values({
        id: `whost_after_${role}`,
        weddingId: W,
        osnProfileId,
        addedByOsnProfileId: OWNER,
        role,
        createdAt: Temporal.Now.instant(),
      })
      .run();
  }
  const app = createApp(db, {
    osnTestKey: auth.key,
    derivedKeySecret: SECRET,
    digestStopLimiter: unlimited(),
    claimLimiter: unlimited(),
    claimSessionLimiter: unlimited(),
    accountLinkLimiter: unlimited(),
    resolveOsnAccountId: async () => ({ ok: true, accountId: ACCOUNT }),
    flags: createStaticFlags({ "cire.account-linking": true }),
    deletionRecords,
  });
  return { db, app };
}
type App = ReturnType<typeof build>["app"];

const digestOn = (db: TestDb, profile: string) =>
  db
    .select({ on: hostRsvpNotices.digestEnabled })
    .from(hostRsvpNotices)
    .where(and(eq(hostRsvpNotices.weddingId, W), eq(hostRsvpNotices.osnProfileId, profile)))
    .get()?.on ?? true;

const SEATS: Record<string, string> = {
  [EDITOR]: "whost_after_editor",
  [VIEWER]: "whost_after_viewer",
};

const stopRequest = async (profile: string) => {
  const token = await signDigestStopToken(await deriveDigestStopKey(SECRET), {
    weddingId: W,
    osnProfileId: profile,
    seatId: SEATS[profile] ?? "whost_none",
    generation: 0,
  });
  return new Request(`http://localhost/api/rsvp-digest/stop?t=${encodeURIComponent(token)}`, {
    method: "POST",
    headers: { "cf-connecting-ip": TEST_CF_IP },
  });
};

const switchRequest = async (profile: string, enabled: boolean) =>
  new Request(`http://localhost/api/organiser/weddings/${W}/rsvp-changes/digest`, {
    method: "PUT",
    headers: {
      "cf-connecting-ip": TEST_CF_IP,
      "content-type": "application/json",
      origin: ORIGIN,
      authorization: `Bearer ${await auth.sign(profile)}`,
    },
    body: JSON.stringify({ enabled }),
  });

const guestNamed = (db: TestDb, firstName: string): string => {
  const [guest] = db
    .select({ id: guests.id })
    .from(guests)
    .innerJoin(families, eq(guests.familyId, families.id))
    .where(and(eq(families.publicId, FAMILY_CODE), eq(guests.firstName, firstName)))
    .all();
  if (!guest) throw new Error(`no seeded guest named ${firstName}`);
  return guest.id;
};
async function unlinkRequest(db: TestDb, app: App, profile = PROFILE) {
  const guestId = guestNamed(db, "Bo");
  const headers = {
    "content-type": "application/json",
    "cf-connecting-ip": TEST_CF_IP,
    origin: ORIGIN,
  };
  const claimed = await app.fetch(
    new Request("http://localhost/api/claim", {
      method: "POST",
      headers,
      body: JSON.stringify({ publicId: FAMILY_CODE }),
    }),
  );
  const household = `cire_session=${parseSessionToken(claimed.headers.get("set-cookie"), false)}`;
  const chosen = await app.fetch(
    new Request("http://localhost/api/claim/member", {
      method: "POST",
      headers: { ...headers, cookie: household },
      body: JSON.stringify({ guestId }),
    }),
  );
  expect(chosen.status).toBe(200);
  const cookie = `${household}; cire_org_session=${await seedOrganiserSession(db, profile)}`;
  const request = () =>
    new Request(`http://localhost/api/account/link/${guestId}`, {
      method: "DELETE",
      headers: { "cf-connecting-ip": TEST_CF_IP, origin: ORIGIN, cookie },
    });
  return { guestId, request };
}

const link = (db: TestDb, guestId: string, osnAccountId = ACCOUNT, osnProfileId = PROFILE) =>
  insertGuestAccountLink(db, { guestId, osnAccountId, osnProfileId });

const linkCount = (db: TestDb) => db.select().from(guestAccountLinks).all().length;

const FAILING: ReadonlyArray<readonly [string, DeletionRecordStore]> = [
  ["takes no record", missingDeletionRecordStore()],
  [
    "breaks",
    {
      ...memoryDeletionRecordStore(),
      write: () => Effect.die(new Error("the store broke")),
    },
  ],
];
function heldStore() {
  const landed: Record<string, unknown>[] = [];
  let land: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    land = resolve;
  });
  const store = r2DeletionRecordStore({
    put: async (_key, value) => {
      await gate;
      landed.push(JSON.parse(value) as Record<string, unknown>);
      return {};
    },
    delete: async () => {},
  });
  return { store, landed, land: () => land() };
}

const STOPPED_PAGE = "You will not get the daily RSVP summary for this wedding again.";

describe("the record a stopped RSVP digest leaves outside the database", () => {
  const ways = [
    ["the stop link", (profile: string) => stopRequest(profile), 400],
    ["the signed-in switch", (profile: string) => switchRequest(profile, false), 200],
  ] as const;

  it.each(ways)(
    "%s records the stop once, by ids, at a time after its write",
    async (_n, off, again) => {
      const records = memoryDeletionRecordStore();
      const { db, app } = build(records);
      const request = await off(EDITOR);
      const committed = Temporal.Now.instant().epochMilliseconds + 5_000;
      beforeStatement(db, /^insert into "host_rsvp_notices"/i, () => {
        setSystemTime(committed);
      });

      expect((await app.fetch(request)).status).toBe(200);
      setSystemTime();
      expect(digestOn(db, EDITOR)).toBe(false);
      expect(records.records()).toEqual([
        {
          v: 1,
          kind: "rsvp_digest_stopped",
          at: expect.any(Number),
          weddingId: W,
          profileId: EDITOR,
        },
      ]);
      expect(records.records()[0]!.at).toBeGreaterThanOrEqual(committed);

      expect((await app.fetch(await off(EDITOR))).status).toBe(again);
      expect(records.records()).toHaveLength(1);
    },
  );

  it("nothing is recorded for a stop link of someone who gets no digest, a refused switch, or a digest turned on", async () => {
    const records = memoryDeletionRecordStore();
    const { db, app } = build(records);
    for (const [request, status] of [
      [await stopRequest(VIEWER), 400],
      [await stopRequest("usr_after_stranger"), 400],
      [await switchRequest(VIEWER, false), 403],
      [await switchRequest(EDITOR, true), 200],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- one request at a time
      expect((await app.fetch(request)).status).toBe(status);
    }
    expect(records.records()).toEqual([]);

    await app.fetch(await switchRequest(EDITOR, false));
    await app.fetch(await switchRequest(EDITOR, true));
    expect(digestOn(db, EDITOR)).toBe(true);
    await app.fetch(await switchRequest(EDITOR, false));
    expect(records.records().map(({ kind }) => kind)).toEqual([
      "rsvp_digest_stopped",
      "rsvp_digest_stopped",
    ]);
  });

  it.each(FAILING)(
    "a store that %s changes neither answer, and the failure is logged and names no one",
    async (_n, store) => {
      const { db, app } = build(store);
      const answers: unknown[] = [];
      const logs = await captureLogs(async () => {
        answers.push(await (await app.fetch(await stopRequest(EDITOR))).text());
        answers.push(await jsonBody(await app.fetch(await switchRequest(OWNER, false))));
      });

      expect(answers).toEqual([expect.stringContaining(STOPPED_PAGE), { enabled: false }]);
      expect([digestOn(db, EDITOR), digestOn(db, OWNER)]).toEqual([false, false]);
      expect(logs.match(/deletion record write failed/g)).toHaveLength(2);
      expect(logs).toContain("rsvp_digest_stopped");
      for (const id of [W, EDITOR, OWNER]) expect(logs).not.toContain(id);
    },
  );

  it.each(ways)(
    "on a Worker, %s answers before the record's put lands, and the Worker waits for it",
    async (_n, off) => {
      const { store, landed, land } = heldStore();
      const { app } = build(store);
      const request = await off(EDITOR);
      const kept: Promise<unknown>[] = [];
      setExecutionCtx(request, { waitUntil: (promise) => kept.push(promise) });

      expect((await app.fetch(request)).status).toBe(200);
      expect(kept).toHaveLength(1);
      expect(landed).toEqual([]);
      land();
      await Promise.all(kept);
      expect(landed).toEqual([expect.objectContaining({ kind: "rsvp_digest_stopped" })]);
    },
  );
});

describe("the record a guest's unlink leaves outside the database", () => {
  it("records the unlink once, by ids, at a time after its write", async () => {
    const records = memoryDeletionRecordStore();
    const { db, app } = build(records);
    const { guestId, request } = await unlinkRequest(db, app);
    link(db, guestId);
    const written = await counterValue(CIRE_METRICS.deletionRecordWrites, {
      kind: "guest_unlinked",
      result: "ok",
    });
    const committed = Temporal.Now.instant().epochMilliseconds + 5_000;
    beforeStatement(db, /^delete from "guest_account_links"/i, () => {
      setSystemTime(committed);
    });

    const res = await app.fetch(request());
    setSystemTime();

    expect({ status: res.status, body: await jsonBody(res) }).toEqual({
      status: 200,
      body: { linked: false, guestId },
    });
    expect(linkCount(db)).toBe(0);
    expect(records.records()).toEqual([
      {
        v: 1,
        kind: "guest_unlinked",
        at: expect.any(Number),
        weddingId: W,
        guestId,
        osnAccountId: ACCOUNT,
      },
    ]);
    expect(records.records()[0]!.at).toBeGreaterThanOrEqual(committed);
    expect(
      await counterValue(CIRE_METRICS.deletionRecordWrites, {
        kind: "guest_unlinked",
        result: "ok",
      }),
    ).toBe(written + 1);
  });

  it("nothing is recorded for a seat with no link, a refused unlink, or a link another request took first", async () => {
    const records = memoryDeletionRecordStore();
    const { db, app } = build(records);
    const { guestId, request } = await unlinkRequest(db, app);
    expect((await app.fetch(request())).status).toBe(200);

    link(db, guestId, "acc_someone_else", "usr_someone_else");
    expect((await app.fetch(request())).status).toBe(403);
    expect(linkCount(db)).toBe(1);
    db.delete(guestAccountLinks).run();

    link(db, guestId);
    beforeStatement(db, /^update "rsvps" set "submitted_via_link"/i, () => {
      db.delete(guestAccountLinks).run();
    });
    expect((await app.fetch(request())).status).toBe(200);
    expect(records.records()).toEqual([]);
  });

  it.each(FAILING)(
    "a store that %s changes nothing of the answer, and the failure is logged and names no one",
    async (_n, store) => {
      const { db, app } = build(store);
      const { guestId, request } = await unlinkRequest(db, app);
      link(db, guestId);
      let res: Response | undefined;
      const logs = await captureLogs(async () => {
        res = await app.fetch(request());
      });

      expect({ status: res!.status, body: await jsonBody(res!) }).toEqual({
        status: 200,
        body: { linked: false, guestId },
      });
      expect(linkCount(db)).toBe(0);
      expect(logs.match(/deletion record write failed/g)).toHaveLength(1);
      expect(logs).toContain("guest_unlinked");
      for (const id of [W, guestId, ACCOUNT, PROFILE]) expect(logs).not.toContain(id);
    },
  );

  it("on a Worker, answers before the record's put lands, and the Worker waits for it", async () => {
    const { store, landed, land } = heldStore();
    const { db, app } = build(store);
    const unlink = await unlinkRequest(db, app);
    link(db, unlink.guestId);
    const request = unlink.request();
    const kept: Promise<unknown>[] = [];
    setExecutionCtx(request, { waitUntil: (promise) => kept.push(promise) });

    expect((await app.fetch(request)).status).toBe(200);
    expect(kept).toHaveLength(1);
    expect(landed).toEqual([]);
    land();
    await Promise.all(kept);
    expect(landed).toEqual([expect.objectContaining({ kind: "guest_unlinked" })]);
  });
});

describe("a caller who hangs up while a change is recorded", () => {
  it.each([
    [
      "the stop link",
      /"host_rsvp_notices"/i,
      async () => stopRequest(EDITOR),
      "rsvp_digest_stopped",
    ],
    [
      "the signed-in switch",
      /"host_rsvp_notices"/i,
      async () => switchRequest(EDITOR, false),
      "rsvp_digest_stopped",
    ],
    [
      "an unlink",
      /delete from "guest_account_links"/i,
      async (db: TestDb, app: App) => {
        const unlink = await unlinkRequest(db, app);
        link(db, unlink.guestId);
        return unlink.request();
      },
      "guest_unlinked",
    ],
  ] as const)(
    "the Worker holds %s from before its write is sent, and its record is written",
    async (_name, write, make, kind) => {
      const records = memoryDeletionRecordStore();
      const { db, app } = build(records);
      const request = await make(db, app);
      const kept: Promise<unknown>[] = [];
      setExecutionCtx(request, { waitUntil: (promise) => kept.push(promise) });
      let heldAtWrite: number | null = null;
      beforeStatement(db, write, () => {
        heldAtWrite = kept.length;
      });

      expect((await app.fetch(request)).status).toBe(200);
      expect(heldAtWrite as number | null).toBe(1);
      await kept[0];
      expect(records.records()).toEqual([expect.objectContaining({ kind })]);
    },
  );
});

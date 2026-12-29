import { afterEach, beforeAll, beforeEach, describe, expect, it, setSystemTime } from "bun:test";

import { families, guestAccountLinks, guests, weddingHosts } from "@cire/db";
import {
  type DeletionRecord,
  type DeletionRecordStore,
  DeletionRecordWriteError,
  memoryDeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { setExecutionCtx } from "../../src/lib/execution-ctx";
import { failAfterRunning, jsonBody, TEST_CF_IP } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { insertGuestAccountLink } from "../test-helpers/guest-account-link";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { OSN_ISSUER, osnArc } from "../test-helpers/osn-arc";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { insertWedding } from "../test-helpers/wedding";

const ACCOUNT = "acc_finishing";
const P = "usr_finishing";
const OTHER = "usr_finishing_other";
const W = "wed_finishing";
const REQUEST = "req_0123456789abcdef";
const CODE = "code_0123456789abcdefghij";
const SECRET = "operator-erasure-".repeat(3);
const PORTAL = "https://host.example.test";
const EARLIER = Temporal.Instant.fromEpochMilliseconds(
  Temporal.Now.instant().epochMilliseconds - 86_400_000,
);

let auth: OsnTestAuth;
let arc: Awaited<ReturnType<typeof osnArc>>;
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

async function build(deletionRecords: DeletionRecordStore) {
  const db = createDb(":memory:");
  insertWedding(db, {
    id: W,
    slug: "finishing",
    displayName: "Ama & Jonah",
    owners: [P, OTHER],
    createdAt: EARLIER,
  });
  db.insert(families)
    .values({
      id: "fam_finishing",
      weddingId: W,
      publicId: "PUB-FINISHING",
      familyName: "A",
      createdAt: EARLIER,
      updatedAt: EARLIER,
    })
    .run();
  db.insert(guests)
    .values({
      id: "gst_finishing",
      familyId: "fam_finishing",
      firstName: "Ada",
      createdAt: EARLIER,
      updatedAt: EARLIER,
    })
    .run();
  insertGuestAccountLink(db, {
    guestId: "gst_finishing",
    osnAccountId: ACCOUNT,
    osnProfileId: P,
    linkedAt: EARLIER,
  });
  const app = createApp(db, {
    deletionRecords,
    osnIssuerUrl: OSN_ISSUER,
    osnTestKey: auth.key,
    organiserOrigin: PORTAL,
    allowedOrigins: [PORTAL],
    operatorErasureSecret: SECRET,
    accountRemovalLimiter: createRateLimiter({ maxRequests: 1_000, windowMs: 60_000 }),
    accountRemovalBridge: {
      begin: async () => ({ ok: true, requestId: REQUEST }),
      verify: async () => ({ ok: true, accountId: ACCOUNT, profileIds: [P] }),
      resolveAccount: async () => ({ ok: true, accountId: ACCOUNT }),
    },
  });
  const session = `cire_org_session=${await seedOrganiserSession(db, P)}`;
  return { db, app, session };
}
type Built = Awaited<ReturnType<typeof build>>;

const request = (
  method: string,
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
) =>
  new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", "cf-connecting-ip": TEST_CF_IP, ...headers },
    body: JSON.stringify(body),
  });

async function confirmed({ app, session }: Built, path: string, body: Record<string, unknown>) {
  const begun = await app.fetch(
    request(
      "POST",
      "/api/organiser/account/removal/confirmation",
      {},
      { cookie: session, origin: PORTAL },
    ),
  );
  const removal = begun.headers.get("set-cookie")!.split(";")[0]!;
  return request(
    "DELETE",
    `/api/organiser${path}`,
    { code: CODE, ...body },
    { cookie: `${session}; ${removal}`, origin: PORTAL },
  );
}

const CALLS: ReadonlyArray<readonly [DeletionRecord["kind"], (built: Built) => Promise<Request>]> =
  [
    [
      "account_erased",
      async () =>
        request(
          "POST",
          "/internal/account-deleted",
          { accountId: ACCOUNT, profileIds: [P], choices: {}, deleteEverything: false },
          { authorization: await arc.token("account:erase") },
        ),
    ],
    [
      "cire_data_erased",
      async () =>
        request(
          "POST",
          "/internal/erase-cire-data",
          { profileIds: [P] },
          { authorization: `Bearer ${SECRET}` },
        ),
    ],
    ["organiser_data_removed", (built) => confirmed(built, "/account", { choices: {} })],
    ["guest_links_removed", (built) => confirmed(built, "/account/guest-links", {})],
  ];

const doneAtOf = (record: DeletionRecord): number | undefined => {
  if (record.kind === "guest_links_removed") return record.doneAt;
  return "outcome" in record ? record.outcome?.doneAt : undefined;
};
function tickPerStatement(db: TestDb): { readonly writes: number[] } {
  const client = db.$client;
  const query = client.query.bind(client);
  const writes: number[] = [];
  let now = Temporal.Now.instant().epochMilliseconds;
  Object.defineProperty(client, "query", {
    configurable: true,
    value: (sql: string) => {
      now += 1_000;
      setSystemTime(now);
      if (/^(insert|update|delete)/i.test(sql)) writes.push(now);
      return query(sql);
    },
  });
  return { writes };
}
function watchedStore() {
  const memory = memoryDeletionRecordStore();
  let writes: readonly number[] = [];
  const settledAfter: number[] = [];
  const store: DeletionRecordStore = {
    ...memory,
    rewrite: (written, settled) =>
      Effect.suspend(() => {
        settledAfter.push(writes.length);
        return memory.rewrite(written, settled);
      }),
  };
  return {
    store,
    records: memory.records,
    settledAfter,
    watch: (seen: readonly number[]) => {
      writes = seen;
    },
  };
}

describe("the time a removal's record says its call finished", () => {
  it.each(CALLS)(
    "%s holds a time after its last write, beside one from before its first",
    async (kind, ask) => {
      const watched = watchedStore();
      const built = await build(watched.store);
      const asked = await ask(built);
      const { writes } = tickPerStatement(built.db);
      watched.watch(writes);

      expect((await built.app.fetch(asked)).status).toBe(200);

      expect(built.db.select().from(guestAccountLinks).all()).toHaveLength(
        kind === "organiser_data_removed" ? 1 : 0,
      );
      const [record, ...more] = watched.records();
      expect(more).toEqual([]);
      expect(record!.kind).toBe(kind);
      expect(watched.settledAfter).toHaveLength(1);
      const lastWrite = writes[watched.settledAfter[0]! - 1]!;
      expect(record!.at).toBeLessThan(writes[0]!);
      expect(doneAtOf(record!)).toBeGreaterThanOrEqual(lastWrite);
    },
  );

  it("an erasure that fails part way holds the time it stopped", async () => {
    const watched = watchedStore();
    const built = await build(watched.store);
    const [, ask] = CALLS[1]!;
    const asked = await ask(built);
    const { writes } = tickPerStatement(built.db);
    watched.watch(writes);
    failAfterRunning(built.db, (sql) => /^delete from "guest_account_links"/i.test(sql));

    expect((await built.app.fetch(asked)).status).toBe(500);

    const [record] = watched.records();
    expect(record).toMatchObject({ outcome: { finished: false } });
    expect(doneAtOf(record!)).toBeGreaterThan(record!.at);
  });
});

describe("the finish time of a guest's removal of their links", () => {
  it("that cannot be written changes nothing of the answer, and the failure is logged and names no one", async () => {
    const memory = memoryDeletionRecordStore();
    const built = await build({
      ...memory,
      rewrite: () =>
        Effect.fail(
          new DeletionRecordWriteError({ kind: "guest_links_removed", reason: "failed" }),
        ),
    });
    const asked = await confirmed(built, "/account/guest-links", {});
    let res: Response | undefined;
    const logs = await captureLogs(async () => {
      res = await built.app.fetch(asked);
    });

    expect({ status: res!.status, body: await jsonBody(res!) }).toEqual({
      status: 200,
      body: { removedLinks: 1, clearedReplies: 0 },
    });
    expect(memory.records()).toEqual([expect.not.objectContaining({ doneAt: expect.anything() })]);
    expect(logs).toContain("deletion record settle failed");
    for (const id of [ACCOUNT, P, W, "gst_finishing"]) expect(logs).not.toContain(id);
  });

  it("does not hold the answer on a Worker, which waits for it", async () => {
    const memory = memoryDeletionRecordStore();
    let land: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      land = resolve;
    });
    const built = await build({
      ...memory,
      rewrite: (written, settled) =>
        Effect.promise(() => gate).pipe(Effect.andThen(memory.rewrite(written, settled))),
    });
    const asked = await confirmed(built, "/account/guest-links", {});
    const kept: Promise<unknown>[] = [];
    setExecutionCtx(asked, { waitUntil: (promise) => kept.push(promise) });

    expect((await built.app.fetch(asked)).status).toBe(200);
    expect(kept).toHaveLength(1);
    expect(memory.records().map(doneAtOf)).toEqual([undefined]);
    land();
    await Promise.all(kept);
    expect(memory.records().map(doneAtOf)).toEqual([expect.any(Number)]);
  });

  it("is not written for links another request took first, whose record goes", async () => {
    const memory = memoryDeletionRecordStore();
    const built = await build(memory);
    const asked = await confirmed(built, "/account/guest-links", {});
    const query = built.db.$client.query.bind(built.db.$client);
    Object.defineProperty(built.db.$client, "query", {
      configurable: true,
      value: (sql: string) => {
        if (/^update "rsvps"/i.test(sql)) built.db.$client.run("DELETE FROM guest_account_links");
        return query(sql);
      },
    });

    expect((await built.app.fetch(asked)).status).toBe(200);
    expect(memory.records()).toEqual([]);
    expect(
      built.db.select().from(weddingHosts).where(eq(weddingHosts.osnProfileId, P)).all(),
    ).toHaveLength(1);
  });
});

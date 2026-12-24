import { afterEach, beforeAll, beforeEach, describe, expect, it, setSystemTime } from "bun:test";

import { memoryDeletionRecordStore } from "@shared/db-utils/deletion-records";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { sql } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { EffectDbService, effectDbFor } from "../../src/db/effect-handle";
import { localD1Binding } from "../../src/db/local-d1";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { StoredZip } from "../../src/lib/stored-zip";
import { creationBoundAt, creationCutoffSeconds } from "../../src/services/retention";
import { parseGuestsCsv } from "../../src/services/spreadsheet";
import { stateExportService } from "../../src/services/state-export";
import { tableExportService } from "../../src/services/table-export";
import { weddingArchiveService } from "../../src/services/wedding-archive";
import { weddingLifecycleService } from "../../src/services/wedding-lifecycle";
import { appRequest } from "../test-helpers";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { zipTexts } from "../test-helpers/zip";

const W = "wed_times";
const OWNER = "usr_owner";
const NOW = Temporal.Instant.from("2030-06-15T10:00:00.789Z");
const seconds = (iso: string): number =>
  Math.floor(Temporal.Instant.from(iso).epochMilliseconds / 1000);

let auth: OsnTestAuth;
let db: TestDb;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

beforeEach(() => {
  setSystemTime(NOW.epochMilliseconds);
  db = createDb(":memory:");
  const created = seconds("2027-07-01T09:00:00Z");
  for (const statement of [
    `INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES ('${W}', 'times', 'Times', ${created}, ${created})`,
    `INSERT INTO wedding_hosts (id, wedding_id, osn_profile_id, added_by_osn_profile_id, role, created_at) VALUES ('whost_1', '${W}', '${OWNER}', '${OWNER}', 'owner', ${created})`,
    `INSERT INTO families (id, wedding_id, public_id, family_name, code_shared_at, first_opened_at, created_at, updated_at) VALUES ('fam_1', '${W}', 'TIMES-0001', 'T', ${seconds("2030-06-02T08:00:00Z")}, ${seconds("2030-06-03T08:00:00Z")}, ${created}, ${created})`,
    `INSERT INTO guests (id, family_id, first_name, created_at, updated_at) VALUES ('gst_1', 'fam_1', 'Ada', ${created}, ${created})`,
  ]) {
    db.run(sql.raw(statement));
  }
});

afterEach(() => {
  setSystemTime();
});

const effectDb = () => effectDbFor(localD1Binding(db.$client), "fetch");
const run = <A, E>(effect: Effect.Effect<A, E, DbService | EffectDbService>) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provideService(DbService, db),
      Effect.provideService(EffectDbService, effectDb()),
    ),
  );

async function asOwner(method: string, path: string, body?: unknown): Promise<unknown> {
  const app = createApp(db, {
    deletionRecords: memoryDeletionRecordStore(),
    osnTestKey: auth.key,
    weddingLifecycleLimiter: createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
  });
  const headers: Record<string, string> = { Authorization: `Bearer ${await auth.sign(OWNER)}` };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await appRequest(app, path, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  expect(res.status).toBe(200);
  return res.json();
}

describe("the times a host is sent, as text with milliseconds", () => {
  it("in the answer to a delete, and in the list that offers the restore", async () => {
    expect(
      await asOwner("DELETE", `/api/organiser/weddings/${W}`, { confirmSlug: "times" }),
    ).toHaveProperty("restoreUntil", "2030-06-22T10:00:00.000Z");
    const { deleted } = (await asOwner("GET", "/api/organiser/weddings")) as {
      deleted: { deletedAt: string; restoreUntil: string }[];
    };
    expect(deleted.map(({ deletedAt, restoreUntil }) => [deletedAt, restoreUntil])).toEqual([
      ["2030-06-15T10:00:00.000Z", "2030-06-22T10:00:00.000Z"],
    ]);
  });

  it("in the warning that the guest data nears its three years", async () => {
    const { weddings } = (await asOwner("GET", "/api/organiser/weddings")) as {
      weddings: { guestDataBound?: { from: string } }[];
    };
    expect(weddings.map((w) => w.guestDataBound?.from)).toEqual(["2030-07-01T09:00:00.000Z"]);
  });

  it("in the guest list's file", async () => {
    const [, ada] = (await run(tableExportService.guestsCsv(W))).split("\r\n");
    expect(ada).toContain("2030-06-02T08:00:00.000Z,2030-06-03T08:00:00.000Z");
  });

  it("in the archive's README and manifest", async () => {
    const plan = await run(weddingArchiveService.read(W));
    const archive = new Uint8Array(
      await new Response(weddingArchiveService.stream(plan, {})).arrayBuffer(),
    );
    const texts = zipTexts(archive);
    const text = (name: string) =>
      [...texts].find(([path]) => path.endsWith(`/${name}`))?.[1] ?? "";
    expect(text("README.txt")).toContain("Downloaded 2030-06-15T10:00:00.789Z\r\n");
    expect(text("manifest.json")).toContain('"2030-06-15T10:00:00.789Z"');
  });
});

describe("a wedding whose stored deletion time is no moment", () => {
  it("is refused a restore, as one past its window, and no restore is recorded", async () => {
    let recorded = 0;
    db.run(sql.raw(`UPDATE weddings SET deleted_at = 'not a time' WHERE id = '${W}'`));
    const refused = await run(
      weddingLifecycleService
        .restore({
          weddingId: W,
          osnProfileId: OWNER,
          beforeWrite: () => Effect.sync(() => void (recorded += 1)),
        })
        .pipe(Effect.flip),
    );
    expect(refused).toMatchObject({ reason: "restore_window_passed" });
    expect(recorded).toBe(0);
    expect(db.all(sql.raw(`SELECT deleted_at AS at FROM weddings WHERE id = '${W}'`))).toEqual([
      { at: "not a time" },
    ]);
  });
});

describe("three calendar years", () => {
  const cutoff = (iso: string) =>
    Temporal.Instant.fromEpochMilliseconds(
      creationCutoffSeconds(Temporal.Instant.from(iso).epochMilliseconds) * 1000,
    ).toString();

  it.each([
    ["2028-02-29T13:05:09.700Z", "2025-03-01T00:00:00Z"],
    ["2028-02-28T13:05:09.700Z", "2025-02-28T13:05:09Z"],
    ["2027-03-01T00:00:00Z", "2024-03-01T00:00:00Z"],
    ["2027-02-28T23:59:59Z", "2024-02-28T23:59:59Z"],
    ["2030-12-31T23:59:59Z", "2027-12-31T23:59:59Z"],
  ])("before a run at %s are at %s", (at, expected) => {
    expect(cutoff(at)).toBe(expected);
  });

  it.each([
    ["2024-02-29T13:05:09Z", "2027-03-01T00:00:00Z"],
    ["2025-02-28T13:05:09Z", "2028-02-28T13:05:09Z"],
    ["2027-12-31T23:59:59Z", "2030-12-31T23:59:59Z"],
  ])("after a wedding made at %s are at %s", (made, expected) => {
    const bound = creationBoundAt(seconds(made)) as unknown as { valueOf(): unknown };
    const at = bound instanceof Temporal.Instant ? bound.epochMilliseconds : Number(bound);
    expect(at).toBe(Temporal.Instant.from(expected).epochMilliseconds);
  });
});

describe("a guest's consent whose stored time is no moment", () => {
  it("leaves the snapshot without a record a revert could restore", async () => {
    db.run(
      sql.raw(
        `UPDATE guests SET email = 'ada@example.test', email_hash = 'h', email_source = 'guest', email_consent_version = 'v', email_consent_at = 'not a time' WHERE id = 'gst_1'`,
      ),
    );
    const csv = await run(stateExportService.guestsCsv(W, "snapshot"));
    const [family] = await run(parseGuestsCsv(csv, [], { snapshot: true }));
    expect(family?.guests.map(({ email, emailRecord }) => [email, emailRecord])).toEqual([
      ["ada@example.test", undefined],
    ]);
  });
});

describe("a file in the archive", () => {
  it("carries the minute and the even second the archive was made, on the runtime's clock", async () => {
    const zip = new StoredZip();
    const at = Temporal.Instant.from("2030-06-15T10:20:30.500Z");
    const add = zip.add.bind(zip) as (name: string, bytes: Uint8Array, at: unknown) => Uint8Array[];
    const archive = await new Blob([
      ...add("a.txt", new Uint8Array([1]), at.epochMilliseconds),
      ...zip.end(),
    ] as Uint8Array<ArrayBuffer>[]).bytes();
    const local = at.toZonedDateTimeISO(Temporal.Now.timeZoneId());
    const stamp = new DataView(archive.buffer, archive.byteOffset).getUint32(10, true);
    expect([stamp & 31, (stamp >> 5) & 63, (stamp >> 11) & 31]).toEqual([
      local.second / 2,
      local.minute,
      local.hour,
    ]);
    expect([(stamp >> 16) & 31, (stamp >> 21) & 15, (stamp >>> 25) + 1980]).toEqual([
      local.day,
      local.month,
      local.year,
    ]);
  });
});

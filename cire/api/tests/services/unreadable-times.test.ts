import { beforeAll, describe, expect, it } from "bun:test";

import { sql } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb } from "../../src/db/setup";
import { claimService } from "../../src/services/claim";
import { parseGuestsCsv } from "../../src/services/spreadsheet";
import { stateExportService } from "../../src/services/state-export";
import { appRequest } from "../test-helpers";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { insertWedding } from "../test-helpers/wedding";

const W = "wed_bad";
const OWNER = "usr_owner";

let auth: OsnTestAuth;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

function build() {
  const db = createDb(":memory:");
  insertWedding(db, { id: W, slug: "bad", displayName: "Bad", owners: [OWNER] });
  db.run(
    sql`INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at) VALUES ('fam', ${W}, 'BAD-0001', 'B', 1700000000, 1700000000)`,
  );
  db.run(
    sql`INSERT INTO guests (id, family_id, first_name, email, email_hash, email_source, email_consent_version, email_consent_at, created_at, updated_at) VALUES ('gst', 'fam', 'Ada', 'ada@example.test', 'h', 'guest', 'v', 1700000000, 1700000000, 1700000000)`,
  );
  return db;
}

describe("a stored time that names no moment", () => {
  it("lists a deleted wedding as deleted in 1970", async () => {
    const db = build();
    db.run(sql`UPDATE weddings SET deleted_at = 'not a time'`);
    const res = await appRequest(
      createApp(db, { osnTestKey: auth.key }),
      "/api/organiser/weddings",
      {
        headers: { Authorization: `Bearer ${await auth.sign(OWNER)}` },
      },
    );
    expect(res.status).toBe(200);
    const { deleted } = (await res.json()) as { deleted: unknown };
    expect(deleted).toEqual([
      {
        id: W,
        slug: "bad",
        displayName: "Bad",
        deletedAt: "1970-01-01T00:00:00.000Z",
        restoreUntil: "1970-01-08T00:00:00.000Z",
      },
    ]);
  });

  it("shows a household as shared and opened in 1970 on the guest list", async () => {
    const db = build();
    db.run(sql`UPDATE families SET code_shared_at = 'not a time', first_opened_at = 1e300`);
    const [row] = await Effect.runPromise(
      claimService.getAllGuests(W).pipe(Effect.provideService(DbService, db)),
    );
    expect([row?.codeSharedAt, row?.firstOpenedAt, row?.deactivatedAt]).toEqual([0, 0, null]);
  });
});

describe("the consent time a before-image carries for a guest's address", () => {
  const recordFor = async (consentAt: string) => {
    const csv = await Effect.runPromise(
      stateExportService.guestsCsv(W, "snapshot").pipe(Effect.provideService(DbService, build())),
    );
    expect(csv).toContain('""consentAt"":1700000000000');
    const [family] = await Effect.runPromise(
      parseGuestsCsv(csv.replace("1700000000000", consentAt), [], { snapshot: true }),
    );
    return family?.guests[0]?.emailRecord;
  };

  it.each(["1700000000000", "1700000000123.5"])("is kept at %s", async (consentAt) => {
    expect((await recordFor(consentAt))?.consentAt).toBe(Number(consentAt));
  });

  it.each(["1e300", "8640000000000001", "0"])(
    "leaves the address without a record at %s",
    async (consentAt) => {
      expect(await recordFor(consentAt)).toBeUndefined();
    },
  );
});

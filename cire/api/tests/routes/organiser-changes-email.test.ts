import { describe, it, expect, beforeAll } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  emailConfirmations,
  emailSuppressions,
  events,
  families,
  guestAccountLinks,
  guestCommsLog,
  guests,
  imports,
  weddingHosts,
} from "@cire/db";
import { GUEST_EMAIL_CONSENT, ORGANISER_EMAIL_ATTESTATION } from "@cire/guest-email";
import { memoryDeletionRecordStore } from "@shared/db-utils/deletion-records";
import { createRateLimiter } from "@shared/rate-limit";
import { eq, like, sql } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { parseSessionToken } from "../../src/lib/cookie";
import { CIRE_METRICS } from "../../src/metrics";
import { hashGuestEmail } from "../../src/services/email-suppression";
import { guestCommsService } from "../../src/services/guest-comms";
import { applyImport, diffAgainstDb } from "../../src/services/import";
import { createR2Stub } from "../../src/services/r2-imports";
import { appRequest, jsonBody, recordStatements } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { insertGuestAccountLink } from "../test-helpers/guest-account-link";
import { sendSaveTheDate } from "../test-helpers/guest-comms-send";
import { counterValue } from "../test-helpers/metrics-harness";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { insertWedding } from "../test-helpers/wedding";

const OWNER = "usr_dev_bootstrap_owner";
const BASE = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}`;
const CHANGES = `${BASE}/changes`;
const ATTESTED = { emailAttestation: ORGANISER_EMAIL_ATTESTATION.version };

let auth: OsnTestAuth;
let bearer: string;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
  bearer = await auth.sign(OWNER);
});

const EVENTS_CSV = [
  "Event Name,Start,End,Timezone",
  "Mehndi,2026-09-18T16:00:00+10:00,2026-09-18T22:00:00+10:00,Australia/Sydney",
  "Reception,2026-09-20T16:00:00+10:00,2026-09-20T18:00:00+10:00,Australia/Sydney",
].join("\n");

function guestsCsv(ada: string, bo: string): string {
  return [
    "Family ID,Family Name,Guest First Name,Guest Last Name,Guest Email,Mehndi,Reception",
    `1,Testfamily,Ada,Testfamily,${ada},yes,yes`,
    `2,Sampleton,Bo,Sampleton,${bo},no,yes`,
  ].join("\n");
}

const GUESTS_CSV_NO_EMAIL = [
  "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi,Reception",
  "1,Testfamily,Ada,Testfamily,yes,yes",
  "2,Sampleton,Bo,Sampleton,no,yes",
].join("\n");

function buildApp() {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  const r2 = createR2Stub();
  const limiter = () => createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 });
  const app = createApp(db, {
    deletionRecords: memoryDeletionRecordStore(),
    r2,
    osnTestKey: auth.key,
    claimLimiter: limiter(),
    claimSessionLimiter: limiter(),
  });
  return { db, r2, app };
}

type App = ReturnType<typeof buildApp>["app"];

function post(app: App, path: string, body: object) {
  return appRequest(app, path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${bearer}` },
    body: JSON.stringify(body),
  });
}

function get(app: App, path: string) {
  return appRequest(app, path, { method: "GET", headers: { Authorization: `Bearer ${bearer}` } });
}

interface Preview {
  changeId: string;
  emailAttestations: number;
  warnings: string[];
}

async function preview(app: App, body: object): Promise<Preview> {
  const res = await post(app, `${CHANGES}/preview`, body);
  expect(res.status).toBe(200);
  return (await res.json()) as Preview;
}

function apply(app: App, changeId: string, extra: object = {}) {
  return post(app, `${CHANGES}/apply`, { changeId, ...extra });
}

async function change(app: App, body: object, extra: object = {}): Promise<string> {
  const p = await preview(app, body);
  const res = await apply(app, p.changeId, { ...ATTESTED, ...extra });
  expect(res.status).toBe(200);
  return p.changeId;
}

async function revert(app: App, changeId: string) {
  const res = await post(app, `${CHANGES}/revert`, { changeId });
  expect(res.status).toBe(200);
}

async function seeded(app: App, ada = "ada@example.test", bo = ""): Promise<string> {
  return change(app, { eventsCsv: EVENTS_CSV, guestsCsv: guestsCsv(ada, bo) });
}

function guestId(db: TestDb, firstName: string): string {
  const row = db
    .select({ id: guests.id })
    .from(guests)
    .where(eq(guests.firstName, firstName))
    .get();
  if (!row) throw new Error(`no guest named ${firstName}`);
  return row.id;
}

function record(db: TestDb, firstName: string) {
  return db
    .select({
      email: guests.email,
      source: guests.emailSource,
      consentAt: guests.emailConsentAt,
      version: guests.emailConsentVersion,
      attestedBy: guests.emailAttestedByOsnProfileId,
    })
    .from(guests)
    .where(eq(guests.firstName, firstName))
    .get();
}

function guestGave(db: TestDb, firstName: string, email: string) {
  db.update(guests)
    .set({
      email,
      emailSource: "guest",
      emailConsentAt: new Date(1_700_000_000_000),
      emailConsentVersion: GUEST_EMAIL_CONSENT.version,
      emailAttestedByOsnProfileId: null,
    })
    .where(eq(guests.firstName, firstName))
    .run();
}

function draft(
  db: TestDb,
  edits: Record<string, Record<string, unknown>> = {},
): Record<string, unknown> {
  const rows = db
    .select({
      familyId: families.id,
      publicId: families.publicId,
      familyName: families.familyName,
      guestId: guests.id,
      firstName: guests.firstName,
      lastName: guests.lastName,
      nickname: guests.nickname,
    })
    .from(guests)
    .innerJoin(families, eq(families.id, guests.familyId))
    .where(eq(families.weddingId, BOOTSTRAP_WEDDING_ID))
    .all();
  return {
    scope: "guests",
    removeManual: true,
    desiredState: {
      events: [],
      families: rows.map((r) => ({
        id: r.familyId,
        publicId: r.publicId,
        familyName: r.familyName,
        guests: [
          {
            id: r.guestId,
            firstName: r.firstName,
            lastName: r.lastName,
            nickname: r.nickname,
            eventNames: r.firstName === "Ada" ? ["Mehndi", "Reception"] : ["Reception"],
            ...edits[r.firstName],
          },
        ],
      })),
    },
  };
}

async function editorChange(app: App, db: TestDb, edits: Record<string, Record<string, unknown>>) {
  const head = ((await (await get(app, `${CHANGES}/head`)).json()) as { revision: string })
    .revision;
  return preview(app, { ...draft(db, edits), baseRevision: head });
}

describe("apply's attestation gate", () => {
  it("refuses an address with no attestation, and writes and checkpoints nothing", async () => {
    const { db, app } = buildApp();
    const p = await preview(app, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: guestsCsv("ada@example.test", ""),
    });
    expect(p.emailAttestations).toBe(1);

    const res = await apply(app, p.changeId);
    expect(res.status).toBe(422);
    expect(await jsonBody(res)).toMatchObject({ reason: "email_attestation_required" });
    expect(db.select().from(guests).all()).toHaveLength(0);
    const [row] = db.select().from(imports).where(eq(imports.id, p.changeId)).all();
    expect(row?.status).toBe("preview");
    expect(row?.beforeGuestsR2Key).toBeNull();
  });

  it("refuses an attestation naming words the portal did not show", async () => {
    const { db, app } = buildApp();
    const p = await preview(app, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: guestsCsv("ada@example.test", ""),
    });
    for (const emailAttestation of ["organiser-email-2020-01-01", GUEST_EMAIL_CONSENT.version]) {
      const res = await apply(app, p.changeId, { emailAttestation });
      expect(res.status).toBe(422);
    }
    expect(db.select().from(guests).all()).toHaveLength(0);
  });

  it("stamps each address it sets as the applying organiser's attestation", async () => {
    const { db, app } = buildApp();
    await seeded(app, "  Ada@Example.TEST ");
    const ada = record(db, "Ada")!;
    expect(ada).toMatchObject({
      email: "ada@example.test",
      source: "organiser_attested",
      version: ORGANISER_EMAIL_ATTESTATION.version,
      attestedBy: OWNER,
    });
    expect(ada.consentAt).toBeInstanceOf(Date);
    expect(record(db, "Bo")?.email).toBeNull();
  });

  it("asks for no attestation when no address changes", async () => {
    const { app } = buildApp();
    await seeded(app);
    const p = await preview(app, { guestsCsv: guestsCsv("ada@example.test", "") });
    expect(p.emailAttestations).toBe(0);
    expect((await apply(app, p.changeId)).status).toBe(200);
  });

  it("ignores a consent record an editor body carries, and still asks for the attestation", async () => {
    const { db, app } = buildApp();
    await seeded(app, "");
    const p = await editorChange(app, db, {
      Bo: {
        email: "bo@example.test",
        emailRecord: { source: "guest", consentAt: 0, version: "x", attestedBy: null },
      },
    });
    expect(p.emailAttestations).toBe(1);
    expect((await apply(app, p.changeId)).status).toBe(422);
    expect((await apply(app, p.changeId, ATTESTED)).status).toBe(200);
    expect(record(db, "Bo")).toMatchObject({ source: "organiser_attested", attestedBy: OWNER });
  });
});

describe("addresses a guest gave themselves", () => {
  it("are never overwritten or cleared by a spreadsheet, which says so", async () => {
    const { db, app } = buildApp();
    await seeded(app, "");
    guestGave(db, "Ada", "ada.own@example.test");
    const before = record(db, "Ada");

    const changed = await preview(app, { guestsCsv: guestsCsv("other@example.test", "") });
    expect(changed.warnings.join(" ")).toContain("gave themselves");
    expect((await apply(app, changed.changeId, ATTESTED)).status).toBe(200);
    expect(record(db, "Ada")).toEqual(before);

    const blanked = await preview(app, { guestsCsv: guestsCsv("", "") });
    expect((await apply(app, blanked.changeId, ATTESTED)).status).toBe(200);
    expect(record(db, "Ada")).toEqual(before);
  });

  it("can be removed from the editor, and not replaced there", async () => {
    const { db, app } = buildApp();
    await seeded(app, "");
    guestGave(db, "Ada", "ada.own@example.test");

    const replaced = await editorChange(app, db, {
      Ada: { email: "other@example.test", emailExpected: "ada.own@example.test" },
    });
    expect(replaced.emailAttestations).toBe(0);
    expect((await apply(app, replaced.changeId)).status).toBe(200);
    expect(record(db, "Ada")?.email).toBe("ada.own@example.test");

    const removed = await editorChange(app, db, {
      Ada: { email: null, emailExpected: "ada.own@example.test" },
    });
    expect((await apply(app, removed.changeId)).status).toBe(200);
    expect(record(db, "Ada")).toEqual({
      email: null,
      source: null,
      consentAt: null,
      version: null,
      attestedBy: null,
    });
  });
});

describe("what a change leaves alone", () => {
  it("leaves every address as it is when the sheet has no Guest Email column", async () => {
    const { db, app } = buildApp();
    await seeded(app, "ada@example.test");
    const before = record(db, "Ada");
    const p = await preview(app, { guestsCsv: GUESTS_CSV_NO_EMAIL });
    expect((await apply(app, p.changeId)).status).toBe(200);
    expect(record(db, "Ada")).toEqual(before);
  });

  it("skips an editor's address change when the stored address moved since the editor loaded", async () => {
    const { db, app } = buildApp();
    await seeded(app, "ada@example.test");
    db.update(guests).set({ email: "moved@example.test" }).where(eq(guests.firstName, "Ada")).run();
    const p = await editorChange(app, db, {
      Ada: { email: "new@example.test", emailExpected: "ada@example.test" },
    });
    expect(p.warnings.join(" ")).toContain("since you opened the editor");
    expect((await apply(app, p.changeId, ATTESTED)).status).toBe(200);
    expect(record(db, "Ada")?.email).toBe("moved@example.test");
  });

  it("does not overwrite an address that changed between the diff and the commit", async () => {
    const { db } = buildApp();
    const run = <A, E>(effect: Effect.Effect<A, E, DbService>) =>
      Effect.runPromise(effect.pipe(Effect.provideService(DbService, db)));
    db.insert(families)
      .values({
        id: "fam_ada",
        weddingId: BOOTSTRAP_WEDDING_ID,
        publicId: "ADA-CODE-1",
        familyName: "Testfamily",
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .run();
    db.insert(guests)
      .values({
        id: "gst_ada",
        familyId: "fam_ada",
        firstName: "Ada",
        lastName: "Testfamily",
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .run();
    const plan = await run(
      diffAgainstDb(
        [],
        [
          {
            id: "fam_ada",
            familyName: "Testfamily",
            guests: [
              {
                id: "gst_ada",
                firstName: "Ada",
                lastName: "Testfamily",
                nickname: null,
                eventNames: [],
                email: "organiser@example.test",
              },
            ],
          },
        ],
        BOOTSTRAP_WEDDING_ID,
        { scope: "guests", matchByName: false, removeManual: true, emails: "editor" },
      ),
    );
    guestGave(db, "Ada", "guest.own@example.test");
    await run(
      applyImport("imp_race", plan, BOOTSTRAP_WEDDING_ID, [], {
        emailStamp: { osnProfileId: OWNER, version: ORGANISER_EMAIL_ATTESTATION.version },
      }),
    );
    expect(record(db, "Ada")?.email).toBe("guest.own@example.test");
  });

  it("refuses a sheet whose Guest Email cell is not an address, without echoing it", async () => {
    const { db, app } = buildApp();
    const res = await post(app, `${CHANGES}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: guestsCsv("not-an-address-xq7@nowhere", ""),
    });
    expect(res.status).toBe(422);
    const text = await res.text();
    expect(text).toContain("Guest Email");
    expect(text).not.toContain("xq7");
    expect(db.select().from(guests).all()).toHaveLength(0);
  });
});

describe("revert", () => {
  it("removes the addresses the reverted change added", async () => {
    const { db, app } = buildApp();
    await seeded(app, "");
    const added = await change(app, { guestsCsv: guestsCsv("ada@example.test", "") });
    await revert(app, added);
    expect(record(db, "Ada")?.email).toBeNull();
  });

  it("restores an address the reverted change cleared, with its original record", async () => {
    const { db, app } = buildApp();
    await seeded(app, "ada@example.test");
    const original = record(db, "Ada");
    const cleared = await change(app, { guestsCsv: guestsCsv("", "") });
    expect(record(db, "Ada")?.email).toBeNull();
    await revert(app, cleared);
    expect(record(db, "Ada")).toEqual(original);
  });

  it("never changes an address the guest gave since the checkpoint", async () => {
    const { db, app } = buildApp();
    await seeded(app, "");
    const added = await change(app, { guestsCsv: guestsCsv("ada@example.test", "") });
    guestGave(db, "Ada", "ada.own@example.test");
    const before = record(db, "Ada");
    await revert(app, added);
    expect(record(db, "Ada")).toEqual(before);
  });

  it("never restores an address the guest withdrew", async () => {
    const { db, app } = buildApp();
    await seeded(app, "ada@example.test");
    const unrelated = await change(app, {
      guestsCsv: guestsCsv("ada@example.test", "bo@example.test"),
    });
    const ada = guestId(db, "Ada");
    db.update(guests)
      .set({
        email: null,
        emailSource: null,
        emailConsentAt: null,
        emailConsentVersion: null,
        emailAttestedByOsnProfileId: null,
      })
      .where(eq(guests.id, ada))
      .run();
    db.insert(emailSuppressions)
      .values({
        id: "sup_ada",
        weddingId: BOOTSTRAP_WEDDING_ID,
        emailHash: await hashGuestEmail(BOOTSTRAP_WEDDING_ID, "ada@example.test"),
        guestId: ada,
        reason: "guest_removed",
        createdAt: new Date(),
      })
      .run();
    await revert(app, unrelated);
    expect(record(db, "Ada")?.email).toBeNull();
    expect(record(db, "Bo")?.email).toBeNull();
  });

  it("leaves addresses alone when the before-image has no Guest Email column", async () => {
    const { db, r2, app } = buildApp();
    await seeded(app, "ada@example.test");
    const later = await change(app, {
      guestsCsv: guestsCsv("ada@example.test", "bo@example.test"),
    });
    const [row] = db.select().from(imports).where(eq(imports.id, later)).all();
    const key = row!.beforeGuestsR2Key!;
    const csv = await (await r2.get(key))!.text();
    const lines = csv.split("\n").filter((l) => l.length > 0);
    const header = lines[0]!.split(",");
    const drop = new Set(
      header.flatMap((h, i) => (h.replaceAll('"', "").startsWith("Guest Email") ? [i] : [])),
    );
    expect(drop.size).toBeGreaterThan(0);
    const stripped = lines
      .map((l) =>
        l
          .split(",")
          .filter((_, i) => !drop.has(i))
          .join(","),
      )
      .join("\n");
    await r2.put(key, stripped);
    await revert(app, later);
    expect(record(db, "Ada")?.email).toBe("ada@example.test");
    expect(record(db, "Bo")?.email).toBe("bo@example.test");
  });

  it("restores a deleted event even when the before-image's consent record is unreadable", async () => {
    const { db, r2, app } = buildApp();
    await seeded(app, "ada@example.test");
    const reception = db.select().from(events).where(eq(events.name, "Reception")).all()[0]!;
    const head = ((await (await get(app, `${CHANGES}/head`)).json()) as { revision: string })
      .revision;
    const p = await preview(app, {
      scope: "events",
      removeManual: true,
      baseRevision: head,
      desiredState: {
        families: [],
        events: [
          {
            id: reception.id,
            name: reception.name,
            startAt: reception.startAt,
            endAt: reception.endAt,
            timezone: reception.timezone,
            location: null,
            address: null,
            dressCodeDescription: null,
            dressCodePalette: [],
            pinterestUrl: null,
            mapsUrl: null,
            sortOrder: 0,
          },
        ],
      },
    });
    expect((await apply(app, p.changeId)).status).toBe(200);
    expect(db.select().from(events).where(eq(events.name, "Mehndi")).all()).toHaveLength(0);

    const [row] = db.select().from(imports).where(eq(imports.id, p.changeId)).all();
    const key = row!.beforeGuestsR2Key!;
    const csv = await (await r2.get(key))!.text();
    expect(csv).toContain("organiser_attested");
    const tampered = csv.replace(/"\{[^\n]*\}"/, '"{not json"');
    expect(tampered).not.toBe(csv);
    await r2.put(key, tampered);
    await revert(app, p.changeId);
    expect(db.select().from(events).where(eq(events.name, "Mehndi")).all()).toHaveLength(1);
    expect(record(db, "Ada")?.email).toBe("ada@example.test");
  });

  it("touches no address when it replays an earlier upload", async () => {
    const { db, app } = buildApp();
    await seeded(app, "first@example.test");
    const later = await change(app, { guestsCsv: guestsCsv("second@example.test", "") });
    db.update(imports)
      .set({ beforeEventsR2Key: null, beforeGuestsR2Key: null })
      .where(eq(imports.id, later))
      .run();
    await revert(app, later);
    expect(record(db, "Ada")?.email).toBe("second@example.test");
  });
});

describe("GET /guests", () => {
  it("marks an address its wedding has suppressed as opted out", async () => {
    const { db, app } = buildApp();
    await seeded(app, "ada@example.test", "bo@example.test");
    db.insert(emailSuppressions)
      .values({
        id: "sup_bo",
        weddingId: BOOTSTRAP_WEDDING_ID,
        emailHash: await hashGuestEmail(BOOTSTRAP_WEDDING_ID, "bo@example.test"),
        guestId: null,
        reason: "guest_removed",
        createdAt: new Date(),
      })
      .run();
    db.insert(families)
      .values({
        id: "fam_host",
        weddingId: BOOTSTRAP_WEDDING_ID,
        publicId: "HOST-AAAA",
        familyName: "Wedding Host",
        kind: "host",
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .run();
    db.insert(guests)
      .values({
        id: "gst_host",
        familyId: "fam_host",
        firstName: "Hosty",
        lastName: "McHost",
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .run();
    const res = await get(app, `${BASE}/guests`);
    expect(res.status).toBe(200);
    const rows = (await res.json()) as {
      firstName: string;
      email: string | null;
      emailSource: string | null;
      emailOptedOut: boolean;
    }[];
    const byName = new Map(rows.map((r) => [r.firstName, r]));
    expect(byName.get("Ada")).toMatchObject({
      email: "ada@example.test",
      emailSource: "organiser_attested",
      emailOptedOut: false,
    });
    expect(byName.get("Bo")).toMatchObject({ email: "bo@example.test", emailOptedOut: true });
    expect(byName.has("Hosty")).toBe(false);
  });
});

describe("more of what a change must not do to an address", () => {
  it("refuses an editor draft whose address is not one, or is past the raw cap", async () => {
    const { db, app } = buildApp();
    await seeded(app, "");
    const head = ((await (await get(app, `${CHANGES}/head`)).json()) as { revision: string })
      .revision;
    for (const email of [
      "Bo <bo@example.test>",
      `${"b".repeat(1020)}@example.test`,
      `${" ".repeat(1010)}bo@example.test`,
    ]) {
      const res = await post(app, `${CHANGES}/preview`, {
        ...draft(db, { Bo: { email } }),
        baseRevision: head,
      });
      expect(res.status).toBe(400);
    }
    expect(record(db, "Bo")?.email).toBeNull();
    const atCap = await post(app, `${CHANGES}/preview`, {
      ...draft(db, { Bo: { email: `${" ".repeat(1009)}bo@example.test` } }),
      baseRevision: head,
    });
    expect(atCap.status).toBe(200);
  });

  it("applies an editor address change that names no expected address", async () => {
    const { db, app } = buildApp();
    await seeded(app, "ada@example.test");
    const p = await editorChange(app, db, { Ada: { email: "ada.new@example.test" } });
    expect(p.emailAttestations).toBe(1);
    expect(p.warnings).toEqual([]);
    expect((await apply(app, p.changeId, ATTESTED)).status).toBe(200);
    expect(record(db, "Ada")?.email).toBe("ada.new@example.test");
  });

  it("clears an address the editor sends as spaces, with no attestation", async () => {
    const { db, app } = buildApp();
    await seeded(app, "ada@example.test");
    const p = await editorChange(app, db, {
      Ada: { email: "   ", emailExpected: "ada@example.test" },
    });
    expect(p.emailAttestations).toBe(0);
    expect((await apply(app, p.changeId)).status).toBe(200);
    expect(record(db, "Ada")?.email).toBeNull();
  });

  it("refuses, in the apply service itself, an address set with no attestation", async () => {
    const { db, app } = buildApp();
    await seeded(app, "");
    const run = <A, E>(effect: Effect.Effect<A, E, DbService>) =>
      Effect.runPromise(effect.pipe(Effect.provideService(DbService, db)));
    const ada = db.select().from(guests).where(eq(guests.firstName, "Ada")).all()[0]!;
    const plan = await run(
      diffAgainstDb(
        [],
        [
          {
            id: ada.familyId,
            familyName: "Testfamily",
            guests: [
              {
                id: ada.id,
                firstName: "Ada",
                lastName: "Testfamily",
                nickname: null,
                eventNames: ["Mehndi", "Reception"],
                email: "ada@example.test",
              },
            ],
          },
        ],
        BOOTSTRAP_WEDDING_ID,
        { scope: "guests", matchByName: false, removeManual: false, emails: "upload" },
      ),
    );
    expect(plan.emailWrites).toHaveLength(1);
    const failure = await run(
      Effect.flip(applyImport("imp_unattested", plan, BOOTSTRAP_WEDDING_ID)),
    );
    expect(failure._tag).toBe("ImportError");
    expect(record(db, "Ada")?.email).toBeNull();
  });

  it.each([["not-an-address"], ["ada.@example.test"]])(
    "says where the bad Guest Email cell is: %s",
    async (cell) => {
      const { app } = buildApp();
      const res = await post(app, `${CHANGES}/preview`, {
        eventsCsv: EVENTS_CSV,
        guestsCsv: guestsCsv(cell, ""),
      });
      expect(res.status).toBe(422);
      expect(await res.json()).toMatchObject({
        reason: "Guest Email is not a valid email address",
        row: 2,
        column: 5,
      });
    },
  );

  it("warns, before the attestation, that an address being added was withdrawn", async () => {
    const { db, app } = buildApp();
    await seeded(app, "");
    db.insert(emailSuppressions)
      .values({
        id: "sup_bo",
        weddingId: BOOTSTRAP_WEDDING_ID,
        emailHash: await hashGuestEmail(BOOTSTRAP_WEDDING_ID, "bo@example.test"),
        guestId: null,
        reason: "guest_removed",
        createdAt: new Date(),
      })
      .run();
    const p = await preview(app, { guestsCsv: guestsCsv("", "bo@example.test") });
    expect(p.warnings.join(" ")).toContain("removed or replaced by the guest");
    expect(p.warnings.join(" ")).not.toContain("bo@example.test");
    expect((await apply(app, p.changeId, ATTESTED)).status).toBe(200);
  });

  it("does not clear an address a guest made their own between the diff and the commit", async () => {
    const { db, app } = buildApp();
    await seeded(app, "ada@example.test");
    const run = <A, E>(effect: Effect.Effect<A, E, DbService>) =>
      Effect.runPromise(effect.pipe(Effect.provideService(DbService, db)));
    const ada = db.select().from(guests).where(eq(guests.firstName, "Ada")).all()[0]!;
    const plan = await run(
      diffAgainstDb(
        [],
        [
          {
            id: ada.familyId,
            familyName: "Testfamily",
            guests: [
              {
                id: ada.id,
                firstName: "Ada",
                lastName: "Testfamily",
                nickname: null,
                eventNames: ["Mehndi", "Reception"],
                email: null,
                emailExpected: "ada@example.test",
              },
            ],
          },
        ],
        BOOTSTRAP_WEDDING_ID,
        { scope: "guests", matchByName: false, removeManual: false, emails: "editor" },
      ),
    );
    expect(plan.emailWrites).toHaveLength(1);
    guestGave(db, "Ada", "ada@example.test");
    await run(applyImport("imp_same_address", plan, BOOTSTRAP_WEDDING_ID));
    expect(record(db, "Ada")).toMatchObject({ email: "ada@example.test", source: "guest" });
  });

  it("keeps an opt-out when its guest is deleted", async () => {
    const { db, app } = buildApp();
    await seeded(app, "", "bo@example.test");
    const bo = guestId(db, "Bo");
    db.insert(emailSuppressions)
      .values({
        id: "sup_bo_seat",
        weddingId: BOOTSTRAP_WEDDING_ID,
        emailHash: await hashGuestEmail(BOOTSTRAP_WEDDING_ID, "bo@example.test"),
        guestId: bo,
        reason: "guest_removed",
        createdAt: new Date(),
      })
      .run();
    await change(app, {
      guestsCsv: [
        "Family ID,Family Name,Guest First Name,Guest Last Name,Guest Email,Mehndi,Reception",
        "1,Testfamily,Ada,Testfamily,,yes,yes",
      ].join("\n"),
      removeManual: true,
    });
    expect(db.select().from(guests).where(eq(guests.firstName, "Bo")).all()).toHaveLength(0);
    expect(db.select({ guestId: emailSuppressions.guestId }).from(emailSuppressions).all()).toEqual(
      [{ guestId: null }],
    );

    await change(app, { guestsCsv: guestsCsv("", "bo@example.test") });
    const rows = (await (await get(app, `${BASE}/guests`)).json()) as {
      firstName: string;
      emailOptedOut: boolean;
    }[];
    expect(rows.find((r) => r.firstName === "Bo")?.emailOptedOut).toBe(true);
  });

  it("counts a refused attestation and the organiser's changes", async () => {
    const { app } = buildApp();
    const refused = () =>
      counterValue(CIRE_METRICS.guestEmailBlocked, { reason: "attestation_required" });
    const set = () =>
      counterValue(CIRE_METRICS.guestEmailChanged, { by: "organiser", action: "set" });
    const cleared = () =>
      counterValue(CIRE_METRICS.guestEmailChanged, { by: "organiser", action: "cleared" });
    const before = { refused: await refused(), set: await set(), cleared: await cleared() };
    const p = await preview(app, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: guestsCsv("ada@example.test", ""),
    });
    expect((await apply(app, p.changeId)).status).toBe(422);
    expect((await apply(app, p.changeId, ATTESTED)).status).toBe(200);
    expect(await refused()).toBe(before.refused + 1);
    expect(await set()).toBe(before.set + 1);
    expect(await cleared()).toBe(before.cleared);
    await change(app, { guestsCsv: guestsCsv("", "") });
    expect(await set()).toBe(before.set + 1);
    expect(await cleared()).toBe(before.cleared + 1);
  });
});

describe("more of what a revert restores", () => {
  it("restores a guest's own address an editor removed, as the guest's", async () => {
    const { db, app } = buildApp();
    await seeded(app, "");
    guestGave(db, "Ada", "ada.own@example.test");
    const original = record(db, "Ada");
    const p = await editorChange(app, db, {
      Ada: { email: null, emailExpected: "ada.own@example.test" },
    });
    expect((await apply(app, p.changeId)).status).toBe(200);
    expect(record(db, "Ada")?.email).toBeNull();
    await revert(app, p.changeId);
    expect(record(db, "Ada")).toEqual(original);
  });

  it("restores an address a two-sheet change cleared", async () => {
    const { db, app } = buildApp();
    await seeded(app, "ada@example.test");
    const original = record(db, "Ada");
    const cleared = await change(app, { eventsCsv: EVENTS_CSV, guestsCsv: guestsCsv("", "") });
    expect(record(db, "Ada")?.email).toBeNull();
    await revert(app, cleared);
    expect(record(db, "Ada")).toEqual(original);
  });

  for (const [what, cell] of [
    ["is not JSON", '"{not json"'],
    [
      "names no known source",
      '"{""source"":""admin"",""consentAt"":0,""version"":""v"",""attestedBy"":null}"',
    ],
  ] as const) {
    it(`leaves an address cleared when the before-image's record ${what}`, async () => {
      const { db, r2, app } = buildApp();
      await seeded(app, "ada@example.test");
      const cleared = await change(app, { guestsCsv: guestsCsv("", "") });
      const [row] = db.select().from(imports).where(eq(imports.id, cleared)).all();
      const key = row!.beforeGuestsR2Key!;
      const csv = await (await r2.get(key))!.text();
      const tampered = csv.replace(/"\{[^\n]*\}"/, cell);
      expect(tampered).not.toBe(csv);
      await r2.put(key, tampered);
      await revert(app, cleared);
      expect(record(db, "Ada")?.email).toBeNull();
    });
  }

  it("leaves the live address when the before-image's cell is not an address", async () => {
    const { db, r2, app } = buildApp();
    await seeded(app, "");
    const added = await change(app, { guestsCsv: guestsCsv("ada@example.test", "") });
    const [row] = db.select().from(imports).where(eq(imports.id, added)).all();
    const key = row!.beforeGuestsR2Key!;
    const csv = await (await r2.get(key))!.text();
    const lines = csv.split("\r\n");
    const header = lines[0]!.split(",");
    const at = header.indexOf("Guest Email");
    const tampered = lines
      .map((line, i) => {
        if (i === 0 || !line.includes("Testfamily")) return line;
        const cells = line.split(",");
        cells[at] = "not-an-address";
        return cells.join(",");
      })
      .join("\r\n");
    expect(tampered).not.toBe(csv);
    await r2.put(key, tampered);
    await revert(app, added);
    expect(record(db, "Ada")?.email).toBe("ada@example.test");
  });

  it("does not restore the attester of an organiser who no longer holds a seat", async () => {
    const { db, app } = buildApp();
    await seeded(app, "");
    db.insert(weddingHosts)
      .values({
        id: "whost_email_editor",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: "usr_email_editor",
        addedByOsnProfileId: OWNER,
        role: "editor",
        createdAt: new Date(),
      })
      .run();
    const editorBearer = await auth.sign("usr_email_editor");
    const asEditor = (path: string, body: object) =>
      appRequest(app, path, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${editorBearer}` },
        body: JSON.stringify(body),
      });
    const pr = (await (
      await asEditor(`${CHANGES}/preview`, { guestsCsv: guestsCsv("ada@example.test", "") })
    ).json()) as Preview;
    expect(
      (await asEditor(`${CHANGES}/apply`, { changeId: pr.changeId, ...ATTESTED })).status,
    ).toBe(200);
    expect(record(db, "Ada")?.attestedBy).toBe("usr_email_editor");
    const cleared = await change(app, { guestsCsv: guestsCsv("", "") });
    db.delete(weddingHosts).where(eq(weddingHosts.id, "whost_email_editor")).run();
    await revert(app, cleared);
    expect(record(db, "Ada")).toMatchObject({
      email: "ada@example.test",
      source: "organiser_attested",
      attestedBy: null,
    });
  });
});

async function guestSession(app: App, db: TestDb, firstName: string) {
  const [row] = db
    .select({ id: guests.id, publicId: families.publicId })
    .from(guests)
    .innerJoin(families, eq(families.id, guests.familyId))
    .where(eq(guests.firstName, firstName))
    .all();
  if (!row) throw new Error(`no guest named ${firstName}`);
  const claimed = await appRequest(app, "/api/claim", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ publicId: row.publicId }),
  });
  expect(claimed.status).toBe(200);
  const cookie = `cire_session=${parseSessionToken(claimed.headers.get("Set-Cookie"))}`;
  const guestCall = (method: string, path: string, body: object) =>
    appRequest(app, path, {
      method,
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify(body),
    });
  expect((await guestCall("POST", "/api/claim/member", { guestId: row.id })).status).toBe(200);
  return {
    give: (email: string) =>
      guestCall("PUT", "/api/claim/member/email", {
        memberGuestId: row.id,
        email,
        consentVersion: GUEST_EMAIL_CONSENT.version,
      }),
    remove: () => guestCall("DELETE", "/api/claim/member/email", { memberGuestId: row.id }),
  };
}

describe("apply attests only the addresses the preview showed", () => {
  it("refuses an address a guest withdrew after the preview, writing and checkpointing nothing", async () => {
    const { db, app } = buildApp();
    await seeded(app, "ada@example.test");
    const body = { guestsCsv: guestsCsv("ada@example.test", "bo@example.test") };
    const p = await preview(app, body);
    expect(p.emailAttestations).toBe(1);
    expect((await (await guestSession(app, db, "Ada")).remove()).status).toBe(200);

    const blocked = () =>
      counterValue(CIRE_METRICS.guestEmailBlocked, { reason: "attestation_stale" });
    const before = await blocked();
    let res: Response | undefined;
    const logs = await captureLogs(async () => {
      res = await apply(app, p.changeId, ATTESTED);
    });
    expect(res?.status).toBe(409);
    expect(await jsonBody(res!)).toEqual({ error: "State changed — re-preview" });
    expect(await blocked()).toBe(before + 1);
    expect(logs).not.toContain("example.test");
    expect(record(db, "Ada")?.email).toBeNull();
    expect(record(db, "Bo")?.email).toBeNull();
    const [row] = db.select().from(imports).where(eq(imports.id, p.changeId)).all();
    expect(row?.status).toBe("preview");
    expect(row?.beforeGuestsR2Key).toBeNull();

    const again = await preview(app, body);
    expect(again.emailAttestations).toBe(2);
    expect(again.warnings.join(" ")).toContain("removed or replaced by the guest");
  });

  it("applies when a guest's change elsewhere leaves the attested addresses as they were", async () => {
    const { db, app } = buildApp();
    await seeded(app, "ada@example.test");
    const p = await preview(app, { guestsCsv: guestsCsv("", "bo@example.test") });
    expect(p.emailAttestations).toBe(1);
    expect((await (await guestSession(app, db, "Ada")).remove()).status).toBe(200);

    expect((await apply(app, p.changeId, ATTESTED)).status).toBe(200);
    expect(record(db, "Ada")?.email).toBeNull();
    expect(record(db, "Bo")).toMatchObject({
      email: "bo@example.test",
      source: "organiser_attested",
      attestedBy: OWNER,
    });
  });

  it("refuses a change whose stored summary holds no record of the attested addresses", async () => {
    const { db, app } = buildApp();
    await seeded(app, "");
    const p = await preview(app, { guestsCsv: guestsCsv("", "bo@example.test") });
    db.update(imports)
      .set({ summary: sql`json_remove(${imports.summary}, '$.emailAttestationDigest')` })
      .where(eq(imports.id, p.changeId))
      .run();

    const res = await apply(app, p.changeId, ATTESTED);
    expect(res.status).toBe(409);
    expect(await jsonBody(res)).toEqual({ error: "State changed — re-preview" });
    expect(record(db, "Bo")?.email).toBeNull();
  });

  it("refuses an address another guest withdrew after the preview", async () => {
    const { db, app } = buildApp();
    await seeded(app, "shared@example.test");
    const p = await preview(app, { guestsCsv: guestsCsv("", "shared@example.test") });
    expect(p.emailAttestations).toBe(1);
    expect(p.warnings.join(" ")).not.toContain("removed or replaced by the guest");
    expect((await (await guestSession(app, db, "Ada")).remove()).status).toBe(200);

    const res = await apply(app, p.changeId, ATTESTED);
    expect(res.status).toBe(409);
    expect(await jsonBody(res)).toEqual({ error: "State changed — re-preview" });
    expect(record(db, "Bo")?.email).toBeNull();
    const [row] = db.select().from(imports).where(eq(imports.id, p.changeId)).all();
    expect(row?.beforeGuestsR2Key).toBeNull();
  });

  it("lets the hosts add an address another seat typed and removed", async () => {
    const { db, app } = buildApp();
    await seeded(app, "");
    const sheet = { guestsCsv: guestsCsv("", "bo@example.test") };
    const p = await preview(app, sheet);
    expect(p.emailAttestations).toBe(1);
    const ada = await guestSession(app, db, "Ada");
    expect((await ada.give("bo@example.test")).status).toBe(200);
    expect((await ada.remove()).status).toBe(200);

    const again = await preview(app, sheet);
    expect(again.emailAttestations).toBe(1);
    expect(again.warnings.join(" ")).not.toContain("removed or replaced by the guest");
    expect((await apply(app, p.changeId, ATTESTED)).status).toBe(200);
    expect(record(db, "Bo")).toMatchObject({
      email: "bo@example.test",
      source: "organiser_attested",
      attestedBy: OWNER,
    });
    const res = await get(app, `${BASE}/guests`);
    expect(res.status).toBe(200);
    const rows = (await res.json()) as { firstName: string; emailOptedOut: boolean }[];
    expect(rows.find((r) => r.firstName === "Bo")?.emailOptedOut).toBe(false);
  });

  it("applies a change that sets no address on the organiser's word, whatever its summary holds", async () => {
    const { db, app } = buildApp();
    await seeded(app, "ada@example.test");
    const p = await preview(app, { guestsCsv: guestsCsv("", "") });
    expect(p.emailAttestations).toBe(0);
    db.update(imports)
      .set({ summary: sql`json_remove(${imports.summary}, '$.emailAttestationDigest')` })
      .where(eq(imports.id, p.changeId))
      .run();

    expect((await apply(app, p.changeId)).status).toBe(200);
    expect(record(db, "Ada")?.email).toBeNull();
  });

  it("keeps no address and no address hash in the change's summary", async () => {
    const { db, app } = buildApp();
    await seeded(app, "");
    const p = await preview(app, { guestsCsv: guestsCsv("", "bo@example.test") });
    const [row] = db.select().from(imports).where(eq(imports.id, p.changeId)).all();
    expect(row?.summary).toContain("emailAttestationDigest");
    expect(row?.summary).not.toContain("bo@example.test");
    expect(row?.summary).not.toContain(
      await hashGuestEmail(BOOTSTRAP_WEDDING_ID, "bo@example.test"),
    );
  });
});

describe("an address a guest corrected away", () => {
  it("is warned about when a later sheet puts it back", async () => {
    const { db, app } = buildApp();
    await seeded(app, "ada@example.test");
    const ada = await guestSession(app, db, "Ada");
    expect((await ada.give("ada.real@example.test")).status).toBe(200);
    expect((await ada.remove()).status).toBe(200);

    const p = await preview(app, { guestsCsv: guestsCsv("ada@example.test", "") });
    expect(p.emailAttestations).toBe(1);
    expect(p.warnings.join(" ")).toContain("removed or replaced by the guest");
    expect(p.warnings.join(" ")).not.toContain("ada@example.test");
  });

  it("is not restored by a revert", async () => {
    const { db, app } = buildApp();
    await seeded(app, "ada@example.test");
    const unrelated = await change(app, {
      guestsCsv: guestsCsv("ada@example.test", "bo@example.test"),
    });
    const ada = await guestSession(app, db, "Ada");
    expect((await ada.give("ada.real@example.test")).status).toBe(200);
    expect((await ada.remove()).status).toBe(200);

    await revert(app, unrelated);
    expect(record(db, "Ada")?.email).toBeNull();
    expect(record(db, "Bo")?.email).toBeNull();
  });
});

describe("an address the guest typed and removed", () => {
  const OWN = "ada.own@example.test";

  async function adaTypesAndRemoves(app: App, db: TestDb) {
    const ada = await guestSession(app, db, "Ada");
    expect((await ada.give(OWN)).status).toBe(200);
    expect((await ada.remove()).status).toBe(200);
  }

  async function optedOut(app: App, firstName: string) {
    const res = await get(app, `${BASE}/guests`);
    expect(res.status).toBe(200);
    const rows = (await res.json()) as { firstName: string; emailOptedOut: boolean }[];
    return rows.find((r) => r.firstName === firstName)?.emailOptedOut;
  }

  it("warns when the hosts add back, on the same seat, an address the guest typed and removed", async () => {
    const { db, app } = buildApp();
    await seeded(app, "");
    await adaTypesAndRemoves(app, db);

    const p = await preview(app, { guestsCsv: guestsCsv(OWN, "") });
    expect(p.emailAttestations).toBe(1);
    expect(p.warnings.join(" ")).toContain("removed or replaced by the guest");
    expect(p.warnings.join(" ")).not.toContain(OWN);
  });

  it("applies the hosts' re-add on the same seat once the warning is shown, and marks it opted out", async () => {
    const { db, app } = buildApp();
    await seeded(app, "");
    await adaTypesAndRemoves(app, db);

    const p = await preview(app, { guestsCsv: guestsCsv(OWN, "") });
    expect(p.warnings.join(" ")).toContain("removed or replaced by the guest");
    expect((await apply(app, p.changeId, ATTESTED)).status).toBe(200);
    expect(record(db, "Ada")).toMatchObject({
      email: OWN,
      source: "organiser_attested",
      attestedBy: OWNER,
    });
    expect(await optedOut(app, "Ada")).toBe(true);
  });

  it("refuses a re-add on the same seat when the guest withdrew it after the preview", async () => {
    const { db, app } = buildApp();
    await seeded(app, "");
    const sheet = { guestsCsv: guestsCsv(OWN, "") };
    const p = await preview(app, sheet);
    expect(p.emailAttestations).toBe(1);
    expect(p.warnings.join(" ")).not.toContain("removed or replaced by the guest");
    await adaTypesAndRemoves(app, db);

    const res = await apply(app, p.changeId, ATTESTED);
    expect(res.status).toBe(409);
    expect(await jsonBody(res)).toEqual({ error: "State changed — re-preview" });
    expect(record(db, "Ada")?.email).toBeNull();
    const again = await preview(app, sheet);
    expect(again.warnings.join(" ")).toContain("removed or replaced by the guest");
    expect((await apply(app, again.changeId, ATTESTED)).status).toBe(200);
  });

  it("does not restore by a revert an address the guest typed and removed", async () => {
    const { db, app } = buildApp();
    await seeded(app, "");
    const ada = await guestSession(app, db, "Ada");
    expect((await ada.give(OWN)).status).toBe(200);
    const unrelated = await change(app, { guestsCsv: guestsCsv("", "bo@example.test") });
    expect((await ada.remove()).status).toBe(200);

    await revert(app, unrelated);
    expect(record(db, "Ada")?.email).toBeNull();
    expect(record(db, "Bo")?.email).toBeNull();
  });
});

describe("an address swapped around a host's removal of the seat's account", () => {
  const FIRST = "ada@example.test";
  const OTHER = "other@example.test";
  const UUID = /[0-9a-f]{8}-[0-9a-f-]{27}/g;

  type Swap = (app: App, db: TestDb, email: string) => Promise<unknown>;
  const ways: readonly [string, Swap][] = [
    [
      "the hosts' editor",
      async (app, db, email) => {
        const { changeId } = await editorChange(app, db, { Ada: { email } });
        expect((await apply(app, changeId, ATTESTED)).status).toBe(200);
      },
    ],
    ["a sheet", (app, _, email) => change(app, { guestsCsv: guestsCsv(email, "") })],
    [
      "the guest's own save",
      async (app, db, email) => {
        const { publicId } = db
          .select({ publicId: families.publicId })
          .from(families)
          .innerJoin(guests, eq(guests.familyId, families.id))
          .where(eq(guests.firstName, "Ada"))
          .get()!;
        const asGuest = (method: string, path: string, body: object, cookie = "") =>
          appRequest(app, path, {
            method,
            headers: { "Content-Type": "application/json", Cookie: cookie },
            body: JSON.stringify(body),
          });
        const claimed = await asGuest("POST", "/api/claim", { publicId });
        const cookie = `cire_session=${parseSessionToken(claimed.headers.get("Set-Cookie"))}`;
        const memberGuestId = guestId(db, "Ada");
        const chosen = await asGuest(
          "POST",
          "/api/claim/member",
          { guestId: memberGuestId },
          cookie,
        );
        const saved = await asGuest(
          "PUT",
          "/api/claim/member/email",
          { memberGuestId, email, consentVersion: GUEST_EMAIL_CONSENT.version },
          cookie,
        );
        expect([claimed.status, chosen.status, saved.status]).toEqual([200, 200, 200]);
      },
    ],
  ];

  it.each(ways)(
    "by %s: asks the first address to confirm afresh, stopped or not",
    async (_, swap) => {
      const seen = [];
      for (const mailStoppedAt of [new Date("2026-12-01T00:00:00Z"), null]) {
        const { db, app } = buildApp();
        await seeded(app, FIRST);
        const ada = guestId(db, "Ada");
        const { familyId } = db.select().from(guests).where(eq(guests.id, ada)).get()!;
        db.insert(emailConfirmations)
          .values({
            weddingId: BOOTSTRAP_WEDDING_ID,
            emailHash: await hashGuestEmail(BOOTSTRAP_WEDDING_ID, FIRST),
            confirmedAt: new Date("2026-11-01T00:00:00Z"),
          })
          .run();
        insertGuestAccountLink(db, {
          guestId: ada,
          osnAccountId: "acc_ada",
          osnProfileId: "usr_ada",
          accountEmail: "account@example.test",
          mailStoppedAt,
        });

        await swap(app, db, OTHER);
        expect(record(db, "Ada")?.email).toBe(OTHER);
        const removed = await appRequest(app, `${BASE}/guests/${ada}/account-link`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${bearer}` },
        });
        await swap(app, db, FIRST);
        expect(record(db, "Ada")?.email).toBe(FIRST);

        const { mailed, result } = await sendSaveTheDate(db, familyId);
        expect(mailed).toEqual([{ to: FIRST, asks: true }]);
        const roster = await (await get(app, `${BASE}/guests`)).text();
        expect(roster).toContain(FIRST);
        seen.push({
          removed: { status: removed.status, body: (await removed.text()).replaceAll(UUID, "id") },
          outcomes: result.outcomes.map(({ kind, result: r, reason }) => ({ kind, r, reason })),
          roster: roster
            .replaceAll(UUID, "id")
            .replaceAll(/"publicId":"[^"]*"|"firstOpenedAt":\d+/g, ""),
        });
      }
      expect(seen[0]!.removed).toEqual({ status: 200, body: '{"linked":false,"guestId":"id"}' });
      expect(seen[0]).toEqual(seen[1]!);
    },
  );
});

describe("a guest deleted and added again at an address they had", () => {
  const FIRST = "ada@example.test";
  const OTHER = "other@example.test";
  const CONFIRMED_AT = new Date("2026-11-01T00:00:00Z");
  const STOPPED_AT = new Date("2026-12-01T00:00:00Z");

  const namedIn = (sheet: string, from: string, to: string) =>
    sheet.replace(`,${from},`, `,${to},`);
  const adaOnly = (db: TestDb, guestList: object[]) => {
    const state = draft(db) as { desiredState: { families: { guests: object[] }[] } };
    const home = state.desiredState.families.find((f) =>
      (f.guests as { firstName: string }[]).some((g) => g.firstName === "Ada"),
    )!;
    home.guests = guestList;
    return state;
  };
  const boIn = (state: ReturnType<typeof adaOnly>) =>
    state.desiredState.families
      .flatMap((f) => f.guests as { firstName: string; email?: string | null }[])
      .find((g) => g.firstName === "Bo")!;
  const edit = async (app: App, body: object, extra: object = {}): Promise<string> => {
    const { revision } = (await (await get(app, `${CHANGES}/head`)).json()) as { revision: string };
    return change(app, { ...body, baseRevision: revision }, extra);
  };
  const deleteEveryone = async (app: App, db: TestDb): Promise<string> => {
    const state = draft(db) as { desiredState: { families: object[] } };
    const households = state.desiredState.families.length;
    state.desiredState.families = [];
    const changeId = await edit(app, state, { confirmClears: { events: 0, households } });
    expect(db.select().from(guests).all()).toEqual([]);
    return changeId;
  };
  const ada = {
    firstName: "Ada",
    lastName: "Testfamily",
    nickname: null,
    eventNames: ["Mehndi", "Reception"],
  };

  type DeleteAndAddAgain = (app: App, db: TestDb) => Promise<unknown>;
  const ways: readonly [string, DeleteAndAddAgain][] = [
    [
      "a sheet that corrects her name",
      (app) => change(app, { guestsCsv: namedIn(guestsCsv(FIRST, ""), "Ada", "Adah") }),
    ],
    [
      "the editor, one change after another",
      async (app, db) => {
        const without = adaOnly(db, []);
        const added = adaOnly(db, [{ ...ada, email: FIRST }]);
        await edit(app, without);
        await edit(app, added);
      },
    ],
    [
      "a delete undone by a revert",
      async (app, db) => revert(app, await edit(app, adaOnly(db, []))),
    ],
    [
      "sheets that drop her household and bring it back",
      async (app) => {
        const all = guestsCsv(FIRST, "").split("\n");
        await change(app, { guestsCsv: [all[0], all[2]].join("\n") });
        await change(app, { guestsCsv: all.join("\n") });
      },
    ],
  ];

  const linkTo = (db: TestDb, seatId: string, mailStoppedAt: Date | null) =>
    insertGuestAccountLink(db, {
      guestId: seatId,
      osnAccountId: "acc_ada",
      osnProfileId: "usr_ada",
      accountEmail: "account@example.test",
      mailStoppedAt,
    });

  const confirmed = async (db: TestDb, email: string, weddingId = BOOTSTRAP_WEDDING_ID) => {
    const row = {
      weddingId,
      emailHash: await hashGuestEmail(weddingId, email),
      confirmedAt: CONFIRMED_AT,
    };
    db.insert(emailConfirmations).values(row).run();
    return row;
  };

  const unsubscribe = async (db: TestDb, seatId: string) =>
    Effect.runPromise(
      guestCommsService
        .unsubscribe({
          weddingId: BOOTSTRAP_WEDDING_ID,
          guestId: seatId,
          to: { address: await hashGuestEmail(BOOTSTRAP_WEDDING_ID, FIRST) },
        })
        .pipe(Effect.provideService(DbService, db)),
    );

  const takeAccountOff = async (app: App, seatId: string) => {
    const removed = await appRequest(app, `${BASE}/guests/${seatId}/account-link`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${bearer}` },
    });
    expect(removed.status).toBe(200);
  };

  async function arranged(link: "stopped" | "not stopped" | "none" = "stopped", email = FIRST) {
    const { db, app } = buildApp();
    await seeded(app, email);
    const before = guestId(db, "Ada");
    await confirmed(db, FIRST);
    if (link !== "none") linkTo(db, before, link === "stopped" ? STOPPED_AT : null);
    return { db, app, before };
  }

  const addedAgain = (db: TestDb, before: string) => {
    const row = db
      .select({ id: guests.id, familyId: guests.familyId, email: guests.email })
      .from(guests)
      .where(like(guests.firstName, "Ada%"))
      .get()!;
    expect(row.id).not.toBe(before);
    expect(row.email).toBe(FIRST);
    return row;
  };

  const UNSTABLE =
    /[0-9a-f]{8}-[0-9a-f-]{27}|"publicId":"[^"]*"|"revision":"[^"]*"|\d{4}-\d\d-\d\dT[\d:.]+Z/g;
  const told = async (app: App, path: string) =>
    (await (await get(app, path)).text()).replaceAll(UNSTABLE, "~");

  it.each(ways)(
    "by %s: asks the address to confirm, and the hosts see the same with the link stopped or not",
    async (_, way) => {
      const seen = [];
      for (const link of ["stopped", "not stopped"] as const) {
        const { db, app, before } = await arranged(link);
        await way(app, db);
        const { familyId } = addedAgain(db, before);
        const guestList = await told(app, `${BASE}/guests`);
        const { mailed, result } = await sendSaveTheDate(db, familyId);
        expect(mailed).toEqual([{ to: FIRST, asks: true }]);
        seen.push({
          guestList,
          after: await told(app, `${BASE}/guests`),
          outcomes: result.outcomes.map(({ kind, result: r, reason }) => ({ kind, r, reason })),
          noAddress: result.noAddress,
        });
      }
      expect(seen[0]!.guestList).toContain(FIRST);
      expect(seen[0]).toEqual(seen[1]!);
    },
  );

  it.each(ways)("by %s: mails an address with no account link as before", async (_, way) => {
    const { db, app, before } = await arranged("none");
    await way(app, db);
    const { mailed } = await sendSaveTheDate(db, addedAgain(db, before).familyId);
    expect(mailed).toEqual([{ to: FIRST, asks: false }]);
  });

  it.each(ways)("by %s: mails no guest who unsubscribed with no account link", async (_, way) => {
    const { db, app, before } = await arranged("none");
    await unsubscribe(db, before);
    await way(app, db);
    const again = db.select().from(guests).where(like(guests.firstName, "Ada%")).get()!;
    expect(again.id).not.toBe(before);
    db.update(guests)
      .set({ email: FIRST, emailHash: await hashGuestEmail(BOOTSTRAP_WEDDING_ID, FIRST) })
      .where(eq(guests.id, again.id))
      .run();
    expect(db.select().from(emailConfirmations).all()).toHaveLength(1);
    expect((await sendSaveTheDate(db, again.familyId)).mailed).toEqual([]);
  });

  it("asks nobody again when every guest is deleted with no account link and a revert brings them back", async () => {
    const { db, app } = await arranged("none");
    await change(app, { guestsCsv: guestsCsv(FIRST, OTHER) });
    await confirmed(db, OTHER);
    await revert(app, await deleteEveryone(app, db));
    const mailed = [];
    for (const { id } of db.select({ id: families.id }).from(families).all())
      mailed.push(...(await sendSaveTheDate(db, id)).mailed);
    expect(mailed).toHaveLength(2);
    for (const to of [FIRST, OTHER]) expect(mailed).toContainEqual({ to, asks: false });
  });

  it("asks nobody again for another guest's account link", async () => {
    const { db, app, before } = await arranged("none");
    linkTo(db, guestId(db, "Bo"), STOPPED_AT);
    await ways[1]![1](app, db);
    const { mailed } = await sendSaveTheDate(db, addedAgain(db, before).familyId);
    expect(mailed).toEqual([{ to: FIRST, asks: false }]);
  });

  it.each(ways)(
    "by %s: asks again when the hosts took the account off the seat first",
    async (_, way) => {
      const { db, app, before } = await arranged();
      await takeAccountOff(app, before);
      await way(app, db);
      const { mailed } = await sendSaveTheDate(db, addedAgain(db, before).familyId);
      expect(mailed).toEqual([{ to: FIRST, asks: true }]);
    },
  );

  const rename = ways[0]![1];

  it.each([
    [
      "the hosts' sheet",
      async (app: App) => void (await change(app, { guestsCsv: guestsCsv(OTHER, "") })),
    ],
    [
      "the hosts' editor",
      async (app: App, db: TestDb) => {
        const { changeId } = await editorChange(app, db, { Ada: { email: null } });
        expect((await apply(app, changeId)).status).toBe(200);
      },
    ],
    [
      "the guest",
      async (app: App, db: TestDb) => {
        guestGave(db, "Ada", FIRST);
        const session = await guestSession(app, db, "Ada");
        expect((await session.give(OTHER)).status).toBe(200);
      },
    ],
    [
      "the guest, who took it off",
      async (app: App, db: TestDb) => {
        guestGave(db, "Ada", FIRST);
        const session = await guestSession(app, db, "Ada");
        expect((await session.remove()).status).toBe(200);
      },
    ],
  ] as const)(
    "asks the first address again when %s had changed it before the delete",
    async (_, away) => {
      const { db, app, before } = await arranged();
      await away(app, db);
      await rename(app, db);
      const { mailed } = await sendSaveTheDate(db, addedAgain(db, before).familyId);
      expect(mailed).toEqual([{ to: FIRST, asks: true }]);
    },
  );

  describe.each([["a sheet"], ["a revert"]])("given back by %s", (by) => {
    it.each([
      ["stopped", STOPPED_AT, false],
      ["not stopped", null, false],
      ["taken off by the hosts", null, true],
    ])("asks an address she had before the account, now %s", async (_, stoppedAt, takenOff) => {
      const { db, app, before } = await arranged("none");
      const older = await change(app, { guestsCsv: guestsCsv(OTHER, "") });
      linkTo(db, before, stoppedAt);
      if (takenOff) await takeAccountOff(app, before);
      if (by === "a sheet") await rename(app, db);
      else {
        await edit(app, adaOnly(db, []));
        await revert(app, older);
      }
      const { mailed } = await sendSaveTheDate(db, addedAgain(db, before).familyId);
      expect(mailed).toEqual([{ to: FIRST, asks: true }]);
    });

    it("asks an address she swapped for another while Bo had it, once he has it no more", async () => {
      const { db, app, before } = await arranged();
      guestGave(db, "Ada", FIRST);
      const older = await change(app, { guestsCsv: guestsCsv(FIRST, FIRST) });
      expect((await (await guestSession(app, db, "Ada")).give(OTHER)).status).toBe(200);
      expect(db.select().from(emailConfirmations).all()).toHaveLength(1);
      if (by === "a sheet") await rename(app, db);
      else {
        const state = adaOnly(db, []);
        boIn(state).email = null;
        await edit(app, state);
        await revert(app, older);
      }
      expect(record(db, "Bo")?.email).toBeNull();
      const { mailed } = await sendSaveTheDate(db, addedAgain(db, before).familyId);
      expect(mailed).toEqual([{ to: FIRST, asks: true }]);
    });
  });

  it("asks an address she swapped for another while Bo had it, when he is deleted with her", async () => {
    const { db, app, before } = await arranged();
    guestGave(db, "Ada", FIRST);
    const older = await change(app, { guestsCsv: guestsCsv(FIRST, FIRST) });
    expect((await (await guestSession(app, db, "Ada")).give(OTHER)).status).toBe(200);
    await deleteEveryone(app, db);
    expect(db.select().from(emailConfirmations).all()).toEqual([]);
    await revert(app, older);
    const { mailed } = await sendSaveTheDate(db, addedAgain(db, before).familyId);
    expect(mailed).toEqual([{ to: FIRST, asks: true }]);
  });

  it("asks no guest who keeps their address again, in this wedding or another", async () => {
    const { db, app } = await arranged();
    await change(app, { guestsCsv: guestsCsv(FIRST, OTHER) });
    insertWedding(db, { id: "wed_other", slug: "other", displayName: "Other" });
    const kept = [await confirmed(db, OTHER), await confirmed(db, FIRST, "wed_other")];
    await edit(app, adaOnly(db, []));
    const left = db.select().from(emailConfirmations).all();
    expect(left).toHaveLength(2);
    for (const row of kept) expect(left).toContainEqual(row);
  });

  it("asks no one again when the hosts change an address and change it back, with no guest deleted", async () => {
    const { db, app, before } = await arranged("none");
    for (const email of [OTHER, FIRST]) await change(app, { guestsCsv: guestsCsv(email, "") });
    const { familyId } = db.select().from(guests).where(eq(guests.id, before)).get()!;
    expect((await sendSaveTheDate(db, familyId)).mailed).toEqual([{ to: FIRST, asks: false }]);
  });

  it("finds the confirmations to forget by index, reading no other wedding's guests", async () => {
    const { db, app } = await arranged();
    const statements = recordStatements(db);
    await edit(app, adaOnly(db, []));
    const forgets = statements.filter((s) => s.sql.startsWith('delete from "email_confirmations"'));
    expect(forgets.length).toBeGreaterThan(0);
    for (const { sql: text } of forgets) {
      const plan = db.$client.prepare<{ detail: string }, []>(`explain query plan ${text}`).all();
      const steps = plan.map((step) => step.detail).join("\n");
      expect(steps).not.toMatch(/SCAN (guests|families|email_confirmations)/);
      expect(steps).not.toContain("CORRELATED LIST");
    }
  });

  it("deletes one guest and changes another's address in one change", async () => {
    const { db, app } = await arranged("stopped");
    await change(app, { guestsCsv: guestsCsv(FIRST, FIRST) });
    const state = adaOnly(db, []);
    boIn(state).email = OTHER;
    await edit(app, state);
    const left = db.select({ name: guests.firstName, email: guests.email }).from(guests).all();
    expect(left).toEqual([{ name: "Bo", email: OTHER }]);
    expect(db.select().from(emailConfirmations).all()).toEqual([]);
  });

  it("asks another seat that shares the address once more", async () => {
    const { db, app } = await arranged();
    await change(app, { guestsCsv: guestsCsv(FIRST, FIRST) });
    const bo = db.select().from(guests).where(eq(guests.firstName, "Bo")).get()!;
    expect((await sendSaveTheDate(db, bo.familyId)).mailed).toEqual([{ to: FIRST, asks: false }]);

    await change(app, { guestsCsv: namedIn(guestsCsv(FIRST, FIRST), "Ada", "Adah") });
    db.delete(guestCommsLog).run();
    expect((await sendSaveTheDate(db, bo.familyId)).mailed).toEqual([{ to: FIRST, asks: true }]);
  });

  it("asks no seat that keeps the address again when the guest only changes their own", async () => {
    const { db, app } = await arranged();
    await change(app, { guestsCsv: guestsCsv(FIRST, FIRST) });
    guestGave(db, "Ada", FIRST);
    expect((await (await guestSession(app, db, "Ada")).give(OTHER)).status).toBe(200);
    const bo = db.select().from(guests).where(eq(guests.firstName, "Bo")).get()!;
    expect((await sendSaveTheDate(db, bo.familyId)).mailed).toEqual([{ to: FIRST, asks: false }]);
  });

  it("does not ask an address again because the guest with the account saved it once more", async () => {
    const { db, app, before } = await arranged("not stopped");
    guestGave(db, "Ada", FIRST);
    expect((await (await guestSession(app, db, "Ada")).give(FIRST)).status).toBe(200);
    db.delete(guestAccountLinks).run();
    const { familyId } = db.select().from(guests).where(eq(guests.id, before)).get()!;
    expect((await sendSaveTheDate(db, familyId)).mailed).toEqual([{ to: FIRST, asks: false }]);
  });

  it("keeps an unsubscribe at the address, made before the delete or after it", async () => {
    for (const when of ["before", "after"] as const) {
      const { db, app, before } = await arranged();
      const emailHash = await hashGuestEmail(BOOTSTRAP_WEDDING_ID, FIRST);
      if (when === "before") await unsubscribe(db, before);
      await rename(app, db);
      if (when === "after") await unsubscribe(db, before);
      expect(db.select().from(emailSuppressions).all()).toMatchObject([
        { emailHash, guestId: null, reason: "unsubscribed" },
      ]);
      db.insert(emailConfirmations)
        .values({ weddingId: BOOTSTRAP_WEDDING_ID, emailHash, confirmedAt: new Date() })
        .onConflictDoNothing()
        .run();
      const { mailed } = await sendSaveTheDate(db, addedAgain(db, before).familyId);
      expect(mailed).toEqual([]);
    }
  });
});

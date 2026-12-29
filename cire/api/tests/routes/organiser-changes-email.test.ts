import { describe, it, expect, beforeAll, setSystemTime, spyOn } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  emailConfirmationAsks,
  emailSuppressions,
  events,
  families,
  guestAccountLinks,
  guestCommsLog,
  guestEvents,
  guests,
  imports,
  weddingHosts,
} from "@cire/db";
import { GUEST_EMAIL_CONSENT, ORGANISER_EMAIL_ATTESTATION } from "@cire/guest-email";
import { memoryDeletionRecordStore } from "@shared/db-utils/deletion-records";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { eq, like, sql } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { parseSessionToken } from "../../src/lib/cookie";
import { CIRE_METRICS } from "../../src/metrics";
import { addressKey, hashGuestEmail, mailboxKey } from "../../src/services/email-suppression";
import { guestCommsService } from "../../src/services/guest-comms";
import { applyImport, diffAgainstDb } from "../../src/services/import";
import { createR2Stub } from "../../src/services/r2-imports";
import { appRequest, jsonBody } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { insertGuestAccountLink } from "../test-helpers/guest-account-link";
import { previewSaveTheDate, sendSaveTheDate } from "../test-helpers/guest-comms-send";
import { counterValue } from "../test-helpers/metrics-harness";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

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
      emailConsentAt: Temporal.Instant.fromEpochMilliseconds(1_700_000_000_000),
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
    expect(ada.consentAt).toBeInstanceOf(Temporal.Instant);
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
        createdAt: Temporal.Now.instant(),
        updatedAt: Temporal.Now.instant(),
      })
      .run();
    db.insert(guests)
      .values({
        id: "gst_ada",
        familyId: "fam_ada",
        firstName: "Ada",
        lastName: "Testfamily",
        createdAt: Temporal.Now.instant(),
        updatedAt: Temporal.Now.instant(),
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
    const set = () =>
      counterValue(CIRE_METRICS.guestEmailChanged, { by: "organiser", action: "set" });
    const counted = await set();
    await run(
      applyImport("imp_race", plan, BOOTSTRAP_WEDDING_ID, [], {
        emailStamp: { osnProfileId: OWNER, version: ORGANISER_EMAIL_ATTESTATION.version },
      }),
    );
    expect(record(db, "Ada")?.email).toBe("guest.own@example.test");
    expect(await set()).toBe(counted);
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
        emailHash: addressKey(await hashGuestEmail(BOOTSTRAP_WEDDING_ID, "ada@example.test")),
        guestId: ada,
        reason: "guest_removed",
        createdAt: Temporal.Now.instant(),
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
        emailHash: addressKey(await hashGuestEmail(BOOTSTRAP_WEDDING_ID, "bo@example.test")),
        guestId: null,
        reason: "guest_removed",
        createdAt: Temporal.Now.instant(),
      })
      .run();
    db.insert(families)
      .values({
        id: "fam_host",
        weddingId: BOOTSTRAP_WEDDING_ID,
        publicId: "HOST-AAAA",
        familyName: "Wedding Host",
        kind: "host",
        createdAt: Temporal.Now.instant(),
        updatedAt: Temporal.Now.instant(),
      })
      .run();
    db.insert(guests)
      .values({
        id: "gst_host",
        familyId: "fam_host",
        firstName: "Hosty",
        lastName: "McHost",
        createdAt: Temporal.Now.instant(),
        updatedAt: Temporal.Now.instant(),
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
        emailHash: addressKey(await hashGuestEmail(BOOTSTRAP_WEDDING_ID, "bo@example.test")),
        guestId: null,
        reason: "guest_removed",
        createdAt: Temporal.Now.instant(),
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
        emailHash: addressKey(await hashGuestEmail(BOOTSTRAP_WEDDING_ID, "bo@example.test")),
        guestId: bo,
        reason: "guest_removed",
        createdAt: Temporal.Now.instant(),
      })
      .run();
    await change(
      app,
      {
        guestsCsv: [
          "Family ID,Family Name,Guest First Name,Guest Last Name,Guest Email,Mehndi,Reception",
          "1,Testfamily,Ada,Testfamily,,yes,yes",
        ].join("\n"),
        removeManual: true,
      },
      { confirmClears: { events: 0, households: 1 } },
    );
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
    await change(app, { guestsCsv: guestsCsv("ada@example.test", "") });
    expect(await set()).toBe(before.set + 2);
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
        createdAt: Temporal.Now.instant(),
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
  const cookie = `cire_session=${parseSessionToken(claimed.headers.get("Set-Cookie"), false)}`;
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
    const hash = await hashGuestEmail(BOOTSTRAP_WEDDING_ID, "bo@example.test");
    for (const key of [addressKey(hash), mailboxKey(hash)]) {
      expect(row?.summary).not.toContain(key);
    }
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

describe("a removal keyed as the release before this one keys it", () => {
  const FIRST = "ada@example.test";
  const OWN = "ada.own@example.test";
  const mailedTo = async (db: TestDb, firstName: string) => {
    db.delete(guestCommsLog).run();
    const familyId = db
      .select({ familyId: guests.familyId })
      .from(guests)
      .where(eq(guests.firstName, firstName))
      .get()!.familyId;
    return (await sendSaveTheDate(db, familyId)).mailed.map(({ to }) => to);
  };
  const roster = async (app: App) => {
    const rows = (await (await get(app, `${BASE}/guests`)).json()) as {
      firstName: string;
      emailOptedOut: boolean;
    }[];
    return Object.fromEntries(rows.map((r) => [r.firstName, r.emailOptedOut]));
  };

  it.each([
    [
      "with the address's hash alone, on rows and seats it wrote",
      sql`substr(${emailSuppressions.emailHash}, 1, 64)`,
      sql`substr(${guests.emailHash}, 1, 64)`,
    ],
    [
      "with a seat's whole hash, as it does for a seat this release wrote",
      sql`(select ${guests.emailHash} from ${guests} where ${guests.email} = ${FIRST} limit 1)`,
      sql`${guests.emailHash}`,
    ],
  ])("stops, shows and is lifted as one written now: %s", async (_, rowHash, seatHash) => {
    const { db, app } = buildApp();
    await seeded(app, FIRST, FIRST);
    const ada = await guestSession(app, db, "Ada");
    expect((await ada.remove()).status).toBe(200);
    const bo = await guestSession(app, db, "Bo");
    expect((await bo.give(OWN)).status).toBe(200);
    expect((await bo.remove()).status).toBe(200);
    await change(app, { guestsCsv: guestsCsv("", OWN) });
    await change(app, { guestsCsv: guestsCsv("", FIRST) });
    db.update(emailSuppressions)
      .set({ emailHash: rowHash })
      .where(eq(emailSuppressions.reason, "guest_removed"))
      .run();
    db.update(guests).set({ emailHash: seatHash }).run();

    expect(await roster(app)).toMatchObject({ Ada: false, Bo: true });
    const p = await preview(app, { guestsCsv: guestsCsv(FIRST, OWN) });
    expect(p.warnings.join(" ")).toContain(
      "2 email addresses you are adding were removed or replaced",
    );
    expect(await mailedTo(db, "Bo")).toEqual([]);
    expect((await bo.give(FIRST)).status).toBe(200);
    expect(await mailedTo(db, "Bo")).toEqual([]);
    expect((await ada.give(FIRST)).status).toBe(200);
    expect(await mailedTo(db, "Bo")).toEqual([FIRST]);
  });
});

describe("an address unsubscribed from the wedding", () => {
  const FIRST = "ada@example.test";
  const OTHER = "other@example.test";

  const unsubscribes = async (
    db: TestDb,
    seatId: string,
    { email = FIRST, osnAccountId = null as string | null } = {},
  ) => {
    const at = Temporal.Now.instant().subtract({ minutes: 1 });
    const emailHash = await hashGuestEmail(BOOTSTRAP_WEDDING_ID, email);
    const target = { weddingId: BOOTSTRAP_WEDDING_ID, guestId: seatId, emailHash, osnAccountId };
    const result = await Effect.runPromise(
      guestCommsService
        .unsubscribe({ ...target, sentAt: at }, at)
        .pipe(Effect.provideService(DbService, db)),
    );
    expect(result.result).toBe("stopped");
  };
  const rosterOf = async (app: App) => {
    const res = await get(app, `${BASE}/guests`);
    expect(res.status).toBe(200);
    const rows = (await res.json()) as {
      firstName: string;
      email: string | null;
      emailOptedOut: boolean;
      emailUnsubscribed: boolean;
    }[];
    return (firstName: string) => {
      const row = rows.find((r) => r.firstName === firstName)!;
      return [row.email, row.emailOptedOut ? "opted out" : null, row.emailUnsubscribed];
    };
  };
  const mailedTo = async (db: TestDb, firstName: string) => {
    const { familyId } = db
      .select({ familyId: guests.familyId })
      .from(guests)
      .where(like(guests.firstName, `${firstName}%`))
      .get()!;
    db.delete(guestCommsLog).run();
    db.delete(emailConfirmationAsks).run();
    return (await sendSaveTheDate(db, familyId)).mailed;
  };
  const ASK = [{ to: FIRST, asks: true }];
  const MAIL = [{ to: FIRST, asks: false }];
  const WARNING =
    "1 email address you are adding was unsubscribed from this wedding's emails. It is stored, but the guest has to confirm before any other wedding email goes to it.";

  it("shows the hosts that it was, on the seats that held it, and no address", async () => {
    const { db, app } = buildApp();
    await seeded(app, FIRST, OTHER);
    expect((await rosterOf(app))("Ada")).toEqual([FIRST, null, false]);
    await unsubscribes(db, guestId(db, "Ada"));
    const roster = await rosterOf(app);
    expect(roster("Ada")).toEqual([null, null, true]);
    expect(roster("Bo")).toEqual([OTHER, null, false]);
    const { changeId } = await editorChange(app, db, { Bo: { email: FIRST } });
    expect((await apply(app, changeId, ATTESTED)).status).toBe(200);
    expect((await rosterOf(app))("Bo")).toEqual([FIRST, null, true]);

    const emailHash = await hashGuestEmail(BOOTSTRAP_WEDDING_ID, FIRST);
    const target = { weddingId: BOOTSTRAP_WEDDING_ID, guestId: "gone", emailHash };
    await Effect.runPromise(
      guestCommsService
        .confirm({ ...target, osnAccountId: null, sentAt: Temporal.Now.instant() })
        .pipe(Effect.provideService(DbService, db)),
    );
    const lifted = await rosterOf(app);
    expect(lifted("Ada")).toEqual([null, null, false]);
    expect(lifted("Bo")).toEqual([FIRST, null, false]);
  });

  it("shows the hosts a guest's own removal of it as that", async () => {
    const { db, app } = buildApp();
    await seeded(app, FIRST);
    await unsubscribes(db, guestId(db, "Ada"));
    await change(app, { guestsCsv: guestsCsv(FIRST, "") });
    const ada = await guestSession(app, db, "Ada");
    expect((await ada.remove()).status).toBe(200);
    expect((await rosterOf(app))("Ada")).toEqual([null, null, false]);
    await change(app, { guestsCsv: guestsCsv(FIRST, "") });
    expect((await rosterOf(app))("Ada")).toEqual([FIRST, "opted out", true]);
    expect(await mailedTo(db, "Ada")).toEqual([]);
  });

  it.each([
    ["a sheet", (app: App) => preview(app, { guestsCsv: guestsCsv(FIRST, "") })],
    ["the editor", (app: App, db: TestDb) => editorChange(app, db, { Ada: { email: FIRST } })],
  ] as const)(
    "warns a host who adds it back by %s, marks it, and asks its mailbox",
    async (_, plans) => {
      const { db, app } = buildApp();
      await seeded(app, FIRST);
      await unsubscribes(db, guestId(db, "Ada"));
      const p = await plans(app, db);
      expect(p.emailAttestations).toBe(1);
      expect(p.warnings).toEqual([WARNING]);
      expect((await apply(app, p.changeId, ATTESTED)).status).toBe(200);
      expect((await rosterOf(app))("Ada")).toEqual([FIRST, null, true]);
      expect(await mailedTo(db, "Ada")).toEqual(ASK);
    },
  );

  it("warns of several at once, and of a removal apart from an unsubscribe", async () => {
    const { db, app } = buildApp();
    await seeded(app, FIRST, OTHER);
    await unsubscribes(db, guestId(db, "Ada"));
    await unsubscribes(db, guestId(db, "Bo"), { email: OTHER });
    const both = await preview(app, { guestsCsv: guestsCsv(FIRST, OTHER) });
    expect(both.warnings).toEqual([
      "2 email addresses you are adding were unsubscribed from this wedding's emails. They are stored, but the guest has to confirm before any other wedding email goes to them.",
    ]);
    const bo = await guestSession(app, db, "Bo");
    expect((await bo.give(OTHER)).status).toBe(200);
    expect((await bo.remove()).status).toBe(200);
    const apart = await preview(app, { guestsCsv: guestsCsv(FIRST, OTHER) });
    expect(apart.warnings).toHaveLength(2);
    expect(apart.warnings[0]).toContain("1 email address you are adding was removed or replaced");
    expect(apart.warnings[1]).toBe(WARNING);
  });

  it("refuses to apply a change previewed before the unsubscribe", async () => {
    const { db, app } = buildApp();
    await seeded(app, FIRST);
    const sheet = { guestsCsv: guestsCsv(FIRST, FIRST) };
    const p = await preview(app, sheet);
    expect(p.warnings).toEqual([]);
    await unsubscribes(db, guestId(db, "Ada"));
    expect((await apply(app, p.changeId, ATTESTED)).status).toBe(409);
    expect(record(db, "Bo")?.email).toBeNull();
    expect((await preview(app, sheet)).warnings.join(" ")).toContain("2 email addresses");
  });

  it("refuses to apply a change previewed while the address was opted out of, not unsubscribed", async () => {
    const { db, app } = buildApp();
    await seeded(app, FIRST);
    const ada = await guestSession(app, db, "Ada");
    expect((await ada.remove()).status).toBe(200);
    const sheet = { guestsCsv: guestsCsv(FIRST, "") };
    const p = await preview(app, sheet);
    expect(p.warnings.join(" ")).toContain("removed or replaced by the guest");
    expect((await ada.give(FIRST)).status).toBe(200);
    await unsubscribes(db, guestId(db, "Ada"));
    expect((await apply(app, p.changeId, ATTESTED)).status).toBe(409);
    expect((await preview(app, sheet)).warnings).toEqual([WARNING]);
  });

  it("is not put back by a revert of a change made before it", async () => {
    const { db, app } = buildApp();
    await seeded(app, FIRST);
    const later = await change(app, { guestsCsv: guestsCsv(FIRST, OTHER) });
    await unsubscribes(db, guestId(db, "Ada"));
    await revert(app, later);
    expect(record(db, "Ada")?.email).toBeNull();
    expect(await mailedTo(db, "Ada")).toEqual([]);
  });

  it("is not put back by a revert once its guest is deleted: one they typed and removed", async () => {
    const { db, app } = buildApp();
    await seeded(app, "");
    const session = await guestSession(app, db, "Ada");
    expect((await session.give(FIRST)).status).toBe(200);
    const later = await change(app, { guestsCsv: guestsCsv("", OTHER) });
    expect((await session.remove()).status).toBe(200);
    await edit(app, adaOnly(db, []));
    await revert(app, later);
    expect(record(db, "Ada")?.email).toBeNull();
    expect(await mailedTo(db, "Ada")).toEqual([]);
  });

  const namedIn = (sheet: string, from: string, to: string) =>
    sheet.replace(`,${from},`, `,${to},`);
  const edit = async (app: App, body: object): Promise<string> => {
    const { revision } = (await (await get(app, `${CHANGES}/head`)).json()) as { revision: string };
    return change(app, { ...body, baseRevision: revision });
  };
  const adaOnly = (db: TestDb, guestList: object[]) => {
    const state = draft(db) as {
      desiredState: { families: { guests: { firstName: string }[] }[] };
    };
    const home = state.desiredState.families.find((f) =>
      f.guests.some((g) => g.firstName === "Ada"),
    )!;
    home.guests = guestList as { firstName: string }[];
    return state;
  };
  const ada = {
    firstName: "Ada",
    lastName: "Testfamily",
    nickname: null,
    eventNames: ["Mehndi", "Reception"],
  };
  type DeleteAndAddAgain = (app: App, db: TestDb) => Promise<unknown>;
  const ways: readonly [string, DeleteAndAddAgain, boolean][] = [
    [
      "a sheet that corrects her name",
      (app) => change(app, { guestsCsv: namedIn(guestsCsv(FIRST, ""), "Ada", "Adah") }),
      true,
    ],
    [
      "the editor, one change after another",
      async (app, db) => {
        const without = adaOnly(db, []);
        const added = adaOnly(db, [{ ...ada, email: FIRST }]);
        await edit(app, without);
        await edit(app, added);
      },
      true,
    ],
    [
      "a delete undone by a revert",
      async (app, db) => revert(app, await edit(app, adaOnly(db, []))),
      false,
    ],
    [
      "sheets that drop her household and bring it back",
      async (app) => {
        const all = guestsCsv(FIRST, "").split("\n");
        await change(
          app,
          { guestsCsv: [all[0], all[2]].join("\n") },
          { confirmClears: { events: 0, households: 1 } },
        );
        await change(app, { guestsCsv: all.join("\n") });
      },
      true,
    ],
  ];

  describe.each(ways)("with its guest deleted and added again by %s", (_, way, givesIt) => {
    it("still asks its mailbox first", async () => {
      const { db, app } = buildApp();
      await seeded(app, FIRST);
      const before = guestId(db, "Ada");
      await unsubscribes(db, before);
      await way(app, db);
      const { id } = db.select().from(guests).where(like(guests.firstName, "Ada%")).get()!;
      expect(id === before).toBe(!givesIt);
      expect(await mailedTo(db, "Ada")).toEqual(givesIt ? ASK : []);
    });

    it("stops at once from an email sent before the delete", async () => {
      const { db, app } = buildApp();
      await seeded(app, FIRST);
      const before = guestId(db, "Ada");
      await way(app, db);
      expect(await mailedTo(db, "Ada")).toEqual(MAIL);
      await unsubscribes(db, before);
      expect(await mailedTo(db, "Ada")).toEqual([]);
    });
  });

  const ACCOUNT = "account@example.test";
  const minutesAgo = (minutes: number) =>
    Temporal.Instant.fromEpochMilliseconds(
      Temporal.Now.instant().epochMilliseconds - minutes * 60_000,
    );
  const gaveHourAgo = (db: TestDb, firstName: string) =>
    db
      .update(guests)
      .set({ emailConsentAt: minutesAgo(60) })
      .where(eq(guests.firstName, firstName))
      .run();
  const linkAda = (db: TestDb) =>
    insertGuestAccountLink(db, {
      guestId: guestId(db, "Ada"),
      osnAccountId: "acc_ada",
      osnProfileId: "usr_ada",
      accountEmail: ACCOUNT,
      linkedAt: minutesAgo(30),
    });
  const accountStops = async (db: TestDb) => {
    linkAda(db);
    await unsubscribes(db, guestId(db, "Ada"), { email: ACCOUNT, osnAccountId: "acc_ada" });
  };

  describe("from an email to a linked account", () => {
    it.each([
      ["no address of its own", ""],
      ["another address", FIRST],
    ])(
      "shows the hosts the seat as unsubscribed on the guest list, and never the account's address, where the seat has %s",
      async (_, own) => {
        const { db, app } = buildApp();
        await seeded(app, own);
        await accountStops(db);
        expect((await rosterOf(app))("Ada")).toEqual([own === "" ? null : own, null, true]);
        expect(await (await get(app, `${BASE}/guests`)).text()).not.toContain(ACCOUNT);
      },
    );

    it("leaves the account's address on every seat that has it, and shows the hosts the account's own seat alone as unsubscribed", async () => {
      const { db, app } = buildApp();
      await seeded(app, ACCOUNT, ACCOUNT);
      gaveHourAgo(db, "Bo");
      await accountStops(db);
      const roster = await rosterOf(app);
      expect([roster("Ada"), roster("Bo")]).toEqual([
        [ACCOUNT, null, true],
        [ACCOUNT, null, false],
      ]);
    });

    it("shows the hosts an unsubscribe from the address itself, though the account had stopped it at its seat before", async () => {
      const { db, app } = buildApp();
      await seeded(app, FIRST);
      await accountStops(db);
      await unsubscribes(db, guestId(db, "Ada"));
      expect((await rosterOf(app))("Ada")).toEqual([null, null, true]);
    });

    it("tells a host who adds back an address its guest removed that it was opted out, and unsubscribed where a linked account stopped it", async () => {
      const world = async (stopped: boolean) => {
        const { db, app } = buildApp();
        await seeded(app, FIRST);
        gaveHourAgo(db, "Ada");
        if (stopped) await accountStops(db);
        db.delete(guestAccountLinks).run();
        const session = await guestSession(app, db, "Ada");
        expect((await session.remove()).status).toBe(200);
        const p = await preview(app, { guestsCsv: guestsCsv(FIRST, FIRST) });
        expect((await apply(app, p.changeId, ATTESTED)).status).toBe(200);
        const roster = await rosterOf(app);
        const mailed = [await mailedTo(db, "Ada"), await mailedTo(db, "Bo")];
        return { told: [p.warnings, roster("Ada"), roster("Bo")], mailed };
      };
      const open = await world(false);
      const stopped = await world(true);
      const warned = [
        expect.stringContaining("2 email addresses you are adding were removed or replaced"),
      ];
      expect(open.told).toEqual([warned, [FIRST, "opted out", false], [FIRST, "opted out", false]]);
      expect(stopped.told).toEqual([
        warned,
        [FIRST, "opted out", true],
        [FIRST, "opted out", true],
      ]);
      expect([open.mailed, stopped.mailed]).toEqual([
        [[], []],
        [[], []],
      ]);
    });

    const typed = (sheet: string) => (app: App) => preview(app, { guestsCsv: sheet });
    it.each([
      ["another seat in the import", "Bo", typed(guestsCsv("", ACCOUNT))],
      [
        "a new guest in the import",
        "Cy",
        typed(`${guestsCsv("", "")}\n3,Newfamily,Cy,Newfamily,${ACCOUNT},no,yes`),
      ],
      [
        "another seat in the editor",
        "Bo",
        (app: App, db: TestDb) => editorChange(app, db, { Bo: { email: ACCOUNT } }),
      ],
    ])(
      "shows a host who types a linked account's stopped address on %s no sign of the stop, in a send either, which holds its mail",
      async (_, name, typeIt) => {
        const world = async (stopped: boolean) => {
          const { db, app } = buildApp();
          await seeded(app, "");
          const before = await typeIt(app, db);
          if (stopped) await accountStops(db);
          else linkAda(db);
          const after = await typeIt(app, db);
          const applied = await apply(app, before.changeId, ATTESTED);
          const { familyId } = db
            .select({ familyId: guests.familyId })
            .from(guests)
            .where(eq(guests.firstName, name))
            .get()!;
          const listing = await rosterOf(app);
          const roster = listing(name);
          const previews = [];
          const sends = [];
          try {
            for (const minutes of [0, 1, 11]) {
              setSystemTime(Temporal.Now.instant().epochMilliseconds + minutes * 60_000);
              const { delivery, ...counts } = await previewSaveTheDate(db, familyId);
              expect(delivery.state).toBe("on");
              previews.push(counts);
              sends.push(await sendSaveTheDate(db, familyId));
              setSystemTime();
            }
          } finally {
            setSystemTime();
          }
          const outcomes = sends.flatMap(({ result }) =>
            result.outcomes.map(({ kind, result: came, reason }) => [kind, came, reason]),
          );
          const { emailAttestations, warnings } = after;
          return {
            told: {
              emailAttestations,
              warnings,
              applied: applied.status,
              roster,
              previews,
              outcomes,
            },
            linked: listing("Ada"),
            mailed: sends.map((sent) => sent.mailed),
          };
        };
        const open = await world(false);
        const stopped = await world(true);
        expect(stopped.told).toEqual(open.told);
        expect([open.linked, stopped.linked]).toEqual([
          [null, null, false],
          [null, null, true],
        ]);
        expect(open.told).toMatchObject({
          emailAttestations: 1,
          warnings: [],
          applied: 200,
          roster: [ACCOUNT, null, false],
          outcomes: [
            ["save_the_date", "sent", null],
            ["save_the_date", "skipped", "repeat"],
            ["save_the_date", "sent", null],
          ],
        });
        expect(open.told.previews.map(({ toSend, skipped }) => [toSend, skipped])).toEqual([
          [1, expect.objectContaining({ unconfirmed: 0, repeat: 0 })],
          [0, expect.objectContaining({ unconfirmed: 0, repeat: 1 })],
          [1, expect.objectContaining({ unconfirmed: 0, repeat: 0 })],
        ]);
        expect(open.mailed).toEqual([
          [{ to: ACCOUNT, asks: false }],
          [],
          [{ to: ACCOUNT, asks: false }],
        ]);
        expect(stopped.mailed).toEqual([[{ to: ACCOUNT, asks: true }], [], []]);
      },
    );

    it("only asks an address a host gave in a change that was still being applied when the stop came", async () => {
      const { db, app } = buildApp();
      await seeded(app, "");
      linkAda(db);
      const run = <A, E>(effect: Effect.Effect<A, E, DbService>) =>
        Effect.runPromise(effect.pipe(Effect.provideService(DbService, db)));
      const bo = db.select().from(guests).where(eq(guests.firstName, "Bo")).get()!;
      const seat = { id: bo.id, firstName: "Bo", lastName: "Sampleton", nickname: null };
      const household = { id: bo.familyId, familyName: "Sampleton" };
      const plan = await run(
        diffAgainstDb(
          [],
          [{ ...household, guests: [{ ...seat, eventNames: ["Reception"], email: ACCOUNT }] }],
          BOOTSTRAP_WEDDING_ID,
          { scope: "guests", matchByName: false, removeManual: false, emails: "editor" },
        ),
      );
      const event = db.select().from(events).where(eq(events.name, "Reception")).get()!;
      const pinned = {
        id: event.id,
        event: {
          ...event,
          endAt: event.endAt ?? "",
          address: "",
          dressCodeDescription: null,
          dressCodePalette: [],
          mapsUrl: null,
          pinterestUrl: "https://pin.it/abc123",
        },
      };
      const applied = Temporal.Now.instant();
      const fetching = spyOn(globalThis, "fetch").mockImplementation((async () => {
        setSystemTime(applied.epochMilliseconds + 120_000);
        await unsubscribes(db, guestId(db, "Ada"), { email: ACCOUNT, osnAccountId: "acc_ada" });
        return new Response(null, { status: 404 });
      }) as unknown as typeof fetch);
      try {
        const emailStamp = { osnProfileId: OWNER, version: ORGANISER_EMAIL_ATTESTATION.version };
        await run(
          applyImport("imp_pinned", { ...plan, eventUpdates: [pinned] }, BOOTSTRAP_WEDDING_ID, [], {
            emailStamp,
          }),
        );
        expect(fetching).toHaveBeenCalledTimes(1);
        expect(await mailedTo(db, "Bo")).toEqual([{ to: ACCOUNT, asks: true }]);
      } finally {
        fetching.mockRestore();
        setSystemTime();
      }
    });

    it.each([
      [
        "its guest typed, once that guest is deleted",
        "",
        "Ada",
        FIRST,
        false,
        async (app: App, db: TestDb) => {
          const session = await guestSession(app, db, "Ada");
          expect((await session.give(FIRST)).status).toBe(200);
          gaveHourAgo(db, "Ada");
          const later = await change(app, { guestsCsv: guestsCsv("", OTHER) });
          await accountStops(db);
          await edit(app, adaOnly(db, []));
          return later;
        },
      ],
      [
        "the hosts added, once they replace it",
        FIRST,
        "Ada",
        FIRST,
        false,
        async (app: App, db: TestDb) => {
          gaveHourAgo(db, "Ada");
          await accountStops(db);
          return change(app, { guestsCsv: guestsCsv(OTHER, "") });
        },
      ],
      [
        "the hosts had taken off again, the account's own",
        "",
        "Bo",
        ACCOUNT,
        true,
        async (app: App, db: TestDb) => {
          await change(app, { guestsCsv: guestsCsv("", ACCOUNT) });
          gaveHourAgo(db, "Bo");
          const { changeId } = await editorChange(app, db, { Bo: { email: "" } });
          expect((await apply(app, changeId)).status).toBe(200);
          await accountStops(db);
          return changeId;
        },
      ],
    ] as const)(
      "gets nothing after a revert, until someone gives it again: an address %s, which the revert puts back only where no answer to the hosts may show its stop",
      async (_, own, name, address, restored, takesOff) => {
        const { db, app } = buildApp();
        await seeded(app, own);
        const changeId = await takesOff(app, db);
        db.delete(guestAccountLinks).run();
        db.update(emailSuppressions)
          .set({ createdAt: minutesAgo(1) })
          .run();
        const listed = () => db.select().from(emailSuppressions).all();
        const before = listed();
        await revert(app, changeId);
        expect(listed()).toEqual(before);
        expect(record(db, name)?.email === address).toBe(restored);
        expect((await mailedTo(db, name)).filter(({ to }) => to === address)).toEqual([]);
        const guest = await guestSession(app, db, name);
        expect((await guest.give(address)).status).toBe(200);
        expect(await mailedTo(db, name)).toEqual([{ to: address, asks: true }]);
      },
    );
  });

  const takenAway = [
    [
      "removed it",
      async (app: App, db: TestDb) => {
        const session = await guestSession(app, db, "Ada");
        expect((await session.remove()).status).toBe(200);
      },
    ],
    ["stopped it from a linked account", (_: App, db: TestDb) => accountStops(db)],
  ] as const;

  it.each(takenAway)(
    "is not put back by an earlier revert on a guest one brought back, once they %s",
    async (_, takes) => {
      const { db, app } = buildApp();
      await seeded(app, "");
      const first = await guestSession(app, db, "Ada");
      expect((await first.give(FIRST)).status).toBe(200);
      gaveHourAgo(db, "Ada");
      const seat = guestId(db, "Ada");
      const older = await change(app, { guestsCsv: guestsCsv("", OTHER) });
      await revert(app, await edit(app, adaOnly(db, [])));
      expect(record(db, "Ada")?.email).toBe(FIRST);
      await takes(app, db);
      const left = record(db, "Ada");

      await revert(app, older);
      expect(guestId(db, "Ada")).toBe(seat);
      expect(record(db, "Ada")).toEqual(left!);
      expect(await mailedTo(db, "Ada")).toEqual([]);
    },
  );

  it.each(takenAway)(
    "is not put back by a revert that makes its guest again in place of a row with another id, once they %s",
    async (_, takes) => {
      const { db, app } = buildApp();
      await seeded(app, "");
      const first = await guestSession(app, db, "Ada");
      expect((await first.give(FIRST)).status).toBe(200);
      gaveHourAgo(db, "Ada");
      const older = await change(app, { guestsCsv: guestsCsv("", OTHER) });
      await revert(app, await edit(app, adaOnly(db, [])));
      const again = "g_ada_again";
      const image = guestId(db, "Ada");
      db.run(sql`PRAGMA foreign_keys = OFF`);
      db.update(guests).set({ id: again }).where(eq(guests.id, image)).run();
      db.update(guestEvents).set({ guestId: again }).where(eq(guestEvents.guestId, image)).run();
      db.run(sql`PRAGMA foreign_keys = ON`);
      expect(record(db, "Ada")?.email).toBe(FIRST);
      await takes(app, db);

      await revert(app, older);
      expect(guestId(db, "Ada")).toBe(image);
      expect(record(db, "Ada")?.email).toBeNull();
      expect(await mailedTo(db, "Ada")).toEqual([]);
    },
  );

  it("still gets its emails at a seat a revert gives it back, though another guest stopped it from a linked account", async () => {
    const { db, app } = buildApp();
    await seeded(app, "", FIRST);
    gaveHourAgo(db, "Bo");
    const session = await guestSession(app, db, "Ada");
    expect((await session.give(FIRST)).status).toBe(200);
    gaveHourAgo(db, "Ada");
    await accountStops(db);
    const { changeId } = await editorChange(app, db, { Bo: { email: "" } });
    expect((await apply(app, changeId)).status).toBe(200);
    await revert(app, changeId);
    expect(await mailedTo(db, "Bo")).toEqual(MAIL);
  });

  it.each([
    [
      "stopped it from a linked account",
      async (db: TestDb) => {
        gaveHourAgo(db, "Ada");
        await accountStops(db);
      },
    ],
    [
      "removed it",
      async (db: TestDb, session: Awaited<ReturnType<typeof guestSession>>) => {
        expect((await session.remove()).status).toBe(200);
        db.update(emailSuppressions)
          .set({ createdAt: minutesAgo(1) })
          .run();
      },
    ],
  ])(
    "still gets its emails at a seat given it after a guest who had typed it %s, when that guest is deleted",
    async (_, takes) => {
      const { db, app } = buildApp();
      await seeded(app, "");
      const session = await guestSession(app, db, "Ada");
      expect((await session.give(FIRST)).status).toBe(200);
      await takes(db, session);
      await change(app, { guestsCsv: guestsCsv("", FIRST) });
      db.update(guests)
        .set({
          emailConsentAt: Temporal.Instant.fromEpochMilliseconds(
            Temporal.Now.instant().epochMilliseconds - 30_000,
          ),
        })
        .where(eq(guests.firstName, "Bo"))
        .run();
      await edit(app, adaOnly(db, []));
      expect(await mailedTo(db, "Bo")).toEqual(MAIL);
    },
  );
});

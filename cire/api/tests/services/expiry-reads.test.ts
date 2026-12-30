import { afterEach, beforeEach, describe, expect, it, setSystemTime } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, families } from "@cire/db";
import { eq, sql } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb, seedDb, type TestDb } from "../../src/db/setup";
import { createDirectoryService } from "../../src/services/directory";
import { organiserSessionService } from "../../src/services/organiser-session";
import { sessionService } from "../../src/services/session";
import { vendorsService } from "../../src/services/vendors";
import { appRequest } from "../test-helpers";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { inviteTags } from "../test-helpers/vendor-invite-tags";

const directory = createDirectoryService();

let db: TestDb;
beforeEach(() => {
  db = createDb(":memory:");
  seedDb(db);
});

const run = <A, E>(effect: Effect.Effect<A, E, DbService>) =>
  Effect.runPromise(effect.pipe(Effect.provideService(DbService, db)));

const failure = <A, E>(effect: Effect.Effect<A, E, DbService>) => run(Effect.flip(effect));

const setExpiry = (table: string, value: string) =>
  db.run(sql.raw(`UPDATE ${table} SET expires_at = ${value}`));

async function claimLink(): Promise<string> {
  const vendor = await run(
    vendorsService.create({
      weddingId: BOOTSTRAP_WEDDING_ID,
      name: "Bloom",
      category: "florist",
      contactName: null,
      email: null,
      phone: null,
      notes: null,
      quotedMinor: null,
    }),
  );
  const { claimToken } = await run(
    directory.seedFromCrm(
      BOOTSTRAP_WEDDING_ID,
      vendor.id,
      {
        name: "Bloom",
        description: null,
        email: "bloom@vendor.test",
        phone: null,
        website: null,
        instagram: null,
        locationText: null,
        priceBand: null,
        priceMinMinor: null,
        priceMaxMinor: null,
        categories: ["florist"],
      },
      inviteTags(),
    ),
  );
  return claimToken;
}

describe.each(["'not a time'", "1e300"])("a stored expiry of %s, which names no moment", (bad) => {
  it("refuses the household's session", async () => {
    const [family] = db
      .select({ id: families.id, publicId: families.publicId })
      .from(families)
      .where(eq(families.weddingId, BOOTSTRAP_WEDDING_ID))
      .all();
    const { token } = await run(
      sessionService.create({ familyId: family!.id, publicId: family!.publicId }),
    );
    expect(await run(sessionService.validate(token))).toMatchObject({ familyId: family!.id });
    setExpiry("sessions", bad);
    expect(await failure(sessionService.validate(token))).toMatchObject({ _tag: "SessionInvalid" });
  });

  it("refuses the organiser's session", async () => {
    const token = await seedOrganiserSession(db, "usr_1");
    expect(await run(organiserSessionService.validate(token))).toMatchObject({
      osnProfileId: "usr_1",
    });
    setExpiry("organiser_sessions", bad);
    expect(await failure(organiserSessionService.validate(token))).toMatchObject({
      _tag: "OrganiserSessionInvalid",
    });
  });

  it("shows no listing for the claim link", async () => {
    const claimToken = await claimLink();
    expect(await run(directory.getClaimPreview(claimToken))).toMatchObject({ name: "Bloom" });
    setExpiry("vendor_claims", bad);
    expect(await run(directory.getClaimPreview(claimToken))).toBeNull();
  });
});

describe("at the stored expiry", () => {
  const EXPIRY_S = 4_102_444_800;
  const at = (offsetMs: number) => setSystemTime(EXPIRY_S * 1000 + offsetMs);
  afterEach(() => {
    setSystemTime();
  });

  it("a household's session is live 1 ms before and refused from that moment", async () => {
    const [family] = db
      .select({ id: families.id, publicId: families.publicId })
      .from(families)
      .where(eq(families.weddingId, BOOTSTRAP_WEDDING_ID))
      .all();
    const { token } = await run(
      sessionService.create({ familyId: family!.id, publicId: family!.publicId }),
    );
    setExpiry("sessions", String(EXPIRY_S));
    at(-1);
    expect(await run(sessionService.validate(token))).toMatchObject({ familyId: family!.id });
    at(0);
    expect(await failure(sessionService.validate(token))).toMatchObject({ _tag: "SessionInvalid" });
  });

  it("an organiser's session is live 1 ms before and refused from that moment", async () => {
    const token = await seedOrganiserSession(db, "usr_1");
    setExpiry("organiser_sessions", String(EXPIRY_S));
    at(-1);
    expect(await run(organiserSessionService.validate(token))).toMatchObject({
      osnProfileId: "usr_1",
    });
    at(0);
    expect(await failure(organiserSessionService.validate(token))).toMatchObject({
      _tag: "OrganiserSessionInvalid",
    });
  });

  it("a claim link still shows its listing at that moment, and not 1 ms after", async () => {
    const claimToken = await claimLink();
    setExpiry("vendor_claims", String(EXPIRY_S));
    at(0);
    expect(await run(directory.getClaimPreview(claimToken))).toMatchObject({ name: "Bloom" });
    at(1);
    expect(await run(directory.getClaimPreview(claimToken))).toBeNull();
  });
});

describe("GET /api/auth/session", () => {
  it("sends the expiry as UTC text with its milliseconds", async () => {
    const token = await seedOrganiserSession(db, "usr_1");
    setExpiry("organiser_sessions", "4102444800");
    const response = await appRequest(createApp(db), "/api/auth/session", {
      headers: { cookie: `cire_org_session=${token}` },
    });
    expect(await response.json()).toMatchObject({
      signedIn: true,
      expiresAt: "2100-01-01T00:00:00.000Z",
    });
  });
});

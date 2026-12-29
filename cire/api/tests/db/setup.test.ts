import { describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import * as schema from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { and, eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import {
  createDb,
  DEV_OWNER_PROFILE_ID,
  DEV_OWNER_SEAT_ID,
  repointDevOwnerSeat,
  seedDb,
  seedLocalDb,
  applyE2eGiftList,
  applyE2eOrganiser,
  applyE2eRsvpDeadline,
  applyLocalMintedCodes,
  setSampleRsvpDeadline,
  type TestDb,
} from "../../src/db/setup";
import { generateFamilyCode, normaliseSurname } from "../../src/services/family-code";
import { appRequest, refusal } from "../test-helpers";

describe("multi-tenant schema", () => {
  it("seeds a bootstrap wedding and scopes families/events to it", () => {
    const db = createDb();
    seedDb(db);

    const weddings = db.select().from(schema.weddings).all();
    expect(weddings).toHaveLength(1);
    expect(weddings[0]!.id).toBe("wed_bootstrap");
    const owners = db
      .select()
      .from(schema.weddingHosts)
      .where(eq(schema.weddingHosts.role, "owner"))
      .all();
    expect(owners.map((o) => [o.id, o.weddingId, o.osnProfileId])).toEqual([
      [DEV_OWNER_SEAT_ID, "wed_bootstrap", "usr_dev_bootstrap_owner"],
    ]);

    const families = db.select().from(schema.families).all();
    expect(families.length).toBeGreaterThan(0);
    for (const f of families) expect(f.weddingId).toBe("wed_bootstrap");

    const events = db.select().from(schema.events).all();
    expect(events.length).toBeGreaterThan(0);
    for (const e of events) expect(e.weddingId).toBe("wed_bootstrap");
  });

  it("rejects a family pointing at a missing wedding", () => {
    const db = createDb();
    seedDb(db);
    expect(
      refusal(() =>
        db
          .insert(schema.families)
          .values({
            id: "fam_orphan",
            weddingId: "wed_does_not_exist",
            publicId: "ORPHAN-1",
            familyName: "Orphan",
            createdAt: Temporal.Now.instant(),
            updatedAt: Temporal.Now.instant(),
          })
          .run(),
      ),
    ).toMatch(/FOREIGN KEY/i);
  });

  it("cascades wedding delete to families", () => {
    const db = createDb();
    const now = Temporal.Now.instant();
    db.insert(schema.weddings)
      .values({
        id: "wed_t",
        slug: "t",
        displayName: "T",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(schema.families)
      .values({
        id: "fam_t",
        weddingId: "wed_t",
        publicId: "T-1",
        familyName: "T",
        createdAt: now,
        updatedAt: now,
      })
      .run();

    db.delete(schema.weddings).where(eq(schema.weddings.id, "wed_t")).run();

    const survivors = db
      .select()
      .from(schema.families)
      .where(eq(schema.families.weddingId, "wed_t"))
      .all();
    expect(survivors).toHaveLength(0);
  });
});

describe("repointDevOwnerSeat", () => {
  const PROFILE = "usr_real_person";
  const SAMPLE = schema.BOOTSTRAP_WEDDING_ID;
  const { weddingHosts } = schema;

  const seatsOf = (db: TestDb, osnProfileId: string, weddingId: string = SAMPLE) =>
    db
      .select({
        id: weddingHosts.id,
        osnProfileId: weddingHosts.osnProfileId,
        addedByOsnProfileId: weddingHosts.addedByOsnProfileId,
        role: weddingHosts.role,
      })
      .from(weddingHosts)
      .where(
        and(eq(weddingHosts.weddingId, weddingId), eq(weddingHosts.osnProfileId, osnProfileId)),
      )
      .all();

  const ownerSeatHeldBy = (osnProfileId: string) => ({
    id: DEV_OWNER_SEAT_ID,
    osnProfileId,
    addedByOsnProfileId: osnProfileId,
    role: "owner" as const,
  });

  function seeded(): TestDb {
    const db = createDb();
    seedDb(db);
    return db;
  }

  function addSeat(
    db: TestDb,
    seat: { id: string; osnProfileId: string; weddingId?: string; role: "editor" | "viewer" },
  ) {
    db.insert(weddingHosts)
      .values({
        weddingId: SAMPLE,
        addedByOsnProfileId: DEV_OWNER_PROFILE_ID,
        createdAt: Temporal.Now.instant(),
        ...seat,
      })
      .run();
  }

  it("hands the owner seat to a profile that holds no seat", () => {
    const db = seeded();

    repointDevOwnerSeat(db, PROFILE);

    expect(seatsOf(db, PROFILE)).toEqual([ownerSeatHeldBy(PROFILE)]);
    expect(seatsOf(db, DEV_OWNER_PROFILE_ID)).toEqual([]);
    expect(db.select().from(weddingHosts).all()).toHaveLength(1);
  });

  it("drops the co-host seat a profile already holds, so the one-seat-per-wedding index holds", () => {
    const db = seeded();
    addSeat(db, { id: "whost_profile_cohost", osnProfileId: PROFILE, role: "editor" });
    addSeat(db, { id: "whost_other_cohost", osnProfileId: "usr_other", role: "editor" });

    repointDevOwnerSeat(db, PROFILE);

    expect(seatsOf(db, PROFILE)).toEqual([ownerSeatHeldBy(PROFILE)]);
    expect(seatsOf(db, "usr_other").map((s) => s.id)).toEqual(["whost_other_cohost"]);
  });

  it("leaves the profile's seats on other weddings alone", () => {
    const db = seeded();
    const now = Temporal.Now.instant();
    db.insert(schema.weddings)
      .values({
        id: "wed_other",
        slug: "other",
        displayName: "Other",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    addSeat(db, {
      id: "whost_profile_elsewhere",
      osnProfileId: PROFILE,
      weddingId: "wed_other",
      role: "viewer",
    });

    repointDevOwnerSeat(db, PROFILE);

    expect(seatsOf(db, PROFILE, "wed_other").map((s) => [s.id, s.role])).toEqual([
      ["whost_profile_elsewhere", "viewer"],
    ]);
    expect(seatsOf(db, PROFILE)).toEqual([ownerSeatHeldBy(PROFILE)]);
  });

  it("keeps the owner seat when the profile already holds it", () => {
    const db = seeded();

    repointDevOwnerSeat(db, DEV_OWNER_PROFILE_ID);

    expect(seatsOf(db, DEV_OWNER_PROFILE_ID)).toEqual([ownerSeatHeldBy(DEV_OWNER_PROFILE_ID)]);
  });

  it("makes the seat an owner seat whatever role it held", () => {
    const db = seeded();
    db.update(weddingHosts)
      .set({ role: "editor" })
      .where(eq(weddingHosts.id, DEV_OWNER_SEAT_ID))
      .run();

    repointDevOwnerSeat(db, PROFILE);

    expect(seatsOf(db, PROFILE)).toEqual([ownerSeatHeldBy(PROFILE)]);
  });

  describe("agrees with the seed script's SQL", () => {
    const script = readFileSync(
      join(import.meta.dir, "..", "..", "..", "..", "scripts", "cire-db-seed.sh"),
      "utf8",
    );

    function scriptRepoint(db: TestDb, osnProfileId: string): void {
      const seatId = script.match(/OWNER_SEAT_ID="([^"]+)"/)?.[1];
      const command = script.match(/--command \\\n\s+"(DELETE FROM wedding_hosts[^"]+)"/)?.[1];
      expect(seatId, "could not read OWNER_SEAT_ID from cire-db-seed.sh").toBe(DEV_OWNER_SEAT_ID);
      expect(command, "could not read the repoint SQL from cire-db-seed.sh").toBeTruthy();
      db.$client.exec(
        command!
          .replaceAll("${CIRE_DEV_OWNER_PROFILE_ID}", osnProfileId)
          .replaceAll("${OWNER_SEAT_ID}", seatId!),
      );
    }

    function crowded(): TestDb {
      const db = seeded();
      const now = Temporal.Now.instant();
      db.insert(schema.weddings)
        .values({
          id: "wed_other",
          slug: "other",
          displayName: "Other",
          createdAt: now,
          updatedAt: now,
        })
        .run();
      addSeat(db, { id: "whost_profile_cohost", osnProfileId: PROFILE, role: "editor" });
      addSeat(db, { id: "whost_other_cohost", osnProfileId: "usr_other", role: "editor" });
      addSeat(db, {
        id: "whost_profile_elsewhere",
        osnProfileId: PROFILE,
        weddingId: "wed_other",
        role: "viewer",
      });
      db.update(weddingHosts)
        .set({ role: "editor" })
        .where(eq(weddingHosts.id, DEV_OWNER_SEAT_ID))
        .run();
      return db;
    }

    const allSeats = (db: TestDb) =>
      db
        .select({
          id: weddingHosts.id,
          weddingId: weddingHosts.weddingId,
          osnProfileId: weddingHosts.osnProfileId,
          addedByOsnProfileId: weddingHosts.addedByOsnProfileId,
          role: weddingHosts.role,
          runSheetScope: weddingHosts.runSheetScope,
        })
        .from(weddingHosts)
        .orderBy(weddingHosts.id)
        .all();

    it.each([
      ["a profile with seats of its own", PROFILE],
      ["the profile already holding the owner seat", DEV_OWNER_PROFILE_ID],
    ])("for %s", (_label, osnProfileId) => {
      const ours = crowded();
      const theirs = crowded();

      repointDevOwnerSeat(ours, osnProfileId);
      scriptRepoint(theirs, osnProfileId);

      expect(allSeats(theirs)).toEqual(allSeats(ours));
    });
  });
});

describe("setSampleRsvpDeadline", () => {
  const deadlineOf = (db: TestDb) =>
    db
      .select({
        date: schema.weddings.rsvpDeadline,
        timezone: schema.weddings.rsvpDeadlineTimezone,
      })
      .from(schema.weddings)
      .where(eq(schema.weddings.id, schema.BOOTSTRAP_WEDDING_ID))
      .get();

  it("refuses a date that is not a real calendar day, and leaves RSVPs open", () => {
    const db = createDb();
    seedDb(db);
    for (const bad of ["2099-02-30", "2099-1-1", "tomorrow", ""]) {
      expect(() => setSampleRsvpDeadline(db, bad)).toThrow();
    }
    expect(deadlineOf(db)).toEqual({ date: null, timezone: null });
  });

  it("leaves RSVPs open when the dev server boots without CIRE_E2E_RSVP_DEADLINE", () => {
    for (const env of [{}, { CIRE_E2E_RSVP_DEADLINE: "" }]) {
      const db = createDb();
      seedDb(db);
      applyE2eRsvpDeadline(db, env);
      expect(deadlineOf(db)).toEqual({ date: null, timezone: null });
    }
  });

  it("gives the sample wedding the deadline the E2E suite names, in UTC", () => {
    const db = createDb();
    seedDb(db);
    applyE2eRsvpDeadline(db, { CIRE_E2E_RSVP_DEADLINE: "2099-01-01" });
    expect(deadlineOf(db)).toEqual({ date: "2099-01-01", timezone: "UTC" });
  });
});

describe("applyE2eGiftList", () => {
  it("adds no gift-list wedding when the dev server boots without CIRE_E2E_REGISTRY", () => {
    for (const env of [{}, { CIRE_E2E_REGISTRY: "" }, { CIRE_E2E_REGISTRY: "0" }]) {
      const db = createDb();
      seedDb(db);
      applyE2eGiftList(db, env);
      const slugs = db
        .select({ slug: schema.weddings.slug })
        .from(schema.weddings)
        .all()
        .map((w) => w.slug);
      expect(slugs).toEqual(["cire-wedding"]);
      expect(db.select().from(schema.registrySettings).all()).toEqual([]);
      expect(db.select().from(schema.registryItems).all()).toEqual([]);
    }
  });
});

describe("applyE2eOrganiser", () => {
  it("adds no organiser weddings when the dev server boots without CIRE_E2E_ORGANISER", () => {
    for (const env of [{}, { CIRE_E2E_ORGANISER: "" }, { CIRE_E2E_ORGANISER: "0" }]) {
      const db = createDb();
      seedDb(db);
      applyE2eOrganiser(db, env);
      const slugs = db
        .select({ slug: schema.weddings.slug })
        .from(schema.weddings)
        .all()
        .map((w) => w.slug);
      expect(slugs).toEqual(["cire-wedding"]);
      expect(db.select().from(schema.weddingHosts).all()).toHaveLength(1);
      expect(db.select().from(schema.tasks).all()).toEqual([]);
    }
  });
});

describe("applyLocalMintedCodes", () => {
  const ON = { CIRE_LOCAL_MINTED_CODES: "1" };

  const booted = (env: Record<string, string> = ON) => {
    const db = createDb();
    return { db, codes: seedLocalDb(db, env) };
  };

  const randomParts = (code: string) =>
    code
      .split("-")
      .slice(2)
      .map((part) => part.length);

  const styleOf = (db: TestDb, code: string) =>
    db
      .select({ style: schema.weddings.codeStyle })
      .from(schema.families)
      .innerJoin(schema.weddings, eq(schema.weddings.id, schema.families.weddingId))
      .where(eq(schema.families.publicId, code))
      .get()!.style;

  it("adds no wedding when the dev server boots without CIRE_LOCAL_MINTED_CODES", () => {
    for (const env of [{}, { CIRE_LOCAL_MINTED_CODES: "" }, { CIRE_LOCAL_MINTED_CODES: "0" }]) {
      const db = createDb();
      seedDb(db);
      const before = db.select().from(schema.families).all();
      expect(applyLocalMintedCodes(db, env)).toEqual([]);
      expect(db.select().from(schema.weddings).all()).toHaveLength(1);
      expect(db.select().from(schema.families).all()).toEqual(before);
    }
  });

  it("mints each household's code with the generator, in its wedding's style", () => {
    const { db, codes } = booted();
    expect(new Set(codes.map(({ code }) => styleOf(db, code)))).toEqual(
      new Set(["simple", "secure"]),
    );
    for (const { code, household } of codes) {
      expect(code).toStartWith(`${normaliseSurname(household)}-`);
      expect(randomParts(code)).toEqual(
        randomParts(generateFamilyCode(household, styleOf(db, code))),
      );
    }
    const next = new Set(booted().codes.map(({ code }) => code));
    expect(codes.filter(({ code }) => next.has(code))).toEqual([]);
  });

  it("mints from the names the fixed seed skips: filler words, a long one, none in A to Z", () => {
    const { codes } = booted();
    const surnames = [
      { household: "The Nguyen Family", surname: "NGUYEN" },
      { household: "The O'Connell-Featherstonehaugh Family", surname: "OCONNELLFEATHERS" },
      { household: "山田家", surname: "FAMILY" },
    ];
    for (const slug of ["minted-simple-codes", "minted-secure-codes"]) {
      expect(
        codes
          .filter((minted) => minted.slug === slug)
          .map(({ household, code }) => ({ household, surname: code.split("-")[0]! })),
      ).toEqual(surnames);
    }
  });

  it("claims the household's invite over HTTP with each minted code", async () => {
    const { db, codes } = booted();
    const app = createApp(db, {
      claimLimiter: createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
    });
    expect(codes).toHaveLength(6);
    for (const { code, household } of codes) {
      // oxlint-disable-next-line no-await-in-loop
      const res = await appRequest(app, "/api/claim", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ publicId: code }),
      });
      expect(res.status).toBe(200);
      // oxlint-disable-next-line no-await-in-loop
      const invite = (await res.json()) as {
        familyName: string;
        members: { eventIds: string[] }[];
        events: { id: string }[];
      };
      expect(invite.familyName).toBe(household);
      expect(invite.events).toHaveLength(1);
      expect(invite.members.length).toBeGreaterThan(0);
      for (const { eventIds } of invite.members) {
        expect(eventIds).toEqual(invite.events.map(({ id }) => id));
      }
    }
  });

  it("keeps the codes when the server restarts on the same file", () => {
    const dir = mkdtempSync(join(tmpdir(), "cire-minted-codes-"));
    try {
      const path = join(dir, "cire.db");
      const first = createDb(path);
      const codes = seedLocalDb(first, { ...ON, CIRE_E2E_REGISTRY: "1", CIRE_E2E_ORGANISER: "1" });
      const households = first.select().from(schema.families).all();
      first.$client.close();

      const second = createDb(path);
      expect(codes).toHaveLength(6);
      expect(
        seedLocalDb(second, { ...ON, CIRE_E2E_REGISTRY: "1", CIRE_E2E_ORGANISER: "1" }),
      ).toEqual(codes);
      expect(second.select().from(schema.families).all()).toEqual(households);
      second.$client.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("gives both weddings the sample wedding's owner, before and after a repoint", () => {
    const { db } = booted();
    const owners = () =>
      db
        .select({ profile: schema.weddingHosts.osnProfileId, role: schema.weddingHosts.role })
        .from(schema.weddingHosts)
        .all();
    const sampleAndMintedOwnedBy = (profile: string) =>
      Array.from({ length: 3 }, () => ({ profile, role: "owner" as const }));
    expect(owners()).toEqual(sampleAndMintedOwnedBy(DEV_OWNER_PROFILE_ID));

    repointDevOwnerSeat(db, "usr_real");
    expect(owners()).toEqual(sampleAndMintedOwnedBy("usr_real"));
  });

  it("lists no code that has stopped working", () => {
    const { db, codes } = booted();
    const now = Temporal.Now.instant();
    const kept = codes[0]!;
    const removed = codes.find((c) => c.slug === kept.slug && c !== kept)!;
    db.update(schema.families)
      .set({ deactivatedAt: now })
      .where(eq(schema.families.publicId, removed.code))
      .run();
    const other = codes.find((c) => c.slug !== kept.slug)!;
    db.update(schema.weddings)
      .set({ deletedAt: now })
      .where(eq(schema.weddings.slug, other.slug))
      .run();
    expect(seedLocalDb(db, ON)).toEqual(codes.filter((c) => c.slug === kept.slug && c !== removed));
  });

  it("lists no code of a minted wedding's preview household", () => {
    const { db, codes } = booted();
    const now = Temporal.Now.instant();
    db.insert(schema.families)
      .values({
        id: "fam_minted_simple_host",
        weddingId: "wed_minted_simple",
        publicId: "HOST-FERN-AA11BB",
        familyName: "Host preview",
        kind: "host",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    expect(seedLocalDb(db, ON)).toEqual(codes);
  });
});

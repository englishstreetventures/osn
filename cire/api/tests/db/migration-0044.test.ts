import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const MIGRATIONS_DIR = join(import.meta.dir, "..", "..", "..", "db", "migrations-archive");
const TARGET = "0044_invite_palette.sql";

const migrationFiles = (): string[] =>
  readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .toSorted();

function applyUpToTarget(): Database {
  const db = new Database(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  for (const file of migrationFiles()) {
    if (file === TARGET) break;
    db.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
  }
  return db;
}

function applyTarget(db: Database): void {
  const sql = readFileSync(join(MIGRATIONS_DIR, TARGET), "utf8");
  for (const statement of sql.split("--> statement-breakpoint")) {
    const trimmed = statement.trim();
    if (trimmed.length > 0) db.exec(trimmed);
  }
}

function seedWedding(db: Database, id: string): void {
  db.exec(
    "INSERT INTO weddings (id, slug, display_name, owner_osn_profile_id, created_at, updated_at)" +
      ` VALUES ('${id}', '${id}', 'W', 'usr_o', 0, 0);`,
  );
}

describe("0044 invite palette", () => {
  it("back-fills the hero accent + surface onto the gilt and card seeds", () => {
    const db = applyUpToTarget();
    seedWedding(db, "wed_a");
    db.exec(
      "INSERT INTO wedding_invite_customisations" +
        " (wedding_id, hero_accent_color, hero_surface_color, theme_heading_font, updated_at)" +
        " VALUES ('wed_a', '#d4af37', 'oklch(22.7% 0.0275 152.78)', 'cormorant', 0);",
    );

    applyTarget(db);

    const row = db
      .query(
        "SELECT palette_gilt, palette_card, palette_ground, theme_heading_font, story_tone" +
          " FROM wedding_invite_customisations WHERE wedding_id = 'wed_a'",
      )
      .get() as Record<string, string | null>;

    expect(row.palette_gilt).toBe("#d4af37");
    expect(row.palette_card).toBe("oklch(22.7% 0.0275 152.78)");
    expect(row.palette_ground).toBeNull();
    expect(row.theme_heading_font).toBe("cormorant");
  });

  it("preserves the story section's surface as a tone, not a flattened page", () => {
    const db = applyUpToTarget();
    seedWedding(db, "wed_b");
    db.exec(
      "INSERT INTO wedding_invite_customisations (wedding_id, updated_at) VALUES ('wed_b', 0);",
    );

    applyTarget(db);

    const row = db
      .query(
        "SELECT story_tone, hero_tone, details_tone, welcome_tone" +
          " FROM wedding_invite_customisations WHERE wedding_id = 'wed_b'",
      )
      .get() as Record<string, string | null>;

    expect(row.story_tone).toBe("card");
    expect(row.hero_tone).toBeNull();
    expect(row.details_tone).toBeNull();
    expect(row.welcome_tone).toBeNull();
  });

  it("leaves a never-themed row entirely on the defaults", () => {
    const db = applyUpToTarget();
    seedWedding(db, "wed_c");
    db.exec(
      "INSERT INTO wedding_invite_customisations (wedding_id, hero_title, updated_at)" +
        " VALUES ('wed_c', 'Anita & Ben', 0);",
    );

    applyTarget(db);

    const row = db
      .query(
        "SELECT hero_title, palette_preset, palette_gilt, palette_card" +
          " FROM wedding_invite_customisations WHERE wedding_id = 'wed_c'",
      )
      .get() as Record<string, string | null>;

    expect(row.hero_title).toBe("Anita & Ben");
    expect(row.palette_preset).toBeNull();
    expect(row.palette_gilt).toBeNull();
    expect(row.palette_card).toBeNull();
  });

  it("preserves a details/welcome surface pick as a card tone", () => {
    const db = applyUpToTarget();
    seedWedding(db, "wed_d");
    db.exec(
      "INSERT INTO wedding_invite_customisations" +
        " (wedding_id, details_surface_color, welcome_surface_color, updated_at)" +
        " VALUES ('wed_d', '#333F27', '#6E735D', 0);",
    );

    applyTarget(db);

    const row = db
      .query(
        "SELECT hero_tone, story_tone, details_tone, welcome_tone" +
          " FROM wedding_invite_customisations WHERE wedding_id = 'wed_d'",
      )
      .get() as Record<string, string | null>;

    expect(row.details_tone).toBe("card");
    expect(row.welcome_tone).toBe("card");
    expect(row.hero_tone).toBeNull();
  });

  it("leaves the hero untoned even when it had a surface colour", () => {
    const db = applyUpToTarget();
    seedWedding(db, "wed_e");
    db.exec(
      "INSERT INTO wedding_invite_customisations (wedding_id, hero_surface_color, updated_at)" +
        " VALUES ('wed_e', '#333F27', 0);",
    );

    applyTarget(db);

    const row = db
      .query(
        "SELECT hero_tone, palette_card FROM wedding_invite_customisations WHERE wedding_id = 'wed_e'",
      )
      .get() as Record<string, string | null>;

    expect(row.hero_tone).toBeNull();
    expect(row.palette_card).toBe("#333F27");
  });

  it("back-fills each row independently when several are migrated together", () => {
    const db = applyUpToTarget();
    for (const id of ["wed_f", "wed_g", "wed_h"]) seedWedding(db, id);
    db.exec(
      "INSERT INTO wedding_invite_customisations" +
        " (wedding_id, hero_accent_color, details_surface_color, updated_at) VALUES" +
        " ('wed_f', '#E5EAEF', '#333F27', 0)," +
        " ('wed_g', NULL, NULL, 0)," +
        " ('wed_h', '#AABBCC', NULL, 0);",
    );

    applyTarget(db);

    const rows = db
      .query(
        "SELECT wedding_id, palette_gilt, details_tone, story_tone" +
          " FROM wedding_invite_customisations ORDER BY wedding_id",
      )
      .all() as Record<string, string | null>[];

    expect(rows.map((r) => [r.wedding_id, r.palette_gilt, r.details_tone])).toEqual([
      ["wed_f", "#E5EAEF", "card"],
      ["wed_g", null, null],
      ["wed_h", "#AABBCC", null],
    ]);
    expect(rows.every((r) => r.story_tone === "card")).toBe(true);
  });

  it("back-fills the two hero columns independently", () => {
    const db = applyUpToTarget();
    seedWedding(db, "wed_i");
    db.exec(
      "INSERT INTO wedding_invite_customisations (wedding_id, hero_surface_color, updated_at)" +
        " VALUES ('wed_i', '#333F27', 0);",
    );

    applyTarget(db);

    const row = db
      .query(
        "SELECT palette_gilt, palette_card FROM wedding_invite_customisations WHERE wedding_id = 'wed_i'",
      )
      .get() as Record<string, string | null>;

    expect(row.palette_card).toBe("#333F27");
    expect(row.palette_gilt).toBeNull();
  });

  it("drops the divergent per-section accents rather than smuggling them into a seed", () => {
    const db = applyUpToTarget();
    seedWedding(db, "wed_j");
    db.exec(
      "INSERT INTO wedding_invite_customisations" +
        " (wedding_id, hero_accent_color, story_accent_color, details_accent_color, updated_at)" +
        " VALUES ('wed_j', '#111111', '#222222', '#333333', 0);",
    );

    applyTarget(db);

    const row = db
      .query(
        "SELECT palette_gilt, palette_ground, palette_ink, palette_card, palette_bloom" +
          " FROM wedding_invite_customisations WHERE wedding_id = 'wed_j'",
      )
      .get() as Record<string, string | null>;

    expect(row.palette_gilt).toBe("#111111");
    for (const seed of ["palette_ground", "palette_ink", "palette_card", "palette_bloom"]) {
      expect(row[seed], seed).toBeNull();
    }
  });
});

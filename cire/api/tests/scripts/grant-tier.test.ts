import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { join } from "node:path";

import { buildTierChange, tierChangeToSql } from "../../scripts/grant-tier";
import { DDL } from "../../src/db/setup";

function weddingOn(tier: string): Database {
  const db = new Database(":memory:");
  db.exec(DDL);
  db.query(
    "INSERT INTO weddings (id, slug, display_name, tier, created_at, updated_at)" +
      " VALUES ('wed_a', 'a', 'A', ?, 0, 0)",
  ).run(tier);
  return db;
}

function tierOf(db: Database) {
  return db
    .query("SELECT tier, tier_source, tier_granted_by FROM weddings WHERE id = 'wed_a'")
    .get();
}

describe("buildTierChange", () => {
  it("names the operator as a script grant", () => {
    expect(buildTierChange("wed_vr", "crimson", "ops_ana")).toEqual({
      weddingId: "wed_vr",
      tier: "crimson",
      grantedBy: "script:ops_ana",
      lower: false,
      allowAnswers: false,
    });
  });

  it("rejects an unknown tier", () => {
    expect(() => buildTierChange("wed_vr", "platinum", "ops")).toThrow("unknown tier");
  });

  it("refuses ivory without --lower", () => {
    expect(() => buildTierChange("wed_vr", "ivory", "ops")).toThrow("--lower");
    expect(() => buildTierChange("wed_vr", "ivory", "ops", true)).not.toThrow();
  });

  it("rejects a malicious weddingId containing SQL injection payload", () => {
    expect(() => buildTierChange("wed_'; DROP TABLE x;--", "gold", "ops")).toThrow(
      "invalid weddingId",
    );
  });
  it("rejects a weddingId that does not start with wed_", () => {
    expect(() => buildTierChange("evil_abc", "gold", "ops")).toThrow("invalid weddingId");
  });
  it("rejects a malicious operator containing SQL injection payload", () => {
    expect(() => buildTierChange("wed_abc", "gold", "usr'; DROP TABLE x;--")).toThrow(
      "invalid operator",
    );
  });
  it("rejects an operator with spaces or special characters", () => {
    expect(() => buildTierChange("wed_abc", "gold", "ops ana@example.com")).toThrow(
      "invalid operator",
    );
  });
  it("rejects a tier carrying a SQL payload", () => {
    expect(() => buildTierChange("wed_abc", "gold'; DROP TABLE x;--", "ops")).toThrow(
      "unknown tier",
    );
  });
});

describe("tierChangeToSql", () => {
  it("raises a wedding below the tier", () => {
    const db = weddingOn("ivory");
    db.exec(tierChangeToSql(buildTierChange("wed_a", "gold", "ops")));
    expect(tierOf(db)).toEqual({
      tier: "gold",
      tier_source: "comp",
      tier_granted_by: "script:ops",
    });
  });

  it("never lowers a wedding without --lower", () => {
    const db = weddingOn("crimson");
    db.exec(tierChangeToSql(buildTierChange("wed_a", "gold", "ops")));
    expect(tierOf(db)).toEqual({ tier: "crimson", tier_source: null, tier_granted_by: null });
  });

  it("leaves a wedding already on the tier untouched", () => {
    const db = weddingOn("gold");
    const sql = tierChangeToSql(buildTierChange("wed_a", "gold", "ops"));
    db.exec(sql);
    expect(tierOf(db)).toEqual({ tier: "gold", tier_source: null, tier_granted_by: null });
  });

  it("lowers a wedding with --lower, and records who did", () => {
    const db = weddingOn("crimson");
    db.exec(tierChangeToSql(buildTierChange("wed_a", "ivory", "ops", true)));
    expect(tierOf(db)).toEqual({
      tier: "ivory",
      tier_source: "comp",
      tier_granted_by: "script:ops",
    });
  });
});

describe("--lower and the wedding's purchases", () => {
  function withPurchases(tier: string): Database {
    const db = weddingOn(tier);
    db.query(
      "INSERT INTO weddings (id, slug, display_name, tier, created_at, updated_at)" +
        " VALUES ('wed_b', 'b', 'B', 'crimson', 0, 0)",
    ).run();
    const insert = db.query(
      "INSERT INTO wedding_upgrade_purchases" +
        " (id, wedding_id, entitlement, status, created_by_osn_profile_id, created_at, updated_at)" +
        " VALUES (?, ?, ?, ?, 'usr_owner', 0, 0)",
    );
    insert.run("upg_gold", "wed_a", "gold", "succeeded");
    insert.run("upg_crimson", "wed_a", "crimson", "succeeded");
    insert.run("upg_vendors", "wed_a", "vendors", "succeeded");
    insert.run("upg_registry", "wed_a", "registry", "succeeded");
    insert.run("upg_templates", "wed_a", "premium_templates", "succeeded");
    insert.run("upg_open", "wed_a", "crimson", "pending");
    insert.run("upg_lapsed", "wed_a", "crimson", "expired");
    insert.run("upg_elsewhere", "wed_b", "crimson", "succeeded");
    return db;
  }

  const statuses = (db: Database) =>
    Object.fromEntries(
      (
        db.query("SELECT id, status FROM wedding_upgrade_purchases ORDER BY id").all() as {
          id: string;
          status: string;
        }[]
      ).map((r) => [r.id, r.status]),
    );

  it("to Gold, marks the paid purchases that bought more than Gold refunded, and only those", () => {
    const db = withPurchases("crimson");
    db.exec(tierChangeToSql(buildTierChange("wed_a", "gold", "ops", true)));
    expect(statuses(db)).toEqual({
      upg_crimson: "refunded",
      upg_elsewhere: "succeeded",
      upg_gold: "succeeded",
      upg_lapsed: "expired",
      upg_open: "pending",
      upg_registry: "succeeded",
      upg_templates: "succeeded",
      upg_vendors: "refunded",
    });
    expect(tierOf(db)).toMatchObject({ tier: "gold" });
  });

  it("to Ivory, marks every paid tier purchase refunded", () => {
    const db = withPurchases("crimson");
    db.exec(tierChangeToSql(buildTierChange("wed_a", "ivory", "ops", true)));
    expect(statuses(db)).toMatchObject({
      upg_gold: "refunded",
      upg_crimson: "refunded",
      upg_vendors: "refunded",
      upg_registry: "refunded",
      upg_templates: "succeeded",
      upg_elsewhere: "succeeded",
    });
  });

  it("marks the purchases before it moves the tier", () => {
    const sql = tierChangeToSql(buildTierChange("wed_a", "ivory", "ops", true));
    const refund = sql.indexOf("UPDATE wedding_upgrade_purchases");
    const lower = sql.indexOf("UPDATE weddings");
    expect(refund).toBeGreaterThanOrEqual(0);
    expect(refund).toBeLessThan(lower);
  });

  it("refunds nothing when setting Crimson, the top tier", () => {
    const sql = tierChangeToSql(buildTierChange("wed_a", "crimson", "ops", true));
    expect(sql).not.toContain("wedding_upgrade_purchases");
  });

  it("refunds nothing without --lower", () => {
    const db = withPurchases("ivory");
    db.exec(tierChangeToSql(buildTierChange("wed_a", "gold", "ops")));
    expect(Object.values(statuses(db))).not.toContain("refunded");
  });
});

describe("--lower and the guests' RSVP answers", () => {
  function answered(kind: "person" | "household", weddingId = "wed_a"): Database {
    const db = weddingOn("crimson");
    db.exec(`
      INSERT INTO weddings (id, slug, display_name, tier, created_at, updated_at) VALUES ('wed_b', 'b', 'B', 'crimson', 0, 0);
      INSERT INTO wedding_upgrade_purchases (id, wedding_id, entitlement, status, created_by_osn_profile_id, created_at, updated_at) VALUES ('upg_1', 'wed_a', 'crimson', 'succeeded', 'usr_owner', 0, 0);
      INSERT INTO events (id, wedding_id, slug, name, start_at, end_at, timezone) VALUES ('evt_1', '${weddingId}', 'r', 'Reception', '2027-01-01T10:00', '', 'UTC');
      INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at) VALUES ('fam_1', '${weddingId}', 'CODE', 'Alpha', 0, 0);
      INSERT INTO guests (id, family_id, first_name, created_at, updated_at) VALUES ('g_1', 'fam_1', 'Ada', 0, 0);
      INSERT INTO guest_events (guest_id, event_id) VALUES ('g_1', 'evt_1');
      INSERT INTO rsvp_questions (id, wedding_id, event_id, kind, scope, prompt, created_at, updated_at) VALUES ('rq_1', '${weddingId}', 'evt_1', 'text', '${kind}', 'Song?', 0, 0);
    `);
    db.exec(
      kind === "person"
        ? "INSERT INTO rsvp_answers (question_id, event_id, guest_id, text_value, answered_by, updated_at) VALUES ('rq_1', 'evt_1', 'g_1', 'Waterloo', 'guest', 0)"
        : "INSERT INTO rsvp_household_answers (question_id, event_id, family_id, text_value, answered_by, updated_at) VALUES ('rq_1', 'evt_1', 'fam_1', 'Waterloo', 'household', 0)",
    );
    return db;
  }

  const purchase = (db: Database) =>
    db.query("SELECT status FROM wedding_upgrade_purchases WHERE id = 'upg_1'").get();

  it("stops before it refunds or lowers anything when the wedding holds an answer", () => {
    for (const kind of ["person", "household"] as const) {
      for (const tier of ["ivory", "gold"] as const) {
        const db = answered(kind);
        const sql = tierChangeToSql(buildTierChange("wed_a", tier, "ops", true));
        expect(() => db.exec(sql)).toThrow(
          /refused: this wedding holds 1 RSVP answer.*--allow-answers/,
        );
        expect(tierOf(db)).toMatchObject({ tier: "crimson" });
        expect(purchase(db)).toEqual({ status: "succeeded" });
      }
    }
  });

  it("lowers it with --allow-answers, and keeps the answers", () => {
    const db = answered("person");
    db.exec(tierChangeToSql(buildTierChange("wed_a", "ivory", "ops", true, true)));
    expect(tierOf(db)).toMatchObject({ tier: "ivory" });
    expect(purchase(db)).toEqual({ status: "refunded" });
    expect(db.query("SELECT count(*) AS n FROM rsvp_answers").get()).toEqual({ n: 1 });
  });

  it("is not stopped by another wedding's answers", () => {
    const db = answered("person", "wed_b");
    db.exec(tierChangeToSql(buildTierChange("wed_a", "ivory", "ops", true)));
    expect(tierOf(db)).toMatchObject({ tier: "ivory" });
  });

  it("checks nothing when setting Crimson or raising, and takes --allow-answers only with --lower", () => {
    for (const change of [
      buildTierChange("wed_a", "crimson", "ops", true),
      buildTierChange("wed_a", "gold", "ops"),
    ]) {
      expect(tierChangeToSql(change)).not.toContain("rsvp_");
    }
    expect(() => buildTierChange("wed_a", "gold", "ops", false, true)).toThrow("--lower");
  });
});

describe("the command line", () => {
  const SCRIPT = join(import.meta.dir, "..", "..", "scripts", "grant-tier.ts");
  const runScript = (...args: string[]) => {
    const result = Bun.spawnSync([process.execPath, SCRIPT, ...args]);
    return {
      code: result.exitCode,
      stdout: result.stdout.toString(),
      stderr: result.stderr.toString(),
    };
  };

  it("reads --lower after the arguments and prints the lowering SQL", () => {
    const out = runScript("wed_x", "ivory", "alice", "--lower");
    expect(out.code).toBe(0);
    expect(out.stdout).toBe(
      `${tierChangeToSql(buildTierChange("wed_x", "ivory", "alice", true))}\n`,
    );
    expect(out.stdout).toContain(
      "UPDATE weddings SET tier = 'ivory', tier_source = 'comp', tier_granted_by = 'script:alice' WHERE id = 'wed_x';",
    );
  });

  it("reads --lower before the arguments the same way", () => {
    expect(runScript("--lower", "wed_x", "ivory", "alice").stdout).toBe(
      runScript("wed_x", "ivory", "alice", "--lower").stdout,
    );
  });

  it("reads --allow-answers wherever it stands, and refuses it without --lower", () => {
    const allowed = `${tierChangeToSql(buildTierChange("wed_x", "ivory", "alice", true, true))}\n`;
    expect(runScript("wed_x", "ivory", "alice", "--lower", "--allow-answers").stdout).toBe(allowed);
    expect(runScript("--allow-answers", "wed_x", "ivory", "--lower", "alice").stdout).toBe(allowed);
    expect(allowed).not.toContain("rsvp_");
    const refused = runScript("wed_x", "gold", "alice", "--allow-answers");
    expect(refused.code).not.toBe(0);
    expect(refused.stdout).toBe("");
  });

  it("prints the raise-only statement without --lower", () => {
    const out = runScript("wed_x", "gold", "alice");
    expect(out.code).toBe(0);
    expect(out.stdout).toBe(`${tierChangeToSql(buildTierChange("wed_x", "gold", "alice"))}\n`);
    expect(out.stdout).toContain("AND tier IN ('ivory');");
  });

  it("exits 1 with the usage line when an argument is missing", () => {
    const out = runScript("wed_x", "gold");
    expect(out.code).toBe(1);
    expect(out.stdout).toBe("");
    expect(out.stderr).toContain(
      "usage: grant-tier.ts <weddingId> <ivory|gold|crimson> <operator> [--lower [--allow-answers]]",
    );
  });

  it("does not take --lower as the operator when an argument is missing", () => {
    const out = runScript("wed_x", "ivory", "--lower");
    expect(out.code).toBe(1);
    expect(out.stdout).toBe("");
  });
});

import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { listMigrations, migrationStatements } from "../../../scripts/migration-files";

const MIGRATIONS_DIR = join(fileURLToPath(new URL(".", import.meta.url)), "..", "drizzle");
const NAME_END = "_profile_apps.sql";

function apply(db: Database, file: string) {
  for (const stmt of migrationStatements(readFileSync(join(MIGRATIONS_DIR, file), "utf8"))) {
    db.run(stmt);
  }
}

function before(): { db: Database; file: string } {
  const db = new Database(":memory:");
  db.run("PRAGMA foreign_keys = ON");
  for (const file of listMigrations(MIGRATIONS_DIR)) {
    if (file.endsWith(NAME_END)) return { db, file };
    apply(db, file);
  }
  throw new Error(`no migration ends in ${NAME_END}`);
}

function client(db: Database, clientId: string, isFirstParty: 0 | 1) {
  db.run(
    "INSERT INTO oauth_clients (id, client_id, name, redirect_uris, sector_identifier, is_first_party, created_at) VALUES (?, ?, ?, '[]', ?, ?, 1)",
    [`oc_${clientId}`, clientId, clientId, clientId, isFirstParty],
  );
}

function clients(db: Database) {
  client(db, "cid_cire", 1);
  client(db, "cid_other", 0);
}

function account(db: Database, id: string, profiles: readonly string[]) {
  db.run(
    "INSERT INTO accounts (id, email, passkey_user_id, created_at, updated_at) VALUES (?, ?, ?, 1, 1)",
    [id, `${id}@example.com`, `pk_${id}`],
  );
  for (const [index, profileId] of profiles.entries()) {
    db.run(
      "INSERT INTO users (id, account_id, handle, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      [profileId, id, profileId, index === 0 ? 1 : 0, index + 1, index + 1],
    );
  }
}

function consent(
  db: Database,
  row: {
    accountId: string;
    profileId: string;
    clientId: string;
    grantedAt: number;
    revokedAt?: number;
  },
) {
  db.run(
    "INSERT INTO oauth_consents (id, account_id, client_id, profile_id, scope, granted_at, revoked_at) VALUES (?, ?, ?, ?, 'openid email', ?, ?)",
    [
      `ocs_${row.accountId}_${row.clientId}`,
      row.accountId,
      row.clientId,
      row.profileId,
      row.grantedAt,
      row.revokedAt ?? null,
    ],
  );
}

function enrolment(
  db: Database,
  row: { id: string; accountId: string; app: string; joinedAt: number; leftAt?: number },
) {
  db.run(
    "INSERT INTO app_enrollments (id, account_id, app, joined_at, left_at) VALUES (?, ?, ?, ?, ?)",
    [row.id, row.accountId, row.app, row.joinedAt, row.leftAt ?? null],
  );
}

function deletion(db: Database, accountId: string, softDeletedAt: number, restore: string | null) {
  db.run(
    "INSERT INTO deletion_jobs (account_id, soft_deleted_at, hard_delete_at, restore) VALUES (?, ?, ?, ?)",
    [accountId, softDeletedAt, softDeletedAt + 604_800, restore],
  );
}

const rowsOf = (db: Database, accountId: string) =>
  db
    .query(
      `SELECT profile_id AS profileId, app, scope, enabled_at AS enabledAt, disabled_at AS disabledAt
       FROM profile_apps
       WHERE profile_id IN (SELECT id FROM users WHERE account_id = ?)
       ORDER BY profile_id, app`,
    )
    .all(accountId);

describe("the profile-apps migration", () => {
  it("names cire on its first-party client and leaves a third-party client's app empty", () => {
    const { db, file } = before();
    clients(db);

    apply(db, file);

    expect(db.query("SELECT client_id, app FROM oauth_clients ORDER BY client_id").all()).toEqual([
      { client_id: "cid_cire", app: "cire" },
      { client_id: "cid_other", app: null },
    ]);
  });

  it("turns cire on for the main profile alone, whichever profile the old consent named", () => {
    const { db, file } = before();
    clients(db);
    account(db, "acc_a", ["usr_a1", "usr_a2", "usr_a3"]);
    consent(db, {
      accountId: "acc_a",
      profileId: "usr_a2",
      clientId: "cid_cire",
      grantedAt: 100,
    });

    apply(db, file);

    expect(rowsOf(db, "acc_a")).toEqual([
      {
        profileId: "usr_a1",
        app: "cire",
        scope: "openid email",
        enabledAt: 100,
        disabledAt: null,
      },
    ]);
    const ids = db.query("SELECT id FROM profile_apps").all() as { id: string }[];
    expect(ids[0]!.id).toMatch(/^pap_[0-9a-f]{12}$/);
  });

  it("turns a third-party app on only where the old consent named the main profile", () => {
    const { db, file } = before();
    clients(db);
    account(db, "acc_main", ["usr_m1", "usr_m2"]);
    account(db, "acc_other", ["usr_o1", "usr_o2"]);
    for (const [accountId, profileId] of [
      ["acc_main", "usr_m1"],
      ["acc_other", "usr_o2"],
    ] as const) {
      consent(db, { accountId, profileId, clientId: "cid_other", grantedAt: 100 });
    }

    apply(db, file);

    expect(rowsOf(db, "acc_main")).toEqual([
      {
        profileId: "usr_m1",
        app: "cid_other",
        scope: "openid email",
        enabledAt: 100,
        disabledAt: null,
      },
    ]);
    expect(rowsOf(db, "acc_other")).toEqual([]);
  });

  it("copies a revoked consent, first-party or third-party, as a row that is off", () => {
    const { db, file } = before();
    clients(db);
    account(db, "acc_a", ["usr_a1", "usr_a2"]);
    consent(db, {
      accountId: "acc_a",
      profileId: "usr_a2",
      clientId: "cid_cire",
      grantedAt: 100,
      revokedAt: 150,
    });
    consent(db, {
      accountId: "acc_a",
      profileId: "usr_a2",
      clientId: "cid_other",
      grantedAt: 110,
      revokedAt: 160,
    });

    apply(db, file);

    expect(rowsOf(db, "acc_a")).toEqual([
      {
        profileId: "usr_a1",
        app: "cire",
        scope: "openid email",
        enabledAt: 100,
        disabledAt: 150,
      },
      {
        profileId: "usr_a2",
        app: "cid_other",
        scope: "openid email",
        enabledAt: 110,
        disabledAt: 160,
      },
    ]);
  });

  it("copies no revoked third-party consent whose profile is gone or another account's", () => {
    const { db, file } = before();
    clients(db);
    account(db, "acc_a", ["usr_a1", "usr_a2"]);
    account(db, "acc_b", ["usr_b1"]);
    account(db, "acc_c", ["usr_c1", "usr_c2"]);
    const revoked = { clientId: "cid_other", grantedAt: 100, revokedAt: 150 };
    consent(db, { ...revoked, accountId: "acc_a", profileId: "usr_a2" });
    consent(db, { ...revoked, accountId: "acc_b", profileId: "usr_a1" });
    consent(db, { ...revoked, accountId: "acc_c", profileId: "usr_c2" });
    db.run("PRAGMA foreign_keys = OFF");
    db.run("DELETE FROM users WHERE id = 'usr_c2'");
    db.run("PRAGMA foreign_keys = ON");

    apply(db, file);

    expect(db.query("SELECT profile_id AS profileId FROM profile_apps").all()).toEqual([
      { profileId: "usr_a2" },
    ]);
  });

  it("keys a consent by its client id when the client is gone, on or off as it was", () => {
    const { db, file } = before();
    clients(db);
    account(db, "acc_a", ["usr_a1", "usr_a2"]);
    consent(db, {
      accountId: "acc_a",
      profileId: "usr_a1",
      clientId: "cid_gone_live",
      grantedAt: 100,
    });
    consent(db, {
      accountId: "acc_a",
      profileId: "usr_a1",
      clientId: "cid_gone_revoked",
      grantedAt: 110,
      revokedAt: 160,
    });

    apply(db, file);

    expect(rowsOf(db, "acc_a")).toEqual([
      {
        profileId: "usr_a1",
        app: "cid_gone_live",
        scope: "openid email",
        enabledAt: 100,
        disabledAt: null,
      },
      {
        profileId: "usr_a1",
        app: "cid_gone_revoked",
        scope: "openid email",
        enabledAt: 110,
        disabledAt: 160,
      },
    ]);
  });

  it("keys a first-party client that names no app by its client id, for the main profile", () => {
    const { db, file } = before();
    clients(db);
    client(db, "cid_portal", 1);
    account(db, "acc_live", ["usr_l1", "usr_l2"]);
    account(db, "acc_revoked", ["usr_r1", "usr_r2"]);
    const portal = { clientId: "cid_portal", grantedAt: 100 };
    consent(db, { ...portal, accountId: "acc_live", profileId: "usr_l2" });
    consent(db, { ...portal, accountId: "acc_revoked", profileId: "usr_r2", revokedAt: 150 });

    apply(db, file);

    const row = { app: "cid_portal", scope: "openid email", enabledAt: 100 };
    expect(rowsOf(db, "acc_live")).toEqual([{ ...row, profileId: "usr_l1", disabledAt: null }]);
    expect(rowsOf(db, "acc_revoked")).toEqual([{ ...row, profileId: "usr_r1", disabledAt: 150 }]);
  });

  it.each([
    ["a value that is no app of ours", "Cire", 1],
    ["one of our apps on a client that is not first-party", "pulse", 0],
  ] as const)("refuses %s as a client's app", (_name, app, isFirstParty) => {
    const { db, file } = before();
    client(db, "cid_new", isFirstParty);
    apply(db, file);
    const setApp = (value: string | null) => () =>
      db.run("UPDATE oauth_clients SET app = ? WHERE client_id = 'cid_new'", [value]);

    expect(setApp(app)).toThrow(/oauth_clients_app_ck/);
    expect(setApp(null)).not.toThrow();
  });

  it.each(["pulse", "zap", "cire"])("takes %s as a first-party client's app", (app) => {
    const { db, file } = before();
    client(db, "cid_new", 1);
    apply(db, file);

    db.run("UPDATE oauth_clients SET app = ? WHERE client_id = 'cid_new'", [app]);

    expect(db.query("SELECT app FROM oauth_clients").all()).toEqual([{ app }]);
  });

  it("turns an app on from an open enrolment, and not from one the person closed", () => {
    const { db, file } = before();
    account(db, "acc_a", ["usr_a1", "usr_a2"]);
    enrolment(db, { id: "aenr_1", accountId: "acc_a", app: "pulse", joinedAt: 50 });
    enrolment(db, { id: "aenr_2", accountId: "acc_a", app: "zap", joinedAt: 60, leftAt: 70 });

    apply(db, file);

    expect(rowsOf(db, "acc_a")).toEqual([
      { profileId: "usr_a1", app: "pulse", scope: null, enabledAt: 50, disabledAt: null },
    ]);
  });

  it("takes a live consent over an open enrolment for the same app", () => {
    const { db, file } = before();
    clients(db);
    account(db, "acc_a", ["usr_a1"]);
    consent(db, {
      accountId: "acc_a",
      profileId: "usr_a1",
      clientId: "cid_cire",
      grantedAt: 100,
    });
    enrolment(db, { id: "aenr_1", accountId: "acc_a", app: "cire", joinedAt: 50 });

    apply(db, file);

    expect(rowsOf(db, "acc_a")).toEqual([
      {
        profileId: "usr_a1",
        app: "cire",
        scope: "openid email",
        enabledAt: 100,
        disabledAt: null,
      },
    ]);
  });

  it.each([
    ["before", 40],
    ["after", 90],
  ])(
    "takes an open enrolment over a consent for the same app revoked %s the join",
    (_when, revokedAt) => {
      const { db, file } = before();
      clients(db);
      account(db, "acc_a", ["usr_a1"]);
      consent(db, {
        accountId: "acc_a",
        profileId: "usr_a1",
        clientId: "cid_cire",
        grantedAt: 30,
        revokedAt,
      });
      enrolment(db, { id: "aenr_1", accountId: "acc_a", app: "cire", joinedAt: 50 });

      apply(db, file);

      expect(rowsOf(db, "acc_a")).toEqual([
        { profileId: "usr_a1", app: "cire", scope: null, enabledAt: 50, disabledAt: null },
      ]);
    },
  );

  it("counts the enrolments an account's own deletion closed, and no other closed one", () => {
    const { db, file } = before();
    const softDeletedAt = 500;
    account(db, "acc_named", ["usr_n1"]);
    enrolment(db, {
      id: "aenr_named",
      accountId: "acc_named",
      app: "pulse",
      joinedAt: 50,
      leftAt: softDeletedAt,
    });
    enrolment(db, {
      id: "aenr_unnamed",
      accountId: "acc_named",
      app: "zap",
      joinedAt: 60,
      leftAt: softDeletedAt,
    });
    deletion(db, "acc_named", softDeletedAt, JSON.stringify({ enrollments: ["aenr_named"] }));

    account(db, "acc_earlier", ["usr_e1"]);
    enrolment(db, {
      id: "aenr_earlier",
      accountId: "acc_earlier",
      app: "pulse",
      joinedAt: 50,
      leftAt: softDeletedAt - 1,
    });
    deletion(db, "acc_earlier", softDeletedAt, JSON.stringify({ enrollments: ["aenr_earlier"] }));

    apply(db, file);

    expect(rowsOf(db, "acc_named")).toEqual([
      { profileId: "usr_n1", app: "pulse", scope: null, enabledAt: 50, disabledAt: null },
    ]);
    expect(rowsOf(db, "acc_earlier")).toEqual([]);
  });

  it.each([
    ["NULL", null],
    ["not JSON", "not json"],
  ])("completes over a deletion whose restore record is %s", (_name, restore) => {
    const { db, file } = before();
    account(db, "acc_a", ["usr_a1"]);
    enrolment(db, { id: "aenr_1", accountId: "acc_a", app: "pulse", joinedAt: 50, leftAt: 500 });
    deletion(db, "acc_a", 500, restore);

    apply(db, file);

    expect(rowsOf(db, "acc_a")).toEqual([]);
  });

  it("lets a profile that holds an app be deleted, and takes its row along", () => {
    const { db, file } = before();
    account(db, "acc_a", ["usr_a1", "usr_a2"]);
    enrolment(db, { id: "aenr_1", accountId: "acc_a", app: "pulse", joinedAt: 50 });
    apply(db, file);
    expect(rowsOf(db, "acc_a")).toHaveLength(1);

    db.run("DELETE FROM users WHERE id = 'usr_a1'");

    expect(db.query("SELECT id FROM profile_apps").all()).toEqual([]);
  });

  it("leaves the old consents and enrolments as they were", () => {
    const { db, file } = before();
    clients(db);
    account(db, "acc_a", ["usr_a1", "usr_a2"]);
    consent(db, {
      accountId: "acc_a",
      profileId: "usr_a2",
      clientId: "cid_cire",
      grantedAt: 100,
    });
    consent(db, {
      accountId: "acc_a",
      profileId: "usr_a1",
      clientId: "cid_other",
      grantedAt: 100,
      revokedAt: 120,
    });
    enrolment(db, { id: "aenr_1", accountId: "acc_a", app: "pulse", joinedAt: 50 });
    const held = () => ({
      consents: db.query("SELECT * FROM oauth_consents ORDER BY id").all(),
      enrolments: db.query("SELECT * FROM app_enrollments ORDER BY id").all(),
    });
    const old = held();

    apply(db, file);

    expect(held()).toEqual(old);
  });
});

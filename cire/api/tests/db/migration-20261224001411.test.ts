import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  GUEST_DIETARY_CONSENT,
  GUEST_RSVP_CONSENT,
  ORGANISER_DIETARY_ATTESTATION,
  ORGANISER_PLUS_ONE_DIETARY_ATTESTATION,
  ORGANISER_PLUS_ONE_RSVP_ATTESTATION,
  ORGANISER_RSVP_ATTESTATION,
  PLUS_ONE_DIETARY_ATTESTATION,
  PLUS_ONE_RSVP_ATTESTATION,
} from "@cire/dietary";

import { listMigrations, migrationStatements } from "../../../../scripts/migration-files";

const MIGRATIONS_DIR = join(
  import.meta.dir,
  "..",
  "..",
  "..",
  "db",
  "migrations-archive",
  "long-lived",
);
const MIG = "20261224001411_clear_declined_dietary.sql";

function apply(db: Database, file: string): void {
  for (const statement of migrationStatements(readFileSync(join(MIGRATIONS_DIR, file), "utf8"))) {
    db.exec(statement);
  }
}

function databaseBefore(): Database {
  const db = new Database(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  const chain = listMigrations(MIGRATIONS_DIR);
  const cut = chain.indexOf(MIG);
  expect(cut).toBeGreaterThan(0);
  for (const file of chain.slice(0, cut)) apply(db, file);
  db.exec(`
    INSERT INTO weddings (id, slug, display_name, created_at, updated_at) VALUES ('wed', 'w', 'W', 1, 1);
    INSERT INTO events (id, wedding_id, slug, name, start_at, end_at, timezone) VALUES
      ('asks', 'wed', 'asks', 'Asks', '', '', 'UTC'), ('quiet', 'wed', 'quiet', 'Quiet', '', '', 'UTC');
    INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at) VALUES
      ('answered', 'wed', 'A-1', 'A', 1, 1), ('silent', 'wed', 'B-1', 'B', 1, 1);
    INSERT INTO rsvp_questions (id, wedding_id, event_id, kind, scope, prompt, created_at, updated_at) VALUES
      ('bus', 'wed', 'asks', 'yes_no', 'household', 'Bus?', 1, 1), ('song', 'wed', 'asks', 'text', 'person', 'Song?', 1, 1);
    INSERT INTO rsvp_household_answers (question_id, event_id, family_id, bool_value, answered_by, updated_at) VALUES
      ('bus', 'asks', 'answered', 1, 'household', 1);
  `);
  return db;
}

interface Reply {
  family?: "answered" | "silent";
  event?: "asks" | "quiet";
  plusOne?: boolean;
  status?: "attending" | "declined" | "maybe";
  dietary?: string;
  presets?: string;
  version?: string | null;
  attester?: string | null;
  source?: "guest" | "inviter_attested" | "organiser_attested";
  writer?: string | null;
  song?: boolean;
}

function seedReply(db: Database, id: string, reply: Reply): void {
  const { family = "silent", event = "asks", plusOne = false, status = "declined" } = reply;
  const { dietary = "", presets = "", version = null, attester = null, song = false } = reply;
  const { source = "organiser_attested", writer = "usr_writer" } = reply;
  if (plusOne) {
    db.query(
      "INSERT INTO guests (id, family_id, first_name, created_at, updated_at) VALUES (?, ?, 'Host', 1, 1)",
    ).run(`${id}_by`, family);
  }
  db.query(
    "INSERT INTO guests (id, family_id, first_name, plus_one_of_guest_id, created_at, updated_at) VALUES (?, ?, 'G', ?, 1, 1)",
  ).run(id, family, plusOne ? `${id}_by` : null);
  db.query("INSERT INTO guest_events (guest_id, event_id) VALUES (?, ?)").run(id, event);
  db.query(
    `INSERT INTO rsvps (id, guest_id, event_id, status, dietary, dietary_presets, dietary_consent_at,
       dietary_consent_version, consent_source, submitted_by_guest_id, submitted_via_link,
       recorded_by_osn_profile_id, dietary_attested_by_osn_profile_id, created_at)
     VALUES (?1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?9, ?1, 1, ?10, ?8, 7)`,
  ).run(
    id,
    event,
    status,
    dietary,
    presets,
    version === null ? null : 5,
    version,
    attester,
    source,
    writer,
  );
  if (song) {
    db.query(
      "INSERT INTO rsvp_answers (question_id, event_id, guest_id, text_value, answered_by, updated_at) VALUES ('song', ?, ?, 'Waltz', 'guest', 1)",
    ).run(event, id);
  }
}

const NEEDS = { dietary: "Coeliac", presets: "gluten,other" };
const DIETARY_ONLY = [
  GUEST_DIETARY_CONSENT,
  PLUS_ONE_DIETARY_ATTESTATION,
  ORGANISER_DIETARY_ATTESTATION,
  ORGANISER_PLUS_ONE_DIETARY_ATTESTATION,
].map((copy) => copy.version);
const MEMBERS_RSVP = [GUEST_RSVP_CONSENT.version, ORGANISER_RSVP_ATTESTATION.version];
const PLUS_ONES_RSVP = [
  PLUS_ONE_RSVP_ATTESTATION.version,
  ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version,
];
const held = { version: GUEST_RSVP_CONSENT.version, attester: "usr_attester" };

const each = (versions: readonly string[], reply: Reply): Reply[] =>
  versions.map((version) => ({ ...NEEDS, attester: "usr_attester", ...reply, version }));

const CLEARED_WHOLE: [string, Reply[]][] = [
  ["dietary needs with no record", [NEEDS, { dietary: "Coeliac" }, { presets: "gluten" }]],
  ["dietary needs on any record", each([...DIETARY_ONLY, ...MEMBERS_RSVP, ...PLUS_ONES_RSVP], {})],
  ["a record with no dietary needs", [{ ...held }, { attester: "usr_stray" }]],
  [
    "a dietary-only record beside the household's answer",
    each(DIETARY_ONLY, { family: "answered" }),
  ],
  [
    "a record whose household answered at another event",
    [{ ...held, family: "answered", event: "quiet" }],
  ],
  [
    "a plus-one's record beside the household's answer",
    each(PLUS_ONES_RSVP, { family: "answered", plusOne: true }),
  ],
];

const RECORD_KEPT: [string, Reply[]][] = [
  ["the household's answer", each(MEMBERS_RSVP, { family: "answered" })],
  ["the guest's own answer", each([...MEMBERS_RSVP, ...PLUS_ONES_RSVP], { song: true })],
];

const UNTOUCHED: [string, Reply[]][] = [
  [
    "a yes or a maybe",
    [
      { ...NEEDS, ...held, status: "attending" },
      { ...NEEDS, ...held, status: "maybe" },
    ],
  ],
  ["a no that holds nothing", [{}]],
];

describe("migration 20261224001411_clear_declined_dietary", () => {
  const rows = (db: Database) => db.query("SELECT * FROM rsvps ORDER BY id").all();
  const migrated = (replies: readonly Reply[]) => {
    const db = databaseBefore();
    replies.forEach((reply, i) => seedReply(db, `g${String(i).padStart(2, "0")}`, reply));
    const before = rows(db) as Record<string, unknown>[];
    apply(db, MIG);
    const after = rows(db);
    apply(db, MIG);
    expect(rows(db)).toEqual(after);
    expect(db.query("SELECT count(*) AS n FROM rsvp_household_answers").get()).toEqual({ n: 1 });
    return { before, after };
  };
  const noNeeds = { dietary: "", dietary_presets: "" };
  const noRecord = {
    dietary_consent_at: null,
    dietary_consent_version: null,
    dietary_attested_by_osn_profile_id: null,
  };

  it.each(CLEARED_WHOLE)(
    "clears from a no an organiser wrote %s, and no other column",
    (_what, replies) => {
      const { before, after } = migrated(replies);
      expect(after).toEqual(before.map((row) => Object.assign(row, noNeeds, noRecord)));
    },
  );

  it("names who wrote the reply once a record that named answers is gone, and keeps the source of a dietary-only one", () => {
    const rsvpCopy = GUEST_RSVP_CONSENT.version;
    const plusOnes = PLUS_ONE_RSVP_ATTESTATION.version;
    const organisers = ORGANISER_RSVP_ATTESTATION.version;
    const cases: [Reply, string][] = [
      [{ version: rsvpCopy, source: "guest" }, "organiser_attested"],
      [{ version: plusOnes, source: "inviter_attested", plusOne: true }, "organiser_attested"],
      [{ version: rsvpCopy, source: "guest", writer: null }, "guest"],
      [{ version: organisers, writer: null }, "guest"],
      [
        { version: plusOnes, source: "inviter_attested", plusOne: true, writer: null },
        "inviter_attested",
      ],
      [
        { version: ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version, plusOne: true, writer: null },
        "inviter_attested",
      ],
      [{ version: GUEST_DIETARY_CONSENT.version, source: "guest" }, "guest"],
      [
        {
          version: PLUS_ONE_DIETARY_ATTESTATION.version,
          source: "inviter_attested",
          plusOne: true,
        },
        "inviter_attested",
      ],
      [{ version: ORGANISER_DIETARY_ATTESTATION.version, writer: null }, "organiser_attested"],
    ];
    const { before, after } = migrated(cases.map(([reply]) => ({ ...NEEDS, ...reply })));
    expect(after).toEqual(
      before.map((row, i) =>
        Object.assign(row, noNeeds, noRecord, { consent_source: cases[i]![1] }),
      ),
    );
  });

  it("keeps the source of a record it keeps, and of a no that holds none", () => {
    const { before, after } = migrated([
      { version: GUEST_RSVP_CONSENT.version, source: "guest", song: true },
      { source: "guest" },
      { source: "inviter_attested", plusOne: true },
    ]);
    expect(after).toEqual(before);
  });

  it.each(RECORD_KEPT)(
    "clears a no's dietary needs and keeps the whole record that covers %s",
    (_what, replies) => {
      const { before, after } = migrated(replies);
      expect(after).toEqual(before.map((row) => Object.assign(row, noNeeds)));
    },
  );

  it.each(UNTOUCHED)("leaves %s as it is", (_what, replies) => {
    const { before, after } = migrated(replies);
    expect(after).toEqual(before);
  });
});

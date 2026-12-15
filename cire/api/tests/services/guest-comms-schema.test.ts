import { describe, expect, it } from "bun:test";

import { SUPPRESSION_REASONS } from "@cire/db";
import { sql } from "drizzle-orm";

import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { refusal } from "../test-helpers";
import { fullWeddingStatements } from "../test-helpers/full-wedding";

const W = "wed_sets";
const GUEST = `gst_${W}`;

function world(): TestDb {
  const db = createDb(":memory:");
  for (const statement of fullWeddingStatements(W)) db.run(statement);
  return db;
}

describe("the value sets the database holds for guest emails", () => {
  it.each([
    ["kind", "saves_the_date", "guest_comms_log_kind_ck"],
    ["result", "maybe", "guest_comms_log_result_ck"],
  ])("refuses a log row whose %s is %p", (column, value, constraint) => {
    const db = world();
    const row = { kind: "save_the_date", result: "sent", [column]: value };
    expect(
      refusal(() =>
        db.run(
          sql`INSERT INTO guest_comms_log (id, wedding_id, guest_id, kind, result, created_at) VALUES ('gcl_bad', ${W}, ${GUEST}, ${row.kind}, ${row.result}, 1)`,
        ),
      ),
    ).toContain(`CHECK constraint failed: ${constraint}`);
  });

  it("refuses a negative count of asks", () => {
    const db = world();
    expect(
      refusal(() =>
        db.run(
          sql`INSERT INTO email_confirmation_asks (wedding_id, mailbox_hash, requests) VALUES (${W}, 'm', -1)`,
        ),
      ),
    ).toContain("CHECK constraint failed: email_confirmation_asks_requests_ck");
  });

  it("takes every suppression reason the code writes and refuses any other, on insert and on update", () => {
    const db = world();
    for (const reason of SUPPRESSION_REASONS) {
      db.run(
        sql`INSERT INTO email_suppressions (id, wedding_id, email_hash, reason, created_at) VALUES (${`sup_${reason}`}, ${W}, 'h', ${reason}, 1)`,
      );
    }
    const refused = "suppression reason is not one cire writes";
    expect(
      refusal(() =>
        db.run(
          sql`INSERT INTO email_suppressions (id, wedding_id, email_hash, reason, created_at) VALUES ('sup_bad', ${W}, 'h', 'bounced', 1)`,
        ),
      ),
    ).toContain(refused);
    expect(refusal(() => db.run(sql`UPDATE email_suppressions SET reason = 'bounced'`))).toContain(
      refused,
    );
  });

  it("refuses an account address on a link made without the notice, on insert and on either update", () => {
    const db = world();
    const refused = "account email needs the version of the notice shown";
    const { $client } = db;
    $client.exec("DELETE FROM guest_account_links");
    const link = (email: string | null, version: string | null) =>
      db.run(
        sql`INSERT INTO guest_account_links (id, guest_id, family_id, wedding_id, osn_account_id, osn_profile_id, account_email, email_notice_version, linked_at, updated_at) VALUES ('gal_x', ${GUEST}, ${`fam_${W}`}, ${W}, 'acc', 'usr', ${email}, ${version}, 1, 1)`,
      );
    expect(refusal(() => link("account@example.test", null))).toContain(refused);
    link(null, null);
    expect(
      refusal(() =>
        db.run(sql`UPDATE guest_account_links SET account_email = 'account@example.test'`),
      ),
    ).toContain(refused);
    db.run(
      sql`UPDATE guest_account_links SET email_notice_version = 'v', account_email = 'account@example.test'`,
    );
    expect(
      refusal(() => db.run(sql`UPDATE guest_account_links SET email_notice_version = NULL`)),
    ).toContain(refused);
  });
});

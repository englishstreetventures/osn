import { createHash } from "node:crypto";

import { CIRE_WINDOW_SIZES as W, CLOCK_T0, DB_FILES, ORIGINS } from "../../src/config";
import { windowSizeSteps } from "../support/cire-window-sizes";
import { test, writeRow } from "../support/fixtures";

const DAY_MS = 24 * 60 * 60 * 1000;
const dayFromStart = (days: number) =>
  new Date(CLOCK_T0 + days * DAY_MS).toISOString().slice(0, "2026-10-01".length);

function writeWedding() {
  const now = Math.floor(CLOCK_T0 / 1000);
  const write = (sql: string, ...params: Array<string | number>) =>
    writeRow(DB_FILES.cire, sql, ...params);
  write(
    "INSERT INTO organiser_sessions (id, token, osn_profile_id, osn_sub, email, handle, display_name, avatar_url, expires_at, created_at) VALUES ('oss_e2e_sizes', ?, ?, ?, ?, ?, ?, NULL, ?, ?)",
    createHash("sha256").update(W.cireSession).digest("hex"),
    W.profileId,
    `sub_${W.profileId}`,
    W.email,
    W.handle,
    W.name,
    now + 24 * 60 * 60,
    now,
  );
  write(
    "INSERT INTO weddings (id, slug, display_name, tier, tier_source, tier_granted_by, budget_total_minor, created_at, updated_at) VALUES (?, 'every-window-wedding', ?, 'crimson', 'comp', 'script:e2e-flow', 4000000, ?, ?)",
    W.weddingId,
    W.weddingName,
    now,
    now,
  );
  write(
    "INSERT INTO wedding_hosts (id, wedding_id, osn_profile_id, added_by_osn_profile_id, role, created_at) VALUES ('whost_e2e_sizes', ?, ?, ?, 'owner', ?)",
    W.weddingId,
    W.profileId,
    W.profileId,
    now,
  );
  for (const [order, [id, name, days]] of (
    [
      ["evt_e2e_sizes_ceremony", "Ceremony", 60],
      ["evt_e2e_sizes_reception", "Reception and dinner on the terrace", 61],
    ] as const
  ).entries()) {
    write(
      "INSERT INTO events (id, wedding_id, slug, name, start_at, end_at, timezone, sort_order) VALUES (?, ?, ?, ?, ?, ?, 'UTC', ?)",
      id,
      W.weddingId,
      id,
      name,
      `${dayFromStart(days)}T10:00:00+00:00`,
      `${dayFromStart(days)}T14:00:00+00:00`,
      order,
    );
  }
  for (const [family, code, guests] of [
    ["Casement", "TESTSIZ-OAK-HH86", ["Cy", "Dot", "Eve"]],
    ["Dormer", "TESTSIZ-ASH-HH87", ["Flo"]],
    ["Windowpane", "TESTSIZ-ELM-HH88", ["Ada", "Bo"]],
  ] as const) {
    const familyId = `fam_e2e_sizes_${family.toLowerCase()}`;
    write(
      "INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      familyId,
      W.weddingId,
      code,
      family,
      now,
      now,
    );
    for (const [order, first] of guests.entries()) {
      const id = `gst_e2e_sizes_${first.toLowerCase()}`;
      write(
        "INSERT INTO guests (id, family_id, first_name, last_name, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        id,
        familyId,
        first,
        family,
        order,
        now,
        now,
      );
      write(
        "INSERT INTO guest_events (guest_id, event_id) VALUES (?, 'evt_e2e_sizes_ceremony')",
        id,
      );
    }
  }
  for (const [first, status, presets, dietary, consent] of [
    ["ada", "attending", "vegetarian", "", ""],
    ["cy", "attending", "vegetarian,no_alcohol", "", W.consent],
    ["dot", "attending", "nuts", W.note, W.consent],
    ["flo", "declined", "", "", ""],
  ] as const) {
    write(
      "INSERT INTO rsvps (id, guest_id, event_id, status, dietary, dietary_presets, dietary_consent_at, dietary_consent_version, created_at) VALUES (?, ?, 'evt_e2e_sizes_ceremony', ?, ?, ?, nullif(?, 0), nullif(?, ''), ?)",
      `rsvp_e2e_sizes_${first}`,
      `gst_e2e_sizes_${first}`,
      status,
      dietary,
      presets,
      consent === "" ? 0 : now,
      consent,
      now,
    );
  }
  for (const [order, title] of W.lateTasks.entries()) {
    write(
      "INSERT INTO tasks (id, wedding_id, title, timeframe_bucket, due_at, sort_order, created_at) VALUES (?, ?, ?, '1m', ?, ?, ?)",
      `tsk_e2e_sizes_${order}`,
      W.weddingId,
      title,
      dayFromStart(order - 5),
      order,
      now,
    );
  }
  write(
    "INSERT INTO vendors (id, wedding_id, name, category, status, created_at, updated_at) VALUES ('vnd_e2e_sizes', ?, 'Terrace House', 'venue', 'booked', ?, ?)",
    W.weddingId,
    now,
    now,
  );
  write(
    "INSERT INTO budget_items (id, wedding_id, category, name, estimate_minor, created_at, updated_at) VALUES ('bud_e2e_sizes', ?, 'venue', 'Hall hire', 900000, ?, ?)",
    W.weddingId,
    now,
    now,
  );
  write(
    "INSERT INTO payments (id, budget_item_id, label, amount_minor, due_at, created_at) VALUES ('pay_e2e_sizes', 'bud_e2e_sizes', 'Deposit', 250000, ?, ?)",
    dayFromStart(-1),
    now,
  );
  for (const [order, title] of W.gifts.entries()) {
    write(
      "INSERT INTO registry_items (id, wedding_id, title, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      `reg_e2e_sizes_${order}`,
      W.weddingId,
      title,
      order,
      now,
      now,
    );
  }
}

test("cire-window-sizes", async ({ page, context, flow }) => {
  test.slow();
  await flow.step("write a host's session and a wedding with something on every page", async () => {
    writeWedding();
    await context.addCookies([
      {
        name: "cire_org_session",
        value: W.cireSession,
        url: ORIGINS.cireApi,
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
  });
  await windowSizeSteps(flow, page);
});

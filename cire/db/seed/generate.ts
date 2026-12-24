import {
  bootstrapWedding,
  budgetItems,
  customisation,
  DEV_OWNER_PROFILE_ID,
  DIETARY_CONSENT_VERSION,
  entitlements,
  events,
  faqs,
  guests,
  hosts,
  ORGANISER_DIETARY_CONSENT_VERSION,
  previousDate,
  PREVIOUS_HERO_SUBTITLE,
  registryClaims,
  registryItems,
  registrySettings,
  rsvps,
  seatingFeatures,
  seatingPlans,
  seatingTables,
  seats,
  syntheticFamilies,
  syntheticRsvps,
  taskAssignees,
  tasks,
  type SeedBudgetItem,
  type SeedFamily,
  type SeedRsvp,
} from "./data";

const sql = (value: string): string => `'${value.replaceAll("'", "''")}'`;

const sqlOrNull = (value: string | null): string => (value === null ? "NULL" : sql(value));
const numOrNull = (value: number | null): string => (value === null ? "NULL" : String(value));

const daysAgo = (n: number): string => `unixepoch() - ${86_400 * n}`;

const CHUNK = 200;

const HEADER = `-- Local D1 dev seed for \`bun run db:seed\`.
--
-- GENERATED FILE — do not edit by hand. Regenerate with:
--   bun run --cwd cire/db seed:generate
-- The single source of truth is cire/db/seed/data/ (wedding.ts, events.ts,
-- guests.ts, customisations.ts, hosts.ts, entitlements.ts, rsvps.ts and the
-- synthetic households in households.ts). cire/api/src/db/setup.ts#seedDb reads
-- the first three, so the test fixtures and this SQL can no longer drift.
-- seed.test.ts fails CI on drift.
--
-- Re-runnable — every INSERT uses \`OR IGNORE\`, so a row whose primary key or
-- unique index is already taken is skipped. \`OR IGNORE\` does not cover a
-- foreign-key failure or a trigger's RAISE: a row that references a row the
-- database may hold under another id (a migration backfilled it, a tester made
-- it, a unique index skipped the seed's own) finds it by query. The last
-- section moves the dates of rows already there; to pick up any other edit to
-- existing rows, use \`bun run db:reset\` instead which wipes local D1 state
-- then re-pushes + re-seeds.`;

const RULE = "-- ────────────────────────────────────────────────────────────────────────────";

function section(title: string, body: string): string {
  return `${RULE}
-- ${title}
${RULE}

${body}`;
}

function chunkedInsert(table: string, columns: string, rows: readonly string[]): string {
  const statements: string[] = [];
  for (let i = 0; i < rows.length; i += CHUNK) {
    statements.push(
      `INSERT OR IGNORE INTO ${table} (\n  ${columns}\n) VALUES\n${rows.slice(i, i + CHUNK).join(",\n")};`,
    );
  }
  return statements.join("\n\n");
}

function weddingBlock(): string {
  return section(
    "Sample wedding (local dev only)",
    `-- Migration 0006 seeded \`wed_bootstrap\`, but migration 0015 deletes it (prod
-- starts clean — every real OSN user creates their own weddings). So the local
-- dev seed now owns its sample wedding row outright instead of relying on the
-- migration's seeded row. Its owner is a seat in the seats block below,
-- held by the fixed dev id \`${DEV_OWNER_PROFILE_ID}\` (DEV_OWNER_PROFILE_ID in
-- cire/db/seed/data/wedding.ts); repoint that seat at a real account after
-- seeding via CIRE_DEV_OWNER_PROFILE_ID (see scripts/cire-db-seed.sh). The
-- events/families below are FK-scoped to it.
--
-- The profile columns (month, guest estimate, currency, budget, RSVP deadline)
-- are set rather than left NULL: an organiser fills them in early, and every
-- planning surface reads as "not started" without them.
--
-- The tier is \`${bootstrapWedding.tier}\`, comped: on Ivory every paid module
-- sits locked, and a dev tier has no payment provider to buy one with.
INSERT OR IGNORE INTO weddings (
  id, slug, display_name, code_style,
  wedding_month, guest_count_estimate, currency, budget_total_minor,
  rsvp_deadline, rsvp_deadline_timezone,
  tier, tier_source, tier_granted_by,
  created_at, updated_at
) VALUES (
  ${sql(bootstrapWedding.id)}, ${sql(bootstrapWedding.slug)}, ${sql(bootstrapWedding.displayName)}, ${sql(bootstrapWedding.codeStyle)},
  ${sql(bootstrapWedding.weddingMonth)}, ${bootstrapWedding.guestCountEstimate}, ${sql(bootstrapWedding.currency)}, ${bootstrapWedding.budgetTotalMinor},
  ${sql(bootstrapWedding.rsvpDeadline)}, ${sql(bootstrapWedding.rsvpDeadlineTimezone)},
  ${sql(bootstrapWedding.tier)}, ${sql(bootstrapWedding.tierSource)}, ${sql(bootstrapWedding.tierGrantedBy)},
  unixepoch(), unixepoch()
);`,
  );
}

function eventsBlock(): string {
  const rows = Object.values(events).map((event) => {
    const palette = JSON.stringify(
      event.dressCodePalette.map((swatch) => ({ name: swatch.name, color: swatch.color })),
    );
    return `  (
    ${sql(event.id)}, ${sql(bootstrapWedding.id)}, ${sql(event.slug)}, ${sql(event.name)},
    ${sql(event.description)},
    ${sql(event.startAt)}, ${sql(event.endAt)}, ${sql(event.timezone)},
    ${sql(event.address)},
    ${sql(event.dressCodeDescription)},
    ${sql(palette)},
    ${sql(event.pinterestUrl)},
    ${sql(event.mapsUrl)},
    ${event.sortOrder},
    ${sql(event.eventImageKey)},
    ${sql(JSON.stringify(event.eventImageCrop))},
    unixepoch(), unixepoch()
  )`;
  });

  return section(
    `Events (${rows.length}) — Oct–Nov 2027, Sydney`,
    `-- All events/families are scoped to the sample wedding above (\`${bootstrapWedding.id}\`).
-- The wedding_id column is NOT NULL with an FK, so the seed supplies it
-- explicitly.
--
-- \`event_image_key\` is an R2 object KEY, not a URL. The bytes must exist in the
-- tier's bucket or the card renders a broken image — upload them once with
-- \`bun run --cwd cire/db assets:seed:dev\`.
INSERT OR IGNORE INTO events (
  id, wedding_id, slug, name, description,
  start_at, end_at, timezone, address,
  dress_code_description, dress_code_palette,
  pinterest_url, maps_url, sort_order,
  event_image_key, event_image_crop,
  created_at, updated_at
) VALUES
${rows.join(",\n")};`,
  );
}

function customisationBlock(): string {
  const c = customisation;
  return section(
    "Invite customisation — copy, images, palette, typography",
    `-- One row per wedding (wedding_id is the primary key). Without it the guest
-- site falls back to placeholder copy and renders no images, which is what a
-- wedding looks like in the first ten minutes and never again.
INSERT OR IGNORE INTO wedding_invite_customisations (
  wedding_id,
  hero_title, hero_subtitle,
  story_eyebrow, story_heading, story_body,
  details_eyebrow, details_heading,
  welcome_message, footer_message,
  hero_image_key, story_image_key, footer_image_key,
  hero_image_crop, hero_image_crop_mobile, story_image_crop, footer_image_crop,
  hero_blur, hero_title_backdrop_opacity, hero_title_backdrop_blur,
  theme_heading_font, theme_body_font, theme_heading_size,
  theme_heading_weight, theme_heading_style, theme_body_weight, theme_body_style,
  palette_preset, palette_ground, palette_card, palette_ink, palette_gilt, palette_bloom,
  hero_tone, story_tone, details_tone, welcome_tone,
  invite_message, frame_id,
  updated_at, images_updated_at
) VALUES (
  ${sql(bootstrapWedding.id)},
  ${sql(c.heroTitle)}, ${sql(c.heroSubtitle)},
  ${sql(c.storyEyebrow)}, ${sql(c.storyHeading)},
  ${sql(c.storyBody)},
  ${sql(c.detailsEyebrow)}, ${sql(c.detailsHeading)},
  ${sql(c.welcomeMessage)},
  ${sql(c.footerMessage)},
  ${sql(c.heroImageKey)}, ${sql(c.storyImageKey)}, ${sql(c.footerImageKey)},
  ${sql(JSON.stringify(c.heroImageCrop))}, ${sql(JSON.stringify(c.heroImageCropMobile))}, ${sql(JSON.stringify(c.storyImageCrop))}, ${sql(JSON.stringify(c.footerImageCrop))},
  ${c.heroBlur}, ${c.heroTitleBackdropOpacity}, ${c.heroTitleBackdropBlur},
  ${sql(c.themeHeadingFont)}, ${sql(c.themeBodyFont)}, ${sql(c.themeHeadingSize)},
  ${sql(c.themeHeadingWeight)}, ${sql(c.themeHeadingStyle)}, ${sql(c.themeBodyWeight)}, ${sql(c.themeBodyStyle)},
  ${sql(c.palettePreset)}, ${sql(c.paletteGround)}, ${sql(c.paletteCard)}, ${sql(c.paletteInk)}, ${sql(c.paletteGilt)}, ${sql(c.paletteBloom)},
  ${sql(c.heroTone)}, ${sql(c.storyTone)}, ${sql(c.detailsTone)}, ${sql(c.welcomeTone)},
  ${sql(c.inviteMessage)}, ${sql(c.frameId)},
  unixepoch(), unixepoch()
);`,
  );
}

function hostsBlock(): string {
  const rows = hosts.map(
    (host) =>
      `  (${sql(host.id)}, ${sql(bootstrapWedding.id)}, ${sql(host.osnProfileId)}, ${sql(DEV_OWNER_PROFILE_ID)}, ${sql(host.role)}, unixepoch())`,
  );
  return section(
    `Seats (${rows.length})`,
    `-- The first seat is the OWNER — ownership is a seat with role 'owner'. The
-- rest are the people the owner shared the wedding with, all added BY the
-- owner.
INSERT OR IGNORE INTO wedding_hosts (id, wedding_id, osn_profile_id, added_by_osn_profile_id, role, created_at) VALUES
${rows.join(",\n")};`,
  );
}

function entitlementsBlock(): string {
  const rows = entitlements.map(
    (e) =>
      `  (${sql(bootstrapWedding.id)}, ${sql(e.entitlement)}, ${sql(e.source)}, unixepoch(), ${sql(e.grantedBy)}, NULL)`,
  );
  return section(
    `Entitlements (${rows.length})`,
    `-- All \`comp\`: no payment provider is wired up on a dev tier. The tier above
-- already includes premium templates; the row is here so a tester who lowers
-- the tier by hand still has one to find.
INSERT OR IGNORE INTO wedding_entitlements (wedding_id, entitlement, source, granted_at, granted_by, provider_ref) VALUES
${rows.join(",\n")};`,
  );
}

function familyRow(family: SeedFamily): string {
  return `  (${sql(family.id)}, ${sql(bootstrapWedding.id)}, ${sql(family.publicId)}, ${sql(family.familyName)}, unixepoch(), unixepoch())`;
}

const FAMILY_COLUMNS = "id, wedding_id, public_id, family_name, created_at, updated_at";
const GUEST_COLUMNS = "id, family_id, first_name, last_name, sort_order, created_at, updated_at";
const RSVP_COLUMNS =
  "id, guest_id, event_id, status, dietary, dietary_presets, dietary_consent_at, dietary_consent_version, consent_source, created_at";

function familiesBlock(): string {
  const rows = guests.map(familyRow);
  return section(
    `Families (${rows.length}) — stable UUIDs so dev links don't drift between seeds`,
    `INSERT OR IGNORE INTO families (${FAMILY_COLUMNS}) VALUES
${rows.join(",\n")};`,
  );
}

function guestsBlock(): string {
  const rows: string[] = [];
  for (const family of guests) {
    rows.push(`  -- ${family.familyName}`);
    family.guests.forEach((guest, index) => {
      rows.push(
        `  (${sql(guest.id)}, ${sql(family.id)}, ${sql(guest.firstName)}, ${sql(guest.lastName)}, ${index}, unixepoch(), unixepoch())`,
      );
    });
  }
  const total = guests.reduce((n, f) => n + f.guests.length, 0);
  const body = renderCommentedValueRows(rows);
  return section(
    `Guests (${total})`,
    `INSERT OR IGNORE INTO guests (${GUEST_COLUMNS}) VALUES
${body};`,
  );
}

function renderCommentedValueRows(lines: readonly string[]): string {
  const valueIndices = lines
    .map((line, i) => ({ line, i }))
    .filter(({ line }) => !line.trimStart().startsWith("--"))
    .map(({ i }) => i);
  const lastValue = valueIndices.at(-1);
  return lines
    .map((line, i) => {
      const isComment = line.trimStart().startsWith("--");
      if (isComment) return `${line}\n`;
      const suffix = i === lastValue ? "" : ",\n";
      return `${line}${suffix}`;
    })
    .join("");
}

function guestEventsBlock(): string {
  const lines: string[] = [];
  for (const family of guests) {
    for (const guest of family.guests) {
      lines.push(`  -- ${guest.firstName}: ${describeEvents(guest.events)}`);
      for (const eventId of guest.events) {
        lines.push(`  (${sql(guest.id)}, ${sql(eventId)})`);
      }
    }
  }
  const body = renderCommentedValueRows(lines);
  return section(
    "Event invitations",
    `INSERT OR IGNORE INTO guest_events (guest_id, event_id) VALUES
${body};`,
  );
}

const SEED_CHAIRS_SQL = `WITH RECURSIVE chair(table_id, n, capacity) AS (
  SELECT id, 0, capacity FROM seating_tables
  WHERE wedding_id = ${sql(bootstrapWedding.id)} AND capacity > 0
  UNION ALL
  SELECT table_id, n + 1, capacity FROM chair WHERE n + 1 < capacity
), free_chair AS (
  SELECT chair.table_id, chair.n,
    row_number() OVER (PARTITION BY chair.table_id ORDER BY chair.n) AS rank
  FROM chair
  WHERE NOT EXISTS (
    SELECT 1 FROM seating_assignments AS held
    WHERE held.table_id = chair.table_id AND held.seat = chair.n
  )
), waiting AS (
  SELECT waiting_row.plan_id, waiting_row.guest_id, waiting_row.table_id,
    row_number() OVER (PARTITION BY waiting_row.table_id ORDER BY waiting_row.guest_id) AS rank
  FROM seating_assignments AS waiting_row
  JOIN seating_tables AS waiting_table ON waiting_table.id = waiting_row.table_id
  WHERE waiting_table.wedding_id = ${sql(bootstrapWedding.id)} AND waiting_row.seat IS NULL
), pick AS (
  SELECT waiting.plan_id, waiting.guest_id, free_chair.n
  FROM waiting
  JOIN free_chair ON free_chair.table_id = waiting.table_id AND free_chair.rank = waiting.rank
)
UPDATE seating_assignments SET seat = pick.n
FROM pick
WHERE seating_assignments.plan_id = pick.plan_id
  AND seating_assignments.guest_id = pick.guest_id
  AND seating_assignments.seat IS NULL;`;

function seatingBlock(): string {
  const planRows = seatingPlans.map(
    (p) => `  (
    ${sql(p.id)}, ${sql(bootstrapWedding.id)}, ${sql(p.eventId)}, ${sql(p.name)},
    ${p.selected ? 1 : 0}, unixepoch(), unixepoch()
  )`,
  );
  const planOf = (t: { planId: string; eventId: string }) =>
    `COALESCE(
      (SELECT id FROM seating_plans WHERE id = ${sql(t.planId)} AND event_id = ${sql(t.eventId)}),
      (SELECT id FROM seating_plans WHERE event_id = ${sql(t.eventId)} AND selected = 1)
    )`;
  const orNull = (n: number | null) => (n === null ? "NULL" : String(n));
  const tableRows = seatingTables.map(
    (t) => `  (
    ${sql(t.id)}, ${sql(bootstrapWedding.id)}, ${sql(t.eventId)},
    ${planOf(t)},
    ${sql(t.name)}, ${t.capacity}, ${t.sortOrder}, ${sql(t.kind)}, ${orNull(t.seatsA)},
    ${orNull(t.xCm)}, ${orNull(t.yCm)}, unixepoch(), unixepoch()
  )`,
  );
  const seatRows = seats.map(
    (s) =>
      `  (${sql(s.tableId)}, (SELECT plan_id FROM seating_tables WHERE id = ${sql(s.tableId)}), ${sql(s.eventId)}, ${sql(s.guestId)}, unixepoch())`,
  );
  const featureRows = seatingFeatures.map(
    (f) => `  (
    ${sql(f.id)}, ${sql(bootstrapWedding.id)},
    ${planOf(f)},
    ${sql(f.kind)}, ${sql(f.name)}, ${f.xCm}, ${f.yCm}, ${f.widthCm}, ${f.lengthCm},
    unixepoch(), unixepoch()
  )`,
  );
  return section(
    `Seating chart (${planRows.length} plans, ${tableRows.length} tables, ${seatRows.length} seats, ${featureRows.length} features) — the Reception`,
    `-- After the invitations: a seat's foreign key names its guest's invitation
-- to the event, and its table's event and plan. Every row names its plan.
-- Tables, seats and features find their plan by query, never by the seed's
-- id alone: the plan a database holds may not be the seed's, and a row naming
-- a plan of another event aborts the import, OR IGNORE or not. Seats go in
-- with no chair; the last statement gives each the lowest free one, so a
-- chart testers rearranged never trips the one-guest-a-chair guard.
INSERT OR IGNORE INTO seating_plans (
  id, wedding_id, event_id, name,
  selected, created_at, updated_at
) VALUES
${planRows.join(",\n")};

INSERT OR IGNORE INTO seating_tables (
  id, wedding_id, event_id, plan_id, name,
  capacity, sort_order, kind, seats_a, x_cm, y_cm, created_at, updated_at
) VALUES
${tableRows.join(",\n")};

INSERT OR IGNORE INTO seating_assignments (table_id, plan_id, event_id, guest_id, created_at) VALUES
${seatRows.join(",\n")};

INSERT OR IGNORE INTO seating_features (
  id, wedding_id, plan_id, kind, name, x_cm, y_cm, width_cm, length_cm, created_at, updated_at
) VALUES
${featureRows.join(",\n")};

${SEED_CHAIRS_SQL}`,
  );
}

function rsvpRow(rsvp: SeedRsvp): string {
  const hasDietaryData = rsvp.dietary !== "" || rsvp.dietaryPresets !== "";
  const consentAt = hasDietaryData ? daysAgo(rsvp.daysAgo) : "NULL";
  const version =
    rsvp.consentSource === "organiser_attested"
      ? ORGANISER_DIETARY_CONSENT_VERSION
      : DIETARY_CONSENT_VERSION;
  const consentVersion = hasDietaryData ? sql(version) : "NULL";
  return `  (${sql(rsvp.id)}, ${sql(rsvp.guestId)}, ${sql(rsvp.eventId)}, ${sql(rsvp.status)}, ${sql(rsvp.dietary)}, ${sql(rsvp.dietaryPresets)}, ${consentAt}, ${consentVersion}, ${sql(rsvp.consentSource)}, ${daysAgo(rsvp.daysAgo)})`;
}

function rsvpsBlock(): string {
  const rows = rsvps.map(rsvpRow);
  return section(
    `Replies (${rows.length}) — the canonical families`,
    `-- Covers every axis the read paths branch on: all three statuses, dietary text
-- present and absent, and both consent sources. The Placeholder family
-- (TESTFOR-JOY-DD44) is deliberately left reply-free — it is the manual smoke-test
-- code, so its invite must still open on a blank RSVP form.
INSERT OR IGNORE INTO rsvps (${RSVP_COLUMNS}) VALUES
${rows.join(",\n")};`,
  );
}

function syntheticFamiliesBlock(): string {
  const rows = syntheticFamilies.map(familyRow);
  return section(
    `Synthetic households (${rows.length}) — brings the list to production scale`,
    `-- Invented people, generated deterministically by cire/db/seed/data/households.ts.
-- Not one row is derived from a real guest list. They exist because the four
-- canonical families are six guests between them, and at six guests every
-- pagination, export, summary and N+1 query looks fine.
${chunkedInsert("families", FAMILY_COLUMNS, rows)}`,
  );
}

function syntheticGuestsBlock(): string {
  const rows: string[] = [];
  for (const family of syntheticFamilies) {
    family.guests.forEach((guest, index) => {
      rows.push(
        `  (${sql(guest.id)}, ${sql(family.id)}, ${sql(guest.firstName)}, ${sql(guest.lastName)}, ${index}, unixepoch(), unixepoch())`,
      );
    });
  }
  return section(`Synthetic guests (${rows.length})`, chunkedInsert("guests", GUEST_COLUMNS, rows));
}

function syntheticGuestEventsBlock(): string {
  const rows: string[] = [];
  for (const family of syntheticFamilies) {
    for (const guest of family.guests) {
      for (const eventId of guest.events) {
        rows.push(`  (${sql(guest.id)}, ${sql(eventId)})`);
      }
    }
  }
  return section(
    `Synthetic invitations (${rows.length})`,
    chunkedInsert("guest_events", "guest_id, event_id", rows),
  );
}

function syntheticRsvpsBlock(): string {
  const rows = syntheticRsvps.map(rsvpRow);
  return section(
    `Synthetic replies (${rows.length})`,
    `-- Roughly one household in seven has replied, which is where the live wedding
-- sits. The rest are outstanding, so every "who hasn't replied" surface has
-- something real to page through.
${chunkedInsert("rsvps", RSVP_COLUMNS, rows)}`,
  );
}

const SLUG_BY_ID = new Map<string, string>(Object.values(events).map((e) => [e.id, e.slug]));

function describeEvents(ids: readonly string[]): string {
  return ids.map((id) => SLUG_BY_ID.get(id) ?? id).join(" + ");
}

function budgetBlock(): string {
  const lines: readonly SeedBudgetItem[] = budgetItems;
  const rows = lines.map(
    (b, index) => `  (
    ${sql(b.id)}, ${sql(bootstrapWedding.id)}, ${sql(b.category)}, ${sql(b.name)},
    ${numOrNull(b.estimateMinor)}, ${numOrNull(b.quotedMinor)}, ${numOrNull(b.actualMinor)},
    ${numOrNull(b.unitPriceMinor ?? null)}, ${sqlOrNull(b.notes)}, ${index}, unixepoch(), unixepoch()
  )`,
  );
  return section(
    `Budget lines (${rows.length}) — estimates, quotes, actuals`,
    `-- \`category\` is a key from cire/api/src/lib/service-categories.ts; the Budget
-- HTTP schema validates writes against that same list, so a category invented
-- here would seed a row the organiser can read but never save.
INSERT OR IGNORE INTO budget_items (
  id, wedding_id, category, name,
  estimate_minor, quoted_minor, actual_minor,
  unit_price_minor, notes, sort_order, created_at, updated_at
) VALUES
${rows.join(",\n")};`,
  );
}

function paymentsBlock(): string {
  const rows: string[] = [];
  for (const b of budgetItems) {
    for (const p of b.payments) {
      const paidAt = p.paidDaysAgo === null ? "NULL" : daysAgo(p.paidDaysAgo);
      rows.push(
        `  (${sql(p.id)}, ${sql(b.id)}, ${sql(p.label)}, ${p.amountMinor}, ${sqlOrNull(p.dueAt)}, ${paidAt}, unixepoch())`,
      );
    }
  }
  return section(
    `Payments (${rows.length}) — deposits paid, balances outstanding`,
    `-- FK'd to the budget lines above, so this block must follow them. Both states
-- are seeded: \`paid_at\` set (settled) and NULL with a \`due_at\` (outstanding),
-- which is the split every payment summary in the module reads.
INSERT OR IGNORE INTO payments (
  id, budget_item_id, label, amount_minor, due_at, paid_at, created_at
) VALUES
${rows.join(",\n")};`,
  );
}

function tasksBlock(): string {
  const rows = tasks.map(
    (t) => `  (
    ${sql(t.id)}, ${sql(bootstrapWedding.id)}, ${sql(t.title)}, ${sqlOrNull(t.notes)},
    ${sql(t.timeframeBucket)}, ${sqlOrNull(t.dueAt)}, ${sql(t.status)}, ${t.sortOrder},
    unixepoch(), ${t.completedDaysAgo === null ? "NULL" : daysAgo(t.completedDaysAgo)}
  )`,
  );
  return section(
    `Checklist tasks (${rows.length}) — across every lead-time bucket`,
    `-- \`timeframe_bucket\` is a key from cire/api/src/lib/checklist-buckets.ts.
-- \`sort_order\` restarts at 0 in each bucket — it orders within a bucket, and
-- the reorder endpoint rewrites exactly that run.
INSERT OR IGNORE INTO tasks (
  id, wedding_id, title, notes,
  timeframe_bucket, due_at, status, sort_order,
  created_at, completed_at
) VALUES
${rows.join(",\n")};`,
  );
}

function taskAssigneesBlock(): string {
  const rows = taskAssignees.map(
    (a) => `  (${sql(a.taskId)}, ${sql(a.hostId)}, ${sql(bootstrapWedding.id)}, unixepoch())`,
  );
  return section(
    `Checklist task holders (${rows.length})`,
    `-- Each row pairs a task with a seat of the same wedding; both foreign keys
-- carry \`wedding_id\`, so a row naming another wedding's task or seat fails.
-- One second for every row: a task's holders read back by \`assigned_at\`, then
-- rowid, so the order here is the order the checklist shows them in.
INSERT OR IGNORE INTO task_assignees (task_id, host_id, wedding_id, assigned_at) VALUES
${rows.join(",\n")};`,
  );
}

function faqsBlock(): string {
  const rows = faqs.map(
    (f) => `  (
    ${sql(f.id)}, ${sql(bootstrapWedding.id)}, ${sql(f.question)}, ${sql(f.answer)},
    ${f.sortOrder}, unixepoch(), unixepoch()
  )`,
  );
  return section(
    `Invite FAQ (${rows.length}) — shown under the events once a household claims`,
    `-- The section's switch (\`wedding_invite_customisations.faq_visible\`) is left at
-- its column default, on. \`sort_order\` is dense from 0, as the reorder endpoint
-- writes it.
INSERT OR IGNORE INTO wedding_faqs (
  id, wedding_id, question, answer, sort_order, created_at, updated_at
) VALUES
${rows.join(",\n")};`,
  );
}

function registrySettingsBlock(): string {
  const r = registrySettings;
  return section(
    "Registry settings — one row, and the guest-side publish gate",
    `-- \`published\` is the SECOND gate on the guest registry: the guest read needs
-- both this flag AND a wedding on Gold or above (the comped tier above), so a
-- wedding on a paid tier with no row still 404s the guest page.
--
-- Cash gifts stay off. They need a connected Stripe account, and a registry is
-- fully usable as an honour-system list without one.
INSERT OR IGNORE INTO registry_settings (
  wedding_id, published, headline, message,
  cash_gifts_enabled, shipping_address, shipping_visible_from,
  created_at, updated_at
) VALUES (
  ${sql(bootstrapWedding.id)}, ${r.published ? 1 : 0}, ${sql(r.headline)},
  ${sql(r.message)},
  ${r.cashGiftsEnabled ? 1 : 0}, ${sql(r.shippingAddress)}, ${sqlOrNull(r.shippingVisibleFrom)},
  unixepoch(), unixepoch()
);`,
  );
}

function registryItemsBlock(): string {
  const rows = registryItems.map(
    (i) => `  (
    ${sql(i.id)}, ${sql(bootstrapWedding.id)}, ${sql(i.kind)}, ${sql(i.title)},
    ${sqlOrNull(i.description)},
    ${sqlOrNull(i.externalUrl)},
    ${numOrNull(i.priceMinor)}, ${i.quantityWanted}, ${sqlOrNull(i.category)},
    ${numOrNull(i.targetMinor)}, ${"allowPartial" in i && i.allowPartial ? 1 : 0}, ${i.sortOrder},
    unixepoch(), unixepoch()
  )`,
  );
  return section(
    `Registry items (${rows.length})`,
    `-- \`image_key\` is left NULL on every row: it is an R2 object key, and a key
-- with no bytes behind it renders a broken image on both the organiser list and
-- the guest site. The link-preview path fills it in normally.
--
-- The last two rows are a cash fund with a goal and a group gift with a
-- target. Money gifts are off here, so both show in the organiser's list and
-- not on the guest page.
INSERT OR IGNORE INTO registry_items (
  id, wedding_id, kind, title, description,
  external_url, price_minor, quantity_wanted, category, target_minor, allow_partial,
  sort_order, created_at, updated_at
) VALUES
${rows.join(",\n")};`,
  );
}

function registryClaimsBlock(): string {
  const rows = registryClaims.map(
    (c) => `  (
    ${sql(c.id)}, ${sql(bootstrapWedding.id)}, ${sql(c.itemId)}, ${sql(c.familyId)},
    ${c.quantity}, ${sql(c.status)}, ${sqlOrNull(c.note)}, ${sqlOrNull(c.displayName)},
    ${c.thankedDaysAgo === null ? "NULL" : daysAgo(c.thankedDaysAgo)},
    ${c.thankedDaysAgo === null ? "NULL" : sql(DEV_OWNER_PROFILE_ID)},
    ${daysAgo(c.daysAgo)}, ${daysAgo(c.daysAgo)}
  )`,
  );
  return section(
    `Registry claims (${rows.length}) — the gift log`,
    `-- FK'd to the canonical households, so this block must follow the families
-- above. Gifts come from a HOUSEHOLD, not a guest — that is the unit the couple
-- thanks, and \`display_name\` overrides the household name when the giver is
-- someone the list does not name ("Auntie Ros").
INSERT OR IGNORE INTO registry_claims (
  id, wedding_id, item_id, family_id,
  quantity, status, note, display_name,
  thanked_at, thanked_by,
  created_at, updated_at
) VALUES
${rows.join(",\n")};`,
  );
}

function redateBlock(): string {
  const wedding = sql(bootstrapWedding.id);
  const redate = (table: string, column: string, id: string, due: string): string =>
    `UPDATE ${table} SET ${column} = ${sql(due)} WHERE id = ${sql(id)} AND ${column} = ${sql(previousDate(due))};`;
  const statements = [
    `UPDATE weddings SET wedding_month = ${sql(bootstrapWedding.weddingMonth)}, updated_at = unixepoch()
WHERE id = ${wedding} AND wedding_month = ${sql(previousDate(`${bootstrapWedding.weddingMonth}-28`).slice(0, 7))};`,
    `UPDATE weddings SET rsvp_deadline = ${sql(bootstrapWedding.rsvpDeadline)}, updated_at = unixepoch()
WHERE id = ${wedding} AND rsvp_deadline = ${sql(previousDate(bootstrapWedding.rsvpDeadline))};`,
    `UPDATE wedding_invite_customisations SET hero_subtitle = ${sql(customisation.heroSubtitle)}, updated_at = unixepoch()
WHERE wedding_id = ${wedding} AND hero_subtitle = ${sql(PREVIOUS_HERO_SUBTITLE)};`,
    ...Object.values(events).map(
      (
        e,
      ) => `UPDATE events SET start_at = ${sql(e.startAt)}, end_at = ${sql(e.endAt)}, updated_at = unixepoch()
WHERE id = ${sql(e.id)} AND start_at = ${sql(previousDate(e.startAt))} AND end_at = ${sql(previousDate(e.endAt))};`,
    ),
    ...tasks.flatMap((t) => (t.dueAt === null ? [] : [redate("tasks", "due_at", t.id, t.dueAt)])),
    ...budgetItems.flatMap((b) =>
      b.payments.flatMap((p) =>
        p.dueAt === null ? [] : [redate("payments", "due_at", p.id, p.dueAt)],
      ),
    ),
  ];
  return section(
    "Dates moved on from an earlier seed",
    `-- A dev database is never reset, and \`OR IGNORE\` skips the rows it holds, so
-- these move the sample wedding's dates there. Each one matches the value the
-- seed wrote before: a date a tester changed stays, and a database seeded with
-- the dates above changes nothing.
${statements.join("\n")}`,
  );
}

export function generateSeedSql(): string {
  return `${[
    HEADER,
    "",
    weddingBlock(),
    "",
    eventsBlock(),
    "",
    customisationBlock(),
    "",
    hostsBlock(),
    "",
    entitlementsBlock(),
    "",
    budgetBlock(),
    "",
    paymentsBlock(),
    "",
    tasksBlock(),
    "",
    taskAssigneesBlock(),
    "",
    faqsBlock(),
    "",
    registrySettingsBlock(),
    "",
    registryItemsBlock(),
    "",
    familiesBlock(),
    "",
    guestsBlock(),
    "",
    guestEventsBlock(),
    "",
    seatingBlock(),
    "",
    rsvpsBlock(),
    "",
    registryClaimsBlock(),
    "",
    syntheticFamiliesBlock(),
    "",
    syntheticGuestsBlock(),
    "",
    syntheticGuestEventsBlock(),
    "",
    syntheticRsvpsBlock(),
    "",
    redateBlock(),
  ].join("\n")}\n`;
}

if (import.meta.main) {
  const { writeFileSync } = await import("node:fs");
  writeFileSync(new URL("./dev-seed.sql", import.meta.url), generateSeedSql());
}

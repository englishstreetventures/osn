import { weddingInviteCustomisations } from "@cire/db";
import { GUEST_RSVP_CONSENT } from "@cire/dietary";
import { Temporal } from "@shared/temporal";
import { sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import { INVITE_IMAGE_SLOTS } from "../../src/schemas/invite";
import { SLOT_COLUMNS } from "../../src/services/invite";

/**
 * Every table whose rows belong to a wedding, reached from `weddings.id` by
 * `ON DELETE cascade` foreign keys, directly or through a parent. A purge of
 * the wedding must leave none of its rows in any of them.
 */
export const WEDDING_CHILD_TABLES = [
  "wedding_hosts",
  "families",
  "removed_households",
  "guests",
  "events",
  "guest_events",
  "rsvps",
  "rsvp_changes",
  "host_rsvp_notices",
  "sessions",
  "guest_account_links",
  "wedding_invite_customisations",
  "wedding_faqs",
  "imports",
  "tasks",
  "task_assignees",
  "task_template_dismissals",
  "budget_items",
  "payments",
  "vendors",
  "vendor_enquiries",
  "vendor_enquiry_sends",
  "wedding_entitlements",
  "registry_settings",
  "registry_items",
  "registry_claims",
  "registry_contributions",
  "registry_stripe_oauth_states",
  "registry_retired_accounts",
  "wedding_upgrade_purchases",
  "unlock_code_redemptions",
  "seating_plans",
  "seating_tables",
  "seating_assignments",
  "seating_copy_budget",
  "seating_layout_budget",
  "seating_features",
  "rsvp_questions",
  "rsvp_question_options",
  "rsvp_answers",
  "rsvp_household_answers",
  "run_of_show_items",
  "email_suppressions",
  "email_confirmations",
  "email_confirmation_asks",
  "guest_comms_log",
  "guest_mail_waiting",
] as const;

/** The household's claim code {@link fullWeddingStatements} writes. Upper
 *  case, as the claim route normalises what a guest types. */
export const fullWeddingCode = (id: string): string => `CODE-${id.toUpperCase()}`;

function assetKeys(id: string): { slots: string[]; event: string; registry: string } {
  return {
    slots: INVITE_IMAGE_SLOTS.map((slot) => `assets/${id}/${slot}-1`),
    event: `assets/${id}/event-1`,
    registry: `assets/${id}/registry-1`,
  };
}

/** The R2 keys {@link fullWeddingStatements} writes, by bucket. */
export function fullWeddingKeys(id: string): { sheets: string[]; assets: string[] } {
  const assets = assetKeys(id);
  return {
    sheets: [
      `imports/imp_${id}/events.csv`,
      `imports/imp_${id}/guests.csv`,
      `imports/imp_${id}/before/events.csv`,
      `imports/imp_${id}/before/guests.csv`,
    ],
    assets: [...assets.slots, assets.event, assets.registry],
  };
}

const FULL_FRAME_CROP = JSON.stringify({ x: 0, y: 0, w: 1, h: 1 });

function slotCells(id: string): { columns: SQL; values: SQL } {
  const keys = assetKeys(id).slots;
  const columns: SQL[] = [];
  const values: SQL[] = [];
  for (const [i, slot] of INVITE_IMAGE_SLOTS.entries()) {
    const cols = SLOT_COLUMNS[slot];
    const cells: [keyof typeof weddingInviteCustomisations.$inferInsert, string][] = [
      [cols.key, keys[i]!],
      [cols.crop, FULL_FRAME_CROP],
    ];
    if (cols.cropMobile) cells.push([cols.cropMobile, FULL_FRAME_CROP]);
    for (const [column, value] of cells) {
      columns.push(sql`${sql.identifier(weddingInviteCustomisations[column].name)}`);
      values.push(sql`${value}`);
    }
  }
  return { columns: sql.join(columns, sql`, `), values: sql.join(values, sql`, `) };
}

/**
 * Insert statements for a wedding with one row in every one of
 * {@link WEDDING_CHILD_TABLES}, an R2 key in every key column, a settled
 * upgrade's `platform_sales` row (which has no foreign key), the unlock code
 * its redemption spent (outside the cascade, like the sale), and the shared
 * directory listing its enquiry names. Statements, not writes, so the same
 * fixture serves bun:sqlite (`db.run` returns at once) and D1 (`await
 * db.run`). `deletedAt` soft-deletes it; `owner` is the deleting owner.
 */
export function fullWeddingStatements(
  id: string,
  opts: { deletedAt?: Temporal.Instant | null; owner?: string; now?: Temporal.Instant } = {},
): SQL[] {
  const now = opts.now ?? Temporal.Now.instant();
  const s = Math.floor(now.epochMilliseconds / 1000);
  const owner = opts.owner ?? `usr_owner_${id}`;
  const deletedAt =
    opts.deletedAt === undefined || opts.deletedAt === null
      ? null
      : Math.floor(opts.deletedAt.epochMilliseconds / 1000);
  const deletedBy = deletedAt === null ? null : owner;
  const keys = fullWeddingKeys(id);
  const assets = assetKeys(id);
  const slots = slotCells(id);
  const fam = `fam_${id}`;
  const guest = `gst_${id}`;
  const event = `evt_${id}`;
  const item = `ritem_${id}`;
  const budget = `bud_${id}`;
  const dirVendor = `dv_${id}`;
  const vendor = `ven_${id}`;
  const purchase = `upg_${id}`;
  return [
    sql`INSERT INTO weddings (id, slug, display_name, tier, created_at, updated_at, deleted_at, deleted_by_osn_profile_id) VALUES (${id}, ${`slug-${id}`}, ${`Wedding ${id}`}, 'crimson', ${s}, ${s}, ${deletedAt}, ${deletedBy})`,
    sql`INSERT INTO wedding_hosts (id, wedding_id, osn_profile_id, added_by_osn_profile_id, role, created_at) VALUES (${`whost_${id}`}, ${id}, ${owner}, ${owner}, 'owner', ${s})`,
    sql`INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at) VALUES (${fam}, ${id}, ${fullWeddingCode(id)}, 'Family', ${s}, ${s})`,
    sql`INSERT INTO guests (id, family_id, first_name, created_at, updated_at, email, email_source, email_consent_at, email_consent_version, email_hash) VALUES (${guest}, ${fam}, 'Ada', ${s}, ${s}, 'ada@example.test', 'guest', ${s}, 'guest-email-2026-10-21', ${`hash_${id}`})`,
    sql`INSERT INTO email_suppressions (id, wedding_id, email_hash, guest_id, reason, created_at) VALUES (${`sup_${id}`}, ${id}, ${`hash_${id}`}, ${guest}, 'guest_removed', ${s})`,
    sql`INSERT INTO email_confirmations (wedding_id, email_hash, confirmed_at) VALUES (${id}, ${`hash_${id}`}, ${s})`,
    sql`INSERT INTO email_confirmation_asks (wedding_id, mailbox_hash, claim_id, requested_at, requests) VALUES (${id}, ${`hash_${id}`}, 'claim', ${s}, 1)`,
    sql`INSERT INTO guest_comms_log (id, wedding_id, guest_id, kind, result, reason, via_account, created_at) VALUES (${`gcl_${id}`}, ${id}, ${guest}, 'save_the_date', 'sent', NULL, 0, ${s})`,
    sql`INSERT INTO guest_mail_waiting (guest_id, kind, saved_at, send_id, attempts, next_at, created_at, unsure_since) VALUES (${guest}, 'address_saved', ${s}, ${`send_${id}`}, 0, ${s + 3600}, ${s}, ${s})`,
    sql`INSERT INTO events (id, wedding_id, slug, name, start_at, end_at, timezone, event_image_key) VALUES (${event}, ${id}, 'ceremony', 'Ceremony', '2027-01-01T10:00', '2027-01-01T11:00', 'UTC', ${assets.event})`,
    sql`INSERT INTO guest_events (guest_id, event_id) VALUES (${guest}, ${event})`,
    sql`INSERT INTO run_of_show_items (event_id, wedding_id, sort_order, time, label) VALUES (${event}, ${id}, 0, '16:00', 'Ceremony')`,
    sql`INSERT INTO seating_plans (id, wedding_id, event_id, name, selected, created_at, updated_at) VALUES (${`spl_${id}`}, ${id}, ${event}, 'Plan 1', 1, ${s}, ${s})`,
    sql`INSERT INTO seating_tables (id, wedding_id, event_id, plan_id, name, capacity, created_at, updated_at) VALUES (${`stb_${id}`}, ${id}, ${event}, ${`spl_${id}`}, 'Table 1', 8, ${s}, ${s})`,
    sql`INSERT INTO seating_assignments (table_id, plan_id, event_id, guest_id, created_at, seat) VALUES (${`stb_${id}`}, ${`spl_${id}`}, ${event}, ${guest}, ${s}, 0)`,
    sql`INSERT INTO seating_features (id, wedding_id, plan_id, kind, name, x_cm, y_cm, width_cm, length_cm, created_at, updated_at) VALUES (${`sft_${id}`}, ${id}, ${`spl_${id}`}, 'dance', 'Dance floor', 1400, 900, 500, 500, ${s}, ${s})`,
    sql`INSERT INTO seating_copy_budget (wedding_id, day, copied) VALUES (${id}, '2027-01-01', 2)`,
    sql`INSERT INTO seating_layout_budget (wedding_id, day, spent, write_token) VALUES (${id}, '2027-01-01', 5, 'tok')`,
    sql`INSERT INTO rsvps (id, guest_id, event_id, status, dietary_consent_at, dietary_consent_version, created_at) VALUES (${`rsvp_${id}`}, ${guest}, ${event}, 'attending', ${s}, ${GUEST_RSVP_CONSENT.version}, ${s})`,
    sql`INSERT INTO rsvp_questions (id, wedding_id, event_id, kind, scope, prompt, created_at, updated_at) VALUES (${`rq_${id}`}, ${id}, ${event}, 'meal', 'person', 'Main course', ${s}, ${s})`,
    sql`INSERT INTO rsvp_question_options (id, question_id, label, created_at) VALUES (${`rqo_${id}`}, ${`rq_${id}`}, 'Lamb', ${s})`,
    sql`INSERT INTO rsvp_answers (question_id, event_id, guest_id, option_id, answered_by, updated_at) VALUES (${`rq_${id}`}, ${event}, ${guest}, ${`rqo_${id}`}, 'guest', ${s})`,
    sql`INSERT INTO rsvp_household_answers (question_id, event_id, family_id, option_id, answered_by, updated_at) VALUES (${`rq_${id}`}, ${event}, ${fam}, ${`rqo_${id}`}, 'household', ${s})`,
    sql`INSERT INTO rsvp_changes (wedding_id, family_id, guest_id, kind, created_at) VALUES (${id}, ${fam}, ${guest}, 'attending', ${s})`,
    sql`INSERT INTO host_rsvp_notices (wedding_id, osn_profile_id, updated_at) VALUES (${id}, ${owner}, ${s})`,
    sql`INSERT INTO sessions (id, family_id, token, expires_at, created_at) VALUES (${`ses_${id}`}, ${fam}, ${`tok_${id}`}, ${s + 86_400}, ${s})`,
    sql`INSERT INTO guest_account_links (id, guest_id, family_id, wedding_id, osn_account_id, osn_profile_id, account_email, email_notice_version, mail_stopped_at, linked_at, updated_at) VALUES (${`gal_${id}`}, ${guest}, ${fam}, ${id}, 'acc_1', 'usr_guest', 'account@example.test', 'account-email-2026-12-15', ${s}, ${s}, ${s})`,
    sql`INSERT INTO wedding_invite_customisations (wedding_id, updated_at, story_heading, ${slots.columns}) VALUES (${id}, ${s}, 'Our story', ${slots.values})`,
    sql`INSERT INTO wedding_faqs (id, wedding_id, question, answer, created_at, updated_at) VALUES (${`faq_${id}`}, ${id}, 'Q', 'A', ${s}, ${s})`,
    sql`INSERT INTO imports (id, wedding_id, uploaded_at, format, events_r2_key, guests_r2_key, before_events_r2_key, before_guests_r2_key, summary, status) VALUES (${`imp_${id}`}, ${id}, ${s}, 'csv', ${keys.sheets[0]!}, ${keys.sheets[1]!}, ${keys.sheets[2]!}, ${keys.sheets[3]!}, '{}', 'applied')`,
    sql`INSERT INTO tasks (id, wedding_id, title, timeframe_bucket, created_at) VALUES (${`task_${id}`}, ${id}, 'Book', '12m', ${s})`,
    sql`INSERT INTO task_assignees (task_id, host_id, wedding_id, assigned_at) VALUES (${`task_${id}`}, ${`whost_${id}`}, ${id}, ${s})`,
    sql`INSERT INTO task_template_dismissals (wedding_id, template_id, template_item, dismissed_at) VALUES (${id}, 'starter', 'plan-outfits', ${s})`,
    sql`INSERT INTO budget_items (id, wedding_id, category, name, created_at, updated_at) VALUES (${budget}, ${id}, 'venue', 'Hall', ${s}, ${s})`,
    sql`INSERT INTO payments (id, budget_item_id, label, amount_minor, created_at) VALUES (${`pay_${id}`}, ${budget}, 'Deposit', 100, ${s})`,
    sql`INSERT INTO directory_vendors (id, name, created_at, updated_at) VALUES (${dirVendor}, 'Listing', ${s}, ${s})`,
    sql`INSERT INTO vendors (id, wedding_id, name, category, created_at, updated_at) VALUES (${vendor}, ${id}, 'Florist', 'florist', ${s}, ${s})`,
    sql`INSERT INTO vendor_enquiries (id, wedding_id, directory_vendor_id, vendor_id, created_by, last_message_at, created_at, updated_at) VALUES (${`enq_${id}`}, ${id}, ${dirVendor}, ${vendor}, ${owner}, ${s}, ${s}, ${s})`,
    sql`INSERT INTO vendor_enquiry_sends (wedding_id, directory_vendor_id, opened_at, email_at) VALUES (${id}, ${dirVendor}, ${s}, ${s})`,
    sql`INSERT INTO removed_households (wedding_id, public_id, household_id, name_key, created_at, removed_at) VALUES (${id}, ${`GONE-${id}`}, ${`gone_${id}`}, 'gone', ${s}, ${s})`,
    sql`INSERT INTO wedding_entitlements (wedding_id, entitlement, source, granted_at, granted_by) VALUES (${id}, 'registry', 'comp', ${s}, ${owner})`,
    sql`INSERT INTO registry_settings (wedding_id, created_at, updated_at, published) VALUES (${id}, ${s}, ${s}, 1)`,
    sql`INSERT INTO registry_items (id, wedding_id, title, image_key, created_at, updated_at) VALUES (${item}, ${id}, 'Vase', ${assets.registry}, ${s}, ${s})`,
    sql`INSERT INTO registry_claims (id, wedding_id, item_id, family_id, created_at, updated_at) VALUES (${`rclm_${id}`}, ${id}, ${item}, ${fam}, ${s}, ${s})`,
    sql`INSERT INTO registry_contributions (id, wedding_id, family_id, status, amount_minor, currency, created_at, updated_at) VALUES (${`rcon_${id}`}, ${id}, ${fam}, 'succeeded', 5000, 'AUD', ${s - 30 * 86_400}, ${s})`,
    sql`INSERT INTO registry_stripe_oauth_states (wedding_id, osn_profile_id, state_hash, expires_at, created_at) VALUES (${id}, ${owner}, ${`hash_${id}`}, ${s + 1_800}, ${s})`,
    sql`INSERT INTO registry_retired_accounts (id, wedding_id, stripe_account_id, stripe_account_type, retired_at, reason) VALUES (${`rra_${id}`}, ${id}, ${`acct_retired_${id}`}, 'express', ${s}, 'disconnected')`,
    sql`INSERT INTO wedding_upgrade_purchases (id, wedding_id, entitlement, status, created_by_osn_profile_id, created_at, updated_at) VALUES (${purchase}, ${id}, 'vendors', 'succeeded', ${owner}, ${s - 30 * 86_400}, ${s})`,
    sql`INSERT INTO platform_sales (id, purchase_id, entitlement, amount_minor, currency, settled_at) VALUES (${`sale_${id}`}, ${purchase}, 'vendors', 4900, 'AUD', ${s})`,
    sql`INSERT INTO unlock_codes (id, code_hash, tier, max_redemptions, redeemed_count, created_by, created_at) VALUES (${`ulc_${id}`}, ${`hash_${id}`}, 'crimson', 1, 1, 'script:ops', ${s})`,
    sql`INSERT INTO unlock_code_redemptions (id, code_id, wedding_id, redeemed_by_osn_profile_id, redeemed_at) VALUES (${`ulr_${id}`}, ${`ulc_${id}`}, ${id}, ${owner}, ${s})`,
  ];
}

import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";

import * as schema from "@cire/db";
import {
  DEV_OWNER_PROFILE_ID,
  DEV_OWNER_SEAT_ID,
  events as eventsData,
  guests as guestsData,
} from "@cire/db/seed";
import type { EnvelopeId } from "@cire/envelope";
import { GUEST_EMAIL_CONSENT, ORGANISER_EMAIL_ATTESTATION } from "@cire/guest-email";
import type { DesignId } from "@cire/invite-designs";
import { hashRecoveryCode } from "@shared/crypto/recovery";
import { LOCAL_SQLITE_BUSY_TIMEOUT_MS } from "@shared/db-utils";
import { and, eq, ne } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";

import { DEFAULT_RSVP_DEADLINE_TIMEZONE, resolveRsvpDeadline } from "../lib/rsvp-deadline";
import type { AssetsBucket } from "../services/invite-assets";
import type { Db } from "./index";

// Re-exported for the seed path + tests. The single source of truth lives in
// cire/db/seed/data/wedding.ts (DEV_OWNER_PROFILE_ID, DEV_OWNER_SEAT_ID) — see
// seedBootstrapWedding below. No real OSN profile exists in local dev or the
// test suite, so the seeded wedding's owner seat is held by this fixed dev id;
// sign in as it (or repoint the seat via CIRE_DEV_OWNER_PROFILE_ID) to see the
// sample wedding in the portal. Deployed tiers never run this seed — a real
// signed-in OSN user creates their own weddings via POST /api/organiser/weddings.
export { DEV_OWNER_PROFILE_ID, DEV_OWNER_SEAT_ID };

// LOCKSTEP CONTRACT: this DDL is a hand-maintained mirror of
// @cire/db's schema.ts and of the schema cire/db/migrations/ builds.
// Tests run against THIS string, not the migration files — any schema
// change must update all three together or tests will pass on a shape
// production rejects. Enforced mechanically by tests/db/ddl-lockstep.test.ts,
// which diffs this DDL and the Drizzle schema against the full migration chain.
//
// No `--` comments inside the string: d1-integration.test.ts splits it on `;`
// and prepares each chunk, and miniflare rejects a chunk whose leading lines
// are a comment ("SQL code did not contain a statement"). Explain a table here
// in JS, or in its migration file.
//
// `tasks.assigned_host_id` and its index are here and in the migrations but
// not in the Drizzle schema, so no statement the app sends names them; only the
// Worker before migration 0091 reads and writes the column, if it serves again.
// Dropped by englishstreetventures/osn#1636.
export const DDL = `
CREATE TABLE IF NOT EXISTS weddings (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  code_style TEXT NOT NULL DEFAULT 'secure',
  wedding_date TEXT,
  guest_count_estimate INTEGER,
  currency TEXT NOT NULL DEFAULT 'AUD',
  budget_total_minor INTEGER,
  rsvp_deadline TEXT,
  rsvp_deadline_timezone TEXT,
  updated_by_osn_profile_id TEXT,
  change_rev INTEGER NOT NULL DEFAULT 0,
  change_claim TEXT,
  change_claimed_at INTEGER,
  tier TEXT NOT NULL DEFAULT 'ivory',
  tier_source TEXT,
  tier_granted_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  deleted_by_osn_profile_id TEXT
);
CREATE INDEX IF NOT EXISTS weddings_created_at_idx ON weddings(created_at);
CREATE INDEX IF NOT EXISTS weddings_deleted_at_idx ON weddings(deleted_at) WHERE deleted_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS wedding_hosts (
  id TEXT PRIMARY KEY,
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  osn_profile_id TEXT NOT NULL,
  added_by_osn_profile_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'host',
  run_sheet_scope TEXT NOT NULL DEFAULT 'own',
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS wedding_hosts_wedding_profile_uniq ON wedding_hosts(wedding_id, osn_profile_id);
CREATE INDEX IF NOT EXISTS wedding_hosts_profile_idx ON wedding_hosts(osn_profile_id);
CREATE INDEX IF NOT EXISTS wedding_hosts_wedding_idx ON wedding_hosts(wedding_id);
CREATE UNIQUE INDEX IF NOT EXISTS wedding_hosts_id_wedding_unique ON wedding_hosts(id, wedding_id);

CREATE TABLE IF NOT EXISTS families (
  id TEXT PRIMARY KEY,
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  public_id TEXT NOT NULL UNIQUE,
  family_name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'guest',
  code_shared_at INTEGER,
  first_opened_at INTEGER,
  deactivated_at INTEGER,
  source TEXT NOT NULL DEFAULT 'import',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS families_wedding_idx ON families(wedding_id);
CREATE UNIQUE INDEX IF NOT EXISTS families_one_host_per_wedding ON families(wedding_id) WHERE kind = 'host';

CREATE TABLE IF NOT EXISTS guests (
  id TEXT PRIMARY KEY,
  family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL DEFAULT '',
  nickname TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  external_id TEXT,
  source TEXT NOT NULL DEFAULT 'import',
  plus_one_allowed INTEGER NOT NULL DEFAULT 0,
  plus_one_of_guest_id TEXT REFERENCES guests(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  email TEXT,
  email_source TEXT,
  email_consent_at INTEGER,
  email_consent_version TEXT,
  email_attested_by_osn_profile_id TEXT,
  email_hash TEXT
);
CREATE INDEX IF NOT EXISTS guests_family_id_sort_idx ON guests(family_id, sort_order);
CREATE UNIQUE INDEX IF NOT EXISTS guests_plus_one_of_uniq ON guests(plus_one_of_guest_id) WHERE plus_one_of_guest_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS email_suppressions (
  id TEXT PRIMARY KEY,
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  email_hash TEXT NOT NULL,
  guest_id TEXT REFERENCES guests(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS email_suppressions_seat_uniq ON email_suppressions(wedding_id, email_hash, guest_id);
CREATE INDEX IF NOT EXISTS email_suppressions_guest_idx ON email_suppressions(guest_id) WHERE guest_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  timezone TEXT NOT NULL,
  venue_name TEXT,
  address TEXT,
  getting_there TEXT,
  children_policy TEXT,
  plus_one_policy TEXT,
  guest_policy_note TEXT,
  dress_code_description TEXT,
  dress_code_palette TEXT,
  pinterest_url TEXT,
  maps_url TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  event_image_key TEXT,
  event_image_crop TEXT,
  created_at INTEGER,
  updated_at INTEGER
);
CREATE INDEX IF NOT EXISTS events_wedding_id_sort_idx ON events(wedding_id, sort_order);
CREATE UNIQUE INDEX IF NOT EXISTS events_wedding_slug_unique ON events(wedding_id, slug);
CREATE UNIQUE INDEX IF NOT EXISTS events_id_wedding_uniq ON events(id, wedding_id);

CREATE TABLE IF NOT EXISTS run_of_show_items (
  event_id TEXT NOT NULL,
  wedding_id TEXT NOT NULL,
  sort_order INTEGER NOT NULL,
  time TEXT NOT NULL,
  label TEXT NOT NULL,
  PRIMARY KEY (event_id, sort_order),
  FOREIGN KEY (event_id, wedding_id) REFERENCES events(id, wedding_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS guest_events (
  guest_id TEXT NOT NULL REFERENCES guests(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  PRIMARY KEY (guest_id, event_id)
);
CREATE INDEX IF NOT EXISTS guest_events_event_id_idx ON guest_events(event_id);

CREATE TABLE IF NOT EXISTS rsvps (
  id TEXT PRIMARY KEY,
  guest_id TEXT NOT NULL REFERENCES guests(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  dietary TEXT NOT NULL DEFAULT '',
  dietary_presets TEXT NOT NULL DEFAULT '',
  dietary_consent_at INTEGER,
  dietary_consent_version TEXT,
  consent_source TEXT NOT NULL DEFAULT 'guest',
  created_at INTEGER NOT NULL,
  submitted_by_guest_id TEXT REFERENCES guests(id) ON DELETE SET NULL,
  submitted_via_link INTEGER NOT NULL DEFAULT 0,
  recorded_by_osn_profile_id TEXT,
  dietary_attested_by_osn_profile_id TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS rsvps_guest_event_uniq ON rsvps(guest_id, event_id);
CREATE INDEX IF NOT EXISTS rsvps_event_id_idx ON rsvps(event_id);
CREATE INDEX IF NOT EXISTS rsvps_submitted_by_idx ON rsvps(submitted_by_guest_id) WHERE submitted_by_guest_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS rsvp_changes (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  guest_id TEXT NOT NULL,
  event_id TEXT,
  kind TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  actor_guest_id TEXT,
  actor_osn_profile_id TEXT
);
CREATE INDEX IF NOT EXISTS rsvp_changes_wedding_actor_idx ON rsvp_changes(wedding_id, actor_osn_profile_id);
CREATE INDEX IF NOT EXISTS rsvp_changes_created_at_idx ON rsvp_changes(created_at);
CREATE INDEX IF NOT EXISTS rsvp_changes_household_created_at_idx ON rsvp_changes(created_at) WHERE actor_osn_profile_id IS NULL;
CREATE INDEX IF NOT EXISTS rsvp_changes_family_idx ON rsvp_changes(family_id);

CREATE TABLE IF NOT EXISTS host_rsvp_notices (
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  osn_profile_id TEXT NOT NULL,
  seen_seq INTEGER NOT NULL DEFAULT 0,
  digest_seq INTEGER NOT NULL DEFAULT 0,
  digest_enabled INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (wedding_id, osn_profile_id)
);

CREATE TABLE IF NOT EXISTS owner_notice_budget (
  key TEXT NOT NULL,
  day TEXT NOT NULL,
  sent INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (key, day)
);

CREATE TABLE IF NOT EXISTS realtime_subscribe_budget (
  osn_profile_id TEXT NOT NULL,
  day TEXT NOT NULL,
  subscribes INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, osn_profile_id)
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  member_guest_id TEXT REFERENCES guests(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS sessions_family_idx ON sessions(family_id);
CREATE INDEX IF NOT EXISTS sessions_expires_idx ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS sessions_member_idx ON sessions(member_guest_id) WHERE member_guest_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS organiser_sessions (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  osn_profile_id TEXT NOT NULL,
  osn_sub TEXT NOT NULL,
  email TEXT,
  handle TEXT,
  display_name TEXT,
  avatar_url TEXT,
  profile_checked_at INTEGER,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS organiser_sessions_profile_idx ON organiser_sessions(osn_profile_id);
CREATE INDEX IF NOT EXISTS organiser_sessions_expires_idx ON organiser_sessions(expires_at);

CREATE TABLE IF NOT EXISTS guest_account_links (
  id TEXT PRIMARY KEY,
  guest_id TEXT NOT NULL REFERENCES guests(id) ON DELETE CASCADE,
  family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  osn_account_id TEXT NOT NULL,
  osn_profile_id TEXT NOT NULL,
  linked_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS guest_account_links_guest_uniq ON guest_account_links(guest_id);
CREATE UNIQUE INDEX IF NOT EXISTS guest_account_links_family_account_uniq ON guest_account_links(family_id, osn_account_id);
CREATE INDEX IF NOT EXISTS guest_account_links_account_idx ON guest_account_links(osn_account_id);
CREATE INDEX IF NOT EXISTS guest_account_links_family_idx ON guest_account_links(family_id);
CREATE INDEX IF NOT EXISTS guest_account_links_wedding_idx ON guest_account_links(wedding_id);
CREATE INDEX IF NOT EXISTS guest_account_links_profile_idx ON guest_account_links(osn_profile_id);

CREATE TABLE IF NOT EXISTS wedding_invite_customisations (
  wedding_id TEXT PRIMARY KEY REFERENCES weddings(id) ON DELETE CASCADE,
  hero_title TEXT,
  hero_subtitle TEXT,
  story_eyebrow TEXT,
  story_heading TEXT,
  story_body TEXT,
  details_eyebrow TEXT,
  details_heading TEXT,
  welcome_message TEXT,
  footer_message TEXT,
  hero_image_key TEXT,
  story_image_key TEXT,
  footer_image_key TEXT,
  hero_image_crop TEXT,
  story_image_crop TEXT,
  footer_image_crop TEXT,
  hero_image_crop_mobile TEXT,
  hero_blur INTEGER NOT NULL DEFAULT 28,
  hero_title_backdrop_opacity INTEGER NOT NULL DEFAULT 0,
  hero_title_backdrop_blur INTEGER NOT NULL DEFAULT 0,
  theme_heading_font TEXT,
  theme_body_font TEXT,
  theme_heading_size TEXT,
  theme_heading_weight TEXT,
  theme_heading_style TEXT,
  theme_body_weight TEXT,
  theme_body_style TEXT,
  palette_preset TEXT,
  palette_ground TEXT,
  palette_card TEXT,
  palette_ink TEXT,
  palette_gilt TEXT,
  palette_bloom TEXT,
  hero_tone TEXT,
  story_tone TEXT,
  details_tone TEXT,
  welcome_tone TEXT,
  invite_message TEXT,
  design_id TEXT NOT NULL DEFAULT 'classic',
  envelope_id TEXT,
  updated_at INTEGER NOT NULL,
  images_updated_at INTEGER,
  registry_eyebrow TEXT,
  registry_heading TEXT,
  registry_body TEXT,
  registry_tone TEXT,
  hero_visible INTEGER NOT NULL DEFAULT 1,
  story_visible INTEGER NOT NULL DEFAULT 1,
  footer_visible INTEGER NOT NULL DEFAULT 1,
  faq_visible INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS wedding_faqs (
  id TEXT PRIMARY KEY,
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS wedding_faqs_wedding_sort_idx ON wedding_faqs(wedding_id, sort_order, id);

CREATE TABLE IF NOT EXISTS imports (
  id TEXT PRIMARY KEY,
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  uploaded_at INTEGER NOT NULL,
  format TEXT NOT NULL,
  events_r2_key TEXT NOT NULL,
  guests_r2_key TEXT NOT NULL,
  summary TEXT NOT NULL,
  status TEXT NOT NULL,
  applied_at INTEGER,
  reverted_at INTEGER,
  kind TEXT NOT NULL DEFAULT 'import',
  before_events_r2_key TEXT,
  before_guests_r2_key TEXT
);
CREATE INDEX IF NOT EXISTS imports_wedding_uploaded_at_idx ON imports(wedding_id, uploaded_at);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  notes TEXT,
  timeframe_bucket TEXT NOT NULL,
  due_at TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  completed_at INTEGER,
  template_id TEXT,
  template_item TEXT,
  due_offset_days INTEGER,
  due_source TEXT NOT NULL DEFAULT 'manual',
  assigned_host_id TEXT REFERENCES wedding_hosts(id) ON DELETE SET NULL,
  run_at TEXT,
  run_timezone TEXT,
  event_id TEXT REFERENCES events(id) ON DELETE SET NULL,
  run_offset_minutes INTEGER,
  event_removed_at INTEGER
);
CREATE INDEX IF NOT EXISTS tasks_wedding_bucket_sort_idx ON tasks(wedding_id, timeframe_bucket, sort_order);
CREATE UNIQUE INDEX IF NOT EXISTS tasks_wedding_template_item_unique ON tasks(wedding_id, template_id, template_item) WHERE template_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS tasks_assigned_host_idx ON tasks(assigned_host_id) WHERE assigned_host_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS tasks_id_wedding_unique ON tasks(id, wedding_id);
CREATE INDEX IF NOT EXISTS tasks_event_idx ON tasks(event_id) WHERE event_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS task_assignees (
  task_id TEXT NOT NULL,
  host_id TEXT NOT NULL,
  wedding_id TEXT NOT NULL,
  assigned_at INTEGER NOT NULL,
  PRIMARY KEY (task_id, host_id),
  FOREIGN KEY (task_id, wedding_id) REFERENCES tasks(id, wedding_id) ON DELETE CASCADE,
  FOREIGN KEY (host_id, wedding_id) REFERENCES wedding_hosts(id, wedding_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS task_assignees_host_wedding_idx ON task_assignees(host_id, wedding_id);
CREATE INDEX IF NOT EXISTS task_assignees_wedding_task_idx ON task_assignees(wedding_id, task_id, assigned_at);

CREATE TABLE IF NOT EXISTS task_template_dismissals (
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  template_id TEXT NOT NULL,
  template_item TEXT NOT NULL,
  dismissed_at INTEGER NOT NULL,
  PRIMARY KEY (wedding_id, template_id, template_item)
);

CREATE TABLE IF NOT EXISTS budget_items (
  id TEXT PRIMARY KEY,
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  name TEXT NOT NULL,
  estimate_minor INTEGER,
  quoted_minor INTEGER,
  actual_minor INTEGER,
  unit_price_minor INTEGER,
  per_head_event_ids TEXT,
  notes TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS budget_items_wedding_category_sort_idx ON budget_items(wedding_id, category, sort_order);
CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  budget_item_id TEXT NOT NULL REFERENCES budget_items(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  amount_minor INTEGER NOT NULL,
  due_at TEXT,
  paid_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS payments_item_idx ON payments(budget_item_id);
CREATE TABLE IF NOT EXISTS directory_vendors (
  id TEXT PRIMARY KEY,
  owner_org_id TEXT,
  name TEXT NOT NULL,
  description TEXT,
  email TEXT,
  phone TEXT,
  website TEXT,
  instagram TEXT,
  location_text TEXT,
  price_band TEXT,
  price_min_minor INTEGER,
  price_max_minor INTEGER,
  listed TEXT NOT NULL DEFAULT 'draft',
  lead_forward_email TEXT,
  claimed_by_profile_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  review_org_id TEXT,
  review_profile_id TEXT,
  review_requested_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS directory_vendors_owner_uniq ON directory_vendors(owner_org_id);
CREATE UNIQUE INDEX IF NOT EXISTS directory_vendors_review_org_uniq ON directory_vendors(review_org_id);
CREATE INDEX IF NOT EXISTS directory_vendors_listed_name_idx ON directory_vendors(listed, name, id);
CREATE TABLE IF NOT EXISTS directory_vendor_categories (
  directory_vendor_id TEXT NOT NULL REFERENCES directory_vendors(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  PRIMARY KEY (directory_vendor_id, category)
);
CREATE TABLE IF NOT EXISTS vendors (
  id TEXT PRIMARY KEY,
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  directory_vendor_id TEXT,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'researching',
  contact_name TEXT,
  email TEXT,
  phone TEXT,
  notes TEXT,
  quoted_minor INTEGER,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS vendors_wedding_status_idx ON vendors(wedding_id, status, sort_order);
CREATE UNIQUE INDEX IF NOT EXISTS vendors_wedding_directory_uniq ON vendors(wedding_id, directory_vendor_id) WHERE directory_vendor_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS vendor_claims (
  id TEXT PRIMARY KEY,
  directory_vendor_id TEXT NOT NULL REFERENCES directory_vendors(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER
);
CREATE INDEX IF NOT EXISTS vendor_claims_vendor_idx ON vendor_claims(directory_vendor_id);
CREATE TABLE IF NOT EXISTS vendor_enquiries (
  id TEXT PRIMARY KEY,
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  directory_vendor_id TEXT NOT NULL,
  vendor_id TEXT NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
  zap_chat_id TEXT,
  pending_body TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  created_by TEXT NOT NULL,
  quoted_minor INTEGER,
  last_message_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  handoff_chat_id TEXT,
  routing TEXT NOT NULL DEFAULT 'thread',
  email_due_at INTEGER,
  email_carries_address INTEGER NOT NULL DEFAULT 0,
  emailed_at INTEGER,
  email_attempts INTEGER NOT NULL DEFAULT 0,
  email_failed_at INTEGER,
  handoff_until INTEGER,
  CONSTRAINT vendor_enquiries_routing_ck CHECK (routing in ('thread','email')),
  CONSTRAINT vendor_enquiries_email_due_ck CHECK (email_due_at IS NULL OR routing = 'email'),
  CONSTRAINT vendor_enquiries_email_failed_ck CHECK (email_failed_at IS NULL OR (email_due_at IS NULL AND emailed_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS vendor_enquiries_wedding_directory_uniq ON vendor_enquiries(wedding_id, directory_vendor_id);
CREATE INDEX IF NOT EXISTS vendor_enquiries_wedding_last_msg_idx ON vendor_enquiries(wedding_id, last_message_at, id);
CREATE INDEX IF NOT EXISTS vendor_enquiries_directory_last_msg_idx ON vendor_enquiries(directory_vendor_id, last_message_at, id);
CREATE INDEX IF NOT EXISTS vendor_enquiries_vendor_idx ON vendor_enquiries(vendor_id);
CREATE INDEX IF NOT EXISTS vendor_enquiries_buffered_idx ON vendor_enquiries(updated_at, id) WHERE status = 'open' AND routing = 'thread' AND zap_chat_id IS NULL AND pending_body IS NOT NULL;
CREATE INDEX IF NOT EXISTS vendor_enquiries_email_due_idx ON vendor_enquiries(updated_at, id) WHERE email_due_at IS NOT NULL;
CREATE TABLE IF NOT EXISTS wedding_entitlements (
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  entitlement TEXT NOT NULL,
  source TEXT NOT NULL,
  granted_at INTEGER NOT NULL,
  granted_by TEXT NOT NULL,
  provider_ref TEXT,
  PRIMARY KEY (wedding_id, entitlement)
);
CREATE TABLE IF NOT EXISTS registry_settings (
  wedding_id TEXT PRIMARY KEY REFERENCES weddings(id) ON DELETE CASCADE,
  published INTEGER NOT NULL DEFAULT 0,
  headline TEXT,
  message TEXT,
  cash_gifts_enabled INTEGER NOT NULL DEFAULT 0,
  shipping_address TEXT,
  shipping_visible_from TEXT,
  stripe_account_id TEXT,
  stripe_connected_by_osn_profile_id TEXT,
  stripe_account_type TEXT,
  stripe_connected_at INTEGER,
  stripe_account_generation INTEGER NOT NULL DEFAULT 0,
  stripe_charges_enabled INTEGER NOT NULL DEFAULT 0,
  stripe_payouts_enabled INTEGER NOT NULL DEFAULT 0,
  stripe_account_updated_at INTEGER,
  stripe_default_currency TEXT,
  stripe_deauthorized_at INTEGER,
  stripe_deauthorized_account_id TEXT,
  gift_summary_json TEXT,
  gift_summary_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS registry_settings_stripe_account_idx ON registry_settings(stripe_account_id) WHERE stripe_account_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS registry_stripe_oauth_states (
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  osn_profile_id TEXT NOT NULL,
  state_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (wedding_id, osn_profile_id)
);
CREATE INDEX IF NOT EXISTS registry_stripe_oauth_states_expires_idx ON registry_stripe_oauth_states(expires_at);
CREATE TABLE IF NOT EXISTS registry_retired_accounts (
  id TEXT PRIMARY KEY,
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  stripe_account_id TEXT NOT NULL,
  stripe_account_type TEXT,
  stripe_connected_at INTEGER,
  retired_at INTEGER NOT NULL,
  reason TEXT NOT NULL,
  released_at INTEGER,
  last_hand_back_at INTEGER,
  CONSTRAINT registry_retired_accounts_reason_ck CHECK (reason in ('handed_over','disconnected','replaced','holder_absent')),
  CONSTRAINT registry_retired_accounts_type_ck CHECK (stripe_account_type IS NULL OR stripe_account_type in ('express','standard'))
);
CREATE INDEX IF NOT EXISTS registry_retired_accounts_account_idx ON registry_retired_accounts(stripe_account_id);
CREATE INDEX IF NOT EXISTS registry_retired_accounts_wedding_idx ON registry_retired_accounts(wedding_id);
CREATE TABLE IF NOT EXISTS registry_items (
  id TEXT PRIMARY KEY,
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'product',
  title TEXT NOT NULL,
  description TEXT,
  image_key TEXT,
  image_crop TEXT,
  external_url TEXT,
  price_minor INTEGER,
  quantity_wanted INTEGER NOT NULL DEFAULT 1,
  allow_partial INTEGER NOT NULL DEFAULT 0,
  target_minor INTEGER,
  category TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CONSTRAINT registry_items_quantity_wanted_ck CHECK (quantity_wanted >= 1),
  CONSTRAINT registry_items_kind_ck CHECK (kind in ('product','cash_fund'))
);
CREATE INDEX IF NOT EXISTS registry_items_wedding_sort_idx ON registry_items(wedding_id, sort_order, id);
CREATE INDEX IF NOT EXISTS registry_items_wedding_image_idx ON registry_items(wedding_id, image_key);
CREATE TABLE IF NOT EXISTS registry_claims (
  id TEXT PRIMARY KEY,
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES registry_items(id) ON DELETE CASCADE,
  family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  quantity INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'reserved',
  note TEXT,
  display_name TEXT,
  thanked_at INTEGER,
  thanked_by TEXT,
  note_hidden_at INTEGER,
  note_hidden_by_osn_profile_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CONSTRAINT registry_claims_quantity_ck CHECK (quantity >= 1 and quantity <= 99),
  CONSTRAINT registry_claims_status_ck CHECK (status in ('reserved','purchased','released'))
);
CREATE UNIQUE INDEX IF NOT EXISTS registry_claims_item_family_uniq ON registry_claims(item_id, family_id);
CREATE INDEX IF NOT EXISTS registry_claims_wedding_created_idx ON registry_claims(wedding_id, created_at);
CREATE INDEX IF NOT EXISTS registry_claims_family_idx ON registry_claims(family_id);
CREATE INDEX IF NOT EXISTS registry_claims_item_status_idx ON registry_claims(item_id, status, family_id, quantity);
CREATE INDEX IF NOT EXISTS registry_claims_wedding_item_status_idx ON registry_claims(wedding_id, item_id, status, quantity);
CREATE TABLE IF NOT EXISTS registry_contributions (
  id TEXT PRIMARY KEY,
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  item_id TEXT REFERENCES registry_items(id) ON DELETE SET NULL,
  item_title TEXT,
  family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending',
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL,
  primary_amount_minor INTEGER,
  primary_currency TEXT,
  fx_rate TEXT,
  fx_rate_at INTEGER,
  refunded_amount_minor INTEGER,
  stripe_checkout_session_id TEXT UNIQUE,
  stripe_payment_intent_id TEXT,
  stripe_account_id TEXT,
  stripe_account_type TEXT,
  message TEXT,
  display_name TEXT,
  thanked_at INTEGER,
  thanked_by TEXT,
  note_hidden_at INTEGER,
  note_hidden_by_osn_profile_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CONSTRAINT registry_contributions_currency_ck CHECK (length(currency) = 3),
  CONSTRAINT registry_contributions_primary_currency_ck CHECK (primary_currency is null or length(primary_currency) = 3)
);
CREATE INDEX IF NOT EXISTS registry_contributions_wedding_created_idx ON registry_contributions(wedding_id, created_at);
CREATE INDEX IF NOT EXISTS registry_contributions_item_idx ON registry_contributions(item_id);
CREATE INDEX IF NOT EXISTS registry_contributions_family_idx ON registry_contributions(family_id);
CREATE INDEX IF NOT EXISTS registry_contributions_payment_intent_idx ON registry_contributions(stripe_payment_intent_id);
CREATE INDEX IF NOT EXISTS registry_contributions_account_status_idx ON registry_contributions(stripe_account_id, status);
CREATE TABLE IF NOT EXISTS wedding_upgrade_purchases (
  id TEXT PRIMARY KEY,
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  entitlement TEXT NOT NULL,
  from_tier TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  checkout_session_id TEXT UNIQUE,
  payment_intent_id TEXT,
  price_id TEXT,
  price_amount_minor INTEGER,
  price_currency TEXT,
  amount_minor INTEGER,
  currency TEXT,
  refund_id TEXT,
  created_by_osn_profile_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS wedding_upgrade_purchases_wedding_entitlement_idx ON wedding_upgrade_purchases(wedding_id, entitlement);
CREATE INDEX IF NOT EXISTS wedding_upgrade_purchases_payment_intent_idx ON wedding_upgrade_purchases(payment_intent_id);
CREATE INDEX IF NOT EXISTS wedding_upgrade_purchases_status_updated_idx ON wedding_upgrade_purchases(status, updated_at);
CREATE UNIQUE INDEX IF NOT EXISTS wedding_upgrade_purchases_one_pending_uniq ON wedding_upgrade_purchases(wedding_id) WHERE status = 'pending';
CREATE TABLE IF NOT EXISTS platform_sales (
  id TEXT PRIMARY KEY,
  purchase_id TEXT NOT NULL UNIQUE,
  entitlement TEXT NOT NULL,
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL,
  settled_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS platform_refunds (
  id TEXT PRIMARY KEY,
  purchase_id TEXT NOT NULL UNIQUE,
  entitlement TEXT NOT NULL,
  payment_intent_id TEXT,
  amount_minor INTEGER,
  currency TEXT,
  reason TEXT NOT NULL,
  status TEXT NOT NULL,
  refund_id TEXT,
  owners_notified_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CONSTRAINT platform_refunds_status_ck CHECK (status in ('refunding','auto_refunded','refunded','refund_failed'))
);
CREATE INDEX IF NOT EXISTS platform_refunds_status_updated_idx ON platform_refunds(status, updated_at);
CREATE TABLE IF NOT EXISTS link_thumb_transforms (
  period TEXT PRIMARY KEY NOT NULL,
  used INTEGER DEFAULT 0 NOT NULL
);
CREATE TABLE IF NOT EXISTS unlock_codes (
  id TEXT PRIMARY KEY NOT NULL,
  code_hash TEXT NOT NULL UNIQUE,
  tier TEXT NOT NULL,
  max_redemptions INTEGER NOT NULL,
  redeemed_count INTEGER DEFAULT 0 NOT NULL,
  expires_at INTEGER,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  CONSTRAINT unlock_codes_tier_ck CHECK (tier in ('gold','crimson')),
  CONSTRAINT unlock_codes_uses_ck CHECK (max_redemptions >= 1 and redeemed_count >= 0 and redeemed_count <= max_redemptions)
);
CREATE TABLE IF NOT EXISTS unlock_code_redemptions (
  id TEXT PRIMARY KEY NOT NULL,
  code_id TEXT NOT NULL REFERENCES unlock_codes(id) ON DELETE CASCADE,
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  redeemed_by_osn_profile_id TEXT,
  redeemed_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS unlock_code_redemptions_code_wedding_uniq ON unlock_code_redemptions(code_id, wedding_id);
CREATE INDEX IF NOT EXISTS unlock_code_redemptions_wedding_idx ON unlock_code_redemptions(wedding_id);

CREATE TABLE IF NOT EXISTS seating_plans (
  id TEXT PRIMARY KEY,
  wedding_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  name TEXT NOT NULL,
  selected INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (event_id, wedding_id) REFERENCES events(id, wedding_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS seating_plans_event_id_uniq ON seating_plans(event_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS seating_plans_one_selected_per_event ON seating_plans(event_id) WHERE selected = 1;
CREATE TABLE IF NOT EXISTS seating_tables (
  id TEXT PRIMARY KEY,
  wedding_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  plan_id TEXT REFERENCES seating_plans(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  capacity INTEGER NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (event_id, wedding_id) REFERENCES events(id, wedding_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS seating_tables_event_id_uniq ON seating_tables(event_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS seating_tables_plan_id_uniq ON seating_tables(plan_id, id);
CREATE TABLE IF NOT EXISTS seating_assignments (
  table_id TEXT NOT NULL,
  plan_id TEXT,
  event_id TEXT NOT NULL,
  guest_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (table_id, guest_id),
  FOREIGN KEY (table_id, event_id) REFERENCES seating_tables(id, event_id) ON DELETE CASCADE,
  FOREIGN KEY (table_id, plan_id) REFERENCES seating_tables(id, plan_id) ON DELETE CASCADE,
  FOREIGN KEY (guest_id, event_id) REFERENCES guest_events(guest_id, event_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS seating_assignments_plan_guest_uniq ON seating_assignments(plan_id, guest_id);
CREATE INDEX IF NOT EXISTS seating_assignments_event_guest_idx ON seating_assignments(event_id, guest_id);
CREATE TABLE IF NOT EXISTS seating_copy_budget (
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  copied INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, wedding_id)
);
CREATE INDEX IF NOT EXISTS seating_copy_budget_wedding_idx ON seating_copy_budget(wedding_id);
CREATE TRIGGER IF NOT EXISTS seating_tables_adopt_plan AFTER INSERT ON seating_tables
WHEN NEW.plan_id IS NULL
BEGIN
  INSERT INTO seating_plans (id, wedding_id, event_id, name, selected, created_at, updated_at)
  SELECT 'spl_' || lower(hex(randomblob(16))), NEW.wedding_id, NEW.event_id, 'Plan 1', 1, NEW.created_at, NEW.created_at
  WHERE NOT EXISTS (
    SELECT 1 FROM seating_plans WHERE event_id = NEW.event_id AND selected = 1
  );
  UPDATE seating_tables SET plan_id = (
    SELECT id FROM seating_plans WHERE event_id = NEW.event_id AND selected = 1
  )
  WHERE id = NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS seating_assignments_adopt_plan AFTER INSERT ON seating_assignments
WHEN NEW.plan_id IS NULL
BEGIN
  UPDATE seating_assignments SET plan_id = (
    SELECT plan_id FROM seating_tables WHERE id = NEW.table_id
  )
  WHERE table_id = NEW.table_id AND guest_id = NEW.guest_id;
END;
CREATE TRIGGER IF NOT EXISTS seating_tables_plan_at_event BEFORE INSERT ON seating_tables
WHEN NEW.plan_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM seating_plans
  WHERE id = NEW.plan_id AND event_id = NEW.event_id AND wedding_id = NEW.wedding_id
)
BEGIN
  SELECT RAISE(ABORT, 'seating table plan is not a plan of its event');
END;
CREATE TRIGGER IF NOT EXISTS seating_tables_plan_at_event_update BEFORE UPDATE OF plan_id, event_id, wedding_id ON seating_tables
WHEN NEW.plan_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM seating_plans
  WHERE id = NEW.plan_id AND event_id = NEW.event_id AND wedding_id = NEW.wedding_id
)
BEGIN
  SELECT RAISE(ABORT, 'seating table plan is not a plan of its event');
END;
CREATE TRIGGER IF NOT EXISTS wedding_upgrade_purchases_status_known BEFORE INSERT ON wedding_upgrade_purchases
WHEN NEW.status NOT IN ('pending', 'succeeded', 'failed', 'expired', 'refunded', 'mismatch', 'refunding', 'auto_refunded', 'refund_failed')
BEGIN
  SELECT RAISE(ABORT, 'upgrade purchase status is not one cire writes');
END;
CREATE TRIGGER IF NOT EXISTS wedding_upgrade_purchases_status_known_update BEFORE UPDATE OF status ON wedding_upgrade_purchases
WHEN NEW.status NOT IN ('pending', 'succeeded', 'failed', 'expired', 'refunded', 'mismatch', 'refunding', 'auto_refunded', 'refund_failed')
BEGIN
  SELECT RAISE(ABORT, 'upgrade purchase status is not one cire writes');
END;
CREATE TRIGGER IF NOT EXISTS vendors_status_stage BEFORE INSERT ON vendors
WHEN NEW.status NOT IN ('researching', 'contacted', 'quoted', 'booked', 'declined')
BEGIN
  SELECT RAISE(ABORT, 'vendor status is not a pipeline stage');
END;
CREATE TRIGGER IF NOT EXISTS vendors_status_stage_update BEFORE UPDATE OF status ON vendors
WHEN NEW.status NOT IN ('researching', 'contacted', 'quoted', 'booked', 'declined')
BEGIN
  SELECT RAISE(ABORT, 'vendor status is not a pipeline stage');
END;
CREATE TRIGGER IF NOT EXISTS registry_items_group_gift_shape BEFORE INSERT ON registry_items
WHEN NEW.allow_partial NOT IN (0, 1)
  OR (NEW.allow_partial = 1 AND (NEW.kind <> 'cash_fund' OR NEW.target_minor IS NULL))
BEGIN
  SELECT RAISE(ABORT, 'a group gift is a cash fund with a target');
END;
CREATE TRIGGER IF NOT EXISTS registry_items_group_gift_shape_update BEFORE UPDATE OF kind, allow_partial, target_minor ON registry_items
WHEN NEW.allow_partial NOT IN (0, 1)
  OR (NEW.allow_partial = 1 AND (NEW.kind <> 'cash_fund' OR NEW.target_minor IS NULL))
BEGIN
  SELECT RAISE(ABORT, 'a group gift is a cash fund with a target');
END;
CREATE TRIGGER IF NOT EXISTS registry_settings_stripe_account_type BEFORE INSERT ON registry_settings
WHEN NEW.stripe_account_type IS NOT NULL AND NEW.stripe_account_type NOT IN ('express', 'standard')
BEGIN
  SELECT RAISE(ABORT, 'stripe account type is not express or standard');
END;
CREATE TRIGGER IF NOT EXISTS registry_settings_stripe_account_type_update BEFORE UPDATE OF stripe_account_type ON registry_settings
WHEN NEW.stripe_account_type IS NOT NULL AND NEW.stripe_account_type NOT IN ('express', 'standard')
BEGIN
  SELECT RAISE(ABORT, 'stripe account type is not express or standard');
END;
CREATE TRIGGER IF NOT EXISTS registry_settings_stripe_account_cleared AFTER UPDATE OF stripe_account_id ON registry_settings
WHEN NEW.stripe_account_id IS NULL AND (NEW.stripe_account_type IS NOT NULL OR NEW.stripe_connected_at IS NOT NULL)
BEGIN
  UPDATE registry_settings SET stripe_account_type = NULL, stripe_connected_at = NULL WHERE wedding_id = NEW.wedding_id;
END;
CREATE TRIGGER IF NOT EXISTS registry_settings_stripe_account_generation AFTER UPDATE OF stripe_account_id ON registry_settings
WHEN OLD.stripe_account_id IS NOT NULL AND NEW.stripe_account_id IS NULL
BEGIN
  UPDATE registry_settings SET stripe_account_generation = stripe_account_generation + 1 WHERE wedding_id = NEW.wedding_id;
END;
CREATE TRIGGER IF NOT EXISTS registry_contributions_stripe_account_filled AFTER INSERT ON registry_contributions
WHEN NEW.stripe_account_id IS NULL
BEGIN
  UPDATE registry_contributions
  SET stripe_account_id = (SELECT s.stripe_account_id FROM registry_settings s WHERE s.wedding_id = NEW.wedding_id),
    stripe_account_type = (SELECT s.stripe_account_type FROM registry_settings s WHERE s.wedding_id = NEW.wedding_id)
  WHERE id = NEW.id
    AND EXISTS (SELECT 1 FROM registry_settings s WHERE s.wedding_id = NEW.wedding_id AND s.stripe_account_id IS NOT NULL);
END;
`;

export function createDb(path: string = ":memory:") {
  const sqlite = new Database(path);
  // On a file, another process reading it (an E2E fixture, a seed) holds a
  // shared lock, and a commit that meets it fails at once unless a busy
  // timeout is set. In memory nothing else can hold a lock.
  sqlite.exec(`PRAGMA busy_timeout = ${LOCAL_SQLITE_BUSY_TIMEOUT_MS};`);
  // bun:sqlite does not enforce foreign keys by default — without this the
  // REFERENCES clauses above are inert and tests would pass on FK-violating
  // data that D1 (FKs always on) would reject.
  sqlite.exec("PRAGMA foreign_keys = ON;");
  // One transaction: on a file every autocommitted statement writes and syncs
  // its own journal, about a hundred of them; in memory it costs nothing.
  sqlite.transaction(() => sqlite.exec(DDL))();
  return drizzle({ client: sqlite });
}

// The precise sync-only shape createDb() returns — narrower than the
// production Db union (which must also cover D1's async driver). Code that only
// ever sees a createDb() handle (test helpers, the local dev server) should take
// this, not Db, so .all()/.get()/.run() keep their sync return types inside it.
export type TestDb = ReturnType<typeof createDb>;

// Sample wedding for local dev + the test suite — every seeded family/event is
// scoped to it. Owned by the fixed dev id (DEV_OWNER_PROFILE_ID), through an
// `owner` seat with the fixed id DEV_OWNER_SEAT_ID; exported so tests that build
// their own fixtures on a bare createDb() can satisfy the wedding_id FK. This is
// the local/test path only — deployed D1 has no seeded wedding (migration 0015
// removed the orphaned bootstrap row); real OSN users create their own weddings
// via POST /api/organiser/weddings.
export function seedBootstrapWedding(db: Db): void {
  const now = new Date();
  db.insert(schema.weddings)
    .values({
      id: schema.BOOTSTRAP_WEDDING_ID,
      slug: "cire-wedding",
      displayName: "Cire Wedding",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(schema.weddingHosts)
    .values({
      id: DEV_OWNER_SEAT_ID,
      weddingId: schema.BOOTSTRAP_WEDDING_ID,
      osnProfileId: DEV_OWNER_PROFILE_ID,
      addedByOsnProfileId: DEV_OWNER_PROFILE_ID,
      role: "owner",
      createdAt: now,
    })
    .run();
}

export function seedDb(db: Db): void {
  const now = new Date();
  const WEDDING_ID = schema.BOOTSTRAP_WEDDING_ID;

  seedBootstrapWedding(db);

  for (const event of Object.values(eventsData)) {
    db.insert(schema.events)
      .values({
        id: event.id,
        weddingId: WEDDING_ID,
        slug: event.slug,
        name: event.name,
        description: event.description,
        startAt: event.startAt,
        endAt: event.endAt,
        timezone: event.timezone,
        address: event.address,
        dressCodeDescription: event.dressCodeDescription,
        dressCodePalette: JSON.stringify(event.dressCodePalette),
        pinterestUrl: event.pinterestUrl,
        mapsUrl: event.mapsUrl,
        sortOrder: event.sortOrder,
      })
      .run();
  }

  for (const family of guestsData) {
    const familyId = crypto.randomUUID();

    db.insert(schema.families)
      .values({
        id: familyId,
        weddingId: WEDDING_ID,
        publicId: family.publicId,
        familyName: family.familyName,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    family.guests.forEach((guest, index) => {
      const guestId = crypto.randomUUID();
      db.insert(schema.guests)
        .values({
          id: guestId,
          familyId,
          firstName: guest.firstName,
          lastName: guest.lastName,
          sortOrder: index,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      for (const eventId of guest.events) {
        db.insert(schema.guestEvents).values({ guestId, eventId }).run();
      }
    });
  }
}

/**
 * Hands the sample wedding's owner seat (id `DEV_OWNER_SEAT_ID`) to
 * `osnProfileId`, so the local dev server lists the sample wedding for a real
 * signed-in account. Afterwards the profile holds that seat as `owner` and no
 * other seat on the sample wedding; its seats on other weddings are untouched.
 *
 * Any other seat the profile holds on the sample wedding is deleted first: a
 * profile holds one seat per wedding (`wedding_hosts_wedding_profile_uniq`), so
 * the update would otherwise fail on the unique index. `seedDb` seeds no co-host
 * seats, so on a fresh seed that delete matches nothing.
 *
 * Takes the synchronous `createDb()` handle because the delete must land before
 * the update. `scripts/cire-db-seed.sh` repoints the D1 seed with the same two
 * statements in SQL; a change to one belongs in the other.
 */
export function repointDevOwnerSeat(db: TestDb, osnProfileId: string): void {
  db.delete(schema.weddingHosts)
    .where(
      and(
        eq(schema.weddingHosts.weddingId, schema.BOOTSTRAP_WEDDING_ID),
        eq(schema.weddingHosts.osnProfileId, osnProfileId),
        ne(schema.weddingHosts.id, DEV_OWNER_SEAT_ID),
      ),
    )
    .run();
  db.update(schema.weddingHosts)
    .set({ osnProfileId, addedByOsnProfileId: osnProfileId, role: "owner" })
    .where(eq(schema.weddingHosts.id, DEV_OWNER_SEAT_ID))
    .run();
}

/**
 * Gives the sample wedding an RSVP deadline: the last moment of `date`
 * (`YYYY-MM-DD`) in UTC. The local dev server calls it when
 * `CIRE_E2E_RSVP_DEADLINE` is set; the E2E suite sets one far in the future,
 * so this server keeps taking replies on the suite clock while a flow moves
 * the browser's clock past the deadline.
 *
 * `seedDb` sets no deadline, so every test on the real clock sees RSVPs open.
 * A date that is not a real calendar day throws instead of being stored: it
 * would read back as no deadline at all.
 */
export function setSampleRsvpDeadline(db: TestDb, date: string): void {
  if (resolveRsvpDeadline(date, DEFAULT_RSVP_DEADLINE_TIMEZONE, new Date()) === null) {
    throw new Error(`RSVP deadline is not a YYYY-MM-DD calendar date: "${date}"`);
  }
  db.update(schema.weddings)
    .set({ rsvpDeadline: date, rsvpDeadlineTimezone: DEFAULT_RSVP_DEADLINE_TIMEZONE })
    .where(eq(schema.weddings.id, schema.BOOTSTRAP_WEDDING_ID))
    .run();
}

/**
 * The local dev server's reading of `CIRE_E2E_RSVP_DEADLINE`: set, it gives the
 * sample wedding that deadline (`setSampleRsvpDeadline`); unset or empty, the
 * seed's open RSVPs stand, which is what every `bun run dev` without the E2E
 * suite gets.
 */
export function applyE2eRsvpDeadline(
  db: TestDb,
  env: Readonly<Record<string, string | undefined>>,
): void {
  const date = env.CIRE_E2E_RSVP_DEADLINE;
  if (date) setSampleRsvpDeadline(db, date);
}

/**
 * The gift-list wedding's one owner, who connected its Stripe account. Never
 * signs in: no flow acts as them.
 */
const E2E_GIFT_OWNER = "usr_e2e_gift_owner";

/**
 * A second wedding for the E2E suite's gift-list flows: on Gold, with a
 * published list of three gifts and one cash fund, one household of one
 * invited to one event, and the wedding's host preview household. The values
 * the flows check are written out again in
 * `tools/e2e/src/config.ts` (`CIRE_GIFT_LIST`); a change here goes there too,
 * and the claimed flow fails until it does.
 *
 * The couple are taking money as far as their own settings go: money gifts
 * on, a connected account that can charge and settles in the wedding's
 * currency, held by the wedding's one owner ({@link E2E_GIFT_OWNER}), so no
 * absent holder closes money gifts here. The E2E stack also runs a second
 * cire-api with this seed, a placeholder Stripe key and no Connect webhook
 * secret, which could open a payment page but never record the gift, so its
 * guest list must offer neither the money form nor the fund. That is the
 * deployment check the claimed flow holds there.
 *
 * Its own wedding rather than the sample one, so the gift band that a
 * published list puts on the invite never appears in the other cire flows.
 * No `image_key` on any gift: the local asset store starts empty.
 */
function seedE2eGiftList(db: TestDb): void {
  const now = new Date();
  const weddingId = "wed_e2e_gift_list";
  const eventId = "evt_e2e_gift_reception";
  const familyId = "fam_e2e_gift_list";
  const guestId = "gst_e2e_gift_list";

  db.insert(schema.weddings)
    .values({
      id: weddingId,
      slug: "gift-wedding",
      displayName: "Gift Wedding",
      tier: "gold",
      tierSource: "comp",
      tierGrantedBy: "script:e2e-seed",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  // The couple's one owner, who connected the account below.
  db.insert(schema.weddingHosts)
    .values({
      id: "whost_e2e_gift_owner",
      weddingId,
      osnProfileId: E2E_GIFT_OWNER,
      addedByOsnProfileId: E2E_GIFT_OWNER,
      role: "owner",
      createdAt: now,
    })
    .run();
  db.insert(schema.events)
    .values({
      id: eventId,
      weddingId,
      slug: "reception",
      name: "Reception",
      startAt: "2099-06-20T16:00:00+00:00",
      endAt: "2099-06-20T22:00:00+00:00",
      timezone: "UTC",
    })
    .run();
  db.insert(schema.families)
    .values({
      id: familyId,
      weddingId,
      publicId: "TESTGFT-FIG-EE55",
      familyName: "Giftfamily",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(schema.guests)
    .values({
      id: guestId,
      familyId,
      firstName: "Gil",
      lastName: "Giftfamily",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(schema.guestEvents).values({ guestId, eventId }).run();

  // The wedding's host preview household, as `hostCodeService.ensureForWedding`
  // makes it for "Preview invite", with a fixed code so a flow can open the
  // preview link without the organiser portal.
  db.insert(schema.families)
    .values({
      id: "fam_e2e_gift_host",
      weddingId,
      publicId: "HOST-E2E00000000000000000000000000001",
      familyName: "Host Preview",
      kind: "host",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(schema.guests)
    .values({
      id: "gst_e2e_gift_host",
      familyId: "fam_e2e_gift_host",
      firstName: "Wedding",
      lastName: "Host",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(schema.guestEvents).values({ guestId: "gst_e2e_gift_host", eventId }).run();

  db.insert(schema.registrySettings)
    .values({
      weddingId,
      published: true,
      headline: "Our gift list",
      message: "Your being there is the gift. This list is here if you would like it.",
      cashGiftsEnabled: true,
      stripeAccountId: "acct_e2e_gift_list",
      stripeConnectedByOsnProfileId: E2E_GIFT_OWNER,
      stripeChargesEnabled: true,
      stripePayoutsEnabled: true,
      stripeDefaultCurrency: "AUD",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(schema.registryItems)
    .values([
      {
        id: "reg_e2e_gift_0001",
        weddingId,
        title: "Copper saucepan",
        priceMinor: 32_000,
        category: "Kitchen",
        sortOrder: 0,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "reg_e2e_gift_0002",
        weddingId,
        title: "Stoneware mixing bowls",
        priceMinor: 14_500,
        quantityWanted: 2,
        category: "Kitchen",
        sortOrder: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "reg_e2e_gift_0003",
        weddingId,
        title: "A walk on the beach together",
        priceMinor: null,
        category: null,
        sortOrder: 2,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "reg_e2e_gift_fund",
        weddingId,
        kind: "cash_fund",
        title: "Honeymoon in Kyoto",
        description: "Trains, temples and a very good dinner.",
        targetMinor: 500_000,
        sortOrder: 3,
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();
}

/**
 * The local dev server's reading of `CIRE_E2E_REGISTRY`: `"1"` adds the
 * gift-list wedding (`seedE2eGiftList`); anything else, unset included, leaves
 * the seed as it is, which is what every `bun run dev` without the E2E suite
 * gets.
 */
export function applyE2eGiftList(
  db: TestDb,
  env: Readonly<Record<string, string | undefined>>,
): void {
  if (env.CIRE_E2E_REGISTRY === "1") seedE2eGiftList(db);
}

/** An owner seat for the dev profile on one of the E2E organiser weddings. */
function seatDevOwner(db: TestDb, weddingId: string, seatId: string, now: Date): void {
  db.insert(schema.weddingHosts)
    .values({
      id: seatId,
      weddingId,
      osnProfileId: DEV_OWNER_PROFILE_ID,
      addedByOsnProfileId: DEV_OWNER_PROFILE_ID,
      role: "owner",
      createdAt: now,
    })
    .run();
}

/**
 * The weddings for the E2E suite's organiser flows, each on Gold but
 * `wed_e2e_enquiries` and the two vendor billing weddings, on Crimson, and
 * the two upgrade weddings, the two bound weddings and
 * `wed_e2e_seating_locked`, on Ivory, plus three with no seat whose guests
 * open an envelope (`seedE2eEnvelope`). The dev profile,
 * which osn-api's `/dev/login` signs in as, owns every seated one but
 * `wed_e2e_rs_helper`, where it is a helper, and `wed_e2e_leaver`:
 *
 * - `wed_e2e_leaver`: owned by `usr_e2e_leaver` alone, the profile of the
 *   account the account-deletion flow deletes (`DELETION_PERSON` in
 *   `tools/e2e/src/config.ts`), so its deletion preview lists the wedding and
 *   its erasure deletes it.
 * - `wed_e2e_leaver_payout`: owned by `usr_e2e_leaver`, who connected its
 *   Stripe account, and by `usr_e2e_heir`, so the deletion preview shows the
 *   payout line, which asks for no answer, and the erasure mails the heir.
 * - `wed_e2e_checklist`: a wedding date (2099-06-20) and an empty checklist,
 *   for the starter checklist.
 * - `wed_e2e_holders`: one open task nobody holds, an editor and a viewer, for
 *   putting people on a task and removing one from the wedding. It also holds
 *   a comped `premium_templates` row, and no customisation, so the same flow
 *   can choose its premium envelope in the invite builder over an empty hero.
 *   Its tier stays Gold: the row opens premium designs and envelopes only.
 * - `wed_e2e_scope`: a helper seeing their own tasks, for widening, narrowing
 *   and resetting what a helper sees on the run sheet.
 * - `wed_e2e_runsheet`: the day of 2026-10-01 in Sydney — the suite's clock
 *   starts at 10:00 there — with three events, two of them carrying a run of
 *   show, and tasks linked to each, one twenty minutes away; for reading the
 *   run sheet as an owner and moving and removing its events.
 * - `wed_e2e_rs_helper`: the same day, where the dev profile is a helper who
 *   sees their own tasks, and a co-host holds a task of another event; for
 *   reading what such a helper is given.
 * - `wed_e2e_money`: money gifts on, a connected Stripe account that can charge
 *   and settles in the wedding's currency, one cash fund, two group gifts and
 *   nothing to reserve, unpublished. One group gift, an espresso machine with
 *   a $1,200 target, has had $1,400 given by two households — past its
 *   target — beside a gift refunded in full and one not yet paid, which count
 *   for nothing; the other, a stand mixer, has had one gift of exactly its
 *   $500 target. Its second owner, Kit (`usr_e2e_kit`), connected the
 *   account, so the dev profile is an owner who sees the account's status and
 *   cannot open its onboarding links.
 * - `wed_e2e_shared_from` and `wed_e2e_shared_to`: two weddings the dev
 *   profile owns alone. On the first it connected a Stripe account that can
 *   charge and settles in AUD; the second has no settings row. For giving the
 *   second the first's account from the Money gifts panel.
 * - `wed_e2e_oauth`: Garden Wedding, which the dev profile owns alone, with an
 *   open registry and no Stripe account, for connecting a Stripe account the
 *   owner already has through the E2E suite's Stripe stand-in.
 * - `wed_e2e_fund`: Fund Wedding, on Gold, with a published gift list and
 *   nothing on it, money gifts on and an Express account that can charge and
 *   pays out in AUD, which its second owner, Kit, connected — so no other
 *   wedding of the dev profile is offered it — and one household of one guest
 *   invited to one event with no address. The owner adds a cash fund through
 *   the portal and the guest gives to it through the E2E suite's Stripe
 *   stand-in (`seedE2eFund`).
 * - `wed_e2e_handover` and `wed_e2e_absent`: Handover Wedding, whose Stripe
 *   account the dev profile connected and owns with Kit, and Absent Holder
 *   Wedding, whose account Kit connected and where Kit is an editor now; for
 *   handing money gifts over and replacing an account
 *   (`seedE2ePayoutAccounts`).
 * - `wed_e2e_upgrade` and `wed_e2e_upgrade_refund`: two Ivory weddings the
 *   dev profile owns alone, for buying Gold through the Stripe stand-in. The
 *   first is granted Gold; the second is deleted while its checkout is open,
 *   so its payment is refunded.
 * - `wed_e2e_emails`: one household, Tanaka, of Gus with no address and Hana
 *   with an address she gave herself on the invite, for adding an address in
 *   the guest editor under the organiser's attestation.
 * - `wed_e2e_seating`: a reception whose one seating plan, "Plan 1", is in
 *   use — Ada and Bo Alpha at Table 1, Cy Charlie at Table 2, all three having
 *   said yes — and an after party, inviting Ada, with no plan yet; for setting
 *   out and seating an event's chart.
 * - `wed_e2e_settings`: two households and two live unlock codes, for
 *   redeeming a code, re-minting the family codes and deleting and restoring
 *   the wedding (`seedE2eSettings`).
 * - `wed_e2e_enquiries`: on Crimson, with two live directory listings, one
 *   made in the vendor portal with no vendor profile on it and one whose
 *   enquiry has a quote, for enquiring with a vendor and adding a quote to the
 *   budget (`seedE2eEnquiries`).
 * - `wed_e2e_vendor_billing`, `wed_e2e_vendor_billing_told` and
 *   `wed_e2e_vendor_billing_after`: on Crimson, with one live listing a
 *   claimed vendor's organisation owns, for two enquiries sent by email
 *   while the vendor does not subscribe and one that opens a thread once it
 *   does (`seedE2eVendorBilling`).
 * - `wed_e2e_legacy_event`: an event saved before the editor checked one
 *   (`seedE2eLegacyEvent`).
 * - `wed_e2e_bound` and `wed_e2e_bound_empty`: on Ivory, created close to
 *   three years before the suite's clock, one with an event whose date the
 *   guest-data sweep cannot read and one with no events, so the portal warns
 *   of the bound (`seedE2eCreationBound`).
 * - `wed_e2e_seating_locked`, on Ivory: a reception with two seating plans,
 *   "Plan 1" in use with Ada Alpha at Table 1, and "Garden" with Ada and Bo
 *   Alpha at Lawn; for taking every plan back from a wedding below Gold.
 *
 * The envelope weddings have no seat (`seedE2eEnvelope`).
 *
 * It also gives Bo, of the sample wedding's Sampleton household, an address
 * his hosts added, so the member-step flow can check the invitation shows it
 * to him as theirs.
 *
 * The co-hosts are bare profile ids with no OSN account behind them; the local
 * server resolves no names, so the portal shows the ids. Every id and value a
 * flow checks is written out again as `CIRE_ORGANISER` in
 * `tools/e2e/src/config.ts`; a change here goes there too.
 */
function seedE2eOrganiser(db: TestDb): void {
  const now = new Date();
  const wedding = (
    id: string,
    slug: string,
    displayName: string,
    weddingDate?: string,
    tier: "ivory" | "gold" = "gold",
  ) =>
    db
      .insert(schema.weddings)
      .values({
        id,
        slug,
        displayName,
        tier,
        // A paid tier records how it was granted, as an operator's comp does.
        tierSource: tier === "ivory" ? null : "comp",
        tierGrantedBy: tier === "ivory" ? null : "script:e2e-seed",
        weddingDate: weddingDate ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .run();

  wedding("wed_e2e_checklist", "checklist-wedding", "Checklist Wedding", "2099-06-20");
  seatDevOwner(db, "wed_e2e_checklist", "whost_e2e_checklist_owner", now);

  wedding("wed_e2e_leaver", "leaver-wedding", "Leaver Wedding");
  db.insert(schema.weddingHosts)
    .values({
      id: "whost_e2e_leaver_owner",
      weddingId: "wed_e2e_leaver",
      osnProfileId: "usr_e2e_leaver",
      addedByOsnProfileId: "usr_e2e_leaver",
      role: "owner",
      createdAt: now,
    })
    .run();

  // The leaver holds this wedding's payout account (an Express account cire
  // made: no type recorded) beside the heir, a second owner with an address.
  wedding("wed_e2e_leaver_payout", "leaver-payout-wedding", "Leaver Payout Wedding");
  for (const [id, profile] of [
    ["whost_e2e_leaver_payout_owner", "usr_e2e_leaver"],
    ["whost_e2e_leaver_payout_heir", "usr_e2e_heir"],
  ] as const) {
    db.insert(schema.weddingHosts)
      .values({
        id,
        weddingId: "wed_e2e_leaver_payout",
        osnProfileId: profile,
        addedByOsnProfileId: "usr_e2e_leaver",
        role: "owner",
        createdAt: now,
      })
      .run();
  }
  db.insert(schema.registrySettings)
    .values({
      weddingId: "wed_e2e_leaver_payout",
      cashGiftsEnabled: true,
      stripeAccountId: "acct_e2e_leaver_payout",
      stripeConnectedByOsnProfileId: "usr_e2e_leaver",
      stripeChargesEnabled: true,
      stripePayoutsEnabled: true,
      stripeDefaultCurrency: "AUD",
      createdAt: now,
      updatedAt: now,
    })
    .run();

  // `cire-remove-my-data` (`CIRE_REMOVAL_PERSON` in tools/e2e/src/config.ts):
  // one wedding the remover owns alone, one they share with the keeper, and
  // one the keeper owns alone, which the removal must not touch.
  for (const [id, slug, name, owners] of [
    ["wed_e2e_rm_alone", "remover-alone-wedding", "Remover Alone Wedding", ["usr_e2e_remover"]],
    [
      "wed_e2e_rm_shared",
      "remover-shared-wedding",
      "Remover Shared Wedding",
      ["usr_e2e_remover", "usr_e2e_keeper"],
    ],
    ["wed_e2e_rm_theirs", "keeper-wedding", "Keeper Wedding", ["usr_e2e_keeper"]],
  ] as const) {
    wedding(id, slug, name);
    db.insert(schema.weddingHosts)
      .values(
        owners.map((osnProfileId) => ({
          id: `whost_${id}_${osnProfileId}`,
          weddingId: id,
          osnProfileId,
          addedByOsnProfileId: owners[0],
          role: "owner" as const,
          createdAt: now,
        })),
      )
      .run();
  }

  wedding("wed_e2e_holders", "holders-wedding", "Holders Wedding");
  seatDevOwner(db, "wed_e2e_holders", "whost_e2e_holders_owner", now);
  db.insert(schema.weddingHosts)
    .values([
      {
        id: "whost_e2e_bea",
        weddingId: "wed_e2e_holders",
        osnProfileId: "usr_e2e_bea",
        addedByOsnProfileId: DEV_OWNER_PROFILE_ID,
        role: "editor",
        createdAt: now,
      },
      {
        id: "whost_e2e_cal",
        weddingId: "wed_e2e_holders",
        osnProfileId: "usr_e2e_cal",
        addedByOsnProfileId: DEV_OWNER_PROFILE_ID,
        role: "viewer",
        createdAt: now,
      },
    ])
    .run();
  db.insert(schema.tasks)
    .values({
      id: "tsk_e2e_holders_venue",
      weddingId: "wed_e2e_holders",
      title: "Book the venue",
      timeframeBucket: "12m",
      status: "open",
      sortOrder: 0,
      createdAt: now,
    })
    .run();
  db.insert(schema.weddingEntitlements)
    .values({
      weddingId: "wed_e2e_holders",
      entitlement: "premium_templates",
      source: "comp",
      grantedAt: now,
      grantedBy: "e2e-seed",
    })
    .run();

  wedding("wed_e2e_scope", "scope-wedding", "Scope Wedding");
  seatDevOwner(db, "wed_e2e_scope", "whost_e2e_scope_owner", now);
  db.insert(schema.weddingHosts)
    .values({
      id: "whost_e2e_dee",
      weddingId: "wed_e2e_scope",
      osnProfileId: "usr_e2e_dee",
      addedByOsnProfileId: DEV_OWNER_PROFILE_ID,
      role: "helper",
      runSheetScope: "own",
      createdAt: now,
    })
    .run();

  const event = (
    id: string,
    weddingId: string,
    name: string,
    startAt: string,
    endAt: string,
    sortOrder: number,
    place: { venueName?: string; address?: string } = {},
  ): typeof schema.events.$inferInsert => ({
    id,
    weddingId,
    slug: id.replace(/_/g, "-"),
    name,
    startAt,
    endAt,
    timezone: "Australia/Sydney",
    venueName: place.venueName ?? null,
    address: place.address ?? null,
    sortOrder,
  });
  const runOfShow = (eventId: string, weddingId: string, items: [string, string][]) =>
    items.map(([time, label], sortOrder) => ({ eventId, weddingId, sortOrder, time, label }));
  const task = (
    id: string,
    weddingId: string,
    title: string,
    timeframeBucket: string,
    link: { eventId: string; runOffsetMinutes: number } | null,
    sortOrder: number,
  ): typeof schema.tasks.$inferInsert => ({
    id,
    weddingId,
    title,
    timeframeBucket,
    status: "open",
    sortOrder,
    createdAt: now,
    eventId: link?.eventId ?? null,
    runOffsetMinutes: link?.runOffsetMinutes ?? null,
  });
  const hold = (taskId: string, hostId: string, weddingId: string) => ({
    taskId,
    hostId,
    weddingId,
    assignedAt: now,
  });

  wedding("wed_e2e_runsheet", "run-sheet-wedding", "Run Sheet Wedding");
  seatDevOwner(db, "wed_e2e_runsheet", "whost_e2e_runsheet_owner", now);
  db.insert(schema.weddingHosts)
    .values({
      id: "whost_e2e_fay",
      weddingId: "wed_e2e_runsheet",
      osnProfileId: "usr_e2e_fay",
      addedByOsnProfileId: DEV_OWNER_PROFILE_ID,
      role: "helper",
      runSheetScope: "own",
      createdAt: now,
    })
    .run();
  db.insert(schema.events)
    .values([
      event(
        "evt_e2e_rs_ceremony",
        "wed_e2e_runsheet",
        "Ceremony",
        "2026-10-01T11:00:00+10:00",
        "2026-10-01T12:00:00+10:00",
        0,
        { venueName: "The Chapel", address: "1 Chapel Lane, Exampleville NSW 2001" },
      ),
      event(
        "evt_e2e_rs_reception",
        "wed_e2e_runsheet",
        "Reception",
        "2026-10-01T18:00:00+10:00",
        "2026-10-01T23:00:00+10:00",
        1,
      ),
      event("evt_e2e_rs_brunch", "wed_e2e_runsheet", "Brunch", "2026-10-02T10:00:00+10:00", "", 2),
    ])
    .run();
  db.insert(schema.runOfShowItems)
    .values([
      ...runOfShow("evt_e2e_rs_ceremony", "wed_e2e_runsheet", [
        ["11:00", "Processional"],
        ["11:40", "Signing the register"],
      ]),
      // Stored in the organiser's order, not the clock's: the run sheet reads
      // it from the start, an item earlier than the start after midnight.
      ...runOfShow("evt_e2e_rs_reception", "wed_e2e_runsheet", [
        ["18:30", "Entrée"],
        ["00:15", "Last dance"],
        ["17:30", "Doors close"],
      ]),
    ])
    .run();
  db.insert(schema.tasks)
    .values([
      task(
        "tsk_e2e_rs_greet",
        "wed_e2e_runsheet",
        "Greet the celebrant",
        "day_of",
        { eventId: "evt_e2e_rs_ceremony", runOffsetMinutes: -40 },
        0,
      ),
      task(
        "tsk_e2e_rs_cake",
        "wed_e2e_runsheet",
        "Set up the cake table",
        "week_of",
        { eventId: "evt_e2e_rs_reception", runOffsetMinutes: -60 },
        0,
      ),
      task(
        "tsk_e2e_rs_hamper",
        "wed_e2e_runsheet",
        "Pack the hamper",
        "day_of",
        { eventId: "evt_e2e_rs_brunch", runOffsetMinutes: -30 },
        1,
      ),
      task("tsk_e2e_rs_rings", "wed_e2e_runsheet", "Bring the rings", "day_of", null, 2),
      task("tsk_e2e_rs_cards", "wed_e2e_runsheet", "Order thank-you cards", "1m", null, 0),
    ])
    .run();
  db.insert(schema.taskAssignees)
    .values([
      hold("tsk_e2e_rs_greet", "whost_e2e_runsheet_owner", "wed_e2e_runsheet"),
      hold("tsk_e2e_rs_cake", "whost_e2e_fay", "wed_e2e_runsheet"),
      hold("tsk_e2e_rs_rings", "whost_e2e_runsheet_owner", "wed_e2e_runsheet"),
    ])
    .run();

  wedding("wed_e2e_rs_helper", "helper-wedding", "Helper Wedding");
  db.insert(schema.weddingHosts)
    .values([
      {
        id: "whost_e2e_gus",
        weddingId: "wed_e2e_rs_helper",
        osnProfileId: "usr_e2e_gus",
        addedByOsnProfileId: "usr_e2e_gus",
        role: "owner",
        createdAt: now,
      },
      {
        id: "whost_e2e_rs_helper_me",
        weddingId: "wed_e2e_rs_helper",
        osnProfileId: DEV_OWNER_PROFILE_ID,
        addedByOsnProfileId: "usr_e2e_gus",
        role: "helper",
        runSheetScope: "own",
        createdAt: now,
      },
    ])
    .run();
  db.insert(schema.events)
    .values([
      event(
        "evt_e2e_rsh_arrival",
        "wed_e2e_rs_helper",
        "Guest arrival",
        "2026-10-01T14:30:00+10:00",
        "",
        0,
        { venueName: "The Barn", address: "9 Barn Road, Exampleville NSW 2001" },
      ),
      event(
        "evt_e2e_rsh_speeches",
        "wed_e2e_rs_helper",
        "Speeches",
        "2026-10-01T16:00:00+10:00",
        "",
        1,
      ),
    ])
    .run();
  db.insert(schema.runOfShowItems)
    .values([
      ...runOfShow("evt_e2e_rsh_arrival", "wed_e2e_rs_helper", [["14:45", "Welcome drinks"]]),
      ...runOfShow("evt_e2e_rsh_speeches", "wed_e2e_rs_helper", [["16:10", "Best man"]]),
    ])
    .run();
  db.insert(schema.tasks)
    .values([
      task(
        "tsk_e2e_rsh_programmes",
        "wed_e2e_rs_helper",
        "Hand out programmes",
        "day_of",
        { eventId: "evt_e2e_rsh_arrival", runOffsetMinutes: -30 },
        0,
      ),
      task(
        "tsk_e2e_rsh_cue",
        "wed_e2e_rs_helper",
        "Cue the speeches",
        "day_of",
        { eventId: "evt_e2e_rsh_speeches", runOffsetMinutes: -10 },
        1,
      ),
    ])
    .run();
  db.insert(schema.taskAssignees)
    .values([
      hold("tsk_e2e_rsh_programmes", "whost_e2e_rs_helper_me", "wed_e2e_rs_helper"),
      hold("tsk_e2e_rsh_cue", "whost_e2e_gus", "wed_e2e_rs_helper"),
    ])
    .run();

  wedding("wed_e2e_money", "money-wedding", "Money Wedding");
  seatDevOwner(db, "wed_e2e_money", "whost_e2e_money_owner", now);
  // The wedding's other owner, who connected its Stripe account.
  db.insert(schema.weddingHosts)
    .values({
      id: "whost_e2e_kit",
      weddingId: "wed_e2e_money",
      osnProfileId: "usr_e2e_kit",
      addedByOsnProfileId: DEV_OWNER_PROFILE_ID,
      role: "owner",
      createdAt: now,
    })
    .run();
  db.insert(schema.registrySettings)
    .values({
      weddingId: "wed_e2e_money",
      published: false,
      cashGiftsEnabled: true,
      stripeAccountId: "acct_e2e_money",
      stripeConnectedByOsnProfileId: "usr_e2e_kit",
      stripeChargesEnabled: true,
      stripePayoutsEnabled: true,
      stripeDefaultCurrency: "AUD",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(schema.registryItems)
    .values({
      id: "reg_e2e_money_fund",
      weddingId: "wed_e2e_money",
      kind: "cash_fund",
      title: "Honeymoon fund",
      description: "A week somewhere warm.",
      targetMinor: 500_000,
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(schema.registryItems)
    .values({
      id: "reg_e2e_money_group",
      weddingId: "wed_e2e_money",
      kind: "cash_fund",
      allowPartial: true,
      title: "Espresso machine",
      description: "For slow Sunday mornings.",
      targetMinor: 120_000,
      sortOrder: 1,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(schema.registryItems)
    .values({
      id: "reg_e2e_money_mixer",
      weddingId: "wed_e2e_money",
      kind: "cash_fund",
      allowPartial: true,
      title: "Stand mixer",
      description: null,
      targetMinor: 50_000,
      sortOrder: 2,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(schema.families)
    .values(
      (["Okafor", "Lindqvist"] as const).map((familyName, i) => ({
        id: `fam_e2e_money_${i + 1}`,
        weddingId: "wed_e2e_money",
        publicId: `MONEY${i + 1}-E2E-GG0${i + 1}`,
        familyName,
        createdAt: now,
        updatedAt: now,
      })),
    )
    .run();
  const groupGift = (
    id: string,
    familyId: string,
    status: "succeeded" | "refunded" | "pending",
    amountMinor: number,
    item: { id: string; title: string } = { id: "reg_e2e_money_group", title: "Espresso machine" },
  ) => ({
    id,
    weddingId: "wed_e2e_money",
    itemId: item.id,
    itemTitle: item.title,
    familyId,
    status,
    amountMinor,
    currency: "AUD",
    stripeCheckoutSessionId: `cs_e2e_${id}`,
    stripePaymentIntentId: status === "pending" ? null : `pi_e2e_${id}`,
    createdAt: now,
    updatedAt: now,
  });
  db.insert(schema.registryContributions)
    .values([
      groupGift("rct_e2e_money_1", "fam_e2e_money_1", "succeeded", 80_000),
      groupGift("rct_e2e_money_2", "fam_e2e_money_2", "succeeded", 60_000),
      groupGift("rct_e2e_money_3", "fam_e2e_money_2", "refunded", 50_000),
      groupGift("rct_e2e_money_4", "fam_e2e_money_1", "pending", 10_000),
      groupGift("rct_e2e_money_5", "fam_e2e_money_1", "succeeded", 50_000, {
        id: "reg_e2e_money_mixer",
        title: "Stand mixer",
      }),
    ])
    .run();

  wedding("wed_e2e_shared_from", "ceremony-wedding", "Ceremony Wedding");
  seatDevOwner(db, "wed_e2e_shared_from", "whost_e2e_shared_from_owner", now);
  db.insert(schema.registrySettings)
    .values({
      weddingId: "wed_e2e_shared_from",
      stripeAccountId: "acct_e2e_shared",
      stripeConnectedByOsnProfileId: DEV_OWNER_PROFILE_ID,
      stripeChargesEnabled: true,
      stripePayoutsEnabled: true,
      stripeDefaultCurrency: "AUD",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  wedding("wed_e2e_shared_to", "party-wedding", "Party Wedding");
  seatDevOwner(db, "wed_e2e_shared_to", "whost_e2e_shared_to_owner", now);

  wedding("wed_e2e_oauth", "garden-wedding", "Garden Wedding");
  seatDevOwner(db, "wed_e2e_oauth", "whost_e2e_oauth_owner", now);

  // Two Ivory weddings to buy Gold for: one is granted it, and one is deleted
  // while its checkout is open, so its payment is refunded.
  wedding("wed_e2e_upgrade", "upgrade-wedding", "Upgrade Wedding", undefined, "ivory");
  seatDevOwner(db, "wed_e2e_upgrade", "whost_e2e_upgrade_owner", now);
  wedding("wed_e2e_upgrade_refund", "refund-wedding", "Refund Wedding", undefined, "ivory");
  seatDevOwner(db, "wed_e2e_upgrade_refund", "whost_e2e_upgrade_refund_owner", now);
  // An open registry with no account: the OAuth connect fills an existing row.
  db.insert(schema.registrySettings)
    .values({ weddingId: "wed_e2e_oauth", createdAt: now, updatedAt: now })
    .run();

  wedding("wed_e2e_emails", "emails-wedding", "Emails Wedding");
  seatDevOwner(db, "wed_e2e_emails", "whost_e2e_emails_owner", now);
  db.insert(schema.families)
    .values({
      id: "fam_e2e_tanaka",
      weddingId: "wed_e2e_emails",
      publicId: "TANAKA-E2E-EM01",
      familyName: "Tanaka",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(schema.guests)
    .values([
      {
        id: "gst_e2e_gus",
        familyId: "fam_e2e_tanaka",
        firstName: "Gus",
        lastName: "Tanaka",
        sortOrder: 0,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "gst_e2e_hana",
        familyId: "fam_e2e_tanaka",
        firstName: "Hana",
        lastName: "Tanaka",
        sortOrder: 1,
        createdAt: now,
        updatedAt: now,
        email: "hana.own@e2e.test",
        // The value `hashGuestEmail` (services/email-suppression.ts) gives,
        // computed with node:crypto because the seed runs synchronously.
        emailHash: createHash("sha256").update("wed_e2e_emails:hana.own@e2e.test").digest("hex"),
        emailSource: "guest",
        emailConsentAt: now,
        emailConsentVersion: GUEST_EMAIL_CONSENT.version,
      },
    ])
    .run();

  // Gus withdrew the address the flow's second sheet gives him
  // (`CIRE_ORGANISER.emails.sheetAddresses.second`), so re-adding it warns.
  db.insert(schema.emailSuppressions)
    .values({
      id: "sup_e2e_gus",
      weddingId: "wed_e2e_emails",
      emailHash: createHash("sha256").update("wed_e2e_emails:gus.second@e2e.test").digest("hex"),
      guestId: "gst_e2e_gus",
      reason: "guest_removed",
      createdAt: now,
    })
    .run();

  const sampleton = db
    .select({ id: schema.families.id })
    .from(schema.families)
    .where(eq(schema.families.publicId, "TESTTWO-OAK-BB22"))
    .get();
  if (sampleton) {
    db.update(schema.guests)
      .set({
        email: "bo.sampleton@e2e.test",
        emailHash: createHash("sha256")
          .update(`${schema.BOOTSTRAP_WEDDING_ID}:bo.sampleton@e2e.test`)
          .digest("hex"),
        emailSource: "organiser_attested",
        emailConsentAt: now,
        emailConsentVersion: ORGANISER_EMAIL_ATTESTATION.version,
        emailAttestedByOsnProfileId: DEV_OWNER_PROFILE_ID,
      })
      .where(and(eq(schema.guests.familyId, sampleton.id), eq(schema.guests.firstName, "Bo")))
      .run();
  }

  seedE2eSeating(db, now);
  seedE2eSeatingLocked(db, now);
  seedE2eSettings(db, now);
  seedE2eFund(db, now);
  seedE2ePayoutAccounts(db, now);
  seedE2eEnquiries(db, now);
  seedE2eVendorBilling(db, now);
  seedE2eEnvelope(db, now);
  seedE2eLegacyEvent(db, now);
  seedE2eCreationBound(db, now);
  seedE2eCache(db, now);
}

/**
 * `wed_e2e_handover` and `wed_e2e_absent`, for {@link seedE2eOrganiser}: two
 * Gold weddings whose Stripe account (Express, no `stripe_account_type`) can
 * charge and pays out in AUD, for handing money gifts over and replacing an
 * account in the Money gifts panel (`tests/support/cire-payout-account.ts` in
 * `tools/e2e`).
 *
 * - Handover Wedding: the dev profile connected its account and owns it with
 *   Kit (`usr_e2e_kit`), so the hosts panel refuses the dev profile's own
 *   step-down and leave until it hands money gifts to Kit. Money gifts on.
 * - Absent Holder Wedding: Kit connected its account and is an editor there
 *   now, as a holder who left before the hosts writes refused it would be, so
 *   money gifts are closed and the dev profile, its one owner, may replace the
 *   account. Money gifts off, so the flow can ask to turn them on.
 *
 * The flow retires the first account before any other wedding of the dev
 * profile asks which accounts it may reuse, and the second is Kit's, so
 * neither is offered elsewhere. The values a flow checks are written out
 * again as `CIRE_ORGANISER.handover` and `CIRE_ORGANISER.absent` in
 * `tools/e2e/src/config.ts`.
 */
function seedE2ePayoutAccounts(db: TestDb, now: Date): void {
  const seeded = [
    {
      id: "wed_e2e_handover",
      slug: "handover-wedding",
      displayName: "Handover Wedding",
      account: "acct_e2e_handover",
      holder: DEV_OWNER_PROFILE_ID,
      kitRole: "owner",
      cashGiftsEnabled: true,
    },
    {
      id: "wed_e2e_absent",
      slug: "absent-holder-wedding",
      displayName: "Absent Holder Wedding",
      account: "acct_e2e_absent",
      holder: "usr_e2e_kit",
      kitRole: "editor",
      cashGiftsEnabled: false,
    },
  ] as const;
  for (const w of seeded) {
    db.insert(schema.weddings)
      .values({
        id: w.id,
        slug: w.slug,
        displayName: w.displayName,
        tier: "gold",
        tierSource: "comp",
        tierGrantedBy: "script:e2e-seed",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    seatDevOwner(db, w.id, `whost_${w.id}_owner`, now);
    db.insert(schema.weddingHosts)
      .values({
        id: `whost_${w.id}_kit`,
        weddingId: w.id,
        osnProfileId: "usr_e2e_kit",
        addedByOsnProfileId: DEV_OWNER_PROFILE_ID,
        role: w.kitRole,
        createdAt: now,
      })
      .run();
    db.insert(schema.registrySettings)
      .values({
        weddingId: w.id,
        cashGiftsEnabled: w.cashGiftsEnabled,
        stripeAccountId: w.account,
        stripeConnectedByOsnProfileId: w.holder,
        stripeChargesEnabled: true,
        stripePayoutsEnabled: true,
        stripeDefaultCurrency: "AUD",
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }
}

/**
 * `wed_e2e_settings`, for {@link seedE2eOrganiser}: a Gold wedding the dev
 * profile owns alone, for `cire-checklist-holders`' settings steps, which
 * redeem codes on it, re-mint its family codes and delete and restore it, so
 * no other flow's wedding is changed by any of them. Its Gold is a comp, as
 * an operator grant (`scripts/grant-tier.ts`) records one.
 *
 * - Two households of one guest each. Nguyen's code has been sent, so the
 *   re-mint warns that a family already holds a code that will stop working.
 * - Two live unlock codes, one use each, stored as `hashRecoveryCode` of the
 *   code as `scripts/mint-unlock-code.ts` stores them: a Gold one, which the
 *   wedding already holds, so redeeming it is refused and spends nothing, and
 *   a Crimson one, which raises the wedding to Crimson.
 */
function seedE2eSettings(db: TestDb, now: Date): void {
  const weddingId = "wed_e2e_settings";
  db.insert(schema.weddings)
    .values({
      id: weddingId,
      slug: "settings-wedding",
      displayName: "Settings Wedding",
      tier: "gold",
      tierSource: "comp",
      tierGrantedBy: "script:e2e-seed",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  seatDevOwner(db, weddingId, "whost_e2e_settings_owner", now);
  const households = [
    { id: "fam_e2e_settings_nguyen", code: "NGUYEN-E2E-ST01", name: "Nguyen", sent: true },
    { id: "fam_e2e_settings_patel", code: "PATEL-E2E-ST02", name: "Patel", sent: false },
  ];
  households.forEach((household, sortOrder) => {
    db.insert(schema.families)
      .values({
        id: household.id,
        weddingId,
        publicId: household.code,
        familyName: household.name,
        codeSharedAt: household.sent ? now : null,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(schema.guests)
      .values({
        id: `gst_e2e_settings_${household.name.toLowerCase()}`,
        familyId: household.id,
        firstName: household.name === "Nguyen" ? "Linh" : "Ravi",
        lastName: household.name,
        sortOrder,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  });
  db.insert(schema.unlockCodes)
    .values([
      {
        id: "ulc_e2e_settings_gold",
        codeHash: hashRecoveryCode("e2e0-901d-0000-0001"),
        tier: "gold",
        maxRedemptions: 1,
        createdBy: "script:e2e-seed",
        createdAt: now,
      },
      {
        id: "ulc_e2e_settings_crimson",
        codeHash: hashRecoveryCode("e2e0-c41f-0000-0002"),
        tier: "crimson",
        maxRedemptions: 1,
        createdBy: "script:e2e-seed",
        createdAt: now,
      },
    ])
    .run();
}

/**
 * `wed_e2e_fund`, for {@link seedE2eOrganiser}: Fund Wedding, where
 * `cire-registry-money` adds a cash fund through the portal's form and a guest
 * gives to it through the Stripe stand-in.
 *
 * - On Gold, the tier a gift list needs, with the list published and nothing
 *   on it: the flow adds the fund.
 * - Money gifts on, and an Express account (no `stripe_account_type`) that can
 *   charge and pays out in AUD, the wedding's currency. Kit, its second owner,
 *   connected it, so the dev profile is never offered it for another wedding.
 * - One household, Parkes, of one guest, Pia, invited to one event with no
 *   address or venue, so the invitation embeds no map.
 *
 * The values a flow checks are written out again as `CIRE_ORGANISER.fund` in
 * `tools/e2e/src/config.ts`.
 */
function seedE2eFund(db: TestDb, now: Date): void {
  const weddingId = "wed_e2e_fund";
  const eventId = "evt_e2e_fund_reception";
  db.insert(schema.weddings)
    .values({
      id: weddingId,
      slug: "fund-wedding",
      displayName: "Fund Wedding",
      tier: "gold",
      tierSource: "comp",
      tierGrantedBy: "script:e2e-seed",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  seatDevOwner(db, weddingId, "whost_e2e_fund_owner", now);
  db.insert(schema.weddingHosts)
    .values({
      id: "whost_e2e_fund_kit",
      weddingId,
      osnProfileId: "usr_e2e_kit",
      addedByOsnProfileId: DEV_OWNER_PROFILE_ID,
      role: "owner",
      createdAt: now,
    })
    .run();
  db.insert(schema.events)
    .values({
      id: eventId,
      weddingId,
      slug: "reception",
      name: "Reception",
      startAt: "2099-06-20T16:00:00+00:00",
      endAt: "2099-06-20T22:00:00+00:00",
      timezone: "UTC",
    })
    .run();
  db.insert(schema.families)
    .values({
      id: "fam_e2e_fund",
      weddingId,
      publicId: "PARKES-E2E-FD01",
      familyName: "Parkes",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(schema.guests)
    .values({
      id: "gst_e2e_fund_pia",
      familyId: "fam_e2e_fund",
      firstName: "Pia",
      lastName: "Parkes",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(schema.guestEvents).values({ guestId: "gst_e2e_fund_pia", eventId }).run();
  db.insert(schema.registrySettings)
    .values({
      weddingId,
      published: true,
      cashGiftsEnabled: true,
      stripeAccountId: "acct_e2e_fund",
      stripeConnectedByOsnProfileId: "usr_e2e_kit",
      stripeChargesEnabled: true,
      stripePayoutsEnabled: true,
      stripeDefaultCurrency: "AUD",
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

/**
 * `wed_e2e_enquiries`, for {@link seedE2eOrganiser}: a Crimson wedding, the
 * tier the vendor directory and enquiries need, comped as an operator grant
 * records one, that the dev profile owns alone, for `cire-registry-money`'s
 * enquiry steps. Two listings are live in the directory:
 *
 * - Willow & Fern Florals, not yet in the wedding, listed as the vendor portal
 *   lists one: its organisation owns it and no vendor profile is on it
 *   (`claimed_by_profile_id` NULL). Its organisation holds `vendor_pro` on the
 *   suite's billing stand-in, so an enquiry to it waits on the listing
 *   (`pending_body`); and since the listing is owned, it mints no claim link.
 * - Harbour Strings, claimed, whose enquiry from this wedding the vendor has
 *   already answered with a $4,800 quote. A quote reaches a couple only
 *   through the vendor chat, so it is seeded, and the suite's Zap stand-in
 *   holds its chat (`chat_e2e_harbour_strings`) with the vendor's message;
 *   Add to budget reads the quote from the enquiry row.
 *
 * Directory listings are not a wedding's own rows, but only the E2E stack seeds
 * these two, and no other flow opens the directory.
 */
function seedE2eEnquiries(db: TestDb, now: Date): void {
  const weddingId = "wed_e2e_enquiries";
  db.insert(schema.weddings)
    .values({
      id: weddingId,
      slug: "enquiries-wedding",
      displayName: "Enquiries Wedding",
      tier: "crimson",
      tierSource: "comp",
      tierGrantedBy: "script:e2e-seed",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  seatDevOwner(db, weddingId, "whost_e2e_enquiries_owner", now);
  db.insert(schema.directoryVendors)
    .values([
      {
        id: "dir_e2e_enq_florals",
        ownerOrgId: "org_e2e_willow_fern",
        claimedByProfileId: null,
        name: "Willow & Fern Florals",
        description: "Seasonal flowers, arranged loose.",
        locationText: "Sydney",
        listed: "live",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "dir_e2e_enq_strings",
        ownerOrgId: "org_e2e_harbour_strings",
        claimedByProfileId: "usr_e2e_harbour",
        name: "Harbour Strings",
        description: "A string quartet for the ceremony and the drinks after.",
        locationText: "Sydney",
        listed: "live",
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();
  db.insert(schema.directoryVendorCategories)
    .values([
      { directoryVendorId: "dir_e2e_enq_florals", category: "florals" },
      { directoryVendorId: "dir_e2e_enq_strings", category: "music_entertainment" },
    ])
    .run();
  db.insert(schema.vendors)
    .values({
      id: "vnd_e2e_enq_strings",
      weddingId,
      directoryVendorId: "dir_e2e_enq_strings",
      name: "Harbour Strings",
      category: "music_entertainment",
      status: "quoted",
      quotedMinor: 480_000,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(schema.vendorEnquiries)
    .values({
      id: "enq_e2e_strings",
      weddingId,
      directoryVendorId: "dir_e2e_enq_strings",
      vendorId: "vnd_e2e_enq_strings",
      zapChatId: "chat_e2e_harbour_strings",
      status: "quoted",
      createdBy: DEV_OWNER_PROFILE_ID,
      quotedMinor: 480_000,
      lastMessageAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

/**
 * `wed_e2e_vendor_billing`, `wed_e2e_vendor_billing_told` and
 * `wed_e2e_vendor_billing_after`, for {@link seedE2eOrganiser}: three Crimson
 * weddings, comped, that the dev profile owns alone, for
 * `cire-registry-money`'s vendor billing steps. One listing is live in the
 * directory, Lumen Photography, claimed by `usr_e2e_lumen` and owned by
 * `org_e2e_lumen_photo`, with an address an email enquiry can go to. Whether
 * the organisation holds `vendor_pro` is the suite's billing stand-in's to
 * say, not a row here. No wedding holds an enquiry or a vendor yet.
 */
function seedE2eVendorBilling(db: TestDb, now: Date): void {
  const weddings = [
    { id: "wed_e2e_vendor_billing", slug: "email-enquiry-wedding", name: "Email Enquiry Wedding" },
    {
      id: "wed_e2e_vendor_billing_told",
      slug: "told-enquiry-wedding",
      name: "Told Enquiry Wedding",
    },
    {
      id: "wed_e2e_vendor_billing_after",
      slug: "thread-enquiry-wedding",
      name: "Thread Enquiry Wedding",
    },
  ];
  for (const wedding of weddings) {
    db.insert(schema.weddings)
      .values({
        id: wedding.id,
        slug: wedding.slug,
        displayName: wedding.name,
        tier: "crimson",
        tierSource: "comp",
        tierGrantedBy: "script:e2e-seed",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    seatDevOwner(db, wedding.id, `whost_${wedding.id}_owner`, now);
  }
  db.insert(schema.directoryVendors)
    .values({
      id: "dir_e2e_billing_lumen",
      ownerOrgId: "org_e2e_lumen_photo",
      claimedByProfileId: "usr_e2e_lumen",
      name: "Lumen Photography",
      description: "Documentary photography, from the getting ready to the last dance.",
      email: "lumen@e2e.test",
      locationText: "Sydney",
      listed: "live",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(schema.directoryVendorCategories)
    .values({ directoryVendorId: "dir_e2e_billing_lumen", category: "photography" })
    .run();
}

/**
 * A wedding whose first event was saved before the editor door checked an
 * event's name, times and zone, for `cire-event-details.flow.ts`: no name,
 * a Start and End with no UTC offset, and a zone no runtime resolves. The
 * editor saves around such a row, says what to fix, and takes the fix. Its
 * own wedding, seated to the dev owner, so no guest-facing flow reads it.
 * Every value the flow checks is written out again as `CIRE_LEGACY_EVENT` in
 * `tools/e2e/src/config.ts`; a change here goes there too.
 */
function seedE2eLegacyEvent(db: TestDb, now: Date): void {
  const weddingId = "wed_e2e_legacy_event";
  db.insert(schema.weddings)
    .values({
      id: weddingId,
      slug: "legacy-event-wedding",
      displayName: "Legacy Event Wedding",
      tier: "gold",
      tierSource: "comp",
      tierGrantedBy: "script:e2e-seed",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  seatDevOwner(db, weddingId, "whost_e2e_legacy_event_owner", now);
  db.insert(schema.events)
    .values([
      {
        id: "evt_e2e_legacy",
        weddingId,
        slug: "untitled",
        name: "",
        startAt: "2026-11-14T15:00",
        endAt: "2026-11-14T17:00",
        timezone: "AEST",
        sortOrder: 0,
      },
      {
        id: "evt_e2e_legacy_reception",
        weddingId,
        slug: "reception",
        name: "Reception",
        startAt: "2026-11-14T18:00:00+11:00",
        endAt: "",
        timezone: "Australia/Sydney",
        sortOrder: 1,
      },
    ])
    .run();
}

/**
 * Two weddings close to the guest-data sweep's three years from creation, for
 * `cire-event-details.flow.ts`, each seated to the dev owner, on the free tier
 * and with no household: the warning needs neither a plan nor guest data.
 * `wed_e2e_bound`, created 2023-11-30 at noon UTC, two months short of three
 * years on the suite's clock (`CLOCK_T0`, 2026-10-01): its Ceremony's Start
 * holds a date and no time, which the sweep cannot read and the editor asks
 * the hosts to finish; its Reception reads. `wed_e2e_bound_empty`, created
 * 2023-12-10 at noon UTC, has no events. Noon UTC keeps each bound on the same
 * date from UTC−11 to UTC+11; the E2E browser runs at UTC. Every value the
 * flow checks is written out again as `CIRE_BOUND` in
 * `tools/e2e/src/config.ts`; a change here goes there too.
 */
function seedE2eCreationBound(db: TestDb, now: Date): void {
  const wedding = (id: string, slug: string, displayName: string, createdAt: Date) => {
    db.insert(schema.weddings)
      .values({ id, slug, displayName, createdAt, updatedAt: createdAt })
      .run();
    seatDevOwner(db, id, `whost_${id}_owner`, now);
  };
  wedding(
    "wed_e2e_bound",
    "undated-wedding",
    "Undated Wedding",
    new Date("2023-11-30T12:00:00.000Z"),
  );
  wedding(
    "wed_e2e_bound_empty",
    "eventless-wedding",
    "Eventless Wedding",
    new Date("2023-12-10T12:00:00.000Z"),
  );
  db.insert(schema.events)
    .values([
      {
        id: "evt_e2e_bound_ceremony",
        weddingId: "wed_e2e_bound",
        slug: "ceremony",
        name: "Ceremony",
        startAt: "2027-02-06",
        endAt: "",
        timezone: "Australia/Sydney",
        sortOrder: 0,
      },
      {
        id: "evt_e2e_bound_reception",
        weddingId: "wed_e2e_bound",
        slug: "reception",
        name: "Reception",
        startAt: "2027-02-06T18:00:00+11:00",
        endAt: "",
        timezone: "Australia/Sydney",
        sortOrder: 1,
      },
    ])
    .run();
}

/**
 * The R2 key of `wed_e2e_envelope`'s hero image. The seed stores only the key;
 * the local server puts the bytes behind it (`applyE2eOrganiserAssets`).
 */
const E2E_ENVELOPE_HERO_KEY = "assets/wed_e2e_envelope/hero-e0000000-0000-4000-8000-0000000000e1";

/**
 * The R2 key of `wed_e2e_seating`'s invite hero: the envelope hero's bytes
 * again, under that wedding's own key (`applyE2eOrganiserAssets`).
 */
const E2E_SEATING_HERO_KEY = "assets/wed_e2e_seating/hero-e0000000-0000-4000-8000-0000000000e2";

/**
 * Three weddings for the envelope E2E flow (`cire-invite-envelope.flow.ts`),
 * for {@link seedE2eOrganiser}. None has a seat: guests open them, and no
 * organiser flow changes them. Their own weddings, so no other flow's invite
 * gains an envelope.
 *
 * - `wed_e2e_envelope`: on Crimson, so its guests are served its premium
 *   envelope, the Wax seal, over a hero with a title, a subtitle and an image
 *   cropped for both breakpoints, so the opening draws the hero's text and its
 *   crop layers.
 * - `wed_e2e_envelope_plain`: the same envelope over a hero with a title and
 *   no image, the path where the opening fetches no picture, in the gala
 *   design pack, so the flow plays the opening in both packs.
 * - `wed_e2e_no_envelope`: a shown hero and no envelope, so the flow can see
 *   the browser able to play one and the page asking for none.
 */
function seedE2eEnvelope(db: TestDb, now: Date): void {
  const plain = (
    weddingId: string,
    slug: string,
    title: string,
    envelope: boolean,
    designId: DesignId = "classic",
  ) => {
    db.insert(schema.weddings)
      .values({
        id: weddingId,
        slug,
        displayName: title,
        tier: envelope ? "crimson" : "gold",
        tierSource: "comp",
        tierGrantedBy: "script:e2e-seed",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(schema.weddingInviteCustomisations)
      .values({
        weddingId,
        heroTitle: title,
        designId,
        envelopeId: envelope ? ("wax-seal" satisfies EnvelopeId) : null,
        updatedAt: now,
      })
      .run();
  };
  plain("wed_e2e_envelope_plain", "plain-envelope-wedding", "Plain Envelope Wedding", true, "gala");
  plain("wed_e2e_no_envelope", "no-envelope-wedding", "No Envelope Wedding", false);

  const weddingId = "wed_e2e_envelope";
  db.insert(schema.weddings)
    .values({
      id: weddingId,
      slug: "envelope-wedding",
      displayName: "Envelope Wedding",
      tier: "crimson",
      tierSource: "comp",
      tierGrantedBy: "script:e2e-seed",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(schema.weddingInviteCustomisations)
    .values({
      weddingId,
      heroTitle: "Envelope Wedding",
      heroSubtitle: "20 June 2099 · Sydney",
      heroImageKey: E2E_ENVELOPE_HERO_KEY,
      heroImageCrop: JSON.stringify({ x: 0, y: 0.1, w: 1, h: 0.7 }),
      heroImageCropMobile: JSON.stringify({ x: 0.3, y: 0, w: 0.45, h: 1 }),
      envelopeId: "wax-seal" satisfies EnvelopeId,
      updatedAt: now,
      imagesUpdatedAt: now,
    })
    .run();
}

/**
 * `wed_e2e_cache`, for {@link seedE2eOrganiser}: a Gold wedding the dev profile
 * owns alone, for `cire-checklist-starter`'s steps that count what the portal
 * reads as it moves between views, and write in one view to read in another.
 * Two events, the Ceremony and the Reception; one household, Alpha, whose Ada
 * and Bo are invited to both; Ada has replied to the Ceremony, and that reply
 * is a change this organiser has not seen, so the RSVP table badges it and
 * marks it seen. No tasks, so the checklist offers the starter. No other flow
 * reads it.
 */
function seedE2eCache(db: TestDb, now: Date): void {
  const weddingId = "wed_e2e_cache";
  const ceremony = "evt_e2e_cache_ceremony";
  const reception = "evt_e2e_cache_reception";
  const familyId = "fam_e2e_cache_alpha";
  const ada = "gst_e2e_cache_ada";
  const bo = "gst_e2e_cache_bo";
  db.insert(schema.weddings)
    .values({
      id: weddingId,
      slug: "cache-wedding",
      displayName: "Cache Wedding",
      tier: "gold",
      weddingDate: "2099-06-20",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  seatDevOwner(db, weddingId, "whost_e2e_cache_owner", now);
  db.insert(schema.events)
    .values([
      {
        id: ceremony,
        weddingId,
        slug: "ceremony",
        name: "Ceremony",
        startAt: "2099-06-20T15:00:00+00:00",
        endAt: "2099-06-20T16:00:00+00:00",
        timezone: "UTC",
        sortOrder: 0,
      },
      {
        id: reception,
        weddingId,
        slug: "reception",
        name: "Reception",
        startAt: "2099-06-20T18:00:00+00:00",
        endAt: "2099-06-20T23:00:00+00:00",
        timezone: "UTC",
        sortOrder: 1,
      },
    ])
    .run();
  db.insert(schema.families)
    .values({
      id: familyId,
      weddingId,
      publicId: "TESTCACHE-ALP-0001",
      familyName: "Alpha",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  [
    { id: ada, first: "Ada" },
    { id: bo, first: "Bo" },
  ].forEach((person, sortOrder) => {
    db.insert(schema.guests)
      .values({
        id: person.id,
        familyId,
        firstName: person.first,
        lastName: "Alpha",
        sortOrder,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    for (const eventId of [ceremony, reception]) {
      db.insert(schema.guestEvents).values({ guestId: person.id, eventId }).run();
    }
  });
  db.insert(schema.rsvps)
    .values({
      id: "rsvp_e2e_cache_ada",
      guestId: ada,
      eventId: ceremony,
      status: "attending",
      createdAt: now,
    })
    .run();
  db.insert(schema.rsvpChanges)
    .values({
      weddingId,
      familyId,
      guestId: ada,
      eventId: ceremony,
      kind: "reply_new",
      createdAt: now,
    })
    .run();
}

/** `wed_e2e_seating_locked`, for {@link seedE2eOrganiser}: a wedding on Ivory
 *  that kept two seating plans from its time on Gold. */
function seedE2eSeatingLocked(db: TestDb, now: Date): void {
  const weddingId = "wed_e2e_seating_locked";
  const eventId = "evt_e2e_locked_rec";
  const familyId = "fam_e2e_locked_alpha";
  db.insert(schema.weddings)
    .values({
      id: weddingId,
      slug: "seating-locked",
      displayName: "Seating Locked Wedding",
      tier: "ivory",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  seatDevOwner(db, weddingId, "whost_e2e_locked_owner", now);
  db.insert(schema.events)
    .values({
      id: eventId,
      weddingId,
      slug: "reception",
      name: "Reception",
      startAt: "2099-06-20T18:00:00+00:00",
      endAt: "2099-06-20T23:00:00+00:00",
      timezone: "UTC",
    })
    .run();
  db.insert(schema.families)
    .values({
      id: familyId,
      weddingId,
      publicId: "TESTLOCK-ALP-0001",
      familyName: "Alpha",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  const people = [
    { id: "gst_e2e_locked_ada", first: "Ada" },
    { id: "gst_e2e_locked_bo", first: "Bo" },
  ];
  people.forEach((person, sortOrder) => {
    db.insert(schema.guests)
      .values({
        id: person.id,
        familyId,
        firstName: person.first,
        lastName: "Alpha",
        sortOrder,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(schema.guestEvents).values({ guestId: person.id, eventId }).run();
    db.insert(schema.rsvps)
      .values({
        id: `rsvp_${person.id}`,
        guestId: person.id,
        eventId,
        status: "attending",
        createdAt: now,
      })
      .run();
  });
  const plans = [
    {
      id: "spl_e2e_locked_1",
      name: "Plan 1",
      selected: true,
      table: { id: "stb_e2e_locked_1", name: "Table 1", capacity: 4 },
      seated: ["gst_e2e_locked_ada"],
    },
    {
      id: "spl_e2e_locked_2",
      name: "Garden",
      selected: false,
      table: { id: "stb_e2e_locked_2", name: "Lawn", capacity: 6 },
      seated: ["gst_e2e_locked_ada", "gst_e2e_locked_bo"],
    },
  ];
  // The plan in use is the newer by a minute, so only the in-use term of the
  // every-plan file's order prints it first.
  const later = new Date(now.getTime() + 60_000);
  for (const plan of plans) {
    db.insert(schema.seatingPlans)
      .values({
        id: plan.id,
        weddingId,
        eventId,
        name: plan.name,
        selected: plan.selected,
        createdAt: plan.selected ? later : now,
        updatedAt: now,
      })
      .run();
    db.insert(schema.seatingTables)
      .values({
        id: plan.table.id,
        weddingId,
        eventId,
        planId: plan.id,
        name: plan.table.name,
        capacity: plan.table.capacity,
        sortOrder: 0,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    for (const guestId of plan.seated) {
      db.insert(schema.seatingAssignments)
        .values({ tableId: plan.table.id, planId: plan.id, eventId, guestId, createdAt: now })
        .run();
    }
  }
}

/** `wed_e2e_seating`, for {@link seedE2eOrganiser}. Every seating row names
 *  its plan. */
function seedE2eSeating(db: TestDb, now: Date): void {
  const weddingId = "wed_e2e_seating";
  const reception = "evt_e2e_seating_rec";
  const party = "evt_e2e_seating_party";
  const planId = "spl_e2e_seating_1";
  db.insert(schema.weddings)
    .values({
      id: weddingId,
      slug: "seating-wedding",
      displayName: "Seating Wedding",
      tier: "gold",
      tierSource: "comp",
      tierGrantedBy: "script:e2e-seed",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  seatDevOwner(db, weddingId, "whost_e2e_seating_owner", now);
  db.insert(schema.events)
    .values([
      {
        id: reception,
        weddingId,
        slug: "reception",
        name: "Reception",
        startAt: "2099-06-20T18:00:00+00:00",
        endAt: "2099-06-20T23:00:00+00:00",
        timezone: "UTC",
        sortOrder: 0,
      },
      {
        id: party,
        weddingId,
        slug: "after-party",
        name: "After party",
        startAt: "2099-06-20T23:00:00+00:00",
        endAt: "2099-06-21T02:00:00+00:00",
        timezone: "UTC",
        sortOrder: 1,
      },
    ])
    .run();
  const households = [
    { id: "fam_e2e_seating_alpha", code: "TESTSEAT-ALP-0001", name: "Alpha" },
    { id: "fam_e2e_seating_charlie", code: "TESTSEAT-CHA-0002", name: "Charlie" },
  ];
  for (const household of households) {
    db.insert(schema.families)
      .values({
        id: household.id,
        weddingId,
        publicId: household.code,
        familyName: household.name,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }
  const people = [
    { id: "gst_e2e_seating_ada", family: "fam_e2e_seating_alpha", first: "Ada", last: "Alpha" },
    { id: "gst_e2e_seating_bo", family: "fam_e2e_seating_alpha", first: "Bo", last: "Alpha" },
    { id: "gst_e2e_seating_cy", family: "fam_e2e_seating_charlie", first: "Cy", last: "Charlie" },
  ];
  people.forEach((person, sortOrder) => {
    db.insert(schema.guests)
      .values({
        id: person.id,
        familyId: person.family,
        firstName: person.first,
        lastName: person.last,
        sortOrder,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(schema.guestEvents).values({ guestId: person.id, eventId: reception }).run();
    db.insert(schema.rsvps)
      .values({
        id: `rsvp_${person.id}`,
        guestId: person.id,
        eventId: reception,
        status: "attending",
        createdAt: now,
      })
      .run();
  });
  // The after party invites Ada alone, and has no seating plan yet.
  db.insert(schema.guestEvents).values({ guestId: "gst_e2e_seating_ada", eventId: party }).run();
  db.insert(schema.seatingPlans)
    .values({
      id: planId,
      weddingId,
      eventId: reception,
      name: "Plan 1",
      selected: true,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  const tables = [
    {
      id: "stb_e2e_seating_1",
      name: "Table 1",
      seated: ["gst_e2e_seating_ada", "gst_e2e_seating_bo"],
    },
    { id: "stb_e2e_seating_2", name: "Table 2", seated: ["gst_e2e_seating_cy"] },
  ];
  tables.forEach((table, sortOrder) => {
    db.insert(schema.seatingTables)
      .values({
        id: table.id,
        weddingId,
        eventId: reception,
        planId,
        name: table.name,
        capacity: 4,
        sortOrder,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    for (const guestId of table.seated) {
      db.insert(schema.seatingAssignments)
        .values({ tableId: table.id, planId, eventId: reception, guestId, createdAt: now })
        .run();
    }
  });
  // An invite hero picture, so the whole-wedding archive the flow downloads
  // holds a file from R2 (`cire-seating.flow.ts`). The flow never opens the
  // invite.
  db.insert(schema.weddingInviteCustomisations)
    .values({
      weddingId,
      heroImageKey: E2E_SEATING_HERO_KEY,
      updatedAt: now,
      imagesUpdatedAt: now,
    })
    .run();
}

/**
 * The local dev server's reading of `CIRE_E2E_ORGANISER`: `"1"` adds the
 * organiser weddings (`seedE2eOrganiser`); anything else, unset included,
 * leaves the seed as it is, which is what every `bun run dev` without the E2E
 * suite gets.
 */
export function applyE2eOrganiser(
  db: TestDb,
  env: Readonly<Record<string, string | undefined>>,
): void {
  if (env.CIRE_E2E_ORGANISER === "1") seedE2eOrganiser(db);
}

/**
 * The image bytes behind the organiser weddings' keys, for the local server's
 * assets stub, under the same `CIRE_E2E_ORGANISER` reading as
 * {@link applyE2eOrganiser}: one picture, a generated bokeh backdrop committed
 * beside this file, as the envelope wedding's hero and the seating wedding's.
 */
export async function applyE2eOrganiserAssets(
  assets: AssetsBucket,
  env: Readonly<Record<string, string | undefined>>,
): Promise<void> {
  if (env.CIRE_E2E_ORGANISER !== "1") return;
  const bytes = await Bun.file(new URL("./e2e-envelope-hero.jpg", import.meta.url)).arrayBuffer();
  await Promise.all(
    [E2E_ENVELOPE_HERO_KEY, E2E_SEATING_HERO_KEY].map((key) =>
      assets.put(key, bytes, { httpMetadata: { contentType: "image/jpeg" } }),
    ),
  );
}

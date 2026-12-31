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
import type { FrameId } from "@cire/invite-frames";
import { hashRecoveryCode } from "@shared/crypto/recovery";
import { LOCAL_SQLITE_BUSY_TIMEOUT_MS } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import { and, eq, isNull, ne } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";

import { DEFAULT_RSVP_DEADLINE_TIMEZONE, resolveRsvpDeadline } from "../lib/rsvp-deadline";
import { generateFamilyCode } from "../services/family-code";
import type { CodeStyle } from "../services/family-code";
import type { AssetsBucket } from "../services/invite-assets";
import type { Db } from "./index";

export { DEV_OWNER_PROFILE_ID, DEV_OWNER_SEAT_ID };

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
  deleted_by_osn_profile_id TEXT,
  wedding_month TEXT CONSTRAINT weddings_wedding_month_ck CHECK (wedding_month IS NULL OR wedding_month GLOB '[0-9][0-9][0-9][0-9]-0[1-9]' OR wedding_month GLOB '[0-9][0-9][0-9][0-9]-1[0-2]'),
  onboarding_step TEXT,
  onboarding_completed_at INTEGER CONSTRAINT weddings_onboarding_completed_ck CHECK (onboarding_completed_at IS NULL OR onboarding_step IS NOT NULL),
  country TEXT CONSTRAINT weddings_country_ck CHECK (country IS NULL OR country GLOB '[A-Z][A-Z]')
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
  code_changed_at INTEGER,
  first_opened_at INTEGER,
  deactivated_at INTEGER,
  source TEXT NOT NULL DEFAULT 'import',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS families_wedding_idx ON families(wedding_id);
CREATE UNIQUE INDEX IF NOT EXISTS families_one_host_per_wedding ON families(wedding_id) WHERE kind = 'host';

CREATE TABLE IF NOT EXISTS removed_households (
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  public_id TEXT NOT NULL,
  household_id TEXT NOT NULL,
  name_key TEXT NOT NULL,
  code_changed_at INTEGER,
  created_at INTEGER NOT NULL,
  deactivated_at INTEGER,
  removed_at INTEGER NOT NULL,
  PRIMARY KEY (wedding_id, public_id)
);
CREATE INDEX IF NOT EXISTS removed_households_household_idx ON removed_households(household_id);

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

CREATE TABLE IF NOT EXISTS guest_comms_log (
  id TEXT PRIMARY KEY,
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  guest_id TEXT NOT NULL REFERENCES guests(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  result TEXT NOT NULL,
  reason TEXT,
  via_account INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  CONSTRAINT guest_comms_log_kind_ck CHECK (kind in ('address_confirmation','address_saved','save_the_date','invite_live','rsvp_chaser','rsvp_reminder','event_update')),
  CONSTRAINT guest_comms_log_result_ck CHECK (result in ('sent','failed','unknown','not_sent','skipped'))
);
CREATE INDEX IF NOT EXISTS guest_comms_log_wedding_idx ON guest_comms_log(wedding_id, created_at);
CREATE INDEX IF NOT EXISTS guest_comms_log_guest_idx ON guest_comms_log(guest_id, kind, created_at);

CREATE TABLE IF NOT EXISTS guest_mail_waiting (
  guest_id TEXT NOT NULL REFERENCES guests(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  saved_at INTEGER NOT NULL,
  send_id TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  unsure_since INTEGER,
  PRIMARY KEY (guest_id, kind),
  CONSTRAINT guest_mail_waiting_kind_ck CHECK (kind in ('address_confirmation','address_saved','save_the_date','invite_live','rsvp_chaser','rsvp_reminder','event_update'))
);
CREATE INDEX IF NOT EXISTS guest_mail_waiting_next_idx ON guest_mail_waiting(next_at);

CREATE TABLE IF NOT EXISTS email_confirmation_asks (
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  mailbox_hash TEXT NOT NULL,
  claim_id TEXT,
  requested_at INTEGER,
  requests INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (wedding_id, mailbox_hash),
  CONSTRAINT email_confirmation_asks_requests_ck CHECK (requests >= 0)
);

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
  updated_at INTEGER,
  city TEXT,
  country TEXT CONSTRAINT events_country_ck CHECK (country IS NULL OR country GLOB '[A-Z][A-Z]') CONSTRAINT events_city_country_ck CHECK ((city IS NULL) = (country IS NULL) AND trim(city) <> '')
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
  dietary_attested_by_osn_profile_id TEXT,
  host_attested_at INTEGER,
  host_attested_version TEXT,
  host_attested_by_osn_profile_id TEXT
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
  digest_generation INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (wedding_id, osn_profile_id)
);

CREATE TABLE IF NOT EXISTS owner_notice_budget (
  key TEXT NOT NULL,
  day TEXT NOT NULL,
  sent INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (key, day)
);
CREATE INDEX IF NOT EXISTS owner_notice_budget_day_idx ON owner_notice_budget (day);

CREATE TABLE IF NOT EXISTS realtime_subscribe_budget (
  osn_profile_id TEXT NOT NULL,
  day TEXT NOT NULL,
  subscribes INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, osn_profile_id)
);

CREATE TABLE IF NOT EXISTS vendor_invite_counts (
  day TEXT NOT NULL,
  tag TEXT NOT NULL,
  invites INTEGER NOT NULL,
  PRIMARY KEY (day, tag)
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
  account_email TEXT,
  email_notice_version TEXT,
  mail_stopped_at INTEGER,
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
  frame_id TEXT NOT NULL DEFAULT 'classic',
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
  run_at TEXT,
  run_timezone TEXT,
  event_id TEXT REFERENCES events(id) ON DELETE SET NULL,
  run_offset_minutes INTEGER,
  event_removed_at INTEGER
);
CREATE INDEX IF NOT EXISTS tasks_wedding_bucket_sort_idx ON tasks(wedding_id, timeframe_bucket, sort_order);
CREATE UNIQUE INDEX IF NOT EXISTS tasks_wedding_template_item_unique ON tasks(wedding_id, template_id, template_item) WHERE template_id IS NOT NULL;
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
  updated_at INTEGER NOT NULL,
  vendor_id TEXT REFERENCES vendors(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS budget_items_wedding_category_sort_idx ON budget_items(wedding_id, category, sort_order);
CREATE INDEX IF NOT EXISTS budget_items_vendor_idx ON budget_items(vendor_id) WHERE vendor_id IS NOT NULL;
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
CREATE TABLE IF NOT EXISTS vendor_availability (
  directory_vendor_id TEXT NOT NULL REFERENCES directory_vendors(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  status TEXT NOT NULL,
  PRIMARY KEY (directory_vendor_id, date),
  CONSTRAINT vendor_availability_status_ck CHECK (status in ('available','tentative','booked','blocked'))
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
  shared_events TEXT,
  shared_area TEXT,
  shared_guest_count INTEGER CONSTRAINT vendor_enquiries_guest_count_ck CHECK (shared_guest_count IS NULL OR shared_guest_count BETWEEN 1 AND 10000),
  shared_names_consent_version TEXT,
  unclaimed_emailed_at INTEGER,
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
CREATE TABLE IF NOT EXISTS vendor_enquiry_sends (
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  directory_vendor_id TEXT NOT NULL,
  opened_at INTEGER NOT NULL,
  email_at INTEGER,
  PRIMARY KEY (wedding_id, directory_vendor_id)
);
CREATE INDEX IF NOT EXISTS vendor_enquiry_sends_wedding_opened_idx ON vendor_enquiry_sends(wedding_id, opened_at);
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
  won_dispute_created_at INTEGER,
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
  updated_at INTEGER NOT NULL,
  billing_shape TEXT NOT NULL DEFAULT 'stripe_platform',
  CONSTRAINT wedding_upgrade_purchases_billing_shape_ck CHECK (billing_shape in ('stripe_platform','billing_worker'))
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
  billing_shape TEXT NOT NULL DEFAULT 'stripe_platform',
  CONSTRAINT platform_refunds_status_ck CHECK (status in ('refunding','auto_refunded','refunded','refund_failed')),
  CONSTRAINT platform_refunds_billing_shape_ck CHECK (billing_shape in ('stripe_platform','billing_worker'))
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
  room_ratio TEXT NOT NULL DEFAULT '3:2',
  room_width_cm INTEGER,
  room_length_cm INTEGER,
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
  kind TEXT NOT NULL DEFAULT 'round',
  x_cm INTEGER,
  y_cm INTEGER,
  rotation INTEGER NOT NULL DEFAULT 0 CONSTRAINT seating_tables_rotation_ck CHECK(rotation BETWEEN 0 AND 359),
  seats_a INTEGER CONSTRAINT seating_tables_seats_a_ck CHECK(seats_a IS NULL OR seats_a BETWEEN 0 AND 100),
  renumber_token TEXT,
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
  seat INTEGER CONSTRAINT seating_assignments_seat_ck CHECK(seat IS NULL OR seat >= 0),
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
CREATE TABLE IF NOT EXISTS seating_layout_budget (
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  spent INTEGER NOT NULL DEFAULT 0,
  write_token TEXT,
  PRIMARY KEY (day, wedding_id)
);
CREATE INDEX IF NOT EXISTS seating_layout_budget_wedding_idx ON seating_layout_budget(wedding_id);
CREATE TABLE IF NOT EXISTS seating_features (
  id TEXT PRIMARY KEY NOT NULL,
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL REFERENCES seating_plans(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  x_cm INTEGER NOT NULL,
  y_cm INTEGER NOT NULL,
  rotation INTEGER NOT NULL DEFAULT 0,
  width_cm INTEGER NOT NULL,
  length_cm INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CONSTRAINT seating_features_kind_ck CHECK(kind in ('dance','stage','bar','doors')),
  CONSTRAINT seating_features_name_ck CHECK(length(name) BETWEEN 1 AND 80),
  CONSTRAINT seating_features_position_ck CHECK(x_cm BETWEEN 0 AND 12000 AND y_cm BETWEEN 0 AND 12000),
  CONSTRAINT seating_features_rotation_ck CHECK(rotation BETWEEN 0 AND 359),
  CONSTRAINT seating_features_size_ck CHECK(width_cm BETWEEN 50 AND 12000 AND length_cm BETWEEN 50 AND 12000)
);
CREATE INDEX IF NOT EXISTS seating_features_plan_idx ON seating_features(plan_id);
CREATE INDEX IF NOT EXISTS seating_features_wedding_idx ON seating_features(wedding_id);
CREATE TABLE IF NOT EXISTS rsvp_questions (
  id TEXT PRIMARY KEY NOT NULL,
  wedding_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  scope TEXT NOT NULL,
  prompt TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  rev INTEGER NOT NULL DEFAULT 0,
  retired_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (event_id, wedding_id) REFERENCES events(id, wedding_id) ON DELETE CASCADE,
  CONSTRAINT rsvp_questions_kind_ck CHECK (kind in ('text','single_choice','yes_no','meal')),
  CONSTRAINT rsvp_questions_scope_ck CHECK (scope in ('person','household')),
  CONSTRAINT rsvp_questions_meal_scope_ck CHECK (kind <> 'meal' OR scope = 'person')
);
CREATE UNIQUE INDEX IF NOT EXISTS rsvp_questions_event_id_uniq ON rsvp_questions(event_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS rsvp_questions_one_live_meal_per_event ON rsvp_questions(event_id) WHERE kind = 'meal' AND retired_at IS NULL;
CREATE INDEX IF NOT EXISTS rsvp_questions_wedding_idx ON rsvp_questions(wedding_id);
CREATE TABLE IF NOT EXISTS rsvp_question_options (
  id TEXT PRIMARY KEY NOT NULL,
  question_id TEXT NOT NULL REFERENCES rsvp_questions(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  retired_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS rsvp_question_options_question_id_uniq ON rsvp_question_options(question_id, id);
CREATE TABLE IF NOT EXISTS rsvp_answers (
  question_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  guest_id TEXT NOT NULL,
  option_id TEXT,
  text_value TEXT,
  bool_value INTEGER,
  answered_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (question_id, guest_id),
  FOREIGN KEY (question_id, event_id) REFERENCES rsvp_questions(id, event_id) ON DELETE CASCADE,
  FOREIGN KEY (guest_id, event_id) REFERENCES guest_events(guest_id, event_id) ON DELETE CASCADE,
  FOREIGN KEY (question_id, option_id) REFERENCES rsvp_question_options(question_id, id),
  CONSTRAINT rsvp_answers_answered_by_ck CHECK (answered_by in ('guest','household','organiser')),
  CONSTRAINT rsvp_answers_one_value_ck CHECK ((option_id IS NOT NULL) + (text_value IS NOT NULL) + (bool_value IS NOT NULL) = 1)
);
CREATE INDEX IF NOT EXISTS rsvp_answers_guest_event_idx ON rsvp_answers(guest_id, event_id);
CREATE INDEX IF NOT EXISTS rsvp_answers_event_idx ON rsvp_answers(event_id);
CREATE TABLE IF NOT EXISTS rsvp_household_answers (
  question_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  option_id TEXT,
  text_value TEXT,
  bool_value INTEGER,
  answered_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (question_id, family_id),
  FOREIGN KEY (question_id, event_id) REFERENCES rsvp_questions(id, event_id) ON DELETE CASCADE,
  FOREIGN KEY (question_id, option_id) REFERENCES rsvp_question_options(question_id, id),
  CONSTRAINT rsvp_household_answers_answered_by_ck CHECK (answered_by in ('guest','household','organiser')),
  CONSTRAINT rsvp_household_answers_one_value_ck CHECK ((option_id IS NOT NULL) + (text_value IS NOT NULL) + (bool_value IS NOT NULL) = 1)
);
CREATE INDEX IF NOT EXISTS rsvp_household_answers_family_event_idx ON rsvp_household_answers(family_id, event_id);
CREATE TABLE IF NOT EXISTS wedding_replay_holds (
  wedding_id TEXT NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  since INTEGER NOT NULL,
  deleted_at INTEGER NOT NULL,
  placed_at INTEGER NOT NULL,
  released_at INTEGER,
  key TEXT NOT NULL UNIQUE,
  PRIMARY KEY (wedding_id, since)
);
CREATE TABLE IF NOT EXISTS ai_endings (
  wedding_id TEXT NOT NULL,
  profile_id TEXT NOT NULL,
  queued_at INTEGER NOT NULL,
  failed_at INTEGER,
  PRIMARY KEY (wedding_id, profile_id)
);
CREATE TABLE IF NOT EXISTS support_forgets (
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  asked_at INTEGER NOT NULL,
  answered_at INTEGER,
  failed_at INTEGER,
  PRIMARY KEY (kind, id),
  CONSTRAINT support_forgets_kind_ck CHECK (kind in ('person','wedding'))
);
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
CREATE TRIGGER IF NOT EXISTS seating_plans_room_known BEFORE INSERT ON seating_plans
WHEN NEW.room_ratio NOT IN ('1:1', '4:3', '3:2', '16:9', '2:1')
  OR (NEW.room_width_cm IS NULL) <> (NEW.room_length_cm IS NULL)
  OR NEW.room_width_cm NOT BETWEEN 400 AND 12000
  OR NEW.room_length_cm NOT BETWEEN 400 AND 12000
BEGIN
  SELECT RAISE(ABORT, 'seating room is not a known size');
END;
CREATE TRIGGER IF NOT EXISTS seating_plans_room_known_update BEFORE UPDATE OF room_ratio, room_width_cm, room_length_cm ON seating_plans
WHEN (NEW.room_ratio IS NOT OLD.room_ratio OR NEW.room_width_cm IS NOT OLD.room_width_cm OR NEW.room_length_cm IS NOT OLD.room_length_cm)
  AND (NEW.room_ratio NOT IN ('1:1', '4:3', '3:2', '16:9', '2:1')
  OR (NEW.room_width_cm IS NULL) <> (NEW.room_length_cm IS NULL)
  OR NEW.room_width_cm NOT BETWEEN 400 AND 12000
  OR NEW.room_length_cm NOT BETWEEN 400 AND 12000)
BEGIN
  SELECT RAISE(ABORT, 'seating room is not a known size');
END;
CREATE TRIGGER IF NOT EXISTS seating_tables_layout_known BEFORE INSERT ON seating_tables
WHEN NEW.kind NOT IN ('round', 'long', 'top')
  OR (NEW.kind = 'long' AND NEW.seats_a IS NULL)
  OR (NEW.x_cm IS NULL) <> (NEW.y_cm IS NULL)
  OR NEW.x_cm NOT BETWEEN 0 AND 12000
  OR NEW.y_cm NOT BETWEEN 0 AND 12000
BEGIN
  SELECT RAISE(ABORT, 'seating table layout is not a known shape or place');
END;
CREATE TRIGGER IF NOT EXISTS seating_tables_layout_known_update BEFORE UPDATE OF kind, seats_a, x_cm, y_cm ON seating_tables
WHEN (NEW.kind IS NOT OLD.kind OR NEW.seats_a IS NOT OLD.seats_a OR NEW.x_cm IS NOT OLD.x_cm OR NEW.y_cm IS NOT OLD.y_cm)
  AND (NEW.kind NOT IN ('round', 'long', 'top')
  OR (NEW.kind = 'long' AND NEW.seats_a IS NULL)
  OR (NEW.x_cm IS NULL) <> (NEW.y_cm IS NULL)
  OR NEW.x_cm NOT BETWEEN 0 AND 12000
  OR NEW.y_cm NOT BETWEEN 0 AND 12000)
BEGIN
  SELECT RAISE(ABORT, 'seating table layout is not a known shape or place');
END;
CREATE TRIGGER IF NOT EXISTS seating_features_plan_of_wedding BEFORE INSERT ON seating_features
WHEN NOT EXISTS (
  SELECT 1 FROM seating_plans seat_feature_plan
  WHERE seat_feature_plan.id = NEW.plan_id AND seat_feature_plan.wedding_id = NEW.wedding_id
)
BEGIN
  SELECT RAISE(ABORT, 'seating feature plan is not a plan of its wedding');
END;
CREATE TRIGGER IF NOT EXISTS seating_features_plan_of_wedding_update BEFORE UPDATE OF plan_id, wedding_id ON seating_features
WHEN NOT EXISTS (
  SELECT 1 FROM seating_plans seat_feature_plan
  WHERE seat_feature_plan.id = NEW.plan_id AND seat_feature_plan.wedding_id = NEW.wedding_id
)
BEGIN
  SELECT RAISE(ABORT, 'seating feature plan is not a plan of its wedding');
END;
CREATE TRIGGER IF NOT EXISTS seating_assignments_one_per_chair AFTER INSERT ON seating_assignments
WHEN NEW.seat IS NOT NULL AND EXISTS (
  SELECT 1 FROM seating_assignments seat_other
  WHERE seat_other.table_id = NEW.table_id AND seat_other.seat = NEW.seat AND seat_other.guest_id <> NEW.guest_id
)
BEGIN
  SELECT RAISE(ABORT, 'seating chair is taken');
END;
CREATE TRIGGER IF NOT EXISTS seating_assignments_one_per_chair_update AFTER UPDATE OF seat ON seating_assignments
WHEN NEW.seat IS NOT NULL AND EXISTS (
  SELECT 1 FROM seating_assignments seat_other
  WHERE seat_other.table_id = NEW.table_id AND seat_other.seat = NEW.seat AND seat_other.guest_id <> NEW.guest_id
)
BEGIN
  SELECT RAISE(ABORT, 'seating chair is taken');
END;
CREATE TRIGGER IF NOT EXISTS seating_assignments_move_drops_chair AFTER UPDATE OF table_id ON seating_assignments
WHEN NEW.seat IS NOT NULL AND NEW.seat IS OLD.seat AND NEW.table_id IS NOT OLD.table_id AND (
  NEW.seat >= (SELECT seat_moved_to.capacity FROM seating_tables seat_moved_to WHERE seat_moved_to.id = NEW.table_id)
  OR EXISTS (
    SELECT 1 FROM seating_assignments seat_other
    WHERE seat_other.table_id = NEW.table_id AND seat_other.seat = NEW.seat AND seat_other.guest_id <> NEW.guest_id
  )
)
BEGIN
  UPDATE seating_assignments SET seat = NULL WHERE table_id = NEW.table_id AND guest_id = NEW.guest_id;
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
CREATE TRIGGER IF NOT EXISTS weddings_code_style_value BEFORE INSERT ON weddings
WHEN NEW.code_style NOT IN ('simple', 'secure')
BEGIN
  SELECT RAISE(ABORT, 'wedding code style is not a known value');
END;
CREATE TRIGGER IF NOT EXISTS weddings_code_style_value_update BEFORE UPDATE OF code_style ON weddings
WHEN NEW.code_style NOT IN ('simple', 'secure') AND NEW.code_style IS NOT OLD.code_style
BEGIN
  SELECT RAISE(ABORT, 'wedding code style is not a known value');
END;
CREATE TRIGGER IF NOT EXISTS families_kind_value BEFORE INSERT ON families
WHEN NEW.kind NOT IN ('guest', 'host')
BEGIN
  SELECT RAISE(ABORT, 'household kind is not a known value');
END;
CREATE TRIGGER IF NOT EXISTS families_kind_value_update BEFORE UPDATE OF kind ON families
WHEN NEW.kind NOT IN ('guest', 'host') AND NEW.kind IS NOT OLD.kind
BEGIN
  SELECT RAISE(ABORT, 'household kind is not a known value');
END;
CREATE TRIGGER IF NOT EXISTS tasks_status_value BEFORE INSERT ON tasks
WHEN NEW.status NOT IN ('open', 'done')
BEGIN
  SELECT RAISE(ABORT, 'task status is not a known value');
END;
CREATE TRIGGER IF NOT EXISTS tasks_status_value_update BEFORE UPDATE OF status ON tasks
WHEN NEW.status NOT IN ('open', 'done') AND NEW.status IS NOT OLD.status
BEGIN
  SELECT RAISE(ABORT, 'task status is not a known value');
END;
CREATE TRIGGER IF NOT EXISTS weddings_tier_values BEFORE INSERT ON weddings
WHEN NEW.tier NOT IN ('ivory', 'gold', 'crimson') OR NEW.tier_source NOT IN ('purchase', 'comp', 'code', 'migration')
BEGIN
  SELECT RAISE(ABORT, 'wedding tier or its source is not a known value');
END;
CREATE TRIGGER IF NOT EXISTS weddings_tier_values_update BEFORE UPDATE OF tier, tier_source ON weddings
WHEN (NEW.tier NOT IN ('ivory', 'gold', 'crimson') AND NEW.tier IS NOT OLD.tier) OR (NEW.tier_source NOT IN ('purchase', 'comp', 'code', 'migration') AND NEW.tier_source IS NOT OLD.tier_source)
BEGIN
  SELECT RAISE(ABORT, 'wedding tier or its source is not a known value');
END;
CREATE TRIGGER IF NOT EXISTS wedding_hosts_role_values BEFORE INSERT ON wedding_hosts
WHEN NEW.role NOT IN ('host', 'owner', 'editor', 'viewer', 'helper') OR NEW.run_sheet_scope NOT IN ('own', 'full')
BEGIN
  SELECT RAISE(ABORT, 'seat role or run sheet scope is not a known value');
END;
CREATE TRIGGER IF NOT EXISTS wedding_hosts_role_values_update BEFORE UPDATE OF role, run_sheet_scope ON wedding_hosts
WHEN (NEW.role NOT IN ('host', 'owner', 'editor', 'viewer', 'helper') AND NEW.role IS NOT OLD.role) OR (NEW.run_sheet_scope NOT IN ('own', 'full') AND NEW.run_sheet_scope IS NOT OLD.run_sheet_scope)
BEGIN
  SELECT RAISE(ABORT, 'seat role or run sheet scope is not a known value');
END;
CREATE TRIGGER IF NOT EXISTS families_source_value BEFORE INSERT ON families
WHEN NEW.source NOT IN ('import', 'manual')
BEGIN
  SELECT RAISE(ABORT, 'household source is not a known value');
END;
CREATE TRIGGER IF NOT EXISTS families_source_value_update BEFORE UPDATE OF source ON families
WHEN NEW.source NOT IN ('import', 'manual') AND NEW.source IS NOT OLD.source
BEGIN
  SELECT RAISE(ABORT, 'household source is not a known value');
END;
CREATE TRIGGER IF NOT EXISTS guests_source_values BEFORE INSERT ON guests
WHEN NEW.source NOT IN ('import', 'manual') OR NEW.email_source NOT IN ('guest', 'organiser_attested')
BEGIN
  SELECT RAISE(ABORT, 'guest or email source is not a known value');
END;
CREATE TRIGGER IF NOT EXISTS guests_source_values_update BEFORE UPDATE OF source, email_source ON guests
WHEN (NEW.source NOT IN ('import', 'manual') AND NEW.source IS NOT OLD.source) OR (NEW.email_source NOT IN ('guest', 'organiser_attested') AND NEW.email_source IS NOT OLD.email_source)
BEGIN
  SELECT RAISE(ABORT, 'guest or email source is not a known value');
END;
CREATE TRIGGER IF NOT EXISTS tasks_due_source_value BEFORE INSERT ON tasks
WHEN NEW.due_source NOT IN ('manual', 'template')
BEGIN
  SELECT RAISE(ABORT, 'task due date source is not a known value');
END;
CREATE TRIGGER IF NOT EXISTS tasks_due_source_value_update BEFORE UPDATE OF due_source ON tasks
WHEN NEW.due_source NOT IN ('manual', 'template') AND NEW.due_source IS NOT OLD.due_source
BEGIN
  SELECT RAISE(ABORT, 'task due date source is not a known value');
END;
CREATE TRIGGER IF NOT EXISTS rsvps_status_value BEFORE INSERT ON rsvps
WHEN NEW.status NOT IN ('attending', 'declined', 'maybe')
BEGIN
  SELECT RAISE(ABORT, 'rsvp status is not a known value');
END;
CREATE TRIGGER IF NOT EXISTS rsvps_status_value_update BEFORE UPDATE OF status ON rsvps
WHEN NEW.status NOT IN ('attending', 'declined', 'maybe') AND NEW.status IS NOT OLD.status
BEGIN
  SELECT RAISE(ABORT, 'rsvp status is not a known value');
END;
CREATE TRIGGER IF NOT EXISTS rsvps_consent_source_value BEFORE INSERT ON rsvps
WHEN NEW.consent_source NOT IN ('guest', 'organiser_attested', 'inviter_attested')
BEGIN
  SELECT RAISE(ABORT, 'rsvp consent source is not a known value');
END;
CREATE TRIGGER IF NOT EXISTS rsvps_consent_source_value_update BEFORE UPDATE OF consent_source ON rsvps
WHEN NEW.consent_source NOT IN ('guest', 'organiser_attested', 'inviter_attested') AND NEW.consent_source IS NOT OLD.consent_source
BEGIN
  SELECT RAISE(ABORT, 'rsvp consent source is not a known value');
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
CREATE TRIGGER IF NOT EXISTS email_suppressions_reason_known BEFORE INSERT ON email_suppressions
WHEN NEW.reason NOT IN ('guest_removed', 'guest_corrected', 'guest_removed_own', 'unsubscribed', 'account_stopped')
BEGIN
  SELECT RAISE(ABORT, 'suppression reason is not one cire writes');
END;
CREATE TRIGGER IF NOT EXISTS email_suppressions_reason_known_update BEFORE UPDATE OF reason ON email_suppressions
WHEN NEW.reason NOT IN ('guest_removed', 'guest_corrected', 'guest_removed_own', 'unsubscribed', 'account_stopped')
BEGIN
  SELECT RAISE(ABORT, 'suppression reason is not one cire writes');
END;
CREATE TRIGGER IF NOT EXISTS guest_account_links_email_noticed BEFORE INSERT ON guest_account_links
WHEN NEW.account_email IS NOT NULL AND NEW.email_notice_version IS NULL
BEGIN
  SELECT RAISE(ABORT, 'account email needs the version of the notice shown');
END;
CREATE TRIGGER IF NOT EXISTS guest_account_links_email_noticed_update BEFORE UPDATE OF account_email, email_notice_version ON guest_account_links
WHEN NEW.account_email IS NOT NULL AND NEW.email_notice_version IS NULL
BEGIN
  SELECT RAISE(ABORT, 'account email needs the version of the notice shown');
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
CREATE TRIGGER IF NOT EXISTS weddings_onboarding_step_known BEFORE INSERT ON weddings
WHEN NEW.onboarding_step NOT IN ('partner', 'country', 'month', 'size', 'plan')
BEGIN
  SELECT RAISE(ABORT, 'wedding onboarding step is not a known step');
END;
CREATE TRIGGER IF NOT EXISTS weddings_onboarding_step_known_update BEFORE UPDATE OF onboarding_step ON weddings
WHEN NEW.onboarding_step IS NOT OLD.onboarding_step AND NEW.onboarding_step NOT IN ('partner', 'country', 'month', 'size', 'plan')
BEGIN
  SELECT RAISE(ABORT, 'wedding onboarding step is not a known step');
END;
CREATE TRIGGER IF NOT EXISTS weddings_date_sets_month AFTER UPDATE OF wedding_date ON weddings
WHEN NEW.wedding_date IS NOT OLD.wedding_date AND substr(NEW.wedding_date, 1, 7) IS NOT NEW.wedding_month
BEGIN
  UPDATE weddings SET wedding_month = iif(date(substr(NEW.wedding_date, 1, 7) || '-01') = substr(NEW.wedding_date, 1, 7) || '-01', substr(NEW.wedding_date, 1, 7), NULL) WHERE id = NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS weddings_month_sets_date AFTER UPDATE OF wedding_month ON weddings
WHEN NEW.wedding_month IS NOT OLD.wedding_month AND substr(NEW.wedding_date, 1, 7) IS NOT NEW.wedding_month
BEGIN
  UPDATE weddings SET wedding_date = NEW.wedding_month || '-01' WHERE id = NEW.id;
END;
`;

export function createDb(path: string = ":memory:") {
  const sqlite = new Database(path);
  sqlite.exec(`PRAGMA busy_timeout = ${LOCAL_SQLITE_BUSY_TIMEOUT_MS};`);
  sqlite.exec("PRAGMA foreign_keys = ON;");
  sqlite.transaction(() => sqlite.exec(DDL))();
  return drizzle({ client: sqlite });
}

export type TestDb = ReturnType<typeof createDb>;

export function seedBootstrapWedding(db: Db): void {
  const now = Temporal.Now.instant();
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
  const now = Temporal.Now.instant();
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
 * signed-in account, and with it the owner seats of the weddings
 * {@link applyLocalMintedCodes} adds, where they exist. Afterwards the profile
 * holds each of those seats as `owner` and no other seat on those weddings; its
 * seats on other weddings are untouched.
 *
 * Any other seat the profile holds on one of them is deleted first: a profile
 * holds one seat per wedding (`wedding_hosts_wedding_profile_uniq`), so the
 * update would otherwise fail on the unique index. `seedDb` seeds no co-host
 * seats, so on a fresh seed that delete matches nothing.
 *
 * Takes the synchronous `createDb()` handle because the delete must land before
 * the update. `scripts/cire-db-seed.sh` repoints the D1 seed's sample wedding
 * with the same two statements in SQL; a change to one belongs in the other.
 */
export function repointDevOwnerSeat(db: TestDb, osnProfileId: string): void {
  const seats = [
    { id: schema.BOOTSTRAP_WEDDING_ID, ownerSeatId: DEV_OWNER_SEAT_ID },
    ...MINTED_WEDDINGS,
  ];
  for (const { id: weddingId, ownerSeatId } of seats) {
    db.delete(schema.weddingHosts)
      .where(
        and(
          eq(schema.weddingHosts.weddingId, weddingId),
          eq(schema.weddingHosts.osnProfileId, osnProfileId),
          ne(schema.weddingHosts.id, ownerSeatId),
        ),
      )
      .run();
    db.update(schema.weddingHosts)
      .set({ osnProfileId, addedByOsnProfileId: osnProfileId, role: "owner" })
      .where(eq(schema.weddingHosts.id, ownerSeatId))
      .run();
  }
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
  if (resolveRsvpDeadline(date, DEFAULT_RSVP_DEADLINE_TIMEZONE, Temporal.Now.instant()) === null) {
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

const E2E_GIFT_OWNER = "usr_e2e_gift_owner";

function seedE2eGiftList(db: TestDb): void {
  const now = Temporal.Now.instant();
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
  db.insert(schema.weddingInviteCustomisations)
    .values({
      weddingId,
      registryBody: "We are saving for a trip to Japan.",
      updatedAt: now,
    })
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

function seatDevOwner(
  db: TestDb,
  weddingId: string,
  seatId: string,
  now: Temporal.Instant,
  seatedBy: string = DEV_OWNER_PROFILE_ID,
): void {
  db.insert(schema.weddingHosts)
    .values({
      id: seatId,
      weddingId,
      osnProfileId: DEV_OWNER_PROFILE_ID,
      addedByOsnProfileId: seatedBy,
      role: "owner",
      createdAt: now,
    })
    .run();
}

function seedE2eOrganiser(db: TestDb): void {
  const now = Temporal.Now.instant();
  const wedding = (
    id: string,
    slug: string,
    displayName: string,
    weddingMonth?: string,
    tier: "ivory" | "gold" = "gold",
  ) =>
    db
      .insert(schema.weddings)
      .values({
        id,
        slug,
        displayName,
        tier,
        tierSource: tier === "ivory" ? null : "comp",
        tierGrantedBy: tier === "ivory" ? null : "script:e2e-seed",
        weddingMonth: weddingMonth ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .run();

  wedding("wed_e2e_checklist", "checklist-wedding", "Checklist Wedding", "2099-06");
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
    notes: string | null = null,
  ): typeof schema.tasks.$inferInsert => ({
    id,
    weddingId,
    title,
    notes,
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
      {
        id: "whost_e2e_rsh_keeper",
        weddingId: "wed_e2e_rs_helper",
        osnProfileId: "usr_e2e_keeper",
        addedByOsnProfileId: "usr_e2e_gus",
        role: "editor",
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
        "Collect them from @[whost_e2e_rsh_keeper]",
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

  wedding("wed_e2e_upgrade", "upgrade-wedding", "Upgrade Wedding", undefined, "ivory");
  seatDevOwner(db, "wed_e2e_upgrade", "whost_e2e_upgrade_owner", now);
  wedding("wed_e2e_upgrade_refund", "refund-wedding", "Refund Wedding", undefined, "ivory");
  seatDevOwner(db, "wed_e2e_upgrade_refund", "whost_e2e_upgrade_refund_owner", now);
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
        emailHash: createHash("sha256").update("wed_e2e_emails:hana.own@e2e.test").digest("hex"),
        emailSource: "guest",
        emailConsentAt: now,
        emailConsentVersion: GUEST_EMAIL_CONSENT.version,
      },
    ])
    .run();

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
  seedE2eVendorAvailability(db, now);
  seedE2eEnvelope(db, now);
  seedE2eLegacyEvent(db, now);
  seedE2eCreationBound(db, now);
  seedE2eCache(db, now);
}

function seedE2ePayoutAccounts(db: TestDb, now: Temporal.Instant): void {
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

function seedE2eSettings(db: TestDb, now: Temporal.Instant): void {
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
  db.insert(schema.weddingHosts)
    .values({
      id: "whost_e2e_settings_kit",
      weddingId,
      osnProfileId: "usr_e2e_kit",
      addedByOsnProfileId: DEV_OWNER_PROFILE_ID,
      role: "editor",
      createdAt: now,
    })
    .run();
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

function seedE2eFund(db: TestDb, now: Temporal.Instant): void {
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

function seedE2eEnquiries(db: TestDb, now: Temporal.Instant): void {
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
        id: "dir_e2e_enq_cakes",
        ownerOrgId: null,
        claimedByProfileId: null,
        name: "Marigold Cakes",
        description: "Tiered cakes and dessert tables.",
        email: "marigold@e2e.test",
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
      { directoryVendorId: "dir_e2e_enq_cakes", category: "cake" },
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

function seedE2eVendorBilling(db: TestDb, now: Temporal.Instant): void {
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
    seatDevOwner(db, wedding.id, `whost_${wedding.id}_owner`, now, "usr_e2e_couple");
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

function seedE2eVendorAvailability(db: TestDb, now: Temporal.Instant): void {
  const weddings = [
    {
      id: "wed_e2e_availability",
      slug: "two-day-wedding",
      name: "Two Day Wedding",
      currency: "AUD",
    },
    {
      id: "wed_e2e_availability_undated",
      slug: "no-events-yet-wedding",
      name: "No Events Yet Wedding",
      currency: "JPY",
    },
  ];
  for (const wedding of weddings) {
    db.insert(schema.weddings)
      .values({
        id: wedding.id,
        slug: wedding.slug,
        displayName: wedding.name,
        currency: wedding.currency,
        tier: "crimson",
        tierSource: "comp",
        tierGrantedBy: "script:e2e-seed",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    seatDevOwner(db, wedding.id, `whost_${wedding.id}_owner`, now);
  }
  const events = [
    {
      id: "evt_e2e_availability_ceremony",
      name: "Garden Ceremony",
      start: "2027-03-06T08:00:00",
      end: "2027-03-06T10:00:00",
      venue: "Centennial House",
      address: "8 Kangaloon Road, Bowral NSW 2576",
      map: "https://maps.example/centennial-house",
    },
    {
      id: "evt_e2e_availability_lunch",
      name: "Long Lunch",
      start: "2027-04-10T12:00:00",
      end: "2027-04-10T16:00:00",
      venue: null,
      address: null,
      map: null,
    },
  ];
  for (const [index, event] of events.entries()) {
    const offset = index === 0 ? "+11:00" : "+10:00";
    db.insert(schema.events)
      .values({
        id: event.id,
        weddingId: "wed_e2e_availability",
        slug: event.id,
        name: event.name,
        startAt: `${event.start}${offset}`,
        endAt: `${event.end}${offset}`,
        timezone: "Australia/Sydney",
        venueName: event.venue,
        address: event.address,
        mapsUrl: event.map,
        sortOrder: index,
      })
      .run();
  }
  db.insert(schema.directoryVendors)
    .values({
      id: "dir_e2e_bower_marquees",
      ownerOrgId: "org_dev_bootstrap",
      claimedByProfileId: "usr_e2e_bower",
      name: "Bower Marquees",
      description: "Clear-roofed marquees for gardens and paddocks.",
      email: "bower@e2e.test",
      locationText: "Bowral",
      listed: "live",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(schema.directoryVendorCategories)
    .values({ directoryVendorId: "dir_e2e_bower_marquees", category: "venue" })
    .run();
  db.insert(schema.vendors)
    .values({
      id: "vnd_e2e_bower",
      weddingId: "wed_e2e_availability_undated",
      directoryVendorId: "dir_e2e_bower_marquees",
      name: "Bower Marquees",
      category: "venue",
      status: "contacted",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(schema.vendorEnquiries)
    .values({
      id: "enq_e2e_bower",
      weddingId: "wed_e2e_availability_undated",
      directoryVendorId: "dir_e2e_bower_marquees",
      vendorId: "vnd_e2e_bower",
      zapChatId: "chat_e2e_bower",
      status: "open",
      createdBy: "usr_e2e_yuki",
      lastMessageAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

function seedE2eLegacyEvent(db: TestDb, now: Temporal.Instant): void {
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

function seedE2eCreationBound(db: TestDb, now: Temporal.Instant): void {
  const wedding = (id: string, slug: string, displayName: string, createdAt: Temporal.Instant) => {
    db.insert(schema.weddings)
      .values({ id, slug, displayName, createdAt, updatedAt: createdAt })
      .run();
    seatDevOwner(db, id, `whost_${id}_owner`, now);
  };
  wedding(
    "wed_e2e_bound",
    "undated-wedding",
    "Undated Wedding",
    Temporal.Instant.from("2023-11-30T12:00:00.000Z"),
  );
  wedding(
    "wed_e2e_bound_empty",
    "eventless-wedding",
    "Eventless Wedding",
    Temporal.Instant.from("2023-12-10T12:00:00.000Z"),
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

const E2E_ENVELOPE_HERO_KEY = "assets/wed_e2e_envelope/hero-e0000000-0000-4000-8000-0000000000e1";

const E2E_SEATING_HERO_KEY = "assets/wed_e2e_seating/hero-e0000000-0000-4000-8000-0000000000e2";

function seedE2eEnvelope(db: TestDb, now: Temporal.Instant): void {
  const plain = (
    weddingId: string,
    slug: string,
    title: string,
    envelope: boolean,
    frameId: FrameId = "classic",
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
        frameId,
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

function seedE2eCache(db: TestDb, now: Temporal.Instant): void {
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
      weddingMonth: "2099-06",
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

function seedE2eSeatingLocked(db: TestDb, now: Temporal.Instant): void {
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
  for (const plan of plans) {
    db.insert(schema.seatingPlans)
      .values({
        id: plan.id,
        weddingId,
        eventId,
        name: plan.name,
        selected: plan.selected,
        createdAt: plan.selected ? now.add({ minutes: 1 }) : now,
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
    plan.seated.forEach((guestId, seat) => {
      db.insert(schema.seatingAssignments)
        .values({ tableId: plan.table.id, planId: plan.id, eventId, guestId, seat, createdAt: now })
        .run();
    });
  }
}

function seedE2eSeating(db: TestDb, now: Temporal.Instant): void {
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
    table.seated.forEach((guestId, seat) => {
      db.insert(schema.seatingAssignments)
        .values({ tableId: table.id, planId, eventId: reception, guestId, seat, createdAt: now })
        .run();
    });
  });
  const hallId = "spl_e2e_seating_hall";
  db.insert(schema.seatingPlans)
    .values({
      id: hallId,
      weddingId,
      eventId: reception,
      name: "Hall",
      selected: false,
      roomRatio: "3:2",
      roomWidthCm: 1200,
      roomLengthCm: 800,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  const hallTables = [
    {
      id: "stb_e2e_seating_hall_long",
      name: "Long table",
      kind: "long",
      capacity: 8,
      seatsA: 4,
      xCm: 400,
      yCm: 300,
    },
    {
      id: "stb_e2e_seating_hall_3",
      name: "Table 3",
      kind: "round",
      capacity: 6,
      seatsA: null,
      xCm: 400,
      yCm: 560,
    },
    {
      id: "stb_e2e_seating_hall_top",
      name: "Top table",
      kind: "top",
      capacity: 4,
      seatsA: null,
      xCm: 900,
      yCm: 120,
    },
  ] as const;
  hallTables.forEach((table, sortOrder) => {
    db.insert(schema.seatingTables)
      .values({
        ...table,
        weddingId,
        eventId: reception,
        planId: hallId,
        sortOrder,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  });
  const hallFeatures = [
    {
      id: "sft_e2e_seating_hall_dance",
      kind: "dance",
      name: "Dance floor",
      xCm: 900,
      yCm: 560,
      widthCm: 400,
      lengthCm: 300,
    },
    {
      id: "sft_e2e_seating_hall_doors",
      kind: "doors",
      name: "Doors",
      xCm: 600,
      yCm: 775,
      widthCm: 120,
      lengthCm: 50,
    },
  ] as const;
  hallFeatures.forEach((feature) => {
    db.insert(schema.seatingFeatures)
      .values({ ...feature, weddingId, planId: hallId, createdAt: now, updatedAt: now })
      .run();
  });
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

const MINTED_WEDDINGS = [
  { style: "simple", id: "wed_minted_simple", ownerSeatId: "whost_minted_simple_owner" },
  { style: "secure", id: "wed_minted_secure", ownerSeatId: "whost_minted_secure_owner" },
] as const satisfies readonly { style: CodeStyle; id: string; ownerSeatId: string }[];

const MINTED_HOUSEHOLDS = [
  { name: "The Nguyen Family", guests: ["Linh", "Minh"] },
  { name: "The O'Connell-Featherstonehaugh Family", guests: ["Aoife"] },
  { name: "山田家", guests: ["花子", "太郎"] },
];

function seedMintedWedding(
  db: TestDb,
  { style, id: weddingId, ownerSeatId }: (typeof MINTED_WEDDINGS)[number],
): void {
  const now = Temporal.Now.instant();
  const eventId = `evt_minted_${style}`;
  const { slug, name, startAt, endAt, timezone, address, description } = eventsData.reception;
  db.insert(schema.weddings)
    .values({
      id: weddingId,
      slug: `minted-${style}-codes`,
      displayName: `Minted ${style} codes`,
      codeStyle: style,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  seatDevOwner(db, weddingId, ownerSeatId, now);
  db.insert(schema.events)
    .values({
      id: eventId,
      weddingId,
      slug,
      name,
      startAt,
      endAt,
      timezone,
      address,
      description,
    })
    .run();
  MINTED_HOUSEHOLDS.forEach((household, h) => {
    const familyId = `fam_minted_${style}_${h}`;
    db.insert(schema.families)
      .values({
        id: familyId,
        weddingId,
        publicId: generateFamilyCode(household.name, style),
        familyName: household.name,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    household.guests.forEach((firstName, sortOrder) => {
      const guestId = `gst_minted_${style}_${h}_${sortOrder}`;
      db.insert(schema.guests)
        .values({ id: guestId, familyId, firstName, sortOrder, createdAt: now, updatedAt: now })
        .run();
      db.insert(schema.guestEvents).values({ guestId, eventId }).run();
    });
  });
}

function hasWedding(db: TestDb, id: string): boolean {
  return (
    db
      .select({ id: schema.weddings.id })
      .from(schema.weddings)
      .where(eq(schema.weddings.id, id))
      .get() !== undefined
  );
}

/** A guest household of a wedding {@link applyLocalMintedCodes} added, and its working code. */
export interface MintedHouseholdCode {
  readonly code: string;
  readonly household: string;
  /** The wedding's page on the guest site is `/<slug>`. */
  readonly slug: string;
}

/**
 * The local dev server's reading of `CIRE_LOCAL_MINTED_CODES`: `"1"` adds two
 * weddings, one per code style, whose households get their codes from
 * `generateFamilyCode`, and returns the code of each guest household there that
 * can claim; anything else, unset included, changes nothing and returns none.
 *
 * A wedding the database already holds is left alone, so its households keep
 * their codes when the server restarts on the same `CIRE_LOCAL_DB_PATH` file.
 */
export function applyLocalMintedCodes(
  db: TestDb,
  env: Readonly<Record<string, string | undefined>>,
): readonly MintedHouseholdCode[] {
  if (env.CIRE_LOCAL_MINTED_CODES !== "1") return [];
  return MINTED_WEDDINGS.flatMap((wedding) => {
    if (!hasWedding(db, wedding.id)) seedMintedWedding(db, wedding);
    return db
      .select({
        code: schema.families.publicId,
        household: schema.families.familyName,
        slug: schema.weddings.slug,
      })
      .from(schema.families)
      .innerJoin(schema.weddings, eq(schema.weddings.id, schema.families.weddingId))
      .where(
        and(
          eq(schema.weddings.id, wedding.id),
          eq(schema.families.kind, "guest"),
          isNull(schema.weddings.deletedAt),
          isNull(schema.families.deactivatedAt),
        ),
      )
      .orderBy(schema.families.id)
      .all();
  });
}

/**
 * Seeds the local dev server's database, and returns what
 * {@link applyLocalMintedCodes} does. A `CIRE_LOCAL_DB_PATH` file that already
 * holds the sample wedding gets neither that nor the E2E weddings again; the
 * RSVP deadline and the minted codes are read on every start.
 */
export function seedLocalDb(
  db: TestDb,
  env: Readonly<Record<string, string | undefined>>,
): readonly MintedHouseholdCode[] {
  if (!hasWedding(db, schema.BOOTSTRAP_WEDDING_ID)) {
    seedDb(db);
    applyE2eGiftList(db, env);
    applyE2eOrganiser(db, env);
  }
  applyE2eRsvpDeadline(db, env);
  return applyLocalMintedCodes(db, env);
}

import { sql } from "drizzle-orm";
import {
  sqliteTable,
  text,
  integer,
  primaryKey,
  index,
  uniqueIndex,
  check,
  foreignKey,
  type AnySQLiteColumn,
} from "drizzle-orm/sqlite-core";

// Tenant id of the original bespoke wedding (seeded by migration 0006 and
// by the test seed). Interim single-tenant scope hardcoded at write sites
// until Phase 5 threads the authenticated wedding through the API.
export const BOOTSTRAP_WEDDING_ID = "wed_bootstrap";

// Multi-tenant root. A wedding holds no owner column: its owners are the
// `wedding_hosts` rows with role `owner` (see that table below), so every
// owner is equal and none is the "real" one. Ownership is verified at the API
// layer against the caller's signature-checked OSN identity.
export const weddings = sqliteTable(
  "weddings",
  {
    id: text("id").primaryKey(), // wed_<ulid>; bootstrap row is "wed_bootstrap"
    slug: text("slug").notNull().unique(),
    displayName: text("display_name").notNull(),
    // Claim-code tier driving family `public_id` generation (C1). `secure`
    // (default) = 10-char Crockford hash (~60-bit total code); `simple` =
    // 6-char hash (~40-bit). Read by the tiered generator in
    // `cire/api/src/services/family-code.ts` at mint time. NOT NULL with a
    // DEFAULT so historical rows + new D1 inserts that omit it land on `secure`.
    codeStyle: text("code_style", { enum: ["simple", "secure"] })
      .notNull()
      .default("secure"),
    // ── Wedding profile (platform Phase 0, migration 0030) ──────────────────
    // Organiser-provided planning facts. Everything is nullable — engaged
    // couples often have none of this yet — and NOTHING here is guest-facing:
    // the profile drives the planning modules (pricing estimates, checklist
    // lead-time seeding), never the invite render.
    //
    // Deliberately NO location columns here: a wedding is not a place — its
    // EVENTS are (a Sydney reception + Jaipur ceremonies is one wedding in two
    // countries), and each event's place is its venue name and free-text
    // `address` (see the events table). Money stays wedding-scoped: one
    // MAIN currency the organiser thinks in, whatever countries the events land in.
    //
    // `wedding_date` is a date-only ISO string (`YYYY-MM-DD`, no time/zone —
    // the day is the planning fact; per-event timing stays on `events`).
    weddingDate: text("wedding_date"),
    guestCountEstimate: integer("guest_count_estimate"),
    // ISO 4217 code for every money figure on this wedding (budget, payments).
    // NOT NULL with a DEFAULT so historical rows + inserts that omit it land
    // on AUD.
    currency: text("currency").notNull().default("AUD"),
    // Total budget in MINOR units of `currency` (not always hundredths: JPY
    // has none, KWD three) — integers only, no float money.
    budgetTotalMinor: integer("budget_total_minor"),
    // ── RSVP deadline (migration 0055) ─────────────────────────────────────
    // The "kindly respond by" date. Unlike the rest of the profile above this
    // pair IS guest-facing AND enforcing: past it, the guest invite stops
    // accepting RSVP writes (403 `rsvp_closed`) and renders read-only. It lives
    // here rather than on `wedding_invite_customisations` for exactly that
    // reason — that table is strictly presentational, this gates a write.
    //
    // `rsvp_deadline` is a date-only ISO string (`YYYY-MM-DD`), like
    // `wedding_date`, and is INCLUSIVE: the lock takes effect at the END of that
    // day (23:59:59.999). NULL = no deadline, which is what every pre-0055 row
    // reads as, so an existing wedding keeps accepting RSVPs forever.
    //
    // A date alone doesn't name an instant, so `rsvp_deadline_timezone` carries
    // the IANA zone that day is measured in — the same "wall time + zone" idiom
    // `events` uses for `start_at`/`timezone`. It is stamped from the
    // organiser's own zone when they pick the date. NULL ⇒ UTC, so a row that
    // somehow carries a date without a zone still resolves to one definite
    // instant (see `cire/api/src/lib/rsvp-deadline.ts`, the single place the
    // instant is computed).
    rsvpDeadline: text("rsvp_deadline"),
    rsvpDeadlineTimezone: text("rsvp_deadline_timezone"),
    // ── Settings attribution (migration 0056) ──────────────────────────────
    // Which OSN profile last wrote the wedding profile. Opaque foreign-system
    // id, like `wedding_hosts.osn_profile_id` — no cross-DB FK.
    //
    // Exists because the profile stopped having a single writer: the RSVP
    // deadline is editable by an `editor` co-host (everything else on the
    // Settings panel stays owner-only), so two principal classes can now mutate
    // a control every guest feels. Without this, an owner who finds RSVPs
    // closed has no way to establish that they didn't do it themselves — SOC 2
    // CC6/CC7 attributability. NULL on every pre-0056 row and on any write that
    // predates the column, which reads as "unknown", never as "the owner".
    updatedByOsnProfileId: text("updated_by_osn_profile_id"),
    // ── Guest-list and schedule change guard (migration 0070) ──────────────
    // `change_rev` is the head revision of the organiser change pipeline
    // (`cire/api/src/services/changes.ts`): it moves in the same D1 batch as
    // every committed change apply or revert, and whenever a change that may
    // have written part of its data gives up. `change_claim` is the random
    // token of the change apply or revert holding the wedding, set from the
    // moment it starts writing until it commits or gives up, and
    // `change_claimed_at` (epoch ms) is when it took it, so a holder whose
    // Worker died can be expired. Only one apply or revert holds a wedding at a time.
    changeRev: integer("change_rev").notNull().default(0),
    changeClaim: text("change_claim"),
    changeClaimedAt: integer("change_claimed_at"),
    // ── Plan tier (migration 0073) ─────────────────────────────────────────
    // What the wedding has paid for: `ivory` (free — invite, guests, RSVPs,
    // import), `gold` (adds budget, checklist and the gift registry) or
    // `crimson` (adds vendors and premium invite templates). The guest cap is
    // derived from it (100 / 500 / 1000), so there is deliberately no cap
    // column to drift. Only ever moves UP: the grant is a conditional UPDATE
    // that leaves a wedding already at or above the target untouched, and a
    // refund is an operator decision made with `grant-tier.ts`, never automatic.
    //
    // `tier_source` says how the wedding reached its tier — `purchase` (a
    // settled Stripe checkout), `comp` (an operator grant), `code` (an owner
    // redeemed an unlock code) or `migration` (lifted from its legacy
    // `wedding_entitlements` rows by 0073) — and `tier_granted_by` what:
    // `stripe:<purchase id>` for a purchase (the buyer is on that purchase
    // row), `script:<operator>` for a comp, `code:<unlock code id>` for a code
    // (the redeeming owner is on the redemption row). Both NULL on a wedding
    // that has never left `ivory`, and `tier_granted_by` NULL on a migrated one.
    tier: text("tier", { enum: ["ivory", "gold", "crimson"] })
      .notNull()
      .default("ivory"),
    tierSource: text("tier_source", { enum: ["purchase", "comp", "code", "migration"] }),
    tierGrantedBy: text("tier_granted_by"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
    // ── Soft delete (migration 0077) ────────────────────────────────────────
    // NULL means the wedding is live. Set, it is unreachable by every guest,
    // vendor and co-host path, and by every organiser route except its owners'
    // restore; the daily purge hard-deletes the row (and, by cascade, every
    // child) once `deleted_at` is more than the restore window old, or at
    // once when no owner seat is left, since no one can restore it. Seconds,
    // like `created_at`. `deleted_by_osn_profile_id` is the owner who deleted
    // it, cleared with `deleted_at` on a restore. An OSN account's erasure
    // that deletes it names the profile whose owner seat it took, so its last
    // call can count what it leaves held; that call clears it, as it clears
    // the deleting owner's profile once their account is erased.
    deletedAt: integer("deleted_at", { mode: "timestamp" }),
    deletedByOsnProfileId: text("deleted_by_osn_profile_id"),
  },
  (t) => [
    // Added (migration 0053) for the public primary-wedding lookup
    // (`ORDER BY created_at DESC LIMIT 1`, no WHERE). That endpoint is GONE —
    // the guest bare domain now redirects to the marketing site rather than to
    // whichever wedding was newest. No read orders by it any more: the wedding
    // list orders by the caller's seat. Kept because dropping it costs a
    // migration and buys nothing on a table this size.
    index("weddings_created_at_idx").on(t.createdAt),
    // The purge's candidate read. Partial, so it holds only deleted weddings
    // and a live wedding's writes never touch it.
    index("weddings_deleted_at_idx")
      .on(t.deletedAt)
      .where(sql`deleted_at IS NOT NULL`),
  ],
);

// Everyone who organises a wedding, owners included: one row per (wedding,
// profile). A wedding's owners are its rows with role `owner`, and they are
// equals — each holds every owner power, and none can be told apart as the
// creator. The API keeps at least one owner on every wedding and at most
// `MAX_HOSTS_PER_WEDDING` rows, owners counted (`cire/api/src/services/hosts.ts`);
// both limits are enforced inside the writing statement, since SQLite cannot
// express either as a constraint. Erasing an OSN account removes its seats
// without that guard, and soft-deletes in the same batch, before the seats
// go, any wedding with no owner outside the account
// (`cire/api/src/services/account-erasure.ts`), so no live wedding is ever
// without one.
//
// `osn_profile_id` is an OSN profile id (`usr_*`): an opaque cross-database
// reference, deliberately NOT a foreign key (cire's D1 and osn's D1 are
// separate databases). It's resolved from a typed handle via a
// server-to-server ARC call to osn-api's `/graph/internal/profile-by-handle`
// (cire never sees the handle→id mapping otherwise). `added_by_osn_profile_id`
// records who created the seat (audit only); a wedding's first owner seat names
// its own holder. `role` is `owner` (manages the wedding itself: who helps,
// claim codes, settings, billing, exports, deletion), `editor` (full module
// writes — a partner or hired planner), `viewer` (read-only across the
// dashboard) or `helper` (the day-of run sheet and nothing else — not the guest
// list, not the budget, not the RSVPs). `host` is LEGACY: migration 0031 rewrote every 'host'
// row to 'editor' and the app never writes it, but the value stays in the enum
// because the column's DDL DEFAULT 'host' can't change without a table rebuild
// — readers normalise a stray 'host' to 'editor'.
//
// `run_sheet_scope` is a helper's own visibility setting, and applies to no
// other role: `own` (the default) means they receive only the tasks assigned to
// them, `full` means the host has opened the whole run sheet to them. It is
// stored rather than derived because the route has to filter on it — a helper
// who can read the unfiltered response is one network tab away from the lot.
export const weddingHosts = sqliteTable(
  "wedding_hosts",
  {
    id: text("id").primaryKey(), // whost_<uuid>
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    osnProfileId: text("osn_profile_id").notNull(),
    addedByOsnProfileId: text("added_by_osn_profile_id").notNull(),
    role: text("role", { enum: ["host", "owner", "editor", "viewer", "helper"] })
      .notNull()
      .default("host"),
    runSheetScope: text("run_sheet_scope", { enum: ["own", "full"] })
      .notNull()
      .default("own"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    // One seat per (wedding, profile) — adding the same person twice is a
    // conflict the service reports, never a duplicate seat or a second role.
    uniqueIndex("wedding_hosts_wedding_profile_uniq").on(t.weddingId, t.osnProfileId),
    // Reverse lookup: "which weddings does this profile organise?" — backs the
    // portal's wedding list.
    index("wedding_hosts_profile_idx").on(t.osnProfileId),
    // List all hosts of a wedding (the management panel) in one b-tree scan.
    index("wedding_hosts_wedding_idx").on(t.weddingId),
    // The parent key `task_assignees` references, so an assignment can only
    // name a seat together with that seat's own wedding (migration 0091).
    uniqueIndex("wedding_hosts_id_wedding_unique").on(t.id, t.weddingId),
  ],
);

export const families = sqliteTable(
  "families",
  {
    id: text("id").primaryKey(),
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    // The household's claim code (`SURNAME-WORD-HASH`). REQUIRED + globally
    // unique — EVERY household carries a code (product-owner decision 2026-07-15;
    // migration 0033 reversed PR 4's code-less households: 0032 made this nullable
    // with a partial unique index, 0033 rebuilt `families` back to NOT NULL + a
    // full column-level UNIQUE and dropped the partial index). There is no
    // code-less path: CSV import auto-mints a code per family, and the organiser
    // editor mints one when it creates a household.
    publicId: text("public_id").notNull().unique(),
    familyName: text("family_name").notNull(),
    // Distinguishes a real invited household ("guest") from the synthetic
    // per-wedding "host" preview family. A wedding has at most one host family:
    // its claim code (a `HOST-*` public_id) lets the organiser open the guest
    // invite and see every event. Host families are excluded from the
    // spreadsheet-import diff (a CSV re-import must never remove them) and are
    // barred from submitting RSVPs (preview-only, see `cire/api` rsvp route).
    kind: text("kind", { enum: ["guest", "host"] })
      .notNull()
      .default("guest"),
    // When the organiser last copied this family's invite message (the
    // per-family "Copy message" button). NULL = never shared. Drives the
    // remint "already sent out" warning: reminting rotates the code and
    // invalidates any already-shared link, so the bulk remint clears this back
    // to NULL for every rotated family. Best-effort: set by `mark-shared`, not
    // a security boundary, so a missed write only under-counts the warning.
    codeSharedAt: integer("code_shared_at", { mode: "timestamp" }),
    // When a guest FIRST opened this family's invite with its CURRENT code (the
    // guest claim path — `cire/api` claimService.lookup). NULL = never opened.
    // Recorded ONCE on first contact and never overwritten, so it reflects the
    // first real claim — a reliable "Opened" signal for the organiser dashboard,
    // unlike `codeSharedAt` (which only means the organiser copied the message).
    // Host-preview claims (`kind === "host"`, the organiser's own preview) are
    // excluded so opening the preview never counts. Cleared back to NULL on
    // remint, since the rotated code has never been opened.
    firstOpenedAt: integer("first_opened_at", { mode: "timestamp" }),
    // When the organiser DEACTIVATED this family's claim code (migration 0024).
    // NULL = active (the default, so existing rows self-backfill as active). A
    // non-null timestamp cuts the family off: the guest claim path
    // (`cire/api` claimService.lookup) rejects a deactivated family's code with
    // the SAME generic invalid-credentials failure an unknown code gets, so a
    // withdrawn invite stops working without revealing the code ever existed.
    // Reversible — reactivating sets it back to NULL. The family/guests/RSVPs
    // are untouched, so the data survives and a re-activated code works again.
    // Host-preview families (`kind === "host"`) are never deactivated by this.
    deactivatedAt: integer("deactivated_at", { mode: "timestamp" }),
    // Provenance (guest+event editor E4, migration 0035). `'import'` = created
    // by a spreadsheet upload; `'manual'` = created by the in-app editor
    // (E5/E6). DEFAULT 'import' back-fills legacy rows (all import-created). A
    // CSV re-import manages only `source = 'import'` households by default (a
    // sheet must not silently delete a hand-added household); an explicit
    // "remove manual too" toggle widens it, and an editor save manages
    // everything it was shown regardless of source (see the import diff).
    source: text("source", { enum: ["import", "manual"] })
      .notNull()
      .default("import"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    // NO family_name index: nothing filters/sorts on it — the import diff
    // matches on a normalised (trim+lowercase) name in JS, which a
    // case-sensitive b-tree can't serve. The 0001-era index was dropped as
    // dead write-amplification on the import path (migration 0053).
    index("families_wedding_idx").on(t.weddingId),
    // At most one host family per wedding. A partial unique index makes the
    // host-code find-or-create race-safe at the DB layer.
    uniqueIndex("families_one_host_per_wedding")
      .on(t.weddingId)
      .where(sql`kind = 'host'`),
  ],
);

export const guests = sqliteTable(
  "guests",
  {
    id: text("id").primaryKey(),
    familyId: text("family_id")
      .notNull()
      .references(() => families.id, { onDelete: "cascade" }),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull().default(""),
    // Optional informal name for the personalised single-guest greeting
    // ("Dear {nickname}"). NULL ⇒ fall back to `firstName`. Only used to greet a
    // one-guest code as an individual; family greetings stay surname-based.
    nickname: text("nickname"),
    sortOrder: integer("sort_order").notNull().default(0),
    // Forward-looking: spreadsheet "Guest ID" column. Currently nullable —
    // matching is `(family, firstName)` until the source sheet adds a stable
    // ID column (see PR-C). Surfacing this now means re-imports won't churn
    // data when that column lands.
    externalId: text("external_id"),
    // Provenance (guest+event editor E4, migration 0035). Mirrors
    // `families.source`: `'import'` (spreadsheet-created) | `'manual'`
    // (created in the portal or by a guest — a plus-one row is `'manual'`),
    // DEFAULT 'import' back-fills legacy rows. A CSV re-import removes only
    // `source = 'import'` guests by default; the editor manages all shown
    // guests. See the import diff's provenance filter. A plus-one is told apart
    // by `plus_one_of_guest_id`, never by this column.
    source: text("source", { enum: ["import", "manual"] })
      .notNull()
      .default("import"),
    // ── Plus-ones (migration 0066, [[wiki/cire/cire-plus-ones]]) ───────────
    // Whether this guest may bring a plus-one. Set by an editor co-host, per
    // guest or for a whole household at once. Always false on a plus-one's own
    // row: a plus-one cannot bring one. Permission alone creates nothing and
    // counts toward nothing; only a named plus-one is a guest.
    plusOneAllowed: integer("plus_one_allowed", { mode: "boolean" }).notNull().default(false),
    // Set on a plus-one's row: the guest who brought them. Same household
    // (`family_id`) as that guest, invited to that guest's events. The guest
    // who brought them names, renames and removes them; the change pipeline
    // (spreadsheet upload, editor save, revert) never matches, edits or removes
    // one directly, because a plus-one is the guest's data, not the organiser's
    // sheet. Deleting the inviter deletes the plus-one (cascade).
    plusOneOfGuestId: text("plus_one_of_guest_id").references((): AnySQLiteColumn => guests.id, {
      onDelete: "cascade",
    }),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
    // ── Email address (migration 20261026144244_guest_emails) ──────────────
    // The data-map row: [[wiki/compliance/data-map]].
    // Per guest, never per household. Stored normalised (`normaliseGuestEmail`
    // in `@cire/guest-email`): trimmed, lower-cased. NULL = no address, and
    // then every column below is NULL too.
    email: text("email"),
    // Who supplied the address, and whose consent stands behind it, the pair
    // `rsvps.consent_source` records for a reply: `'guest'` = the guest gave
    // it on the invite for this seat and ticked the consent box (the household
    // trust model: the seat is the household's word, and the address is not
    // verified); `'organiser_attested'` = an owner or editor added it in the
    // guest editor or a spreadsheet and attested the guest agreed. Plain text
    // with no CHECK, so a new value needs no DDL.
    emailSource: text("email_source", { enum: ["guest", "organiser_attested"] }),
    // When the guest consented, or the organiser attested.
    emailConsentAt: integer("email_consent_at", { mode: "timestamp" }),
    // Which wording was on screen: `GUEST_EMAIL_CONSENT.version` or
    // `ORGANISER_EMAIL_ATTESTATION.version`.
    emailConsentVersion: text("email_consent_version"),
    // The organiser whose attestation it is (an opaque OSN profile id, no
    // cross-DB FK, like `rsvps.dietary_attested_by_osn_profile_id`); NULL for
    // `'guest'`.
    emailAttestedByOsnProfileId: text("email_attested_by_osn_profile_id"),
    // The address's suppression hash (`hashGuestEmail` in
    // `cire/api/src/services/email-suppression.ts`), written with the address,
    // so the guest list matches it against `email_suppressions` without
    // hashing on read, and a guest's removal records the address the row holds
    // at that moment. NULL iff `email` is NULL.
    emailHash: text("email_hash"),
  },
  (t) => [
    index("guests_family_id_sort_idx").on(t.familyId, t.sortOrder),
    // One plus-one per guest. Also the probe the FK cascade runs on every
    // guest delete — without an index there, each delete scans `guests`.
    // PARTIAL: almost every row is NULL here. A full index costs NULL as a
    // near-unique lookup, so the planner took it for `plus_one_of_guest_id IS
    // NULL` and walked every tenant's guests instead of this wedding's. With the
    // NULLs out of the index an `IS NULL` filter cannot use it, and every
    // `= ?` probe (the cascade's included) still can.
    uniqueIndex("guests_plus_one_of_uniq")
      .on(t.plusOneOfGuestId)
      .where(sql`plus_one_of_guest_id IS NOT NULL`),
  ],
);

/**
 * Addresses a wedding must not email: the suppression list guest comms read
 * before every send (migration 20261026144244_guest_emails). A row is
 * written when a guest removes an address the hosts added to their seat
 * (`reason = 'guest_removed'`), when a guest replaces one with a different
 * address (`reason = 'guest_corrected'`: the guest has said the hosts' address
 * is wrong), and when a guest removes an address they gave themselves
 * (`reason = 'guest_removed_own'`). Sending code adds its own reasons (an
 * unsubscribe, a bounce) without DDL, since `reason` has no CHECK.
 *
 * Holds no address: `email_hash` is the SHA-256 hex of
 * `wedding_id + ":" + address` (`hashGuestEmail` in
 * `cire/api/src/services/email-suppression.ts`), so a withdrawn address is not
 * kept in plain text here, and without a candidate address one person's rows
 * cannot be joined across weddings. Anyone holding a candidate address can
 * test it, so it is pseudonymous personal data.
 *
 * An address is suppressed for a seat when a row matches
 * `(wedding_id, email_hash)` and either binds the wedding — every reason but
 * `guest_removed_own` — or is a `guest_removed_own` row that seat made: one
 * seat's objection to an address the hosts added stops mail to every seat
 * holding it, while removing an address the guest typed binds that seat alone.
 * `guest_id` is the seat that made the row, and only that seat putting the
 * address back clears it, so one household cannot undo another's opt-out.
 * When the guest row goes the opt-out stays, with `guest_id` NULL; a
 * `guest_removed_own` row left so binds nobody.
 */
export const emailSuppressions = sqliteTable(
  "email_suppressions",
  {
    id: text("id").primaryKey(),
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    emailHash: text("email_hash").notNull(),
    guestId: text("guest_id").references(() => guests.id, { onDelete: "set null" }),
    reason: text("reason", {
      enum: ["guest_removed", "guest_corrected", "guest_removed_own"],
    }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    // One opt-out per seat per address. Its leading columns are the send-time
    // lookup, `(wedding_id, email_hash)`.
    uniqueIndex("email_suppressions_seat_uniq").on(t.weddingId, t.emailHash, t.guestId),
    // The probe SET NULL runs on every guest delete. PARTIAL, as the plus-one
    // index above is: rows left by a removed guest are NULL here.
    index("email_suppressions_guest_idx")
      .on(t.guestId)
      .where(sql`guest_id IS NOT NULL`),
  ],
);

// `id` is a UUID v4 string. The canonical timing is `startAt` / `endAt` /
// `timezone`; the venue is its name (`venueName`) and its free-form `address`.
// (The legacy `date` + `location` columns these superseded were dropped in
// migration 0025.)
export const events = sqliteTable(
  "events",
  {
    id: text("id").primaryKey(),
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    // Unique PER WEDDING (see the index list below), not globally — slugs are
    // minted from the event name alone, so two weddings' "Reception"s must be
    // allowed to coexist (migration 0051 descoped the 0001-era global unique).
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    startAt: text("start_at").notNull(),
    // "" = no stated end (End is optional in the events sheet). Kept NOT NULL
    // with the empty-string sentinel so no table rebuild was needed; consumers
    // (invite display, calendar links, retention sweep) treat "" as end-less
    // and fall back to startAt where an instant is required.
    endAt: text("end_at").notNull(),
    timezone: text("timezone").notNull(),
    // The venue's name ("The Grounds of Alexandria"), shown above the address
    // on the invite and put before it in calendar entries. NULL ⇒ no name;
    // the address (if any) stands alone. Migration 0090; no back-fill.
    venueName: text("venue_name"),
    address: text("address"),
    // Free-text parking, transport and accessibility notes, shown last on the
    // event's details sheet under "Getting there". NULL ⇒ none. Migration
    // 20261021132850_event_run_of_show.
    gettingThere: text("getting_there"),
    // The guest policy: two presets and a note, wording only. The RSVP form and
    // each guest's `plus_one_allowed` stay the source of truth; the guest site
    // never shows a plus-one line that contradicts the household's own
    // permission. NULL ⇒ not stated. Migration 20261021132850_event_run_of_show.
    childrenPolicy: text("children_policy", { enum: ["adults_only", "children_welcome"] }),
    plusOnePolicy: text("plus_one_policy", { enum: ["by_invitation", "welcome"] }),
    guestPolicyNote: text("guest_policy_note"),
    dressCodeDescription: text("dress_code_description"),
    // JSON-encoded `Array<{name: string, color: string}>` — decoded by the
    // claim service before serialising the response.
    dressCodePalette: text("dress_code_palette"),
    pinterestUrl: text("pinterest_url"),
    mapsUrl: text("maps_url"),
    sortOrder: integer("sort_order").notNull().default(0),
    // Optional R2 object key for this event's ONE image (migration 0019). NULL ⇒
    // the event renders text-only at every breakpoint (no empty image half).
    // Stores the **key** (not a URL), exactly like
    // `wedding_invite_customisations.hero_image_key` — bytes live in the
    // `cire-assets` bucket and are served through the API. The key carries a
    // fresh uuid per upload, so the served image's cache version derives from it
    // server-side (a re-upload mints a new key ⇒ a new version, never stale).
    eventImageKey: text("event_image_key"),
    // JSON-encoded normalised crop rectangle `{x,y,w,h}` in SOURCE FRACTIONS
    // (0..1) the organiser chose for this event's image (migration 0021). NULL ⇒
    // the default centre `object-cover` crop, so an un-cropped image renders
    // exactly as before. One rectangle captures both pan and zoom (a zoom is just
    // a smaller `{w,h}` box panned by `{x,y}`). Validated server-side on write
    // (`cire/api/src/schemas/invite.ts`) and applied in CSS on the guest site, so
    // the stored bytes are untouched.
    eventImageCrop: text("event_image_crop"),
    // NULLABLE timestamps (migration 0054): legacy rows predate the columns and
    // their creation time is unknown — a fake 1970 default would masquerade as
    // data. The importer stamps both on create and bumps updatedAt on update;
    // the event-image endpoints bump it on image/crop writes.
    createdAt: integer("created_at", { mode: "timestamp" }),
    updatedAt: integer("updated_at", { mode: "timestamp" }),
    // No location config: the free text above — `address`, else `venueName` —
    // is the only thing the guest map embed and maps link query. The stored
    // coordinates + pricing_region a wedding could carry (migration 0030) were
    // dropped by 0036 — they only fed unbuilt Phase 3 planning features
    // (vendor-radius search, per-region pricing), never the invite. If Phase 3
    // ever needs a point it geocodes `address` on-demand then (YAGNI).
  },
  // Composite index covering the (wedding filter, sort) access pattern used by
  // every events read (migration 0026). Replaces the dead single-column
  // events_sort_order_idx + events_wedding_idx pair — mirrors
  // guests_family_id_sort_idx above.
  (t) => [
    index("events_wedding_id_sort_idx").on(t.weddingId, t.sortOrder),
    // Tenant-scoped slug uniqueness (migration 0051): the import mints slugs
    // from event names, deduped only within the wedding.
    uniqueIndex("events_wedding_slug_unique").on(t.weddingId, t.slug),
    // The parent key of `seating_tables (event_id, wedding_id)` (migration
    // 0089), which ties a seating table's wedding to its event's. Unique
    // already, since `id` is; SQLite needs it spelt out to accept the foreign
    // key. A rebuild of `events` that drops it makes every seating-table write
    // and every event delete fail with "foreign key mismatch".
    uniqueIndex("events_id_wedding_uniq").on(t.id, t.weddingId),
  ],
);

// An event's run of show (migration 20261021132850_event_run_of_show): the
// timed list a guest reads on the event's details sheet ("4:00 pm Ceremony").
// Organiser-written, edited and reordered in the event drawer or the events
// sheet's Run of Show column.
//
// `time` is a 24-hour wall clock, `HH:MM`, in the event's own zone: no date and
// no offset, so moving the event carries its run of show with it. `sort_order`
// is the organiser's order; the guest sheet reads the list in time order from
// the event's start. Every write replaces an event's whole list, so the row's
// place in it is its identity and there is no id.
//
// `wedding_id` repeats the event's, held equal to it by the `(event_id,
// wedding_id)` foreign key onto `events_id_wedding_uniq`, as `seating_tables`
// does. The rows go with their event, and so with the wedding. No index leads
// with `wedding_id`: a wedding's rows are read through its events.
export const runOfShowItems = sqliteTable(
  "run_of_show_items",
  {
    eventId: text("event_id").notNull(),
    weddingId: text("wedding_id").notNull(),
    sortOrder: integer("sort_order").notNull(),
    time: text("time").notNull(),
    label: text("label").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.sortOrder] }),
    foreignKey({
      columns: [t.eventId, t.weddingId],
      foreignColumns: [events.id, events.weddingId],
    }).onDelete("cascade"),
  ],
);

export const tasks = sqliteTable(
  "tasks",
  {
    id: text("id").primaryKey(),
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    notes: text("notes"),
    timeframeBucket: text("timeframe_bucket").notNull(),
    // Optional ISO date (YYYY-MM-DD), independent of the bucket.
    dueAt: text("due_at"),
    status: text("status").notNull().default("open"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    completedAt: integer("completed_at", { mode: "timestamp" }),
    // ── Template provenance (migration 0086) ────────────────────────────────
    // A task seeded from a checklist template names the template and the
    // item's stable key inside it; a task the couple typed has both NULL.
    templateId: text("template_id"),
    templateItem: text("template_item"),
    // Days from the wedding date the item was seeded with (negative = before
    // the day). NULL on a task the couple typed.
    dueOffsetDays: integer("due_offset_days"),
    // Where `due_at` comes from. `template`: it is `wedding_date` moved by
    // `due_offset_days`, so it follows the wedding date while the task is open.
    // `manual`: the couple set it, or it was never derived, and nothing moves it.
    dueSource: text("due_source", { enum: ["manual", "template"] })
      .notNull()
      .default("manual"),
    // ── Run time (migration 20261021153838_task_run_time) ───────────────────
    // When the task happens on the day. One of four states, which only the
    // task service writes (cire/api/src/services/tasks.ts) — no CHECK holds
    // them, so every writer sets all five columns together:
    //  - untimed: all five NULL;
    //  - fixed: `run_at` (`YYYY-MM-DDTHH:MM:SS±HH:MM`, the offset stamped from
    //    the zone) and `run_timezone`, the IANA zone as the organiser chose it;
    //  - linked: `event_id` and `run_offset_minutes` (minutes from the event's
    //    start, negative before it), and no `run_at`: the time follows the
    //    event and is derived on every read;
    //  - frozen: the linked event was removed by a schedule change, so the
    //    task keeps the time it last had, in that event's zone, and
    //    `event_removed_at` says so.
    runAt: text("run_at"),
    runTimezone: text("run_timezone"),
    // Single-column on purpose. A composite (event_id, wedding_id) key, like
    // task_assignees', would null `wedding_id` too on SET NULL — it is NOT
    // NULL, so every event delete would fail. The task service checks the
    // event is the task's own wedding's on every write instead.
    eventId: text("event_id").references(() => events.id, { onDelete: "set null" }),
    runOffsetMinutes: integer("run_offset_minutes"),
    eventRemovedAt: integer("event_removed_at", { mode: "timestamp" }),
    // ── Not declared: `assigned_host_id` ────────────────────────────────────
    // The database still holds `assigned_host_id` (migration 0087: a nullable
    // seat id, REFERENCES wedding_hosts(id) ON DELETE SET NULL) and its partial
    // index `tasks_assigned_host_idx`. This Worker never reads or writes it,
    // only the Worker before 0091 does, if it serves again: a task's holders
    // are `task_assignees`. It is left out of this table on purpose,
    // because Drizzle names every declared column in each insert, select and
    // returning, and a column no statement names can be dropped without
    // breaking the Worker that is serving. Dropped by
    // englishstreetventures/osn#1636; until then
    // cire/api/tests/db/ddl-lockstep.test.ts excuses it, and the test DDL in
    // cire/api/src/db/setup.ts keeps it.
  },
  (t) => [
    index("tasks_wedding_bucket_sort_idx").on(t.weddingId, t.timeframeBucket, t.sortOrder),
    // The parent key `task_assignees` references, so an assignment can only
    // name a task together with that task's own wedding (migration 0091).
    uniqueIndex("tasks_id_wedding_unique").on(t.id, t.weddingId),
    // One task per template item per wedding, so applying a template twice —
    // or two applies racing — adds nothing the second time. Partial: a task
    // the couple typed has no template and needs no entry.
    uniqueIndex("tasks_wedding_template_item_unique")
      .on(t.weddingId, t.templateId, t.templateItem)
      .where(sql`template_id IS NOT NULL`),
    // The probe an event delete's SET NULL runs, and the schedule change's
    // read of the tasks linked to the events it removes. Partial: most tasks
    // are linked to nothing.
    index("tasks_event_idx")
      .on(t.eventId)
      .where(sql`event_id IS NOT NULL`),
  ],
);

// Who holds a checklist task (migration 0091): one row per (task, seat), so a
// task can be held by several seats of its wedding, or by none. A seat
// (`wedding_hosts.id`), not a profile: the run sheet filters a helper's view on
// it.
//
// `wedding_id` rides in BOTH foreign keys, so the database itself refuses an
// assignment that pairs a task with a seat of another wedding. Each key
// cascades: a task deleted takes its assignments, and a seat removed — or a
// co-host leaving — takes theirs and leaves the task, with its other holders.
// A wedding purge reaches these rows through both.
//
// `assigned_at` is in seconds; the service orders a task's holders by it, then
// by rowid, so two seats added in the same second keep the order they were
// added in.
export const taskAssignees = sqliteTable(
  "task_assignees",
  {
    taskId: text("task_id").notNull(),
    hostId: text("host_id").notNull(),
    weddingId: text("wedding_id").notNull(),
    assignedAt: integer("assigned_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.taskId, t.hostId] }),
    foreignKey({
      columns: [t.taskId, t.weddingId],
      foreignColumns: [tasks.id, tasks.weddingId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.hostId, t.weddingId],
      foreignColumns: [weddingHosts.id, weddingHosts.weddingId],
    }).onDelete("cascade"),
    // Each index leads with exactly the equalities of the reads it serves, so
    // the planner picks it with no statistics, which D1 has none of; with only
    // `wedding_id` in front it would walk every assignment of the wedding to
    // find one task's or one seat's.
    //
    // A seat's assignments: the seat cascade's probe, (host_id, wedding_id).
    index("task_assignees_host_wedding_idx").on(t.hostId, t.weddingId),
    // A task's assignments, in the order they were made: the holder read of
    // every holder write and edit, and the task cascade's probe, (task_id,
    // wedding_id). The checklist read takes the whole wedding through it, task
    // by task, with no sort.
    index("task_assignees_wedding_task_idx").on(t.weddingId, t.taskId, t.assignedAt),
  ],
);

// A template task the couple deleted. Applying the template again leaves the
// item out unless the couple picks it again, so a deleted task does not come
// back on its own. Gone with the wedding.
export const taskTemplateDismissals = sqliteTable(
  "task_template_dismissals",
  {
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    templateId: text("template_id").notNull(),
    templateItem: text("template_item").notNull(),
    dismissedAt: integer("dismissed_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.weddingId, t.templateId, t.templateItem] })],
);

export const budgetItems = sqliteTable(
  "budget_items",
  {
    id: text("id").primaryKey(),
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    // Service category (shared enum, cire/api/src/lib/service-categories.ts).
    category: text("category").notNull(),
    name: text("name").notNull(),
    // Three OPTIONAL money figures, minor units of the wedding's currency.
    estimateMinor: integer("estimate_minor"),
    quotedMinor: integer("quoted_minor"),
    actualMinor: integer("actual_minor"),
    // Price per guest, minor units of the wedding's currency. Non-null marks a
    // PER-HEAD line: its estimate is this price times the guests at its events,
    // counted from the RSVPs on every read and never stored, so `estimate_minor`
    // stays NULL on such a line.
    unitPriceMinor: integer("unit_price_minor"),
    // The events a per-head line counts guests at, as a JSON array of event ids.
    // NULL = every event. Not a join table with a cascading foreign key: deleting
    // the only picked event would then empty the set, and an empty set reads as
    // "every event", silently widening the line. A stale id here matches no
    // invitation, so the line counts nobody instead. NULL whenever
    // `unit_price_minor` is NULL.
    perHeadEventIds: text("per_head_event_ids"),
    notes: text("notes"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [index("budget_items_wedding_category_sort_idx").on(t.weddingId, t.category, t.sortOrder)],
);

export const payments = sqliteTable(
  "payments",
  {
    id: text("id").primaryKey(),
    budgetItemId: text("budget_item_id")
      .notNull()
      .references(() => budgetItems.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    amountMinor: integer("amount_minor").notNull(),
    // Optional ISO date (YYYY-MM-DD) the payment is due.
    dueAt: text("due_at"),
    // Set when marked paid; null while outstanding.
    paidAt: integer("paid_at", { mode: "timestamp" }),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [index("payments_item_idx").on(t.budgetItemId)],
);

// Vendors Slice 1 (platform Phase 2, migration 0040).
// directory_vendors: the global business listing. An org owns at most one:
// `owner_org_id` is unique, and SQLite lets any number of rows hold NULL, so
// unclaimed listings are unaffected.
export const directoryVendors = sqliteTable(
  "directory_vendors",
  {
    id: text("id").primaryKey(),
    ownerOrgId: text("owner_org_id"),
    name: text("name").notNull(),
    description: text("description"),
    email: text("email"),
    phone: text("phone"),
    website: text("website"),
    instagram: text("instagram"),
    locationText: text("location_text"),
    priceBand: text("price_band"),
    priceMinMinor: integer("price_min_minor"),
    priceMaxMinor: integer("price_max_minor"),
    listed: text("listed").notNull().default("draft"),
    // The vendor's own CRM lead-capture address; cire also notifies it on a new
    // enquiry (a separate copy, not a BCC — keeps the address off the vendor
    // thread email). Null until the vendor sets it in the portal.
    leadForwardEmail: text("lead_forward_email"),
    // The OSN profile that claimed this listing (recorded at consumeClaim time).
    // Becomes the vendor-side member of any c2b enquiry chat. Null until claimed.
    claimedByProfileId: text("claimed_by_profile_id"),
    // A redeemed claim waiting for an operator. `consumeClaim` writes these
    // three and leaves `owner_org_id` / `claimed_by_profile_id` null, so the
    // listing reads as unclaimed everywhere until an operator confirms
    // (`scripts/cire-vendor-claim-review.ts`), which moves them into the owner
    // columns and clears them; a rejection clears them. An org holds at most one.
    reviewOrgId: text("review_org_id"),
    reviewProfileId: text("review_profile_id"),
    reviewRequestedAt: integer("review_requested_at", { mode: "timestamp" }),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    uniqueIndex("directory_vendors_owner_uniq").on(t.ownerOrgId),
    uniqueIndex("directory_vendors_review_org_uniq").on(t.reviewOrgId),
    // Browse runs `WHERE listed='live' … ORDER BY name, id` — the composite
    // serves filter + order in one b-tree walk (migration 0053 replaced the
    // single-column `listed` index, whose prefix this still covers).
    index("directory_vendors_listed_name_idx").on(t.listed, t.name, t.id),
  ],
);

// directory_vendor_categories: many service categories per listing.
export const directoryVendorCategories = sqliteTable(
  "directory_vendor_categories",
  {
    directoryVendorId: text("directory_vendor_id")
      .notNull()
      .references(() => directoryVendors.id, { onDelete: "cascade" }),
    category: text("category").notNull(),
  },
  // PK only — the browse EXISTS probe hits (directory_vendor_id, category),
  // which the PK serves; the old single-column category index was redundant
  // (dropped in migration 0053).
  (t) => [primaryKey({ columns: [t.directoryVendorId, t.category] })],
);

/** Vendor CRM pipeline stages, in display order. */
export const VENDOR_STATUSES = [
  "researching",
  "contacted",
  "quoted",
  "booked",
  "declined",
] as const;
export type VendorStatus = (typeof VENDOR_STATUSES)[number];

// vendors: the wedding-scoped CRM row (organiser-private).
export const vendors = sqliteTable(
  "vendors",
  {
    id: text("id").primaryKey(),
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    directoryVendorId: text("directory_vendor_id"),
    name: text("name").notNull(),
    category: text("category").notNull(),
    // A pipeline stage. The triggers `vendors_status_stage` and
    // `…_stage_update` refuse any other value, since SQLite cannot add a CHECK
    // to the table without a copy-and-swap that would cascade into
    // `vendor_enquiries`.
    status: text("status", { enum: VENDOR_STATUSES }).notNull().default("researching"),
    contactName: text("contact_name"),
    email: text("email"),
    phone: text("phone"),
    notes: text("notes"),
    quotedMinor: integer("quoted_minor"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    index("vendors_wedding_status_idx").on(t.weddingId, t.status, t.sortOrder),
    uniqueIndex("vendors_wedding_directory_uniq")
      .on(t.weddingId, t.directoryVendorId)
      .where(sql`directory_vendor_id IS NOT NULL`),
  ],
);

export const vendorEnquiries = sqliteTable(
  "vendor_enquiries",
  {
    id: text("id").primaryKey(), // enq_<uuid>
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    // The directory listing enquired. No FK cascade: a listing outliving a
    // wedding is fine; the wedding cascade above is the lifecycle owner.
    directoryVendorId: text("directory_vendor_id").notNull(),
    // The couple's CRM row (created-if-missing on open) — ties status/quote back
    // into the S1 Vendors module.
    vendorId: text("vendor_id")
      .notNull()
      .references(() => vendors.id, { onDelete: "cascade" }),
    // The provisioned Zap c2b chat. Null until provisioned (unclaimed listing:
    // provisioning is deferred to claim time; the first message waits in
    // `pendingBody`), and on an `email` enquiry, which has none.
    zapChatId: text("zap_chat_id"),
    // The couple's first message while no chat holds it: a thread waiting for
    // its vendor (flushed into Zap and nulled at hand-off), or an `email`
    // enquiry, which keeps it for good so both sides can read what was sent.
    // Exactly one of (zapChatId set) / (pendingBody set) holds for an open
    // enquiry.
    pendingBody: text("pending_body"),
    // The chat a failed hand-off attempt provisioned, kept so the retry reuses
    // it instead of provisioning another. Set only while `pendingBody` is and
    // read only by the hand-off. The daily sweep keeps it when it turns the
    // thread into an `email` enquiry, so a re-open that makes it a thread
    // again reuses that chat. Never a sign that a thread exists: that is
    // `zapChatId` alone. Its members are the couple and the listing's
    // claimant when it was provisioned, which holds because a confirmed
    // claimant never changes.
    handoffChatId: text("handoff_chat_id"),
    status: text("status", { enum: ["open", "quoted", "closed"] })
      .notNull()
      .default("open"),
    // How the enquiry reaches its vendor: `thread`, a conversation in Cire (or
    // one waiting for its vendor), or `email`, the whole enquiry sent as an
    // email to a vendor without a subscription. An `email` enquiry has no
    // chat; re-opened once its vendor subscribes, it becomes a thread.
    routing: text("routing", { enum: ["thread", "email"] })
      .notNull()
      .default("thread"),
    // An `email` enquiry whose email the transport has not accepted yet: the
    // time it may next be tried. A writer sets it to claim the send and clears
    // it once the transport accepts, so a failed send is tried again by the
    // daily sweep, never lost. Null once sent, and always on a thread.
    emailDueAt: integer("email_due_at", { mode: "timestamp" }),
    // Whether an `email` enquiry's email carries the couple's address, with
    // Reply going to them. Set by an enquiry routed to email as the couple
    // sent it, where they are told so; cleared when the daily sweep turns a
    // waiting thread into an email, which goes without them.
    emailCarriesAddress: integer("email_carries_address", { mode: "boolean" })
      .notNull()
      .default(false),
    // When the transport first accepted the enquiry's email. Written once, by
    // the clear after an accepted send, and kept through a re-open, so a
    // thread routed to email again is not emailed twice.
    emailedAt: integer("emailed_at", { mode: "timestamp" }),
    // Sends of the owed email tried: the open's counts as the first, each
    // sweep claim adds one. A conversion by the sweep starts again at one.
    emailAttempts: integer("email_attempts").notNull().default(0),
    // When the sweep stopped trying an email it could not send (no listing
    // address, or refused on its last allowed try). Such an email is neither
    // owed nor sent; a re-open once its vendor subscribes still delivers the
    // message as a thread.
    emailFailedAt: integer("email_failed_at", { mode: "timestamp" }),
    // A hand-off to Zap in flight: until this time only the writer that set
    // this column hands the enquiry over, a re-open's flip or the sweep's
    // claim. Cleared when the hand-off records its chat or fails.
    handoffUntil: integer("handoff_until", { mode: "timestamp" }),
    createdBy: text("created_by").notNull(), // osn profile id of the organiser
    quotedMinor: integer("quoted_minor"), // latest quote; mirrors vendors.quoted_minor
    lastMessageAt: integer("last_message_at", { mode: "timestamp" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    // One thread per (wedding, listing) — the idempotency key for open.
    uniqueIndex("vendor_enquiries_wedding_directory_uniq").on(t.weddingId, t.directoryVendorId),
    // Couple inbox: a wedding's enquiries newest first. `id` breaks ties within
    // a second, so a page cursor of (last_message_at, id) seeks straight to
    // the next page in index order.
    index("vendor_enquiries_wedding_last_msg_idx").on(t.weddingId, t.lastMessageAt, t.id),
    // Vendor inbox: a listing's enquiries newest first, the same keyset. Its
    // prefix also serves any lookup of a listing's enquiries.
    index("vendor_enquiries_directory_last_msg_idx").on(t.directoryVendorId, t.lastMessageAt, t.id),
    // The `ON DELETE cascade` from `vendors`: deleting a CRM vendor (a purge
    // deletes all of a wedding's) searches this table on `vendor_id`, which
    // without an index is a scan of every wedding's enquiries per vendor.
    index("vendor_enquiries_vendor_idx").on(t.vendorId),
    // The daily hand-off sweep's queue: only buffered threads, least
    // recently tried first (a failed hand-off bumps `updated_at`). An `email`
    // enquiry holds a body and no chat too, and is never in it.
    index("vendor_enquiries_buffered_idx")
      .on(t.updatedAt, t.id)
      .where(
        sql`status = 'open' AND routing = 'thread' AND zap_chat_id IS NULL AND pending_body IS NOT NULL`,
      ),
    // The daily sweep's queue of emails still owed, least recently tried
    // first: a try bumps `updated_at`, so one that keeps failing moves to
    // the back instead of holding the run's slots.
    index("vendor_enquiries_email_due_idx")
      .on(t.updatedAt, t.id)
      .where(sql`email_due_at IS NOT NULL`),
    check("vendor_enquiries_routing_ck", sql`routing in ('thread','email')`),
    check("vendor_enquiries_email_due_ck", sql`email_due_at IS NULL OR routing = 'email'`),
    check(
      "vendor_enquiries_email_failed_ck",
      sql`email_failed_at IS NULL OR (email_due_at IS NULL AND emailed_at IS NULL)`,
    ),
  ],
);

// vendor_claims: email-verification claim tokens (SHA-256 hashed, single-use, TTL).
export const vendorClaims = sqliteTable(
  "vendor_claims",
  {
    id: text("id").primaryKey(),
    directoryVendorId: text("directory_vendor_id")
      .notNull()
      .references(() => directoryVendors.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    email: text("email").notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
    consumedAt: integer("consumed_at", { mode: "timestamp" }),
  },
  (t) => [index("vendor_claims_vendor_idx").on(t.directoryVendorId)],
);

// wedding_entitlements: per-wedding one-off capabilities (migration 0042).
// Row-presence = entitled. Since migration 0073 the plan a wedding is on lives
// in `weddings.tier`, and the only key still read for what it grants is
// `premium_templates` — the one-off purchase a wedding below Crimson can hold
// (Crimson includes it). The other keys are what 0073 read to lift each
// wedding to its tier; they stay in the enum, and their rows stay in the
// table, until englishstreetventures/osn#1315 removes them.
// `source` distinguishes a provider purchase from a comp/manual grant, and
// `provider_ref` carries the external provider reference on purchases (NULL on
// comp).
export const weddingEntitlements = sqliteTable(
  "wedding_entitlements",
  {
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    entitlement: text("entitlement", {
      enum: ["premium_templates", "vendors", "ai", "capacity_500", "capacity_1000", "registry"],
    }).notNull(),
    source: text("source", { enum: ["purchase", "comp"] }).notNull(),
    grantedAt: integer("granted_at", { mode: "timestamp" }).notNull(),
    grantedBy: text("granted_by").notNull(),
    providerRef: text("provider_ref"),
  },
  (t) => [primaryKey({ columns: [t.weddingId, t.entitlement] })],
);

// ── Gift registry (migration 0057) ────────────────────────────────────────────
// Gated by the Gold tier: a wedding below it gets 402 from every organiser
// registry route, and its guests get no gift page.
//
// MONEY: the wedding has ONE primary currency (`weddings.currency`) and
// everything the organiser authors is denominated in it — `registry_items` has
// no currency column on purpose, because a gift list quoted in four currencies
// is unreadable. Only RECEIVED money can be foreign, and `registry_contributions`
// carries both sides of that (see its comment).

// One row per wedding. Absent row ⇒ the registry has never been opened, which
// reads identically to `published = 0`.
export const registrySettings = sqliteTable(
  "registry_settings",
  {
    weddingId: text("wedding_id")
      .primaryKey()
      .references(() => weddings.id, { onDelete: "cascade" }),
    // Guest visibility. The guest GET 404s unless this is 1 AND the wedding is on
    // Gold or above — two independent gates, because a tier lapsing must not
    // silently republish a registry the couple had turned off (and vice versa).
    published: integer("published", { mode: "boolean" }).notNull().default(false),
    headline: text("headline"),
    // The couple's note above the list — "your presence is the present", "no boxed
    // gifts please". NULL ⇒ nothing renders (same idiom as `footer_message`).
    message: text("message"),
    // Card contributions via Stripe. Independently off by default: a registry is
    // fully usable as an honour-system list with no Stripe account at all.
    cashGiftsEnabled: integer("cash_gifts_enabled", { mode: "boolean" }).notNull().default(false),
    // Organiser-provided delivery address, shown to CLAIMED guests only.
    shippingAddress: text("shipping_address"),
    // Optional ISO date (YYYY-MM-DD) before which the address stays hidden — the
    // "don't ship until we're back from honeymoon" pattern. NULL ⇒ visible as soon
    // as it is set.
    shippingVisibleFrom: text("shipping_visible_from"),
    // Stripe Connect Express account for this wedding's cash gifts. The couple is
    // the merchant of record (direct charges) — cire never holds gift funds, which
    // is what keeps the platform out of money transmission.
    stripeAccountId: text("stripe_account_id"),
    // The OSN profile of the owner who connected that account: whoever runs
    // onboarding puts their own identity and bank account on it, so only they may
    // open its onboarding links again; every other owner sees its status. Written
    // in the statement that fills a NULL `stripe_account_id`, kept while the id is
    // kept, and cleared with it. NULL beside an account means nobody is recorded,
    // and then no owner may open links. No cross-DB FK, like
    // `wedding_hosts.osn_profile_id`.
    stripeConnectedByOsnProfileId: text("stripe_connected_by_osn_profile_id"),
    // How the account came to cire, which decides what cire may do with it:
    // `express` is one cire created and runs onboarding for; `standard` is the
    // couple's own Stripe account, connected through Stripe Connect OAuth and
    // managed in their own Dashboard, so cire mints no onboarding link for it.
    // Written in the statement that fills `stripe_account_id`, copied with it by
    // a reuse, cleared with it (a trigger clears it whenever the id is cleared,
    // whoever clears it). NULL beside an account reads as `express`: every
    // account a Worker without this column attached was one cire created. An
    // older Worker serving after this one (a rollback) can give another wedding
    // a Standard account with no type, which then reads as Express until it is
    // corrected by hand. Two triggers refuse any other value (an added CHECK
    // would rebuild the table).
    stripeAccountType: text("stripe_account_type", { enum: ["express", "standard"] }),
    // When the account the row names was connected to it, cire's clock: written
    // by the statement that fills `stripe_account_id` and copied by a reuse from
    // the source, never by `account.updated` or a refresh. A deauthorization
    // clears only rows connected at or before Stripe's event, so a reconnect
    // made after it stays. NULL (every row from before this column) is cleared.
    stripeConnectedAt: integer("stripe_connected_at", { mode: "timestamp" }),
    // How many times this wedding's account has been cleared. A trigger
    // (`registry_settings_stripe_account_generation`) adds one whenever
    // `stripe_account_id` goes from a value to NULL, whoever clears it, and
    // nothing else writes it. It is part of the account-create idempotency
    // key, so a Connect press after a clear asks Stripe for a new account
    // rather than replaying the cleared one, and the attach writes only while
    // the row still holds the generation its request read.
    stripeAccountGeneration: integer("stripe_account_generation").notNull().default(0),
    // Cached from the `account.updated` webhook so the portal can show onboarding
    // state without a live Stripe call on every page load.
    stripeChargesEnabled: integer("stripe_charges_enabled", { mode: "boolean" })
      .notNull()
      .default(false),
    stripePayoutsEnabled: integer("stripe_payouts_enabled", { mode: "boolean" })
      .notNull()
      .default(false),
    stripeAccountUpdatedAt: integer("stripe_account_updated_at", { mode: "timestamp" }),
    // The connected account's own settlement currency, cached from the same
    // webhook as the flags above. Under direct charges the couple is the merchant
    // of record, so THIS — not the wedding's own currency — is what a Checkout
    // Session has to be priced in: Stripe settles a charge in the account's
    // currency, and a session priced in anything else either converts on Stripe's
    // terms or is refused outright. NULL until Stripe first says, which is why the
    // settings route treats a NULL as "not known yet" rather than as a mismatch.
    stripeDefaultCurrency: text("stripe_default_currency"),
    // A couple can revoke cire's access from their own Stripe dashboard, and
    // Stripe says so once, in `account.application.deauthorized`. When that
    // arrives `stripe_account_id` is cleared — the platform can no longer act on
    // that account, and leaving the id would both keep the couple's contribute
    // button armed against an account that will refuse the charge and block the
    // reconnect (`attachStripeAccount` only ever fills a NULL id).
    //
    // The two columns below are what the cleared id leaves behind: WHEN it
    // happened, and WHICH account it was. No route reads them — they exist
    // because this is the money path, and "which account did this wedding's
    // gifts settle into before the couple disconnected" is a question somebody
    // eventually asks. Each gift records its own account
    // (`registry_contributions.stripe_account_id`); migration
    // 20261118180052 read `stripe_deauthorized_at` once, to back-fill it.
    stripeDeauthorizedAt: integer("stripe_deauthorized_at", { mode: "timestamp" }),
    stripeDeauthorizedAccountId: text("stripe_deauthorized_account_id"),
    // ── What survives the guest-data sweep ──────────────────────────────────
    // Gifts are guest data: `registry_claims` and `registry_contributions` both
    // hang off `families`, so the retention sweep's family delete cascades them
    // away a year after the wedding (three years after its creation when the
    // sweep cannot read its event dates or it has no events), and the couple's
    // record of what arrived goes
    // with it. This row is KEPT by that sweep (it carries no guest PII and the
    // published invite depends on it), which makes it the right home for a
    // parting summary: written just before the delete — counts, totals and each
    // money gift's amount, currency and day, never a household, a name or a
    // note. See `wiki/compliance/retention.md`.
    giftSummaryJson: text("gift_summary_json"),
    giftSummaryAt: integer("gift_summary_at", { mode: "timestamp" }),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    // Stripe's account events name an account, never a wedding, and one
    // account can take gifts for several weddings of the same connector, so
    // `account.updated` and a deauthorization write every row naming it.
    // PARTIAL: most weddings have no account.
    index("registry_settings_stripe_account_idx")
      .on(t.stripeAccountId)
      .where(sql`stripe_account_id IS NOT NULL`),
  ],
);

// One pending Stripe Connect OAuth sign-in per owner per wedding. The `state`
// cire sends Stripe is `<weddingId>.<random>`; only its SHA-256 is kept, bound
// to the owner who started it. The callback deletes the row it matches, which is
// what makes a state single-use; a restart replaces it; every start deletes the
// rows past `expires_at`; the wedding's purge cascades it.
export const registryStripeOAuthStates = sqliteTable(
  "registry_stripe_oauth_states",
  {
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    osnProfileId: text("osn_profile_id").notNull(),
    stateHash: text("state_hash").notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.weddingId, t.osnProfileId] }),
    index("registry_stripe_oauth_states_expires_idx").on(t.expiresAt),
  ],
);

// One row per Stripe account a wedding stopped naming by a retire: a hand-over,
// a disconnect, or another owner replacing it (`POST …/registry/stripe/retire`).
// A retire calls Stripe for nothing, so the account stays connected to cire
// and its refunds and disputes on old gifts keep arriving; this row is cire's
// record that it still holds the account, and of when it let it go
// (`released_at`). Written in the same D1 batch as the settings row's clear,
// with the account's id, type and connect time copied from that row. No
// profile id: the record outlives every seat. Cascades with the wedding.
export const registryRetiredAccounts = sqliteTable(
  "registry_retired_accounts",
  {
    id: text("id").primaryKey(),
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    stripeAccountId: text("stripe_account_id").notNull(),
    // As the settings row stored it: NULL reads as `express`.
    stripeAccountType: text("stripe_account_type", { enum: ["express", "standard"] }),
    // The settings row's `stripe_connected_at`: a deauthorization releases only
    // rows connected at or before Stripe's event, as it clears settings rows.
    stripeConnectedAt: integer("stripe_connected_at", { mode: "timestamp" }),
    retiredAt: integer("retired_at", { mode: "timestamp" }).notNull(),
    // Whose standing retired it: `handed_over` and `disconnected` by its
    // holder, `replaced` by another owner while the holder was seated,
    // `holder_absent` by an owner while the holder held no owner seat.
    reason: text("reason", {
      enum: ["handed_over", "disconnected", "replaced", "holder_absent"],
    }).notNull(),
    // When cire let the account go: Stripe said it is no longer connected, or
    // cire handed a Standard account back. NULL while cire still holds it,
    // which is what keeps the hand-back paths from giving it back early.
    releasedAt: integer("released_at", { mode: "timestamp" }),
    // The last time cire tried to hand this account back and could not.
    lastHandBackAt: integer("last_hand_back_at", { mode: "timestamp" }),
  },
  (t) => [
    // The hand-back paths and the unmatched-event log ask "does a retired row
    // name this account?", and a deauthorization releases every row naming it.
    index("registry_retired_accounts_account_idx").on(t.stripeAccountId),
    // The purge reads one wedding's rows, and the wedding's delete cascades
    // to them.
    index("registry_retired_accounts_wedding_idx").on(t.weddingId),
    check(
      "registry_retired_accounts_reason_ck",
      sql`reason in ('handed_over','disconnected','replaced','holder_absent')`,
    ),
    check(
      "registry_retired_accounts_type_ck",
      sql`stripe_account_type IS NULL OR stripe_account_type in ('express','standard')`,
    ),
  ],
);

export const registryItems = sqliteTable(
  "registry_items",
  {
    id: text("id").primaryKey(),
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    // `product` is a thing a household reserves; `cash_fund` is a named purpose
    // guests give money to (honeymoon, house deposit, charity), or with
    // `allow_partial` a group gift. A fund is never claimed, and reaches guests
    // only while the couple take money. Set at create and never changed.
    kind: text("kind", { enum: ["product", "cash_fund"] })
      .notNull()
      .default("product"),
    title: text("title").notNull(),
    description: text("description"),
    // R2 object key + the same normalised crop JSON the invite images use, so a
    // registry image gets the existing variants/transform pipeline for free.
    // Images are ALWAYS our own copy: a hotlinked retailer image would put a
    // third-party origin in the guest site's `img-src` and need a consent entry.
    imageKey: text("image_key"),
    imageCrop: text("image_crop"),
    // Where to buy it. Validated `https:` on write AND re-checked on render —
    // an unvalidated URL in an `href` is a `javascript:` sink.
    externalUrl: text("external_url"),
    // Minor units of the WEDDING's currency (`weddings.currency`). No per-item
    // currency column — see the module comment above.
    priceMinor: integer("price_minor"),
    quantityWanted: integer("quantity_wanted").notNull().default(1),
    // On a cash fund: the fund is a GROUP GIFT, one named item several
    // households give money towards, which the couple buy themselves. Set at
    // create and never changed. The triggers `registry_items_group_gift_shape`
    // and `…_shape_update` refuse it on anything but a cash fund with a target,
    // since SQLite cannot add a CHECK to the table without a copy-and-swap that
    // would cascade into `registry_claims`.
    allowPartial: integer("allow_partial", { mode: "boolean" }).notNull().default(false),
    // A cash fund's goal, or a group gift's target, minor units of the
    // wedding's currency, or NULL. The couple's planning number, never sent to a
    // guest, and a soft target: nothing caps what a group gift may raise.
    // Always NULL on a product.
    targetMinor: integer("target_minor"),
    category: text("category"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    // Every list read is `WHERE wedding_id = ? ORDER BY sort_order` — one
    // composite serves filter + order in a single b-tree walk. The trailing `id`
    // is the tie-break the ORDER BY actually uses, so the read is covered and
    // never falls back to a sort.
    index("registry_items_wedding_sort_idx").on(t.weddingId, t.sortOrder, t.id),
    // "Does an item of this wedding name this image?" The public gift-image
    // route asks it on every request that reaches the Worker, so a deleted
    // gift's picture stops serving by name, and removing an item asks it to
    // decide whether the R2 object is orphaned. Without it both walk every item
    // of the wedding.
    index("registry_items_wedding_image_idx").on(t.weddingId, t.imageKey),
    // Zero (or negative) wanted makes the remaining-quantity arithmetic in
    // registryService.claim nonsense — every claim is instantly "full". The
    // service refuses it first; this is the floor under a future writer.
    check("registry_items_quantity_wanted_ck", sql`quantity_wanted >= 1`),
    // `kind` is a drizzle enum, which is a TYPE-level claim only: nothing stops a
    // raw statement writing 'gift_card'. The CHECK makes it a storage-level one.
    check("registry_items_kind_ck", sql`kind in ('product','cash_fund')`),
  ],
);

// A household saying "we've got this". Honour system — no money moves here.
export const registryClaims = sqliteTable(
  "registry_claims",
  {
    id: text("id").primaryKey(),
    // Denormalised from the item so the gift log filters by wedding without a
    // join, and so a wedding delete cascades even if the item is already gone.
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    itemId: text("item_id")
      .notNull()
      .references(() => registryItems.id, { onDelete: "cascade" }),
    // The claiming HOUSEHOLD (from the guest session cookie), not an individual
    // guest — gifts come from households, and that is the unit the couple thanks.
    familyId: text("family_id")
      .notNull()
      .references(() => families.id, { onDelete: "cascade" }),
    quantity: integer("quantity").notNull().default(1),
    // `released` is a tombstone, not a delete: a guest who changes their mind
    // frees the quantity back up, and the row keeps the unique pair below stable
    // so they can re-claim later.
    status: text("status", { enum: ["reserved", "purchased", "released"] })
      .notNull()
      .default("reserved"),
    note: text("note"),
    // Who to thank, when that differs from the household name ("Auntie Ros").
    displayName: text("display_name"),
    thankedAt: integer("thanked_at", { mode: "timestamp" }),
    thankedBy: text("thanked_by"),
    // An owner or editor hid `note` from the gift log and its CSV. The text
    // stays, so the guest's own view and a data-subject request still read it.
    // Set together and cleared together; they record the hide in force, not a
    // history. A guest rewriting the note does not clear them.
    noteHiddenAt: integer("note_hidden_at", { mode: "timestamp" }),
    noteHiddenByOsnProfileId: text("note_hidden_by_osn_profile_id"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    // One claim row per (item, household) — re-claiming UPDATES rather than
    // stacking rows, which is what makes the quantity arithmetic in
    // registryService.claim tractable.
    uniqueIndex("registry_claims_item_family_uniq").on(t.itemId, t.familyId),
    index("registry_claims_wedding_created_idx").on(t.weddingId, t.createdAt),
    // The `ON DELETE cascade` from `families`: every household the retention
    // sweep or a purge deletes searches this table on `family_id`, which
    // without an index is a scan of every wedding's claims per household.
    index("registry_claims_family_idx").on(t.familyId),
    // The remaining-quantity subquery reads
    // `WHERE item_id = ? AND status <> 'released' AND family_id <> ?` and sums
    // `quantity`. Carrying all four columns makes it a covering index — the
    // hottest read on the write path never touches the table.
    index("registry_claims_item_status_idx").on(t.itemId, t.status, t.familyId, t.quantity),
    // `claimedByItem` reads `WHERE wedding_id = ? AND status <> 'released'`
    // GROUP BY item_id, summing quantity — covered end to end.
    index("registry_claims_wedding_item_status_idx").on(
      t.weddingId,
      t.itemId,
      t.status,
      t.quantity,
    ),
    // A claim of 0 would occupy the (item, household) unique pair while claiming
    // nothing; the upper bound is what stops one household reserving a whole
    // registry by typing a big number. Range mirrored in the service.
    check("registry_claims_quantity_ck", sql`quantity >= 1 and quantity <= 99`),
    // Storage-level guarantee behind the drizzle enum. `released` is load
    // bearing — the quantity arithmetic subtracts on exactly that string.
    check("registry_claims_status_ck", sql`status in ('reserved','purchased','released')`),
  ],
);

// Money. One row per Stripe Checkout Session.
export const registryContributions = sqliteTable(
  "registry_contributions",
  {
    id: text("id").primaryKey(),
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    // The cash fund this gift was given to; NULL for a gift to no fund.
    itemId: text("item_id").references(() => registryItems.id, { onDelete: "set null" }),
    // The fund's name as the guest saw it, written with the row. `item_id` is
    // SET NULL when the couple delete the fund, and a fund can be renamed, so
    // the gift log reads the name from here: the couple's record says what the
    // guest gave to, whatever happens to the listing afterwards. NULL for a
    // gift to no fund. The couple's own words, never the guest's.
    itemTitle: text("item_title"),
    familyId: text("family_id")
      .notNull()
      .references(() => families.id, { onDelete: "cascade" }),
    // `disputed` is a HOLD, not an ending: the guest's bank has pulled the money
    // back while it decides, and the couple should see that rather than a gift
    // that still reads as received. It resolves to `succeeded` (dispute won) or
    // `refunded` (lost) when Stripe closes the case.
    status: text("status", { enum: ["pending", "succeeded", "failed", "refunded", "disputed"] })
      .notNull()
      .default("pending"),
    // ── The money, both ways round ──────────────────────────────────────────
    // `amount_minor` + `currency` are AS GIVEN, snapshotted at charge time and
    // never re-read from `weddings.currency` (which an organiser can change).
    amountMinor: integer("amount_minor").notNull(),
    currency: text("currency").notNull(),
    // The primary-currency equivalent, for the smaller line the host sees under
    // the as-given figure, and the only column a total can be summed over. All
    // four are NULL when the gift was already in the primary currency — the
    // common case — and the UI then shows a single figure.
    //
    // NULL for every gift today. A gift is priced in the wedding's currency,
    // and money gifts are only taken while the couple's Stripe account settles
    // in that same currency, so no rate reaches the couple's side. A guest who
    // pays in their own currency through Stripe's Adaptive Pricing is
    // converted on Stripe's page, and the charge stays in the wedding's
    // currency. The columns are for a gift charged in another currency and
    // converted at settlement, which cire never creates; its rate would be
    // Stripe's balance-transaction `exchange_rate` (whose `amount` is gross,
    // before Stripe's fee), written ONCE. A gift log that re-values itself
    // whenever rates move is not a record of anything.
    primaryAmountMinor: integer("primary_amount_minor"),
    primaryCurrency: text("primary_currency"),
    // Stored as text, not a float: an exchange rate is a decimal we only ever
    // display and audit, and binary float would round it on the way in.
    fxRate: text("fx_rate"),
    fxRateAt: integer("fx_rate_at", { mode: "timestamp" }),
    // What Stripe sent back, in the charge's own currency — `currency`, since
    // Stripe's `amount_refunded` is in the charge's currency, the wedding's,
    // even when the guest paid in their own and is refunded in it.
    // NULL until a refund is seen. A
    // PARTIAL refund records the amount and leaves the status at `succeeded`,
    // because the couple did keep the rest; a full refund records the whole
    // amount and moves the status too, so the two columns never disagree about
    // how much of the gift survived.
    refundedAmountMinor: integer("refunded_amount_minor"),
    // The webhook idempotency anchor — the same role `provider_ref` plays for
    // entitlement grants. A replayed `checkout.session.completed` conflicts here
    // instead of writing a second gift.
    //
    // NULLABLE, because the row is written BEFORE Stripe is asked for a page
    // (migration 0058): a NULL here is an attempt that never got a session, which
    // the reuse lookup skips and the failure path closes. The UNIQUE is plain and
    // not partial on purpose — SQLite counts NULLs as distinct, so every real
    // session id is still claimed by exactly one row.
    stripeCheckoutSessionId: text("stripe_checkout_session_id").unique(),
    stripePaymentIntentId: text("stripe_payment_intent_id"),
    // The connected account the gift's Checkout session was created on, and
    // that account's type as the wedding's settings row stored it then (NULL
    // reads as `express`, as it does there). A gift event matches the gift by
    // THIS account, not by the account the wedding names now, so a refund,
    // dispute or late settle on an account the wedding no longer names still
    // reaches its gift. Written with the row from the guest gate's read; a
    // trigger (`registry_contributions_stripe_account_filled`) copies the
    // wedding's account onto a row inserted without one. NULL on a gift from
    // before the column that the back-fill could not place, which is matched
    // through the wedding's current account instead. Every writer copies the
    // type from `registry_settings.stripe_account_type`, whose triggers hold
    // it to `express`, `standard` or NULL, so no CHECK is repeated here.
    stripeAccountId: text("stripe_account_id"),
    stripeAccountType: text("stripe_account_type", { enum: ["express", "standard"] }),
    message: text("message"),
    displayName: text("display_name"),
    thankedAt: integer("thanked_at", { mode: "timestamp" }),
    thankedBy: text("thanked_by"),
    // Hides `message` from the gift log and its CSV; the same contract as the
    // pair on `registry_claims`.
    noteHiddenAt: integer("note_hidden_at", { mode: "timestamp" }),
    noteHiddenByOsnProfileId: text("note_hidden_by_osn_profile_id"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    index("registry_contributions_wedding_created_idx").on(t.weddingId, t.createdAt),
    index("registry_contributions_item_idx").on(t.itemId),
    // The `ON DELETE cascade` from `families`, as on `registry_claims`.
    index("registry_contributions_family_idx").on(t.familyId),
    // A refund event names a payment intent and nothing else — no session id,
    // and no metadata worth trusting — so this is the column the refund path
    // reads by. Without the index that read scans every gift on the platform.
    index("registry_contributions_payment_intent_idx").on(t.stripePaymentIntentId),
    // "Is any gift on this account still pending?" The hand-back of a retired
    // Standard account asks it; that reader lands with
    // englishstreetventures/osn#1950.
    index("registry_contributions_account_status_idx").on(t.stripeAccountId, t.status),
    // `currency` is three characters long, and so is `primary_currency` when it
    // is set. Length only: the letters and their case are not checked.
    check("registry_contributions_currency_ck", sql`length(currency) = 3`),
    check(
      "registry_contributions_primary_currency_ck",
      sql`primary_currency is null or length(primary_currency) = 3`,
    ),
  ],
);

export const guestEvents = sqliteTable(
  "guest_events",
  {
    guestId: text("guest_id")
      .notNull()
      .references(() => guests.id, { onDelete: "cascade" }),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.guestId, t.eventId] }),
    index("guest_events_event_id_idx").on(t.eventId),
  ],
);

export const rsvps = sqliteTable(
  "rsvps",
  {
    id: text("id").primaryKey(),
    guestId: text("guest_id")
      .notNull()
      .references(() => guests.id, { onDelete: "cascade" }),
    // Cascades since migration 0052: an event delete takes its RSVPs with it,
    // matching guest_events — the import's explicit child deletes remain as
    // belt-and-braces, but the wedding→events cascade no longer trips NO ACTION.
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    status: text("status", {
      enum: ["attending", "declined", "maybe"],
    }).notNull(),
    // Free text: what the guest typed under "Other". Everything nameable is a
    // key in `dietary_presets` instead.
    //
    // Some rows carry whole prose here with no presets at all, and nothing
    // back-fills them — guessing that "veggie, no nuts pls" means two specific
    // keys is the unreliable inference the picker exists to remove. That is why
    // the picker reveals its text box for a non-empty `dietary` as well as for a
    // selected `other`: it is what makes such a row open intact.
    dietary: text("dietary").notNull().default(""),
    // The guest's picks from the closed vocabulary in `@cire/dietary`, as a
    // canonically-ordered comma-separated key list (`"vegetarian,nuts"`).
    //
    // Not JSON: every key is `[a-z_]+` from a fixed set, so nothing here can
    // ever need escaping, the parse cannot throw, and the column stays legible
    // in the D1 console. (`weddings.gift_summary_json` is JSON because it holds
    // a nested object. A flat set of enum keys does not need it.)
    //
    // **Special-category, exactly like `dietary`** — `halal` and `kosher` reveal
    // religious belief, `nuts` and `shellfish` reveal health. It sits inside the
    // same Art. 9(2)(a) consent gate below, is cleared by the same erasure
    // sweep, and is on the same log-redaction deny-list. A preset is not the
    // safe half of this pair.
    dietaryPresets: text("dietary_presets").notNull().default(""),
    // Explicit Art. 9(2)(a) consent record for the special-category `dietary`
    // free-text (see [[wiki/compliance/dpia/cire-guest-data]] §4). Captured
    // here, 1:1 with the RSVP, because consent authorises exactly this row's
    // dietary data and the `(guest_id, event_id)` upsert already keys it — a
    // separate table would duplicate that key and add a join for no gain. Both
    // columns are null unless the guest ticked the opt-in for non-empty dietary
    // text; `dietary_consent_at` is when they consented, `dietary_consent_version`
    // pins which privacy-notice/copy version they agreed to.
    dietaryConsentAt: integer("dietary_consent_at", { mode: "timestamp" }),
    dietaryConsentVersion: text("dietary_consent_version"),
    // WHO recorded this reply AND on whose consent authority the dietary
    // free-text is held (migration 0037; see [[wiki/compliance/dpia/cire-guest-data]]
    // §4, the organiser-attested variant). `'guest'` — the guest RSVP'd
    // themselves and gave their own Art. 9(2)(a) consent. `'organiser_attested'`
    // — an organiser recorded a phone/paper RSVP on the guest's behalf and
    // *attests* the guest consented to storing dietary requirements.
    // `'inviter_attested'` (migration 0066) — the reply is about a plus-one and
    // the household that brought them recorded it. A plus-one never holds the
    // household's code or sees the invite and its privacy notice, so the
    // household attests for them; see the DPIA's inviter-attested variant.
    // Plain text with no CHECK constraint, so a new value needs no DDL. One
    // column carries both facts because the writer and the consent-attester are
    // the same principal, with one exception: an organiser's status-only
    // recording keeps the stored source (`'guest'` or `'inviter_attested'`)
    // while the row holds a dietary answer or its consent record. The column
    // then names the dietary data's basis, not who wrote the status. An
    // organiser's dietary answer for a plus-one is `'organiser_attested'`,
    // stamped with the organiser's plus-one attestation version. Legacy rows
    // back-fill to `'guest'` (the form was the only
    // writer pre-0037). The dashboard reads this to badge organiser-entered
    // answers distinctly and show they overwrite a prior guest reply.
    consentSource: text("consent_source", {
      enum: ["guest", "organiser_attested", "inviter_attested"],
    })
      .notNull()
      .default("guest"),
    // The household member whose session wrote this row last (migration 0075).
    // Null for a row an organiser recorded and for rows written before the
    // member step. SET NULL, not cascade: removing one member must not delete
    // the replies they sent for others.
    submittedByGuestId: text("submitted_by_guest_id").references((): AnySQLiteColumn => guests.id, {
      onDelete: "set null",
    }),
    // True when that write also carried a musubi sign-in matching the member's
    // account link — "signed in as", against "picked from a list".
    submittedViaLink: integer("submitted_via_link", { mode: "boolean" }).notNull().default(false),
    // The organiser (OSN profile id) whose write is this row's latest — a full
    // phone/paper reply or a status-only save (migration 0080). Null when a
    // household wrote it last, and on rows written before the column. Opaque
    // cross-database id, like `weddings.updated_by_osn_profile_id`: no foreign
    // key, and no read endpoint returns it.
    recordedByOsnProfileId: text("recorded_by_osn_profile_id"),
    // The organiser whose attestation the stored dietary consent record is
    // (migration 0080). Set with `dietary_consent_at` on an organiser's dietary
    // answer; null whenever the record is a guest's or household's, or there is
    // no record. A status-only save keeps it, as it keeps the record.
    dietaryAttestedByOsnProfileId: text("dietary_attested_by_osn_profile_id"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    uniqueIndex("rsvps_guest_event_uniq").on(t.guestId, t.eventId),
    // The unique above leads on guest_id, so per-event deletes (import event
    // removal) and the event cascade need their own probe (migration 0052).
    index("rsvps_event_id_idx").on(t.eventId),
    // The probe the SET NULL runs on every guest delete. Partial, for the
    // reason `guests_plus_one_of_uniq` is: most rows are NULL here.
    index("rsvps_submitted_by_idx")
      .on(t.submittedByGuestId)
      .where(sql`submitted_by_guest_id IS NOT NULL`),
  ],
);

/**
 * What a household's RSVP change was. `reply_new` — the pair had no reply;
 * `reply_edited` — its status, dietary text or dietary picks changed. The
 * `plus_one_*` kinds are written by the writes that name, rename or remove a
 * plus-one, with no event. These are the only kinds the overview card, the
 * "New" badges and the daily digest read.
 */
export const RSVP_CHANGE_KINDS = [
  "reply_new",
  "reply_edited",
  "plus_one_added",
  "plus_one_renamed",
  "plus_one_removed",
] as const;

export type RsvpChangeKind = (typeof RSVP_CHANGE_KINDS)[number];

/**
 * What an organiser's logged write was. `host_status_set` — a status-only save
 * (`PUT …/guests/:guestId/rsvps/:eventId` with no dietary field) set a reply's
 * status. A record of who wrote, kept apart from what organisers are told: no
 * reader of the household's changes reads these kinds. An organiser's full
 * reply, dietary answer included, is not logged.
 */
export const RSVP_HOST_CHANGE_KINDS = ["host_status_set"] as const;

export type RsvpHostChangeKind = (typeof RSVP_HOST_CHANGE_KINDS)[number];

// The RSVP change log (migration 0068): one row per household change, read by
// the organiser portal's unseen-changes feed and by the daily digest email,
// and one row per organiser status-only save, naming that organiser
// (migration 0084), which those readers leave out.
//
// `seq` is the cursor both readers keep (`host_rsvp_notices`). It is an
// AUTOINCREMENT rowid, so a number is never handed out twice even after the
// newest rows are cascaded away — a reused seq would sit at or below someone's
// cursor and count as already seen. Commit order is seq order, which a
// timestamp cursor cannot promise.
//
// Holds ids, the kind and the time — never a name and never dietary data.
// `guest_id` and `event_id` are deliberately not foreign keys: a removed
// guest's change stays under their household until the row ages out, and
// `plus_one_removed` names a guest row that is gone by design. Rows go after
// 90 days (the daily cron) or with their household or wedding (cascade), so the
// 1-year guest-data sweep reaches them.
export const rsvpChanges = sqliteTable(
  "rsvp_changes",
  {
    seq: integer("seq").primaryKey({ autoIncrement: true }),
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    familyId: text("family_id")
      .notNull()
      .references(() => families.id, { onDelete: "cascade" }),
    // The guest the change concerns. For a plus-one change, the guest who
    // brought them.
    guestId: text("guest_id").notNull(),
    // NULL for the plus-one kinds, which concern no single event.
    eventId: text("event_id"),
    kind: text("kind", { enum: [...RSVP_CHANGE_KINDS, ...RSVP_HOST_CHANGE_KINDS] }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    // The household member who made the change (migration 0075); null when
    // none was chosen. An id only, with no foreign key, like `guest_id`.
    actorGuestId: text("actor_guest_id"),
    // The organiser (OSN profile id) whose write the row records (migration
    // 0084); null on every household row, and only there, so `IS NULL` is what
    // tells a household's change from an organiser's. An organiser's erasure
    // request sets it to '' rather than null for that reason. Opaque
    // cross-database id, like `rsvps.recorded_by_osn_profile_id`: no foreign
    // key, and no read endpoint returns it.
    actorOsnProfileId: text("actor_osn_profile_id"),
  },
  (t) => [
    // Every index entry ends in the rowid, so `wedding_id = ? AND
    // actor_osn_profile_id IS NULL AND seq > ?` is a range on this one in
    // either direction — the feed's reads, over the household's rows only —
    // and its prefix is the wedding cascade probe (migration 0084).
    index("rsvp_changes_wedding_actor_idx").on(t.weddingId, t.actorOsnProfileId),
    // The 90-day purge, over every row.
    index("rsvp_changes_created_at_idx").on(t.createdAt),
    // The digest's look-back, over the household's rows only (migration 0084).
    index("rsvp_changes_household_created_at_idx")
      .on(t.createdAt)
      .where(sql`actor_osn_profile_id IS NULL`),
    // The families cascade probe.
    index("rsvp_changes_family_idx").on(t.familyId),
  ],
);

// Per organiser, per wedding: how far through the change log they have read,
// and their digest email setting (migration 0068). No row reads as "nothing
// seen, digest on".
//
// `osn_profile_id` is an opaque cross-database reference, like
// `wedding_hosts.osn_profile_id` — not a foreign key. The row goes when the
// host is removed from the wedding, and with the wedding.
export const hostRsvpNotices = sqliteTable(
  "host_rsvp_notices",
  {
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    osnProfileId: text("osn_profile_id").notNull(),
    // Highest `rsvp_changes.seq` this organiser has seen in the RSVP table.
    seenSeq: integer("seen_seq").notNull().default(0),
    // Highest `rsvp_changes.seq` included in a digest sent to them.
    digestSeq: integer("digest_seq").notNull().default(0),
    digestEnabled: integer("digest_enabled", { mode: "boolean" }).notNull().default(true),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.weddingId, t.osnProfileId] })],
);

/**
 * The owner-notice email budget: how many notice emails one key has caused on
 * one UTC day. A key is `wedding:<id>` or `actor:<osn profile id>`. Shared by
 * every Worker isolate, which an in-memory limiter is not. Rows older than the
 * current day are deleted by the next notice.
 */
export const ownerNoticeBudget = sqliteTable(
  "owner_notice_budget",
  {
    key: text("key").notNull(),
    // `YYYY-MM-DD`, UTC.
    day: text("day").notNull(),
    sent: integer("sent").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.day] })],
);

/**
 * The realtime subscribe budget: how many WebSocket subscribes one organiser
 * was admitted past the daily ceiling on one UTC day. Every admitted subscribe
 * is a Durable Object request from an allowance the whole Cloudflare account
 * shares, and an in-memory counter counts per isolate, so the ceiling lives
 * here where every isolate reads the same count. Rows older than the current
 * day are deleted by the next subscribe and by the daily cron. `day` leads the
 * primary key, so that delete reads only the rows it removes.
 */
export const realtimeSubscribeBudget = sqliteTable(
  "realtime_subscribe_budget",
  {
    osnProfileId: text("osn_profile_id").notNull(),
    // `YYYY-MM-DD`, UTC.
    day: text("day").notNull(),
    subscribes: integer("subscribes").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.day, t.osnProfileId] })],
);

export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    familyId: text("family_id")
      .notNull()
      .references(() => families.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    // Which household member this browser says it is (migration 0075). Null
    // until chosen, and again after "Not you?". Never a plus-one.
    memberGuestId: text("member_guest_id").references((): AnySQLiteColumn => guests.id, {
      onDelete: "set null",
    }),
  },
  // Mirrors organiser_sessions (migration 0053): family_id serves the four
  // revoke-by-family delete sites + the families cascade; expires_at serves
  // the nightly sweep. Both were full scans before.
  (t) => [
    index("sessions_family_idx").on(t.familyId),
    index("sessions_expires_idx").on(t.expiresAt),
    // The SET NULL probe on guest delete; partial, as on `rsvps`.
    index("sessions_member_idx")
      .on(t.memberGuestId)
      .where(sql`member_guest_id IS NOT NULL`),
  ],
);

// Organiser sessions, minted by the OSN OIDC login flow (migration 0047).
//
// Identity moved to `musubi.social`, so the WebAuthn RP ID is `musubi.social`
// and no cireweddings origin can run a passkey ceremony any more. Organisers
// sign in by redirect through the OSN authorize endpoint and come back with an
// ID token; cire mints this row and sets its own host-scoped cookie. Same
// hashed-opaque-token shape as the guest `sessions` table above.
//
// `osnProfileId` is the real `usr_*` id from the first-party-only
// `osn_profile_id` claim — NOT the OIDC pairwise `sub`, because every
// authorisation row cire holds (`wedding_hosts.osn_profile_id`) and all three
// ARC bridges key on profile ids.
// `osnSub` keeps the pairwise subject for audit and connection-revocation
// matching. Like the other OSN references it is an opaque cross-database id,
// deliberately not a foreign key.
//
// The four profile columns start as the ID token's claims so the portal chrome
// has a name to render. `profileCheckedAt` is when they were last taken from
// OSN — sign-in, or `organiserSessionService.refreshProfile`, which asks again
// once they are five minutes old; NULL reads as never. See
// `[[wiki/cire/cire-auth]]`.
export const organiserSessions = sqliteTable(
  "organiser_sessions",
  {
    id: text("id").primaryKey(), // oss_<uuid>
    token: text("token").notNull().unique(),
    osnProfileId: text("osn_profile_id").notNull(),
    osnSub: text("osn_sub").notNull(),
    email: text("email"),
    handle: text("handle"),
    displayName: text("display_name"),
    avatarUrl: text("avatar_url"),
    profileCheckedAt: integer("profile_checked_at", { mode: "timestamp" }),
    expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    index("organiser_sessions_profile_idx").on(t.osnProfileId),
    index("organiser_sessions_expires_idx").on(t.expiresAt),
  ],
);

// Optional link between an individual invitee (a `guests` row) and a real
// OSN/Pulse account. Opt-in and additive: the family claim-code session stays
// the primary guest credential; this row just attaches an OSN identity so the
// invitee can surface the invitation inside Pulse and (with their household)
// see other family members' RSVPs.
//
// `osn_account_id` is the OSN *account* principal (resolved server-to-server
// over ARC from the access token's profile id — see
// `[[wiki/cire/cire-auth]]`). Account-level (not profile-level) so any of a
// user's OSN profiles can see the invitation. Like `wedding_hosts.osn_profile_id`
// it is an opaque cross-database reference, deliberately NOT a foreign key:
// cire's D1 and osn's D1 are separate databases. `osn_profile_id` records which
// profile performed the link (audit only).
export const guestAccountLinks = sqliteTable(
  "guest_account_links",
  {
    id: text("id").primaryKey(), // gal_<uuid>
    guestId: text("guest_id")
      .notNull()
      .references(() => guests.id, { onDelete: "cascade" }),
    // Denormalised household + tenant scope so reverse lookups ("which families
    // has this account linked", organiser audit) stay single-table. Both cascade
    // with their parents; the FK on guest_id already covers row lifetime.
    familyId: text("family_id")
      .notNull()
      .references(() => families.id, { onDelete: "cascade" }),
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    osnAccountId: text("osn_account_id").notNull(),
    osnProfileId: text("osn_profile_id").notNull(),
    linkedAt: integer("linked_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    // One link per invitee.
    uniqueIndex("guest_account_links_guest_uniq").on(t.guestId),
    // An OSN account can't claim two seats in the same household. Spanning
    // different families/weddings IS allowed (one person, many invitations).
    uniqueIndex("guest_account_links_family_account_uniq").on(t.familyId, t.osnAccountId),
    // Reverse lookup: account → all linked invitees (Pulse feed integration).
    index("guest_account_links_account_idx").on(t.osnAccountId),
    // List all links for a household (guest-facing status endpoint).
    index("guest_account_links_family_idx").on(t.familyId),
    // The `ON DELETE cascade` from `weddings`: a purge searches this table on
    // `wedding_id`, which without an index is a scan of every wedding's links.
    index("guest_account_links_wedding_idx").on(t.weddingId),
    // A guest's links are found by account id OR profile id (the guest
    // removal, its preview, the account erasure). SQLite uses an index for an
    // OR only when each side has one, so without this the account's index goes
    // unused too and each lookup reads every link.
    index("guest_account_links_profile_idx").on(t.osnProfileId),
  ],
);

// Per-wedding presentation overrides for the guest invite ("invite builder").
// Strictly additive + presentational: the event/guest source of truth stays in
// the CSV-imported `events`/`families`/`guests` tables — this row only lets an
// organiser swap a few images and rewrite a few copy blocks on top of the
// existing animated invite. One row per wedding (PK = weddingId enforces 1:1);
// a missing row (or a null column) means "use the built-in default", so the
// invite renders unchanged until an organiser customises it.
//
// Image columns store **R2 object keys** (not URLs) — bytes live in the
// `cire-assets` bucket and are served through the API, mirroring how `imports`
// stores `eventsR2Key`/`guestsR2Key`. The fixed slot set (hero, story) is a
// closed union in `cire/api/src/schemas/invite.ts`.
export const weddingInviteCustomisations = sqliteTable("wedding_invite_customisations", {
  weddingId: text("wedding_id")
    .primaryKey()
    .references(() => weddings.id, { onDelete: "cascade" }),
  heroTitle: text("hero_title"),
  heroSubtitle: text("hero_subtitle"),
  storyEyebrow: text("story_eyebrow"),
  storyHeading: text("story_heading"),
  storyBody: text("story_body"),
  // Events ("details") section header copy (migration 0028) — the eyebrow +
  // heading above the guest's event cards, previously hardcoded to
  // "Celebrate With Us" / "Your Events" while the hero/story copy was editable.
  detailsEyebrow: text("details_eyebrow"),
  detailsHeading: text("details_heading"),
  // Post-claim welcome greeting (migration 0028) — the line under the family /
  // guest name, previously hardcoded to "We are delighted to invite you to
  // celebrate with us." NULL ⇒ the built-in default copy.
  welcomeMessage: text("welcome_message"),
  // Closing note in the invite's footer (migration 0049) — a free-text line the
  // couple signs off with ("Looking forward to celebrating with you", "No boxed
  // gifts please"). Unlike the welcome greeting there is NO built-in default:
  // NULL / whitespace-only ⇒ the footer note simply doesn't render, exactly like
  // the hero / Our-Story / dress-code segments. So an existing wedding that
  // never sets it keeps today's footer (couple's title + legal links).
  footerMessage: text("footer_message"),
  heroImageKey: text("hero_image_key"),
  storyImageKey: text("story_image_key"),
  // The footer's optional image (migration 0050) — a small centred monogram /
  // motif / signature above the closing note. Same R2-object-key storage and
  // same crop JSON shape as the other slots; NULL ⇒ nothing renders, which is
  // what every pre-0050 wedding reads as.
  footerImageKey: text("footer_image_key"),
  // JSON-encoded normalised crop rectangle `{x,y,w,h}` in SOURCE FRACTIONS (0..1)
  // the organiser chose for the hero / story image (migration 0021). NULL ⇒ the
  // default centre `object-cover` crop, so an un-cropped image renders exactly as
  // before. One rectangle captures both pan and zoom. Validated server-side on
  // write (`cire/api/src/schemas/invite.ts`) and applied in CSS on the guest
  // site (the stored bytes are untouched). Saving a crop bumps `updatedAt` so the
  // no-store invite JSON the guest reads carries the new rectangle immediately.
  heroImageCrop: text("hero_image_crop"),
  storyImageCrop: text("story_image_crop"),
  footerImageCrop: text("footer_image_crop"),
  // Phone-specific hero crop (migration 0046). The hero renders full-bleed at
  // wildly different viewport aspects, so it gets a SECOND rectangle (same JSON
  // shape) that the guest site applies below its desktop breakpoint. NULL ⇒
  // narrow viewports fall back to `hero_image_crop` (today's behaviour).
  // Hero-only: the story/event images render at one aspect.
  heroImageCropMobile: text("hero_image_crop_mobile"),
  // Fine-grained hero display sliders (organiser choice; migration 0018 replaced
  // the coarse 0017 enums). All three default to the values that reproduce
  // TODAY's look, so an un-customised wedding renders exactly as before, and the
  // server clamps each to its range in `cire/api/src/schemas/invite.ts` before it
  // is persisted.
  //   `hero_blur` (0–40) — the server-side Gaussian blur radius applied to the
  //     hero backdrop. 28 (default) = the soft `hero-bg` look; 0 = the sharp
  //     full-bleed photo. This is the per-wedding override of the former fixed
  //     `VARIANT_BLUR["hero-bg"]` constant, so changing it must bust the served
  //     image cache (the save bumps `updatedAt`, which keys the transform cache).
  //   `hero_title_backdrop_opacity` (0–100) — opacity (÷100) of the dark
  //     legibility panel behind the hero title text. 0 (default) = no panel.
  //   `hero_title_backdrop_blur` (0–20) — frosted-glass `backdrop-filter` blur in
  //     px behind the title. 0 (default) = no frost.
  heroBlur: integer("hero_blur").notNull().default(28),
  heroTitleBackdropOpacity: integer("hero_title_backdrop_opacity").notNull().default(0),
  heroTitleBackdropBlur: integer("hero_title_backdrop_blur").notNull().default(0),
  // Global typography. A closed enum validated in
  // `cire/api/src/schemas/invite.ts` (never a free-text font URL — that's a perf
  // + CSS-injection risk on the static guest site). NULL ⇒ the built-in token.
  themeHeadingFont: text("theme_heading_font"),
  themeBodyFont: text("theme_body_font"),
  // Global typography OPTIONS (migration 0048) — heading size/weight/style +
  // body weight/style. Closed enum keys from `@cire/theme`
  // (`HEADING_SIZE_CHOICES` / `FONT_WEIGHT_CHOICES` / `FONT_STYLE_CHOICES`),
  // validated in `cire/api/src/schemas/invite.ts`; the key resolves to a fixed
  // CSS value in `@cire/theme`, never free text. NULL ⇒ the design pack's
  // built-in look.
  themeHeadingSize: text("theme_heading_size"),
  themeHeadingWeight: text("theme_heading_weight"),
  themeHeadingStyle: text("theme_heading_style"),
  themeBodyWeight: text("theme_body_weight"),
  themeBodyStyle: text("theme_body_style"),
  // The invite COLOUR SCHEME (migration 0044) — five seeds, named by their role
  // on the invite, from which every other colour is derived by `derivePalette`
  // in `@cire/theme`. This replaced the eight per-section accent/surface columns
  // from 0014 + 0027: eight free colours asked the organiser to hand-build
  // cohesion, and still only reached five of the guest site's design tokens.
  //
  // Each seed is validated against the same strict CSS-colour allow-list the
  // dress-code palette uses before it can reach an inline `style`. All nullable
  // ⇒ fall back to that role's value in the `evergreen` preset (today's look),
  // so an un-themed invite renders exactly as it always has.
  //
  // `palette_preset` records WHICH curated scheme the organiser started from, so
  // the builder can show it selected and offer a clean reset. It is a bounded
  // key (`PALETTE_PRESETS`), never free text, and is presentation only — the
  // five seed columns are the source of truth for what renders.
  palettePreset: text("palette_preset"),
  paletteGround: text("palette_ground"),
  paletteCard: text("palette_card"),
  paletteInk: text("palette_ink"),
  paletteGilt: text("palette_gilt"),
  paletteBloom: text("palette_bloom"),
  // Per-section TONE — which derived surface a section sits on
  // (`ground` | `card` | `raised`; NULL ⇒ `ground`). This is what carries
  // section identity now that colour is global: alternating surfaces down the
  // page is what made sections read as distinct, not eight free colours.
  heroTone: text("hero_tone"),
  storyTone: text("story_tone"),
  detailsTone: text("details_tone"),
  welcomeTone: text("welcome_tone"),
  // Gift-registry section copy + tone (migration 0057). Same nullable-means-
  // built-in-default contract as the details/story headers above, so every
  // pre-0057 wedding renders exactly as it does today. The section itself only
  // appears when the wedding is on Gold or above AND has published a registry —
  // this is presentation, never the gate.
  registryEyebrow: text("registry_eyebrow"),
  registryHeading: text("registry_heading"),
  registryBody: text("registry_body"),
  registryTone: text("registry_tone"),
  // Per-section visibility switches (migration 0063), one per section in
  // `VISIBILITY_SECTIONS` (`@cire/theme`). A section renders on the guest invite
  // only when its switch is on AND it has content — switched on but empty still
  // renders nothing. Switching off never touches the content, so switching back
  // on restores the section as it was. Default on: a section appears as soon as
  // it has content, and a switch reads off only because an organiser switched
  // it off; migration 0065 makes that hold for rows older than the switches.
  heroVisible: integer("hero_visible", { mode: "boolean" }).notNull().default(true),
  storyVisible: integer("story_visible", { mode: "boolean" }).notNull().default(true),
  footerVisible: integer("footer_visible", { mode: "boolean" }).notNull().default(true),
  // The FAQ section's switch (migration 0064), same contract as the three above.
  // Its content is the `wedding_faqs` rows, not columns on this row. 0064 set no
  // backfill: no wedding had entries then, so on reads as "switched on, empty".
  faqVisible: integer("faq_visible", { mode: "boolean" }).notNull().default(true),
  // Optional host override for the FIRST line of the message an organiser copies
  // to send a family their invite (migration 0023). NULL ⇒ the built-in default
  // prose. The copied message is always the same 3-line shape — this line, then
  // the guest-site URL, then "Your invitation code: <code>" — so an override
  // only swaps the prose, never the link or code. It is COPIED TO A CLIPBOARD
  // as plain text (never rendered as HTML), so no escaping is needed; the API
  // only trims it, collapses empty/whitespace to NULL, and bounds its length
  // on write.
  inviteMessage: text("invite_message"),
  // Which design pack the invite renders as (invite design selector, 0045).
  // Always a concrete id; unknown values fall back to 'classic' on read.
  designId: text("design_id").notNull().default("classic"),
  // Which envelope the guest opens before the invite, an id from the
  // `@cire/envelope` catalog. NULL is none, every wedding's default. The API
  // serves guests NULL for an id not in the catalog, and for a premium one when
  // the wedding no longer has premium templates.
  envelopeId: text("envelope_id"),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  // The guest IMAGE cache version (migration 0029) — bumped ONLY by image
  // upload/remove/crop and a hero-blur change, never by copy/theme-colour
  // saves, so those stay image-cache-neutral. NULL (a row that has
  // only ever seen copy saves) coalesces to `updated_at` at read time.
  imagesUpdatedAt: integer("images_updated_at", { mode: "timestamp" }),
});

// The invite's FAQ section (migration 0064): questions the couple answers for
// their guests — parking, dress code detail, children, timing. Shown under the
// events once a household has entered its code, so the entries ride the claim
// response, never the public invite read. Organiser-written free text: the
// guest site renders it as text, never as HTML.
//
// Same `sort_order` convention and id style as `registry_items`. The count per
// wedding is capped in the API (`FAQ_LIMITS` in cire/api/src/schemas/invite-faq.ts),
// inside the INSERT itself, so the cap holds under concurrent writes.
export const weddingFaqs = sqliteTable(
  "wedding_faqs",
  {
    id: text("id").primaryKey(),
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    question: text("question").notNull(),
    answer: text("answer").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    // Every read is `WHERE wedding_id = ? ORDER BY sort_order, id`: one
    // composite serves the filter and the order, so the list read never sorts.
    index("wedding_faqs_wedding_sort_idx").on(t.weddingId, t.sortOrder, t.id),
  ],
);

// Tracks every spreadsheet upload through the organiser portal so we can
// preview, apply, and (later) revert a batch import. The surrounding flow is
// tracked as an open issue in `englishstreetventures/osn` (`label:product:cire`).
export const imports = sqliteTable(
  "imports",
  {
    id: text("id").primaryKey(),
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    // uploaded_at / applied_at / reverted_at are DELIBERATELY plain integers
    // holding MILLISECOND epochs (`Date.now()`), not `mode: "timestamp"`
    // (seconds → Date) like the rest of the schema: the ms number IS the HTTP
    // contract — the change-list keyset cursor (`?cursor=<ms>`), the response
    // fields, and the head-revision Math.max all consume it as a number.
    uploadedAt: integer("uploaded_at").notNull(),
    format: text("format", { enum: ["csv", "tsv"] }).notNull(),
    eventsR2Key: text("events_r2_key").notNull(),
    guestsR2Key: text("guests_r2_key").notNull(),
    // JSON: counts of families/guests/events + change diff summary.
    summary: text("summary").notNull(),
    status: text("status", {
      enum: ["preview", "applied", "reverted"],
    }).notNull(),
    appliedAt: integer("applied_at"),
    revertedAt: integer("reverted_at"),
    // Change-history kind (guest+event editor E3, [[guest-event-editor]] §4).
    // `'import'` = a spreadsheet upload (the only writer today); `'editor'` = an
    // in-app editor save (E5/E6). DEFAULT 'import' back-fills legacy rows.
    kind: text("kind", { enum: ["import", "editor"] })
      .notNull()
      .default("import"),
    // Before-image snapshot keys (E3): the R2 keys of the wedding's current-state
    // CSVs captured at apply time, BEFORE this change mutated anything. NULLABLE
    // — legacy rows predate the before-image, so revert falls back to the old
    // "re-apply the previous import's sheets" heuristic for them.
    beforeEventsR2Key: text("before_events_r2_key"),
    beforeGuestsR2Key: text("before_guests_r2_key"),
  },
  (t) => [
    // Import-list pagination is `WHERE wedding_id = ? [AND uploaded_at <
    // cursor] ORDER BY uploaded_at DESC`. This composite covers the scope +
    // cursor/order in one b-tree (and also serves revert.ts's
    // `wedding_id = ? AND status = 'applied' ORDER BY uploaded_at DESC` with
    // status as a residual filter). The old single-column wedding index and the
    // `(status, uploaded_at)` index are dropped: nothing filters by status
    // alone, so the latter served no remaining query.
    index("imports_wedding_uploaded_at_idx").on(t.weddingId, t.uploadedAt),
  ],
);

// ── Upgrade purchases (migration 0061, tiers from 0073) ─────────────────────
// Self-serve purchase of a plan tier — `gold` or `crimson`. The money side of
// `weddings.tier`, which cannot hold it: the tier is one value per wedding, so
// a second purchase would leave no record that money changed hands.
//
// MERCHANT: cire, unlike every other payment in this product. Gift
// contributions are DIRECT charges on the couple's own connected account (they
// are the merchant of record, and cire never holds gift funds). An upgrade is
// the opposite — a platform Checkout — which is why it has its own Stripe
// endpoint, its own signing secret, and this table rather than a reuse of
// `registry_contributions`.
export const weddingUpgradePurchases = sqliteTable(
  "wedding_upgrade_purchases",
  {
    id: text("id").primaryKey(), // upg_<ulid>, sent to Stripe as client_reference_id
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    // The product bought. `gold` and `crimson` are the tiers sold today; the
    // legacy entitlement keys are rows written before 0073, which settle maps
    // to the tier that replaced them. The SQL column keeps its name, so those
    // rows need no rewrite.
    entitlement: text("entitlement", {
      enum: [
        "gold",
        "crimson",
        "premium_templates",
        "vendors",
        "ai",
        "capacity_500",
        "capacity_1000",
        "registry",
      ],
    }).notNull(),
    // The tier the wedding held when the purchase started, which is what tells
    // a Crimson bought outright from one bought as an upgrade from Gold. NULL on
    // every row written before 0073.
    fromTier: text("from_tier", { enum: ["ivory", "gold"] }),
    // `refunded` is a paid purchase a person took back: an operator with
    // `grant-tier.ts --lower`, or a refund made by hand before cire's own. A
    // redelivered payment for it grants nothing.
    // `refunding` is a paid checkout cire could not grant and has decided to
    // refund, before Stripe has accepted the refund; `auto_refunded` is one
    // Stripe accepted (`refund_id`); `refund_failed` is one whose refund then
    // failed at the bank, so the money is back in cire's balance and a person
    // has to return it. None of the three ever grants.
    // `mismatch` was written by an earlier release for a payment of another
    // amount than the Price. Nothing writes it now; settle treats it as open,
    // so a resend of its own session's payment grants.
    status: text("status", {
      enum: [
        "pending",
        "succeeded",
        "failed",
        "expired",
        "refunded",
        "mismatch",
        "refunding",
        "auto_refunded",
        "refund_failed",
      ],
    })
      .notNull()
      .default("pending"),
    // UNIQUE, and NULL until Stripe returns a session. The idempotency anchor
    // for the webhook: Stripe delivers at least once and retries until it gets
    // a 2xx, so a duplicate delivery is the ordinary case, not the edge.
    checkoutSessionId: text("checkout_session_id").unique(),
    paymentIntentId: text("payment_intent_id"),
    // The Stripe Price the purchase opened at, and what that Price charges,
    // read from Stripe when the row is written. The session this row holds
    // sold exactly this Price, so settle holds nothing to the amount. NULL on
    // every row written before 0073.
    priceId: text("price_id"),
    priceAmountMinor: integer("price_amount_minor"),
    priceCurrency: text("price_currency"),
    // What Stripe ACTUALLY charged, recorded at settle — never what was asked
    // for. Null while pending.
    amountMinor: integer("amount_minor"),
    currency: text("currency"),
    // The Stripe refund (`re_…`) cire made for a payment it could not grant.
    // NULL until Stripe accepts it, and on every refund a person made.
    refundId: text("refund_id"),
    // Who pressed buy. A webhook has no actor of its own, so the tier grant
    // records this purchase (`weddings.tier_granted_by = 'stripe:<id>'`) and
    // the buyer is read from here.
    createdByOsnProfileId: text("created_by_osn_profile_id").notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    index("wedding_upgrade_purchases_wedding_entitlement_idx").on(t.weddingId, t.entitlement),
    index("wedding_upgrade_purchases_payment_intent_idx").on(t.paymentIntentId),
    // The daily reconciliation's read: `refunding` and stale `pending` rows,
    // least recently moved first. Without it that read scans the table.
    index("wedding_upgrade_purchases_status_updated_idx").on(t.status, t.updatedAt),
    // At most ONE attempt in flight per wedding, whatever it buys: a wedding
    // can only be moving to one tier at a time, and a Gold page left open
    // beside a Crimson one could charge for both. The service resolves an
    // existing pending row before it ever reaches an insert — this is the
    // backstop behind that, for the race the lookup cannot close, not the
    // control flow. A violation surfaces as a 409, which is why the insert goes
    // through `Effect.tryPromise` rather than `dbQuery` (whose throws are
    // defects, i.e. 500s).
    uniqueIndex("wedding_upgrade_purchases_one_pending_uniq")
      .on(t.weddingId)
      .where(sql`status = 'pending'`),
  ],
);

// The sales record, kept deliberately OUTSIDE the wedding's cascade.
//
// Every other cire table hangs off `weddings.id` and dies with it. That is
// right for wedding data and wrong for a record of money cire took: the
// reasoning behind the 2026-08-24 decision to let gift contributions go with
// the 1-year guest sweep was explicitly "cire is never the merchant of record
// and never holds the funds, so it carries no payment-record obligation of its
// own" — and an upgrade is the case where cire IS the merchant.
//
// So: no foreign key, no wedding id, no profile id. Written at SETTLE, not at
// deletion: the daily purge of a soft-deleted wedding cascades its purchase
// rows away, and this row is what is left of the sale afterwards.
//
// NOT anonymous, and the compliance pages must not say it is: `settled_at` is
// the same timestamp the purchase row carries, and the amount and product
// repeat the purchase row, so while that row exists the join is exact. Afterwards it stays linkable through Stripe's own retained
// session. `purchase_id` therefore adds no linkability the timestamp does not
// already give — and it is what makes the insert idempotent across retries.
export const platformSales = sqliteTable("platform_sales", {
  id: text("id").primaryKey(), // sal_<ulid>
  // UNIQUE with no FK: after a future cascade this is an orphan opaque string.
  // It exists so a redelivered webhook writes one row rather than a second.
  purchaseId: text("purchase_id").notNull().unique(),
  // The product sold, as `wedding_upgrade_purchases.entitlement` names it.
  entitlement: text("entitlement").notNull(),
  amountMinor: integer("amount_minor").notNull(),
  currency: text("currency").notNull(),
  settledAt: integer("settled_at", { mode: "timestamp" }).notNull(),
});

// The record of an upgrade payment cire is giving back, kept OUTSIDE the
// wedding's cascade like `platform_sales`: no foreign key, no wedding id, no
// profile id. Pseudonymous, not anonymous: the PaymentIntent and refund ids
// open the buyer's charge in Stripe. A refund cire owes must outlive the wedding
// row, so the daily reconciliation retries it from here and the purge never
// has to wait for it. Written in the same D1 batch as the purchase row's
// `refunding` claim, and moved with it to `auto_refunded`, `refunded` or
// `refund_failed`.
export const platformRefunds = sqliteTable(
  "platform_refunds",
  {
    id: text("id").primaryKey(), // rfd_<uuid>
    // UNIQUE with no FK: one refund per purchase, and an orphan opaque string
    // once the purge takes the purchase row.
    purchaseId: text("purchase_id").notNull().unique(),
    // The product sold, as `wedding_upgrade_purchases.entitlement` names it.
    entitlement: text("entitlement").notNull(),
    // The PaymentIntent refunded, in full, and what it took.
    paymentIntentId: text("payment_intent_id"),
    amountMinor: integer("amount_minor"),
    currency: text("currency"),
    // Why the payment could not upgrade the wedding; `unrecorded` for a refund
    // the table's migration found already under way, which stored no reason.
    reason: text("reason", {
      enum: [
        "no_tier",
        "wedding_not_live",
        "unknown_tier",
        "not_from_tier",
        "already_held",
        "unrecorded",
      ],
    }).notNull(),
    // `refunding` until Stripe accepts the refund (`auto_refunded`, with
    // `refund_id`); `refunded` when a person refunded it first; `refund_failed`
    // when a person has to return the money.
    status: text("status", {
      enum: ["refunding", "auto_refunded", "refunded", "refund_failed"],
    }).notNull(),
    // The Stripe refund (`re_…`), once Stripe accepts it.
    refundId: text("refund_id"),
    // When the wedding's owners were emailed about the refund: written once
    // the notice has gone out, so NULL means nobody was mailed. Whether to
    // mail is decided by the status move to `auto_refunded`, once.
    ownersNotifiedAt: integer("owners_notified_at", { mode: "timestamp" }),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    // The daily reconciliation's read: `refunding` rows, least recently moved
    // first, and the count of those waiting for a person.
    index("platform_refunds_status_updated_idx").on(t.status, t.updatedAt),
    check(
      "platform_refunds_status_ck",
      sql`status in ('refunding','auto_refunded','refunded','refund_failed')`,
    ),
  ],
);

// How many Images-binding transforms the registry link picker's thumbnails have
// spent in one calendar month (UTC), across every wedding. One row per month.
//
// The Images quota is per account and the invite images guests load spend from
// it too, so the picker stops at a fixed share of it
// (`MONTHLY_THUMB_TRANSFORMS` in `cire/api/src/services/link-thumbnail.ts`)
// rather than let one busy month — or one editor feeding it distinct URLs —
// leave the invites with none. No wedding id and no profile id: the counter is
// a total, so it holds no personal data and needs no erasure path.
export const linkThumbTransforms = sqliteTable("link_thumb_transforms", {
  period: text("period").primaryKey(), // YYYY-MM, UTC
  used: integer("used").notNull().default(0),
});

// ── Unlock codes (migration 0082) ───────────────────────────────────────────
// A code the platform owner mints (`cire/api/scripts/mint-unlock-code.ts`) so
// a friend or a comp can move a wedding to a paid tier with no payment. Any
// owner of a wedding redeems it from the portal
// (`POST /api/organiser/weddings/:weddingId/unlock-code`).
//
// Only the code's SHA-256 is stored (`hashRecoveryCode` from
// `@shared/crypto/recovery`, which folds case and drops separators first), so
// neither this table nor the SQL the mint script prints holds a code as
// written. The hash is unsalted over 64 bits, so whoever holds a copy of the
// table can still search for the codes offline: treat an export as you would
// the codes.
//
// Deliberately OUTSIDE the wedding cascade, like `platform_sales`: the daily
// purge deletes a soft-deleted wedding's rows, its redemptions included, and
// `redeemed_count` is what keeps a use spent after that. Counting redemption
// rows instead would hand a used-up code its use back once the wedding that
// spent it is purged.
export const unlockCodes = sqliteTable(
  "unlock_codes",
  {
    id: text("id").primaryKey(), // ulc_<uuid>
    codeHash: text("code_hash").notNull().unique(),
    // The tier a redemption raises a wedding to. Never `ivory`: a code only
    // ever raises.
    tier: text("tier", { enum: ["gold", "crimson"] }).notNull(),
    maxRedemptions: integer("max_redemptions").notNull(),
    redeemedCount: integer("redeemed_count").notNull().default(0),
    // The first instant the code no longer works, in seconds. NULL never expires.
    expiresAt: integer("expires_at", { mode: "timestamp" }),
    // `script:<operator>`, as `weddings.tier_granted_by` names a comp.
    createdBy: text("created_by").notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  () => [
    check("unlock_codes_tier_ck", sql`tier in ('gold','crimson')`),
    // The redemption batch only spends a use while one is left; this makes a
    // statement that would overspend fail, and the whole batch with it.
    check(
      "unlock_codes_uses_ck",
      sql`max_redemptions >= 1 and redeemed_count >= 0 and redeemed_count <= max_redemptions`,
    ),
  ],
);

// One row per wedding that redeemed a code: which code, which wedding, which
// owner and when. Goes with the wedding (`ON DELETE CASCADE`) like every other
// wedding row; the code's `redeemed_count` keeps the use spent afterwards.
// `redeemed_by_osn_profile_id` is an opaque foreign-system id, like
// `wedding_hosts.osn_profile_id`, and nullable so an erasure request from that
// organiser can clear it without losing the record that the code was used.
export const unlockCodeRedemptions = sqliteTable(
  "unlock_code_redemptions",
  {
    id: text("id").primaryKey(), // ulr_<uuid>
    codeId: text("code_id")
      .notNull()
      .references(() => unlockCodes.id, { onDelete: "cascade" }),
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    redeemedByOsnProfileId: text("redeemed_by_osn_profile_id"),
    redeemedAt: integer("redeemed_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    // A wedding redeems a code once. Also the index the code-side lookups and
    // the code's cascade read, by its leading column.
    uniqueIndex("unlock_code_redemptions_code_wedding_uniq").on(t.codeId, t.weddingId),
    // The purge's cascade from `weddings` finds a wedding's rows by this.
    index("unlock_code_redemptions_wedding_idx").on(t.weddingId),
  ],
);

// ── Seating (migrations 0089 and the plans migration, [[wiki/cire/cire-seating]]) ──
// A seating plan: one version of an event's chart. An event holds any number
// of plans up to the API's cap, and at most one is selected — the database
// refuses a second through the partial unique index below. The selected plan
// is the one the venue file reads. A plan goes with its event (`weddings`
// cascades to `events`, `events` to here), and takes its tables, and so their
// seats, with it.
//
// No index leads with `wedding_id`: every statement reaches a plan by its `id`
// or by `event_id`, and scopes to a wedding through `events`.
export const seatingPlans = sqliteTable(
  "seating_plans",
  {
    id: text("id").primaryKey(), // spl_<uuid>, or spl_<hex> when SQL mints it
    weddingId: text("wedding_id").notNull(),
    eventId: text("event_id").notNull(),
    name: text("name").notNull(),
    selected: integer("selected", { mode: "boolean" }).notNull().default(false),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.eventId, t.weddingId],
      foreignColumns: [events.id, events.weddingId],
    }).onDelete("cascade"),
    // Unique already, since `id` is: the probe an event delete cascades
    // through, and the index an event's plans are listed by.
    uniqueIndex("seating_plans_event_id_uniq").on(t.eventId, t.id),
    // At most one selected plan per event.
    uniqueIndex("seating_plans_one_selected_per_event")
      .on(t.eventId)
      .where(sql`selected = 1`),
  ],
);

// A table in one plan of one event. `wedding_id` is the event's wedding, held
// by the composite foreign key to `events (id, wedding_id)`, so a table can
// never be filed under one wedding while sitting at another's event. A
// wedding's tables go with its events: `weddings` cascades to `events`,
// `events` to here. A rebuild of `events` (a copy-and-swap's DROP TABLE)
// cascades into this table and its seats, so one needs the `__keep_*` idiom
// for both.
//
// `plan_id` is the plan the table belongs to, a plan of the table's own event
// and wedding: the triggers `seating_tables_plan_at_event` and
// `…_plan_at_event_update` refuse any other, since a column added by ADD COLUMN
// cannot carry the composite foreign key that would. It is nullable only because SQLite
// adds a column with a foreign key no other way, and a table cannot be rebuilt
// while its seats cascade from it. A row written without one is put into its
// event's selected plan by the trigger `seating_tables_adopt_plan`, which the
// plans migration and `cire/api/src/db/setup.ts` create.
//
// No index leads with `wedding_id`: every statement reaches a table by its
// `id`, its plan or its event, and scopes to a wedding through `events`.
export const seatingTables = sqliteTable(
  "seating_tables",
  {
    id: text("id").primaryKey(), // stb_<uuid>
    weddingId: text("wedding_id").notNull(),
    eventId: text("event_id").notNull(),
    planId: text("plan_id").references(() => seatingPlans.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    // How many guests the table seats. The API refuses a seat past it and a
    // capacity below the guests already seated.
    capacity: integer("capacity").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.eventId, t.weddingId],
      foreignColumns: [events.id, events.weddingId],
    }).onDelete("cascade"),
    // Unique already, since `id` is. It is the parent key of the seats'
    // `(table_id, event_id)` foreign key, and the probe an event delete
    // cascades through.
    uniqueIndex("seating_tables_event_id_uniq").on(t.eventId, t.id),
    // Unique already, since `id` is. It is the parent key of the seats'
    // `(table_id, plan_id)` foreign key, the probe a plan delete cascades
    // through, and the index a plan's tables are listed by.
    uniqueIndex("seating_tables_plan_id_uniq").on(t.planId, t.id),
  ],
);

// One guest's seat in one plan of one event. `event_id` and `plan_id` repeat
// the table's, so that "one seat per guest per plan" is a plain unique index
// the database enforces; the `(table_id, event_id)` and `(table_id, plan_id)`
// foreign keys make it impossible for either copy to disagree with the table.
// The `(guest_id, event_id)` foreign key admits only a guest invited to that
// event, and takes the seat away, in every plan, when the invitation goes — an
// editor save, an import, a guest or event delete, the retention sweep.
//
// `plan_id` is nullable only for a writer that does not name it; the trigger
// `seating_assignments_adopt_plan` then copies the table's plan into the row.
// A foreign key with a NULL column is not checked, so the trigger's write is
// what the composite key and the unique index check.
export const seatingAssignments = sqliteTable(
  "seating_assignments",
  {
    tableId: text("table_id").notNull(),
    planId: text("plan_id"),
    eventId: text("event_id").notNull(),
    guestId: text("guest_id").notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tableId, t.guestId] }),
    foreignKey({
      columns: [t.tableId, t.eventId],
      foreignColumns: [seatingTables.id, seatingTables.eventId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.tableId, t.planId],
      foreignColumns: [seatingTables.id, seatingTables.planId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.guestId, t.eventId],
      foreignColumns: [guestEvents.guestId, guestEvents.eventId],
    }).onDelete("cascade"),
    // A guest sits at no more than one table per plan, and so per event within
    // a plan. Also how a guest's seat in a plan is found.
    uniqueIndex("seating_assignments_plan_guest_uniq").on(t.planId, t.guestId),
    // The probe the invitation's cascade reads, and how a guest's seats at an
    // event are found across its plans.
    index("seating_assignments_event_guest_idx").on(t.eventId, t.guestId),
  ],
);

// How many seating rows (tables and seats) one wedding copied into new seating
// plans on one UTC day. A copy writes a plan's every table and seat, each a row
// and its index entries against the account-wide D1 allowance of rows written a
// day, so the API refuses a copy past the wedding's daily ceiling, checked in
// the same transaction that writes it. Rows of earlier days are deleted by the
// next copy, by any wedding; a wedding's rows go with it. `day` leads the
// primary key, so that delete reads only the rows it removes; the wedding index
// is the probe the wedding purge cascades through.
export const seatingCopyBudget = sqliteTable(
  "seating_copy_budget",
  {
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    // `YYYY-MM-DD`, UTC.
    day: text("day").notNull(),
    copied: integer("copied").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.day, t.weddingId] }),
    index("seating_copy_budget_wedding_idx").on(t.weddingId),
  ],
);

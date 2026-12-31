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

import { instant } from "./instant";

export const BOOTSTRAP_WEDDING_ID = "wed_bootstrap";

export const weddings = sqliteTable(
  "weddings",
  {
    id: text("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    displayName: text("display_name").notNull(),
    codeStyle: text("code_style", { enum: ["simple", "secure"] })
      .notNull()
      .default("secure"),
    // DEFER: wedding_date and its two triggers stay in the database, undeclared here, until englishstreetventures/osn#2979 lands.
    guestCountEstimate: integer("guest_count_estimate"),
    currency: text("currency").notNull().default("AUD"),
    budgetTotalMinor: integer("budget_total_minor"),
    rsvpDeadline: text("rsvp_deadline"),
    rsvpDeadlineTimezone: text("rsvp_deadline_timezone"),
    updatedByOsnProfileId: text("updated_by_osn_profile_id"),
    changeRev: integer("change_rev").notNull().default(0),
    changeClaim: text("change_claim"),
    changeClaimedAt: integer("change_claimed_at"),
    tier: text("tier", { enum: ["ivory", "gold", "crimson"] })
      .notNull()
      .default("ivory"),
    tierSource: text("tier_source", { enum: ["purchase", "comp", "code", "migration"] }),
    tierGrantedBy: text("tier_granted_by"),
    createdAt: instant("created_at").notNull(),
    updatedAt: instant("updated_at").notNull(),
    deletedAt: instant("deleted_at"),
    deletedByOsnProfileId: text("deleted_by_osn_profile_id"),
    weddingMonth: text("wedding_month"),
    onboardingStep: text("onboarding_step", {
      enum: ["partner", "country", "month", "size", "plan"],
    }),
    onboardingCompletedAt: instant("onboarding_completed_at"),
    country: text("country"),
  },
  (t) => [
    index("weddings_created_at_idx").on(t.createdAt),
    index("weddings_deleted_at_idx")
      .on(t.deletedAt)
      .where(sql`deleted_at IS NOT NULL`),
    check(
      "weddings_wedding_month_ck",
      sql`wedding_month IS NULL OR wedding_month GLOB '[0-9][0-9][0-9][0-9]-0[1-9]' OR wedding_month GLOB '[0-9][0-9][0-9][0-9]-1[0-2]'`,
    ),
    check(
      "weddings_onboarding_completed_ck",
      sql`onboarding_completed_at IS NULL OR onboarding_step IS NOT NULL`,
    ),
    check("weddings_country_ck", sql`country IS NULL OR country GLOB '[A-Z][A-Z]'`),
  ],
);

export const weddingHosts = sqliteTable(
  "wedding_hosts",
  {
    id: text("id").primaryKey(),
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
    createdAt: instant("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("wedding_hosts_wedding_profile_uniq").on(t.weddingId, t.osnProfileId),
    index("wedding_hosts_profile_idx").on(t.osnProfileId),
    index("wedding_hosts_wedding_idx").on(t.weddingId),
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
    publicId: text("public_id").notNull().unique(),
    familyName: text("family_name").notNull(),
    kind: text("kind", { enum: ["guest", "host"] })
      .notNull()
      .default("guest"),
    codeSharedAt: instant("code_shared_at"),
    codeChangedAt: instant("code_changed_at"),
    firstOpenedAt: instant("first_opened_at"),
    deactivatedAt: instant("deactivated_at"),
    source: text("source", { enum: ["import", "manual"] })
      .notNull()
      .default("import"),
    createdAt: instant("created_at").notNull(),
    updatedAt: instant("updated_at").notNull(),
  },
  (t) => [
    index("families_wedding_idx").on(t.weddingId),
    uniqueIndex("families_one_host_per_wedding")
      .on(t.weddingId)
      .where(sql`kind = 'host'`),
  ],
);

/**
 * The invite code of each household a change deleted, as its row stood when it
 * was deleted: the code, when it changed, and when its invite was turned off
 * (NULL while on). A revert gives a household it makes again the code its row
 * here holds, on or off as the row says, and a new code where there is no row.
 * Ending a code deletes the row or sets `deactivated_at`.
 */
export const removedHouseholds = sqliteTable(
  "removed_households",
  {
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    publicId: text("public_id").notNull(),
    /** The deleted row's id, so no foreign key. */
    householdId: text("household_id").notNull(),
    /** The household's name as `normaliseName` spells it, to find others of the same name. */
    nameKey: text("name_key").notNull(),
    codeChangedAt: instant("code_changed_at"),
    /** When the deleted household was created. */
    createdAt: instant("created_at").notNull(),
    deactivatedAt: instant("deactivated_at"),
    removedAt: instant("removed_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.weddingId, t.publicId] }),
    index("removed_households_household_idx").on(t.householdId),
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
    nickname: text("nickname"),
    sortOrder: integer("sort_order").notNull().default(0),
    externalId: text("external_id"),
    source: text("source", { enum: ["import", "manual"] })
      .notNull()
      .default("import"),
    plusOneAllowed: integer("plus_one_allowed", { mode: "boolean" }).notNull().default(false),
    plusOneOfGuestId: text("plus_one_of_guest_id").references((): AnySQLiteColumn => guests.id, {
      onDelete: "cascade",
    }),
    createdAt: instant("created_at").notNull(),
    updatedAt: instant("updated_at").notNull(),
    email: text("email"),
    emailSource: text("email_source", { enum: ["guest", "organiser_attested"] }),
    emailConsentAt: instant("email_consent_at"),
    emailConsentVersion: text("email_consent_version"),
    emailAttestedByOsnProfileId: text("email_attested_by_osn_profile_id"),
    emailHash: text("email_hash"),
  },
  (t) => [
    index("guests_family_id_sort_idx").on(t.familyId, t.sortOrder),
    uniqueIndex("guests_plus_one_of_uniq")
      .on(t.plusOneOfGuestId)
      .where(sql`plus_one_of_guest_id IS NOT NULL`),
  ],
);

/** Why an address is on a wedding's suppression list. */
export const SUPPRESSION_REASONS = [
  "guest_removed",
  "guest_corrected",
  "guest_removed_own",
  "unsubscribed",
  "account_stopped",
] as const;

/**
 * Addresses a wedding must not email: the suppression list guest comms read
 * before every send (migration 20261026144244_guest_emails). A row is
 * written when a guest removes an address the hosts added to their seat
 * (`reason = 'guest_removed'`), when a guest replaces one with a different
 * address (`reason = 'guest_corrected'`: the guest has said the hosts' address
 * is wrong), when a guest removes an address they gave themselves
 * (`reason = 'guest_removed_own'`), and when someone stops the emails from a
 * link in one of them (`reason = 'unsubscribed'`). When that email went to a
 * linked account, the account's address and any other its seats have are stopped
 * (`reason = 'account_stopped'`), and so is each of its links, which hosts are
 * told of on the account's own seats, never by the account's address. A new
 * reason needs the trigger pair changed with it.
 *
 * Holds no address. A removal's `email_hash` is the SHA-256 hex of
 * `wedding_id + ":" + address`, as the address was spelled. That of an
 * `unsubscribed` or `account_stopped` row is of `wedding_id + ":mailbox;"` and the
 * mailbox (`guestMailbox` in `@cire/guest-email`), so it stops every spelling its
 * provider is known to treat as one mailbox.
 * Where a linked account's emails were stopped and the address is the seat's own,
 * that is after `seat:`, since nobody who reads the mailbox asked for it. The row
 * that marks a link stopped by its own account holds `link:` and the link's id.
 * `guests.email_hash` holds the first two (`hashGuestEmail` in
 * `cire/api/src/services/email-suppression.ts`). So a withdrawn address is not
 * kept in plain text here, and without a candidate address one person's rows
 * cannot be joined across weddings. Anyone holding a candidate address can
 * test it, so it is pseudonymous personal data.
 *
 * An address is suppressed for a seat when a row matches it and binds the seat.
 * A `guest_removed_own` row and a `seat:` one bind the seat they name, since its
 * guest may have typed the address and can type anybody's. Every other row
 * binds the wedding: one seat's objection to an address the hosts added stops
 * mail to every seat holding it. `guest_id` is the seat the row came from.
 *
 * An `unsubscribed` or `account_stopped` row of an address is lifted by one
 * thing, a confirmation from its mailbox. Until then the address gets nothing from the
 * wedding, or at that seat, but the email that asks for it, whoever gives it. An
 * `unsubscribed` row names a seat whose address it took, until its guest gives
 * another or removes one.
 *
 * Any other row is cleared by its own seat putting the address back, so one
 * household cannot undo another's opt-out. When the guest row goes the row
 * stays, with `guest_id` NULL: one that binds the wedding is then cleared by any
 * guest who gives the address, and one that bound a seat binds the seats the
 * hosts, or for a `seat:` row anyone, give the address to from then on
 * (`bindsSeat`, same file). An `account_stopped` row for the account's address,
 * and a second `seat:` one for an address the hosts gave, are written with no
 * seat. A trigger pair refuses a reason outside the list.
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
    reason: text("reason", { enum: SUPPRESSION_REASONS }).notNull(),
    createdAt: instant("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("email_suppressions_seat_uniq").on(t.weddingId, t.emailHash, t.guestId),
    index("email_suppressions_guest_idx")
      .on(t.guestId)
      .where(sql`guest_id IS NOT NULL`),
  ],
);

/** The kinds of email a wedding sends its guests. */
export const GUEST_MAIL_KINDS = [
  "address_confirmation",
  "address_saved",
  "save_the_date",
  "invite_live",
  "rsvp_chaser",
  "rsvp_reminder",
  "event_update",
] as const;
export type GuestMailKind = (typeof GUEST_MAIL_KINDS)[number];

/** What came of one email to one guest. */
export const GUEST_MAIL_RESULTS = ["sent", "failed", "unknown", "not_sent", "skipped"] as const;

/**
 * One row per guest address the guest comms pipeline was asked to mail, per
 * kind of email: what happened to it. Holds no address, no hash and no body.
 * An `unknown` row is written before its email goes and is the send's claim on
 * that guest and kind, so a second send finds it and does not mail them again.
 * `via_account` marks a seat whose email goes, or would go, to its linked Musubi
 * account's address.
 * Those rows and the `address_confirmation` ones say what came of each email and
 * not what a host is told: a host-facing answer comes from what the send
 * answered (`GuestCommsAddressOutcome` in `cire/api/src/services/guest-comms.ts`).
 */
export const guestCommsLog = sqliteTable(
  "guest_comms_log",
  {
    id: text("id").primaryKey(),
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    guestId: text("guest_id")
      .notNull()
      .references(() => guests.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: GUEST_MAIL_KINDS }).notNull(),
    result: text("result", { enum: GUEST_MAIL_RESULTS }).notNull(),
    reason: text("reason"),
    viaAccount: integer("via_account", { mode: "boolean" }).notNull().default(false),
    createdAt: instant("created_at").notNull(),
  },
  (t) => [
    index("guest_comms_log_wedding_idx").on(t.weddingId, t.createdAt),
    index("guest_comms_log_guest_idx").on(t.guestId, t.kind, t.createdAt),
    check(
      "guest_comms_log_kind_ck",
      sql`kind in ('address_confirmation','address_saved','save_the_date','invite_live','rsvp_chaser','rsvp_reminder','event_update')`,
    ),
    check(
      "guest_comms_log_result_ck",
      sql`result in ('sent','failed','unknown','not_sent','skipped')`,
    ),
  ],
);

/**
 * Guest emails that did not go yet: one row for each guest and kind, until the
 * email goes, cannot go any more, or is 72 hours old. The write that promises an
 * email makes its row. Holds no address and no hash: each try plans the email
 * again from the guest's row, and mails nothing once `email_consent_at` is no
 * longer `saved_at`.
 *
 * `send_id` names the email to Resend, which sends what it knows once. While
 * `unsure_since` is set, a try since then was counted and may have gone: a later
 * try at the seat's own address, where that one went, keeps the `send_id` and is
 * not counted. A try at a linked account always takes a new one and counts. Null
 * says that no try under this `send_id` may have gone.
 */
export const guestMailWaiting = sqliteTable(
  "guest_mail_waiting",
  {
    guestId: text("guest_id")
      .notNull()
      .references(() => guests.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: GUEST_MAIL_KINDS }).notNull(),
    savedAt: instant("saved_at").notNull(),
    sendId: text("send_id").notNull(),
    attempts: integer("attempts").notNull().default(0),
    nextAt: instant("next_at").notNull(),
    createdAt: instant("created_at").notNull(),
    unsureSince: instant("unsure_since"),
  },
  (t) => [
    primaryKey({ columns: [t.guestId, t.kind] }),
    index("guest_mail_waiting_next_idx").on(t.nextAt),
    check(
      "guest_mail_waiting_kind_ck",
      sql`kind in ('address_confirmation','address_saved','save_the_date','invite_live','rsvp_chaser','rsvp_reminder','event_update')`,
    ),
  ],
);

/**
 * The emails a wedding has sent one mailbox to ask whether an address it
 * unsubscribed may be emailed again, which bound the next: one every
 * 7 days, or 24 hours after a guest's own save of the address, 3 in all, until a
 * guest saves an address of that mailbox or links an account that has one.
 * `mailbox_hash` is the hash an `unsubscribed` row of the mailbox has in
 * `email_suppressions`, taken over the address's mailbox form (`guestMailbox`
 * in `@cire/guest-email`: no `+tag` at a few named providers, and no dots at
 * Gmail), so one mailbox is counted once however its address is spelled there.
 * `claim_id` names the batch that made the latest ask, so only that batch gives it
 * back when the email did not go.
 */
export const emailConfirmationAsks = sqliteTable(
  "email_confirmation_asks",
  {
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    mailboxHash: text("mailbox_hash").notNull(),
    claimId: text("claim_id"),
    requestedAt: instant("requested_at"),
    requests: integer("requests").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.weddingId, t.mailboxHash] }),
    check("email_confirmation_asks_requests_ck", sql`requests >= 0`),
  ],
);

export const events = sqliteTable(
  "events",
  {
    id: text("id").primaryKey(),
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    startAt: text("start_at").notNull(),
    endAt: text("end_at").notNull(),
    timezone: text("timezone").notNull(),
    venueName: text("venue_name"),
    address: text("address"),
    gettingThere: text("getting_there"),
    childrenPolicy: text("children_policy", { enum: ["adults_only", "children_welcome"] }),
    plusOnePolicy: text("plus_one_policy", { enum: ["by_invitation", "welcome"] }),
    guestPolicyNote: text("guest_policy_note"),
    dressCodeDescription: text("dress_code_description"),
    dressCodePalette: text("dress_code_palette"),
    pinterestUrl: text("pinterest_url"),
    mapsUrl: text("maps_url"),
    sortOrder: integer("sort_order").notNull().default(0),
    eventImageKey: text("event_image_key"),
    eventImageCrop: text("event_image_crop"),
    createdAt: instant("created_at"),
    updatedAt: instant("updated_at"),
    city: text("city"),
    country: text("country"),
  },
  (t) => [
    index("events_wedding_id_sort_idx").on(t.weddingId, t.sortOrder),
    uniqueIndex("events_wedding_slug_unique").on(t.weddingId, t.slug),
    uniqueIndex("events_id_wedding_uniq").on(t.id, t.weddingId),
    check("events_country_ck", sql`country IS NULL OR country GLOB '[A-Z][A-Z]'`),
    check("events_city_country_ck", sql`(city IS NULL) = (country IS NULL) AND trim(city) <> ''`),
  ],
);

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
    dueAt: text("due_at"),
    status: text("status").notNull().default("open"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: instant("created_at").notNull(),
    completedAt: instant("completed_at"),
    templateId: text("template_id"),
    templateItem: text("template_item"),
    dueOffsetDays: integer("due_offset_days"),
    dueSource: text("due_source", { enum: ["manual", "template"] })
      .notNull()
      .default("manual"),
    runAt: text("run_at"),
    runTimezone: text("run_timezone"),
    eventId: text("event_id").references(() => events.id, { onDelete: "set null" }),
    runOffsetMinutes: integer("run_offset_minutes"),
    eventRemovedAt: instant("event_removed_at"),
  },
  (t) => [
    index("tasks_wedding_bucket_sort_idx").on(t.weddingId, t.timeframeBucket, t.sortOrder),
    uniqueIndex("tasks_id_wedding_unique").on(t.id, t.weddingId),
    uniqueIndex("tasks_wedding_template_item_unique")
      .on(t.weddingId, t.templateId, t.templateItem)
      .where(sql`template_id IS NOT NULL`),
    index("tasks_event_idx")
      .on(t.eventId)
      .where(sql`event_id IS NOT NULL`),
  ],
);

export const taskAssignees = sqliteTable(
  "task_assignees",
  {
    taskId: text("task_id").notNull(),
    hostId: text("host_id").notNull(),
    weddingId: text("wedding_id").notNull(),
    assignedAt: instant("assigned_at").notNull(),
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
    index("task_assignees_host_wedding_idx").on(t.hostId, t.weddingId),
    index("task_assignees_wedding_task_idx").on(t.weddingId, t.taskId, t.assignedAt),
  ],
);

export const taskTemplateDismissals = sqliteTable(
  "task_template_dismissals",
  {
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    templateId: text("template_id").notNull(),
    templateItem: text("template_item").notNull(),
    dismissedAt: instant("dismissed_at").notNull(),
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
    category: text("category").notNull(),
    name: text("name").notNull(),
    estimateMinor: integer("estimate_minor"),
    quotedMinor: integer("quoted_minor"),
    actualMinor: integer("actual_minor"),
    unitPriceMinor: integer("unit_price_minor"),
    perHeadEventIds: text("per_head_event_ids"),
    notes: text("notes"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: instant("created_at").notNull(),
    updatedAt: instant("updated_at").notNull(),
    vendorId: text("vendor_id").references(() => vendors.id, { onDelete: "set null" }),
  },
  (t) => [
    index("budget_items_wedding_category_sort_idx").on(t.weddingId, t.category, t.sortOrder),
    index("budget_items_vendor_idx")
      .on(t.vendorId)
      .where(sql`vendor_id IS NOT NULL`),
  ],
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
    dueAt: text("due_at"),
    paidAt: instant("paid_at"),
    createdAt: instant("created_at").notNull(),
  },
  (t) => [index("payments_item_idx").on(t.budgetItemId)],
);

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
    leadForwardEmail: text("lead_forward_email"),
    claimedByProfileId: text("claimed_by_profile_id"),
    reviewOrgId: text("review_org_id"),
    reviewProfileId: text("review_profile_id"),
    reviewRequestedAt: instant("review_requested_at"),
    createdAt: instant("created_at").notNull(),
    updatedAt: instant("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("directory_vendors_owner_uniq").on(t.ownerOrgId),
    uniqueIndex("directory_vendors_review_org_uniq").on(t.reviewOrgId),
    index("directory_vendors_listed_name_idx").on(t.listed, t.name, t.id),
  ],
);

export const directoryVendorCategories = sqliteTable(
  "directory_vendor_categories",
  {
    directoryVendorId: text("directory_vendor_id")
      .notNull()
      .references(() => directoryVendors.id, { onDelete: "cascade" }),
    category: text("category").notNull(),
  },
  (t) => [primaryKey({ columns: [t.directoryVendorId, t.category] })],
);

/** What a vendor says of one day on its calendar; a day with no row is unknown. */
export const VENDOR_AVAILABILITY_STATUSES = [
  "available",
  "tentative",
  "booked",
  "blocked",
] as const;
export type VendorAvailabilityStatus = (typeof VENDOR_AVAILABILITY_STATUSES)[number];

export const vendorAvailability = sqliteTable(
  "vendor_availability",
  {
    directoryVendorId: text("directory_vendor_id")
      .notNull()
      .references(() => directoryVendors.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    status: text("status", { enum: VENDOR_AVAILABILITY_STATUSES }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.directoryVendorId, t.date] }),
    check(
      "vendor_availability_status_ck",
      sql`status in ('available','tentative','booked','blocked')`,
    ),
  ],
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
    status: text("status", { enum: VENDOR_STATUSES }).notNull().default("researching"),
    contactName: text("contact_name"),
    email: text("email"),
    phone: text("phone"),
    notes: text("notes"),
    quotedMinor: integer("quoted_minor"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: instant("created_at").notNull(),
    updatedAt: instant("updated_at").notNull(),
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
    id: text("id").primaryKey(),
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    directoryVendorId: text("directory_vendor_id").notNull(),
    vendorId: text("vendor_id")
      .notNull()
      .references(() => vendors.id, { onDelete: "cascade" }),
    zapChatId: text("zap_chat_id"),
    pendingBody: text("pending_body"),
    handoffChatId: text("handoff_chat_id"),
    status: text("status", { enum: ["open", "quoted", "closed"] })
      .notNull()
      .default("open"),
    routing: text("routing", { enum: ["thread", "email"] })
      .notNull()
      .default("thread"),
    emailDueAt: instant("email_due_at"),
    emailCarriesAddress: integer("email_carries_address", { mode: "boolean" })
      .notNull()
      .default(false),
    emailedAt: instant("emailed_at"),
    emailAttempts: integer("email_attempts").notNull().default(0),
    emailFailedAt: instant("email_failed_at"),
    handoffUntil: instant("handoff_until"),
    /** When the mail service first took the email about it to a listing nobody owns. NULL when it took none. */
    unclaimedEmailedAt: instant("unclaimed_emailed_at"),
    /**
     * What the couple chose to send with the enquiry, as it was when they sent
     * it. A JSON list of `{ date, name? }`: no event id, so nothing here
     * follows the event afterwards. NULL when no event was sent.
     */
    sharedEvents: text("shared_events"),
    /** The suburb or town the couple typed. NULL when they left it out. */
    sharedArea: text("shared_area"),
    /** The guest number the couple gave. NULL when they left it out. */
    sharedGuestCount: integer("shared_guest_count"),
    /**
     * Which version of the words beside the names tick the couple saw
     * (`EVENT_NAMES_CONSENT`). NULL when no event's name was sent. For our
     * record alone: in no answer and no email.
     */
    sharedNamesConsentVersion: text("shared_names_consent_version"),
    createdBy: text("created_by").notNull(),
    quotedMinor: integer("quoted_minor"),
    lastMessageAt: instant("last_message_at").notNull(),
    createdAt: instant("created_at").notNull(),
    updatedAt: instant("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("vendor_enquiries_wedding_directory_uniq").on(t.weddingId, t.directoryVendorId),
    index("vendor_enquiries_wedding_last_msg_idx").on(t.weddingId, t.lastMessageAt, t.id),
    index("vendor_enquiries_directory_last_msg_idx").on(t.directoryVendorId, t.lastMessageAt, t.id),
    index("vendor_enquiries_vendor_idx").on(t.vendorId),
    index("vendor_enquiries_buffered_idx")
      .on(t.updatedAt, t.id)
      .where(
        sql`status = 'open' AND routing = 'thread' AND zap_chat_id IS NULL AND pending_body IS NOT NULL`,
      ),
    index("vendor_enquiries_email_due_idx")
      .on(t.updatedAt, t.id)
      .where(sql`email_due_at IS NOT NULL`),
    check("vendor_enquiries_routing_ck", sql`routing in ('thread','email')`),
    check(
      "vendor_enquiries_guest_count_ck",
      sql`shared_guest_count IS NULL OR shared_guest_count BETWEEN 1 AND 10000`,
    ),
    check("vendor_enquiries_email_due_ck", sql`email_due_at IS NULL OR routing = 'email'`),
    check(
      "vendor_enquiries_email_failed_ck",
      sql`email_failed_at IS NULL OR (email_due_at IS NULL AND emailed_at IS NULL)`,
    ),
  ],
);

/**
 * When a wedding last opened a new enquiry to a listing, and when the listing
 * was last emailed about it. It outlives the couple's vendor row and the
 * enquiry, so it names the listing with no foreign key.
 */
export const vendorEnquirySends = sqliteTable(
  "vendor_enquiry_sends",
  {
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    directoryVendorId: text("directory_vendor_id").notNull(),
    openedAt: instant("opened_at").notNull(),
    /** When a Worker last set out to email the listing. NULL when none did, or the mail service refused it. */
    emailAt: instant("email_at"),
  },
  (t) => [
    primaryKey({ columns: [t.weddingId, t.directoryVendorId] }),
    index("vendor_enquiry_sends_wedding_opened_idx").on(t.weddingId, t.openedAt),
  ],
);

export const vendorClaims = sqliteTable(
  "vendor_claims",
  {
    id: text("id").primaryKey(),
    directoryVendorId: text("directory_vendor_id")
      .notNull()
      .references(() => directoryVendors.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    email: text("email").notNull(),
    createdAt: instant("created_at").notNull(),
    expiresAt: instant("expires_at").notNull(),
    consumedAt: instant("consumed_at"),
  },
  (t) => [index("vendor_claims_vendor_idx").on(t.directoryVendorId)],
);

// DEFER: the legacy entitlement keys and their rows stay until englishstreetventures/osn#1315 lands.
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
    grantedAt: instant("granted_at").notNull(),
    grantedBy: text("granted_by").notNull(),
    providerRef: text("provider_ref"),
  },
  (t) => [primaryKey({ columns: [t.weddingId, t.entitlement] })],
);

export const registrySettings = sqliteTable(
  "registry_settings",
  {
    weddingId: text("wedding_id")
      .primaryKey()
      .references(() => weddings.id, { onDelete: "cascade" }),
    published: integer("published", { mode: "boolean" }).notNull().default(false),
    headline: text("headline"),
    message: text("message"),
    cashGiftsEnabled: integer("cash_gifts_enabled", { mode: "boolean" }).notNull().default(false),
    shippingAddress: text("shipping_address"),
    shippingVisibleFrom: text("shipping_visible_from"),
    stripeAccountId: text("stripe_account_id"),
    stripeConnectedByOsnProfileId: text("stripe_connected_by_osn_profile_id"),
    stripeAccountType: text("stripe_account_type", { enum: ["express", "standard"] }),
    stripeConnectedAt: instant("stripe_connected_at"),
    stripeAccountGeneration: integer("stripe_account_generation").notNull().default(0),
    stripeChargesEnabled: integer("stripe_charges_enabled", { mode: "boolean" })
      .notNull()
      .default(false),
    stripePayoutsEnabled: integer("stripe_payouts_enabled", { mode: "boolean" })
      .notNull()
      .default(false),
    stripeAccountUpdatedAt: instant("stripe_account_updated_at"),
    stripeDefaultCurrency: text("stripe_default_currency"),
    stripeDeauthorizedAt: instant("stripe_deauthorized_at"),
    stripeDeauthorizedAccountId: text("stripe_deauthorized_account_id"),
    giftSummaryJson: text("gift_summary_json"),
    giftSummaryAt: instant("gift_summary_at"),
    createdAt: instant("created_at").notNull(),
    updatedAt: instant("updated_at").notNull(),
  },
  (t) => [
    index("registry_settings_stripe_account_idx")
      .on(t.stripeAccountId)
      .where(sql`stripe_account_id IS NOT NULL`),
  ],
);

export const registryStripeOAuthStates = sqliteTable(
  "registry_stripe_oauth_states",
  {
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    osnProfileId: text("osn_profile_id").notNull(),
    stateHash: text("state_hash").notNull(),
    expiresAt: instant("expires_at").notNull(),
    createdAt: instant("created_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.weddingId, t.osnProfileId] }),
    index("registry_stripe_oauth_states_expires_idx").on(t.expiresAt),
  ],
);

export const registryRetiredAccounts = sqliteTable(
  "registry_retired_accounts",
  {
    id: text("id").primaryKey(),
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    stripeAccountId: text("stripe_account_id").notNull(),
    stripeAccountType: text("stripe_account_type", { enum: ["express", "standard"] }),
    stripeConnectedAt: instant("stripe_connected_at"),
    retiredAt: instant("retired_at").notNull(),
    reason: text("reason", {
      enum: ["handed_over", "disconnected", "replaced", "holder_absent"],
    }).notNull(),
    releasedAt: instant("released_at"),
    lastHandBackAt: instant("last_hand_back_at"),
  },
  (t) => [
    index("registry_retired_accounts_account_idx").on(t.stripeAccountId),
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
    kind: text("kind", { enum: ["product", "cash_fund"] })
      .notNull()
      .default("product"),
    title: text("title").notNull(),
    description: text("description"),
    imageKey: text("image_key"),
    imageCrop: text("image_crop"),
    externalUrl: text("external_url"),
    priceMinor: integer("price_minor"),
    quantityWanted: integer("quantity_wanted").notNull().default(1),
    allowPartial: integer("allow_partial", { mode: "boolean" }).notNull().default(false),
    targetMinor: integer("target_minor"),
    category: text("category"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: instant("created_at").notNull(),
    updatedAt: instant("updated_at").notNull(),
  },
  (t) => [
    index("registry_items_wedding_sort_idx").on(t.weddingId, t.sortOrder, t.id),
    index("registry_items_wedding_image_idx").on(t.weddingId, t.imageKey),
    check("registry_items_quantity_wanted_ck", sql`quantity_wanted >= 1`),
    check("registry_items_kind_ck", sql`kind in ('product','cash_fund')`),
  ],
);

export const registryClaims = sqliteTable(
  "registry_claims",
  {
    id: text("id").primaryKey(),
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    itemId: text("item_id")
      .notNull()
      .references(() => registryItems.id, { onDelete: "cascade" }),
    familyId: text("family_id")
      .notNull()
      .references(() => families.id, { onDelete: "cascade" }),
    quantity: integer("quantity").notNull().default(1),
    status: text("status", { enum: ["reserved", "purchased", "released"] })
      .notNull()
      .default("reserved"),
    note: text("note"),
    displayName: text("display_name"),
    thankedAt: instant("thanked_at"),
    thankedBy: text("thanked_by"),
    noteHiddenAt: instant("note_hidden_at"),
    noteHiddenByOsnProfileId: text("note_hidden_by_osn_profile_id"),
    createdAt: instant("created_at").notNull(),
    updatedAt: instant("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("registry_claims_item_family_uniq").on(t.itemId, t.familyId),
    index("registry_claims_wedding_created_idx").on(t.weddingId, t.createdAt),
    index("registry_claims_family_idx").on(t.familyId),
    index("registry_claims_item_status_idx").on(t.itemId, t.status, t.familyId, t.quantity),
    index("registry_claims_wedding_item_status_idx").on(
      t.weddingId,
      t.itemId,
      t.status,
      t.quantity,
    ),
    check("registry_claims_quantity_ck", sql`quantity >= 1 and quantity <= 99`),
    check("registry_claims_status_ck", sql`status in ('reserved','purchased','released')`),
  ],
);

export const registryContributions = sqliteTable(
  "registry_contributions",
  {
    id: text("id").primaryKey(),
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    itemId: text("item_id").references(() => registryItems.id, { onDelete: "set null" }),
    itemTitle: text("item_title"),
    familyId: text("family_id")
      .notNull()
      .references(() => families.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["pending", "succeeded", "failed", "refunded", "disputed"] })
      .notNull()
      .default("pending"),
    amountMinor: integer("amount_minor").notNull(),
    currency: text("currency").notNull(),
    primaryAmountMinor: integer("primary_amount_minor"),
    primaryCurrency: text("primary_currency"),
    fxRate: text("fx_rate"),
    fxRateAt: instant("fx_rate_at"),
    refundedAmountMinor: integer("refunded_amount_minor"),
    stripeCheckoutSessionId: text("stripe_checkout_session_id").unique(),
    stripePaymentIntentId: text("stripe_payment_intent_id"),
    stripeAccountId: text("stripe_account_id"),
    stripeAccountType: text("stripe_account_type", { enum: ["express", "standard"] }),
    wonDisputeCreatedAt: instant("won_dispute_created_at"),
    message: text("message"),
    displayName: text("display_name"),
    thankedAt: instant("thanked_at"),
    thankedBy: text("thanked_by"),
    noteHiddenAt: instant("note_hidden_at"),
    noteHiddenByOsnProfileId: text("note_hidden_by_osn_profile_id"),
    createdAt: instant("created_at").notNull(),
    updatedAt: instant("updated_at").notNull(),
  },
  (t) => [
    index("registry_contributions_wedding_created_idx").on(t.weddingId, t.createdAt),
    index("registry_contributions_item_idx").on(t.itemId),
    index("registry_contributions_family_idx").on(t.familyId),
    index("registry_contributions_payment_intent_idx").on(t.stripePaymentIntentId),
    index("registry_contributions_account_status_idx").on(t.stripeAccountId, t.status),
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
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    status: text("status", {
      enum: ["attending", "declined", "maybe"],
    }).notNull(),
    dietary: text("dietary").notNull().default(""),
    dietaryPresets: text("dietary_presets").notNull().default(""),
    dietaryConsentAt: instant("dietary_consent_at"),
    dietaryConsentVersion: text("dietary_consent_version"),
    consentSource: text("consent_source", {
      enum: ["guest", "organiser_attested", "inviter_attested"],
    })
      .notNull()
      .default("guest"),
    submittedByGuestId: text("submitted_by_guest_id").references((): AnySQLiteColumn => guests.id, {
      onDelete: "set null",
    }),
    submittedViaLink: integer("submitted_via_link", { mode: "boolean" }).notNull().default(false),
    recordedByOsnProfileId: text("recorded_by_osn_profile_id"),
    dietaryAttestedByOsnProfileId: text("dietary_attested_by_osn_profile_id"),
    hostAttestedAt: instant("host_attested_at"),
    hostAttestedVersion: text("host_attested_version"),
    hostAttestedByOsnProfileId: text("host_attested_by_osn_profile_id"),
    createdAt: instant("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("rsvps_guest_event_uniq").on(t.guestId, t.eventId),
    index("rsvps_event_id_idx").on(t.eventId),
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
 * What an organiser's logged write was. `host_status_set` — a save
 * (`PUT …/guests/:guestId/rsvps/:eventId`) that set a reply's status and gave no
 * dietary answer: one with no dietary field, or any no, which deletes the answer
 * held. A record of who wrote, kept apart from what organisers are told: no
 * reader of the household's changes reads these kinds. An organiser's yes or
 * maybe that gives a dietary answer is not logged.
 */
export const RSVP_HOST_CHANGE_KINDS = ["host_status_set"] as const;

export type RsvpHostChangeKind = (typeof RSVP_HOST_CHANGE_KINDS)[number];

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
    guestId: text("guest_id").notNull(),
    eventId: text("event_id"),
    kind: text("kind", { enum: [...RSVP_CHANGE_KINDS, ...RSVP_HOST_CHANGE_KINDS] }).notNull(),
    createdAt: instant("created_at").notNull(),
    actorGuestId: text("actor_guest_id"),
    actorOsnProfileId: text("actor_osn_profile_id"),
  },
  (t) => [
    index("rsvp_changes_wedding_actor_idx").on(t.weddingId, t.actorOsnProfileId),
    index("rsvp_changes_created_at_idx").on(t.createdAt),
    index("rsvp_changes_household_created_at_idx")
      .on(t.createdAt)
      .where(sql`actor_osn_profile_id IS NULL`),
    index("rsvp_changes_family_idx").on(t.familyId),
  ],
);

/**
 * One organiser's place in one wedding's RSVP changes, and their digest switch.
 * No row reads as nothing seen, digest on, generation 0. `digest_generation`
 * goes up each time a digest that was off is turned on: a stop link is signed
 * with it and works only while the two match (`cire/api/src/lib/digest-stop.ts`).
 */
export const hostRsvpNotices = sqliteTable(
  "host_rsvp_notices",
  {
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    osnProfileId: text("osn_profile_id").notNull(),
    seenSeq: integer("seen_seq").notNull().default(0),
    digestSeq: integer("digest_seq").notNull().default(0),
    digestEnabled: integer("digest_enabled", { mode: "boolean" }).notNull().default(true),
    updatedAt: instant("updated_at").notNull(),
    digestGeneration: integer("digest_generation").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.weddingId, t.osnProfileId] })],
);

/**
 * Emails counted against a key on one UTC day, shared by every Worker isolate,
 * which an in-memory limiter is not. Owner notices count on `wedding:<id>`,
 * `refund:<wedding id>`, `retire:<wedding id>` and `actor:<osn profile id>`;
 * guest emails, requests to confirm included, count on `guest-mail:<osn profile
 * id>`, the profile that sends, on `guest-mail-to:<tag>`, the mailbox, for every
 * wedding together, and on `guest-mail-by:<osn profile id>:<tag>`, that profile's
 * emails to that mailbox. Those a guest's own save sends count on the wedding
 * instead, on `guest-mail-wedding:<id>` and `guest-mail-wedding-to:<id>:<tag>`,
 * on `guest-mail-saves:<osn profile id>`, the wedding's creator, and on
 * `guest-mail-saves-to:<tag>`, the mailbox, for every wedding together. A
 * household's own saves count on `guest-saves:<family id>` and
 * `guest-saves:<family id>:<tag>`. `guest-mail-alert:<reason>` is the operator's
 * one alert of the day for that reason: 1 once it is delivered, 0 until then, and
 * minus the epoch second a sender took it at while that sender has it. The tag is
 * an HMAC of the mailbox under a key from `CIRE_GUEST_LINK_SECRET` (`mailboxTag`
 * in `cire/api/src/lib/guest-comms-links.ts`), so without that secret no guessed
 * address can be tested against it. Rows older than the current day are deleted
 * by the next owner notice or the next guest email that is counted, a guest's own
 * save's included, through the index on `day`; an alert not delivered stays 3
 * days more.
 */
export const ownerNoticeBudget = sqliteTable(
  "owner_notice_budget",
  {
    key: text("key").notNull(),
    day: text("day").notNull(),
    sent: integer("sent").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.day] }), index("owner_notice_budget_day_idx").on(t.day)],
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
    day: text("day").notNull(),
    subscribes: integer("subscribes").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.day, t.osnProfileId] })],
);

/**
 * How many vendor claim invites counted under one tag on one UTC day. An invite
 * counts under four: its mailbox, its organiser, the two together, and its
 * wedding, each an HMAC under a key of its own
 * (`cire/api/src/lib/vendor-invite-tags.ts`), so a row names nobody. The daily
 * cron deletes earlier days' rows. `day` leads the primary key, so that delete
 * reads only the rows it removes.
 */
export const vendorInviteCounts = sqliteTable(
  "vendor_invite_counts",
  {
    day: text("day").notNull(),
    tag: text("tag").notNull(),
    invites: integer("invites").notNull(),
  },
  (t) => [primaryKey({ columns: [t.day, t.tag] })],
);

export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    familyId: text("family_id")
      .notNull()
      .references(() => families.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    expiresAt: instant("expires_at").notNull(),
    createdAt: instant("created_at").notNull(),
    memberGuestId: text("member_guest_id").references((): AnySQLiteColumn => guests.id, {
      onDelete: "set null",
    }),
  },
  (t) => [
    index("sessions_family_idx").on(t.familyId),
    index("sessions_expires_idx").on(t.expiresAt),
    index("sessions_member_idx")
      .on(t.memberGuestId)
      .where(sql`member_guest_id IS NOT NULL`),
  ],
);

/**
 * A sign-in to the organiser or vendor portal, or the guest site, with a
 * Musubi account. A row whose id starts `osr_` is no sign-in: it marks when a
 * profile's sessions were last revoked, holds nothing else about the person,
 * and expires within the hour (`cire/api/src/services/organiser-session.ts`).
 */
export const organiserSessions = sqliteTable(
  "organiser_sessions",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    osnProfileId: text("osn_profile_id").notNull(),
    osnSub: text("osn_sub").notNull(),
    email: text("email"),
    handle: text("handle"),
    displayName: text("display_name"),
    avatarUrl: text("avatar_url"),
    profileCheckedAt: instant("profile_checked_at"),
    expiresAt: instant("expires_at").notNull(),
    createdAt: instant("created_at").notNull(),
  },
  (t) => [
    index("organiser_sessions_profile_idx").on(t.osnProfileId),
    index("organiser_sessions_expires_idx").on(t.expiresAt),
  ],
);

/**
 * A household member's seat tied to their Musubi account. `account_email` is
 * the account's address, kept only for a link made with the account-email
 * notice on screen, whose version `email_notice_version` names; a trigger pair
 * refuses an address with no version. `mail_stopped_at` is when the account's
 * holder stopped this wedding's emails from a link in one of them.
 */
export const guestAccountLinks = sqliteTable(
  "guest_account_links",
  {
    id: text("id").primaryKey(),
    guestId: text("guest_id")
      .notNull()
      .references(() => guests.id, { onDelete: "cascade" }),
    familyId: text("family_id")
      .notNull()
      .references(() => families.id, { onDelete: "cascade" }),
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    osnAccountId: text("osn_account_id").notNull(),
    osnProfileId: text("osn_profile_id").notNull(),
    accountEmail: text("account_email"),
    emailNoticeVersion: text("email_notice_version"),
    mailStoppedAt: instant("mail_stopped_at"),
    linkedAt: instant("linked_at").notNull(),
    updatedAt: instant("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("guest_account_links_guest_uniq").on(t.guestId),
    uniqueIndex("guest_account_links_family_account_uniq").on(t.familyId, t.osnAccountId),
    index("guest_account_links_account_idx").on(t.osnAccountId),
    index("guest_account_links_family_idx").on(t.familyId),
    index("guest_account_links_wedding_idx").on(t.weddingId),
    index("guest_account_links_profile_idx").on(t.osnProfileId),
  ],
);

export const weddingInviteCustomisations = sqliteTable("wedding_invite_customisations", {
  weddingId: text("wedding_id")
    .primaryKey()
    .references(() => weddings.id, { onDelete: "cascade" }),
  heroTitle: text("hero_title"),
  heroSubtitle: text("hero_subtitle"),
  storyEyebrow: text("story_eyebrow"),
  storyHeading: text("story_heading"),
  storyBody: text("story_body"),
  detailsEyebrow: text("details_eyebrow"),
  detailsHeading: text("details_heading"),
  welcomeMessage: text("welcome_message"),
  footerMessage: text("footer_message"),
  heroImageKey: text("hero_image_key"),
  storyImageKey: text("story_image_key"),
  footerImageKey: text("footer_image_key"),
  heroImageCrop: text("hero_image_crop"),
  storyImageCrop: text("story_image_crop"),
  footerImageCrop: text("footer_image_crop"),
  heroImageCropMobile: text("hero_image_crop_mobile"),
  heroBlur: integer("hero_blur").notNull().default(28),
  heroTitleBackdropOpacity: integer("hero_title_backdrop_opacity").notNull().default(0),
  heroTitleBackdropBlur: integer("hero_title_backdrop_blur").notNull().default(0),
  themeHeadingFont: text("theme_heading_font"),
  themeBodyFont: text("theme_body_font"),
  themeHeadingSize: text("theme_heading_size"),
  themeHeadingWeight: text("theme_heading_weight"),
  themeHeadingStyle: text("theme_heading_style"),
  themeBodyWeight: text("theme_body_weight"),
  themeBodyStyle: text("theme_body_style"),
  palettePreset: text("palette_preset"),
  paletteGround: text("palette_ground"),
  paletteCard: text("palette_card"),
  paletteInk: text("palette_ink"),
  paletteGilt: text("palette_gilt"),
  paletteBloom: text("palette_bloom"),
  heroTone: text("hero_tone"),
  storyTone: text("story_tone"),
  detailsTone: text("details_tone"),
  welcomeTone: text("welcome_tone"),
  registryEyebrow: text("registry_eyebrow"),
  registryHeading: text("registry_heading"),
  registryBody: text("registry_body"),
  registryTone: text("registry_tone"),
  heroVisible: integer("hero_visible", { mode: "boolean" }).notNull().default(true),
  storyVisible: integer("story_visible", { mode: "boolean" }).notNull().default(true),
  footerVisible: integer("footer_visible", { mode: "boolean" }).notNull().default(true),
  faqVisible: integer("faq_visible", { mode: "boolean" }).notNull().default(true),
  inviteMessage: text("invite_message"),
  frameId: text("frame_id").notNull().default("classic"),
  envelopeId: text("envelope_id"),
  updatedAt: instant("updated_at").notNull(),
  imagesUpdatedAt: instant("images_updated_at"),
});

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
    createdAt: instant("created_at").notNull(),
    updatedAt: instant("updated_at").notNull(),
  },
  (t) => [index("wedding_faqs_wedding_sort_idx").on(t.weddingId, t.sortOrder, t.id)],
);

export const imports = sqliteTable(
  "imports",
  {
    id: text("id").primaryKey(),
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    uploadedAt: integer("uploaded_at").notNull(),
    format: text("format", { enum: ["csv", "tsv"] }).notNull(),
    eventsR2Key: text("events_r2_key").notNull(),
    guestsR2Key: text("guests_r2_key").notNull(),
    summary: text("summary").notNull(),
    status: text("status", {
      enum: ["preview", "applied", "reverted"],
    }).notNull(),
    appliedAt: integer("applied_at"),
    revertedAt: integer("reverted_at"),
    kind: text("kind", { enum: ["import", "editor"] })
      .notNull()
      .default("import"),
    beforeEventsR2Key: text("before_events_r2_key"),
    beforeGuestsR2Key: text("before_guests_r2_key"),
  },
  (t) => [index("imports_wedding_uploaded_at_idx").on(t.weddingId, t.uploadedAt)],
);

/**
 * Who holds an upgrade's payment: `billing_worker`, the billing Worker, which
 * tells Cire what happened to it, or `stripe_platform`, Cire's own Stripe
 * account, which sold upgrades before the Worker and which Cire no longer
 * reads, closes or refunds. An ORM `.values()` insert that leaves it out is the
 * Worker's; the SQL default still names the old holder, so an
 * `insert().select()` or a raw insert must name the holder itself.
 */
export const PAYMENT_HOLDERS = ["stripe_platform", "billing_worker"] as const;

export type PaymentHolder = (typeof PAYMENT_HOLDERS)[number];

export const weddingUpgradePurchases = sqliteTable(
  "wedding_upgrade_purchases",
  {
    id: text("id").primaryKey(),
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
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
    fromTier: text("from_tier", { enum: ["ivory", "gold"] }),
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
    checkoutSessionId: text("checkout_session_id").unique(),
    paymentIntentId: text("payment_intent_id"),
    priceId: text("price_id"),
    priceAmountMinor: integer("price_amount_minor"),
    priceCurrency: text("price_currency"),
    amountMinor: integer("amount_minor"),
    currency: text("currency"),
    refundId: text("refund_id"),
    createdByOsnProfileId: text("created_by_osn_profile_id").notNull(),
    createdAt: instant("created_at").notNull(),
    updatedAt: instant("updated_at").notNull(),
    paymentHolder: text("billing_shape", { enum: PAYMENT_HOLDERS })
      .notNull()
      .default("stripe_platform")
      .$defaultFn(() => "billing_worker"),
  },
  (t) => [
    index("wedding_upgrade_purchases_wedding_entitlement_idx").on(t.weddingId, t.entitlement),
    index("wedding_upgrade_purchases_payment_intent_idx").on(t.paymentIntentId),
    index("wedding_upgrade_purchases_status_updated_idx").on(t.status, t.updatedAt),
    uniqueIndex("wedding_upgrade_purchases_one_pending_uniq")
      .on(t.weddingId)
      .where(sql`status = 'pending'`),
    check(
      "wedding_upgrade_purchases_billing_shape_ck",
      sql`billing_shape in ('stripe_platform','billing_worker')`,
    ),
  ],
);

export const platformSales = sqliteTable("platform_sales", {
  id: text("id").primaryKey(),
  purchaseId: text("purchase_id").notNull().unique(),
  entitlement: text("entitlement").notNull(),
  amountMinor: integer("amount_minor").notNull(),
  currency: text("currency").notNull(),
  settledAt: instant("settled_at").notNull(),
});

export const platformRefunds = sqliteTable(
  "platform_refunds",
  {
    id: text("id").primaryKey(),
    purchaseId: text("purchase_id").notNull().unique(),
    entitlement: text("entitlement").notNull(),
    paymentIntentId: text("payment_intent_id"),
    amountMinor: integer("amount_minor"),
    currency: text("currency"),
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
    status: text("status", {
      enum: ["refunding", "auto_refunded", "refunded", "refund_failed"],
    }).notNull(),
    refundId: text("refund_id"),
    ownersNotifiedAt: instant("owners_notified_at"),
    createdAt: instant("created_at").notNull(),
    updatedAt: instant("updated_at").notNull(),
    paymentHolder: text("billing_shape", { enum: PAYMENT_HOLDERS })
      .notNull()
      .default("stripe_platform")
      .$defaultFn(() => "billing_worker"),
  },
  (t) => [
    index("platform_refunds_status_updated_idx").on(t.status, t.updatedAt),
    check(
      "platform_refunds_status_ck",
      sql`status in ('refunding','auto_refunded','refunded','refund_failed')`,
    ),
    check(
      "platform_refunds_billing_shape_ck",
      sql`billing_shape in ('stripe_platform','billing_worker')`,
    ),
  ],
);

export const linkThumbTransforms = sqliteTable("link_thumb_transforms", {
  period: text("period").primaryKey(),
  used: integer("used").notNull().default(0),
});

export const unlockCodes = sqliteTable(
  "unlock_codes",
  {
    id: text("id").primaryKey(),
    codeHash: text("code_hash").notNull().unique(),
    tier: text("tier", { enum: ["gold", "crimson"] }).notNull(),
    maxRedemptions: integer("max_redemptions").notNull(),
    redeemedCount: integer("redeemed_count").notNull().default(0),
    expiresAt: instant("expires_at"),
    createdBy: text("created_by").notNull(),
    createdAt: instant("created_at").notNull(),
  },
  () => [
    check("unlock_codes_tier_ck", sql`tier in ('gold','crimson')`),
    check(
      "unlock_codes_uses_ck",
      sql`max_redemptions >= 1 and redeemed_count >= 0 and redeemed_count <= max_redemptions`,
    ),
  ],
);

export const unlockCodeRedemptions = sqliteTable(
  "unlock_code_redemptions",
  {
    id: text("id").primaryKey(),
    codeId: text("code_id")
      .notNull()
      .references(() => unlockCodes.id, { onDelete: "cascade" }),
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    redeemedByOsnProfileId: text("redeemed_by_osn_profile_id"),
    redeemedAt: instant("redeemed_at").notNull(),
  },
  (t) => [
    uniqueIndex("unlock_code_redemptions_code_wedding_uniq").on(t.codeId, t.weddingId),
    index("unlock_code_redemptions_wedding_idx").on(t.weddingId),
  ],
);

export const seatingPlans = sqliteTable(
  "seating_plans",
  {
    id: text("id").primaryKey(),
    weddingId: text("wedding_id").notNull(),
    eventId: text("event_id").notNull(),
    name: text("name").notNull(),
    selected: integer("selected", { mode: "boolean" }).notNull().default(false),
    /** The room's shape, width to length; a trigger holds it to
     *  {@link SEATING_ROOM_RATIOS}. */
    roomRatio: text("room_ratio").notNull().default("3:2"),
    /** The room's real size, both or neither, 400–12,000 cm. */
    roomWidthCm: integer("room_width_cm"),
    roomLengthCm: integer("room_length_cm"),
    createdAt: instant("created_at").notNull(),
    updatedAt: instant("updated_at").notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.eventId, t.weddingId],
      foreignColumns: [events.id, events.weddingId],
    }).onDelete("cascade"),
    uniqueIndex("seating_plans_event_id_uniq").on(t.eventId, t.id),
    uniqueIndex("seating_plans_one_selected_per_event")
      .on(t.eventId)
      .where(sql`selected = 1`),
  ],
);

export const seatingTables = sqliteTable(
  "seating_tables",
  {
    id: text("id").primaryKey(),
    weddingId: text("wedding_id").notNull(),
    eventId: text("event_id").notNull(),
    planId: text("plan_id").references(() => seatingPlans.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    capacity: integer("capacity").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    /** A trigger holds it to {@link SEATING_TABLE_KINDS}. */
    kind: text("kind").notNull().default("round"),
    /** The table's centre from the room's top-left, both or neither; `null`
     *  is not placed yet. */
    xCm: integer("x_cm"),
    yCm: integer("y_cm"),
    rotation: integer("rotation").notNull().default(0),
    /** Chairs on side A of a long table; every long table stores it. Readers
     *  clamp it to the capacity. */
    seatsA: integer("seats_a"),
    /** The last chair-count change's request id: its later statements run
     *  only where its first wrote this. */
    renumberToken: text("renumber_token"),
    createdAt: instant("created_at").notNull(),
    updatedAt: instant("updated_at").notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.eventId, t.weddingId],
      foreignColumns: [events.id, events.weddingId],
    }).onDelete("cascade"),
    uniqueIndex("seating_tables_event_id_uniq").on(t.eventId, t.id),
    uniqueIndex("seating_tables_plan_id_uniq").on(t.planId, t.id),
    check("seating_tables_rotation_ck", sql`rotation BETWEEN 0 AND 359`),
    check("seating_tables_seats_a_ck", sql`seats_a IS NULL OR seats_a BETWEEN 0 AND 100`),
  ],
);

export const seatingAssignments = sqliteTable(
  "seating_assignments",
  {
    tableId: text("table_id").notNull(),
    planId: text("plan_id"),
    eventId: text("event_id").notNull(),
    guestId: text("guest_id").notNull(),
    createdAt: instant("created_at").notNull(),
    /** The guest's chair, from 0, clockwise. `null`, or a chair at or past the
     *  table's capacity, is at the table with no chair yet. */
    seat: integer("seat"),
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
    uniqueIndex("seating_assignments_plan_guest_uniq").on(t.planId, t.guestId),
    index("seating_assignments_event_guest_idx").on(t.eventId, t.guestId),
    check("seating_assignments_seat_ck", sql`seat IS NULL OR seat >= 0`),
  ],
);

/** The room shapes a plan may take, width to length. */
export const SEATING_ROOM_RATIOS = ["1:1", "4:3", "3:2", "16:9", "2:1"] as const;
/** The table shapes a plan may hold: round, long and top. */
export const SEATING_TABLE_KINDS = ["round", "long", "top"] as const;
/** The room features a plan may hold. */
export const SEATING_FEATURE_KINDS = ["dance", "stage", "bar", "doors"] as const;

/** A room feature of a plan's floor: a dance floor, a stage, a bar or doors. */
export const seatingFeatures = sqliteTable(
  "seating_features",
  {
    id: text("id").primaryKey(),
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    planId: text("plan_id")
      .notNull()
      .references(() => seatingPlans.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    xCm: integer("x_cm").notNull(),
    yCm: integer("y_cm").notNull(),
    rotation: integer("rotation").notNull().default(0),
    widthCm: integer("width_cm").notNull(),
    lengthCm: integer("length_cm").notNull(),
    createdAt: instant("created_at").notNull(),
    updatedAt: instant("updated_at").notNull(),
  },
  (t) => [
    index("seating_features_plan_idx").on(t.planId),
    index("seating_features_wedding_idx").on(t.weddingId),
    check("seating_features_kind_ck", sql`kind in ('dance','stage','bar','doors')`),
    check("seating_features_name_ck", sql`length(name) BETWEEN 1 AND 80`),
    check(
      "seating_features_position_ck",
      sql`x_cm BETWEEN 0 AND 12000 AND y_cm BETWEEN 0 AND 12000`,
    ),
    check("seating_features_rotation_ck", sql`rotation BETWEEN 0 AND 359`),
    check(
      "seating_features_size_ck",
      sql`width_cm BETWEEN 50 AND 12000 AND length_cm BETWEEN 50 AND 12000`,
    ),
  ],
);

export const seatingCopyBudget = sqliteTable(
  "seating_copy_budget",
  {
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    day: text("day").notNull(),
    copied: integer("copied").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.day, t.weddingId] }),
    index("seating_copy_budget_wedding_idx").on(t.weddingId),
  ],
);

/**
 * The D1 rows one wedding's room arranging — layout saves, room features,
 * table creates and deletes — has spent on one UTC day, against the API's
 * daily ceiling. `write_token` is the last request's random token, with a
 * reason suffix when that request was refused: a request's writes run only
 * where its own token landed.
 */
export const seatingLayoutBudget = sqliteTable(
  "seating_layout_budget",
  {
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    day: text("day").notNull(),
    spent: integer("spent").notNull().default(0),
    writeToken: text("write_token"),
  },
  (t) => [
    primaryKey({ columns: [t.day, t.weddingId] }),
    index("seating_layout_budget_wedding_idx").on(t.weddingId),
  ],
);

/**
 * What an RSVP question asks for. `text` — a short free answer; `single_choice`
 * — one of the question's options; `yes_no` — a yes or a no; `meal` — one of
 * the question's options, read as the guest's meal by the catering exports. An
 * event holds at most one live `meal` question, and it is always asked per
 * person.
 */
export const RSVP_QUESTION_KINDS = ["text", "single_choice", "yes_no", "meal"] as const;

export type RsvpQuestionKind = (typeof RSVP_QUESTION_KINDS)[number];

/** Whom a question is asked of: each invited person, or the household once. */
export const RSVP_QUESTION_SCOPES = ["person", "household"] as const;

export type RsvpQuestionScope = (typeof RSVP_QUESTION_SCOPES)[number];

/**
 * Who wrote an answer: the guest about themself, the household about another
 * of its people (a plus-one, or a member replying for the household), or an
 * organiser recording a phone or paper reply.
 */
export const RSVP_ANSWER_WRITERS = ["guest", "household", "organiser"] as const;

export type RsvpAnswerWriter = (typeof RSVP_ANSWER_WRITERS)[number];

export const rsvpQuestions = sqliteTable(
  "rsvp_questions",
  {
    id: text("id").primaryKey(),
    weddingId: text("wedding_id").notNull(),
    eventId: text("event_id").notNull(),
    kind: text("kind", { enum: RSVP_QUESTION_KINDS }).notNull(),
    scope: text("scope", { enum: RSVP_QUESTION_SCOPES }).notNull(),
    prompt: text("prompt").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    rev: integer("rev").notNull().default(0),
    retiredAt: instant("retired_at"),
    createdAt: instant("created_at").notNull(),
    updatedAt: instant("updated_at").notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.eventId, t.weddingId],
      foreignColumns: [events.id, events.weddingId],
    }).onDelete("cascade"),
    uniqueIndex("rsvp_questions_event_id_uniq").on(t.eventId, t.id),
    uniqueIndex("rsvp_questions_one_live_meal_per_event")
      .on(t.eventId)
      .where(sql`kind = 'meal' AND retired_at IS NULL`),
    index("rsvp_questions_wedding_idx").on(t.weddingId),
    check("rsvp_questions_kind_ck", sql`kind in ('text','single_choice','yes_no','meal')`),
    check("rsvp_questions_scope_ck", sql`scope in ('person','household')`),
    check("rsvp_questions_meal_scope_ck", sql`kind <> 'meal' OR scope = 'person'`),
  ],
);

export const rsvpQuestionOptions = sqliteTable(
  "rsvp_question_options",
  {
    id: text("id").primaryKey(),
    questionId: text("question_id")
      .notNull()
      .references(() => rsvpQuestions.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    retiredAt: instant("retired_at"),
    createdAt: instant("created_at").notNull(),
  },
  (t) => [uniqueIndex("rsvp_question_options_question_id_uniq").on(t.questionId, t.id)],
);

export const rsvpAnswers = sqliteTable(
  "rsvp_answers",
  {
    questionId: text("question_id").notNull(),
    eventId: text("event_id").notNull(),
    guestId: text("guest_id").notNull(),
    optionId: text("option_id"),
    textValue: text("text_value"),
    boolValue: integer("bool_value", { mode: "boolean" }),
    answeredBy: text("answered_by", { enum: RSVP_ANSWER_WRITERS }).notNull(),
    updatedAt: instant("updated_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.questionId, t.guestId] }),
    foreignKey({
      columns: [t.questionId, t.eventId],
      foreignColumns: [rsvpQuestions.id, rsvpQuestions.eventId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.guestId, t.eventId],
      foreignColumns: [guestEvents.guestId, guestEvents.eventId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.questionId, t.optionId],
      foreignColumns: [rsvpQuestionOptions.questionId, rsvpQuestionOptions.id],
    }),
    index("rsvp_answers_guest_event_idx").on(t.guestId, t.eventId),
    index("rsvp_answers_event_idx").on(t.eventId),
    check("rsvp_answers_answered_by_ck", sql`answered_by in ('guest','household','organiser')`),
    check(
      "rsvp_answers_one_value_ck",
      sql`(option_id IS NOT NULL) + (text_value IS NOT NULL) + (bool_value IS NOT NULL) = 1`,
    ),
  ],
);

export const rsvpHouseholdAnswers = sqliteTable(
  "rsvp_household_answers",
  {
    questionId: text("question_id").notNull(),
    eventId: text("event_id").notNull(),
    familyId: text("family_id")
      .notNull()
      .references(() => families.id, { onDelete: "cascade" }),
    optionId: text("option_id"),
    textValue: text("text_value"),
    boolValue: integer("bool_value", { mode: "boolean" }),
    answeredBy: text("answered_by", { enum: RSVP_ANSWER_WRITERS }).notNull(),
    updatedAt: instant("updated_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.questionId, t.familyId] }),
    foreignKey({
      columns: [t.questionId, t.eventId],
      foreignColumns: [rsvpQuestions.id, rsvpQuestions.eventId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.questionId, t.optionId],
      foreignColumns: [rsvpQuestionOptions.questionId, rsvpQuestionOptions.id],
    }),
    index("rsvp_household_answers_family_event_idx").on(t.familyId, t.eventId),
    check(
      "rsvp_household_answers_answered_by_ck",
      sql`answered_by in ('guest','household','organiser')`,
    ),
    check(
      "rsvp_household_answers_one_value_ck",
      sql`(option_id IS NOT NULL) + (text_value IS NOT NULL) + (bool_value IS NOT NULL) = 1`,
    ),
  ],
);

export const weddingReplayHolds = sqliteTable(
  "wedding_replay_holds",
  {
    weddingId: text("wedding_id")
      .notNull()
      .references(() => weddings.id, { onDelete: "cascade" }),
    since: integer("since").notNull(),
    deletedAt: instant("deleted_at").notNull(),
    placedAt: instant("placed_at").notNull(),
    releasedAt: instant("released_at"),
    key: text("key").notNull().unique(),
  },
  (t) => [primaryKey({ columns: [t.weddingId, t.since] })],
);

/**
 * What cire-api still has to tell the Musubi AI Worker about access that has
 * ended: one person's loans for a wedding, or, where `profile_id` is `''`, the
 * whole wedding. Written in the batch that deletes the seat or the wedding,
 * and deleted once the Worker answers `ok: true`. No foreign key: the row
 * outlives what it names.
 */
export const aiEndings = sqliteTable(
  "ai_endings",
  {
    weddingId: text("wedding_id").notNull(),
    profileId: text("profile_id").notNull(),
    /** Unix milliseconds: when the deletion queued it. */
    queuedAt: integer("queued_at").notNull(),
    /** Unix milliseconds: the last call that did not answer `ok: true`. NULL until one fails. */
    failedAt: integer("failed_at"),
  },
  (t) => [primaryKey({ columns: [t.weddingId, t.profileId] })],
);

/**
 * People and weddings whose data is gone from here, for the Musubi support
 * Worker to forget: a person's tickets, or a wedding's name on the tickets of
 * others. Written in the batch that ends the data, and deleted once the Worker
 * has answered `ok: true` twice, at least an hour apart. No foreign key: the
 * row outlives what it names.
 */
export const supportForgets = sqliteTable(
  "support_forgets",
  {
    kind: text("kind", { enum: ["person", "wedding"] }).notNull(),
    /** A profile's id, or a wedding's. */
    id: text("id").notNull(),
    /**
     * Unix milliseconds: when the data went from here, and not when the
     * Worker was asked. A person's tickets begun by then go, and later ones
     * stay. It is this database's clock, but for a replay after a restore,
     * which writes the time in the deletion's record, by a Worker's clock.
     */
    askedAt: integer("asked_at").notNull(),
    /** Unix milliseconds: the Worker's first `ok: true`. NULL until then. */
    answeredAt: integer("answered_at"),
    /** Unix milliseconds: the last call that did not answer `ok: true`. NULL until one fails, and after the first answer. */
    failedAt: integer("failed_at"),
  },
  (t) => [
    primaryKey({ columns: [t.kind, t.id] }),
    check("support_forgets_kind_ck", sql`kind in ('person','wedding')`),
  ],
);

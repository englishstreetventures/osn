/**
 * Pulse API domain metrics.
 *
 * Single source of truth — every counter/histogram for Pulse lives here.
 * Handlers and services import the recording helpers (`metric*`) and call
 * them at the relevant points. Raw OTel instruments are never used.
 *
 * See `CLAUDE.md` "Observability" section for the full rules.
 */

import {
  BYTE_BUCKETS,
  createCounter,
  createHistogram,
  LATENCY_BUCKETS_SECONDS,
} from "@shared/observability/metrics";
import type {
  DeletionCompletedResult,
  DeletionCompletedSource,
  DeletionPhase,
  EventStatus,
  OriginGuardRejectionReason,
  Result,
} from "@shared/observability/metrics";
import { Effect } from "effect";

import type { ShareSource } from "./lib/shareSource";

/** Canonical metric name consts — grep-able, refactor-safe. */
export const PULSE_METRICS = {
  eventsCreated: "pulse.events.created",
  eventsUpdated: "pulse.events.updated",
  eventsDeleted: "pulse.events.deleted",
  eventsListed: "pulse.events.listed",
  eventsCreateDuration: "pulse.events.create.duration",
  eventStatusTransitions: "pulse.events.status_transitions",
  eventValidationFailures: "pulse.events.validation.failures",
  // RSVP surface (added with the full-event-view feature)
  rsvpUpserted: "pulse.rsvps.upserted",
  rsvpInvitesBatch: "pulse.rsvps.invites.batch",
  rsvpInvitesPerBatch: "pulse.rsvps.invites.per_batch",
  rsvpListed: "pulse.rsvps.listed",
  // Comms blast surface (SMS/email broadcast from organiser)
  commsBlastSent: "pulse.comms.blast.sent",
  commsBlastBodySize: "pulse.comms.blast.body.size",
  // Calendar / ICS
  calendarIcsGenerated: "pulse.calendar.ics.generated",
  calendarEventsFetched: "pulse.calendar.events.fetched",
  // Visibility + access
  eventAccessDenied: "pulse.events.access.denied",
  // Pulse user settings
  settingsUpdated: "pulse.settings.updated",
  // Recurring event series
  seriesCreated: "pulse.series.created",
  seriesUpdated: "pulse.series.updated",
  seriesCancelled: "pulse.series.cancelled",
  seriesInstancesMaterialized: "pulse.series.instances_materialized",
  seriesRruleRejected: "pulse.series.rrule.rejected",
  // Event discovery
  discoverySearched: "pulse.discovery.searched",
  discoverySearchDuration: "pulse.discovery.search.duration",
  discoveryFiltersApplied: "pulse.discovery.filters.applied",
  // Close friends (Pulse-scoped — see services/closeFriends.ts)
  closeFriendsAdded: "pulse.close_friends.added",
  closeFriendsRemoved: "pulse.close_friends.removed",
  closeFriendsListed: "pulse.close_friends.listed",
  closeFriendsListSize: "pulse.close_friends.list.size",
  closeFriendsBatchSize: "pulse.close_friends.batch.size",
  // Share-attribution surface — outbound share intents, inbound exposures
  // (event-page loads via a sourced URL), and the per-source RSVP
  // attribution counters that organisers use to compare platforms.
  shareInvoked: "pulse.events.share.invoked",
  shareExposure: "pulse.events.share.exposure",
  rsvpAttributionFirst: "pulse.rsvps.attribution.first",
  rsvpAttributionLast: "pulse.rsvps.attribution.last",
  // Venue surfaces (programme + lineup)
  venueDetailRequests: "pulse.venue.detail.requests",
  venueDetailDuration: "pulse.venue.detail.duration",
  venueEventsListed: "pulse.venue.events.listed",
  venueLineupListed: "pulse.venue.lineup.listed",
  // First-run onboarding (account-keyed; see services/onboarding.ts)
  onboardingStatusFetched: "pulse.onboarding.status.fetched",
  onboardingCompleted: "pulse.onboarding.completed",
  onboardingInterestsSelected: "pulse.onboarding.interests.selected",
  onboardingProfileAccountResolved: "pulse.onboarding.profile_account.resolved",
  // Pulse → osn-api app-enrollment JOIN callback, fired once on first
  // onboarding completion (mirrors the leave-side deletion callback).
  onboardingEnrollmentNotify: "pulse.onboarding.enrollment_notify",
  // Flow B — leave-Pulse account erasure
  accountDeletionRequested: "pulse.account.deletion.requested",
  accountDeletionCompleted: "pulse.account.deletion.completed",
  accountDeletionDuration: "pulse.account.deletion.duration",
  accountDeletionEnrollmentNotify: "pulse.account.deletion.enrollment_notify",
  hostCancelledEvents: "pulse.events.host_cancelled",
  hostCancelledHardDeleted: "pulse.events.host_cancelled.hard_delete",
  // Per-user write rate limiting (W4 — events/RSVP/invite/blast/series/close-friends)
  writeRateLimited: "pulse.write.rate_limited",
  // Browser sign-in: the OSN OIDC redirect flow and the session cookie it mints
  webSessionCreated: "pulse.web_session.created",
  webSessionSwept: "pulse.web_session.swept",
  webSessionProfileRefreshed: "pulse.web_session.profile_refreshed",
  oidcLogin: "pulse.oidc.login",
  // Which credential authenticated a request — bearer (native app) or cookie (web)
  callerAuth: "pulse.caller.auth",
  // CSRF origin guard over the cookie-authenticated surface
  originGuardRejections: "pulse.origin_guard.rejections",
} as const;

// ---------------------------------------------------------------------------
// Attribute shapes — bounded string-literal unions ONLY.
// TypeScript rejects unknown keys, so cardinality is enforced at compile time.
// ---------------------------------------------------------------------------

/**
 * Closed set of authenticated write surfaces guarded by a per-user
 * rate limiter (W4). Bounded so the `pulse.write.rate_limited` counter's
 * `endpoint` attribute can never be inflated by a crafted value — same
 * discipline as `AuthRateLimitedEndpoint` in `osn/api`. Extend the union
 * when a new per-user-limited write endpoint is added.
 */
export type PulseWriteEndpoint =
  | "event_create"
  | "event_update"
  | "rsvp_upsert"
  | "event_invite"
  | "comms_blast"
  | "series_create"
  | "series_update"
  | "close_friend_mutate";

type WriteRateLimitedAttrs = {
  endpoint: PulseWriteEndpoint;
};

/**
 * Closed set of event categories allowed as a metric attribute value.
 * Free-text categories supplied by users (see `InsertEventSchema`) are
 * bucketed into `"other"` by `bucketCategory()` below so metric
 * cardinality cannot be inflated by crafted `category` strings.
 * Extend this list as new first-class categories are added.
 */
const ALLOWED_CATEGORIES = [
  "none",
  "music",
  "food",
  "sports",
  "arts",
  "tech",
  "community",
  "education",
  "social",
  "nightlife",
  "outdoor",
  "family",
  "other",
] as const;

type AllowedCategory = (typeof ALLOWED_CATEGORIES)[number];

const CATEGORY_SET: ReadonlySet<string> = new Set(ALLOWED_CATEGORIES);

/**
 * Map a raw user-supplied category string to the closed `AllowedCategory`
 * union. Values outside the allow-list collapse to `"other"`; `null`
 * collapses to `"none"`. This is the ONLY way to record a Pulse metric
 * that includes a category attribute.
 */
const bucketCategory = (raw: string | null): AllowedCategory => {
  if (raw === null) return "none";
  const normalised = raw.toLowerCase();
  return (CATEGORY_SET.has(normalised) ? normalised : "other") as AllowedCategory;
};

type EventsCreatedAttrs = {
  /** Bounded category bucket — see `bucketCategory`. */
  category: AllowedCategory;
  /** Whether the event had an explicit end time. */
  has_end_time: "true" | "false";
};

type EventsSimpleAttrs = {
  result: Result;
};

type EventsListedAttrs = {
  scope: "all" | "today";
  result_empty: "true" | "false";
};

type EventsStatusTransitionAttrs = {
  from: EventStatus;
  to: EventStatus;
};

/**
 * `system_cancelled`: the organiser tried to change an event the erasure flow
 * owns (cancelled because the host left, or scheduled for hard delete).
 * `status_not_settable`: a status that is only ever derived on read.
 */
type EventsValidationFailureReason =
  | "schema"
  | "past_start_time"
  | "duration_exceeds_max"
  | "system_cancelled"
  | "status_not_settable";

type EventsValidationFailureAttrs = {
  operation: "create" | "update";
  reason: EventsValidationFailureReason;
};

// --- RSVP ---

/** Bounded RSVP status union — matches `RsvpStatus` + the organiser-side `"invited"` row. */
type RsvpStatus = "going" | "maybe" | "not_going" | "invited";

type RsvpUpsertedAttrs = {
  /** Terminal status after the upsert. */
  status: RsvpStatus;
  /** `true` for the first-ever RSVP on this (event,user) pair; `false` for updates. */
  is_first_rsvp: "true" | "false";
  /** Result class — covers gating errors like NotInvited, validation, etc. */
  result: Result;
};

type RsvpInviteBatchAttrs = {
  result: Result;
};

type RsvpListedAttrs = {
  /**
   * Which status bucket was queried. `"invited"` is the organiser-only
   * lookup; all others are public-ish (subject to the attendance-visibility
   * filter).
   */
  status_filter: RsvpStatus | "all";
  result_empty: "true" | "false";
};

// --- Comms (organiser blast) ---

type CommsChannel = "sms" | "email";

type CommsBlastSentAttrs = {
  channel: CommsChannel;
  result: Result;
};

type CommsBlastBodySizeAttrs = {
  channel: CommsChannel;
};

// --- Calendar / ICS ---

type CalendarIcsAttrs = {
  result: Result;
};

type CalendarEventsFetchedAttrs = {
  /** Whether the viewer's agenda came back empty. */
  result_empty: "true" | "false";
};

// --- Access gate (visibility enforcement) ---

/**
 * Bucketed reason an event access was denied. Low-cardinality by design —
 * all unknown reasons collapse to `"other"`. Driven by the `canViewEvent`
 * / `loadVisibleEvent` gate in `services/eventAccess.ts`.
 */
type EventAccessDeniedReason = "not_found" | "private_anonymous" | "private_no_rsvp" | "other";

type EventAccessDeniedAttrs = {
  /** Which direct-fetch surface the denial happened on. */
  surface: "get" | "ics" | "comms" | "rsvps" | "rsvps_counts" | "lineup";
  reason: EventAccessDeniedReason;
};

// --- Pulse user settings ---

type SettingsUpdatedAttrs = {
  field: "attendance_visibility";
  result: Result;
};

// --- Recurring event series ---

/** Scope of a series-level update operation. */
type SeriesUpdateScope = "this_only" | "this_and_following" | "all_future";

/** Trigger that caused a materialization batch to run. */
type SeriesMaterializeTrigger = "create" | "extend_window";

/** Bucketed reason an RRULE was rejected. All unknown reasons collapse to `"parse_error"`. */
type SeriesRruleRejectReason =
  | "unsupported_freq"
  | "too_many_instances"
  | "missing_termination"
  | "parse_error";

type SeriesCreatedAttrs = {
  /** Bounded category bucket — see `bucketCategory`. */
  category: AllowedCategory;
  /** Whether an `UNTIL` bound was provided. */
  has_until: "true" | "false";
};

type SeriesUpdatedAttrs = {
  scope: SeriesUpdateScope;
  result: Result;
};

type SeriesCancelledAttrs = {
  result: Result;
};

type SeriesMaterializedAttrs = {
  trigger: SeriesMaterializeTrigger;
  result: Result;
};

type SeriesRruleRejectedAttrs = {
  reason: SeriesRruleRejectReason;
};

// --- Discovery ---

/** Which filter dimensions the caller engaged in a single discovery query. */
type DiscoveryDimension = "category" | "datetime" | "location" | "friends" | "price";

type DiscoverySearchedAttrs = {
  scope: "public" | "authenticated";
  friends_only: "true" | "false";
  has_location_filter: "true" | "false";
  has_price_filter: "true" | "false";
  result_empty: "true" | "false";
};

type DiscoverySearchDurationAttrs = {
  result: Result;
};

type DiscoveryFilterAppliedAttrs = {
  dimension: DiscoveryDimension;
};

// --- Close friends (Pulse-scoped) ---

/** Bounded outcome for an add operation. Cardinality is fixed by design. */
type CloseFriendAddResult = "ok" | "duplicate" | "self" | "not_eligible" | "error";

/** Bounded outcome for a remove operation. */
type CloseFriendRemoveResult = "ok" | "not_found" | "error";

type CloseFriendsAddedAttrs = { result: CloseFriendAddResult };
type CloseFriendsRemovedAttrs = { result: CloseFriendRemoveResult };
type CloseFriendsListedAttrs = { result_empty: "true" | "false" };

// --- Share attribution ---

// Bounded share-source union — imported type-only so the metric attribute
// type stays the single source of truth in `lib/shareSource.ts` without
// pulling that module's runtime (Effect Schema / TypeBox) into metrics.
// `import type` is erased at compile time, so there is no runtime coupling.

/**
 * Surface that emitted the share / exposure event. Single value today
 * (`event_detail`) but kept as an enum so future surfaces — e.g. an
 * Explore-card share — slot in without widening cardinality.
 */
type ShareSurface = "event_detail";

type ShareInvokedAttrs = {
  source: ShareSource;
  surface: ShareSurface;
};

type ShareExposureAttrs = {
  source: ShareSource;
  surface: ShareSurface;
};

type RsvpAttributionFirstAttrs = {
  source: ShareSource;
};

type RsvpAttributionLastAttrs = {
  source: ShareSource;
};

// --- Venues ---

/**
 * Venue kinds bucketed for cardinality control. Free-text `venues.kind`
 * values outside this list collapse to `"other"` — same pattern as
 * `bucketCategory()` above.
 */
const ALLOWED_VENUE_KINDS = ["club", "bar", "warehouse", "outdoor", "theatre", "other"] as const;
type AllowedVenueKind = (typeof ALLOWED_VENUE_KINDS)[number];
const VENUE_KIND_SET: ReadonlySet<string> = new Set(ALLOWED_VENUE_KINDS);

/**
 * Map a raw venues.kind value to the closed `AllowedVenueKind` union so
 * an attacker (or a careless seed) can't inflate metric cardinality with
 * crafted kind values.
 */
const bucketVenueKind = (raw: string | null): AllowedVenueKind => {
  if (raw === null) return "other";
  const normalised = raw.toLowerCase();
  return (VENUE_KIND_SET.has(normalised) ? normalised : "other") as AllowedVenueKind;
};

type VenueDetailAttrs = {
  /** Bounded venue-kind bucket — see `bucketVenueKind`. Use "unknown" for not-found. */
  kind: AllowedVenueKind | "unknown";
  result: Result;
};

type VenueEventsListedAttrs = {
  scope: "upcoming" | "past" | "all";
  result_empty: "true" | "false";
};

type VenueLineupListedAttrs = {
  result_empty: "true" | "false";
};

// --- Onboarding ---

/** Bucketed permission outcome. Mirrors `notifications_perm` / `location_perm`. */
type PermOutcome = "granted" | "denied" | "prompt" | "unsupported";

/** Bucketed selection size for the interest-picker step. */
type InterestsBucket = "0" | "1-3" | "4-6" | "7-8";

type OnboardingStatusFetchedAttrs = {
  /** Whether this account had ever finished onboarding before this fetch. */
  completed: "true" | "false";
};

type OnboardingCompletedAttrs = {
  result: Result;
  notifications_opt_in: "true" | "false";
  event_reminders_opt_in: "true" | "false";
  notifications_perm: PermOutcome;
  location_perm: PermOutcome;
  interests_bucket: InterestsBucket;
};

type OnboardingProfileAccountResolvedAttrs = {
  /** `cache` = mapping table hit; `bridge` = S2S call to osn/api. */
  source: "cache" | "bridge";
  result: Result;
};

// ---------------------------------------------------------------------------
// Counters / histograms
// ---------------------------------------------------------------------------

const eventsCreated = createCounter<EventsCreatedAttrs>({
  name: PULSE_METRICS.eventsCreated,
  description: "Events successfully created",
  unit: "{event}",
});

const eventsUpdated = createCounter<EventsSimpleAttrs>({
  name: PULSE_METRICS.eventsUpdated,
  description: "Event updates, by outcome",
  unit: "{event}",
});

const eventsDeleted = createCounter<EventsSimpleAttrs>({
  name: PULSE_METRICS.eventsDeleted,
  description: "Event deletions, by outcome",
  unit: "{event}",
});

const eventsListed = createCounter<EventsListedAttrs>({
  name: PULSE_METRICS.eventsListed,
  description: "Event list queries, by scope and whether any results were returned",
  unit: "{query}",
});

const eventsCreateDuration = createHistogram<EventsSimpleAttrs>({
  name: PULSE_METRICS.eventsCreateDuration,
  description: "createEvent service latency (includes DB insert + re-read)",
  unit: "s",
  boundaries: LATENCY_BUCKETS_SECONDS,
});

const eventStatusTransitions = createCounter<EventsStatusTransitionAttrs>({
  name: PULSE_METRICS.eventStatusTransitions,
  description: "Event auto-status transitions (on-read lifecycle)",
  unit: "{transition}",
});

const eventValidationFailures = createCounter<EventsValidationFailureAttrs>({
  name: PULSE_METRICS.eventValidationFailures,
  description: "Event create/update validation failures",
  unit: "{failure}",
});

// --- RSVP instruments ---

const rsvpUpserted = createCounter<RsvpUpsertedAttrs>({
  name: PULSE_METRICS.rsvpUpserted,
  description: "RSVP upserts (first-create or status-change) by terminal status",
  unit: "{rsvp}",
});

const rsvpInvitesBatch = createCounter<RsvpInviteBatchAttrs>({
  name: PULSE_METRICS.rsvpInvitesBatch,
  description: "Organiser invite batches sent, by outcome",
  unit: "{batch}",
});

const rsvpInvitesPerBatch = createHistogram<RsvpInviteBatchAttrs>({
  name: PULSE_METRICS.rsvpInvitesPerBatch,
  description: "Distribution of invite batch sizes (users invited per call)",
  unit: "{invite}",
  // Tuned for invite batches: 1…MAX_EVENT_GUESTS (=1000). Buckets
  // emphasise the small-batch end because most invite flows are per-
  // group-chat (~5-50) rather than mass mail-merge.
  boundaries: [1, 5, 10, 25, 50, 100, 250, 500, 1000],
});

const rsvpListed = createCounter<RsvpListedAttrs>({
  name: PULSE_METRICS.rsvpListed,
  description: "RSVP list queries, by status filter and whether any rows were returned",
  unit: "{query}",
});

// --- Comms blast instruments ---

const commsBlastSent = createCounter<CommsBlastSentAttrs>({
  name: PULSE_METRICS.commsBlastSent,
  description: "Organiser comms blasts recorded, one counter inc per channel per blast",
  unit: "{blast}",
});

const commsBlastBodySize = createHistogram<CommsBlastBodySizeAttrs>({
  name: PULSE_METRICS.commsBlastBodySize,
  description: "Blast body length in bytes (capped at 1600 by the schema)",
  unit: "By",
  boundaries: BYTE_BUCKETS,
});

// --- Calendar / ICS ---

const calendarIcsGenerated = createCounter<CalendarIcsAttrs>({
  name: PULSE_METRICS.calendarIcsGenerated,
  description: "ICS calendar files generated via `buildIcs`",
  unit: "{file}",
});

const calendarEventsFetched = createCounter<CalendarEventsFetchedAttrs>({
  name: PULSE_METRICS.calendarEventsFetched,
  description: "Personal calendar agenda reads, by whether any events were returned",
  unit: "{query}",
});

// --- Access gate ---

const eventAccessDenied = createCounter<EventAccessDeniedAttrs>({
  name: PULSE_METRICS.eventAccessDenied,
  description: "Direct-fetch event access denials (visibility gate) — a spike is a probing signal",
  unit: "{denial}",
});

// --- Pulse user settings ---

const settingsUpdated = createCounter<SettingsUpdatedAttrs>({
  name: PULSE_METRICS.settingsUpdated,
  description: "Pulse user settings updates by field and outcome",
  unit: "{update}",
});

// ---------------------------------------------------------------------------
// Public recording helpers — the ONLY way Pulse code should emit metrics.
// ---------------------------------------------------------------------------

export const metricEventCreated = (category: string | null, hasEndTime: boolean): void =>
  eventsCreated.inc({
    category: bucketCategory(category),
    has_end_time: hasEndTime ? "true" : "false",
  });

export const metricEventUpdated = (result: Result): void => eventsUpdated.inc({ result });

export const metricEventDeleted = (result: Result): void => eventsDeleted.inc({ result });

export const metricEventsListed = (scope: "all" | "today", resultCount: number): void =>
  eventsListed.inc({ scope, result_empty: resultCount === 0 ? "true" : "false" });

export const metricEventCreateDuration = (durationSeconds: number, result: Result): void =>
  eventsCreateDuration.record(durationSeconds, { result });

export const metricEventStatusTransition = (from: EventStatus, to: EventStatus): void =>
  eventStatusTransitions.inc({ from, to });

/**
 * Batch variant for the grouped status-transition writer:
 * one bulk `UPDATE … WHERE id IN (…)` per (from → to) group records the
 * whole group in a single `add(count)` so the counter's per-event
 * semantics are preserved without N individual increments.
 */
export const metricEventStatusTransitionBatch = (
  from: EventStatus,
  to: EventStatus,
  count: number,
): void => eventStatusTransitions.add(count, { from, to });

export const metricEventValidationFailure = (
  operation: "create" | "update",
  reason: EventsValidationFailureReason,
): void => eventValidationFailures.inc({ operation, reason });

// --- RSVP recording helpers ---

export const metricRsvpUpserted = (
  status: RsvpStatus,
  isFirstRsvp: boolean,
  result: Result,
): void =>
  rsvpUpserted.inc({
    status,
    is_first_rsvp: isFirstRsvp ? "true" : "false",
    result,
  });

export const metricRsvpInviteBatch = (batchSize: number, result: Result): void => {
  rsvpInvitesBatch.inc({ result });
  // Only record the histogram on success — failed batches are not
  // meaningful for the size distribution.
  if (result === "ok") rsvpInvitesPerBatch.record(batchSize, { result });
};

export const metricRsvpListed = (statusFilter: RsvpStatus | "all", resultCount: number): void =>
  rsvpListed.inc({
    status_filter: statusFilter,
    result_empty: resultCount === 0 ? "true" : "false",
  });

// --- Comms blast recording helpers ---

export const metricCommsBlastSent = (
  channel: CommsChannel,
  bodyBytes: number,
  result: Result,
): void => {
  commsBlastSent.inc({ channel, result });
  // Only record size for successful blasts to keep the histogram
  // meaningful — error-path payloads can be malformed.
  if (result === "ok") commsBlastBodySize.record(bodyBytes, { channel });
};

// --- Calendar recording helper ---

export const metricCalendarIcsGenerated = (result: Result): void =>
  calendarIcsGenerated.inc({ result });

export const metricCalendarListed = (resultCount: number): void =>
  calendarEventsFetched.inc({ result_empty: resultCount === 0 ? "true" : "false" });

// --- Access gate recording helper ---

export const metricEventAccessDenied = (
  surface: "get" | "ics" | "comms" | "rsvps" | "rsvps_counts" | "lineup",
  reason: EventAccessDeniedReason,
): void => eventAccessDenied.inc({ surface, reason });

// --- Settings recording helper ---

export const metricSettingsUpdated = (field: "attendance_visibility", result: Result): void =>
  settingsUpdated.inc({ field, result });

// --- Series instruments ---

const seriesCreated = createCounter<SeriesCreatedAttrs>({
  name: PULSE_METRICS.seriesCreated,
  description: "Recurring event series created",
  unit: "{series}",
});

const seriesUpdated = createCounter<SeriesUpdatedAttrs>({
  name: PULSE_METRICS.seriesUpdated,
  description: "Series-level update operations, by scope and outcome",
  unit: "{update}",
});

const seriesCancelled = createCounter<SeriesCancelledAttrs>({
  name: PULSE_METRICS.seriesCancelled,
  description: "Series cancellations (sets status=cancelled and cancels future instances)",
  unit: "{cancellation}",
});

const seriesInstancesMaterialized = createHistogram<SeriesMaterializedAttrs>({
  name: PULSE_METRICS.seriesInstancesMaterialized,
  description: "Instances produced per materialization batch",
  unit: "{instance}",
  // Weekly series tends to produce 12–52; monthly 6–12. Buckets emphasise
  // the small-to-medium end; long tail caught by the last bucket.
  boundaries: [1, 4, 12, 26, 52, 104, 260],
});

const seriesRruleRejected = createCounter<SeriesRruleRejectedAttrs>({
  name: PULSE_METRICS.seriesRruleRejected,
  description: "RRULE inputs rejected by the series parser, by bucketed reason",
  unit: "{rejection}",
});

export const metricSeriesCreated = (category: string | null, hasUntil: boolean): void =>
  seriesCreated.inc({
    category: bucketCategory(category),
    has_until: hasUntil ? "true" : "false",
  });

export const metricSeriesUpdated = (scope: SeriesUpdateScope, result: Result): void =>
  seriesUpdated.inc({ scope, result });

export const metricSeriesCancelled = (result: Result): void => seriesCancelled.inc({ result });

export const metricSeriesInstancesMaterialized = (
  count: number,
  trigger: SeriesMaterializeTrigger,
  result: Result,
): void => seriesInstancesMaterialized.record(count, { trigger, result });

export const metricSeriesRruleRejected = (reason: SeriesRruleRejectReason): void =>
  seriesRruleRejected.inc({ reason });

// --- Discovery instruments ---

const discoverySearched = createCounter<DiscoverySearchedAttrs>({
  name: PULSE_METRICS.discoverySearched,
  description: "Event discovery queries, by scope + which filter classes were engaged",
  unit: "{query}",
});

const discoverySearchDuration = createHistogram<DiscoverySearchDurationAttrs>({
  name: PULSE_METRICS.discoverySearchDuration,
  description: "discoverEvents service latency (includes bbox prefilter + haversine + friends)",
  unit: "s",
  boundaries: LATENCY_BUCKETS_SECONDS,
});

const discoveryFiltersApplied = createCounter<DiscoveryFilterAppliedAttrs>({
  name: PULSE_METRICS.discoveryFiltersApplied,
  description: "Per-dimension filter usage — one inc per engaged dimension per query",
  unit: "{filter}",
});

export const metricDiscoverySearched = (attrs: DiscoverySearchedAttrs): void =>
  discoverySearched.inc(attrs);

export const metricDiscoverySearchDuration = (durationSeconds: number, result: Result): void =>
  discoverySearchDuration.record(durationSeconds, { result });

export const metricDiscoveryFilterApplied = (dimension: DiscoveryDimension): void =>
  discoveryFiltersApplied.inc({ dimension });

// --- Close friends instruments ---

const closeFriendsAdded = createCounter<CloseFriendsAddedAttrs>({
  name: PULSE_METRICS.closeFriendsAdded,
  description: "Close-friend add operations on the Pulse-scoped list, by outcome",
  unit: "{operation}",
});

const closeFriendsRemoved = createCounter<CloseFriendsRemovedAttrs>({
  name: PULSE_METRICS.closeFriendsRemoved,
  description: "Close-friend remove operations on the Pulse-scoped list, by outcome",
  unit: "{operation}",
});

const closeFriendsListed = createCounter<CloseFriendsListedAttrs>({
  name: PULSE_METRICS.closeFriendsListed,
  description:
    "Close-friend list reads on the Pulse-scoped list, by whether any rows were returned",
  unit: "{query}",
});

const closeFriendsListSize = createHistogram<Record<never, never>>({
  name: PULSE_METRICS.closeFriendsListSize,
  description: "Distribution of close-friend list sizes returned by listCloseFriends",
  unit: "{friend}",
  // Most lists are tiny (Instagram averages 10–50). Long tail caught by 500/1000.
  boundaries: [0, 1, 5, 10, 25, 50, 100, 250, 500, 1000],
});

const closeFriendsBatchSize = createHistogram<Record<never, never>>({
  name: PULSE_METRICS.closeFriendsBatchSize,
  description: "Distribution of input batch sizes to getCloseFriendsOfBatch",
  unit: "{profile}",
  boundaries: [0, 1, 5, 10, 25, 50, 100, 250, 500, 1000],
});

export const metricCloseFriendAdded = (result: CloseFriendAddResult): void =>
  closeFriendsAdded.inc({ result });

export const metricCloseFriendRemoved = (result: CloseFriendRemoveResult): void =>
  closeFriendsRemoved.inc({ result });

export const metricCloseFriendsListed = (size: number): void => {
  closeFriendsListed.inc({ result_empty: size === 0 ? "true" : "false" });
  closeFriendsListSize.record(size, {});
};

export const metricCloseFriendsBatchSize = (size: number): void =>
  closeFriendsBatchSize.record(size, {});

// --- Share / attribution instruments ---

const shareInvoked = createCounter<ShareInvokedAttrs>({
  name: PULSE_METRICS.shareInvoked,
  description: "Outbound share intents fired from a Pulse surface, by destination platform",
  unit: "{share}",
});

const shareExposure = createCounter<ShareExposureAttrs>({
  name: PULSE_METRICS.shareExposure,
  description:
    "Inbound event-page exposures via a sourced URL (?source=…), by platform — counts views, not RSVPs",
  unit: "{view}",
});

const rsvpAttributionFirst = createCounter<RsvpAttributionFirstAttrs>({
  name: PULSE_METRICS.rsvpAttributionFirst,
  description: "First-touch RSVP attribution — incs once per RSVP when share_source_first is set",
  unit: "{rsvp}",
});

const rsvpAttributionLast = createCounter<RsvpAttributionLastAttrs>({
  name: PULSE_METRICS.rsvpAttributionLast,
  description:
    "Last-touch RSVP attribution — incs every time share_source_last changes (per-source most-recent touch)",
  unit: "{touch}",
});

export const metricShareInvoked = (source: ShareSource, surface: ShareSurface): void =>
  shareInvoked.inc({ source, surface });

export const metricShareExposure = (source: ShareSource, surface: ShareSurface): void =>
  shareExposure.inc({ source, surface });

export const metricRsvpAttributionFirst = (source: ShareSource): void =>
  rsvpAttributionFirst.inc({ source });

export const metricRsvpAttributionLast = (source: ShareSource): void =>
  rsvpAttributionLast.inc({ source });

// --- Venue instruments ---

const venueDetailRequests = createCounter<VenueDetailAttrs>({
  name: PULSE_METRICS.venueDetailRequests,
  description: "Venue detail page (GET /venues/:id) requests, by kind + outcome",
  unit: "{request}",
});

const venueDetailDuration = createHistogram<VenueDetailAttrs>({
  name: PULSE_METRICS.venueDetailDuration,
  description: "getVenue service latency",
  unit: "s",
  boundaries: LATENCY_BUCKETS_SECONDS,
});

const venueEventsListed = createCounter<VenueEventsListedAttrs>({
  name: PULSE_METRICS.venueEventsListed,
  description: "Venue programme list reads, by scope + whether any rows were returned",
  unit: "{query}",
});

const venueLineupListed = createCounter<VenueLineupListedAttrs>({
  name: PULSE_METRICS.venueLineupListed,
  description: "Event lineup list reads, by whether any slots were returned",
  unit: "{query}",
});

export const metricVenueDetail = (
  kind: string | null,
  result: Result,
  durationSeconds: number,
): void => {
  const bucketed = result === "ok" ? bucketVenueKind(kind) : ("unknown" as const);
  const attrs = { kind: bucketed, result } satisfies VenueDetailAttrs;
  venueDetailRequests.inc(attrs);
  venueDetailDuration.record(durationSeconds, attrs);
};

export const metricVenueEventsListed = (
  scope: "upcoming" | "past" | "all",
  resultCount: number,
): void =>
  venueEventsListed.inc({
    scope,
    result_empty: resultCount === 0 ? "true" : "false",
  });

export const metricVenueLineupListed = (resultCount: number): void =>
  venueLineupListed.inc({
    result_empty: resultCount === 0 ? "true" : "false",
  });

// --- Onboarding instruments ---

const onboardingStatusFetched = createCounter<OnboardingStatusFetchedAttrs>({
  name: PULSE_METRICS.onboardingStatusFetched,
  description: "Onboarding status reads (GET /me/onboarding) by completion state",
  unit: "{fetch}",
});

const onboardingCompleted = createCounter<OnboardingCompletedAttrs>({
  name: PULSE_METRICS.onboardingCompleted,
  description: "POST /me/onboarding/complete outcomes",
  unit: "{completion}",
});

const onboardingInterestsSelected = createHistogram<Record<never, never>>({
  name: PULSE_METRICS.onboardingInterestsSelected,
  description: "Number of interest categories selected at onboarding completion",
  unit: "{interest}",
  boundaries: [0, 1, 2, 3, 4, 5, 6, 7, 8],
});

const onboardingProfileAccountResolved = createCounter<OnboardingProfileAccountResolvedAttrs>({
  name: PULSE_METRICS.onboardingProfileAccountResolved,
  description: "profileId → accountId resolutions, by source (cache or S2S bridge)",
  unit: "{resolution}",
});

const onboardingEnrollmentNotify = createCounter<EnrollmentNotifyAttrs>({
  name: PULSE_METRICS.onboardingEnrollmentNotify,
  description: "Pulse → osn-api enrollment-join callback outcomes (first onboarding completion)",
  unit: "{call}",
});

/** Bucket a raw count into the closed `InterestsBucket` union. */
const bucketInterests = (count: number): InterestsBucket => {
  if (count <= 0) return "0";
  if (count <= 3) return "1-3";
  if (count <= 6) return "4-6";
  return "7-8";
};

export const metricOnboardingStatusFetched = (completed: boolean): void =>
  onboardingStatusFetched.inc({ completed: completed ? "true" : "false" });

export const metricOnboardingCompleted = (params: {
  result: Result;
  notificationsOptIn: boolean;
  eventRemindersOptIn: boolean;
  notificationsPerm: PermOutcome;
  locationPerm: PermOutcome;
  interestsCount: number;
}): void => {
  onboardingCompleted.inc({
    result: params.result,
    notifications_opt_in: params.notificationsOptIn ? "true" : "false",
    event_reminders_opt_in: params.eventRemindersOptIn ? "true" : "false",
    notifications_perm: params.notificationsPerm,
    location_perm: params.locationPerm,
    interests_bucket: bucketInterests(params.interestsCount),
  });
  if (params.result === "ok") {
    onboardingInterestsSelected.record(params.interestsCount, {});
  }
};

export const metricOnboardingProfileAccountResolved = (
  source: "cache" | "bridge",
  result: Result,
): void => onboardingProfileAccountResolved.inc({ source, result });

export const metricOnboardingEnrollmentNotify = (result: Result): void =>
  onboardingEnrollmentNotify.inc({ result });

// ---------------------------------------------------------------------------
// Account deletion (Flow B — leave Pulse)
// ---------------------------------------------------------------------------

type AccountDeletionRequestedAttrs = {
  result: "ok" | "already_pending" | "step_up_failed" | "rate_limited" | "error";
};
type AccountDeletionCompletedAttrs = {
  result: DeletionCompletedResult;
  source: DeletionCompletedSource;
};
type AccountDeletionDurationAttrs = { phase: DeletionPhase; result: "ok" | "error" };
type EnrollmentNotifyAttrs = { result: Result };
/** `abandoned`: a leave job hard-deleted before osn-api confirmed the leave. */
type LeaveNotifyAttrs = { result: Result | "abandoned" };
type HostCancelledAttrs = { result: Result };

const accountDeletionRequested = createCounter<AccountDeletionRequestedAttrs>({
  name: PULSE_METRICS.accountDeletionRequested,
  description: "Pulse leave-account request attempts",
  unit: "{request}",
});

const accountDeletionCompleted = createCounter<AccountDeletionCompletedAttrs>({
  name: PULSE_METRICS.accountDeletionCompleted,
  description: "Pulse leave-account lifecycle events",
  unit: "{event}",
});

const accountDeletionDuration = createHistogram<AccountDeletionDurationAttrs>({
  name: PULSE_METRICS.accountDeletionDuration,
  description: "Pulse leave-account phase duration",
  unit: "s",
  boundaries: LATENCY_BUCKETS_SECONDS,
});

const accountDeletionEnrollmentNotify = createCounter<LeaveNotifyAttrs>({
  name: PULSE_METRICS.accountDeletionEnrollmentNotify,
  description:
    "Pulse → osn-api enrollment-leave notices: each call ok or error, and each leave job hard-deleted before osn-api confirmed it (abandoned)",
  unit: "{event}",
});

const hostCancelledEvents = createCounter<HostCancelledAttrs>({
  name: PULSE_METRICS.hostCancelledEvents,
  description: "Hosted events transitioned into the 14-day public-cancellation window",
  unit: "{event}",
});

const hostCancelledHardDeleted = createCounter<HostCancelledAttrs>({
  name: PULSE_METRICS.hostCancelledHardDeleted,
  description: "Hosted events hard-deleted by the cancellation sweeper",
  unit: "{event}",
});

export const metricPulseAccountDeletionRequested = (
  result: AccountDeletionRequestedAttrs["result"],
): void => accountDeletionRequested.inc({ result });

export const metricPulseAccountDeletionCompleted = (
  result: DeletionCompletedResult,
  source: DeletionCompletedSource,
): void => accountDeletionCompleted.inc({ result, source });

export const metricPulseEnrollmentNotify = (result: LeaveNotifyAttrs["result"]): void =>
  accountDeletionEnrollmentNotify.inc({ result });

export const metricPulseHostCancelled = (result: Result): void =>
  hostCancelledEvents.inc({ result });

export const metricPulseHostCancelledHardDelete = (result: Result): void =>
  hostCancelledHardDeleted.inc({ result });

// --- Per-user write rate limiting (W4) ---

const writeRateLimited = createCounter<WriteRateLimitedAttrs>({
  name: PULSE_METRICS.writeRateLimited,
  description:
    "Authenticated write requests rejected by the per-user rate limiter (429), by endpoint — a spike signals abuse or a runaway client",
  unit: "{rejection}",
});

export const metricWriteRateLimited = (endpoint: PulseWriteEndpoint): void =>
  writeRateLimited.inc({ endpoint });

// --- Browser sign-in (OSN OIDC redirect flow + the Pulse web session) ---

type WebSessionCreatedAttrs = { result: "ok" | "error" };
type WebSessionSweptAttrs = { result: "ok" | "error" };
/**
 * A web session's profile columns asked of OSN again. `ok` — OSN answered;
 * `unavailable` — it did not (an error, the wait running out, an unknown
 * profile) and the stored columns stand. A write that fails afterwards is its
 * own error log line, not an outcome here.
 */
type WebSessionProfileRefreshedAttrs = { result: "ok" | "unavailable" };

/**
 * Which leg of the OIDC redirect flow ended, and how. Closed set — never carry
 * a client id, profile id, or the provider's error string, all of which are
 * unbounded. Mirrors cire's `OidcLoginOutcome`.
 *
 * `start` — we redirected the browser to the OSN authorize endpoint.
 * `callback_ok` — the code exchanged, the ID token verified, a session exists.
 * `provider_error` — OSN handed us back an `error=` instead of a code.
 * `state_mismatch` — no transaction cookie, or its `state` did not match.
 * `exchange_failed` — the back-channel token request was refused or unreachable.
 * `token_invalid` — the ID token failed verification, or lacked a profile id.
 * `bad_request` — the caller's own inputs were wrong (e.g. a foreign
 *   `return_to`); nothing reached the provider.
 */
export type OidcLoginOutcome =
  | "start"
  | "callback_ok"
  | "provider_error"
  | "state_mismatch"
  | "exchange_failed"
  | "token_invalid"
  | "bad_request";
type OidcLoginAttrs = { outcome: OidcLoginOutcome };

const webSessionCreated = createCounter<WebSessionCreatedAttrs>({
  name: PULSE_METRICS.webSessionCreated,
  description: "Pulse web session-cookie creations after an OSN OIDC sign-in, by outcome",
  unit: "{session}",
});

const webSessionSwept = createCounter<WebSessionSweptAttrs>({
  name: PULSE_METRICS.webSessionSwept,
  description:
    "Expired Pulse web sessions deleted by the sweeper — increment is the row count, so the sum tracks reclaimed rows",
  unit: "{session}",
});

const webSessionProfileRefreshed = createCounter<WebSessionProfileRefreshedAttrs>({
  name: PULSE_METRICS.webSessionProfileRefreshed,
  description: "Pulse web session profile refreshes from OSN, by outcome",
  unit: "{refresh}",
});

const oidcLogin = createCounter<OidcLoginAttrs>({
  name: PULSE_METRICS.oidcLogin,
  description: "OSN OIDC sign-in legs, by outcome",
  unit: "{attempt}",
});

export const metricWebSessionCreated = (result: "ok" | "error"): void =>
  webSessionCreated.inc({ result });

/** On success `count` is the number of expired rows deleted, so the counter sum
 *  tracks reclaimed sessions. A failed sweep records a single `error`. */
export const metricWebSessionSwept = (result: "ok" | "error", count = 1): void =>
  webSessionSwept.add(count, { result });

export const metricWebSessionProfileRefreshed = (result: "ok" | "unavailable"): void =>
  webSessionProfileRefreshed.inc({ result });

/** Record one leg of an OIDC sign-in. See `OidcLoginOutcome` for the values. */
export const metricOidcLogin = (outcome: OidcLoginOutcome): void => oidcLogin.inc({ outcome });

/**
 * Which credential a request presented. `bearer` is the iOS app's access JWT,
 * `cookie` the browser's Pulse web session — the split shows how the web
 * surface's traffic moves off bearer tokens as sign-in rolls out. A request
 * with no credential at all is not counted: on the many optional-auth reads
 * that is the ordinary case, not an event.
 */
export type CallerCredential = "bearer" | "cookie";
type CallerAuthAttrs = { credential: CallerCredential; result: "ok" | "rejected" };

const callerAuth = createCounter<CallerAuthAttrs>({
  name: PULSE_METRICS.callerAuth,
  description: "Requests carrying a credential, by credential kind and whether it resolved",
  unit: "{request}",
});

/** Record one credential presentation. See `CallerCredential`. */
export const metricCallerAuth = (credential: CallerCredential, result: "ok" | "rejected"): void =>
  callerAuth.inc({ credential, result });

const originGuardRejections = createCounter<{ reason: OriginGuardRejectionReason }>({
  name: PULSE_METRICS.originGuardRejections,
  description: "State-changing cookie-authenticated requests refused by the origin guard",
  unit: "{request}",
});

/** A cookie-carrying write was refused for a missing or non-allowlisted `Origin`. */
export const metricOriginGuardRejection = (reason: OriginGuardRejectionReason): void =>
  originGuardRejections.inc({ reason });

const measureSecondsHelper =
  (onDuration: (seconds: number, outcome: "ok" | "error") => void) =>
  <A, E, Ctx>(effect: Effect.Effect<A, E, Ctx>): Effect.Effect<A, E, Ctx> =>
    Effect.suspend(() => {
      const start = Date.now();
      return effect.pipe(
        Effect.tap(() => Effect.sync(() => onDuration((Date.now() - start) / 1_000, "ok"))),
        Effect.tapError(() => Effect.sync(() => onDuration((Date.now() - start) / 1_000, "error"))),
      );
    });

/**
 * Records `pulse.events.create.duration` around the event-create service
 * effect. Validation failures land under result="error" alongside DB
 * errors — the histogram answers "how slow is create", not "why did it
 * fail" (the validation-failure counter covers that).
 */
export const withEventCreateDuration = <A, E, Ctx>(
  effect: Effect.Effect<A, E, Ctx>,
): Effect.Effect<A, E, Ctx> =>
  effect.pipe(
    measureSecondsHelper((seconds, outcome) => metricEventCreateDuration(seconds, outcome)),
  );

export const withPulseAccountDeletion =
  (phase: DeletionPhase) =>
  <A, E, Ctx>(effect: Effect.Effect<A, E, Ctx>): Effect.Effect<A, E, Ctx> =>
    effect.pipe(
      measureSecondsHelper((seconds, outcome) => {
        accountDeletionDuration.record(seconds, {
          phase,
          result: outcome === "ok" ? "ok" : "error",
        });
      }),
      Effect.withSpan(`pulse.account.deletion.${phase}`),
    );

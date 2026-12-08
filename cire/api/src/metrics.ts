/**
 * Cire API domain metrics.
 *
 * Single source of truth — every counter/histogram for cire lives here.
 * Services + routes import the recording helpers (`metric*` / `measure*`) and
 * call them at the relevant points; raw OTel instruments are never used.
 *
 * Namespace `cire`. Names follow `{namespace}.{domain}.{subject}.{measurement}`
 * and every attribute value is a bounded string-literal union, so cardinality
 * is enforced at compile time — no `weddingId` / `guestId` / `familyId` /
 * `publicId` / `osnAccountId` ever reaches a metric attribute (those belong in
 * spans + logs only). See `CLAUDE.md` "Observability" for the full rules.
 *
 * Export caveat (workerd): cire/api runs on Cloudflare Workers, which has no
 * long-lived process to flush a `PeriodicExportingMetricReader`. Until a
 * workerd metric reader is attached (otel-cf-workers / Analytics Engine — see
 * an open issue in `englishstreetventures/osn`), the `.inc()` / `.record()` calls resolve to a
 * no-op meter and cost ~nothing. Defining them now pins the naming +
 * cardinality contract and makes the call-sites permanent.
 */

import type { RsvpChangeKind } from "@cire/db";
import type { DietaryPreset } from "@cire/dietary";
import type {
  DeletionRecordKind,
  DeletionRecordWriteResult,
} from "@shared/db-utils/deletion-records";
import {
  BYTE_BUCKETS,
  createCounter,
  createHistogram,
  LATENCY_BUCKETS_SECONDS,
} from "@shared/observability/metrics";
import { Effect } from "effect";

import type { ChecklistTemplateId } from "./lib/checklist-templates";
import type { RunSheetScope, WeddingRole } from "./services/hosts";
import type { ImageVariant, OutputFormat } from "./services/invite-image-transform";
import type { PaidTier, Tier } from "./services/tiers";

/** Canonical metric name consts — grep-able, refactor-safe. */
export const CIRE_METRICS = {
  // Guest claim (pre-auth credential exchange surface).
  claimAttempts: "cire.claim.attempts",
  // Turnstile bot-protection rejections (fail-closed) on the gated guest
  // surfaces (claim + rsvp). Only emitted when Turnstile is configured.
  turnstileRejected: "cire.turnstile.rejected",
  claimLookupDuration: "cire.claim.lookup.duration",
  // Guest sessions.
  sessionCreated: "cire.session.created",
  // Scheduled expired-session sweep (cron).
  sessionSwept: "cire.session.swept",
  // Organiser sessions, minted by the OSN OIDC callback.
  organiserSessionCreated: "cire.organiser_session.created",
  // Scheduled expired-organiser-session sweep (cron).
  organiserSessionSwept: "cire.organiser_session.swept",
  // An organiser session's profile columns asked of OSN again once five
  // minutes old: `ok` OSN answered, `unavailable` it did not.
  organiserSessionProfileRefreshed: "cire.organiser_session.profile_refreshed",
  // Back-channel revocation of an organiser's sessions (OSN-side revoke /
  // account-delete calling the internal endpoint).
  organiserSessionRevoked: "cire.organiser_session.revoked",
  // OIDC sign-in outcomes, one per completed leg of the redirect flow.
  oidcLogin: "cire.oidc.login",
  // Scheduled guest-data retention sweep (cron) — deletes guest PII 1 year
  // after a wedding's final event.
  guestDataSwept: "cire.guest_data.swept",
  // The retention sweep's parting gift summary: weddings whose summary was
  // written or not, and weddings whose written summary reached no owner.
  giftSummaryWritten: "cire.gift_summary.written",
  giftSummaryUnmailed: "cire.gift_summary.unmailed",
  // Scheduled expired vendor-claim-token sweep (cron).
  vendorClaimsSwept: "cire.vendor_claims.swept",
  // Vendor claims held for an operator: one per claim redeemed, per claim
  // handed off after an operator confirmed it, per failed hand-off, and per
  // daily operator reminder sent or failed.
  vendorClaimReview: "cire.vendor_claim_review.events",
  // Scheduled abandoned-preview sweep (cron) — imports rows stuck in `preview`
  // past the staleness window, plus their uploaded-sheet R2 objects.
  stalePreviewsSwept: "cire.imports.previews_swept",
  // R2 objects deleted after the D1 rows naming them went: the retention and
  // stale-preview sweeps, the wedding purge, the before-image prune, registry
  // picture removal, and the two orphan reconcilers (`r2-reconcile.ts`).
  r2ObjectsSwept: "cire.r2.objects.swept",
  // One record per delete batch an orphan reconciler sends (`r2-reconcile.ts`),
  // valued at the batch's object count. The warning log line beside it is the
  // signal a deployed tier keeps.
  r2ReconcileBatchSize: "cire.r2.reconcile.batch.size",
  // Organiser host-code (invite preview) provisioning.
  hostCodeEnsured: "cire.host_code.ensured",
  // RSVP.
  rsvpUpserted: "cire.rsvp.upserted",
  rsvpBatchSize: "cire.rsvp.batch.size",
  // Guest RSVP submits refused before any write.
  rsvpBlocked: "cire.rsvp.blocked",
  // Guest-side RSVP changes written to the change log, by kind.
  rsvpChangeRecorded: "cire.rsvp_change.recorded",
  // Scheduled change-log purge (cron) — rows past the 90-day window.
  rsvpChangeSwept: "cire.rsvp_change.swept",
  // Daily RSVP digest emails (cron), by outcome.
  rsvpDigestEmails: "cire.rsvp_digest.emails",
  dietaryPreset: "cire.rsvp.dietary_preset.selected",
  // Plus-ones: named/renamed/removed, guest writes refused, permission set.
  plusOneChanged: "cire.plus_one.changed",
  plusOneBlocked: "cire.plus_one.blocked",
  plusOnePermissionSet: "cire.plus_one.permission.set",
  // Guest email addresses: set or cleared, by who supplied them; writes refused.
  guestEmailChanged: "cire.guest_email.changed",
  guestEmailBlocked: "cire.guest_email.blocked",
  // Checklist tasks seeded from a template, by template.
  checklistTemplateApplied: "cire.tasks.template.applied",
  // Seats put on or taken off a checklist task, by action and outcome.
  taskAssignmentChanged: "cire.tasks.assignment.changed",
  // Run-time writes on a checklist task, by kind and outcome.
  taskRunTimeChanged: "cire.tasks.run_time.changed",
  // Day-of run-sheet reads, by the scope served and outcome.
  runSheetReadCompleted: "cire.run_sheet.read.completed",
  // Organiser spreadsheet import.
  importApplied: "cire.import.applied",
  importRows: "cire.import.rows",
  importReverted: "cire.import.reverted",
  importParseRejected: "cire.import.parse.rejected",
  // Invite builder.
  inviteSaved: "cire.invite.saved",
  inviteAssetUploaded: "cire.invite.asset.uploaded",
  inviteAssetSize: "cire.invite.asset.size",
  inviteFaqWrite: "cire.invite.faq.write",
  // On-the-fly image transform on the public serve path (Cloudflare Images).
  imageTransform: "cire.image.transform",
  // Guest account-linking (OSN bridge).
  accountLinkRequests: "cire.account_link.requests",
  accountLinkUnlinks: "cire.account_link.unlinks",
  accountLinkResolveDuration: "cire.account_link.resolve.duration",
  // Household member identity: who a household session says it is.
  householdMemberChosen: "cire.household_member.chosen",
  householdMemberCleared: "cire.household_member.cleared",
  accountLinkMatch: "cire.account_link.match",
  // CSRF origin guard (C5).
  originGuardRejections: "cire.origin_guard.rejections",
  // Per-family claim-code regeneration (C2).
  familyCodeRegenerated: "cire.family_code.regenerated",
  // Bulk wedding-wide claim-code re-mint onto a new style (C3).
  weddingReminted: "cire.wedding.reminted",
  // Family invite-code marked "shared" (organiser copied the message).
  familyCodeShared: "cire.family_code.shared",
  // Family deactivated / reactivated (organiser cut off / restored a withdrawn
  // invite's claim code).
  familyDeactivated: "cire.family.deactivated",
  // Guest opened the invite for the FIRST time (an actual family-code claim,
  // host-preview excluded) — the reliable "Opened" signal, distinct from
  // `familyCodeShared` (the false-positive-prone organiser-copied "Sent").
  inviteOpened: "cire.invite.opened",
  // Organiser wedding creation (multi-wedding portal).
  weddingCreated: "cire.wedding.created",
  // An owner's soft delete of a wedding, their restore of it, and the daily
  // purge that hard-deletes it once the restore window has passed.
  weddingDeleted: "cire.wedding.deleted",
  weddingRestored: "cire.wedding.restored",
  weddingPurged: "cire.wedding.purged",
  // Deleted weddings past their window that a purge run left for a later one
  // because of its per-run cap — the backlog, recorded once per run.
  weddingPurgeBacklog: "cire.wedding.purge.backlog",
  // osn-api's account deletion: each preview it asked for, each erasure call,
  // and what each erasure did to a wedding the person was seated on.
  accountDeletionPreviews: "cire.account_deletion.previews",
  accountDeletionErasures: "cire.account_deletion.erasures",
  accountDeletionWeddings: "cire.account_deletion.weddings",
  // A host removing their own Cire data and keeping their Musubi account:
  // each removal request, by how it ended.
  accountRemovalRequests: "cire.account_removal.requests",
  // A guest removing the links between their Musubi account and cire's guest
  // seats: each removal request, by how it ended.
  guestRemovalRequests: "cire.guest_removal.requests",
  // An operator erasing a payout account holder's Cire data, all but the held
  // seat: each call, by how it ended.
  operatorErasureRequests: "cire.operator_erasure.requests",
  // osn-api's account export: each call for a person's cire section.
  accountExportRequests: "cire.account_export.requests",
  // The whole-wedding archive: each download, and what became of each file
  // the wedding holds in R2.
  weddingArchiveDownloads: "cire.wedding.archive.downloads",
  weddingArchiveFiles: "cire.wedding.archive.files",
  // The email to a wedding's owners when one is removed or demoted, or the
  // wedding is deleted: one count per notice, not per recipient.
  ownerNotice: "cire.owner_notice.dispatched",
  // The mark, in the deletion-record bucket, that a wedding's remaining owners
  // were told an erasure took their payout account's holder
  // (lib/owner-notice-markers.ts): each read and write, by how it ended.
  ownerNoticeMarkerCalls: "cire.owner_notice.marker.calls",
  // A Stripe Connect refund or dispute whose gift cire cannot find — the gift
  // was never recorded here, or its wedding was purged.
  registryStripeUnmatched: "cire.registry.stripe.unmatched",
  // Stripe Connect OAuth callbacks, by how each ended.
  registryStripeOAuth: "cire.registry.stripe.oauth",
  // Retires of a wedding's Stripe account, by the standing the write recorded
  // or the refusal.
  registryStripeRetire: "cire.registry.stripe.retire",
  // Retired Standard accounts the daily hand-back sweep reached, by how each
  // ended.
  registryStripeHandBack: "cire.registry.stripe.hand_back",
  // Organiser wedding-profile (Settings) saves.
  weddingSettingsSaved: "cire.wedding.settings.saved",
  // Settings writes refused because a non-owner reached past the RSVP-by date.
  settingsOwnerOnlyRefused: "cire.wedding.settings.owner_only_refused",
  // Co-host management (add/remove a wedding host by OSN handle).
  hostAdded: "cire.host.added",
  hostRemoved: "cire.host.removed",
  // Co-host role changes (owner flips a host between editor and viewer).
  hostRoleChanged: "cire.host.role_changed",
  // An owner opening a helper's run sheet to every task, or narrowing it back.
  hostRunSheetScopeChanged: "cire.host.run_sheet_scope.changed",
  // S2S osn-api handle→profile resolve latency (the ARC call for add-host).
  hostResolveDuration: "cire.host.resolve.duration",
  // CSP violation reports posted to the public collector (`POST /api/csp-report`)
  // by browsers on the guest site, the organiser portal and the vendor portal.
  // Counted by the bounded effective-directive, site and disposition labels —
  // NEVER the blocked URI or the document URL (unbounded).
  cspReport: "cire.csp.report",
  // Gift registry — organiser item writes and gift-log thank-you toggles. Both
  // are attributed by ACTION only; no weddingId, itemId or familyId ever reaches
  // a metric attribute (those belong in spans + logs).
  registryItemWrite: "cire.registry.item.write",
  registryGift: "cire.registry.gift",
  // Seating chart writes, by action, and the writes the chart refused, by
  // reason. Never a wedding, event, plan, table or guest id.
  seatingPlanWrite: "cire.seating.plan.write",
  seatingTableWrite: "cire.seating.table.write",
  seatingSeatWrite: "cire.seating.seat.write",
  seatingWriteRefused: "cire.seating.write.refused",
  // Self-serve upgrades. `tier` and `from_tier` are closed sets of plan tiers
  // and never a wedding, purchase or profile id — the whole point of the two
  // counters is that a spike is visible without anything per-tenant reaching
  // an attribute. `started` is what an organiser pressed; `settled` is what
  // Stripe's webhook concluded, and the gap between the two IS the health
  // signal (money taken with no tier granted shows up as started without
  // settled).
  upgradeCheckoutStarted: "cire.upgrade.checkout.started",
  upgradePurchaseSettled: "cire.upgrade.purchase.settled",
  // The tier gate refusing a request (402 `payment_required`), by the tier the
  // route needs. The portal hides a locked module, so this is a backstop: a
  // sustained count means a portal build is still calling a module it should
  // show as locked.
  tierGatePaymentRequired: "cire.tier.gate.payment_required",
  // An owner redeeming an unlock code, by outcome. A sustained rise in
  // `refused` is someone guessing codes, not owners mistyping them.
  tierUnlockCodeRedemptions: "cire.tier.unlock_code.redemptions",
  // Link preview — the one outbound fetch a user's input aims. The result
  // attribute is how a spike in refused destinations becomes visible.
  registryLinkPreview: "cire.registry.link_preview",
  // Saving a registry item's picture into R2 — an upload from the organiser's
  // machine, or a copy of an image they picked off a shop page. `source` keeps
  // the two apart (only one of them spends our network on a user's URL) and
  // `result` says how it ended. Neither is per-wedding.
  registryImageSave: "cire.registry.image.save",
  // The picker's thumbnails — one candidate fetched through the link-preview
  // guard and re-encoded. `result` is how it ended; `cache_hit` means neither
  // the outbound fetch nor the Images binding ran.
  registryLinkThumb: "cire.registry.link_thumb",
  // A D1 query prepared on the raw binding because no session was on the async
  // context, so it went to the primary and skipped read replication. Gives no
  // wrong answer, so nothing else notices it. Should read zero on a deployed
  // tier; `entry` names the Worker entry point whose client lost the session.
  d1SessionMissing: "cire.d1.session_missing",
  // Erasure requests and withdrawals recorded outside the database
  // (lib/deletion-records.ts). `kind` is the record's; `result` how its write
  // ended.
  deletionRecordWrites: "cire.deletion.record.writes",
  // Calls over the `BILLING` service binding, by method and outcome
  // (`services/billing.ts`).
  billingCalls: "cire.billing.call.count",
  // How each enquiry reached its vendor when it was routed: when it opened,
  // when it was opened again, or when the daily hand-off took it
  // (`services/enquiries.ts`, `services/claim-review.ts`).
  enquiryRouting: "cire.enquiry.routing.count",
  // New enquiries refused because they would go by email with the couple's
  // address while the composer had not said so (`services/enquiries.ts`).
  enquiryDisclosureRefused: "cire.enquiry.disclosure_refused.count",
} as const;

// ---------------------------------------------------------------------------
// Attribute shapes — bounded string-literal unions ONLY.
// ---------------------------------------------------------------------------

/** Outcome of a guest claim attempt. `rate_limited` is gated upstream by the
 *  per-IP limiter (429 before the handler) and reserved for that call-site. */
type ClaimResult = "ok" | "invalid_credentials" | "rate_limited" | "error";

/** Turnstile-gated guest surface. Bounded literal union — never a raw path. */
export type TurnstileEndpoint = "claim" | "rsvp";

/** Terminal RSVP status after an upsert — matches the cire `rsvps.status` enum. */
type RsvpStatus = "attending" | "declined" | "maybe";

/** Which entity class a row-count histogram sample belongs to. */
type ImportEntity = "events" | "families" | "guests";

/** Bucketed spreadsheet parse-rejection reason. Free-text `reason` strings on
 *  `MalformedSpreadsheet` collapse to `"malformed"`; unknown tags to `"other"`. */
type ParseRejectReason =
  | "malformed"
  | "formula_injection"
  | "missing_column"
  | "unmatched_event_column"
  | "other";

/** Outcome of an account-link POST. Mirrors the route's response branches. */
type AccountLinkResult =
  | "ok"
  | "profile_not_found"
  | "osn_unavailable"
  | "already_linked"
  | "disabled"
  | "error";

/** Outcome of the S2S osn-api profile→account resolve. */
type ResolveResult = "ok" | "not_found" | "error";

/** Why the origin guard rejected a state-changing request (C5). */
type OriginRejectReason = "missing" | "mismatch";

/** Outcome of a per-family claim-code regeneration (C2). */
type FamilyCodeRegenResult = "ok" | "error";

/** Outcome of a bulk wedding-wide claim-code re-mint (C3). */
type WeddingRemintResult = "ok" | "error";

/** Outcome of marking a family's invite code "shared". */
type FamilyCodeSharedResult = "ok" | "error";

/** Outcome of toggling a family's deactivation. `action` records which way the
 *  toggle went so the metric distinguishes cut-offs from restores. */
type FamilyDeactivatedResult = "ok" | "error";
type FamilyDeactivateAction = "deactivate" | "reactivate";

/** Outcome of recording a first guest open of an invite (best-effort write). */
type InviteOpenedResult = "ok" | "error";

/** Outcome of an organiser wedding creation. */
type WeddingCreatedResult = "ok" | "error";
export type WeddingDeletedResult =
  | "ok"
  | "confirmation_mismatch"
  | "purchase_in_flight"
  | "gift_in_flight"
  | "change_in_progress"
  | "forbidden"
  | "not_found"
  | "error";
export type WeddingRestoredResult =
  | "ok"
  | "not_deleted"
  | "restore_window_passed"
  | "forbidden"
  | "not_found"
  | "error";
type WeddingPurgedResult = "ok" | "held" | "error";
/** How an account-deletion preview from osn-api ended. */
export type AccountDeletionPreviewResult = "ok" | "error";
/** How an account erasure call from osn-api ended: all done, part done (osn-api calls again), or failed. */
export type AccountDeletionErasureResult = "done" | "not_finished" | "error";
/** What an erasure did to one wedding the person owned: deleted, no other
 *  owner being left, or only their seat removed, another owner remaining. */
export type AccountDeletionWeddingOutcome = "deleted" | "seat_removed";
/**
 * How a host's request to remove their Cire data ended: all removed, part
 * removed (the portal asks again), refused for an unanswered wedding, refused
 * while they hold a wedding's payout account, refused for want of a
 * confirmation from Musubi, osn-api unavailable, or failed.
 */
export type AccountRemovalResult =
  | "done"
  | "not_finished"
  | "open_actions"
  | "holds_payout_account"
  | "confirmation_required"
  | "unavailable"
  | "error";
/**
 * How a guest's removal of their links ended: `done` removed at least one,
 * `none` found none to remove.
 */
export type GuestRemovalResult =
  | "done"
  | "none"
  | "confirmation_required"
  | "unavailable"
  | "error";
/**
 * How an operator's call to erase a payout account holder's Cire data ended:
 * all erased but the held seats, part erased (the operator calls again),
 * refused for an unanswered wedding, for a profile osn-api does not know or
 * for profiles of two accounts, refused a caller without the secret, off with
 * no secret set, osn-api unavailable, a bad body, the record not written, or
 * failed.
 */
export type OperatorErasureResult =
  | "done"
  | "not_finished"
  | "open_actions"
  | "unknown_account"
  | "several_accounts"
  | "unauthorised"
  | "disabled"
  | "unavailable"
  | "invalid"
  | "not_recorded"
  | "error";
/** How osn-api's account-export call for a person's cire section ended. */
export type AccountExportResult = "ok" | "error";
/** How a whole-wedding archive download ended: written to its end, or failed. */
export type WeddingArchiveDownloadResult = "ok" | "error";
/** What became of one R2 object an archive tried to hold. */
export type WeddingArchiveFileStatus =
  | "included"
  | "over_limit"
  | "missing"
  | "unreadable"
  | "unavailable";
/** Which owner notice was attempted. */
export type OwnerNoticeKind =
  | "owner_change"
  | "delete_started"
  | "upgrade_refund"
  | "owner_left"
  | "payout_retired"
  | "payout_holder_erased";
/** How an owner notice ended: mailed, nobody to mail, held by the per-wedding
 *  throttle, the lookup or send failed, or its mark says it went already. */
export type OwnerNoticeResult = "sent" | "no_recipients" | "throttled" | "failed" | "already_sent";
/** Which call to the owner-notice marks, and whether the bucket answered. */
export type OwnerNoticeMarkerOp = "read" | "write";
export type OwnerNoticeMarkerResult = "ok" | "failed";
export type StripeUnmatchedEvent = "refund" | "dispute";

/**
 * The type of the account an unmatched refund or dispute arrived on: on a
 * `standard` account it is the holder's own business, not a gift cire lost.
 */
export type StripeUnmatchedAccount = "express" | "standard" | "unknown";

/** How the daily sweep ended with one retired Standard account: handed back,
 *  found already gone at Stripe, or left for a later run and a hand fix. */
export type StripeHandBackResult = "handed_back" | "released" | "failed";
/**
 * How a retire of a wedding's Stripe account ended: the standing its write
 * recorded (`registry_retired_accounts.reason`), or why it was refused.
 */
export type StripeRetireOutcome =
  | "handed_over"
  | "disconnected"
  | "replaced"
  | "holder_absent"
  | "forbidden"
  | "account_changed"
  | "handover_not_owner"
  | "invalid";

/** How a Stripe Connect OAuth callback ended — the outcome the portal is told. */
export type StripeOAuthOutcome =
  | "connected"
  | "denied"
  | "expired"
  | "signed_out"
  | "forbidden"
  | "already_connected"
  | "rejected"
  | "unavailable"
  | "currency_mismatch"
  | "owners_differ"
  | "account_on_deleted_wedding";

/** Outcome of a wedding-profile (Settings) save. Validation rejections are the
 *  schema's 400 upstream; `error` is a write failure. */
type WeddingSettingsSavedResult = "ok" | "error";

/** Outcome of adding a co-host by handle. Mirrors the route's response branches. */
type HostAddResult =
  | "ok"
  | "handle_not_found"
  // The candidate and the owner adding them have a block, either way round.
  // The caller is answered exactly as for `handle_not_found`; only this label
  // tells the two apart.
  | "blocked"
  | "osn_unavailable"
  | "already_host"
  // The wedding is at MAX_HOSTS_PER_WEDDING, owners counted. Worth its own
  // label rather than folding into `error`: a rise here is the signal that
  // someone is trying to create seats in bulk, which is the abuse the cap
  // exists to bound.
  | "host_cap_reached"
  // The wedding has no room under its tier's people limit. A rise here is
  // couples meeting the limit — demand for the next tier — not abuse.
  | "people_limit_reached"
  | "disabled"
  | "error";

/** Outcome of removing a seat. `last_owner` — refused, it was the wedding's
 *  only owner (an owner leaving included); `holds_payout_account` — refused,
 *  the owner holds the Stripe account money gifts are paid into. */
type HostRemoveResult = "ok" | "last_owner" | "holds_payout_account" | "error";

/**
 * Which route removed the seat — not the caller's role. `owner` is an owner
 * removing someone (`DELETE /hosts/:osnProfileId`); `self` is the self-leave
 * route (`DELETE /hosts/me`), an owner leaving included.
 */
type HostRemoveActor = "owner" | "self";

/** Outcome of changing a seat's role. `last_owner` — refused, it would have
 *  left the wedding without an owner; `holds_payout_account` — refused, the
 *  owner moved below owner holds the Stripe account money gifts are paid into;
 *  `people_limit_reached` — refused, moving another owner below owner would
 *  have passed the tier's people limit. */
export type HostRoleChangeResult =
  | "ok"
  | "not_found"
  | "last_owner"
  | "holds_payout_account"
  | "people_limit_reached"
  | "error";

/** The role a seat change asked for, as a metric attribute: one of the
 *  wedding roles, or `none` before a request body named one. Bounded by the
 *  column's enum. */
type HostMetricRole = WeddingRole | "none";

/** Outcome of setting a helper's run-sheet scope. `not_a_helper` — refused,
 *  the seat holds another role, for which the scope means nothing; `error` — a
 *  malformed body or a failed write. */
type HostRunSheetScopeResult = "ok" | "not_found" | "not_a_helper" | "error";

/** The scope a write asked for, as a metric attribute: `own`, `full`, or
 *  `none` before a request body named one. Bounded by the column's enum. */
type HostMetricRunSheetScope = RunSheetScope | "none";

/**
 * The CSP directive a violation report names, reduced to a BOUNDED label so it
 * is safe as a metric attribute (CSP directive names are a small fixed set; a
 * browser-supplied value outside it — or a missing one — collapses to `other`).
 * The full violated/effective-directive string (which can carry a source
 * expression) is logged, never used as a metric dimension.
 */
export type CspDirective =
  | "default-src"
  | "script-src"
  | "script-src-elem"
  | "script-src-attr"
  | "style-src"
  | "style-src-elem"
  | "style-src-attr"
  | "img-src"
  | "font-src"
  | "connect-src"
  | "frame-src"
  | "frame-ancestors"
  | "object-src"
  | "media-src"
  | "worker-src"
  | "manifest-src"
  | "base-uri"
  | "form-action"
  | "child-src"
  | "other";

/**
 * Which cire site a CSP report says it came from: its document's origin matched
 * against the guest, organiser and vendor origins cire-api is configured with
 * (`WEB_ORIGIN`). Any other origin — a Pages alias, a blank document — and a
 * missing one collapse to `other`. The report supplies the origin, so a forged
 * one can claim any of the three sites; the label set stays bounded either way.
 */
export type CspSite = "invites" | "host" | "vendor" | "other";

/**
 * Whether the report says the browser blocked the load (`enforce`) or only
 * reported it under a Report-Only policy (`report`). A missing or unrecognised
 * value is `unknown`, never `report`, so a block is never filed among the
 * report-only lines.
 */
export type CspDisposition = "enforce" | "report" | "unknown";

type ClaimAttemptsAttrs = { result: ClaimResult };
type ClaimLookupDurationAttrs = { result: "ok" | "error" };
type SessionCreatedAttrs = { result: "ok" | "error" };
type SessionSweptAttrs = { result: "ok" | "error" };

type VendorClaimsSweptAttrs = { result: "ok" | "error" };

/** What happened to a vendor claim held for operator review. */
type VendorClaimReviewEvent =
  | "requested"
  | "handed_off"
  | "handoff_error"
  | "operator_alerted"
  | "operator_alert_error";
type VendorClaimReviewAttrs = { event: VendorClaimReviewEvent };

type StalePreviewsSweptAttrs = { result: "ok" | "error" };
type OrganiserSessionCreatedAttrs = { result: "ok" | "error" };
type OrganiserSessionSweptAttrs = { result: "ok" | "error" };
/**
 * `ok` — OSN answered; `unavailable` — it did not (an error, the wait running
 * out, an unknown profile) and the stored columns stand. A write that fails
 * afterwards is its own error log line, not an outcome here.
 */
type OrganiserSessionProfileRefreshedAttrs = { result: "ok" | "unavailable" };
/** Back-channel revocation (OSN-side revoke / account-delete) outcome. */
type OrganiserSessionRevokedAttrs = { result: "ok" | "error" | "unauthorised" | "disabled" };
/**
 * Which leg of the OIDC redirect flow ended, and how. Closed set — never carry
 * a client id, profile id, or the provider's error string, all of which are
 * unbounded.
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
type OidcLoginOutcome =
  | "start"
  | "callback_ok"
  | "provider_error"
  | "state_mismatch"
  | "exchange_failed"
  | "token_invalid"
  | "bad_request";
type OidcLoginAttrs = { outcome: OidcLoginOutcome };
type GuestDataSweptAttrs = { result: "ok" | "error" };
/**
 * What happened to a wedding's gift summary in one sweep. `ok` — written, with
 * the delete; `write_failed` — the batch that writes it with the delete did not
 * commit; `read_failed` — the gifts of the cohort it was in could not be
 * counted; `abandoned` — deleted without it, past the 30-day hold-back. A
 * wedding not written is not deleted that run unless it is past that ceiling.
 */
export type GiftSummaryWrittenResult = "ok" | "write_failed" | "read_failed" | "abandoned";
type GiftSummaryWrittenAttrs = { result: GiftSummaryWrittenResult };
/**
 * Why a written summary reached no owner. `owners_unread` — the owner read
 * failed after the write; `lookup_failed` — osn-api did not answer (failed,
 * rejected, or hung until the sweep's timeout); `no_address` — osn-api answered
 * with no address for any of the wedding's owners.
 */
export type GiftSummaryUnmailedReason = "owners_unread" | "lookup_failed" | "no_address";
type GiftSummaryUnmailedAttrs = { reason: GiftSummaryUnmailedReason };
/** Which cire R2 bucket the swept objects came from — bounded label, never a key. */
type R2BucketAttr = "sheets" | "assets";
type R2ObjectsSweptAttrs = { bucket: R2BucketAttr; result: "ok" | "error" };
type R2ReconcileBatchSizeAttrs = { bucket: R2BucketAttr };
type HostCodeEnsuredAttrs = { result: "ok" | "error" };
/** Who wrote the RSVP — bounded label, never a per-guest/organiser id.
 *  `guest` (written through the invite — a guest's own reply, or one the
 *  household typed for their plus-one) vs `organiser` (phone/paper RSVP
 *  recorded on the guest's behalf). An organiser's write usually stamps
 *  `consent_source='organiser_attested'`; a status-only one over a reply holding
 *  dietary data keeps that reply's source (`guest` or `inviter_attested`) and
 *  still counts as `organiser`. */
export type RsvpWriter = "guest" | "organiser";
type RsvpUpsertedAttrs = { status: RsvpStatus; source: RsvpWriter; result: "ok" | "error" };
/** Why a guest RSVP submit was refused — bounded set, one label per gate on
 *  the route. `deadline` = the wedding's RSVP-by date has passed; `preview` =
 *  the organiser's host-preview family, which never writes;
 *  `plus_one_dietary` = dietary data on a plus-one's reply without the
 *  household's attestation in the wording this API stamps, or attested for a
 *  name the plus-one no longer has — found by the route's read, or inside the
 *  write when a rename lands between the two. `member_required` = a household
 *  of several that has said nobody is answering; `member_changed` = the page
 *  showed a member the session no longer holds. */
type RsvpBlockedReason =
  | "deadline"
  | "preview"
  | "dietary_consent"
  | "plus_one_dietary"
  | "member_required"
  | "member_changed";
type RsvpBlockedAttrs = { reason: RsvpBlockedReason };
type RsvpChangeRecordedAttrs = { kind: RsvpChangeKind };
type RsvpChangeSweptAttrs = { result: "ok" | "error" };
/**
 * What happened to one digest recipient in one run. `no_address` — osn-api
 * answered and had no address for them; `lookup_failed` — osn-api did not
 * answer, so nobody was mailed; `deferred` — past the per-run cap, carried to
 * the next run.
 */
export type RsvpDigestOutcome = "sent" | "failed" | "no_address" | "lookup_failed" | "deferred";
type RsvpDigestEmailsAttrs = { outcome: RsvpDigestOutcome };
/** What happened to a plus-one row. Bounded, one per write path. */
type PlusOneAction = "added" | "renamed" | "removed";
/** Who did it: the household through the invite, or an editor co-host
 *  revoking permission with the remove flag. */
type PlusOneActor = "guest" | "organiser";
type PlusOneChangedAttrs = { action: PlusOneAction; actor: PlusOneActor };
/** Who changed a guest's address: the guest on the invite, or an organiser
 *  through the change pipeline (an editor save, an upload or a revert). */
type GuestEmailActor = "guest" | "organiser";
/** `set` stores an address (new or replaced); `cleared` removes one. */
type GuestEmailAction = "set" | "cleared";
type GuestEmailChangedAttrs = { by: GuestEmailActor; action: GuestEmailAction };
/** Why a write was refused. Bounded, one per refusal. `attestation_stale`:
 *  an apply would set addresses on the organiser's word other than the ones
 *  its preview showed. */
type GuestEmailBlockReason =
  | "not_a_guest"
  | "member_step_off"
  | "member_required"
  | "member_changed"
  | "invalid"
  | "consent_outdated"
  | "deadline"
  | "too_many_changes"
  | "attestation_required"
  | "attestation_stale";
type GuestEmailBlockedAttrs = { reason: GuestEmailBlockReason };
type ChecklistTemplateAppliedAttrs = { template: ChecklistTemplateId };
/** `add` puts a seat on a task; `remove` takes one off. */
export type TaskAssignmentAction = "add" | "remove";
/** `ok` — the write changed the task's holders; `unchanged` — the seat was
 *  already on it (add) or not on it (remove); `task_not_found` — no such task
 *  on the wedding; `assignee_not_in_wedding` — the seat named is not one of
 *  the wedding's (add only); `error` — the database failed the write. */
export type TaskAssignmentResult =
  | "ok"
  | "unchanged"
  | "task_not_found"
  | "assignee_not_in_wedding"
  | "error";
type TaskAssignmentChangedAttrs = {
  action: TaskAssignmentAction;
  result: TaskAssignmentResult;
};
/** What a run-time write set: a fixed time, a link by offset, a link by a
 *  clock time, or nothing (`clear`). */
export type TaskRunTimeKind = "fixed" | "offset" | "clock" | "clear";
/** `ok` — written; `event_not_in_wedding` — the event named is not the task's
 *  wedding's; `out_of_range` — a clock time more than a day from the event's
 *  start; `task_not_found` — no such task on the wedding; `error` — the
 *  database failed. */
export type TaskRunTimeResult =
  | "ok"
  | "event_not_in_wedding"
  | "out_of_range"
  | "task_not_found"
  | "error";
type TaskRunTimeChangedAttrs = { kind: TaskRunTimeKind; result: TaskRunTimeResult };
/** The run sheet a reader was served: their own tasks, or the whole day. */
type RunSheetScopeAttr = "own" | "full";
type RunSheetReadResult = "ok" | "error";
type RunSheetReadCompletedAttrs = { scope: RunSheetScopeAttr; result: RunSheetReadResult };
/** Why a guest plus-one write was refused before any write — one label per
 *  gate on the guest routes. */
type PlusOneBlockedReason = "preview" | "deadline" | "not_allowed" | "capacity";
type PlusOneBlockedAttrs = { reason: PlusOneBlockedReason };
/** Which organiser control set the permission, and to what. */
type PlusOnePermissionScope = "guest" | "household";
type PlusOnePermissionSetAttrs = { scope: PlusOnePermissionScope; allowed: "on" | "off" };
/** The preset key itself — a closed sixteen-value union, so the cardinality
 *  ceiling is the vocabulary and cannot grow with traffic. */
type DietaryPresetAttrs = { preset: DietaryPreset };
/** Which organiser write touched a registry item. Bounded, one per route. */
type RegistryItemAction = "create" | "update" | "remove";
/** Which kind of item it was: a gift to reserve, a cash fund, or a group gift. */
export type RegistryItemKindAttr = "product" | "cash_fund" | "group_gift";
type RegistryItemWriteAttrs = { action: RegistryItemAction; kind: RegistryItemKindAttr };
/** Which seating-plan write ran: a blank plan, a copy of another, a rename,
 *  a change of the selected plan, or a delete. */
type SeatingPlanAction = "create" | "duplicate" | "rename" | "select" | "remove";
type SeatingPlanWriteAttrs = { action: SeatingPlanAction };
/** Which seating-table write ran. One per route. */
type SeatingTableAction = "create" | "update" | "remove" | "reorder";
type SeatingTableWriteAttrs = { action: SeatingTableAction };
/** What a seat write did: a new seat, a move to another table, or a seat
 *  given up. A write that changed nothing counts nowhere. */
type SeatingSeatAction = "seat" | "move" | "unseat";
type SeatingSeatWriteAttrs = { action: SeatingSeatAction };
/** Why the chart refused a write that was otherwise allowed. */
type SeatingRefusedReason =
  | "table_full"
  | "table_limit"
  | "capacity_below_seated"
  | "household_withdrawn"
  | "plan_limit"
  | "plan_selected"
  | "copy_budget";
type SeatingWriteRefusedAttrs = { reason: SeatingRefusedReason };
/** What happened to a gift-log row. `thanked`/`unthanked` are the toggle's two
 *  directions — worth separating, since a couple un-thanking in bulk is a
 *  different (and more suspicious) signal than thanking. `note_hidden` /
 *  `note_unhidden` are a host hiding a guest's note and showing it again; a
 *  rise in hides is the signal that guests are writing things couples do not
 *  want to read. */
type RegistryGiftAction = "thanked" | "unthanked" | "note_hidden" | "note_unhidden";
type RegistryGiftAttrs = { action: RegistryGiftAction };
/** Which tier an upgrade counter is about. `unmapped` is a purchase row whose
 *  product names no tier — only ever counted beside the `defect` outcome. */
type UpgradeTier = PaidTier | "unmapped";
/** How an attempt to start a checkout ended. `reused` and `processing` are the
 *  two that keep a customer from paying twice and are worth watching apart:
 *  `reused` handed back a payment page still open, `processing` refused because
 *  a paid session has not been settled by the webhook yet. A sustained rise in
 *  `processing` means deliveries are lagging, not that organisers are confused.
 *  `unconfigured` is a tier with no Stripe Price in this deployment for the
 *  tier the wedding is on now. `already_held` is a wedding already on that tier
 *  or above it. `error` is Stripe refusing to read the Price or to open the
 *  session. */
type UpgradeCheckoutResult =
  | "ok"
  | "reused"
  | "processing"
  | "already_held"
  | "unconfigured"
  | "error";
type UpgradeCheckoutStartedAttrs = {
  tier: PaidTier;
  /** The tier the wedding was on when the organiser pressed buy. */
  from_tier: Tier;
  result: UpgradeCheckoutResult;
};
/** What the webhook concluded about a purchase. `granted` is the only one that
 *  could move a tier; `replayed` is Stripe's ordinary redelivery and is
 *  expected, not a fault. `unknown` is an event this deployment has no purchase
 *  row for — on a platform endpoint shared with whatever else the account does,
 *  that is a normal outcome rather than an error. `unpaid` should be zero while
 *  sessions are card-only; a non-zero count means that restriction slipped.
 *  `auto_refunded` is a paid checkout cire could not grant — the product names
 *  no tier, the wedding was deleted, or it already held the tier — whose
 *  payment Stripe has accepted to refund. `refund_failed` is one refund
 *  attempt Stripe refused or could not take, counted on every attempt, or a
 *  refund the bank later returned: every count is a customer owed money until
 *  a retry or a person returns it. `refunded` is a delivery for a purchase a
 *  person has refunded, which grants nothing. */
type UpgradeSettleOutcome =
  | "granted"
  | "replayed"
  | "unpaid"
  | "failed"
  | "expired"
  | "unknown"
  | "refunded"
  | "auto_refunded"
  | "refund_failed";
type UpgradePurchaseSettledAttrs = {
  tier: UpgradeTier;
  outcome: UpgradeSettleOutcome;
};
/** The tier a gated route needs. Bounded to the two paid tiers. */
type TierGatePaymentRequiredAttrs = { required_tier: PaidTier };
/** How an unlock-code redemption ended. `refused` is every code that cannot be
 *  used — unknown, expired, used up, or already used by this wedding — which
 *  the caller is told in one answer. `already_held` is a live code on a wedding
 *  at or above its tier, and `purchase_in_flight` one refused because an
 *  upgrade checkout for the wedding can still be paid. */
type UnlockCodeOutcome = "redeemed" | "refused" | "already_held" | "purchase_in_flight";
type UnlockCodeRedemptionAttrs = { outcome: UnlockCodeOutcome };
/** How a link-preview attempt ended. `blocked` is the SSRF guard refusing a
 *  destination — a sustained rise in it is someone probing, not a shop being
 *  slow, which is why it is its own value rather than folded into a failure. */
type RegistryLinkPreviewResult =
  | "ok"
  | "blocked"
  | "fetch_failed"
  | "unusable_content"
  | "no_images";
type RegistryLinkPreviewAttrs = { result: RegistryLinkPreviewResult };
/** Where a saved registry picture came from. Two values, forever. */
export type RegistryImageSource = "upload" | "url";
/** How saving one ended. `blocked` is the SSRF guard refusing the picked URL;
 *  `unsupported_type` is the magic-byte sniff refusing bytes that are not one of
 *  the three image types (whatever the server claimed they were); `too_large` is
 *  the byte cap. Same reasoning as the preview counter: a refusal is a different
 *  signal from a failure, so it is its own value. */
export type RegistryImageSaveResult =
  | "ok"
  | "blocked"
  | "fetch_failed"
  | "unsupported_type"
  | "too_large"
  | "error";
type RegistryImageSaveAttrs = { source: RegistryImageSource; result: RegistryImageSaveResult };
/** How one picker thumbnail ended. `original` is the local path with no Images
 *  binding, where the sniffed bytes are served as they arrived; `unavailable` is
 *  a deployed tier refusing to do that; `transform_failed` includes a spent
 *  Images quota; `budget_spent` is the picker's own monthly share running out;
 *  `transform_paused` is a request skipped because recent transforms failed.
 *  A refusal is its own value, as on the preview counter. */
export type RegistryLinkThumbResult =
  | "ok"
  | "cache_hit"
  | "original"
  | "blocked"
  | "fetch_failed"
  | "unsupported_type"
  | "too_large"
  | "transform_failed"
  | "unavailable"
  | "budget_spent"
  | "transform_paused";
type RegistryLinkThumbAttrs = { result: RegistryLinkThumbResult };
/** The Worker entry point a session-routed D1 client was built for. */
export type D1SessionEntry = "fetch" | "scheduled";
type D1SessionMissingAttrs = { entry: D1SessionEntry };
type ImportSimpleAttrs = { result: "ok" | "error" };
type ImportRowsAttrs = { entity: ImportEntity };
type ImportParseRejectedAttrs = { reason: ParseRejectReason };
type InviteSimpleAttrs = { result: "ok" | "error" };
/** Which organiser write touched the invite's FAQ list. Bounded, one per route. */
type InviteFaqAction = "create" | "update" | "remove" | "reorder";
/** How it ended: written, refused at the entry cap, or aimed at an id this
 *  wedding does not hold. Bounded; never an id. */
type InviteFaqResult = "ok" | "limit_reached" | "not_found";
type InviteFaqWriteAttrs = { action: InviteFaqAction; result: InviteFaqResult };

/**
 * Outcome of a public image serve:
 *  - `cache_hit`   — served from the Worker Cache API; the (billed) Images
 *                    binding was NOT invoked. The cost win we instrument for.
 *  - `transformed` — cache miss; the Images binding produced the requested
 *                    variant (and the result was written back to the cache).
 *  - `original`    — fell back to the raw R2 bytes because the binding was
 *                    absent (local/dev/tests) or the transform failed.
 *  - `not_modified` — a revalidation whose `If-None-Match` named the image's
 *                    tag: answered 304 with no cache lookup, R2 read or
 *                    transform.
 * `variant` + `format` are the bounded unions from the transform module — never
 * the slug or any per-wedding value.
 */
type ImageTransformAttrs = {
  result: "cache_hit" | "transformed" | "original" | "not_modified";
  variant: ImageVariant;
  format: OutputFormat;
};
type AccountLinkRequestsAttrs = { result: AccountLinkResult };
type AccountLinkUnlinksAttrs = { result: "ok" | "error" };
/** How a household session's member was chosen. */
type HouseholdMemberSource = "picked" | "auto_single";
type HouseholdMemberChosenAttrs = { source: HouseholdMemberSource };
/** How this browser's musubi sign-in compares with the chosen member's link. */
export type AccountLinkMatchResult = "match" | "mismatch" | "signed_out" | "unlinked";
type AccountLinkMatchAttrs = { result: AccountLinkMatchResult };
type AccountLinkResolveDurationAttrs = { result: ResolveResult };
type OriginGuardRejectionsAttrs = { reason: OriginRejectReason };
type FamilyCodeRegeneratedAttrs = { result: FamilyCodeRegenResult };
type WeddingRemintedAttrs = { result: WeddingRemintResult; style: "simple" | "secure" };
type FamilyCodeSharedAttrs = { result: FamilyCodeSharedResult };
type FamilyDeactivatedAttrs = { action: FamilyDeactivateAction; result: FamilyDeactivatedResult };
type InviteOpenedAttrs = { result: InviteOpenedResult };
type WeddingCreatedAttrs = { result: WeddingCreatedResult };
type WeddingDeletedAttrs = { result: WeddingDeletedResult };
type WeddingRestoredAttrs = { result: WeddingRestoredResult };
type WeddingPurgedAttrs = { result: WeddingPurgedResult };
type AccountDeletionPreviewAttrs = { result: AccountDeletionPreviewResult };
type AccountDeletionErasureAttrs = { result: AccountDeletionErasureResult };
type AccountDeletionWeddingAttrs = { outcome: AccountDeletionWeddingOutcome };
type AccountRemovalAttrs = { result: AccountRemovalResult };
type GuestRemovalAttrs = { result: GuestRemovalResult };
type OperatorErasureAttrs = { result: OperatorErasureResult };
type AccountExportAttrs = { result: AccountExportResult };
type WeddingArchiveDownloadAttrs = { result: WeddingArchiveDownloadResult };
type WeddingArchiveFileAttrs = { status: WeddingArchiveFileStatus };
type OwnerNoticeAttrs = { kind: OwnerNoticeKind; result: OwnerNoticeResult };
type StripeUnmatchedAttrs = { event: StripeUnmatchedEvent; account: StripeUnmatchedAccount };
type StripeOAuthAttrs = { outcome: StripeOAuthOutcome };
type StripeRetireAttrs = { outcome: StripeRetireOutcome };
type StripeHandBackAttrs = { result: StripeHandBackResult };
type WeddingSettingsSavedAttrs = { result: WeddingSettingsSavedResult };
type HostAddedAttrs = { result: HostAddResult; role: HostMetricRole };
type HostRemovedAttrs = { result: HostRemoveResult; actor: HostRemoveActor };
type HostRoleChangedAttrs = { result: HostRoleChangeResult; role: HostMetricRole };
type HostRunSheetScopeChangedAttrs = {
  result: HostRunSheetScopeResult;
  scope: HostMetricRunSheetScope;
};
type HostResolveDurationAttrs = { result: ResolveResult };
export type CspReportAttrs = {
  effectiveDirective: CspDirective;
  site: CspSite;
  disposition: CspDisposition;
};

// ---------------------------------------------------------------------------
// Instruments.
// ---------------------------------------------------------------------------

const claimAttempts = createCounter<ClaimAttemptsAttrs>({
  name: CIRE_METRICS.claimAttempts,
  description:
    "Guest claim-code attempts, by outcome — a spike of invalid_credentials is a probing signal",
  unit: "{attempt}",
});

const claimLookupDuration = createHistogram<ClaimLookupDurationAttrs>({
  name: CIRE_METRICS.claimLookupDuration,
  description:
    "claimService.lookup and .restore latency (the invite reads, and beside them the account-link state)",
  unit: "s",
  boundaries: LATENCY_BUCKETS_SECONDS,
});

const sessionCreated = createCounter<SessionCreatedAttrs>({
  name: CIRE_METRICS.sessionCreated,
  description: "Guest session-cookie creations, by outcome",
  unit: "{session}",
});

const sessionSwept = createCounter<SessionSweptAttrs>({
  name: CIRE_METRICS.sessionSwept,
  description:
    "Expired guest sessions deleted by the scheduled sweeper — increment is the row count, so the sum tracks reclaimed rows",
  unit: "{session}",
});

const organiserSessionCreated = createCounter<OrganiserSessionCreatedAttrs>({
  name: CIRE_METRICS.organiserSessionCreated,
  description: "Organiser session-cookie creations after an OSN OIDC sign-in, by outcome",
  unit: "{session}",
});

const organiserSessionProfileRefreshed = createCounter<OrganiserSessionProfileRefreshedAttrs>({
  name: CIRE_METRICS.organiserSessionProfileRefreshed,
  description: "Organiser session profile refreshes from OSN, by outcome",
  unit: "{refresh}",
});

const organiserSessionSwept = createCounter<OrganiserSessionSweptAttrs>({
  name: CIRE_METRICS.organiserSessionSwept,
  description:
    "Expired organiser sessions deleted by the scheduled sweeper — increment is the row count, so the sum tracks reclaimed rows",
  unit: "{session}",
});

const oidcLogin = createCounter<OidcLoginAttrs>({
  name: CIRE_METRICS.oidcLogin,
  description: "OSN OIDC sign-in legs, by outcome",
  unit: "{attempt}",
});

const organiserSessionRevoked = createCounter<OrganiserSessionRevokedAttrs>({
  name: CIRE_METRICS.organiserSessionRevoked,
  description:
    "Back-channel organiser-session revocations via the internal endpoint (OSN-side revoke / account-delete), by outcome",
  unit: "{revocation}",
});

const guestDataSwept = createCounter<GuestDataSweptAttrs>({
  name: CIRE_METRICS.guestDataSwept,
  description:
    "Guest rows deleted by the scheduled retention sweep (1 year after a wedding's final event, or 3 years after its creation when an event's date cannot be read or it has no events) — increment is the row count, so the sum tracks reclaimed guest records",
  unit: "{guest}",
});

const giftSummaryWritten = createCounter<GiftSummaryWrittenAttrs>({
  name: CIRE_METRICS.giftSummaryWritten,
  description:
    "Weddings whose parting gift summary the retention sweep wrote, or failed to write (and so held back from that run's delete), by result",
  unit: "{wedding}",
});

const giftSummaryUnmailed = createCounter<GiftSummaryUnmailedAttrs>({
  name: CIRE_METRICS.giftSummaryUnmailed,
  description:
    "Weddings whose written gift summary reached no owner, by reason — sends that fail are counted by template in osn.email.send.attempts",
  unit: "{wedding}",
});

const vendorClaimsSwept = createCounter<VendorClaimsSweptAttrs>({
  name: CIRE_METRICS.vendorClaimsSwept,
  description:
    "Expired vendor-claim tokens deleted by the scheduled sweep — increment is the row count, so the sum tracks reclaimed rows",
  unit: "{claim}",
});

const vendorClaimReview = createCounter<VendorClaimReviewAttrs>({
  name: CIRE_METRICS.vendorClaimReview,
  description:
    "Vendor claims held for operator review — redeemed (requested), confirmed and handed to the vendor (handed_off), a hand-off that failed, or the daily operator reminder sent (operator_alerted) or failed",
  unit: "{claim}",
});

const stalePreviewsSwept = createCounter<StalePreviewsSweptAttrs>({
  name: CIRE_METRICS.stalePreviewsSwept,
  description:
    "Abandoned preview change rows (never applied within the staleness window) deleted by the scheduled sweep — increment is the row count",
  unit: "{preview}",
});

const r2ObjectsSwept = createCounter<R2ObjectsSweptAttrs>({
  name: CIRE_METRICS.r2ObjectsSwept,
  description:
    "R2 objects deleted once no D1 row names them — by the retention and stale-preview sweeps, the wedding purge and the before-image prune (cire-sheets), registry picture removal and the wedding purge (cire-assets), and the orphan reconcilers of both buckets. Increment is the object count, so the sum tracks reclaimed objects per bucket",
  unit: "{object}",
});

const r2ReconcileBatchSize = createHistogram<R2ReconcileBatchSizeAttrs>({
  name: CIRE_METRICS.r2ReconcileBatchSize,
  description:
    "Objects in each delete batch an R2 orphan reconciler sends, by bucket — one record per batch, at most one a run, so the count is the runs that deleted and the sum the objects sent (the run cap is 500)",
  unit: "{object}",
  boundaries: [1, 10, 50, 100, 250, 500],
});

const hostCodeEnsured = createCounter<HostCodeEnsuredAttrs>({
  name: CIRE_METRICS.hostCodeEnsured,
  description: "Organiser host-code (invite preview) find-or-create calls, by outcome",
  unit: "{ensure}",
});

const rsvpUpserted = createCounter<RsvpUpsertedAttrs>({
  name: CIRE_METRICS.rsvpUpserted,
  description: "RSVP upserts (one per (guest,event) pair), by terminal status + writer",
  unit: "{rsvp}",
});

const registryItemWrite = createCounter<RegistryItemWriteAttrs>({
  name: CIRE_METRICS.registryItemWrite,
  description: "Organiser registry item writes, by action and item kind",
  unit: "{write}",
});

const registryGift = createCounter<RegistryGiftAttrs>({
  name: CIRE_METRICS.registryGift,
  description: "Registry gift-log thank-you toggles and note hides, by action",
  unit: "{gift}",
});

const seatingPlanWrite = createCounter<SeatingPlanWriteAttrs>({
  name: CIRE_METRICS.seatingPlanWrite,
  description: "Seating-plan writes, by action",
  unit: "{write}",
});

const seatingTableWrite = createCounter<SeatingTableWriteAttrs>({
  name: CIRE_METRICS.seatingTableWrite,
  description: "Seating-table writes, by action",
  unit: "{write}",
});

const seatingSeatWrite = createCounter<SeatingSeatWriteAttrs>({
  name: CIRE_METRICS.seatingSeatWrite,
  description: "Seat writes that changed where a guest sits, by action",
  unit: "{write}",
});

const seatingWriteRefused = createCounter<SeatingWriteRefusedAttrs>({
  name: CIRE_METRICS.seatingWriteRefused,
  description: "Seating writes the chart refused, by reason",
  unit: "{write}",
});

const upgradeCheckoutStarted = createCounter<UpgradeCheckoutStartedAttrs>({
  name: CIRE_METRICS.upgradeCheckoutStarted,
  description: "Self-serve upgrade checkouts started, by tier, starting tier and outcome",
  unit: "{attempt}",
});

const upgradePurchaseSettled = createCounter<UpgradePurchaseSettledAttrs>({
  name: CIRE_METRICS.upgradePurchaseSettled,
  description: "Upgrade purchases settled by the platform webhook, by tier and outcome",
  unit: "{purchase}",
});

const tierGatePaymentRequired = createCounter<TierGatePaymentRequiredAttrs>({
  name: CIRE_METRICS.tierGatePaymentRequired,
  description: "Requests the tier gate refused with 402, by the tier the route needs",
  unit: "{request}",
});

const tierUnlockCodeRedemptions = createCounter<UnlockCodeRedemptionAttrs>({
  name: CIRE_METRICS.tierUnlockCodeRedemptions,
  description: "Unlock-code redemption attempts, by outcome",
  unit: "{attempt}",
});

const registryLinkPreview = createCounter<RegistryLinkPreviewAttrs>({
  name: CIRE_METRICS.registryLinkPreview,
  description: "Registry link-preview attempts, by outcome",
  unit: "{preview}",
});

const registryImageSave = createCounter<RegistryImageSaveAttrs>({
  name: CIRE_METRICS.registryImageSave,
  description: "Registry item image saves, by source + outcome",
  unit: "{save}",
});

const registryLinkThumb = createCounter<RegistryLinkThumbAttrs>({
  name: CIRE_METRICS.registryLinkThumb,
  description: "Registry link-picker thumbnails, by outcome",
  unit: "{thumbnail}",
});

const d1SessionMissing = createCounter<D1SessionMissingAttrs>({
  name: CIRE_METRICS.d1SessionMissing,
  description:
    "D1 queries prepared on the raw binding because no session was in scope, by Worker entry point. Should be zero",
  unit: "{query}",
});

const rsvpBlocked = createCounter<RsvpBlockedAttrs>({
  name: CIRE_METRICS.rsvpBlocked,
  description: "Guest RSVP submits refused before any write, by gate",
  unit: "{rsvp}",
});

const rsvpChangeRecorded = createCounter<RsvpChangeRecordedAttrs>({
  name: CIRE_METRICS.rsvpChangeRecorded,
  description: "Guest-side RSVP changes written to the change log, by kind",
  unit: "{change}",
});

const rsvpChangeSwept = createCounter<RsvpChangeSweptAttrs>({
  name: CIRE_METRICS.rsvpChangeSwept,
  description:
    "RSVP change-log rows deleted by the scheduled 90-day purge — increment is the row count",
  unit: "{change}",
});

const rsvpDigestEmails = createCounter<RsvpDigestEmailsAttrs>({
  name: CIRE_METRICS.rsvpDigestEmails,
  description: "Daily RSVP digest recipients handled by the cron, by outcome",
  unit: "{email}",
});

const plusOneChanged = createCounter<PlusOneChangedAttrs>({
  name: CIRE_METRICS.plusOneChanged,
  description: "Plus-one rows named, renamed or removed, by action and actor",
  unit: "{plus_one}",
});

const guestEmailChanged = createCounter<GuestEmailChangedAttrs>({
  name: CIRE_METRICS.guestEmailChanged,
  description: "Guest email addresses set or cleared, by who changed them",
  unit: "{address}",
});

const guestEmailBlocked = createCounter<GuestEmailBlockedAttrs>({
  name: CIRE_METRICS.guestEmailBlocked,
  description: "Guest email writes refused, by reason",
  unit: "{request}",
});

const checklistTemplateApplied = createCounter<ChecklistTemplateAppliedAttrs>({
  name: CIRE_METRICS.checklistTemplateApplied,
  description: "Checklist tasks added from a template, by template",
  unit: "{task}",
});

const taskAssignmentChanged = createCounter<TaskAssignmentChangedAttrs>({
  name: CIRE_METRICS.taskAssignmentChanged,
  description: "Seats put on or taken off a checklist task, by action and outcome",
  unit: "{request}",
});

const taskRunTimeChanged = createCounter<TaskRunTimeChangedAttrs>({
  name: CIRE_METRICS.taskRunTimeChanged,
  description: "Run-time writes on a checklist task, by kind and outcome",
  unit: "{request}",
});

const runSheetReadCompleted = createCounter<RunSheetReadCompletedAttrs>({
  name: CIRE_METRICS.runSheetReadCompleted,
  description: "Day-of run-sheet reads, by the scope served and outcome",
  unit: "{request}",
});

const plusOneBlocked = createCounter<PlusOneBlockedAttrs>({
  name: CIRE_METRICS.plusOneBlocked,
  description: "Guest plus-one writes refused before any write, by gate",
  unit: "{request}",
});

const plusOnePermissionSet = createCounter<PlusOnePermissionSetAttrs>({
  name: CIRE_METRICS.plusOnePermissionSet,
  description: "Organiser plus-one permission writes, by scope and new value",
  unit: "{write}",
});

const dietaryPreset = createCounter<DietaryPresetAttrs>({
  name: CIRE_METRICS.dietaryPreset,
  description:
    "Dietary presets on GUEST-submitted RSVP replies that are attending or maybe, by preset — a declined reply stores its presets but feeds no plate, so it is not counted, and the organiser-recorded path (PUT .../rsvps/:eventId) feeds this counter nothing at all",
  unit: "{selection}",
});

const rsvpBatchSize = createHistogram<Record<never, never>>({
  name: CIRE_METRICS.rsvpBatchSize,
  description: "Distribution of RSVP batch sizes (pairs submitted per request)",
  unit: "{rsvp}",
  boundaries: [1, 2, 5, 10, 25, 50, 100],
});

const importApplied = createCounter<ImportSimpleAttrs>({
  name: CIRE_METRICS.importApplied,
  description: "Spreadsheet import applies, by outcome",
  unit: "{import}",
});

const importRows = createHistogram<ImportRowsAttrs>({
  name: CIRE_METRICS.importRows,
  description: "Rows created per applied import, by entity class",
  unit: "{row}",
  boundaries: [0, 1, 5, 10, 25, 50, 100, 250, 500, 1000],
});

const importReverted = createCounter<ImportSimpleAttrs>({
  name: CIRE_METRICS.importReverted,
  description: "Spreadsheet import reverts, by outcome",
  unit: "{revert}",
});

const importParseRejected = createCounter<ImportParseRejectedAttrs>({
  name: CIRE_METRICS.importParseRejected,
  description: "Uploaded CSVs rejected by the parser, by bucketed reason",
  unit: "{rejection}",
});

const inviteSaved = createCounter<InviteSimpleAttrs>({
  name: CIRE_METRICS.inviteSaved,
  description: "Invite text-customisation saves, by outcome",
  unit: "{save}",
});

const inviteFaqWrite = createCounter<InviteFaqWriteAttrs>({
  name: CIRE_METRICS.inviteFaqWrite,
  description: "Organiser writes to the invite FAQ, by action and outcome",
  unit: "{write}",
});

const inviteAssetUploaded = createCounter<InviteSimpleAttrs>({
  name: CIRE_METRICS.inviteAssetUploaded,
  description: "Invite image uploads, by outcome",
  unit: "{upload}",
});

const inviteAssetSize = createHistogram<Record<never, never>>({
  name: CIRE_METRICS.inviteAssetSize,
  description: "Uploaded invite-image size in bytes (capped at 5 MB by the route)",
  unit: "By",
  boundaries: BYTE_BUCKETS,
});

const imageTransform = createCounter<ImageTransformAttrs>({
  name: CIRE_METRICS.imageTransform,
  description:
    "Public invite-image serves, by whether the response came from the Worker Cache API (cache_hit), the Cloudflare Images binding produced a variant (transformed), we fell back to the R2 original (original), or a revalidation was answered 304 with no body (not_modified), plus the resolved variant + output format",
  unit: "{serve}",
});

const accountLinkRequests = createCounter<AccountLinkRequestsAttrs>({
  name: CIRE_METRICS.accountLinkRequests,
  description: "Guest account-link POST attempts, by outcome",
  unit: "{request}",
});

const accountLinkUnlinks = createCounter<AccountLinkUnlinksAttrs>({
  name: CIRE_METRICS.accountLinkUnlinks,
  description: "Guest account-link removals, by outcome",
  unit: "{unlink}",
});

const householdMemberChosen = createCounter<HouseholdMemberChosenAttrs>({
  name: CIRE_METRICS.householdMemberChosen,
  description: "Household sessions that chose which member they are, by how",
  unit: "{choice}",
});

const householdMemberCleared = createCounter<Record<string, never>>({
  name: CIRE_METRICS.householdMemberCleared,
  description: "Household member choices cleared by Not you?",
  unit: "{choice}",
});

const accountLinkMatch = createCounter<AccountLinkMatchAttrs>({
  name: CIRE_METRICS.accountLinkMatch,
  description:
    "Claim and restore reads comparing the chosen member's link with the browser's sign-in",
  unit: "{read}",
});

const accountLinkResolveDuration = createHistogram<AccountLinkResolveDurationAttrs>({
  name: CIRE_METRICS.accountLinkResolveDuration,
  description: "S2S osn-api profile→account resolve latency (the ARC call)",
  unit: "s",
  boundaries: LATENCY_BUCKETS_SECONDS,
});

const originGuardRejections = createCounter<OriginGuardRejectionsAttrs>({
  name: CIRE_METRICS.originGuardRejections,
  description: "State-changing requests rejected by the CSRF origin guard, by reason",
  unit: "{rejection}",
});

const familyCodeRegenerated = createCounter<FamilyCodeRegeneratedAttrs>({
  name: CIRE_METRICS.familyCodeRegenerated,
  description: "Organiser-triggered per-family claim-code regenerations, by outcome",
  unit: "{regeneration}",
});

const weddingReminted = createCounter<WeddingRemintedAttrs>({
  name: CIRE_METRICS.weddingReminted,
  description:
    "Bulk wedding-wide claim-code re-mints onto a new style (C3), by outcome + target style",
  unit: "{remint}",
});

const familyCodeShared = createCounter<FamilyCodeSharedAttrs>({
  name: CIRE_METRICS.familyCodeShared,
  description:
    "Families marked 'shared' when the organiser copied their invite message, by outcome",
  unit: "{share}",
});

const familyDeactivated = createCounter<FamilyDeactivatedAttrs>({
  name: CIRE_METRICS.familyDeactivated,
  description:
    "Family deactivate / reactivate toggles (organiser cutting off or restoring a withdrawn invite's claim code), by action + outcome",
  unit: "{toggle}",
});

const inviteOpened = createCounter<InviteOpenedAttrs>({
  name: CIRE_METRICS.inviteOpened,
  description:
    "First real guest opens of a family invite (an actual claim, host-preview excluded), by outcome — the reliable 'Opened' signal distinct from the organiser-copied 'Sent'",
  unit: "{open}",
});

const weddingCreated = createCounter<WeddingCreatedAttrs>({
  name: CIRE_METRICS.weddingCreated,
  description: "Organiser wedding creations (multi-wedding portal), by outcome",
  unit: "{wedding}",
});

const weddingDeleted = createCounter<WeddingDeletedAttrs>({
  name: CIRE_METRICS.weddingDeleted,
  description: "Owner soft deletes of a wedding, by outcome",
  unit: "{wedding}",
});

const ownerNotice = createCounter<OwnerNoticeAttrs>({
  name: CIRE_METRICS.ownerNotice,
  description: "Owner notices (owner removed or demoted, wedding deleted), by kind and outcome",
  unit: "{notice}",
});

const ownerNoticeMarkerCalls = createCounter<{
  op: OwnerNoticeMarkerOp;
  result: OwnerNoticeMarkerResult;
}>({
  name: CIRE_METRICS.ownerNoticeMarkerCalls,
  description: "Reads and writes of the marks that an erased payout holder's owners were told",
  unit: "{call}",
});

const weddingRestored = createCounter<WeddingRestoredAttrs>({
  name: CIRE_METRICS.weddingRestored,
  description: "Owner restores of a soft-deleted wedding, by outcome",
  unit: "{wedding}",
});

const weddingPurged = createCounter<WeddingPurgedAttrs>({
  name: CIRE_METRICS.weddingPurged,
  description:
    "Soft-deleted weddings past their restore window, per daily purge: hard-deleted, held for money or a change still in flight, or failed",
  unit: "{wedding}",
});

const accountDeletionPreviews = createCounter<AccountDeletionPreviewAttrs>({
  name: CIRE_METRICS.accountDeletionPreviews,
  description: "osn-api's account-deletion previews answered, by outcome",
  unit: "{preview}",
});

const accountDeletionErasures = createCounter<AccountDeletionErasureAttrs>({
  name: CIRE_METRICS.accountDeletionErasures,
  description: "osn-api's account erasure calls, by outcome",
  unit: "{call}",
});

const accountDeletionWeddings = createCounter<AccountDeletionWeddingAttrs>({
  name: CIRE_METRICS.accountDeletionWeddings,
  description: "Weddings an erased account owned, by what the erasure did to each",
  unit: "{wedding}",
});

const accountRemovalRequests = createCounter<AccountRemovalAttrs>({
  name: CIRE_METRICS.accountRemovalRequests,
  description:
    "Hosts' requests to remove their Cire data and keep their Musubi account, by outcome",
  unit: "{request}",
});

const guestRemovalRequests = createCounter<GuestRemovalAttrs>({
  name: CIRE_METRICS.guestRemovalRequests,
  description:
    "Guests' requests to remove the links between their Musubi account and Cire's guest seats, by outcome",
  unit: "{request}",
});

const operatorErasureRequests = createCounter<OperatorErasureAttrs>({
  name: CIRE_METRICS.operatorErasureRequests,
  description:
    "Operators' calls to erase a payout account holder's Cire data, all but the held seat, by outcome",
  unit: "{request}",
});

const accountExportRequests = createCounter<AccountExportAttrs>({
  name: CIRE_METRICS.accountExportRequests,
  description: "osn-api's account-export calls for a person's cire section, by outcome",
  unit: "{call}",
});

const weddingArchiveDownloads = createCounter<WeddingArchiveDownloadAttrs>({
  name: CIRE_METRICS.weddingArchiveDownloads,
  description: "Whole-wedding archive downloads, written to their end or failed",
  unit: "{download}",
});

const weddingArchiveFiles = createCounter<WeddingArchiveFileAttrs>({
  name: CIRE_METRICS.weddingArchiveFiles,
  description:
    "R2 objects a whole-wedding archive tried to hold: included, kept out by a limit, missing, unreadable, or with no bucket bound",
  unit: "{file}",
});

const weddingPurgeBacklog = createHistogram<Record<never, never>>({
  name: CIRE_METRICS.weddingPurgeBacklog,
  description:
    "Deleted weddings due for purge that a run left for a later one because of its per-run cap",
  unit: "{wedding}",
  boundaries: [0, 1, 3, 10, 30, 100],
});

const registryStripeUnmatched = createCounter<StripeUnmatchedAttrs>({
  name: CIRE_METRICS.registryStripeUnmatched,
  description:
    "Stripe Connect refund and dispute events whose gift cire has no row for, by event and account type",
  unit: "{event}",
});

const registryStripeOAuth = createCounter<StripeOAuthAttrs>({
  name: CIRE_METRICS.registryStripeOAuth,
  description: "Stripe Connect OAuth callbacks, by outcome",
  unit: "{callback}",
});

const registryStripeRetire = createCounter<StripeRetireAttrs>({
  name: CIRE_METRICS.registryStripeRetire,
  description: "Retires of a wedding's Stripe account, by recorded standing or refusal",
  unit: "{request}",
});

const registryStripeHandBack = createCounter<StripeHandBackAttrs>({
  name: CIRE_METRICS.registryStripeHandBack,
  description: "Retired Standard accounts the hand-back sweep reached, by result",
  unit: "{account}",
});

const weddingSettingsSaved = createCounter<WeddingSettingsSavedAttrs>({
  name: CIRE_METRICS.weddingSettingsSaved,
  description: "Wedding-profile (Settings) saves, by outcome",
  unit: "{save}",
});

const settingsOwnerOnlyRefused = createCounter<Record<string, never>>({
  name: CIRE_METRICS.settingsOwnerOnlyRefused,
  description: "Settings writes refused by the field-level owner check",
  unit: "{refusal}",
});

const hostAdded = createCounter<HostAddedAttrs>({
  name: CIRE_METRICS.hostAdded,
  description: "Co-host add-by-handle attempts, by outcome and the role asked for",
  unit: "{host}",
});

const hostRemoved = createCounter<HostRemovedAttrs>({
  name: CIRE_METRICS.hostRemoved,
  description: "Seat removals, owners' included, by outcome and by route (removal or self-leave)",
  unit: "{host}",
});

const hostRoleChanged = createCounter<HostRoleChangedAttrs>({
  name: CIRE_METRICS.hostRoleChanged,
  description: "Seat role changes, by outcome and the role asked for",
  unit: "{host}",
});

const hostRunSheetScopeChanged = createCounter<HostRunSheetScopeChangedAttrs>({
  name: CIRE_METRICS.hostRunSheetScopeChanged,
  description: "Helper run-sheet scope writes, by outcome and the scope asked for",
  unit: "{host}",
});

const hostResolveDuration = createHistogram<HostResolveDurationAttrs>({
  name: CIRE_METRICS.hostResolveDuration,
  description: "S2S osn-api handle→profile resolve latency (the ARC call for add-host)",
  unit: "s",
  boundaries: LATENCY_BUCKETS_SECONDS,
});

const cspReport = createCounter<CspReportAttrs>({
  name: CIRE_METRICS.cspReport,
  description:
    "CSP violation reports posted to the public collector by the guest site, organiser portal and vendor portal, by bounded effective-directive, site and disposition labels (the blocked URI and document URL are NEVER attributes — they are logged, reduced)",
  unit: "{report}",
});

// ---------------------------------------------------------------------------
// Recording helpers — the ONLY way cire code should emit metrics.
// ---------------------------------------------------------------------------

export const metricClaimAttempt = (result: ClaimResult): void => claimAttempts.inc({ result });

const turnstileRejected = createCounter<{ endpoint: TurnstileEndpoint }>({
  name: CIRE_METRICS.turnstileRejected,
  description: "Guest requests rejected by Turnstile siteverify (fail-closed), by surface",
  unit: "{rejection}",
});

/** Records a fail-closed Turnstile rejection on a configured guest gate. */
export const metricTurnstileRejected = (endpoint: TurnstileEndpoint): void =>
  turnstileRejected.inc({ endpoint });

export const metricSessionCreated = (result: "ok" | "error"): void =>
  sessionCreated.inc({ result });

/** Record a sweep: on success `count` is the number of expired rows deleted, so
 *  the counter sum tracks reclaimed sessions over time. A failed sweep records a
 *  single `error` increment. */
export const metricSessionSwept = (result: "ok" | "error", count = 1): void =>
  sessionSwept.add(count, { result });

export const metricOrganiserSessionCreated = (result: "ok" | "error"): void =>
  organiserSessionCreated.inc({ result });

/** Same shape as `metricSessionSwept`, for the organiser table. */
export const metricOrganiserSessionSwept = (result: "ok" | "error", count = 1): void =>
  organiserSessionSwept.add(count, { result });

export const metricOrganiserSessionProfileRefreshed = (result: "ok" | "unavailable"): void =>
  organiserSessionProfileRefreshed.inc({ result });

/** Record a back-channel revocation attempt on the internal endpoint. */
export const metricOrganiserSessionRevoked = (
  result: OrganiserSessionRevokedAttrs["result"],
): void => organiserSessionRevoked.inc({ result });

/** Record one leg of an OIDC sign-in. See `OidcLoginOutcome` for the values. */
export const metricOidcLogin = (outcome: OidcLoginOutcome): void => oidcLogin.inc({ outcome });

/** Record a retention sweep: on success `count` is the number of guest rows
 *  deleted, so the counter sum tracks reclaimed guest records over time. A
 *  failed sweep records a single `error` increment. */
export const metricGuestDataSwept = (result: "ok" | "error", count = 1): void =>
  guestDataSwept.add(count, { result });

/** `count` weddings' gift summaries reached `result` in one sweep. */
export const metricGiftSummaryWritten = (result: GiftSummaryWrittenResult, count = 1): void =>
  giftSummaryWritten.add(count, { result });

/** `count` weddings' written gift summaries reached no owner, for `reason`. */
export const metricGiftSummaryUnmailed = (reason: GiftSummaryUnmailedReason, count = 1): void =>
  giftSummaryUnmailed.add(count, { reason });

export const metricVendorClaimReview = (event: VendorClaimReviewEvent, count = 1): void =>
  vendorClaimReview.add(count, { event });

/** Same shape as `metricSessionSwept`, for expired vendor-claim tokens. */
export const metricVendorClaimsSwept = (result: "ok" | "error", count = 1): void =>
  vendorClaimsSwept.add(count, { result });

/** Same shape as `metricSessionSwept`, for abandoned preview change rows. */
export const metricStalePreviewsSwept = (result: "ok" | "error", count = 1): void =>
  stalePreviewsSwept.add(count, { result });

/** Record an R2-object reap: `count` is the number of objects in this request,
 *  so the counter sum tracks reclaimed objects per bucket. `ok` increments the
 *  successfully-deleted count; `error` the failed (orphaned) count. */
export const metricR2ObjectsSwept = (
  bucket: R2BucketAttr,
  result: "ok" | "error",
  count = 1,
): void => r2ObjectsSwept.add(count, { bucket, result });

/** Record one orphan reconciler delete batch of `size` objects. */
export const metricR2ReconcileBatch = (bucket: R2BucketAttr, size: number): void =>
  r2ReconcileBatchSize.record(size, { bucket });

export const metricHostCodeEnsured = (result: "ok" | "error"): void =>
  hostCodeEnsured.inc({ result });

export const metricRsvpUpserted = (
  status: RsvpStatus,
  source: RsvpWriter,
  result: "ok" | "error",
): void => rsvpUpserted.inc({ status, source, result });

export const metricRsvpBlocked = (reason: RsvpBlockedReason): void => rsvpBlocked.inc({ reason });

/** One guest-side RSVP change written to the change log. */
export const metricRsvpChangeRecorded = (kind: RsvpChangeKind): void =>
  rsvpChangeRecorded.inc({ kind });

/** Same shape as `metricVendorClaimsSwept`, for the change-log purge. */
export const metricRsvpChangeSwept = (result: "ok" | "error", count = 1): void =>
  rsvpChangeSwept.add(count, { result });

/** `count` digest recipients reached `outcome` in one run. */
export const metricRsvpDigestEmails = (outcome: RsvpDigestOutcome, count = 1): void =>
  rsvpDigestEmails.add(count, { outcome });

export const metricPlusOneChanged = (action: PlusOneAction, actor: PlusOneActor, count = 1): void =>
  plusOneChanged.add(count, { action, actor });

/** `count` guest addresses `by` set or cleared in one write. */
export const metricGuestEmailChanged = (
  by: GuestEmailActor,
  action: GuestEmailAction,
  count = 1,
): void => guestEmailChanged.add(count, { by, action });

/** One guest email write refused, and why. */
export const metricGuestEmailBlocked = (reason: GuestEmailBlockReason): void =>
  guestEmailBlocked.inc({ reason });

/** Tasks one apply of a checklist template added (none when every picked item
 *  was already on the list). */
export const metricChecklistTemplateApplied = (
  template: ChecklistTemplateId,
  count: number,
): void => checklistTemplateApplied.add(count, { template });

/** One seat put on or taken off a checklist task, and how it ended. */
export const metricTaskAssignmentChanged = (
  action: TaskAssignmentAction,
  result: TaskAssignmentResult,
): void => taskAssignmentChanged.inc({ action, result });

/** One run-time write on a checklist task, and how it ended. */
export const metricTaskRunTimeChanged = (kind: TaskRunTimeKind, result: TaskRunTimeResult): void =>
  taskRunTimeChanged.inc({ kind, result });

/** One run-sheet read, the scope it served, and how it ended. */
export const metricRunSheetRead = (scope: RunSheetScopeAttr, result: RunSheetReadResult): void =>
  runSheetReadCompleted.inc({ scope, result });

export const metricPlusOneBlocked = (reason: PlusOneBlockedReason): void =>
  plusOneBlocked.inc({ reason });

export const metricPlusOnePermissionSet = (scope: PlusOnePermissionScope, allowed: boolean): void =>
  plusOnePermissionSet.inc({ scope, allowed: allowed ? "on" : "off" });

export const metricRegistryItemWrite = (
  action: RegistryItemAction,
  kind: RegistryItemKindAttr,
): void => registryItemWrite.inc({ action, kind });

export const metricRegistryGift = (action: RegistryGiftAction): void =>
  registryGift.inc({ action });

export const metricSeatingPlanWrite = (action: SeatingPlanAction): void =>
  seatingPlanWrite.inc({ action });

export const metricSeatingTableWrite = (action: SeatingTableAction): void =>
  seatingTableWrite.inc({ action });

export const metricSeatingSeatWrite = (action: SeatingSeatAction): void =>
  seatingSeatWrite.inc({ action });

export const metricSeatingWriteRefused = (reason: SeatingRefusedReason): void =>
  seatingWriteRefused.inc({ reason });

export const metricUpgradeCheckoutStarted = (
  tier: PaidTier,
  fromTier: Tier,
  result: UpgradeCheckoutResult,
): void => upgradeCheckoutStarted.inc({ tier, from_tier: fromTier, result });

export const metricUpgradePurchaseSettled = (
  tier: UpgradeTier,
  outcome: UpgradeSettleOutcome,
): void => upgradePurchaseSettled.inc({ tier, outcome });

export const metricTierGatePaymentRequired = (requiredTier: PaidTier): void =>
  tierGatePaymentRequired.inc({ required_tier: requiredTier });

export const metricUnlockCodeRedemption = (outcome: UnlockCodeOutcome): void =>
  tierUnlockCodeRedemptions.inc({ outcome });

export const metricRegistryLinkPreview = (result: RegistryLinkPreviewResult): void =>
  registryLinkPreview.inc({ result });

export const metricRegistryImageSave = (
  source: RegistryImageSource,
  result: RegistryImageSaveResult,
): void => registryImageSave.inc({ source, result });

export const metricRegistryLinkThumb = (result: RegistryLinkThumbResult): void =>
  registryLinkThumb.inc({ result });

export const metricD1SessionMissing = (entry: D1SessionEntry): void =>
  d1SessionMissing.inc({ entry });

export const metricRsvpBatchSize = (size: number): void => rsvpBatchSize.record(size, {});

/**
 * One increment per preset on an accepted reply.
 *
 * The attribute is the preset key, which is a closed sixteen-value union from
 * `@cire/dietary` — bounded by construction, never a guest, household or event
 * id. It is the only measure of whether the picker displaced free text, which is
 * the claim the feature rests on: a caterer counting vegetarians by hand is the
 * thing it exists to stop.
 */
export const metricDietaryPreset = (preset: DietaryPreset): void => dietaryPreset.inc({ preset });

export const metricImportApplied = (
  result: "ok" | "error",
  rows?: Record<ImportEntity, number>,
): void => {
  importApplied.inc({ result });
  if (result === "ok" && rows) {
    importRows.record(rows.events, { entity: "events" });
    importRows.record(rows.families, { entity: "families" });
    importRows.record(rows.guests, { entity: "guests" });
  }
};

export const metricImportReverted = (result: "ok" | "error"): void =>
  importReverted.inc({ result });

export const metricImportParseRejected = (reason: ParseRejectReason): void =>
  importParseRejected.inc({ reason });

/** Map a spreadsheet tagged-error `_tag` to the bounded rejection bucket. */
export const bucketParseReason = (tag: string): ParseRejectReason => {
  switch (tag) {
    case "FormulaInjectionDetected":
      return "formula_injection";
    case "MissingRequiredColumn":
      return "missing_column";
    case "UnmatchedEventColumn":
      return "unmatched_event_column";
    case "MalformedSpreadsheet":
      return "malformed";
    default:
      return "other";
  }
};

export const metricInviteSaved = (result: "ok" | "error"): void => inviteSaved.inc({ result });

export const metricInviteFaqWrite = (action: InviteFaqAction, result: InviteFaqResult): void =>
  inviteFaqWrite.inc({ action, result });

export const metricInviteAssetUploaded = (result: "ok" | "error", byteLength?: number): void => {
  inviteAssetUploaded.inc({ result });
  if (result === "ok" && byteLength !== undefined) inviteAssetSize.record(byteLength, {});
};

/** Record a public image serve: `cache_hit` when served from the Worker Cache
 *  API (binding not invoked), `transformed` when the Images binding produced the
 *  variant, `original` when we fell back to the raw R2 bytes. */
export const metricImageTransform = (
  result: ImageTransformAttrs["result"],
  variant: ImageVariant,
  format: OutputFormat,
): void => imageTransform.inc({ result, variant, format });

export const metricAccountLinkRequest = (result: AccountLinkResult): void =>
  accountLinkRequests.inc({ result });

export const metricAccountLinkUnlink = (result: "ok" | "error"): void =>
  accountLinkUnlinks.inc({ result });

export const metricHouseholdMemberChosen = (source: HouseholdMemberSource): void =>
  householdMemberChosen.inc({ source });

export const metricHouseholdMemberCleared = (): void => householdMemberCleared.inc({});

export const metricAccountLinkMatch = (result: AccountLinkMatchResult): void =>
  accountLinkMatch.inc({ result });

export const metricOriginGuardRejection = (reason: OriginRejectReason): void =>
  originGuardRejections.inc({ reason });

export const metricFamilyCodeRegenerated = (result: FamilyCodeRegenResult): void =>
  familyCodeRegenerated.inc({ result });

export const metricWeddingReminted = (
  result: WeddingRemintResult,
  style: "simple" | "secure",
): void => weddingReminted.inc({ result, style });

export const metricFamilyCodeShared = (result: FamilyCodeSharedResult): void =>
  familyCodeShared.inc({ result });

/** Record a family deactivate / reactivate toggle, by which way it went + outcome. */
export const metricFamilyDeactivated = (
  action: FamilyDeactivateAction,
  result: FamilyDeactivatedResult,
): void => familyDeactivated.inc({ action, result });

/** Record a FIRST guest open of an invite (the best-effort claim-path write).
 *  `ok` = the timestamp was recorded; `error` = the best-effort write failed
 *  (the claim itself still succeeded). Host-preview opens are never recorded. */
export const metricInviteOpened = (result: InviteOpenedResult): void =>
  inviteOpened.inc({ result });

export const metricWeddingCreated = (result: WeddingCreatedResult): void =>
  weddingCreated.inc({ result });

export const metricWeddingDeleted = (result: WeddingDeletedResult): void =>
  weddingDeleted.inc({ result });

export const metricOwnerNotice = (kind: OwnerNoticeKind, result: OwnerNoticeResult): void =>
  ownerNotice.inc({ kind, result });

export const metricOwnerNoticeMarkerCall = (
  op: OwnerNoticeMarkerOp,
  result: OwnerNoticeMarkerResult,
): void => ownerNoticeMarkerCalls.inc({ op, result });

export const metricWeddingRestored = (result: WeddingRestoredResult): void =>
  weddingRestored.inc({ result });

/** Weddings one purge run hard-deleted, held or failed on. Zero adds nothing. */
export const metricWeddingPurged = (result: WeddingPurgedResult, count: number): void => {
  if (count > 0) weddingPurged.add(count, { result });
};

export const metricAccountDeletionPreview = (result: AccountDeletionPreviewResult): void =>
  accountDeletionPreviews.inc({ result });

export const metricAccountDeletionErasure = (result: AccountDeletionErasureResult): void =>
  accountDeletionErasures.inc({ result });

export const metricAccountDeletionWedding = (outcome: AccountDeletionWeddingOutcome): void =>
  accountDeletionWeddings.inc({ outcome });

export const metricAccountRemoval = (result: AccountRemovalResult): void =>
  accountRemovalRequests.inc({ result });

export const metricGuestRemoval = (result: GuestRemovalResult): void =>
  guestRemovalRequests.inc({ result });

export const metricOperatorErasure = (result: OperatorErasureResult): void =>
  operatorErasureRequests.inc({ result });

export const metricAccountExport = (result: AccountExportResult): void =>
  accountExportRequests.inc({ result });

export const metricWeddingArchiveDownload = (result: WeddingArchiveDownloadResult): void =>
  weddingArchiveDownloads.inc({ result });

export const metricWeddingArchiveFile = (status: WeddingArchiveFileStatus): void =>
  weddingArchiveFiles.inc({ status });

/** The purge backlog one run left behind, recorded every run (zero included). */
export const metricWeddingPurgeBacklog = (due: number): void => weddingPurgeBacklog.record(due, {});

export const metricRegistryStripeUnmatched = (
  event: StripeUnmatchedEvent,
  account: StripeUnmatchedAccount,
): void => registryStripeUnmatched.inc({ event, account });

export const metricRegistryStripeOAuth = (outcome: StripeOAuthOutcome): void =>
  registryStripeOAuth.inc({ outcome });

export const metricRegistryStripeRetire = (outcome: StripeRetireOutcome): void =>
  registryStripeRetire.inc({ outcome });

export const metricRegistryStripeHandBack = (result: StripeHandBackResult, count: number): void => {
  if (count > 0) registryStripeHandBack.add(count, { result });
};

export const metricWeddingSettingsSaved = (result: WeddingSettingsSavedResult): void =>
  weddingSettingsSaved.inc({ result });

/** A settings save refused by the field-level owner check — a non-owner patch
 *  that reached past the RSVP-by deadline. Deliberately ATTRIBUTE-FREE: the
 *  refused field names are a closed set, but putting them on a metric would
 *  still multiply series for no operational gain, and the log line beside it
 *  already carries them (third observability rule — no unbounded attributes).
 *  The portal only ever sends the deadline pair, so a nonzero count means a
 *  stale tab or a hand-crafted call. */
export const metricSettingsOwnerOnlyRefused = (): void => settingsOwnerOnlyRefused.inc({});

export const metricHostAdded = (result: HostAddResult, role: HostMetricRole = "none"): void =>
  hostAdded.inc({ result, role });

export const metricHostRemoved = (result: HostRemoveResult, actor: HostRemoveActor): void =>
  hostRemoved.inc({ result, actor });

export const metricHostRoleChanged = (
  result: HostRoleChangeResult,
  role: HostMetricRole = "none",
): void => hostRoleChanged.inc({ result, role });

export const metricHostRunSheetScopeChanged = (
  result: HostRunSheetScopeResult,
  scope: HostMetricRunSheetScope = "none",
): void => hostRunSheetScopeChanged.inc({ result, scope });

/** The bounded CSP directive labels, as a runtime Set for `bucketCspDirective`. */
const CSP_DIRECTIVE_LABELS = new Set<CspDirective>([
  "default-src",
  "script-src",
  "script-src-elem",
  "script-src-attr",
  "style-src",
  "style-src-elem",
  "style-src-attr",
  "img-src",
  "font-src",
  "connect-src",
  "frame-src",
  "frame-ancestors",
  "object-src",
  "media-src",
  "worker-src",
  "manifest-src",
  "base-uri",
  "form-action",
  "child-src",
]);

/**
 * Map a browser-supplied (effective/violated) directive string onto the bounded
 * {@link CspDirective} metric label. A CSP `violated-directive` can carry the
 * source expression too (e.g. `"script-src https://evil.example"`), so we take
 * the first token, lowercase it, and only keep it if it is a known directive —
 * anything else collapses to `"other"`. This is what keeps the metric's
 * cardinality fixed regardless of what a hostile/odd client posts.
 */
export const bucketCspDirective = (directive: string | undefined): CspDirective => {
  const token = (directive ?? "").trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  return CSP_DIRECTIVE_LABELS.has(token as CspDirective) ? (token as CspDirective) : "other";
};

/**
 * Map a browser-supplied CSP report `disposition` onto the bounded
 * {@link CspDisposition} label: `enforce` or `report` (case and surrounding
 * whitespace ignored), anything else or nothing `unknown`.
 */
export const bucketCspDisposition = (disposition: string | undefined): CspDisposition => {
  const token = (disposition ?? "").trim().toLowerCase();
  return token === "enforce" || token === "report" ? token : "unknown";
};

/**
 * Record one CSP violation report by its bounded directive, site and
 * disposition. The three keys are copied out by name, so a wider object passed
 * in cannot add an attribute.
 */
export const metricCspReport = ({ effectiveDirective, site, disposition }: CspReportAttrs): void =>
  cspReport.inc({ effectiveDirective, site, disposition });

// ---------------------------------------------------------------------------
// Effect combinators for timed operations (mirrors pulse `measureSeconds`).
// ---------------------------------------------------------------------------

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
 * Time `claimService.lookup` and `.restore` into the `cire.claim.lookup.duration`
 * histogram. That includes the account-link state, which runs beside the invite
 * reads and waits at most `ACCOUNT_LINK_FLAG_WAIT` for its flag.
 */
export const measureClaimLookup = measureSecondsHelper((seconds, outcome) =>
  claimLookupDuration.record(seconds, { result: outcome }),
);

/** Time the S2S resolve into `cire.account_link.resolve.duration`. The caller
 *  records the finer `not_found` outcome separately via {@link metricAccountLinkRequest}. */
export const measureAccountLinkResolve = measureSecondsHelper((seconds, outcome) =>
  accountLinkResolveDuration.record(seconds, { result: outcome }),
);

/** Time the S2S handle→profile resolve into `cire.host.resolve.duration`. The
 *  caller records the finer `not_found` outcome separately via {@link metricHostAdded}. */
export const measureHostResolve = measureSecondsHelper((seconds, outcome) =>
  hostResolveDuration.record(seconds, { result: outcome }),
);

const deletionRecordWrites = createCounter<{
  kind: DeletionRecordKind;
  result: DeletionRecordWriteResult;
}>({
  name: CIRE_METRICS.deletionRecordWrites,
  description: "Records of erasure requests and withdrawals written to the deletion-record bucket",
  unit: "{record}",
});

export const metricDeletionRecordWrite = (
  kind: DeletionRecordKind,
  result: DeletionRecordWriteResult,
): void => deletionRecordWrites.inc({ kind, result });

/** The binding methods cire-api calls (`services/billing.ts`). */
export type BillingCallMethod = "check" | "status" | "checkout" | "portal" | "catalogue";
/** `refused`: the Worker answered with a reason; `unavailable`: it failed, timed out or is not bound. */
type BillingCallOutcome = "ok" | "refused" | "unavailable";

const billingCalls = createCounter<{ method: BillingCallMethod; outcome: BillingCallOutcome }>({
  name: CIRE_METRICS.billingCalls,
  description: "Calls over the billing Worker's service binding, by method and outcome",
  unit: "{call}",
});

export const metricBillingCall = (method: BillingCallMethod, outcome: BillingCallOutcome): void =>
  billingCalls.inc({ method, outcome });

/**
 * Where an enquiry went: `thread` (a conversation now), `buffered` (a thread
 * waiting for its vendor), `email` (the whole enquiry as an email), or
 * `fallback` (billing could not answer, so it was routed as for a subscriber).
 */
export type EnquiryRouting = "thread" | "buffered" | "email" | "fallback";
/** When it was routed: a new enquiry, one opened again, or the daily hand-off. */
export type EnquiryRoutingAt = "open" | "reopen" | "handoff";

const enquiryRouting = createCounter<{ routing: EnquiryRouting; at: EnquiryRoutingAt }>({
  name: CIRE_METRICS.enquiryRouting,
  description: "Enquiries routed to a thread, to a buffer or to email, by when they were routed",
  unit: "{enquiry}",
});

export const metricEnquiryRouting = (routing: EnquiryRouting, at: EnquiryRoutingAt): void =>
  enquiryRouting.inc({ routing, at });

const enquiryDisclosureRefused = createCounter<Record<string, never>>({
  name: CIRE_METRICS.enquiryDisclosureRefused,
  description:
    "New enquiries refused because they would go by email with the couple's address unannounced",
  unit: "{enquiry}",
});

export const metricEnquiryDisclosureRefused = (): void => enquiryDisclosureRefused.inc({});

/** Re-export the canonical `Result` union for any future cire metric that needs
 *  the full HTTP-shaped outcome set rather than the bespoke unions above. */

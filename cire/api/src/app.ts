import type { DesignMeta } from "@cire/invite-designs";
import { cors } from "@elysiajs/cors";
import { arcKidMacSecret } from "@shared/crypto/arc-kid";
import type { DeletionRecordStore } from "@shared/db-utils/deletion-records";
import { EmailService, makeLogEmailLive } from "@shared/email";
import type { SendEmailInput } from "@shared/email";
import { createFeatureFlags } from "@shared/feature-flags";
import type { FeatureFlags } from "@shared/feature-flags";
import type { OidcConfig } from "@shared/osn-auth-client/oidc-rp";
import { createRateLimiter } from "@shared/rate-limit";
import type { RateLimiterBackend } from "@shared/rate-limit";
import type { HubNamespace } from "@shared/realtime/server";
import type { TurnstileVerifier } from "@shared/turnstile";
import { Effect, Layer } from "effect";
import { Elysia } from "elysia";
import type { AnyElysia } from "elysia";

import type { Db } from "./db";
import type { EffectD1Db } from "./db/effect-handle";
import type { AccountLinking } from "./lib/account-linking";
import { deriveDigestStopKey } from "./lib/digest-stop";
import { DEFAULT_ORGANISER_ORIGIN } from "./lib/organiser-origin";
import { originGuard } from "./lib/origin-guard";
import { createOwnerNotices } from "./lib/owner-notice-email";
import type { OwnerNoticeMarkerStore } from "./lib/owner-notice-markers";
import type { OsnAuthOptions } from "./middleware/osn-auth";
import { runCireSync } from "./observability";
import { createAccountLinkPostRoute, createAccountLinkRoutes } from "./routes/account-link";
import { createAuthOidcRoutes } from "./routes/auth-oidc";
import { createBudgetReadRoutes, createBudgetWriteRoutes } from "./routes/budget";
import {
  createClaimRoutes,
  createClaimSessionRoutes,
  createClaimMemberRoutes,
  createClaimSignoutRoutes,
} from "./routes/claim";
import { createCspReportRoutes } from "./routes/csp-report";
import { createInternalAccountDeletionRoutes } from "./routes/internal-account-deletion";
import { createInternalAccountExportRoutes } from "./routes/internal-account-export";
import { createInternalOperatorErasureRoutes } from "./routes/internal-operator-erasure";
import { createInternalRevokeRoutes } from "./routes/internal-revoke";
import {
  createInviteImageServeRoutes,
  createInviteOrganiserRoutes,
  createInvitePublicRoutes,
  createInviteResolveRoutes,
} from "./routes/invite";
import { createInviteFaqRoutes } from "./routes/invite-faq";
import { createOrganiserAccountRoutes } from "./routes/organiser-account";
import { createOrganiserChangeRoutes } from "./routes/organiser-changes";
import { createOrganiserEnquiriesRoutes } from "./routes/organiser-enquiries";
import { createOrganiserHandleSearchRoutes } from "./routes/organiser-handle-search";
import {
  createOrganiserHostsReadRoutes,
  createOrganiserHostsWriteRoutes,
} from "./routes/organiser-hosts";
import { createOrganiserPlusOneRoutes } from "./routes/organiser-plus-one";
import { createOrganiserRsvpRoutes } from "./routes/organiser-rsvp";
import {
  createOrganiserRsvpChangeReadRoutes,
  createOrganiserRsvpChangeWriteRoutes,
} from "./routes/organiser-rsvp-changes";
import { createOrganiserSettingsRoutes } from "./routes/organiser-settings";
import {
  createOrganiserWeddingDeleteRoute,
  createOrganiserWeddingRestoreRoute,
} from "./routes/organiser-wedding-lifecycle";
import {
  createOrganiserExportRoutes,
  createOrganiserGiftExportRoutes,
  createOrganiserPreviewRoutes,
  createOrganiserRemintRoutes,
  createOrganiserWeddingCreateRoute,
  createOrganiserWeddingsRoutes,
} from "./routes/organiser-weddings";
import { createPlusOneRoutes } from "./routes/plus-one";
import { createRealtimeFallbackRoutes } from "./routes/realtime-fallback";
import {
  createRegistryImageRoutes,
  createRegistryImageServeRoutes,
  createRegistryLinkPreviewRoutes,
  createRegistryLinkThumbRoutes,
  createRegistryReadRoutes,
  createRegistryWriteRoutes,
} from "./routes/registry";
import {
  createRegistryContributeRoutes,
  createRegistryGuestClaimRoutes,
  createRegistryGuestImageRoutes,
  createRegistryGuestListRoutes,
  createRegistryGuestMineRoutes,
} from "./routes/registry-guest";
import {
  createRegistryStripeRetireRoutes,
  createRegistryStripeRoutes,
} from "./routes/registry-stripe";
import {
  createRegistryStripeOAuthRoutes,
  createStripeOAuthCallbackRoutes,
} from "./routes/registry-stripe-oauth";
import { createRsvpRoutes } from "./routes/rsvp";
import { createRsvpDigestStopRoutes } from "./routes/rsvp-digest-stop";
import { createRunSheetRoutes } from "./routes/run-sheet";
import { createSeatingRoutes } from "./routes/seating";
import { createStripePlatformWebhookRoutes } from "./routes/stripe-platform-webhook";
import { createStripeWebhookRoutes } from "./routes/stripe-webhook";
import { createTaskReadRoutes, createTaskWriteRoutes } from "./routes/tasks";
import { createUnlockCodeRoutes } from "./routes/unlock-code";
import { createUpgradeRoutes } from "./routes/upgrade";
import { createVendorBillingRoutes } from "./routes/vendor-billing";
import {
  createVendorDirectoryReadRoutes,
  createVendorDirectoryWriteRoutes,
} from "./routes/vendor-directory";
import { createVendorEnquiriesRoutes } from "./routes/vendor-enquiries";
import { createVendorPortalRoutes } from "./routes/vendor-portal";
import { createVendorReadRoutes, createVendorWriteRoutes } from "./routes/vendors";
import { createWeddingArchiveRoutes } from "./routes/wedding-archive";
import { type BillingBinding, createBillingClient } from "./services/billing";
import { createDirectoryService } from "./services/directory";
import { createEnquiryService } from "./services/enquiries";
import type { AssetsBucket } from "./services/invite-assets";
import type { ImagesBindingLike } from "./services/invite-image-transform";
import type { LinkPreviewOptions } from "./services/link-preview";
import type {
  OsnAccountResolver,
  OsnBlockCheck,
  OsnConnectionSearchResolver,
  OsnHandleResolver,
  OsnHandleSearchResolver,
  OsnOrgMembershipResolver,
  OsnOrganiserEmailLookup,
  OsnProfileDisplayResolver,
  OsnProfileOrgsResolver,
  OsnRemovalBridge,
} from "./services/osn-bridge";
import { cacheAccountResolver, cacheProfileDisplayResolver } from "./services/osn-bridge";
import type { R2Bucket } from "./services/r2-imports";
import { createWeddingSignals } from "./services/realtime";
import type { StripeClient } from "./services/stripe";
import type { StripeConnectOAuth } from "./services/stripe-connect-oauth";
import { createUpgradeCatalogue, type UpgradePriceConfig } from "./services/upgrade-catalogue";
import { createUpgradeService } from "./services/upgrades";
import type { ZapChatClient } from "./services/zap-bridge";

/** Default per-IP rate limiter for the claim endpoint: 5 attempts per minute. */
const defaultClaimLimiter = createRateLimiter({ maxRequests: 5, windowMs: 60_000 });
/**
 * Default per-IP limiter for the guest session RESTORE read: 60 req/min — the
 * same budget as the organiser's `oidcSessionLimiter`, which it mirrors. It must
 * not share `defaultClaimLimiter`'s 5/min: that budget is sized for a credential
 * surface, while this route is hit on every invite page load by guests who
 * already hold a session, so a household behind one NAT would 429 on reload.
 */
const defaultClaimSessionLimiter = createRateLimiter({ maxRequests: 60, windowMs: 60_000 });
/**
 * Default per-IP rate limiter for the account-link surface: 20 req/min.
 * Higher than claim because a household legitimately polls GET link-status, but
 * still caps the POST's ARC-sign + S2S amplifier and the membership-probe oracle.
 */
const defaultAccountLinkLimiter = createRateLimiter({ maxRequests: 20, windowMs: 60_000 });
/**
 * Default per-IP limiter for organiser invite-builder writes. An
 * authenticated organiser could otherwise drive unbounded 5 MB R2 image writes;
 * 30 req/min is generous for hand-editing while capping the storage/cost
 * amplifier.
 */
const defaultInviteLimiter = createRateLimiter({ maxRequests: 30, windowMs: 60_000 });
/**
 * Default per-IP limiter for the host preview-code endpoint. The route is
 * member-gated — `weddingMember`, so ANY wedding role including a read-only
 * `viewer`, not owner-only; previewing the invite is part of the read
 * experience (see `createOrganiserPreviewRoutes`). The limiter is mounted ahead
 * of osnAuth and that gate, so every request spends it, signed in or not. It
 * caps the find-or-create + event-relink write amplifier; 30/min is generous
 * for clicking "Preview invite".
 */
const defaultPreviewLimiter = createRateLimiter({ maxRequests: 30, windowMs: 60_000 });
/**
 * Default per-IP limiter for the organiser wedding-create endpoint, mounted
 * ahead of osnAuth, so every request spends it, signed in or not. It caps the
 * unbounded-insert amplifier; 10/min is generous for hand-creating weddings in
 * the portal.
 */
const defaultWeddingCreateLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });
/**
 * Default per-IP limiter for the organiser remint + mark-shared endpoints,
 * mounted ahead of osnAuth and their owner and editor gates, so every request
 * spends it, signed in or not. It caps the destructive bulk-write amplifier
 * (remint rotates every family code + revokes sessions) and the high-frequency
 * mark-shared writes; 30/min is generous for hand-driving the dashboard.
 */
const defaultRemintLimiter = createRateLimiter({ maxRequests: 30, windowMs: 60_000 });
/**
 * Default per-USER limiter for the CSV + JSON RSVP export routes.
 * An authenticated organiser (or a compromised organiser token) could otherwise
 * loop these reads and burn D1 read quota / Worker CPU on the Free tier.
 * 10 exports/min is generous for hand-use while capping the D1 amplifier.
 * Keys on `osnProfileId` (not IP) so each organiser has an independent bucket.
 */
const defaultExportLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });
/**
 * Default per-USER limiter for the gift-log download (`gifts.csv`), checked
 * before the shared one above, which the download also spends. It is the
 * heaviest export: one read of up to `MAX_GIFT_EXPORT_ROWS` + 1 gift rows
 * across two tables, then the whole file serialised close to the Worker's CPU
 * ceiling (`services/gift-export.ts`). Three a minute is more than an owner
 * taking their own record needs, and a stuck retry loop on it spends at most
 * three of the shared allowance. Keys on `osnProfileId`. Counts per isolate,
 * as every in-memory limiter here does.
 */
const defaultGiftExportLimiter = createRateLimiter({ maxRequests: 3, windowMs: 60_000 });
/**
 * Default per-USER limiter for the whole-wedding archive
 * (`POST …/archive`), checked before the shared export one, which an archive
 * also spends. An archive reads what every CSV download reads together, and
 * up to 900 R2 objects, so it is counted by the day: ten a day is more than an
 * owner taking their wedding away needs, retries included, and adds about 1%
 * to the reads the shared limiter already admits. Keys on `osnProfileId`;
 * counts per isolate, as every export limiter here does.
 */
const defaultArchiveLimiter = createRateLimiter({ maxRequests: 10, windowMs: 86_400_000 });
/**
 * Default per-USER limiter for the co-host add/remove endpoints, behind the
 * owner gate. It caps the ARC-sign + S2S handle-resolve amplifier on add (and
 * the management churn / handle-probe oracle); 20/min is generous for
 * hand-managing a wedding's hosts.
 */
const defaultHostLimiter = createRateLimiter({ maxRequests: 20, windowMs: 60_000 });
/**
 * Default per-USER limiter for an organiser's recorded RSVPs
 * (`PUT …/guests/:guestId/rsvps/:eventId`), mounted after osnAuth and before
 * the editor gate, so a refused request costs the session lookup alone. Each
 * status-only save also adds an RSVP change-log row kept 90 days, so this caps
 * a scripted loop at what a person saving replies by hand could send. The
 * portal sends one request per save.
 */
const defaultOrganiserRsvpLimiter = createRateLimiter({ maxRequests: 60, windowMs: 60_000 });
/**
 * Default per-USER limiter for the checklist's writes (create, edit, tick,
 * delete, reorder, starter apply, holders, and the starter preview that shares
 * their group), mounted after the editor and tier gates. Every accepted task
 * write publishes `tasks-changed`, and every open tab showing the tasks reads
 * them again, so one seat's write rate is multiplied by the tabs listening, up
 * to 50. 120 a minute is two a second for a whole minute: a person ticking,
 * dragging and assigning by hand sends a burst of a few, then reads, so no
 * editing session reaches it, while a script is held to it.
 */
const defaultTaskWriteLimiter = createRateLimiter({ maxRequests: 120, windowMs: 60_000 });
/**
 * Default per-USER limiter for the day-of run sheet's read, mounted after its
 * role and tier gates. A read may look up the names of the people on it over
 * ARC, and every publish of `tasks-changed` sends each open run sheet to read
 * again, so this bounds what one seat — a helper's included, who has no other
 * limited surface — can make the Worker do. 120 a minute is two a second, far
 * past what reading the day by hand sends.
 */
const defaultRunSheetReadLimiter = createRateLimiter({ maxRequests: 120, windowMs: 60_000 });
/**
 * Default per-USER limiter for making and deleting seating plans
 * (`POST …/seating/events/:eventId/plans`, `DELETE …/seating/plans/:planId`).
 * A copy writes a plan, up to 100 tables and a seat for every guest seated in
 * the source, and a delete removes as many, so each call can cost thousands of
 * rows written, index entries included; 10 a minute is more plans than anyone
 * copies or deletes by hand. It counts in each isolate's memory, so it bounds
 * a burst; the day's total is bounded by the D1-kept copy ceiling
 * (`MAX_COPIED_ROWS_PER_DAY`), which every isolate reads. Mounted after
 * osnAuth and before the editor gate.
 */
const defaultSeatingPlanLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });
/**
 * Default per-USER limiter shared by an owner's wedding delete and restore.
 * Owner-gated already, so this only caps a scripted toggle; 5/min is more than
 * anyone deletes or restores weddings by hand.
 */
const defaultWeddingLifecycleLimiter = createRateLimiter({ maxRequests: 5, windowMs: 60_000 });

/**
 * Default per-user limiter for the removal of a person's Cire data: the host
 * removal's preview, its confirmation and the removal, and a guest's preview
 * and removal of their links, share it. A person removes their data once; a
 * removal of more than three owned weddings calls again a few times, and the
 * screen reads both previews on each step. Each call can reach osn-api.
 */
const defaultAccountRemovalLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });

/**
 * Default per-IP limiter for the co-host autocomplete, mounted ahead of
 * osnAuth, so every request spends it, signed in or not. It caps the
 * per-keystroke ARC-sign + S2S amplifier (the route debounces client-side, but
 * a scripted caller wouldn't).
 *
 * **30/min, halved from 60 when the route gained its second source.** The 60
 * was set against a route that made ONE ARC signature + ONE subrequest per
 * request; it now fans out to two (connections + global handle search), so the
 * old number silently authorised twice the backend work it was chosen to
 * permit. 30 restores the ceiling the limit was actually signed off with, and
 * is still far above what a 280 ms client debounce can produce from real
 * typing. Per-IP means a NAT'd office shares the bucket — moving to
 * `rateLimitMiddlewareByUser` is tracked as P-I in the backlog.
 */
const defaultHandleSearchLimiter = createRateLimiter({ maxRequests: 30, windowMs: 60_000 });
/**
 * Default per-IP limiter for the vendor portal routes. Covers both the
 * unauthenticated claim preview (DB-query amplifier) and the ARC-calling consume
 * endpoint; 20 req/min is generous for hand-use while bounding amplification.
 */
const defaultVendorPortalLimiter = createRateLimiter({ maxRequests: 20, windowMs: 60_000 });
/**
 * Default per-profile limiter for the vendor billing routes. Each request
 * costs one or two calls to the billing Worker, and a Checkout or portal
 * session one Stripe call there; 10/min covers a vendor reloading the page
 * and retrying a checkout.
 */
const defaultVendorBillingLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });
/**
 * Default per-IP limiter for the PUBLIC CSP report collector. The endpoint is
 * unauthenticated (browsers POST here with no creds), so this is a generous
 * bucket purely to cap a log-spam DoS — a real visitor emits a handful of
 * reports per page load. Fail-OPEN at the route (a limiter miss just drops the
 * report; it still 204s).
 */
const defaultCspReportLimiter = createRateLimiter({ maxRequests: 60, windowMs: 60_000 });
/**
 * Default per-IP limiter for the public realtime fallback beacon. In memory,
 * per isolate, like the CSP collector's. A tab sends at most one beacon per
 * subscription, so 10/min is far above real use. Beacons past it are dropped;
 * each one within it costs one log line and one count.
 */
const defaultRealtimeFallbackLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });
/**
 * Default per-USER limiter for the vendor directory browse route. 60 reads/min
 * is generous for a paginated listing UI while capping the D1 query amplifier
 * from a scripted caller with a valid organiser token.
 */
const defaultDirectoryLimiter = createRateLimiter({ maxRequests: 60, windowMs: 60_000 });
/**
 * Default per-USER limiter for the couple-side enquiry write routes (spam
 * control §96). An authenticated organiser opening/replying to vendor
 * threads drives an ARC-signed S2S provision + message into zap-api plus a
 * transactional email — 20 writes/min is generous for hand-use while capping the
 * amplifier. Keys on `osnProfileId` so each organiser has an independent bucket.
 */
const defaultEnquiryLimiter = createRateLimiter({ maxRequests: 20, windowMs: 60_000 });
/**
 * Default per-USER limiter for the enquiry composer's read of a listing
 * (`POST …/directory/:directoryVendorId/reach`), which may cost a billing call
 * or two. Its own bucket, so opening the composer never spends the budget the
 * enquiry writes need; 20/min is well past opening composers by hand while
 * capping the billing calls one organiser can drive.
 */
const defaultEnquiryReachLimiter = createRateLimiter({ maxRequests: 20, windowMs: 60_000 });
/**
 * Default per-USER limiter for the registry link preview. Tighter than any other
 * organiser write (10/min) because it is the only one that spends an OUTBOUND
 * fetch on a URL the caller chose: without a cap, one authenticated organiser
 * turns the Worker into a request amplifier aimed wherever they like. Ten is
 * well past hand-use — an organiser pastes a shop link, looks at the images and
 * picks one.
 */
const defaultRegistryPreviewLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });
/**
 * Default per-USER limiter for saving a registry item's image — an upload from
 * the organiser's machine, or a copy of one candidate the preview offered.
 *
 * Same 10/min as the preview and for the same reason on the from-url leg: it
 * spends an outbound fetch on a caller-chosen URL. The upload leg shares the
 * bucket rather than getting a looser one of its own, because both legs end in
 * an R2 write, and a picture per item at hand-speed never approaches ten a
 * minute. A stricter cap than the preview would be wrong the other way: the
 * organiser has to preview before they can pick.
 */
const defaultRegistryImageLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });
/**
 * Default per-USER limiter for the link picker's thumbnails. Its own budget,
 * not the preview's: one preview offers up to six candidates and the picker
 * asks for a thumbnail of each, so 60/min is six for every preview the
 * preview's own 10/min allows.
 */
const defaultRegistryThumbLimiter = createRateLimiter({ maxRequests: 60, windowMs: 60_000 });
/**
 * Default per-IP limiter for the two GUEST registry writes (claim / release).
 *
 * Per-IP, not per-user: a guest has no user, only a household cookie — the same
 * shape as `defaultClaimLimiter` and for the same reason. The budget is 20/min,
 * sized like the account-link writes: a household picking gifts claims a few
 * things, changes its mind about one, marks another purchased weeks later. It is
 * deliberately looser than the 5/min claim-code budget (that one guards a
 * guessable credential; these writes need that credential to succeed) and
 * tighter than the 60/min session probe (that one is a page load; these are
 * writes). The limiter runs before the session check, so a refused request
 * costs no D1 read; the price is that a caller with no valid cookie spends the
 * same per-IP budget, which on a shared address is everyone's.
 *
 * A NAT'd venue-wifi household shares an IP, hence 20 rather than 10 — still far
 * below what it costs anyone else, since the conditional INSERT behind it is one
 * indexed statement.
 */
const defaultRegistryGuestLimiter = createRateLimiter({ maxRequests: 20, windowMs: 60_000 });
/**
 * Per-IP limiter for the guest RSVP write (`POST /api/rsvp`), the same shape
 * and budget as the registry guest writes behind the same household cookie. A
 * submit carries up to 200 replies and writes an upsert plus a change-log row
 * for each one that changed, so without it one household code could spend the
 * account's daily D1 write budget in a loop. A household answering its invite
 * never comes near 20 submits a minute.
 */
const defaultRsvpLimiter = createRateLimiter({ maxRequests: 20, windowMs: 60_000 });
/**
 * Default per-IP limiter for the household's plus-one writes (name, rename,
 * remove). Same shape and budget as the guest registry writes, for the same
 * reasons: it runs ahead of the household cookie check, and a household names a
 * plus-one once and fixes a typo or two. Without it, naming and removing in a
 * loop writes a guest row and its invitations, then cascade-deletes them, as
 * fast as a client can send — a cheap way to spend the D1 write quota every
 * wedding shares.
 */
const defaultPlusOneLimiter = createRateLimiter({ maxRequests: 20, windowMs: 60_000 });
// Per-organiser, and sized like the image limiter beside it: an authenticated
// couple at hand-speed, whose every press costs an outbound Stripe call.
const defaultRegistryStripeLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });
// The Stripe Connect OAuth callback, per IP: a page load from Stripe that only
// a valid state lets spend a Stripe call, and each needs a limited start.
const defaultStripeOAuthCallbackLimiter = createRateLimiter({ maxRequests: 20, windowMs: 60_000 });
// Per-organiser, same shape and budget as the Connect limiter above and for the
// same reason: starting a purchase spends an outbound Stripe call — two when it
// probes an existing session — against the PLATFORM's quota, so one tenant's
// credentials must not be able to exhaust it for everyone.
const defaultUpgradeLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });
// Per-organiser, behind the owner gate. A code is typed by hand, so five
// tries a minute covers every typo; what keeps a code from being guessed is its
// 64 bits. Like every in-memory limiter here it counts in each isolate, so it
// slows a loop of D1 batches from one caller rather than capping an account.
const defaultUnlockCodeLimiter = createRateLimiter({ maxRequests: 5, windowMs: 60_000 });
// Per-IP, like the claim limiter, and sized the same way for the same reason:
// a NAT'd venue or hotel wifi is ONE address for a whole reception, and the
// budget has to cover the room rather than a household. Five would have
// the sixth guest of an evening meet a 429 on their way to paying, which is the
// highest-value action in the product. It is the one per-IP limiter that
// answers AFTER `sessionAuth`, so only a request carrying a live guest session
// spends it: venue wifi shares one address, every call the route admits is an
// outbound Stripe request, and a caller with no session costs no Stripe call,
// so letting that caller spend the room's budget would buy nothing. A session
// for any wedding's household spends it, the host preview's included: the
// household-in-wedding check runs after the limiter.
const defaultRegistryContributeLimiter = createRateLimiter({ maxRequests: 20, windowMs: 60_000 });
/**
 * Default per-IP limiter for the pre-auth OIDC redirect legs (`/oidc/start`,
 * `/oidc/callback`). Tighter than the session probe below — these are the
 * issuer-facing, unauthenticated legs, and a single sign-in only spends two of
 * them. 15/min leaves generous headroom for a human retrying while capping a
 * script hammering the issuer through us.
 */
const defaultOidcStartLimiter = createRateLimiter({ maxRequests: 15, windowMs: 60_000 });
/**
 * Default per-IP limiter for the OIDC session probe + sign-out. `GET /session`
 * runs on every organiser page load, so this bucket is deliberately loose
 * (60/min) — its job is only to cap a scripted flood, not normal navigation.
 */
const defaultOidcSessionLimiter = createRateLimiter({ maxRequests: 60, windowMs: 60_000 });
/**
 * Default per-IP limiter for the internal back-channel revoke endpoint. Only a
 * caller refused for a wrong or missing secret spends it, so it slows probing
 * of the URL and never limits osn-api.
 */
const defaultInternalRevokeLimiter = createRateLimiter({ maxRequests: 30, windowMs: 60_000 });
/**
 * Default per-IP limiter for the operator's erasure route. As on the revoke,
 * only a caller refused for a wrong or missing secret spends it.
 */
const defaultOperatorErasureLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });
/**
 * Default per-IP limiter for the digest's one-click stop link. A person clicks
 * once; a mail provider's one-click POSTs come from its own servers, so the
 * bucket is generous enough that several recipients behind one provider never
 * meet it. Every request is also refused before any read without a valid
 * signed token.
 */
const defaultDigestStopLimiter = createRateLimiter({ maxRequests: 30, windowMs: 60_000 });

/** Derives the stop-link key on the first stop request and keeps it for the
 *  isolate, so no other route pays for the derivation. */
function digestStopKeyOnce(secret: string): () => Promise<CryptoKey> {
  let key: Promise<CryptoKey> | undefined;
  return () => (key ??= deriveDigestStopKey(secret));
}

export interface AppOptions {
  /** The D1 Effect handle the RSVP, gift and seating CSV exports run on. Absent: those exports answer 500. */
  effectDb?: EffectD1Db;
  /** Primary origin (used for the session cookie's `secure` flag). */
  webOrigin?: string;
  /**
   * Organiser portal origin (`host.cireweddings.com`). Two readers, two
   * defaults: `createApp` builds enquiry deep-links on it and falls back to
   * the production portal when it is unset; the realtime subscribe route
   * (`routes/realtime.ts`) admits it as the only `Origin` and, unset, admits
   * none — a tier that names no portal (the top-level `wrangler.toml` block,
   * local `wrangler dev`) must not accept sockets on production's behalf.
   */
  organiserOrigin?: string;
  /**
   * Vendor portal origin (`vendor.cireweddings.com`) — base for the vendor
   * claim link (`/claim/?token=…`). Threaded into the default directory service
   * so dev/staging tiers mint claim URLs on the correct host. Ignored when a
   * `directoryService` instance is injected. Defaults to the prod vendor origin.
   */
  vendorPortalOrigin?: string;
  /** Extra origins allowed by CORS (organiser portal, etc). Defaults to `[webOrigin]`. */
  allowedOrigins?: string[];
  /** Override the claim rate limiter (useful for testing). */
  claimLimiter?: RateLimiterBackend;
  /** Override the guest session-restore rate limiter (useful for testing). */
  claimSessionLimiter?: RateLimiterBackend;
  /** Override the account-link rate limiter (useful for testing). */
  accountLinkLimiter?: RateLimiterBackend;
  /** Override the CSV + JSON RSVP export per-user rate limiter (useful for testing). */
  exportLimiter?: RateLimiterBackend;
  /** Override the gift-log download's own per-user rate limiter (useful for testing). */
  giftExportLimiter?: RateLimiterBackend;
  /** Per-user limiter for the whole-wedding archive, before the shared export one. */
  archiveLimiter?: RateLimiterBackend;
  /**
   * The realtime hub binding (`REALTIME_HUB`). Absent ⇒ host changes publish
   * nothing, and the Worker's `/realtime/*` answers 503. Most tests run that
   * way; tests of push inject a stand-in. The local Bun dev server
   * (`src/local.ts`) builds this app without the Worker entry, so there
   * `/realtime/*` never reaches the realtime route and answers 404.
   */
  realtimeHub?: HubNamespace;
  /** Override the realtime subscribe per-IP limiter (useful for testing). */
  realtimeIpLimiter?: RateLimiterBackend;
  /** Override the realtime subscribe per-organiser limiter (useful for testing). */
  realtimeLimiter?: RateLimiterBackend;
  /**
   * Override the realtime subscribes one organiser is admitted past per UTC
   * day (`REALTIME_SUBSCRIBES_PER_DAY` in `services/realtime.ts`).
   */
  realtimeSubscribesPerDay?: number;
  /** Override the public realtime fallback-beacon rate limiter (useful for testing). */
  realtimeFallbackLimiter?: RateLimiterBackend;
  /** Override the invite-builder write rate limiter (useful for testing). */
  inviteLimiter?: RateLimiterBackend;
  /** Test seam: override the invite design catalog (e.g. to add a premium fixture). */
  inviteDesigns?: readonly DesignMeta[];
  /** Override the host preview-code rate limiter (useful for testing). */
  previewLimiter?: RateLimiterBackend;
  /** Override the wedding-create rate limiter (useful for testing). */
  weddingCreateLimiter?: RateLimiterBackend;
  /** Override the remint + mark-shared rate limiter (useful for testing). */
  remintLimiter?: RateLimiterBackend;
  /** Override the co-host add/remove rate limiter (useful for testing). */
  hostLimiter?: RateLimiterBackend;
  /** Override the wedding delete + restore rate limiter (useful for testing). */
  weddingLifecycleLimiter?: RateLimiterBackend;
  /** Override the removal-of-a-host's-data rate limiter (useful for testing). */
  accountRemovalLimiter?: RateLimiterBackend;
  /** Override the organiser recorded-RSVP rate limiter (useful for testing). */
  organiserRsvpLimiter?: RateLimiterBackend;
  /** Override the checklist write rate limiter (useful for testing). */
  taskWriteLimiter?: RateLimiterBackend;
  /** Override the run-sheet read rate limiter (useful for testing). */
  runSheetReadLimiter?: RateLimiterBackend;
  /** Override the seating plan create + delete rate limiter (useful for testing). */
  seatingPlanLimiter?: RateLimiterBackend;
  /** Override the co-host handle-search rate limiter (useful for testing). */
  handleSearchLimiter?: RateLimiterBackend;
  /** Override the public CSP-report collector rate limiter (useful for testing). */
  cspReportLimiter?: RateLimiterBackend;
  /** Override the vendor portal rate limiter (useful for testing). */
  vendorPortalLimiter?: RateLimiterBackend;
  /** Override the vendor directory browse per-user rate limiter (useful for testing). */
  directoryLimiter?: RateLimiterBackend;
  /** R2 bucket binding for the organiser import flow. */
  r2?: R2Bucket;
  /**
   * Where each erasure request and withdrawal cire accepts is recorded
   * outside the database (`lib/deletion-records.ts`): the
   * `cire-deletion-records` bucket on Workers, memory on the Bun entry and in
   * tests. Absent, every such route answers 503.
   */
  deletionRecords?: DeletionRecordStore;
  /**
   * Where the email to a wedding's remaining owners, when an account erasure
   * takes their payout account's holder, is marked with each owner told, so a
   * restore of the database cannot tell an owner twice
   * (`lib/owner-notice-markers.ts`): the same
   * bucket as `deletionRecords` on Workers, memory on the Bun entry. Absent,
   * each such email goes unguarded and logs it.
   */
  ownerNoticeMarkers?: OwnerNoticeMarkerStore;
  /** R2 bucket binding for invite-builder images (separate from `r2`). */
  assets?: AssetsBucket;
  /**
   * Cloudflare Images binding for on-the-fly transforms of the invite-image
   * originals. Absent ⇒ the public serve route falls back to the raw R2 bytes.
   */
  images?: ImagesBindingLike;
  /** JWKS endpoint of the OSN issuer that signs organiser access tokens. */
  osnJwksUrl?: string;
  /**
   * Expected `iss` on organiser access tokens — the issuer's origin, exactly
   * as osn-api mints it. The JWKS says a key is genuine; this says the token
   * was minted by the deployment we expect rather than another OSN install
   * sharing the curve. `index.ts` supplies it from `OSN_ISSUER_URL`, which
   * must equal osn-api's own value byte for byte.
   */
  osnIssuerUrl?: string;
  /** Expected `aud` claim on organiser access tokens. */
  osnAudience?: string;
  /** Test-only: inject the verifying key and skip the JWKS fetch. */
  osnTestKey?: CryptoKey;
  /**
   * OIDC relying-party credentials for organiser sign-in. Absent ⇒ the
   * `/api/auth/oidc/*` legs send the browser to the login page with
   * `sign_in_unavailable` and nobody can sign in — which is the honest state of
   * a tier that has no client secret, not a silent downgrade. Built by
   * `oidcConfigFromEnv` (`lib/oidc.ts`), in `index.ts` and `local.ts` alike,
   * from `OSN_ISSUER_URL`, `OSN_JWKS_URL`, `CIRE_API_ORIGIN`,
   * `CIRE_OIDC_CLIENT_ID` and `CIRE_OIDC_CLIENT_SECRET`; `local.ts` defaults
   * `OSN_JWKS_URL` to the issuer's JWKS path.
   */
  oidc?: OidcConfig | null;
  /** Override the OIDC start/callback rate limiter (useful for testing). */
  oidcStartLimiter?: RateLimiterBackend;
  /** Override the OIDC session/signout rate limiter (useful for testing). */
  oidcSessionLimiter?: RateLimiterBackend;
  /**
   * Shared secret for the internal back-channel organiser-session revoke
   * endpoint (`POST /internal/revoke-organiser-sessions`). osn-api presents it
   * as `Authorization: Bearer` when an account signs out everywhere else or
   * revokes cire's connection. Absent ⇒
   * the endpoint is DISABLED (503). Built from `CIRE_INTERNAL_REVOKE_SECRET` in
   * `index.ts`; tests inject a literal.
   */
  internalRevokeSecret?: string | null;
  /**
   * The secret osn-api keys one of its ARC kid MACs with for that alone
   * (`OSN_ARC_KID_SECRET`, read in `index.ts` and `local.ts`). Set, the
   * account-deletion and export calls refuse a kid with no MAC that verifies
   * under it before fetching osn-api's keys (`lib/osn-arc.ts`). Absent, or
   * shorter than 32 characters ⇒ no kid is checked.
   */
  osnArcKidSecret?: string;
  /** Override the internal revoke rate limiter (useful for testing). */
  internalRevokeLimiter?: RateLimiterBackend;
  /**
   * The bearer an operator presents to erase a payout account holder's Cire
   * data, all but the held seat (`POST /internal/erase-cire-data`). Built
   * from `CIRE_OPERATOR_ERASURE_SECRET`, which the operator puts on the Worker
   * for a run and deletes after. Absent, or shorter than 32 characters ⇒ the
   * route answers 503.
   */
  operatorErasureSecret?: string | null;
  /** Override the operator erasure's rate limiter (useful for testing). */
  operatorErasureLimiter?: RateLimiterBackend;
  /**
   * The secret the digest's stop-link key is derived from — the OIDC client
   * secret (`CIRE_OIDC_CLIENT_SECRET`, read in `index.ts`), under its own HKDF
   * `info` (`lib/digest-stop.ts`). Absent ⇒ the stop route answers 503; the
   * cron sends no link either, from the same value.
   */
  digestStopSecret?: string | null;
  /** Override the digest stop-link rate limiter (useful for testing). */
  digestStopLimiter?: RateLimiterBackend;
  /**
   * Resolves an OSN profile id to its account id (server-to-server, ARC) for
   * the optional guest account-linking POST. When omitted, the link endpoint
   * answers 503 — linking is an additive, opt-in surface, so a deployment
   * without an ARC key simply doesn't offer it. Tests inject a stub.
   */
  resolveOsnAccountId?: OsnAccountResolver;
  /**
   * Weddings whose households get the member step only while
   * `cire.account-linking` is on for them (`index.ts` reads
   * `CIRE_MEMBER_STEP_EXCLUDED_WEDDING_IDS`). Omitted ⇒ every guest household.
   */
  memberStepExcludedWeddings?: ReadonlySet<string>;
  /**
   * Resolves an OSN handle to a profile id (server-to-server, ARC) for the
   * add-co-host POST. When omitted, the add-host endpoint answers 503 — adding
   * hosts by handle is additive, so a deployment without an ARC key simply
   * doesn't offer it (listing + removing existing hosts still work). Tests
   * inject a stub.
   */
  resolveOsnProfileByHandle?: OsnHandleResolver;
  /**
   * Asks osn-api (server-to-server, ARC) whether the person an owner is adding
   * as a co-host and that owner have a block, either way round; the add-co-host
   * POST refuses them when they do. When omitted, that POST answers 503: no
   * seat is granted unchecked. Tests inject a stub.
   */
  osnBlockCheck?: OsnBlockCheck;
  /**
   * Batch-resolves OSN profile ids to display metadata (handle + display name,
   * server-to-server over ARC) so the host-list GET shows handles instead of
   * raw profile ids. KEY-OPTIONAL + FAIL-SOFT: when omitted (no ARC key) or
   * unreachable, the list degrades to showing profile ids — never a 503/500.
   * Tests inject a stub.
   */
  resolveOsnProfileDisplays?: OsnProfileDisplayResolver;
  /**
   * Resolves organiser profile ids to their account addresses (server-to-server
   * over ARC, `account:email-read`) for the owner notices: an owner removed or
   * demoted, a wedding deleted. KEY-OPTIONAL: when omitted, no notice is sent
   * and every route behaves the same. Sent through `emailLayer`, and only when
   * one is passed: the log stand-in is not delivery, and would log addresses.
   */
  organiserEmailLookup?: OsnOrganiserEmailLookup;
  /**
   * osn-api's step-up request calls (server-to-server over ARC,
   * `step-up:verify`, and `graph:resolve-account` for the account check), for
   * a host's removal of their Cire data. KEY-OPTIONAL: when omitted, the
   * removal routes answer 503 and nothing else changes. Tests inject a stub.
   */
  accountRemovalBridge?: OsnRemovalBridge;
  /** Override the owner-notice daily email budget per key (useful for testing). */
  ownerNoticeEmailsPerDay?: number;
  /**
   * Suggests OSN profiles whose handle starts with a typed prefix (server-to-
   * server over ARC) for the add-co-host autocomplete. KEY-OPTIONAL + FAIL-SOFT:
   * when omitted (no ARC key) or unreachable, the search route returns an empty
   * list — autocomplete suggests nothing, the manual add path is unaffected, and
   * it never 503/500s. Tests inject a stub.
   */
  resolveOsnHandleSearch?: OsnHandleSearchResolver;
  /**
   * Suggests profiles from the CALLER'S OWN OSN connections (server-to-server
   * over ARC) for the add-co-host autocomplete — the graph-aware source that
   * ranks above the global handle search, and the only one that answers an
   * empty query (the portal's open-on-focus case). KEY-OPTIONAL + FAIL-SOFT:
   * when omitted (no ARC key) or unreachable, the search route falls back to the
   * global handle search alone, and to manual typing without that. Tests inject
   * a stub.
   */
  resolveOsnConnectionSearch?: OsnConnectionSearchResolver;
  /**
   * Cloudflare Turnstile verifier (bot protection) for the public guest
   * surfaces (claim + rsvp). KEY-OPTIONAL: `null`/omitted ⇒ the
   * `TURNSTILE_SECRET_KEY` secret is unset and the gates are skipped (guest
   * flow unchanged). A verifier ⇒ claim + rsvp require a valid Turnstile token
   * and fail-closed. Built once per isolate in `index.ts`; tests inject a stub.
   */
  turnstileVerifier?: TurnstileVerifier | null;
  /**
   * Directory service for vendor listing + claim flow. Defaults to the
   * singleton `directoryService` (prod config). Tests inject a stub with a
   * local `vendorPortalOrigin`.
   */
  directoryService?: ReturnType<typeof createDirectoryService>;
  /**
   * Email transport layer for vendor claim-invite emails. Defaults to
   * `LogEmailLive` (no network). Tests inject their own `LogEmailLive`
   * instance; production index.ts injects `ResendEmailLive` when
   * `RESEND_API_KEY` is set.
   */
  emailLayer?: Layer.Layer<EmailService>;
  /**
   * Resolves whether an OSN profile is a member of an org (server-to-server,
   * ARC) for the vendor portal org-gate. When omitted, the vendor portal
   * routes answer 403 for all org-gated requests (fail-closed — no ARC key
   * means no vendor portal access). Tests inject a stub.
   */
  orgMembership?: OsnOrgMembershipResolver;
  /**
   * Resolves the org ids an OSN profile belongs to (server-to-server, ARC,
   * `org:read`). Scopes the vendor enquiry LIST query to the caller's own
   * tenants before the scan. When omitted, the list route fails closed (empty
   * list — no cross-tenant scan). Tests inject a stub.
   */
  profileOrgs?: OsnProfileOrgsResolver;
  /**
   * Zap c2b chat client for the couple-side enquiry routes.
   * KEY-OPTIONAL: `null`/omitted ⇒ the ZAP_API_URL/ARC config is absent and the
   * enquiry routes still mount, but open/reply against a claimed listing answer
   * 503 (`ZapUnavailable`). Built once per isolate in `index.ts` via
   * `createZapChatClientFromEnv`; tests inject an in-memory fake.
   */
  enquiryZapClient?: ZapChatClient | null;
  /**
   * Email transport layer for enquiry notifications (enquiry-new / -reply /
   * -quote). Defaults to the vendor email layer (`emailLayer` ?? LogEmailLive),
   * so a deployment with `RESEND_API_KEY` dispatches for real and tests capture
   * in-memory. The enquiry service wraps `EmailService.send` with error channel
   * `never` (a broken transport logs a warning, never fails the enquiry).
   */
  enquiryEmailLayer?: Layer.Layer<EmailService>;
  /** Override the couple-side enquiry write rate limiter (useful for testing). */
  enquiryLimiter?: RateLimiterBackend;
  /** Override the enquiry composer's listing-read rate limiter (useful for testing). */
  enquiryReachLimiter?: RateLimiterBackend;
  /** Override the registry link-preview rate limiter (useful for testing). */
  registryPreviewLimiter?: RateLimiterBackend;
  /** Override the registry image-save rate limiter (useful for testing). */
  registryImageLimiter?: RateLimiterBackend;
  /** Override the link-picker thumbnail rate limiter (useful for testing). */
  registryThumbLimiter?: RateLimiterBackend;
  /**
   * True in a deployed tier. The link-picker thumbnail route then refuses (503)
   * when there is no Images binding, rather than serve a shop's bytes as they
   * arrived. False (the default) is the local path, which has no binding.
   */
  registryThumbRequireTransform?: boolean;
  /** Override the guest registry claim/release rate limiter (useful for testing). */
  registryGuestLimiter?: RateLimiterBackend;
  /** Override the guest RSVP write rate limiter (useful for testing). */
  rsvpLimiter?: RateLimiterBackend;
  /** Override the household plus-one write limiter (useful for testing). */
  plusOneLimiter?: RateLimiterBackend;
  /** Override the guest "give money" limiter (useful for testing). */
  registryContributeLimiter?: RateLimiterBackend;
  /**
   * Stripe Connect. Both halves are key-optional, because in practice they
   * arrive at different moments: the client can be configured before an
   * endpoint has a signing secret, and a signing secret is useless without the
   * client.
   *
   *  - `stripe` absent ⇒ the organiser onboarding routes are not mounted, so a
   *    deployment with no Stripe account has no payment surface at all rather
   *    than one that 500s.
   *  - `stripeWebhookSecret` absent or blank ⇒ the webhook route is not
   *    mounted, because nothing could be verified and an endpoint that writes
   *    from unverified bodies is an unauthenticated write API.
   *  - Money gifts need BOTH: the client opens the payment page and the webhook
   *    records the gift. With the client alone a guest would pay and the gift
   *    would stay `pending` for good, so the guest money surface (the
   *    contribute route, money and cash funds on the list, a fund's picture)
   *    exists only with both, and building the app logs a warning when the
   *    client comes without the secret.
   */
  stripe?: StripeClient | null;
  stripeWebhookSecret?: string | null;
  /**
   * Signing secret for the PLATFORM webhook — upgrade purchases, where cire is
   * the merchant. A DIFFERENT secret from `stripeWebhookSecret`, because they
   * are different Stripe endpoints: that one is Connect-scoped and hears about
   * gifts on a couple's account. Absent or blank ⇒ the platform route is not
   * mounted, for the same reason as the other: nothing could be verified.
   *
   * Upgrades need BOTH this and `stripe`: the client opens the checkout and
   * only this webhook grants the tier. With the client alone an owner would
   * pay and the purchase would stay `pending` for good, so the upgrade routes
   * exist only with both, and building the app logs a warning when the client
   * and a Price id come without the secret.
   */
  stripePlatformWebhookSecret?: string | null;
  /**
   * True on a deployed tier, where the two webhooks are two Stripe dashboard
   * endpoints and each signs with its own secret: one value in both
   * variables means one endpoint verifies nothing, so the upgrade routes are
   * not mounted and building the app logs an error. False locally, where one
   * `stripe listen` signs for both and the same value is right.
   */
  requireDistinctStripeSecrets?: boolean;
  /** Country for a newly created connected account (`AU` unless overridden). */
  stripeAccountCountry?: string;
  /**
   * Stripe Price ids for the self-serve tier upgrades. A tier with no Price
   * here is not for sale in this deployment: it never appears in the catalogue
   * and the checkout route 404s for it. cire-api holds no money amount: the
   * price is read back from Stripe. The marketing site's published offer
   * (`cire/landing/src/lib/plans.ts`) is checked against these by hand.
   */
  upgradePrices?: UpgradePriceConfig;
  /** Override the upgrade purchase limiter (useful for testing). */
  upgradeLimiter?: RateLimiterBackend;
  /** Override the unlock-code redemption limiter (useful for testing). */
  unlockCodeLimiter?: RateLimiterBackend;
  /** Override the Stripe onboarding limiter (useful for testing). */
  registryStripeLimiter?: RateLimiterBackend;
  /**
   * Stripe Connect OAuth, for an owner connecting a Stripe account they
   * already have. Absent ⇒ the start route and its callback are not mounted,
   * and the registry read says so (`connectsExistingStripe: false`). It needs
   * `stripe` as well: the callback reads the account it connected.
   */
  stripeConnectOAuth?: StripeConnectOAuth | null;
  /** Override the OAuth callback's per-IP limiter (useful for testing). */
  stripeOAuthCallbackLimiter?: RateLimiterBackend;
  /**
   * Test seam: injectable `fetch` + DNS resolver for the registry link-preview
   * service, so its route tests reach no network. Production passes nothing and
   * the service uses global `fetch` + Cloudflare DoH.
   *
   * The image save-from-url leg and the picker's thumbnails take the SAME
   * options, so one seam covers paste-link → show → pick → copy.
   */
  registryLinkPreviewOptions?: LinkPreviewOptions;
  /**
   * GrowthBook feature-flag provider, decorated onto the request context as
   * `flags` so any route can do `await flags.forRequest({ id }).then(f =>
   * f.isOn("cire.some-flag"))`. KEY-OPTIONAL: omitted ⇒ a provider that serves
   * every flag's coded default from the registry with zero network (the state
   * before a GrowthBook account exists). Built once per isolate in `index.ts`
   * from `GROWTHBOOK_CLIENT_KEY` + the optional `KV_GB_PAYLOAD` cache; tests
   * inject a stub or rely on the default.
   */
  flags?: FeatureFlags;
  /**
   * The `BILLING` service binding to the billing Worker
   * (`@musubi/billing-api`). The app builds its billing client from it and
   * the OSN issuer. KEY-OPTIONAL: omitted, the billing routes are not mounted,
   * and the enquiry gate, when enforced, finds billing unavailable.
   */
  billingBinding?: BillingBinding;
  /** `VENDOR_BILLING_CHECKOUT_ENABLED`: mount the vendor billing routes (with a binding). */
  vendorBillingCheckoutEnabled?: boolean;
  /** `VENDOR_BILLING_ENFORCED`: route each enquiry by whether its vendor holds `vendor_pro`. */
  vendorBillingEnforced?: boolean;
  /** `VENDOR_BILLING_INR_ENABLED`: list INR prices on the billing routes. */
  vendorBillingInrEnabled?: boolean;
  /** Override the vendor billing routes' per-profile limiter (useful for testing). */
  vendorBillingLimiter?: RateLimiterBackend;
}

/** `[origin]` of a URL, or `[]` when it does not parse. */
function originOf(url: string): string[] {
  try {
    return [new URL(url).origin];
  } catch {
    return [];
  }
}

/**
 * How every organiser surface authenticates — the Elysia routes and the
 * realtime subscribe route alike. The defaults are the local issuer, matching
 * osn-api's own local defaults (`osn/api/src/build-deps.ts`).
 */
export function organiserAuthOptions(
  db: Db,
  options: AppOptions,
): OsnAuthOptions & { issuer: string } {
  return {
    jwksUrl: options.osnJwksUrl ?? "http://localhost:4000/.well-known/jwks.json",
    issuer: options.osnIssuerUrl ?? "http://localhost:4000",
    audience: options.osnAudience ?? "osn-access",
    _testKey: options.osnTestKey,
    db,
  };
}

/**
 * The cire API's Elysia app. Returned as `AnyElysia`: nothing reads its route
 * types, and the chain's inferred type names DTOs the route modules do not
 * export, which `declaration` refuses with TS4058.
 *
 * @see wiki/cire/cire-development.md — where a route is mounted, and the type
 * limits on the chain.
 */
export function createApp(db: Db, options: AppOptions = {}): AnyElysia {
  const {
    webOrigin = "http://localhost:4321",
    organiserOrigin = DEFAULT_ORGANISER_ORIGIN,
    vendorPortalOrigin = "https://vendor.cireweddings.com",
    allowedOrigins,
    claimLimiter = defaultClaimLimiter,
    claimSessionLimiter = defaultClaimSessionLimiter,
    accountLinkLimiter = defaultAccountLinkLimiter,
    exportLimiter = defaultExportLimiter,
    giftExportLimiter = defaultGiftExportLimiter,
    archiveLimiter = defaultArchiveLimiter,
    inviteLimiter = defaultInviteLimiter,
    inviteDesigns,
    previewLimiter = defaultPreviewLimiter,
    weddingCreateLimiter = defaultWeddingCreateLimiter,
    remintLimiter = defaultRemintLimiter,
    hostLimiter = defaultHostLimiter,
    weddingLifecycleLimiter = defaultWeddingLifecycleLimiter,
    accountRemovalLimiter = defaultAccountRemovalLimiter,
    organiserRsvpLimiter = defaultOrganiserRsvpLimiter,
    taskWriteLimiter = defaultTaskWriteLimiter,
    runSheetReadLimiter = defaultRunSheetReadLimiter,
    seatingPlanLimiter = defaultSeatingPlanLimiter,
    handleSearchLimiter = defaultHandleSearchLimiter,
    cspReportLimiter = defaultCspReportLimiter,
    vendorPortalLimiter = defaultVendorPortalLimiter,
    directoryLimiter = defaultDirectoryLimiter,
    billingBinding,
    vendorBillingCheckoutEnabled = false,
    vendorBillingEnforced = false,
    vendorBillingInrEnabled = false,
    vendorBillingLimiter = defaultVendorBillingLimiter,
    r2,
    deletionRecords,
    ownerNoticeMarkers,
    assets,
    images,
    oidc = null,
    oidcStartLimiter = defaultOidcStartLimiter,
    oidcSessionLimiter = defaultOidcSessionLimiter,
    internalRevokeSecret = null,
    osnArcKidSecret,
    internalRevokeLimiter = defaultInternalRevokeLimiter,
    operatorErasureSecret = null,
    operatorErasureLimiter = defaultOperatorErasureLimiter,
    digestStopSecret = null,
    digestStopLimiter = defaultDigestStopLimiter,
    resolveOsnAccountId,
    resolveOsnProfileByHandle,
    osnBlockCheck,
    resolveOsnProfileDisplays,
    organiserEmailLookup,
    accountRemovalBridge,
    ownerNoticeEmailsPerDay,
    resolveOsnHandleSearch,
    resolveOsnConnectionSearch,
    turnstileVerifier = null,
    directoryService: directoryServiceOption,
    emailLayer: emailLayerOption,
    orgMembership,
    profileOrgs,
    enquiryZapClient = null,
    enquiryEmailLayer: enquiryEmailLayerOption,
    enquiryLimiter = defaultEnquiryLimiter,
    enquiryReachLimiter = defaultEnquiryReachLimiter,
    registryPreviewLimiter = defaultRegistryPreviewLimiter,
    registryImageLimiter = defaultRegistryImageLimiter,
    registryThumbLimiter = defaultRegistryThumbLimiter,
    registryThumbRequireTransform = false,
    registryGuestLimiter = defaultRegistryGuestLimiter,
    rsvpLimiter = defaultRsvpLimiter,
    plusOneLimiter = defaultPlusOneLimiter,
    registryContributeLimiter = defaultRegistryContributeLimiter,
    stripe = null,
    stripeWebhookSecret = null,
    stripePlatformWebhookSecret = null,
    requireDistinctStripeSecrets = false,
    stripeAccountCountry,
    registryStripeLimiter = defaultRegistryStripeLimiter,
    stripeConnectOAuth = null,
    stripeOAuthCallbackLimiter = defaultStripeOAuthCallbackLimiter,
    upgradeLimiter = defaultUpgradeLimiter,
    unlockCodeLimiter = defaultUnlockCodeLimiter,
    upgradePrices = {},
    registryLinkPreviewOptions,
    realtimeHub,
    realtimeFallbackLimiter = defaultRealtimeFallbackLimiter,
    // Key-optional default: an inert provider that serves registry defaults with
    // no network, so an app built without GrowthBook config behaves exactly as
    // it did before flags existed.
    flags = createFeatureFlags({}),
  } = options;
  const corsOrigins = allowedOrigins ?? [webOrigin];
  const corsOriginSet = new Set(corsOrigins);

  // A signing secret of nothing but whitespace counts as unset: anyone could
  // sign a delivery with it, so neither webhook route may mount on one. The
  // Connect value also serves the money gate below, so the webhook mount and
  // the gate can never disagree about whether gifts get recorded.
  const connectWebhookSecret = stripeWebhookSecret?.trim() || null;
  const platformWebhookSecret = stripePlatformWebhookSecret?.trim() || null;
  // The Stripe client the guest money routes may use: only where the Connect
  // webhook exists to record what they take.
  const giftStripe = connectWebhookSecret ? stripe : null;
  // Whether a guest can give money on this deployment at all. The guest list,
  // a fund's picture and the organiser's registry read all take it, so the
  // guest surface and the portal agree with the contribute route's mount.
  const takesPayments = giftStripe !== null;
  // Connecting an account the couple already have needs the OAuth client and
  // the API client both: the callback reads the account it connected.
  const oauthDeps =
    stripe && stripeConnectOAuth
      ? {
          stripe,
          oauth: stripeConnectOAuth,
          limiter: registryStripeLimiter,
          callbackLimiter: stripeOAuthCallbackLimiter,
          organiserOrigin,
          takesPayments,
        }
      : null;
  if (stripe && !connectWebhookSecret) {
    // Once per app build: per isolate on the Worker, once at boot locally.
    // Names the variables, never their values.
    runCireSync(
      Effect.logWarning(
        "money gifts disabled: STRIPE_SECRET_KEY is set without STRIPE_WEBHOOK_SECRET",
        {
          detail:
            "guests are offered no money gift until the Connect webhook secret is set and the Worker redeployed",
        },
      ),
    );
  }

  if (osnArcKidSecret !== undefined && arcKidMacSecret(osnArcKidSecret) === undefined) {
    // Once per app build. Names the variable, never its value. A value this
    // short is treated as unset, as osn-api treats its own.
    runCireSync(
      Effect.logWarning(
        "osn-api's ARC key ids are not checked: OSN_ARC_KID_SECRET is shorter than 32 characters",
        {
          detail:
            "set a value from `openssl rand -base64 32`, the one osn-api holds, and redeploy the Worker",
        },
      ),
    );
  }

  // Vendor CRM deps — use injected instances (tests) or module-level defaults
  // (production). The email layer defaults to LogEmailLive so tests that don't
  // inject one still work without network access.
  const vendorDirectoryService =
    directoryServiceOption ?? createDirectoryService({ vendorPortalOrigin });
  const vendorEmailLayer = emailLayerOption ?? makeLogEmailLive().layer;
  // Fail-closed default: no ARC key means no org membership can be verified.
  const vendorOrgMembership = orgMembership ?? (() => Promise.resolve(null));
  // Fail-closed default: no ARC key ⇒ caller resolves to no orgs ⇒ the vendor
  // enquiry list is empty (never an unscoped cross-tenant scan).
  const vendorProfileOrgs = profileOrgs ?? (() => Promise.resolve([]));

  // `db` turns on the organiser session cookie path in `osnAuth` — the way every
  // browser authenticates now that the passkey ceremony lives on musubi.social.
  const osnAuthOptions = organiserAuthOptions(db, options);
  const osnIssuerUrl = osnAuthOptions.issuer;

  // The billing client, keyed on the issuer the app trusts: a customer
  // reference is `<issuer origin>:<organisation id>`. Null with no binding.
  const billingClient = billingBinding ? createBillingClient(billingBinding, osnIssuerUrl) : null;

  // Couple-side enquiry BFF service. Its zap client + email sender
  // are injected (tests) or built from env (index.ts). The email layer reuses the
  // vendor email layer unless a dedicated one is supplied. `sendEmail` is
  // pre-wrapped with error channel `never`: an `EmailError` is caught, logged as
  // a warning, and swallowed so a broken transport never fails an enquiry. It
  // answers `true` only when the transport accepted the email, so an email
  // enquiry can stay owed when it did not.
  const enquiryEmailLayer = enquiryEmailLayerOption ?? vendorEmailLayer;
  const enquirySendEmail = (msg: SendEmailInput): Effect.Effect<boolean, never, never> =>
    EmailService.pipe(
      Effect.flatMap((email) => email.send(msg)),
      Effect.as(true),
      Effect.provide(enquiryEmailLayer),
      Effect.catch((error) =>
        Effect.logWarning("[enquiries] email send failed — swallowing", {
          template: msg.template,
          reason: error.reason,
        }).pipe(Effect.as(false)),
      ),
      Effect.catchDefect((cause) =>
        Effect.logWarning("[enquiries] email send defected — swallowing", {
          template: msg.template,
          reason: String(cause),
        }).pipe(Effect.as(false)),
      ),
    );
  const enquiryService = createEnquiryService({
    zap: enquiryZapClient,
    sendEmail: enquirySendEmail,
    // Organiser portal thread deep-link base. The enquiry thread is an
    // ORGANISER surface, so it must live on the organiser origin
    // (host.cireweddings.com) — NOT `webOrigin`, which is the guest invite site.
    threadBaseUrl: `${organiserOrigin.replace(/\/+$/, "")}/vendors/enquiries`,
    // The vendor gate, and the couple's address an email enquiry's Reply
    // goes to.
    gate: { billing: billingClient, enforced: vendorBillingEnforced },
    organiserEmail: organiserEmailLookup,
  });

  // Owner notices need a way to ask osn-api for the owners' addresses and a
  // real transport passed in; without either, none are sent.
  const ownerNotices =
    organiserEmailLookup && emailLayerOption
      ? createOwnerNotices({
          lookup: organiserEmailLookup,
          resolveDisplays: resolveOsnProfileDisplays,
          emailLayer: emailLayerOption,
          portalUrl: organiserOrigin.replace(/\/+$/, ""),
          emailsPerDay: ownerNoticeEmailsPerDay,
        })
      : undefined;

  // What decides whether a household is offered account linking. The claim and
  // restore responses report it, and a link can only complete with a resolver.
  // The run sheet's name lookup, cached for this app's life — one Worker
  // isolate. Every open run sheet reads again on each publish, and most
  // publishes are task writes, which change no name. The host list keeps the
  // uncached resolver: it is read once a panel, not once a publish.
  const runSheetDisplays =
    resolveOsnProfileDisplays && cacheProfileDisplayResolver(resolveOsnProfileDisplays);

  const accountLinking: AccountLinking = {
    flags,
    canLink: resolveOsnAccountId !== undefined,
    // Cached: the member match runs on every claim and restore, and a
    // profile's account never changes. The RSVP stamp, the link POST and the
    // unlink check keep the uncached resolver: each records or authorises on
    // the answer, so an erased profile must stop matching at once.
    resolveAccountId: resolveOsnAccountId && cacheAccountResolver(resolveOsnAccountId),
    resolveAccountIdFresh: resolveOsnAccountId,
    // musubi serves profile pictures from its own identity host, the OIDC
    // issuer; no other avatar host is shown on the guest site.
    avatarOrigins: originOf(osnIssuerUrl),
    // Uncached: the session row is the cache, five minutes long, and a second
    // one in front would add its own life to that.
    resolveProfileDisplays: resolveOsnProfileDisplays,
    memberStepExcludedWeddings: options.memberStepExcludedWeddings,
  };

  // One publisher for the co-host, checklist, schedule-change and settings
  // writes. No hub bound ⇒ every signal is a counted no-op and the writes
  // behave exactly as they did before push.
  const weddingSignals = createWeddingSignals(realtimeHub);

  // The Stripe mounts below extend this chain.
  const app =
    // `aot: false` — Elysia's ahead-of-time compilation builds handlers via
    // `new Function`, which Cloudflare Workers forbids (no dynamic code
    // evaluation). The dynamic handler is plenty for this API's traffic.
    new Elysia({ aot: false })
      // `nosniff` on every response the app builds, so a browser never reads a
      // JSON or CSV body as script or markup. Elysia starts each request's
      // `set.headers` from these, so the header reaches a handler's return, a
      // gate's or limiter's refusal, the origin guard's 403, the CORS
      // preflight, and the error handler's 404 and 500. A Response a handler
      // builds gets it too: Elysia copies these onto it, keeping any value the
      // Response already sets, so a route that sets its own never sends two.
      .headers({ "x-content-type-options": "nosniff" })
      // Feature flags on the request context. Routes call
      // `await flags.forRequest({ id }).then(f => f.isOn("cire.some-flag"))`.
      // Decorated (not derived) — one provider per isolate; the per-request
      // attribute binding happens in `forRequest`.
      .decorate("flags", flags)
      .use(
        cors({
          // Echo the request origin verbatim when it's in the allowlist — never
          // `*` — so the browser will include credentials. Any mismatch gets no
          // `Access-Control-Allow-Origin` header. Exact membership, the same
          // rule as `originGuard`: a plain string list would go through the
          // plugin's own matcher, which strips anything up to `://` and
          // consults a plain object's inherited keys.
          origin: (request) => corsOriginSet.has(request.headers.get("origin") ?? ""),
          // Every method a route answers, and no other. The portals call this
          // API cross-origin with credentials, so each non-GET call is
          // preflighted and the browser refuses a method this list leaves out.
          // `tests/app.test.ts` fails unless it matches the mounted routes.
          methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
          allowedHeaders: ["Content-Type", "Authorization"],
          credentials: true,
        }),
      )
      .onError(({ code, error, set }) => {
        if (code === "NOT_FOUND") {
          set.status = 404;
          return { error: "Not found" };
        }
        // Elysia's default error renderer puts `error.message` in the
        // response body, which leaks internals (D1 error strings, Effect
        // causes, table names) to callers — the claim endpoint is pre-auth.
        // Log the detail, return a generic body.
        //
        // Log only NON-SENSITIVE identifiers — the Elysia error
        // `code`, the error `name`, and (for `Data.TaggedError` defects) the
        // tagged `_tag`. We deliberately do NOT log the free-form
        // `error.message`: `redact()` scrubs by object KEY, not by substring
        // inside a string value, so a rare unhandled message echoing guest
        // input or a D1 internal would land verbatim in operator logs. The
        // name/_tag are enough to triage the failure class without that risk.
        const errorName = error instanceof Error ? error.name : typeof error;
        const errorTag =
          typeof error === "object" && error !== null && "_tag" in error
            ? String((error as { _tag: unknown })._tag)
            : undefined;
        const errorFields = { code, name: errorName };
        runCireSync(
          Effect.logError(
            "unhandled request error",
            errorTag ? { ...errorFields, tag: errorTag } : errorFields,
          ),
        );
        set.status = 500;
        return { error: "Internal error" };
      })
      // Public CSP violation-report collector. Mounted BEFORE the origin guard:
      // browsers POST CSP reports as an automated, creds-less request with a
      // cross-origin (or null) `Origin` and no claim code, so the CSRF origin
      // guard would 403 every real report. The route is unauthenticated, does no
      // D1 write, and always 204s — there is no state to protect here. (Elysia
      // `onBeforeHandle({ as: "global" })` applies to routes mounted after it on
      // the chain, so ordering this `.use` first keeps the guard off this route.)
      // A report's site label comes from the same three origins the rest of the
      // app uses for the guest site, the organiser portal and the vendor portal.
      .use(
        createCspReportRoutes({
          limiter: cspReportLimiter,
          siteOrigins: { invites: webOrigin, host: organiserOrigin, vendor: vendorPortalOrigin },
        }),
      )
      // Internal back-channel organiser-session revocation (osn-api → cire when
      // an account signs out everywhere else or revokes cire's connection).
      // Mounted BEFORE the origin guard for
      // the same reason as the CSP collector: it is a server-to-server POST with
      // no browser `Origin`, so the CSRF guard would 403 it. It is authenticated
      // by a shared bearer secret (constant-time compared), not by Origin, and
      // is disabled (503) when no secret is configured.
      .use(
        createInternalRevokeRoutes(db, {
          revokeSecret: internalRevokeSecret,
          limiter: internalRevokeLimiter,
        }),
      )
      // An operator's erasure of a payout account holder's Cire data, all but
      // the held seat. Mounted BEFORE the origin guard for the same reason: a
      // call from a terminal, with no browser `Origin`, authenticated by a
      // bearer secret (constant-time compared) that a run puts on the Worker,
      // and off (503) without one.
      .use(
        createInternalOperatorErasureRoutes(db, {
          secret: operatorErasureSecret,
          limiter: operatorErasureLimiter,
          bridge: accountRemovalBridge,
          organiserOrigin,
          deletionRecords,
          signals: weddingSignals,
        }),
      )
      // osn-api's account-deletion preview and erasure. Mounted BEFORE the
      // origin guard for the same reason: server-to-server, no browser
      // `Origin`. ARC authenticates each call (lib/osn-arc.ts). The owner
      // notices tell a wedding's remaining owners when the erasure takes its
      // payout account's holder.
      .use(
        createInternalAccountDeletionRoutes(db, {
          osnArc: { osnIssuer: osnIssuerUrl, kidSecret: osnArcKidSecret },
          organiserOrigin,
          ownerNotices,
          deletionRecords,
          ownerNoticeMarkers,
        }),
      )
      // osn-api's account export, cire's section of it: the same reasons.
      .use(
        createInternalAccountExportRoutes(db, {
          osnArc: { osnIssuer: osnIssuerUrl, kidSecret: osnArcKidSecret },
          organiserOrigin,
        }),
      )
      // The digest's one-click stop link. Mounted BEFORE the origin guard: a
      // mail provider's one-click POST has no Origin, and the confirm page's
      // form posts from this API's own origin. A signed token authorises it.
      .use(
        createRsvpDigestStopRoutes(db, {
          key: digestStopSecret ? digestStopKeyOnce(digestStopSecret) : null,
          limiter: digestStopLimiter,
        }),
      )
      // The guest site's fixed-path lookup. Mounted BEFORE the origin guard: its
      // caller is the guest Worker's server render, whose fetch has no Origin.
      // It reads public invite data only — no cookie, no write.
      .use(createInviteResolveRoutes(db))
      // CSRF origin guard on every state-changing method, using the
      // same allowlist CORS echoes. Mounted before the route factories so it
      // gates the whole app. Empty allowlist (dev) disables it.
      .use(originGuard(corsOrigins))
      // Organiser sign-in (OIDC relying party) + the session probe and sign-out.
      // Mounted early: it is the one authenticated surface that must work before
      // the caller has any session at all. `secure` tracks `webOrigin`'s scheme,
      // the same test the guest session cookie uses.
      .use(
        createAuthOidcRoutes(db, {
          oidc,
          secureCookies: webOrigin.startsWith("https://"),
          // Where a terminal callback/start failure lands when there is no
          // trusted `return_to` — the organiser login page (an allowlisted
          // origin), so the SPA can render a friendly message from `?auth_error`.
          loginFallbackUrl: `${organiserOrigin.replace(/\/+$/, "")}/login/`,
          portalOrigins: [new URL(organiserOrigin).origin, new URL(vendorPortalOrigin).origin],
          startLimiter: oidcStartLimiter,
          sessionLimiter: oidcSessionLimiter,
          // Uncached, as for account linking above.
          resolveProfileDisplays: resolveOsnProfileDisplays,
        }),
      )
      .use(
        createClaimRoutes(db, {
          webOrigin,
          limiter: claimLimiter,
          turnstileVerifier,
          accountLinking,
        }),
      )
      // Session RESTORE for a household that already claimed. A sibling instance
      // so it gets its own (page-load-sized) limiter instead of the claim
      // endpoint's brute-force budget — same split as the hosts read/write pair.
      .use(
        createClaimSessionRoutes(db, {
          webOrigin,
          limiter: claimSessionLimiter,
          accountLinking,
        }),
      )
      .use(createClaimSignoutRoutes(db, { webOrigin, limiter: claimSessionLimiter }))
      // "Who are you?": choose or clear the household member this session
      // says it is. The restore's page-load-sized limiter; after the origin
      // guard, like every route here.
      .use(
        createClaimMemberRoutes(db, {
          limiter: claimSessionLimiter,
          accountLinking,
          deletionRecords,
        }),
      )
      // No Turnstile on RSVP: guests reach it only with a valid `cire_session`
      // cookie minted by a Turnstile-gated `/api/claim`, so a second bot check
      // here is pure friction. Claim + organiser login keep the gate.
      .use(createRsvpRoutes(db, { limiter: rsvpLimiter, accountLinking }))
      // The household's plus-ones: same cookie, same no-Turnstile argument, and
      // a per-IP limiter like the guest registry writes.
      .use(createPlusOneRoutes(db, { limiter: plusOneLimiter, accountLinking }))
      // Guest gift registry, four sibling instances by gate class: the gift
      // IMAGE read takes no auth (a per-save uuid name, and a session lookup on
      // every image on a page of dozens is the wrong trade — see the route);
      // the LIST read and `/registry/mine` both need the household cookie, and
      // both check the family against the wedding; the two writes need that
      // cookie PLUS a per-IP limiter an Elysia guard would otherwise spread
      // over the reads. Same no-Turnstile argument as RSVP above — the cookie
      // came from a Turnstile-gated `/api/claim`.
      //
      // Every route here is invisible for a wedding below Gold: they answer
      // 404 `registry_not_found`, not 402, because no caller — anonymous, or
      // holding a cookie for some other wedding — may learn which weddings
      // have bought which tier.
      //
      // `takesPayments` is the contribute route's own mount condition below:
      // the list offers money and cash funds, and a fund's picture serves,
      // only where a guest's press can reach a payment page and the gift it
      // pays for will be recorded.
      .use(createRegistryGuestImageRoutes(db, { assets, images, takesPayments }))
      .use(createRegistryGuestListRoutes(db, { takesPayments }))
      .use(createRegistryGuestMineRoutes(db))
      .use(createRegistryGuestClaimRoutes(db, { limiter: registryGuestLimiter }))
      // Giving money. Mounted only with the Stripe client AND the Connect
      // webhook secret — a guest must never be offered a button that cannot
      // lead anywhere, nor pay for a gift nothing will record. Its own limiter,
      // apart from the claim one: every call is an outbound Stripe request.
      .use(
        giftStripe
          ? createRegistryContributeRoutes(db, {
              stripe: giftStripe,
              limiter: registryContributeLimiter,
              guestOrigin: webOrigin,
            })
          : new Elysia(),
      )
      .use(createOrganiserWeddingsRoutes(db, osnAuthOptions))
      .use(createOrganiserExportRoutes(db, osnAuthOptions, exportLimiter, options.effectDb))
      // The gift-log download: its own tighter per-user limiter, then the
      // shared export one.
      .use(
        createOrganiserGiftExportRoutes(
          db,
          osnAuthOptions,
          giftExportLimiter,
          exportLimiter,
          options.effectDb,
        ),
      )
      // The whole wedding as one archive: its own daily limiter, then the
      // shared export one. After the origin guard, since it is a POST.
      .use(
        createWeddingArchiveRoutes(db, osnAuthOptions, {
          archiveLimiter,
          exportLimiter,
          effectDb: options.effectDb,
          assets,
          sheets: r2,
        }),
      )
      .use(createOrganiserWeddingCreateRoute(db, osnAuthOptions, weddingCreateLimiter))
      .use(createOrganiserPreviewRoutes(db, osnAuthOptions, previewLimiter))
      .use(createOrganiserRemintRoutes(db, osnAuthOptions, remintLimiter))
      // Co-host management. Reads (list hosts) admit owner OR co-host; writes
      // (add, remove, role) are owner-only, leaving is any seat holder's own,
      // and all of them sit behind a per-user limiter — split into sibling
      // instances so the read isn't gated by the write limiter.
      .use(createOrganiserHostsReadRoutes(db, osnAuthOptions, resolveOsnProfileDisplays))
      .use(
        createOrganiserHostsWriteRoutes(
          db,
          osnAuthOptions,
          hostLimiter,
          resolveOsnProfileByHandle,
          osnBlockCheck,
          ownerNotices,
          weddingSignals,
        ),
      )
      // Co-host autocomplete, sourced from the caller's OSN connections first
      // and the global handle search second. osnAuth-only (not wedding-scoped) —
      // any signed-in organiser can search while typing a co-host. Sibling
      // instance so its limiter doesn't gate the host read/write routes.
      .use(
        createOrganiserHandleSearchRoutes(
          osnAuthOptions,
          handleSearchLimiter,
          resolveOsnHandleSearch,
          resolveOsnConnectionSearch,
        ),
      )
      // General change API (the guest and event editor). Both front doors
      // (DesiredState JSON + `{eventsCsv, guestsCsv}`) funnel into one pipeline.
      .use(createOrganiserChangeRoutes(db, r2, osnAuthOptions, weddingSignals))
      // Wedding-profile Settings. Reads admit owner OR
      // co-host; the profile save is owner-only. No event location config —
      // an event's place is its venue name and free-text `address`.
      .use(createOrganiserSettingsRoutes(db, osnAuthOptions, weddingSignals))
      // Organiser-recorded RSVPs. Editor records a
      // phone/paper RSVP on a guest's behalf into the SAME `rsvps` table the
      // invite writes to (upsert, last-writer-wins); stamped
      // `consent_source='organiser_attested'` unless the save is status-only,
      // which keeps the stored dietary answer's source. osnAuth, then a
      // per-user limiter, then weddingEditor().
      .use(createOrganiserRsvpRoutes(db, osnAuthOptions, organiserRsvpLimiter))
      // Guest-side RSVP changes since each organiser last looked, their read
      // marker, and their daily digest switch. Feed + marker admit every role
      // that reads RSVPs (weddingMember); the switch is editor or owner
      // (weddingEditor), the roles the digest goes to. Sibling instances, as
      // for tasks below.
      .use(createOrganiserRsvpChangeReadRoutes(db, osnAuthOptions))
      .use(createOrganiserRsvpChangeWriteRoutes(db, osnAuthOptions))
      // Plus-one permission, per guest or per household. weddingEditor()-gated.
      .use(createOrganiserPlusOneRoutes(db, osnAuthOptions))
      // Checklist tasks. Reads admit any member role
      // (weddingMember); writes require editor or owner (weddingEditor; viewer
      // gets 403 read_only_role), then spend a per-user limiter. Split into
      // sibling instances so the read gate never cross-contaminates with the
      // write gate.
      .use(createTaskReadRoutes(db, osnAuthOptions))
      .use(createTaskWriteRoutes(db, osnAuthOptions, taskWriteLimiter, weddingSignals))
      // The day-of run sheet: read-only, for every role, a helper's included —
      // so behind `weddingRunSheet()`, never `weddingMember()` — then Gold, then
      // a per-user limiter. Narrowed on the server to the reader's scope.
      .use(createRunSheetRoutes(db, osnAuthOptions, runSheetReadLimiter, runSheetDisplays))
      .use(createBudgetReadRoutes(db, osnAuthOptions))
      .use(createBudgetWriteRoutes(db, osnAuthOptions))
      // Gift registry. Same read/write gate split as the modules above, and the
      // same Gold tier gate: a wedding below Gold gets 402 `payment_required`
      // from every route here, and the portal fades that module's nav row and
      // offers the upgrade rather than opening it. Mounting it unconditionally
      // is deliberate — the lock is the tier, not the absence of a route, so
      // moving one wedding to Gold opens it with no deploy. The read, a
      // settings save and a Stripe refresh all take `takesPayments`, so the
      // reason they give for guests not giving money (`moneyGiftsBlockedBy`)
      // is the guest list's own, and the portal never says guests can give
      // money where the guest list offers none.
      .use(
        createRegistryReadRoutes(db, osnAuthOptions, {
          takesPayments,
          connectsExistingStripe: oauthDeps !== null,
        }),
      )
      // `assets` goes to the write factory for ONE reason: deleting an item has to
      // reap the R2 object its `image_key` pointed at, and D1's cascade stops at
      // the row.
      .use(createRegistryWriteRoutes(db, osnAuthOptions, { takesPayments, assets }))
      // Stripe Connect onboarding — its own instance because its gate is
      // `weddingOwner`, not `weddingEditor`: it names the bank account the money
      // lands in. Mounted only when Stripe is configured at all.
      .use(
        stripe
          ? createRegistryStripeRoutes(db, osnAuthOptions, {
              stripe,
              limiter: registryStripeLimiter,
              organiserOrigin,
              defaultCountry: stripeAccountCountry,
              takesPayments,
            })
          : new Elysia(),
      )
      // Retiring the wedding's Stripe account: owner-only, behind the same
      // per-organiser limiter, and mounted on every deployment and tier — it
      // calls Stripe for nothing and only clears cire's own row.
      .use(
        createRegistryStripeRetireRoutes(db, osnAuthOptions, {
          limiter: registryStripeLimiter,
          takesPayments,
          ownerNotices,
        }),
      )
      // Stripe Connect OAuth: the start, behind the same owner, tier and
      // per-organiser gates as onboarding, and the callback Stripe redirects
      // the browser to. Mounted only when OAuth is configured.
      .use(
        oauthDeps ? createRegistryStripeOAuthRoutes(db, osnAuthOptions, oauthDeps) : new Elysia(),
      )
      .use(
        oauthDeps ? createStripeOAuthCallbackRoutes(db, osnAuthOptions, oauthDeps) : new Elysia(),
      )
      // Link preview is another sibling instance, not part of the write group:
      // it carries its own per-organiser limiter (it makes an outbound fetch,
      // as the Stripe routes above now do), and an Elysia guard would spread
      // that limiter across every write above.
      .use(
        createRegistryLinkPreviewRoutes(db, osnAuthOptions, {
          limiter: registryPreviewLimiter,
          linkPreviewOptions: registryLinkPreviewOptions,
        }),
      )
      // The picker's thumbnails are their own sibling for the same reason: an
      // outbound fetch per call, and a budget sized for six per preview.
      .use(
        createRegistryLinkThumbRoutes(db, osnAuthOptions, {
          limiter: registryThumbLimiter,
          images,
          requireTransform: registryThumbRequireTransform,
          linkPreviewOptions: registryLinkPreviewOptions,
        }),
      )
      // Image saves are a fourth sibling for the same reason as the preview —
      // their own outbound-fetch limiter — and the SERVE route is a fifth,
      // because it admits any member role while the saves need an editor.
      .use(
        createRegistryImageRoutes(db, osnAuthOptions, {
          limiter: registryImageLimiter,
          assets,
          imageOptions: registryLinkPreviewOptions,
        }),
      )
      .use(createRegistryImageServeRoutes(db, osnAuthOptions, { assets, images }))
      // Vendor CRM. Reads admit any member role (weddingMember);
      // writes require editor or owner (weddingEditor; viewer gets 403
      // read_only_role). Split into sibling instances so the read gate never
      // cross-contaminates with the write gate. Write factory carries
      // directoryService + emailLayer for the list-in-directory endpoint.
      .use(createVendorReadRoutes(db, osnAuthOptions))
      .use(
        createVendorWriteRoutes(db, osnAuthOptions, {
          directoryService: vendorDirectoryService,
          emailLayer: vendorEmailLayer,
        }),
      )
      // Vendor directory browse. Admits
      // any wedding member (weddingMember). Per-user rate limiter to cap the
      // D1 query amplifier from scripted callers with valid organiser tokens.
      .use(createVendorDirectoryReadRoutes(db, osnAuthOptions, directoryLimiter))
      // Vendor directory add-from-directory write route.
      // weddingEditor-gated (viewer gets 403 read_only_role).
      .use(createVendorDirectoryWriteRoutes(db, osnAuthOptions, directoryLimiter))
      // Couple-side vendor enquiries. Reads (list + messages) admit
      // any member (weddingMember); writes (open / reply / add-to-budget) require
      // editor or owner (weddingEditor; viewer → 403 read_only_role) behind a
      // per-user limiter, and the composer's read of a listing behind one of
      // its own. The enquiry service was built once above with its zap
      // client + email sender; if zap is null, open/reply degrade to 503.
      .use(
        createOrganiserEnquiriesRoutes(db, osnAuthOptions, {
          enquiryService,
          limiter: enquiryLimiter,
          reachLimiter: enquiryReachLimiter,
          directoryService: vendorDirectoryService,
        }),
      )
      // Invite builder. Public reads (guest site) + organiser writes split into
      // sibling instances so the guest GET isn't behind osnAuth.
      .use(createInvitePublicRoutes(db, assets, images))
      .use(createInviteOrganiserRoutes(db, assets, osnAuthOptions, inviteLimiter, inviteDesigns))
      // The invite FAQ's writes. Same limiter instance as the builder's other
      // writes, so an organiser's invite edits share one per-IP budget.
      .use(createInviteFaqRoutes(db, osnAuthOptions, inviteLimiter))
      // Account linking. Two sibling instances on the same prefix: DELETE needs
      // only the guest session; the POST link additionally requires an OSN
      // token. Splitting them is what method-gates the OSN check to POST without
      // gating the guest-only unlink (same sibling pattern as rsvp + organiser).
      // The household's link state is read through the claim and restore
      // responses, not here.
      .use(createAccountLinkRoutes(db, accountLinkLimiter, accountLinking))
      .use(
        createAccountLinkPostRoute(
          db,
          osnAuthOptions,
          accountLinkLimiter,
          flags,
          resolveOsnAccountId,
          webOrigin,
        ),
      )
      // Vendor-facing portal: listing self-management + claim redemption.
      // Mounted at /api/vendor (NOT under the wedding/organiser group). A
      // redeemed claim is held for an operator; the enquiries buffered against
      // the listing are handed over by the daily cron once one confirms it.
      .use(
        createVendorPortalRoutes(
          db,
          {
            directoryService: vendorDirectoryService,
            orgMembership: vendorOrgMembership,
            profileOrgs: vendorProfileOrgs,
          },
          osnAuthOptions,
          vendorPortalLimiter,
        ),
      )
      // Vendor billing: the organisation's billing state, Checkout and the
      // customer portal, over the billing Worker. Mounted only while
      // VENDOR_BILLING_CHECKOUT_ENABLED is on and the binding is bound.
      .use(
        vendorBillingCheckoutEnabled && billingClient
          ? createVendorBillingRoutes(osnAuthOptions, {
              billing: billingClient,
              orgMembership: vendorOrgMembership,
              vendorPortalOrigin,
              inrEnabled: vendorBillingInrEnabled,
              enforced: vendorBillingEnforced,
              limiter: vendorBillingLimiter,
            })
          : new Elysia(),
      )
      // Vendor-side enquiry routes: list + thread + reply + quote,
      // mounted at /api/vendor. osnAuth()-gated; the per-enquiry org gate
      // resolves the owning org from the enquiry's listing and 404s on a
      // cross-tenant id (no enumeration). Writes behind the shared per-user
      // enquiry limiter.
      .use(
        createVendorEnquiriesRoutes(db, osnAuthOptions, {
          enquiryService,
          orgMembership: vendorOrgMembership,
          profileOrgs: vendorProfileOrgs,
          limiter: enquiryLimiter,
        }),
      )
      // The seating chart.
      .use(createSeatingRoutes(db, osnAuthOptions, seatingPlanLimiter))
      // The portal's read of the invite images. The organiser-facing customisation
      // links the closing image here, because the public route keeps it for claimed
      // households. A sibling of the invite builder's writes, with no limiter — see
      // `createInviteImageServeRoutes`.
      .use(createInviteImageServeRoutes(db, osnAuthOptions, { assets, images }))
      // An owner's wedding delete and restore, and redeeming an unlock code.
      .use(
        createOrganiserWeddingDeleteRoute(
          db,
          osnAuthOptions,
          weddingLifecycleLimiter,
          ownerNotices,
          weddingSignals,
          deletionRecords,
        ),
      )
      .use(
        createOrganiserWeddingRestoreRoute(
          db,
          osnAuthOptions,
          weddingLifecycleLimiter,
          deletionRecords,
        ),
      )
      // A host removing their Cire data and keeping their Musubi account.
      .use(
        createOrganiserAccountRoutes(db, osnAuthOptions, {
          limiter: accountRemovalLimiter,
          bridge: accountRemovalBridge,
          ownerNotices,
          signals: weddingSignals,
          organiserOrigin,
          secureCookies: webOrigin.startsWith("https://"),
          deletionRecords,
        }),
      )
      .use(createUnlockCodeRoutes(db, osnAuthOptions, unlockCodeLimiter))
      // The realtime fallback beacon.
      .use(createRealtimeFallbackRoutes({ limiter: realtimeFallbackLimiter }));
  // Widened before the conditional Stripe mounts below. `secret ? app.use(…) :
  // app` makes TypeScript compare the chain's type with that type plus one
  // `.use()`, and the comparison fails `typecheck` with TS2589. No type limit
  // keeps the Stripe webhooks after the chain: inside it, `.use(secret ? routes
  // : new Elysia())` type-checks.
  const rootApp: AnyElysia = app;
  // Stripe's own deliveries. Mounted only with a signing secret: nothing else
  // authenticates this endpoint, so without one it must not exist.
  const withStripeWebhook: AnyElysia = connectWebhookSecret
    ? rootApp.use(createStripeWebhookRoutes(db, { webhookSecret: connectWebhookSecret }))
    : rootApp;
  // Self-serve upgrades, and the platform webhook that grants them: both or
  // neither. The routes open a platform checkout, and only the webhook moves a
  // purchase off `pending`, so where it cannot mount (no signing secret) no
  // tier is sold — an owner would pay and never get it. Both use one upgrade
  // service, which needs the Stripe client. No client, no purchase surface.
  //
  // A deployed tier's two webhooks are two dashboard endpoints, each with its
  // own signing secret, so one value in both means one of them verifies
  // nothing — and this one may be it. Locally one `stripe listen` signs both.
  const sharesConnectSecret =
    requireDistinctStripeSecrets &&
    platformWebhookSecret !== null &&
    platformWebhookSecret === connectWebhookSecret;
  // Each once per app build: per isolate on the Worker, once at boot locally.
  // Each names variables, never their values.
  if (stripe && sharesConnectSecret) {
    runCireSync(
      Effect.logError(
        "upgrades disabled: STRIPE_PLATFORM_WEBHOOK_SECRET is the same value as STRIPE_WEBHOOK_SECRET",
        {
          detail:
            "each Stripe endpoint signs with its own secret; set the platform endpoint's and redeploy the Worker",
        },
      ),
    );
  } else if (
    stripe &&
    !platformWebhookSecret &&
    // A blank Price id sells nothing, as the catalogue reads it: a deployment
    // with no Price sells no tier anyway, and the secret would change nothing.
    Object.values(upgradePrices).some((priceId) => Boolean(priceId?.trim()))
  ) {
    runCireSync(
      Effect.logWarning(
        "upgrades disabled: STRIPE_SECRET_KEY is set without STRIPE_PLATFORM_WEBHOOK_SECRET",
        {
          detail:
            "no plan tier is offered until the platform webhook secret is set and the Worker redeployed",
        },
      ),
    );
  }
  if (!stripe || !platformWebhookSecret || sharesConnectSecret) return withStripeWebhook;
  // ONE catalogue, shared by the routes and the service. Two would mean two
  // price caches in the same isolate, so every cached read would be paid for
  // twice against the platform's Stripe quota.
  const upgradeCatalogue = createUpgradeCatalogue({ stripe, prices: upgradePrices });
  const upgrades = createUpgradeService({
    stripe,
    catalogue: upgradeCatalogue,
    // A refund cire makes is told to the wedding's owners where cire can send
    // owner mail.
    notifyRefund: ownerNotices?.refundIssued,
  });
  return withStripeWebhook
    .use(
      createUpgradeRoutes(db, osnAuthOptions, {
        catalogue: upgradeCatalogue,
        upgrades,
        limiter: upgradeLimiter,
        organiserOrigin,
      }),
    )
    .use(
      // The platform endpoint, on its own secret: a different Stripe endpoint
      // from the Connect one above.
      createStripePlatformWebhookRoutes(db, {
        webhookSecret: platformWebhookSecret,
        upgrades,
      }),
    );
}

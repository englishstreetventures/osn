import type { FrameMeta } from "@cire/invite-frames";
import { cors } from "@elysia/cors";
import { arcKidMacSecret } from "@shared/crypto/arc-kid";
import type { DeletionRecordStore } from "@shared/db-utils/deletion-records";
import type { DeletionRecordBucket } from "@shared/db-utils/deletion-replay";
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
import { Elysia, HTTPError, NotFound } from "elysia";
import type { AnyElysia } from "elysia";

import type { Db } from "./db";
import type { EffectD1Db } from "./db/effect-handle";
import type { AccountLinking } from "./lib/account-linking";
import { type AiConfig, NO_AI } from "./lib/ai-worker";
import { deriveDigestStopKey } from "./lib/digest-stop";
import { guestLinkKeysFor } from "./lib/guest-comms-links";
import type { OpsAlertChannel } from "./lib/guest-mail-alert";
import { DEFAULT_ORGANISER_ORIGIN } from "./lib/organiser-origin";
import { originGuard, pathnameOf } from "./lib/origin-guard";
import { createOwnerNotices } from "./lib/owner-notice-email";
import type { OwnerNoticeMarkerStore } from "./lib/owner-notice-markers";
import { rsvpBasisKeyFor } from "./lib/rsvp-basis";
import type { RunSecret } from "./lib/run-secret";
import { NO_SUPPORT, type SupportBotCheck, type SupportConfig } from "./lib/support-worker";
import { vendorInviteTagsFor } from "./lib/vendor-invite-tags";
import { DEFAULT_VENDOR_PORTAL_ORIGIN } from "./lib/web-origin";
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
import { createGuestCommsLinkRoutes } from "./routes/guest-comms-links";
import { createInternalAccountDeletionRoutes } from "./routes/internal-account-deletion";
import { createInternalAccountExportRoutes } from "./routes/internal-account-export";
import { type AiProbeConfig, createInternalAiProbeRoutes } from "./routes/internal-ai-probe";
import { createInternalDeletionReplayRoutes } from "./routes/internal-deletion-replay";
import { createInternalOperatorErasureRoutes } from "./routes/internal-operator-erasure";
import { createInternalRevokeRoutes } from "./routes/internal-revoke";
import {
  createInviteImageServeRoutes,
  createInviteOrganiserRoutes,
  createInvitePublicRoutes,
  createInviteResolveRoutes,
} from "./routes/invite";
import { createInviteFaqRoutes } from "./routes/invite-faq";
import { createOnboardingRoutes } from "./routes/onboarding";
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
  createOrganiserRegenerateCodeRoute,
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
import { createRsvpQuestionRoutes } from "./routes/rsvp-questions";
import { createRunSheetRoutes } from "./routes/run-sheet";
import { createSeatingRoutes } from "./routes/seating";
import { createStripeWebhookRoutes } from "./routes/stripe-webhook";
import { createSupportRoutes } from "./routes/support";
import { createSupportOpenRoutes, SUPPORT_OPEN_PATH } from "./routes/support-open";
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
import { CHANGE_REVISION_HEADER } from "./services/changes";
import { createDirectoryService } from "./services/directory";
import { createEnquiryService, type EmailOutcome, emailOutcomeOf } from "./services/enquiries";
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
import { savedAddressMailFrom } from "./services/saved-address-mail";
import type { StripeClient } from "./services/stripe";
import type { StripeConnectOAuth } from "./services/stripe-connect-oauth";
import { createBillingUpgradeShop } from "./services/upgrade-shop";
import type { ZapChatClient } from "./services/zap-bridge";

const defaultClaimLimiter = createRateLimiter({ maxRequests: 5, windowMs: 60_000 });
const defaultClaimSessionLimiter = createRateLimiter({ maxRequests: 60, windowMs: 60_000 });
const defaultAccountLinkLimiter = createRateLimiter({ maxRequests: 20, windowMs: 60_000 });
const defaultInviteLimiter = createRateLimiter({ maxRequests: 30, windowMs: 60_000 });
const defaultPreviewLimiter = createRateLimiter({ maxRequests: 30, windowMs: 60_000 });
const defaultWeddingCreateLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });
const defaultRemintLimiter = createRateLimiter({ maxRequests: 30, windowMs: 60_000 });
const defaultExportLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });
const defaultGiftExportLimiter = createRateLimiter({ maxRequests: 3, windowMs: 60_000 });
const defaultArchiveLimiter = createRateLimiter({ maxRequests: 10, windowMs: 86_400_000 });
const defaultHostLimiter = createRateLimiter({ maxRequests: 20, windowMs: 60_000 });
const defaultOrganiserRsvpLimiter = createRateLimiter({ maxRequests: 60, windowMs: 60_000 });
const defaultOrganiserRsvpReadLimiter = createRateLimiter({ maxRequests: 60, windowMs: 60_000 });
const defaultRsvpDigestLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });
const defaultTaskWriteLimiter = createRateLimiter({ maxRequests: 120, windowMs: 60_000 });
const defaultRunSheetReadLimiter = createRateLimiter({ maxRequests: 120, windowMs: 60_000 });
const defaultSeatingPlanLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });
const defaultSeatingLayoutLimiter = createRateLimiter({ maxRequests: 120, windowMs: 60_000 });
const defaultRsvpQuestionLimiter = createRateLimiter({ maxRequests: 60, windowMs: 60_000 });
const defaultRsvpQuestionReadLimiter = createRateLimiter({ maxRequests: 60, windowMs: 60_000 });
const defaultWeddingLifecycleLimiter = createRateLimiter({ maxRequests: 5, windowMs: 60_000 });

const defaultAccountRemovalLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });

const defaultHandleSearchLimiter = createRateLimiter({ maxRequests: 30, windowMs: 60_000 });
const defaultVendorPortalLimiter = createRateLimiter({ maxRequests: 20, windowMs: 60_000 });
const defaultVendorBillingLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });
const defaultCspReportLimiter = createRateLimiter({ maxRequests: 60, windowMs: 60_000 });
const defaultRealtimeFallbackLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });
const defaultDirectoryLimiter = createRateLimiter({ maxRequests: 60, windowMs: 60_000 });
const defaultVendorWriteLimiter = createRateLimiter({ maxRequests: 120, windowMs: 60_000 });
const defaultVendorListingLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });
const defaultEnquiryLimiter = createRateLimiter({ maxRequests: 20, windowMs: 60_000 });
const defaultEnquiryReadLimiter = createRateLimiter({ maxRequests: 120, windowMs: 60_000 });
const defaultEnquiryReachLimiter = createRateLimiter({ maxRequests: 20, windowMs: 60_000 });
const defaultRegistryPreviewLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });
const defaultRegistryImageLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });
const defaultRegistryThumbLimiter = createRateLimiter({ maxRequests: 60, windowMs: 60_000 });
const defaultRegistryGuestLimiter = createRateLimiter({ maxRequests: 20, windowMs: 60_000 });
const defaultRsvpLimiter = createRateLimiter({ maxRequests: 20, windowMs: 60_000 });
const defaultPlusOneLimiter = createRateLimiter({ maxRequests: 20, windowMs: 60_000 });
const defaultRegistryStripeLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });
const defaultStripeOAuthCallbackLimiter = createRateLimiter({ maxRequests: 20, windowMs: 60_000 });
const defaultUpgradeLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });
const defaultUpgradePollLimiter = createRateLimiter({ maxRequests: 30, windowMs: 60_000 });
const defaultUnlockCodeLimiter = createRateLimiter({ maxRequests: 5, windowMs: 60_000 });
const defaultSupportLimiter = createRateLimiter({ maxRequests: 60, windowMs: 60_000 });
const defaultSupportOpenLimiter = createRateLimiter({ maxRequests: 5, windowMs: 60_000 });
const defaultRegistryContributeLimiter = createRateLimiter({ maxRequests: 20, windowMs: 60_000 });
const defaultOidcStartLimiter = createRateLimiter({ maxRequests: 15, windowMs: 60_000 });
const defaultOidcSessionLimiter = createRateLimiter({ maxRequests: 60, windowMs: 60_000 });
const defaultInternalRevokeLimiter = createRateLimiter({ maxRequests: 30, windowMs: 60_000 });
const defaultOperatorErasureLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });
const defaultDeletionReplayLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });
const defaultAiProbeLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });
const defaultDigestStopLimiter = createRateLimiter({ maxRequests: 30, windowMs: 60_000 });
const defaultGuestCommsLinkLimiter = createRateLimiter({ maxRequests: 30, windowMs: 60_000 });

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
   * The marketing site (`MARKETING_ORIGIN`), whose hosts' privacy notice a
   * kept item of an erasure links. Absent or not `https:`, it has no link. It
   * is also the one origin that may send a signed-out request for help, and that
   * path is the only one CORS admits it to; absent, nobody signed out can send.
   */
  marketingOrigin?: string;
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
  /** Override the per-user export limiter (useful for testing): every CSV
   *  download, `GET …/module-rows`, and a share of each gift download and
   *  archive spend it. */
  exportLimiter?: RateLimiterBackend;
  /** Override the dashboard's RSVP read (`GET …/rsvps`) per-user rate limiter
   *  (useful for testing). The default, 60 a minute, is made per app, so each
   *  app a test builds counts on its own; the Worker builds one app an
   *  isolate. */
  rsvpsReadLimiter?: RateLimiterBackend;
  /** Override the per-user limiter on previews of a change to the guest list
   *  or the schedule (useful for testing). This one and the two below default
   *  to 10 a minute each, made per app like `rsvpsReadLimiter`. */
  changePreviewLimiter?: RateLimiterBackend;
  /** Override the per-user limiter on applying a previewed change (useful for testing). */
  changeApplyLimiter?: RateLimiterBackend;
  /** Override the per-user limiter on reverting an applied change (useful for testing). */
  changeRevertLimiter?: RateLimiterBackend;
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
  /** Test seam: override the invite frame catalog (e.g. to add a premium fixture). */
  inviteFrames?: readonly FrameMeta[];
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
  /** Override the limiter on reads of one reply to record (useful for testing). */
  organiserRsvpReadLimiter?: RateLimiterBackend;
  /** Override the daily RSVP digest switch's rate limiter (useful for testing). */
  rsvpDigestLimiter?: RateLimiterBackend | undefined;
  /** Override the checklist write rate limiter (useful for testing). */
  taskWriteLimiter?: RateLimiterBackend;
  /** Override the run-sheet read rate limiter (useful for testing). */
  runSheetReadLimiter?: RateLimiterBackend;
  /** Override the seating plan create + delete rate limiter (useful for testing). */
  seatingPlanLimiter?: RateLimiterBackend;
  /** Override the seating layout, room-feature and table create + delete rate limiter (useful for testing). */
  seatingLayoutLimiter?: RateLimiterBackend;
  /** Override the wedding-settings write rate limiter (useful for testing). */
  settingsWriteLimiter?: RateLimiterBackend;
  /** Override the RSVP question write rate limiter (useful for testing). */
  rsvpQuestionLimiter?: RateLimiterBackend;
  /** Override the RSVP questions and answers read rate limiter (useful for testing). */
  rsvpQuestionReadLimiter?: RateLimiterBackend;
  /** Override the co-host handle-search rate limiter (useful for testing). */
  handleSearchLimiter?: RateLimiterBackend;
  /** Override the public CSP-report collector rate limiter (useful for testing). */
  cspReportLimiter?: RateLimiterBackend;
  /** Override the vendor portal rate limiter (useful for testing). */
  vendorPortalLimiter?: RateLimiterBackend;
  /** Override the vendor directory browse per-user rate limiter (useful for testing). */
  directoryLimiter?: RateLimiterBackend;
  /** Override the My vendors write rate limiter (useful for testing). */
  vendorWriteLimiter?: RateLimiterBackend;
  /** Override the rate limiter on listing a vendor and sending its invite again (useful for testing). */
  vendorListingLimiter?: RateLimiterBackend;
  /** R2 bucket binding for the organiser import flow. */
  r2?: R2Bucket;
  /**
   * Where each erasure request and withdrawal cire accepts, and each guest's
   * unsubscribe or unlink and host's stopped RSVP digest, is recorded outside
   * the database (`lib/deletion-records.ts`): the `cire-deletion-records`
   * bucket on Workers, memory on the Bun entry and in tests. Absent, every
   * erasure route answers 503, and an unsubscribe, an unlink and a digest stop
   * go ahead unrecorded.
   */
  deletionRecords?: DeletionRecordStore;
  /**
   * The bucket `deletionRecords` writes to, read whole by the operator's
   * replay of the deletion records after a restore
   * (`POST /internal/deletion-records/replay`): the `cire-deletion-records`
   * bucket on Workers, memory on the Bun entry. Absent, the replay answers
   * 501.
   */
  deletionRecordBucket?: DeletionRecordBucket | null;
  /**
   * The bearer the operator presents to that replay. Built from
   * `CIRE_DELETION_REPLAY_SECRET`, which the operator puts on the Worker for a
   * run and deletes after. Absent, or shorter than 32 characters ⇒ the route
   * answers 501.
   */
  deletionReplaySecret?: RunSecret;
  /** Override the deletion replay's rate limiter (useful for testing). */
  deletionReplayLimiter?: RateLimiterBackend;
  /**
   * Where `POST /internal/ai/probe` is served, and the bearer it takes: built
   * from `OSN_ENV` and `CIRE_AI_PROBE_SECRET`, which an operator puts on dev
   * for one run and deletes after. Absent, the route answers 404.
   */
  aiProbe?: AiProbeConfig;
  /** Override the Musubi AI probe's rate limiter (useful for testing). */
  aiProbeLimiter?: RateLimiterBackend;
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
   * as `Authorization: Bearer` when an account's cire sessions must end
   * (`routes/internal-revoke.ts`). Absent ⇒ the endpoint is DISABLED (503).
   * Built from `CIRE_INTERNAL_REVOKE_SECRET` in `index.ts`; tests inject a
   * literal.
   */
  internalRevokeSecret?: string | null;
  /**
   * The secret osn-api keys its ARC kid MAC with for that alone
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
  operatorErasureSecret?: RunSecret;
  /** Override the operator erasure's rate limiter (useful for testing). */
  operatorErasureLimiter?: RateLimiterBackend;
  /**
   * The OIDC client secret (`CIRE_OIDC_CLIENT_SECRET`, read in `index.ts` and
   * `local.ts`). Two keys are derived from it, each under its own HKDF `info`:
   * the digest's stop-link key (`lib/digest-stop.ts`) and the key behind a
   * reply's `basis` (`lib/rsvp-basis.ts`). Absent ⇒ the stop route and the read
   * of one reply to record answer 503, and no save may delete what a guest
   * gave; the cron sends no link either, from the same value.
   */
  derivedKeySecret?: string | null;
  /** Override the digest stop-link rate limiter (useful for testing). */
  digestStopLimiter?: RateLimiterBackend;
  /**
   * `CIRE_GUEST_LINK_SECRET`, read in `worker-app.ts` (and `local.ts`): the guest
   * email unsubscribe and confirm links are sealed under keys derived from it
   * (`lib/guest-comms-links.ts`). Absent or under 32 characters ⇒ the link
   * routes answer 503 and the guest comms pipeline's delivery is off.
   */
  guestLinkSecret?: string | null;
  /** cire-api's own origin (`CIRE_API_ORIGIN`), where a guest email's links answer. Absent: no guest email goes. */
  apiOrigin?: string;
  /** Whether this is a deployed tier: the sample wedding then sends no guest email. */
  deployed?: boolean;
  /** Where the operator hears that guest email is failing. Absent: an error log alone. */
  opsAlert?: OpsAlertChannel | null;
  /** Override the guest email link routes' rate limiter (useful for testing). */
  guestCommsLinkLimiter?: RateLimiterBackend;
  /**
   * `CIRE_OWNER_NOTICE_MARK_SECRET`, read in `worker-app.ts` (and `local.ts`):
   * the day's counts of vendor claim invites are kept under tags keyed from it
   * (`lib/vendor-invite-tags.ts`). Absent or under 32 characters ⇒ listing a
   * vendor and sending its invite again answer 503.
   */
  vendorInviteSecret?: string | null;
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
   * Email transport layer for every email but a guest's: vendor claim invites
   * and owner notices. Defaults to `LogEmailLive` (no network). Tests inject their
   * own `LogEmailLive` instance; the Worker injects what `otherEmailConfig` allows.
   */
  emailLayer?: Layer.Layer<EmailService>;
  /** Email transport layer for the email that follows a guest's save. Defaults to `emailLayer`. */
  guestEmailLayer?: Layer.Layer<EmailService>;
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
   * enquiry routes still mount: a new enquiry waits for the daily run, and a
   * thread's read, reply and quote answer 503 (`ZapUnavailable`). Built once
   * per isolate in `index.ts` via `createZapChatClientFromEnv`; tests inject an
   * in-memory fake.
   */
  enquiryZapClient?: ZapChatClient | null;
  /**
   * Email transport layer for enquiry notifications (enquiry-new / -reply /
   * -quote). Defaults to the vendor email layer (`emailLayer` ?? LogEmailLive),
   * so tests capture in-memory. The enquiry service wraps `EmailService.send` with
   * error channel `never` (a broken transport logs a warning, never fails the enquiry).
   */
  enquiryEmailLayer?: Layer.Layer<EmailService>;
  /** Override the couple-side enquiry write rate limiter (useful for testing). */
  enquiryLimiter?: RateLimiterBackend;
  /** Override the rate limiter of both portals' enquiry reads (useful for testing). */
  enquiryReadLimiter?: RateLimiterBackend;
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
  /** Country for a newly created connected account (`AU` unless overridden). */
  stripeAccountCountry?: string;
  /**
   * `WEDDING_UPGRADES_ENABLED`: the upgrade catalogue lists the billing
   * Worker's products and the start opens a page. Off, the catalogue lists
   * nothing and the start 404s, while the poll and the queue keep settling.
   */
  weddingUpgradesEnabled?: boolean;
  /** Override the upgrade catalogue and start limiter (useful for testing). */
  upgradeLimiter?: RateLimiterBackend;
  /** Override the upgrade return poll's own limiter (useful for testing). */
  upgradePollLimiter?: RateLimiterBackend;
  /**
   * Runs a read in a fresh D1 session, so it sees every commit made before
   * it, as the first read of a `first-primary` session does. The settle a
   * person waits on reads through it, and so does the read after that settle.
   * The last check before a support ticket is opened does too, on the
   * primary's own clock. Called only while a request runs, never while the app
   * is built. Absent where the database has no replicas.
   */
  fromPrimary?: <A>(read: () => Promise<A>) => Promise<A>;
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
   * The `BILLING` service binding to Cire's billing Worker
   * (`@cire/billing`). The app builds its billing client from it and
   * the OSN issuer. KEY-OPTIONAL: omitted, the vendor billing and upgrade
   * routes are not mounted, and the enquiry gate, when enforced, finds
   * billing unavailable.
   */
  billingBinding?: BillingBinding;
  /**
   * The `AI` service binding to the Musubi AI Worker, and whether this tier
   * runs that Worker (`aiExpected` of `lib/ai-worker.ts`). Absent, as on
   * production, no seat or wedding that goes is queued for it.
   */
  ai?: AiConfig;
  /**
   * The `SUPPORT` service binding to the Musubi support Worker, whether this
   * tier runs that Worker (`supportExpected` of `lib/support-worker.ts`), and
   * whether a person may ask through it (`supportOpen` there). A deletion asks
   * it to forget the person, open or not. Absent, as on production,
   * `/api/support` says it is off and a deletion queues no one.
   */
  support?: SupportConfig;
  /**
   * Override the support routes' limiter (useful for testing): per profile, and
   * per address for whether the open form may be offered.
   */
  supportLimiter?: RateLimiterBackend;
  /** Override the open support form's per-address limiter on a send (useful for testing). */
  supportOpenLimiter?: RateLimiterBackend;
  /**
   * Checks a send to the open support form, from `SUPPORT_TURNSTILE_SECRET_KEY`.
   * Without one the form is shut, unless {@link supportBotCheck} is `not-needed`.
   */
  supportTurnstileVerifier?: TurnstileVerifier | null;
  /** `supportBotCheck` of `lib/support-worker.ts`. Absent, the check is required. */
  supportBotCheck?: SupportBotCheck;
  /**
   * A deployed tier (`isDeployedTier` of `worker-app.ts`). There a missing
   * `deletionRecordBucket` reads as a restore's stop that stands, so a removed
   * host's loans wait for the cron.
   */
  deployedTier?: boolean;
  /** `VENDOR_BILLING_CHECKOUT_ENABLED`: mount the vendor billing routes (with a binding). */
  vendorBillingCheckoutEnabled?: boolean;
  /** `VENDOR_BILLING_ENFORCED`: route each enquiry by whether its vendor holds `vendor_pro`. */
  vendorBillingEnforced?: boolean;
  /** `VENDOR_BILLING_INR_ENABLED`: list INR prices on the billing routes. */
  vendorBillingInrEnabled?: boolean;
  /** Override the vendor billing routes' per-profile limiter (useful for testing). */
  vendorBillingLimiter?: RateLimiterBackend;
}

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
    secureCookies: Boolean(options.webOrigin?.startsWith("https://")),
  };
}

/**
 * The cire API's Elysia app. Returned as `AnyElysia`: nothing reads its route
 * types, so `ReturnType<typeof createApp>` (in `worker-app.ts` and the tests)
 * carries none of them.
 *
 * @see wiki/cire/cire-development.md — where a route is mounted, and the type
 * limits on the chain.
 */
export function createApp(db: Db, options: AppOptions = {}): AnyElysia {
  const {
    webOrigin = "http://localhost:4321",
    organiserOrigin = DEFAULT_ORGANISER_ORIGIN,
    marketingOrigin,
    vendorPortalOrigin = DEFAULT_VENDOR_PORTAL_ORIGIN,
    allowedOrigins,
    claimLimiter = defaultClaimLimiter,
    claimSessionLimiter = defaultClaimSessionLimiter,
    accountLinkLimiter = defaultAccountLinkLimiter,
    exportLimiter = defaultExportLimiter,
    rsvpsReadLimiter = createRateLimiter({ maxRequests: 60, windowMs: 60_000 }),
    changePreviewLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
    changeApplyLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
    changeRevertLimiter = createRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
    giftExportLimiter = defaultGiftExportLimiter,
    archiveLimiter = defaultArchiveLimiter,
    inviteLimiter = defaultInviteLimiter,
    inviteFrames,
    previewLimiter = defaultPreviewLimiter,
    weddingCreateLimiter = defaultWeddingCreateLimiter,
    remintLimiter = defaultRemintLimiter,
    hostLimiter = defaultHostLimiter,
    weddingLifecycleLimiter = defaultWeddingLifecycleLimiter,
    accountRemovalLimiter = defaultAccountRemovalLimiter,
    organiserRsvpLimiter = defaultOrganiserRsvpLimiter,
    organiserRsvpReadLimiter = defaultOrganiserRsvpReadLimiter,
    rsvpDigestLimiter = defaultRsvpDigestLimiter,
    taskWriteLimiter = defaultTaskWriteLimiter,
    runSheetReadLimiter = defaultRunSheetReadLimiter,
    seatingPlanLimiter = defaultSeatingPlanLimiter,
    seatingLayoutLimiter = defaultSeatingLayoutLimiter,
    settingsWriteLimiter = createRateLimiter({ maxRequests: 60, windowMs: 60_000 }),
    rsvpQuestionLimiter = defaultRsvpQuestionLimiter,
    rsvpQuestionReadLimiter = defaultRsvpQuestionReadLimiter,
    handleSearchLimiter = defaultHandleSearchLimiter,
    cspReportLimiter = defaultCspReportLimiter,
    vendorPortalLimiter = defaultVendorPortalLimiter,
    directoryLimiter = defaultDirectoryLimiter,
    vendorWriteLimiter = defaultVendorWriteLimiter,
    vendorListingLimiter = defaultVendorListingLimiter,
    billingBinding,
    ai = NO_AI,
    support = NO_SUPPORT,
    supportLimiter = defaultSupportLimiter,
    supportOpenLimiter = defaultSupportOpenLimiter,
    supportTurnstileVerifier = null,
    supportBotCheck = "required",
    deployedTier = false,
    vendorBillingCheckoutEnabled = false,
    vendorBillingEnforced = false,
    vendorBillingInrEnabled = false,
    vendorBillingLimiter = defaultVendorBillingLimiter,
    r2,
    deletionRecords,
    deletionRecordBucket = null,
    deletionReplaySecret = null,
    deletionReplayLimiter = defaultDeletionReplayLimiter,
    aiProbe = { tier: undefined, secret: null },
    aiProbeLimiter = defaultAiProbeLimiter,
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
    derivedKeySecret = null,
    digestStopLimiter = defaultDigestStopLimiter,
    guestLinkSecret = null,
    vendorInviteSecret = null,
    guestCommsLinkLimiter = defaultGuestCommsLinkLimiter,
    apiOrigin,
    deployed = false,
    opsAlert = null,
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
    guestEmailLayer,
    orgMembership,
    profileOrgs,
    enquiryZapClient = null,
    enquiryEmailLayer: enquiryEmailLayerOption,
    enquiryLimiter = defaultEnquiryLimiter,
    enquiryReadLimiter = defaultEnquiryReadLimiter,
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
    stripeAccountCountry,
    registryStripeLimiter = defaultRegistryStripeLimiter,
    stripeConnectOAuth = null,
    stripeOAuthCallbackLimiter = defaultStripeOAuthCallbackLimiter,
    weddingUpgradesEnabled = false,
    upgradeLimiter = defaultUpgradeLimiter,
    upgradePollLimiter = defaultUpgradePollLimiter,
    fromPrimary,
    unlockCodeLimiter = defaultUnlockCodeLimiter,
    registryLinkPreviewOptions,
    realtimeHub,
    realtimeFallbackLimiter = defaultRealtimeFallbackLimiter,
    flags = createFeatureFlags({}),
  } = options;
  const corsOrigins = allowedOrigins ?? [webOrigin];
  const corsOriginSet = new Set(corsOrigins);
  const secureCookies = webOrigin.startsWith("https://");

  const connectWebhookSecret = stripeWebhookSecret?.trim() || null;
  const giftStripe = connectWebhookSecret ? stripe : null;
  const takesPayments = giftStripe !== null;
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

  const vendorDirectoryService =
    directoryServiceOption ?? createDirectoryService({ vendorPortalOrigin });
  const vendorEmailLayer = emailLayerOption ?? makeLogEmailLive().layer;
  const resolveOrgRole = orgMembership ?? (() => Promise.resolve(null));
  const vendorProfileOrgs = profileOrgs ?? (() => Promise.resolve([]));

  const osnAuthOptions = organiserAuthOptions(db, options);
  const osnIssuerUrl = osnAuthOptions.issuer;

  const billingClient = billingBinding ? createBillingClient(billingBinding, osnIssuerUrl) : null;

  const enquiryEmailLayer = enquiryEmailLayerOption ?? vendorEmailLayer;
  const enquirySendEmail = (msg: SendEmailInput): Effect.Effect<EmailOutcome> =>
    EmailService.pipe(
      Effect.flatMap((email) => email.send(msg)),
      Effect.as<EmailOutcome>("taken"),
      Effect.provide(enquiryEmailLayer),
      Effect.catch((error) =>
        Effect.logWarning("[enquiries] email send failed — swallowing", {
          template: msg.template,
          reason: error.reason,
        }).pipe(Effect.as(emailOutcomeOf(error))),
      ),
      Effect.catchDefect((cause) =>
        Effect.logWarning("[enquiries] email send defected — swallowing", {
          template: msg.template,
          reason: String(cause),
        }).pipe(Effect.as<EmailOutcome>("unknown")),
      ),
    );
  const cachedDisplays =
    resolveOsnProfileDisplays && cacheProfileDisplayResolver(resolveOsnProfileDisplays);
  const enquiryService = createEnquiryService({
    zap: enquiryZapClient,
    sendEmail: enquirySendEmail,
    vendorPortalOrigin,
    organiserOrigin,
    resolveDisplays: cachedDisplays,
    resolveSenders: resolveOsnProfileDisplays,
    gate: { billing: billingClient, enforced: vendorBillingEnforced },
    organiserEmail: organiserEmailLookup,
  });

  const linkKeys = guestLinkKeysFor(guestLinkSecret);
  const savedAddressMail = savedAddressMailFrom({
    linkKeys,
    apiOrigin,
    webOrigin,
    emailLayer: guestEmailLayer ?? vendorEmailLayer,
    restoreStop: { bucket: deletionRecordBucket ?? undefined, deployed },
    alert: opsAlert,
  });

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

  const accountLinking: AccountLinking = {
    flags,
    canLink: resolveOsnAccountId !== undefined,
    resolveAccountId: resolveOsnAccountId && cacheAccountResolver(resolveOsnAccountId),
    resolveAccountIdFresh: resolveOsnAccountId,
    avatarOrigins: originOf(osnIssuerUrl),
    resolveProfileDisplays: resolveOsnProfileDisplays,
    memberStepExcludedWeddings: options.memberStepExcludedWeddings,
  };

  const weddingSignals = createWeddingSignals(realtimeHub);

  const app = new Elysia()
    .headers({ "x-content-type-options": "nosniff" })
    .decorate("flags", flags)
    .use(
      cors({
        origin: (request) => {
          const origin = request.headers.get("origin");
          if (!origin) return false;
          return (
            corsOriginSet.has(origin) ||
            (origin === marketingOrigin && pathnameOf(request.url) === SUPPORT_OPEN_PATH)
          );
        },
        methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allowedHeaders: ["Content-Type", "Authorization"],
        exposeHeaders: [CHANGE_REVISION_HEADER, "Retry-After"],
        credentials: true,
      }),
    )
    .onError(({ error, set }) => {
      if (error instanceof NotFound) {
        set.status = 404;
        return { error: "Not found" };
      }
      const errorName = error instanceof Error ? error.name : typeof error;
      const errorTag =
        typeof error === "object" && error !== null && "_tag" in error
          ? String((error as { _tag: unknown })._tag)
          : undefined;
      const errorFields = {
        code: error instanceof HTTPError ? (error.code ?? "unknown") : "unknown",
        name: errorName,
      };
      runCireSync(
        Effect.logError(
          "unhandled request error",
          errorTag ? { ...errorFields, tag: errorTag } : errorFields,
        ),
      );
      set.status = 500;
      return { error: "Internal error" };
    })
    .use(
      createCspReportRoutes({
        limiter: cspReportLimiter,
        siteOrigins: { invites: webOrigin, host: organiserOrigin, vendor: vendorPortalOrigin },
      }),
    )
    .use(
      createInternalRevokeRoutes(db, {
        revokeSecret: internalRevokeSecret,
        limiter: internalRevokeLimiter,
      }),
    )
    .use(
      createInternalOperatorErasureRoutes(db, {
        secret: operatorErasureSecret,
        limiter: operatorErasureLimiter,
        bridge: accountRemovalBridge,
        organiserOrigin,
        marketingOrigin,
        deletionRecords,
        signals: weddingSignals,
        aiExpected: ai.expected,
        support,
      }),
    )
    .use(
      createInternalDeletionReplayRoutes(db, {
        secret: deletionReplaySecret,
        bucket: deletionRecordBucket,
        limiter: deletionReplayLimiter,
        aiExpected: ai.expected,
        supportExpected: support.expected,
      }),
    )
    .use(
      createInternalAiProbeRoutes({
        ...aiProbe,
        binding: ai.binding,
        limiter: aiProbeLimiter,
      }),
    )
    .use(
      createInternalAccountDeletionRoutes(db, {
        osnArc: { osnIssuer: osnIssuerUrl, kidSecret: osnArcKidSecret },
        organiserOrigin,
        marketingOrigin,
        ownerNotices,
        deletionRecords,
        ownerNoticeMarkers,
        aiExpected: ai.expected,
        support,
      }),
    )
    .use(
      createInternalAccountExportRoutes(db, {
        osnArc: { osnIssuer: osnIssuerUrl, kidSecret: osnArcKidSecret },
        organiserOrigin,
      }),
    )
    .use(
      createRsvpDigestStopRoutes(db, {
        key: derivedKeySecret ? digestStopKeyOnce(derivedKeySecret) : null,
        limiter: digestStopLimiter,
        deletionRecords,
      }),
    )
    .use(
      createGuestCommsLinkRoutes(db, {
        keys: linkKeys,
        limiter: guestCommsLinkLimiter,
        deletionRecords,
      }),
    )
    .use(createInviteResolveRoutes(db))
    .use(
      createSupportOpenRoutes(db, {
        origins: { guest: webOrigin, signed_out: marketingOrigin },
        support,
        botCheck: supportBotCheck,
        turnstileVerifier: supportTurnstileVerifier,
        limiters: { read: supportLimiter, send: supportOpenLimiter },
      }),
    )
    // WARNING: originGuard covers only the routes mounted after it.
    .use(originGuard(corsOrigins))
    .use(
      createAuthOidcRoutes(db, {
        oidc,
        secureCookies,
        loginFallbackUrl: `${organiserOrigin.replace(/\/+$/, "")}/login/`,
        portalOrigins: [new URL(organiserOrigin).origin, new URL(vendorPortalOrigin).origin],
        startLimiter: oidcStartLimiter,
        sessionLimiter: oidcSessionLimiter,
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
    .use(
      createClaimSessionRoutes(db, {
        webOrigin,
        limiter: claimSessionLimiter,
        accountLinking,
      }),
    )
    .use(createClaimSignoutRoutes(db, { webOrigin, limiter: claimSessionLimiter }))
    .use(
      createClaimMemberRoutes(db, {
        limiter: claimSessionLimiter,
        accountLinking,
        deletionRecords,
        savedAddressMail,
        secureCookies,
      }),
    )
    .use(createRsvpRoutes(db, { limiter: rsvpLimiter, accountLinking, secureCookies }))
    .use(createPlusOneRoutes(db, { limiter: plusOneLimiter, accountLinking, secureCookies }))
    .use(createRegistryGuestImageRoutes(db, { assets, images, takesPayments }))
    .use(createRegistryGuestListRoutes(db, { takesPayments, secureCookies }))
    .use(createRegistryGuestMineRoutes(db, secureCookies))
    .use(createRegistryGuestClaimRoutes(db, { limiter: registryGuestLimiter, secureCookies }))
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
    .use(
      createOrganiserExportRoutes(
        db,
        osnAuthOptions,
        exportLimiter,
        rsvpsReadLimiter,
        options.effectDb,
        resolveOsnProfileDisplays,
      ),
    )
    .use(
      createOrganiserGiftExportRoutes(
        db,
        osnAuthOptions,
        giftExportLimiter,
        exportLimiter,
        options.effectDb,
      ),
    )
    .use(
      createWeddingArchiveRoutes(db, osnAuthOptions, {
        archiveLimiter,
        exportLimiter,
        effectDb: options.effectDb,
        resolveDisplays: resolveOsnProfileDisplays,
        assets,
        sheets: r2,
      }),
    )
    .use(createOrganiserWeddingCreateRoute(db, osnAuthOptions, weddingCreateLimiter))
    .use(createOrganiserPreviewRoutes(db, osnAuthOptions, previewLimiter))
    .use(createOrganiserRemintRoutes(db, osnAuthOptions, remintLimiter, deletionRecords))
    .use(
      createOrganiserRegenerateCodeRoute(
        db,
        osnAuthOptions,
        createRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
        deletionRecords,
      ),
    )
    .use(createOrganiserHostsReadRoutes(db, osnAuthOptions, resolveOsnProfileDisplays))
    .use(
      createOrganiserHostsWriteRoutes(
        db,
        osnAuthOptions,
        hostLimiter,
        { ...ai, stop: { bucket: deletionRecordBucket ?? undefined, deployed: deployedTier } },
        resolveOsnProfileByHandle,
        osnBlockCheck,
        ownerNotices,
        weddingSignals,
      ),
    )
    .use(
      createOrganiserHandleSearchRoutes(
        osnAuthOptions,
        handleSearchLimiter,
        resolveOsnHandleSearch,
        resolveOsnConnectionSearch,
      ),
    )
    .use(
      createOrganiserChangeRoutes(
        db,
        r2,
        osnAuthOptions,
        {
          preview: changePreviewLimiter,
          apply: changeApplyLimiter,
          revert: changeRevertLimiter,
        },
        weddingSignals,
      ),
    )
    .use(createOrganiserSettingsRoutes(db, osnAuthOptions, settingsWriteLimiter, weddingSignals))
    .use(
      createOrganiserRsvpRoutes(
        db,
        osnAuthOptions,
        { read: organiserRsvpReadLimiter, write: organiserRsvpLimiter },
        rsvpBasisKeyFor(derivedKeySecret),
      ),
    )
    .use(createOrganiserRsvpChangeReadRoutes(db, osnAuthOptions))
    .use(
      createOrganiserRsvpChangeWriteRoutes(db, osnAuthOptions, rsvpDigestLimiter, deletionRecords),
    )
    .use(createOrganiserPlusOneRoutes(db, osnAuthOptions))
    .use(createTaskReadRoutes(db, osnAuthOptions))
    .use(createTaskWriteRoutes(db, osnAuthOptions, taskWriteLimiter, weddingSignals))
    .use(
      createRunSheetRoutes(
        db,
        osnAuthOptions,
        { read: runSheetReadLimiter, export: exportLimiter },
        cachedDisplays,
      ),
    )
    .use(createBudgetReadRoutes(db, osnAuthOptions))
    .use(createBudgetWriteRoutes(db, osnAuthOptions))
    .use(
      createRegistryReadRoutes(db, osnAuthOptions, {
        takesPayments,
        connectsExistingStripe: oauthDeps !== null,
      }),
    )
    .use(createRegistryWriteRoutes(db, osnAuthOptions, { takesPayments, assets }))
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
    .use(
      createRegistryStripeRetireRoutes(db, osnAuthOptions, {
        limiter: registryStripeLimiter,
        takesPayments,
        ownerNotices,
      }),
    )
    .use(oauthDeps ? createRegistryStripeOAuthRoutes(db, osnAuthOptions, oauthDeps) : new Elysia())
    .use(oauthDeps ? createStripeOAuthCallbackRoutes(db, osnAuthOptions, oauthDeps) : new Elysia())
    .use(
      createRegistryLinkPreviewRoutes(db, osnAuthOptions, {
        limiter: registryPreviewLimiter,
        linkPreviewOptions: registryLinkPreviewOptions,
      }),
    )
    .use(
      createRegistryLinkThumbRoutes(db, osnAuthOptions, {
        limiter: registryThumbLimiter,
        images,
        requireTransform: registryThumbRequireTransform,
        linkPreviewOptions: registryLinkPreviewOptions,
      }),
    )
    .use(
      createRegistryImageRoutes(db, osnAuthOptions, {
        limiter: registryImageLimiter,
        assets,
        imageOptions: registryLinkPreviewOptions,
      }),
    )
    .use(createRegistryImageServeRoutes(db, osnAuthOptions, { assets, images }))
    .use(createVendorReadRoutes(db, osnAuthOptions))
    .use(
      createVendorWriteRoutes(db, osnAuthOptions, {
        directoryService: vendorDirectoryService,
        emailLayer: vendorEmailLayer,
        limiter: vendorWriteLimiter,
        inviteLimiter: vendorListingLimiter,
        inviteTags: vendorInviteTagsFor(vendorInviteSecret),
        signals: weddingSignals,
      }),
    )
    .use(createVendorDirectoryReadRoutes(db, osnAuthOptions, directoryLimiter))
    .use(createVendorDirectoryWriteRoutes(db, osnAuthOptions, directoryLimiter))
    .use(
      createOrganiserEnquiriesRoutes(db, osnAuthOptions, {
        enquiryService,
        limiter: enquiryLimiter,
        readLimiter: enquiryReadLimiter,
        reachLimiter: enquiryReachLimiter,
        directoryService: vendorDirectoryService,
      }),
    )
    .use(createInvitePublicRoutes(db, assets, images, secureCookies))
    .use(createInviteOrganiserRoutes(db, assets, osnAuthOptions, inviteLimiter, inviteFrames))
    .use(createInviteFaqRoutes(db, osnAuthOptions, inviteLimiter))
    .use(
      createAccountLinkRoutes(
        db,
        accountLinkLimiter,
        accountLinking,
        secureCookies,
        deletionRecords,
      ),
    )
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
    .use(
      createVendorPortalRoutes(
        db,
        {
          directoryService: vendorDirectoryService,
          orgMembership: resolveOrgRole,
          profileOrgs: vendorProfileOrgs,
        },
        osnAuthOptions,
        vendorPortalLimiter,
      ),
    )
    .use(
      vendorBillingCheckoutEnabled && billingClient
        ? createVendorBillingRoutes(osnAuthOptions, {
            billing: billingClient,
            orgMembership: resolveOrgRole,
            vendorPortalOrigin,
            inrEnabled: vendorBillingInrEnabled,
            enforced: vendorBillingEnforced,
            limiter: vendorBillingLimiter,
          })
        : new Elysia(),
    )
    .use(
      createVendorEnquiriesRoutes(db, osnAuthOptions, {
        enquiryService,
        orgMembership: resolveOrgRole,
        profileOrgs: vendorProfileOrgs,
        limiter: enquiryLimiter,
        readLimiter: enquiryReadLimiter,
      }),
    )
    .use(
      createSupportRoutes(db, osnAuthOptions, {
        support,
        orgMembership: resolveOrgRole,
        limiter: supportLimiter,
        fromPrimary,
      }),
    )
    .use(createSeatingRoutes(db, osnAuthOptions, seatingPlanLimiter, seatingLayoutLimiter))
    .use(
      createRsvpQuestionRoutes(
        db,
        osnAuthOptions,
        { read: rsvpQuestionReadLimiter, write: rsvpQuestionLimiter },
        options.effectDb,
      ),
    )
    .use(createInviteImageServeRoutes(db, osnAuthOptions, { assets, images }))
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
    .use(
      createOrganiserAccountRoutes(db, osnAuthOptions, {
        limiter: accountRemovalLimiter,
        bridge: accountRemovalBridge,
        ownerNotices,
        signals: weddingSignals,
        organiserOrigin,
        secureCookies,
        deletionRecords,
        aiExpected: ai.expected,
        support,
      }),
    )
    .use(createUnlockCodeRoutes(db, osnAuthOptions, unlockCodeLimiter))
    .use(createOnboardingRoutes(db, osnAuthOptions))
    .use(createRealtimeFallbackRoutes({ limiter: realtimeFallbackLimiter }));
  const rootApp: AnyElysia = app;
  const withStripeWebhook: AnyElysia = connectWebhookSecret
    ? rootApp.use(createStripeWebhookRoutes(db, { webhookSecret: connectWebhookSecret }))
    : rootApp;
  const upgradeShop = billingBinding
    ? createBillingUpgradeShop(billingBinding, {
        notifyRefund: ownerNotices?.refundIssued,
        fromPrimary,
      })
    : null;
  return withStripeWebhook.use(
    upgradeShop
      ? createUpgradeRoutes(db, osnAuthOptions, {
          shop: upgradeShop,
          limiter: upgradeLimiter,
          pollLimiter: upgradePollLimiter,
          organiserOrigin,
          selling: weddingUpgradesEnabled,
        })
      : new Elysia(),
  );
}

import {
  missingDeletionRecordStore,
  r2DeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import { EmailService, makeResendEmailLive } from "@shared/email";
import { createFeatureFlags } from "@shared/feature-flags";
import { parseDeploymentEnvironment } from "@shared/observability/config";
import { installWorkersTracing } from "@shared/observability/tracing";
import { createWorkersRateLimiter } from "@shared/rate-limit";
import type { WorkersRateLimitBinding } from "@shared/rate-limit";
import type { TopicHub } from "@shared/realtime/hub";
import { createTurnstileVerifier } from "@shared/turnstile";
import { Effect, Layer } from "effect";

import { type AppOptions, createApp } from "./app";
import { createD1Db, DbService } from "./db";
import { createSessionRoutedClient, runInD1Session } from "./db/d1-session";
import { effectDbFor } from "./db/effect-handle";
import { parseWeddingIdList } from "./lib/account-linking";
import { claimReviewAlertTarget, sendClaimReviewAlert } from "./lib/claim-review-email";
import { HAND_BACK_CRON } from "./lib/crons";
import { setExecutionCtx } from "./lib/execution-ctx";
import { sendGiftSummaryEmails } from "./lib/gift-summary-email";
import { oidcConfigFromEnv } from "./lib/oidc";
import { organiserOriginFrom } from "./lib/organiser-origin";
import { createOwnerNotices } from "./lib/owner-notice-email";
import { ownerNoticeMarkersFor } from "./lib/owner-notice-markers";
import { sendReconcileAlert, type OperatorReconcileAlert } from "./lib/reconcile-alert-email";
import { registryOutboundLimiters } from "./lib/registry-limiters";
import { resendEmailConfig, workerEmailLayer } from "./lib/resend-email";
import { siteOriginOptions, webOriginProblem } from "./lib/web-origin";
import { runCire } from "./observability";
import { createRealtimeRoute, type RealtimeRoute } from "./routes/realtime";
import { assetReconcileService } from "./services/asset-reconcile";
import { type BillingBinding, createBillingClient, vendorBillingFlags } from "./services/billing";
import {
  claimReviewService,
  type ClaimReviewSweepOptions,
  type PendingClaimsSummary,
} from "./services/claim-review";
import { maintenanceSweeps } from "./services/maintenance-sweeps";
import { organiserSessionService } from "./services/organiser-session";
import {
  createAccountResolverFromEnv,
  createBlockCheckFromEnv,
  createConnectionSearchResolverFromEnv,
  createHandleResolverFromEnv,
  createHandleSearchResolverFromEnv,
  createOrganiserEmailLookupFromEnv,
  createRemovalBridgeFromEnv,
  createOrgMembershipResolverFromEnv,
  createProfileDisplayResolverFromEnv,
  createProfileOrgsResolverFromEnv,
} from "./services/osn-bridge";
import { reconcileDisabled } from "./services/r2-reconcile";
import { sweepRealtimeSubscribeBudget } from "./services/realtime";
import { retentionService, type GiftSummaryNotice } from "./services/retention";
import { rsvpChangeService } from "./services/rsvp-changes";
import { rsvpDigestService } from "./services/rsvp-digest";
import { sessionService } from "./services/session";
import { sheetReconcileService } from "./services/sheet-reconcile";
import { createStripeClientFromEnv } from "./services/stripe";
import { stripeConnectOAuthFromEnv } from "./services/stripe-connect-oauth";
import { createUpgradeCatalogue } from "./services/upgrade-catalogue";
import { createUpgradeService } from "./services/upgrades";
import { createZapChatClientFromEnv } from "./services/zap-bridge";

// Worker bindings + vars. Mirrors `wrangler.toml` ([[d1_databases]], [[r2_buckets]],
// [vars]); regenerate the full set with `bunx wrangler types` when bindings change.
// Hand-typed (rather than committing the generated worker-configuration.d.ts blob)
// to match the package's minimal-interface style — see `R2Bucket` in
// `services/r2-imports.ts`. Bindings are optional because a misconfigured
// deployment must fail at the edge with a 503, not a type lie.
export interface Env {
  // Deployment tier — `local` | `dev` | `staging` | `production`. Set as a
  // plain var in EVERY wrangler env block. Only `local` makes a local run;
  // absent, empty or any other value is a deployed tier, so every deployed-tier
  // check below applies (`isDeployedTier`). Read from the binding rather than
  // `process.env` because on workerd `process.env` is empty until first access
  // and unavailable at module scope; the binding is always correct.
  OSN_ENV?: string;
  DB?: D1Database;
  SHEETS?: R2Bucket;
  // R2 bucket for invite-builder images. Separate from SHEETS (different
  // lifecycle: binary, served publicly). Absent ⇒ image upload/serve fail at
  // use, text customisation still works.
  ASSETS?: R2Bucket;
  // The `cire-deletion-records` R2 bucket: each erasure request and withdrawal
  // cire accepts is recorded here before it is written, so a D1 restore cannot
  // lose it, beside the marks that an erased payout holder's co-owners were
  // told (lib/owner-notice-markers.ts). Absent ⇒ those routes answer 503, on
  // every tier.
  DELETION_RECORDS?: R2Bucket;
  // Keys the HMAC each owner-notice mark keeps per owner told
  // (lib/owner-notice-markers.ts). Required by the stacks on every deployed
  // tier; absent or under 32 characters ⇒ the payout-holder email goes to every
  // owner and no mark is read or written.
  CIRE_OWNER_NOTICE_MARK_SECRET?: string;
  // Cloudflare Workers Images binding — transforms the R2 originals into
  // responsive, modern-format variants on the public serve path. Absent (local
  // `wrangler dev` / miniflare / unit tests, or an account without the Images
  // product) ⇒ the serve route falls back to the raw R2 bytes, never 500s.
  IMAGES?: ImagesBinding;
  WEB_ORIGIN: string;
  OSN_JWKS_URL: string;
  OSN_AUDIENCE: string;
  // `OSN_ISSUER_URL` is both the expected `iss` on organiser access tokens
  // and the OIDC issuer origin — one value, two uses, and it must equal
  // osn-api's own `OSN_ISSUER_URL` byte for byte.
  // Organiser sign-in over OIDC. `OSN_ISSUER_URL` is the issuer origin
  // (`https://id.musubi.social`) and must equal the `iss` claim byte-for-byte;
  // `CIRE_API_ORIGIN` is this Worker's own public origin, used to build the
  // redirect URI registered with the issuer — also byte-for-byte, at both legs.
  // Both are plain vars. `CIRE_OIDC_CLIENT_SECRET` is a wrangler secret. Any of
  // these, or `OSN_JWKS_URL`, missing ⇒ `/api/auth/oidc/*` sends the browser to
  // the login page with `sign_in_unavailable` and nobody can sign in; the guest
  // invite site keeps working, so this is scoped to the routes that genuinely
  // cannot function, not the whole Worker.
  OSN_ISSUER_URL: string;
  CIRE_API_ORIGIN?: string;
  CIRE_OIDC_CLIENT_ID?: string;
  CIRE_OIDC_CLIENT_SECRET?: string;
  // Optional — present only where guest account-linking is enabled. Base URL of
  // osn-api plus cire-api's ARC signing key (a wrangler secret, ES256 JWK) and
  // its `kid` (matching the public key registered in osn-api's service_accounts
  // under serviceId `cire-api`). All three absent ⇒ linking POST answers 503.
  OSN_API_URL?: string;
  CIRE_API_ARC_PRIVATE_KEY?: string;
  CIRE_API_ARC_KEY_ID?: string;
  // Shared secret for the internal back-channel organiser-session revoke
  // endpoint (POST /internal/revoke-organiser-sessions). osn-api presents it as
  // `Authorization: Bearer` when an account signs out everywhere else or revokes
  // cire's connection, so the cire organiser session ends then instead of
  // waiting out its 7-day TTL. A wrangler secret (`wrangler secret put
  // CIRE_INTERNAL_REVOKE_SECRET`). Absent ⇒ the endpoint is disabled (503).
  CIRE_INTERNAL_REVOKE_SECRET?: string;
  // The bearer an operator presents to erase a payout account holder's Cire
  // data, all but the held seat (POST /internal/erase-cire-data). The operator
  // puts it for a run (`wrangler secret put CIRE_OPERATOR_ERASURE_SECRET`) and
  // deletes it after. Absent or shorter than 32 characters ⇒ the route
  // answers 503.
  CIRE_OPERATOR_ERASURE_SECRET?: string;
  // The secret osn-api keys one of its ARC kid MACs with for that alone (a
  // wrangler secret, the SAME value osn-api holds). Set ⇒ osn-api's account
  // deletion and export calls are refused before any key fetch unless their
  // kid carries a MAC under it. Set it here only after osn-api holds it:
  // until then osn-api's kids carry no such MAC. Absent ⇒ no kid is checked.
  OSN_ARC_KID_SECRET?: string;
  // Optional — base URL of zap-api for the vendor enquiry c2b chat bridge.
  // Absent (or combined with a missing ARC key) ⇒ vendor chat disabled (503).
  // The ARC signing key is shared with the osn-api bridge above; no new key
  // env vars are introduced.
  ZAP_API_URL?: string;
  // The billing Worker (`@musubi/billing-api`), over a service binding to its
  // `BillingService` entrypoint. Bound on the dev tier only; absent ⇒ the
  // vendor billing routes are not mounted, and an enforced enquiry gate finds
  // billing unavailable and opens a thread.
  BILLING?: BillingBinding;
  // Vendor billing flags, each on only when exactly "true". CHECKOUT_ENABLED
  // mounts the vendor billing routes (with the binding); ENFORCED routes each
  // enquiry by whether its vendor holds `vendor_pro`; INR_ENABLED lists INR
  // prices on those routes.
  VENDOR_BILLING_CHECKOUT_ENABLED?: string;
  VENDOR_BILLING_ENFORCED?: string;
  VENDOR_BILLING_INR_ENABLED?: string;
  // Native Workers Rate Limiting binding. When present, the claim limiter is
  // the global, atomic edge limiter. Absent ⇒ the per-isolate in-memory
  // fallback, allowed ONLY on a local run (`OSN_ENV` exactly `local`). On any
  // other tier, an absent or unknown `OSN_ENV` included, a missing binding is a
  // fail-closed 503 at the edge (see the guard in `fetch`), because a
  // per-isolate limiter is no real cross-request brute-force defence. Optional
  // here so the missing-binding case surfaces as that explicit 503, not a type
  // lie.
  CLAIM_RATE_LIMITER?: WorkersRateLimitBinding;
  // Native Workers Rate Limiting binding for the guest SESSION-RESTORE read
  // (`GET /api/claim/session`). Separate namespace from CLAIM_RATE_LIMITER on
  // purpose — that one is a 5/min credential-surface budget, this route runs on
  // every invite page load. Absent ⇒ the per-isolate in-memory fallback in
  // `createApp`. Unlike the claim binding this is NOT a fail-closed 503 in a
  // deployed tier: the route is authenticated (a valid `cire_session` is
  // required to reach the handler at all), so an unbound limiter degrades a
  // throttle rather than removing a brute-force defence.
  CLAIM_SESSION_RATE_LIMITER?: WorkersRateLimitBinding;
  // Native Workers Rate Limiting bindings for the organiser registry amplifier
  // routes — the link preview (fetches a URL the caller typed) and the image
  // copy (that fetch plus an R2 write). Absent in a deployed tier ⇒ those
  // routes answer 503 and log an error (lib/registry-limiters.ts); absent in
  // `local` ⇒ the per-isolate in-memory default in `createApp`.
  REGISTRY_PREVIEW_RATE_LIMITER?: WorkersRateLimitBinding;
  REGISTRY_IMAGE_RATE_LIMITER?: WorkersRateLimitBinding;
  // The link picker's thumbnails: one outbound fetch and one Images transform
  // per call, six per preview, so its own namespace sized at 60/min. Absent ⇒
  // as for the two above.
  REGISTRY_THUMB_RATE_LIMITER?: WorkersRateLimitBinding;
  // The guest registry write limiter — claiming and releasing a gift. Its own
  // namespace because guests are a different population from organisers: a
  // guest party working through a gift list must not spend the budget the
  // couple needs to edit it. Absent ⇒ the per-isolate in-memory default; the
  // route is session-authenticated, so an unbound limiter degrades a throttle.
  REGISTRY_GUEST_RATE_LIMITER?: WorkersRateLimitBinding;
  // Realtime push hub (`@shared/realtime`): one Durable Object per wedding
  // topic. Absent ⇒ `/realtime/*` answers 503 and host changes publish
  // nothing; tabs keep their own refetch triggers. In a deployed tier its
  // absence is logged once per isolate. Deleting this binding from a tier is
  // the off switch — see `wiki/cire/cire.md`.
  REALTIME_HUB?: DurableObjectNamespace<TopicHub>;
  // Turnstile bot-protection secret (KEY-OPTIONAL). When set, the guest claim +
  // RSVP endpoints require a valid Turnstile token (fail-closed); unset ⇒ those
  // gates are skipped. `wrangler secret put TURNSTILE_SECRET_KEY`.
  TURNSTILE_SECRET_KEY?: string;
  // Stripe Connect for gift contributions (KEY-OPTIONAL). `STRIPE_SECRET_KEY`
  // set ⇒ the organiser can connect a Stripe account from the portal; unset ⇒
  // those routes are not mounted at all, so a deployment with no Stripe account
  // has no payment surface rather than a broken one. `STRIPE_WEBHOOK_SECRET`
  // set ⇒ `/api/stripe/webhook` exists and verifies every delivery; unset or
  // blank ⇒ it does not exist, because nothing could be verified and an
  // endpoint that writes from unverified bodies is an unauthenticated write
  // API. Guests are offered money gifts only with BOTH, since without the
  // webhook a paid gift is never recorded; the key alone logs a warning when
  // the app is built. Both: `wrangler secret put …`, then a deploy.
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  // The platform's Stripe Connect OAuth client id (`ca_…`), from the Connect
  // settings' OAuth page (KEY-OPTIONAL). With it, the key and CIRE_API_ORIGIN,
  // an owner may connect a Stripe account they already have, and Stripe sends
  // the browser back to `${CIRE_API_ORIGIN}/api/organiser/stripe/oauth/callback`,
  // which must be registered there. Unset ⇒ neither route is mounted and the
  // portal offers no such choice. Set but not a `ca_` id ⇒ the same, and the
  // Worker logs "stripe connect oauth disabled: …" when it builds the app.
  // Not secret — it appears in every authorize URL — but kept with the other
  // Stripe values in the GitHub Environment, so `wrangler secret put`.
  STRIPE_CONNECT_CLIENT_ID?: string;
  // Signing secret for the PLATFORM webhook (upgrade purchases). A DIFFERENT
  // secret from STRIPE_WEBHOOK_SECRET: two Stripe endpoints, two secrets. That
  // one is Connect-scoped and hears about gifts on a couple's account; this one
  // hears about the platform's own charges. Absent ⇒ that route does not exist,
  // and nor do the upgrade routes: only this webhook grants a paid tier, so no
  // tier is sold without it, and the key with a Price id alone logs a warning
  // when the app is built.
  STRIPE_PLATFORM_WEBHOOK_SECRET?: string;
  // Stripe Price ids for the plan tiers (KEY-OPTIONAL, per Price). A tier with
  // no Price id here is not for sale in this deployment: it never appears in
  // the catalogue and the checkout route 404s for it. `CRIMSON_FROM_GOLD` is a
  // second Price on the Crimson product, charged to a wedding already on Gold;
  // unset, Crimson is not offered to a Gold wedding at all. NOT secrets — they
  // are `[vars]` in wrangler.toml, and named envs inherit none, so each
  // deployment declares its own. The AMOUNT lives at Stripe, never here.
  STRIPE_UPGRADE_PRICE_GOLD?: string;
  STRIPE_UPGRADE_PRICE_CRIMSON?: string;
  STRIPE_UPGRADE_PRICE_CRIMSON_FROM_GOLD?: string;
  // Two-letter country for a NEW connected account (`AU` unless set). Stripe
  // fixes an account's country at creation, so this is a per-deployment default
  // and not something a couple can change afterwards.
  STRIPE_ACCOUNT_COUNTRY?: string;
  // Resend API key for transactional email (vendor claim-invite emails). When
  // set, the vendor list-in-directory endpoint dispatches via Resend; absent ⇒
  // falls back to LogEmailLive (emails captured in-memory / logged). Fail-soft:
  // never throws on boot, just degrades gracefully.
  RESEND_API_KEY?: string;
  // Local emulation only: a loopback origin for a Resend emulator, so mail goes
  // there instead of to Resend. A deployed tier refuses it, and a refused value
  // turns mail off (logged) rather than failing the Worker. lib/resend-email.ts.
  RESEND_API_URL?: string;
  // Where the daily "vendor claims are waiting" reminder goes. A secret, not a
  // var: the repo is public and the address is a person's. Unset, or with no
  // RESEND_API_KEY, no reminder is sent and the cron's log line is the only
  // signal.
  CIRE_OPS_EMAIL?: string;
  // GrowthBook feature flags (KEY-OPTIONAL). GROWTHBOOK_CLIENT_KEY unset ⇒ the
  // provider serves every flag's coded default with zero network (state before
  // a GrowthBook account exists); set it (via `[vars]` or
  // `wrangler secret put GROWTHBOOK_CLIENT_KEY`) to activate live evaluation.
  // GROWTHBOOK_API_HOST defaults to https://cdn.growthbook.io. KV_GB_PAYLOAD is
  // an OPTIONAL cross-isolate cache for the SDK payload — absent ⇒ each isolate
  // keeps its own in-memory cache (still correct, just not shared).
  GROWTHBOOK_CLIENT_KEY?: string;
  GROWTHBOOK_API_HOST?: string;
  KV_GB_PAYLOAD?: KVNamespace;
  // Comma-separated wedding ids whose households get the household member step
  // only while `cire.account-linking` is on for them. A SECRET, never a
  // committed var: a wedding id belongs to the couple, not to this public repo.
  // Unset or empty ⇒ every guest household gets the step. Read once per isolate,
  // when the app is built. Typed `unknown` and parsed by `parseWeddingIdList`.
  CIRE_MEMBER_STEP_EXCLUDED_WEDDING_IDS?: unknown;
  // Stop flag for the two R2 orphan reconcilers in `scheduled`, declared
  // "false" in every wrangler.toml tier. Anything but absent, `false` or the
  // text "false" leaves both off and logs a warning each run; the other cron
  // jobs still run. Typed `unknown` because wrangler passes a TOML or dashboard
  // value through with its own type. Parsed by `reconcileDisabled`.
  CIRE_R2_RECONCILE_DISABLED?: unknown;
}

// The Elysia app graph (root + cors + route factories + auth plugins) is
// much heavier to compose than the old Hono app, and `aot: false` means none of
// it is amortised by compilation — so build once per isolate instead of per
// request. `env` bindings are stable within an isolate; the guard on the D1
// binding identity rebuilds defensively if that ever changes. The ARC account
// resolver (which imports the signing key) is built alongside it, once.
let cached:
  | { app: ReturnType<typeof createApp>; realtime: RealtimeRoute; dbBinding: D1Database }
  | undefined;

// Built here, before the app exists, so it sets the `nosniff` the app adds to
// everything else.
const misconfigured = (detail: string) =>
  new Response(JSON.stringify({ error: `Worker misconfigured: ${detail}` }), {
    status: 503,
    headers: { "Content-Type": "application/json", "X-Content-Type-Options": "nosniff" },
  });

// Whether every deployed-tier check applies: the claim limiter binding, the
// https-only WEB_ORIGIN, the refusal of a local Resend emulator, and the rest
// below. Only an explicit `OSN_ENV="local"` is a local run — the value the
// top-level `[vars]` in wrangler.toml gives `wrangler dev`. An absent or empty
// value, or one that names no tier, is deployed, so a Worker that loses or
// mistypes its tier keeps every check. It cannot throw, so `scheduled` can call
// it ahead of its sweeps.
//
// The value comes from the request-scoped `env` binding, NOT `process.env`.
// workerd only populates `process.env` from wrangler `[vars]`/secrets on first
// access under `nodejs_compat_populate_process_env`, and never during module
// evaluation, so a read there could find it empty: `wrangler dev` would then
// read as deployed and refuse its own `http://localhost` origin. The binding
// has no such timing hazard.
const isDeployedTier = (env: Env): boolean => env.OSN_ENV !== "local";

// An `OSN_ENV` that `parseDeploymentEnvironment` cannot name: absent, empty or
// unknown. `isDeployedTier` treats it as deployed, but the logger and the
// operator alerts need a tier's name and read it as `local`, so on such a
// Worker the logs are in the local format and no operator alert is sent. The
// Worker says so once per isolate and once per cron run.
const isUnnamedTier = (env: Env): boolean =>
  env.OSN_ENV !== "local" && parseDeploymentEnvironment(env.OSN_ENV) === "local";

const logUnnamedTier = () =>
  runCire(
    Effect.logError("OSN_ENV is absent or names no tier: serving as a deployed tier", {
      detail:
        "set OSN_ENV to local, dev, staging or production; until then logs use the local format and no operator alert is sent",
    }),
  );

const handler: ExportedHandler<Env> = {
  async fetch(request, env, ctx) {
    // Mirror this invocation's Effect spans into its Cloudflare trace. First,
    // before anything can open a span.
    installWorkersTracing(ctx.tracing);

    // Fail closed at the edge if any required binding/var is missing, rather
    // than letting createApp fall back to its localhost dev defaults for the
    // OSN issuer/audience in a misconfigured production deployment.
    const missing = [
      !env.DB && "DB",
      !env.WEB_ORIGIN && "WEB_ORIGIN",
      !env.OSN_JWKS_URL && "OSN_JWKS_URL",
      // Required, not optional-with-a-default. The default is the localhost
      // issuer, so an unset value in a deployed tier would expect
      // `http://localhost:4000` and reject every real token — a total outage
      // whose cause is invisible in the 401. Failing at startup names it.
      !env.OSN_ISSUER_URL && "OSN_ISSUER_URL",
      !env.OSN_AUDIENCE && "OSN_AUDIENCE",
    ].filter(Boolean);
    if (missing.length > 0 || !env.DB) {
      return misconfigured(`missing ${missing.join(", ")}`);
    }

    // A bad WEB_ORIGIN entry would widen the CORS allowlist, the CSRF origin
    // guard and the session cookie's `Secure` flag at once, so refuse to serve
    // instead. The rule lives in lib/web-origin.ts.
    const originProblem = webOriginProblem(env.WEB_ORIGIN, () => isDeployedTier(env));
    if (originProblem) {
      return misconfigured(originProblem);
    }
    const origins = env.WEB_ORIGIN.split(",")
      .map((o) => o.trim())
      .filter(Boolean);

    // Fail closed: unless this is a local run, the native Workers rate-limit
    // binding is MANDATORY. createApp otherwise falls back to a per-isolate
    // in-memory limiter, so the pre-auth claim-code brute-force guard (small
    // keyspace) would reset per cold isolate — no cross-request throttle on the
    // guest claim endpoint. Named wrangler envs do NOT inherit the top-level
    // `[[unsafe.bindings]]`, and a deploy can drop a binding, so the Worker
    // answers 503 instead. Like the other pre-cache boot checks above, it runs
    // on every request, not only the first app build. Only an explicit
    // `OSN_ENV="local"` keeps the in-memory fallback (`isDeployedTier`); every
    // deployed Worker declares the binding, so this trips only on a
    // misconfiguration.
    if (!env.CLAIM_RATE_LIMITER && isDeployedTier(env)) {
      await runCire(
        Effect.logError("CLAIM_RATE_LIMITER binding missing in a deployed tier", {
          detail:
            "refusing to serve with the per-isolate in-memory claim limiter as the only brute-force defence",
        }),
      );
      return misconfigured("missing CLAIM_RATE_LIMITER binding");
    }

    if (!cached || cached.dbBinding !== env.DB) {
      if (isUnnamedTier(env)) await logUnnamedTier();
      // Built over the session-routing shim, not the binding itself: the handle
      // is baked into the cached app graph, so it must be stable for the life of
      // the isolate, while the D1 session it queries through has to be per
      // request. The shim is the seam between the two — see db/d1-session.ts.
      const db = createD1Db(createSessionRoutedClient(env.DB, "fetch"));
      // Any authenticated OSN user is a first-class organiser: they sign in,
      // see their own weddings (an empty list for a new account — never a 503),
      // and create new ones via POST /api/organiser/weddings. There is no
      // pre-seeded owner and no global boot gate — per-wedding access is scoped
      // entirely by weddingOwner()/weddingMember() on the /:weddingId routes.
      // Built once per isolate with the app. Returns null (⇒ linking disabled,
      // POST answers 503) when the ARC config is absent.
      const resolveOsnAccountId =
        (await createAccountResolverFromEnv({
          osnApiUrl: env.OSN_API_URL,
          arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
          arcKeyId: env.CIRE_API_ARC_KEY_ID,
        })) ?? undefined;
      // Sibling ARC resolver for add-co-host-by-handle, same key + graph:read
      // scope. Null (⇒ add-host POST answers 503) when the ARC config is absent.
      const resolveOsnProfileByHandle =
        (await createHandleResolverFromEnv({
          osnApiUrl: env.OSN_API_URL,
          arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
          arcKeyId: env.CIRE_API_ARC_KEY_ID,
        })) ?? undefined;
      // The add-host POST's block check (osn-api `either-blocked`), same key +
      // graph:read scope. Null (⇒ add-host POST answers 503) when the ARC
      // config is absent, so no one is seated unchecked.
      const osnBlockCheck =
        (await createBlockCheckFromEnv({
          osnApiUrl: env.OSN_API_URL,
          arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
          arcKeyId: env.CIRE_API_ARC_KEY_ID,
        })) ?? undefined;
      // Sibling ARC resolver for host-list display (profileId → handle), same
      // key + graph:read scope. Null (⇒ host list shows profile ids as the
      // fallback) when the ARC config is absent — fail-soft, never a 503.
      const resolveOsnProfileDisplays =
        (await createProfileDisplayResolverFromEnv({
          osnApiUrl: env.OSN_API_URL,
          osnIssuerUrl: env.OSN_ISSUER_URL,
          arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
          arcKeyId: env.CIRE_API_ARC_KEY_ID,
        })) ?? undefined;
      // Sibling ARC resolver for add-co-host autocomplete (handle prefix search),
      // same key + graph:read scope. Null (⇒ handle-search route returns an empty
      // list, autocomplete disabled) when the ARC config is absent — fail-soft,
      // never a 503/500; the manual add path is unaffected.
      const resolveOsnHandleSearch =
        (await createHandleSearchResolverFromEnv({
          osnApiUrl: env.OSN_API_URL,
          arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
          arcKeyId: env.CIRE_API_ARC_KEY_ID,
        })) ?? undefined;
      // Sibling ARC resolver for the graph-aware half of that autocomplete: the
      // organiser's OWN OSN connections, which rank above the global handle
      // search and are the only source that answers the portal's on-focus
      // (empty-query) fetch. Same key + graph:read scope. Null (⇒ the route
      // falls back to the global search alone) when the ARC config is absent —
      // fail-soft, never a 503/500.
      const resolveOsnConnectionSearch =
        (await createConnectionSearchResolverFromEnv({
          osnApiUrl: env.OSN_API_URL,
          arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
          arcKeyId: env.CIRE_API_ARC_KEY_ID,
        })) ?? undefined;
      // Org-membership resolver for the vendor portal org-gate (org:read scope,
      // ARC-authenticated). Returns the fail-soft null-resolver when the ARC
      // config is absent — all org-gated vendor routes answer 403 (not a member)
      // rather than 503, consistent with the "no ARC key = access denied" model.
      const orgMembership = await createOrgMembershipResolverFromEnv({
        osnApiUrl: env.OSN_API_URL,
        arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
        arcKeyId: env.CIRE_API_ARC_KEY_ID,
      });
      // Profile→orgs resolver: scopes the vendor enquiry LIST query to the
      // caller's own tenants (org:read scope, ARC). Fail-soft (no orgs) when the
      // ARC config is absent — the list is then empty (fail-closed), never an
      // unscoped cross-tenant scan.
      const profileOrgs = await createProfileOrgsResolverFromEnv({
        osnApiUrl: env.OSN_API_URL,
        arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
        arcKeyId: env.CIRE_API_ARC_KEY_ID,
      });
      // Email layer for vendor claim-invite emails. Uses Resend when the API key
      // is present; without it, or when a RESEND_API_URL override is refused,
      // the Worker still boots, on a transport that sends nothing
      // (`workerEmailLayer`).
      const resend = resendEmailConfig(env, isDeployedTier(env));
      if (resend.problem) {
        await runCire(
          Effect.logError("email disabled: Resend misconfigured", { detail: resend.problem }),
        );
      }
      const emailLayer = workerEmailLayer(resend.config, isDeployedTier(env));
      // Vendor-enquiry c2b chat bridge (Vendors S4). Reuses cire-api's existing
      // ARC key (same signing key, new audience `zap-api` + scope `chat:c2b`).
      // Null (⇒ enquiry open/reply answer 503) when ZAP_API_URL or the ARC
      // config is absent, or the JWK is corrupt — fail-soft, never crashes boot.
      const enquiryZapClient = await createZapChatClientFromEnv({
        zapApiUrl: env.ZAP_API_URL,
        arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
        arcKeyId: env.CIRE_API_ARC_KEY_ID,
      });
      // Prefer the native Workers rate-limit binding (global +
      // atomic) for every pre-auth / amplifier surface — claim (brute-force),
      // account-link (ARC-sign + S2S amplifier, membership oracle), invite
      // (R2 write amplifier). One binding ⇒ one shared global budget, which is
      // an acceptable (stricter) cap; absent the binding, each falls back to
      // createApp's per-surface in-memory default.
      const edgeLimiter = env.CLAIM_RATE_LIMITER
        ? createWorkersRateLimiter(env.CLAIM_RATE_LIMITER)
        : undefined;
      const sessionEdgeLimiter = env.CLAIM_SESSION_RATE_LIMITER
        ? createWorkersRateLimiter(env.CLAIM_SESSION_RATE_LIMITER)
        : undefined;
      // The registry link-preview and image-copy surfaces are amplifiers too:
      // each request makes us fetch a URL the caller chose and, on the image
      // leg, write to R2. createApp's in-memory default counts per ISOLATE, so
      // the "10 a minute" the design argues for is really 10 a minute per
      // isolate — a bound the caller can widen by spreading requests. These get
      // the native binding for the same reason claim does.
      // A deployed tier without one of these bindings refuses that route with
      // 503 rather than count per isolate (lib/registry-limiters.ts).
      const registryLimiters = registryOutboundLimiters(env, isDeployedTier(env));
      // The guest claim/release writes. Own namespace, not the two above: those
      // budgets belong to the couple building the list, this one to every guest
      // of every wedding, and a guest party working through the list must not
      // spend the budget the couple needs to edit it.
      const registryGuestEdgeLimiter = env.REGISTRY_GUEST_RATE_LIMITER
        ? createWorkersRateLimiter(env.REGISTRY_GUEST_RATE_LIMITER)
        : undefined;
      // Turnstile bot protection (KEY-OPTIONAL). Unset secret ⇒ null ⇒ the
      // claim + rsvp gates are skipped. The secret is read here and never
      // logged or placed anywhere but Cloudflare's siteverify endpoint.
      const turnstileVerifier = createTurnstileVerifier(env.TURNSTILE_SECRET_KEY);
      // `null` without a key, exactly like the Turnstile verifier above: the
      // absence of configuration is a state this product supports, not a fault.
      const stripe = createStripeClientFromEnv(env);
      // Connecting an account the couple already have (KEY-OPTIONAL): the
      // platform key, the OAuth client id and this Worker's own origin, which
      // the registered redirect URI is built on. A mistyped id is said once.
      const oauth = stripeConnectOAuthFromEnv(env);
      if (oauth.gap === "malformed_client_id") {
        await runCire(
          Effect.logWarning(
            "stripe connect oauth disabled: STRIPE_CONNECT_CLIENT_ID is not a ca_ id",
            { detail: "set the client id from Stripe's Connect OAuth settings and redeploy" },
          ),
        );
      }
      // GrowthBook feature flags (KEY-OPTIONAL). Unset client key ⇒ an inert
      // provider that serves registry defaults with no network. Built once per
      // isolate alongside the app so its payload cache is isolate-lived. No
      // per-request `ctx` is passed: KV cache writes are best-effort (the
      // in-isolate memo is the primary cache; KV just shares it across isolates).
      const flags = createFeatureFlags({
        clientKey: env.GROWTHBOOK_CLIENT_KEY,
        apiHost: env.GROWTHBOOK_API_HOST,
        kv: env.KV_GB_PAYLOAD,
      });
      // Weddings kept off the member step unless linking is on for them. A
      // list with any entry is logged once per isolate as counts, never the
      // ids, so the owner can see in Workers Logs that a deploy picked it up
      // and that every entry has a wedding id's shape.
      const memberStepExclusion = parseWeddingIdList(env.CIRE_MEMBER_STEP_EXCLUDED_WEDDING_IDS);
      if (memberStepExclusion.weddings.size > 0 || memberStepExclusion.malformed > 0) {
        const counts = {
          listed: memberStepExclusion.weddings.size,
          malformed: memberStepExclusion.malformed,
        };
        await runCire(
          memberStepExclusion.malformed > 0
            ? Effect.logWarning("member step exclusion has malformed entries", counts)
            : Effect.logInfo("member step exclusion loaded", counts),
        );
      }
      // OIDC relying-party config for organiser sign-in: all five values or
      // `null`, which sends the sign-in routes' browser back to the login page
      // with `sign_in_unavailable` (`lib/oidc.ts`). Loud in a deployed tier,
      // silent locally where `bun run dev:cire` runs without an issuer.
      const oidc = oidcConfigFromEnv(env, origins);
      if (!oidc && isDeployedTier(env)) {
        await runCire(
          Effect.logError("OIDC client config incomplete — organiser sign-in disabled", {
            detail:
              "set OSN_ISSUER_URL, OSN_JWKS_URL, CIRE_API_ORIGIN, CIRE_OIDC_CLIENT_ID and the CIRE_OIDC_CLIENT_SECRET secret",
          }),
        );
      }
      const billingFlags = vendorBillingFlags(env);
      const appOptions: AppOptions = {
        // The CSV exports run on the Effect handle over the same binding.
        effectDb: effectDbFor(env.DB, "fetch"),
        allowedOrigins: origins,
        claimLimiter: edgeLimiter,
        accountLinkLimiter: edgeLimiter,
        inviteLimiter: edgeLimiter,
        r2: env.SHEETS,
        assets: env.ASSETS,
        images: env.IMAGES,
        // No bucket bound ⇒ a store that refuses every write: an erasure is
        // refused rather than accepted unrecorded.
        deletionRecords: env.DELETION_RECORDS
          ? r2DeletionRecordStore(env.DELETION_RECORDS)
          : missingDeletionRecordStore(),
        // The same bucket keeps, per wedding, a mark of each co-owner told that
        // an erased account held the payout account, so a D1 restore cannot
        // tell any of them twice.
        ownerNoticeMarkers: ownerNoticeMarkersFor(
          env.DELETION_RECORDS,
          env.CIRE_OWNER_NOTICE_MARK_SECRET,
        ),
        // A deployed tier never serves a shop's bytes un-encoded: with no
        // Images binding the thumbnail route answers 503 instead.
        registryThumbRequireTransform: isDeployedTier(env),
        osnJwksUrl: env.OSN_JWKS_URL,
        osnIssuerUrl: env.OSN_ISSUER_URL,
        osnAudience: env.OSN_AUDIENCE,
        oidc,
        // Back-channel revoke endpoint: enabled only when the shared secret is
        // set, at least 32 characters (else it answers 503). The in-memory
        // default limiter in createApp counts only refused callers, so osn-api,
        // holding the secret, is never limited.
        internalRevokeSecret: env.CIRE_INTERNAL_REVOKE_SECRET ?? null,
        // The operator's erasure route: on only while a run has put its secret.
        operatorErasureSecret: env.CIRE_OPERATOR_ERASURE_SECRET ?? null,
        // osn-api's ARC kids are checked under this before any key fetch.
        osnArcKidSecret: env.OSN_ARC_KID_SECRET,
        // The digest's stop links are signed with a key derived from the OIDC
        // client secret; the cron below signs them from the same value.
        digestStopSecret: env.CIRE_OIDC_CLIENT_SECRET ?? null,
        resolveOsnAccountId,
        memberStepExcludedWeddings: memberStepExclusion.weddings,
        resolveOsnProfileByHandle,
        osnBlockCheck,
        resolveOsnProfileDisplays,
        // Owner notices need both a way to find the owners' addresses and a
        // real transport; without Resend they would only reach the log
        // stand-in, so none are sent.
        organiserEmailLookup: resend.config
          ? ((await createOrganiserEmailLookupFromEnv({
              osnApiUrl: env.OSN_API_URL,
              arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
              arcKeyId: env.CIRE_API_ARC_KEY_ID,
            })) ?? undefined)
          : undefined,
        // A host's removal of their Cire data: absent the ARC key, its routes
        // answer 503.
        accountRemovalBridge:
          (await createRemovalBridgeFromEnv({
            osnApiUrl: env.OSN_API_URL,
            arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
            arcKeyId: env.CIRE_API_ARC_KEY_ID,
          })) ?? undefined,
        resolveOsnHandleSearch,
        resolveOsnConnectionSearch,
        turnstileVerifier,
        stripe,
        stripeConnectOAuth: oauth.oauth,
        stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET ?? null,
        stripePlatformWebhookSecret: env.STRIPE_PLATFORM_WEBHOOK_SECRET ?? null,
        // Two dashboard endpoints, two secrets: a deployed tier refuses one
        // value in both. A local `wrangler dev` with one `stripe listen` does not.
        requireDistinctStripeSecrets: isDeployedTier(env),
        upgradePrices: {
          gold: env.STRIPE_UPGRADE_PRICE_GOLD,
          crimson: env.STRIPE_UPGRADE_PRICE_CRIMSON,
          crimsonFromGold: env.STRIPE_UPGRADE_PRICE_CRIMSON_FROM_GOLD,
        },
        stripeAccountCountry: env.STRIPE_ACCOUNT_COUNTRY,
        flags,
        orgMembership,
        profileOrgs,
        emailLayer,
        // Vendor-enquiry deps (Vendors S4). The zap client degrades to 503 for
        // open/reply when null; the enquiry email layer reuses the shared
        // transport (Resend in deployed tiers, LogEmailLive locally). The
        // per-user write limiter (spam control §96) uses createApp's default
        // (20/min); index.ts passes only the client + email layer.
        enquiryZapClient,
        enquiryEmailLayer: emailLayer,
        billingBinding: env.BILLING,
        vendorBillingCheckoutEnabled: billingFlags.checkoutEnabled,
        vendorBillingEnforced: billingFlags.enforced,
        vendorBillingInrEnabled: billingFlags.inrEnabled,
      };
      // WEB_ORIGIN is a comma-list: [guest invite, organiser host, vendor
      // portal]. Enquiry thread links live on the organiser origin; vendor
      // claim links on the vendor portal; the CSP collector labels a report's
      // site from all three. Fall back to createApp's prod defaults if a tier
      // only configures the guest origin.
      Object.assign(appOptions, siteOriginOptions(origins));
      // Its own edge limiter, NOT `edgeLimiter` — that one is bound to
      // CLAIM_RATE_LIMITER (5/min), the exact budget this route was split
      // away from. Absent binding ⇒ createApp's in-memory 60/min default.
      if (sessionEdgeLimiter) appOptions.claimSessionLimiter = sessionEdgeLimiter;
      Object.assign(appOptions, registryLimiters);
      if (registryGuestEdgeLimiter) appOptions.registryGuestLimiter = registryGuestEdgeLimiter;
      // Realtime push rides the same options as the app, so its subscribe
      // route authenticates exactly as the organiser routes do. No hub bound ⇒
      // push is off: the route answers 503, host changes publish nothing, and
      // tabs keep their own refetch triggers — loud in a deployed tier.
      if (env.REALTIME_HUB) appOptions.realtimeHub = env.REALTIME_HUB;
      if (!env.REALTIME_HUB && isDeployedTier(env)) {
        await runCire(
          Effect.logError("REALTIME_HUB binding missing in a deployed tier", {
            detail:
              "push is off: /realtime answers 503 and host changes reach open tabs on their next refetch",
          }),
        );
      }
      cached = {
        dbBinding: env.DB,
        app: createApp(db, appOptions),
        realtime: createRealtimeRoute(db, appOptions),
      };
    }

    // Bridge the Workers execution context to the in-flight request so route
    // handlers can reach `ctx.waitUntil` (Elysia's `fetch` doesn't forward it).
    // The public image serve route uses it to populate the Cache API in the
    // background after a transform. Keyed by this exact Request instance, which
    // Elysia passes straight through to the handler.
    setExecutionCtx(request, ctx);
    // One D1 session per request, so replicas can serve every query after the
    // first (see db/d1-session.ts). Wraps the whole dispatch, which is what puts
    // the session on the async context every handler inherits.
    // Bound out of the mutable module-level cache before the closure, so the
    // narrowing above survives into it.
    const { app, realtime } = cached;
    // `/realtime/*` is answered before Elysia and inside the same D1 session:
    // the hub's 101 must reach the runtime as the very object the hub returned,
    // and Elysia rebuilds any Response once a plugin has set a header.
    const response = await runInD1Session(env.DB, () => realtime(request) ?? app.fetch(request));

    return response;
  },

  // Cron-triggered maintenance and mail. Two triggers in wrangler.toml's
  // `[triggers] crons`, told apart by `event.cron`, which Cloudflare hands over
  // exactly as configured (lib/crons.ts):
  //
  //  - HAND_BACK_CRON, daily 04:30 UTC: the hand-back of retired Standard
  //    Stripe accounts past their 120 days, alone, at most HAND_BACKS_PER_RUN
  //    a run (services/maintenance-sweeps.ts), wherever Stripe OAuth is set
  //    up. Alone so its Stripe calls and queries never share the daily run's
  //    invocation limits.
  //  - Any other expression, the daily 04:00 UTC run. Thirteen independent
  //    jobs share it (one fewer when the digest has no transport, and one
  //    fewer with no Stripe key):
  //
  //  1. Expired-session sweep — guest logins leave session rows that are never
  //     deleted on the read path, so the table grows unbounded without this. The
  //     sweep deletes rows whose 30-day window has lapsed; `expiresAt` already
  //     encodes when a row becomes dead.
  //  2. Expired organiser sessions — same growth problem, and each dead row
  //     holds a login-time snapshot of an OSN profile, so it is a retention
  //     question too.
  //  3. Guest-data retention sweep — enforces the published privacy promise
  //     (cire/ui guest-privacy-notice.astro): guest PII (guests/families/rsvps incl. dietary
  //     + consent, plus imports bookkeeping) is deleted 1 year after a wedding's
  //     final event, or 3 years after its creation when the sweep cannot read
  //     an event's date or the wedding has no events. Reaps the `cire-sheets`
  //     CSVs it orphans (env.SHEETS).
  //  4. `cire-assets` orphan reconciliation — best-effort deletes invite-image
  //     objects under `assets/` referenced by NO live DB row and older than a
  //     7-day grace window. Heavily guarded: aborts and deletes NOTHING if the
  //     referenced-key read fails or comes back empty against a non-empty
  //     bucket, and caps deletions per run. Lists at most 1,000 objects a run,
  //     resuming where the last run stopped. See services/r2-reconcile.ts.
  //  5. Expired vendor-claim tokens + 6. abandoned `preview` change rows (with
  //     their uploaded-sheet CSVs) — see services/maintenance-sweeps.ts.
  //  7. Vendor claims held for an operator: hand-off of confirmed listings'
  //     buffered enquiries, and a daily count of those still waiting, emailed
  //     to CIRE_OPS_EMAIL when that and Resend are configured —
  //     services/claim-review.ts.
  //  8. RSVP change-log rows past their 90-day window — services/rsvp-changes.ts.
  //  9. The daily RSVP digest email to each wedding's owner and editors, sent
  //     only when osn-api can be asked for addresses and Resend is configured
  //     — services/rsvp-digest.ts.
  // 10. The purge of soft-deleted weddings past their restore window, a few a
  //     run, with the R2 objects their rows name, handing back to Stripe any
  //     Standard account no other wedding uses — services/maintenance-sweeps.ts.
  // 11. `cire-sheets` orphan reconciliation — the same guarded walk as 4 over
  //     `imports/`, against the four key columns of `imports`, listing at most
  //     1,000 objects a run and resuming where the last run stopped. See
  //     services/sheet-reconcile.ts.
  // 12. Realtime subscribe budget rows of earlier UTC days —
  //     services/realtime.ts.
  // 13. Upgrade payments a webhook could not finish: a refund Stripe refused,
  //     and a paid session whose delivery never landed, at most
  //     RECONCILE_PER_RUN a run — `reconcile` in services/upgrades.ts. Runs
  //     wherever there is a Stripe key.
  //
  // `CIRE_R2_RECONCILE_DISABLED` leaves out 4 and 11 and nothing else.
  //
  // Each is its own `waitUntil` + `catchAll`, so a failure in one never aborts
  // the other and the isolate stays alive until each delete settles. All
  // thirteen share this one invocation's Workers limits (CPU, subrequests, D1
  // queries).
  async scheduled(event, env, ctx) {
    installWorkersTracing(ctx.tracing);
    if (!env.DB) return;
    // Same session routing as `fetch`, for the same reason. The sweeps are
    // write-heavy, so this buys little today — but it keeps one path through
    // the D1 client rather than two, and the reads each sweep does to find its
    // work can be served by a replica once the first query has run.
    const db = createD1Db(createSessionRoutedClient(env.DB, "scheduled"));
    const dbLayer = Layer.succeed(DbService, db);

    // One session PER SWEEP, not one shared by all of them. `waitUntil` only
    // registers a promise — what decides which session a query rides is where
    // the promise was created — so each sweep gets its own `runInD1Session`
    // wrapping its own `runCire`. Every sweep runs on `runCire`, as routes do,
    // so its spans join the cron's Cloudflare trace and its log lines take the
    // redacting logger. Sharing one session would couple
    // unrelated, delete-heavy sweeps to a single bookmark that each of them
    // keeps advancing, so every read would be forwarded to the primary anyway.
    //
    // The sweeps to keep in mind here are the two R2 reconciliations at the
    // bottom: they delete R2 objects no DB row references, so unlike the others
    // a stale read there would destroy live data rather than merely skip a row.
    // What bounds that is RECONCILE_GRACE_MS (7 days, services/r2-reconcile.ts)
    // plus the abort guards — orders of magnitude more than any replica lag.
    // Shortening that window is the change that would make this paragraph matter.
    const d1 = env.DB;
    const runSweep = <Result>(body: () => Promise<Result>) =>
      ctx.waitUntil(runInD1Session(d1, body));

    if (event.cron === HAND_BACK_CRON) {
      // Both come from the Stripe key; the hand-back also needs the Connect
      // client id. Without them no Standard account was ever connected here.
      const deauthorize = stripeConnectOAuthFromEnv(env).oauth?.deauthorize;
      const handBackStripe = createStripeClientFromEnv(env);
      if (deauthorize && handBackStripe) {
        runSweep(() =>
          runCire(
            maintenanceSweeps
              .handBackRetiredAccounts(new Date(), {
                deauthorize,
                retrieveAccount: (accountId) => handBackStripe.retrieveAccount(accountId),
              })
              .pipe(
                Effect.catch((err) =>
                  Effect.logError("scheduled retired account hand-back failed", {
                    reason: err.reason,
                  }),
                ),
                Effect.provide(dbLayer),
              ),
          ),
        );
      }
      return;
    }

    runSweep(() =>
      runCire(
        sessionService.sweepExpired().pipe(
          Effect.catch((err) =>
            Effect.logError("scheduled session sweep failed", { reason: err.reason }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );

    // Organiser sessions expire but do not delete themselves — `validate` only
    // reports expiry. Same reasoning as the guest sweep above: without this the
    // table grows for the life of the product, and every row holds a login-time
    // snapshot of an OSN profile (email, handle, display name), so keeping dead
    // ones is a data-retention problem as well as a size one.
    runSweep(() =>
      runCire(
        organiserSessionService.sweepExpired().pipe(
          Effect.catch((err) =>
            Effect.logError("scheduled organiser session sweep failed", { reason: err.reason }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );

    // Pass the SHEETS binding so the retention sweep also reclaims the
    // personal-data objects it orphans: the uploaded guest/event spreadsheets and
    // before-images in `cire-sheets` referenced by the `imports` rows it deletes.
    // D1's ON DELETE cascade never reaches R2, so without this the CSVs (which
    // carry guest PII) would outlive the deleted DB rows forever. The `cire-assets`
    // invite images are NOT reaped here — those rows survive (the invite stays
    // live); see retentionService.sweepExpiredGuestData.
    // The parting summary needs two things the sweep itself does not have: a
    // way to ask osn-api for the organiser's address (cire stores none) and a
    // real mail transport. Both are assembled here, where the ARC key material
    // and the Resend key live, so the service keeps its DbService-only context.
    //
    // Both are optional and the sweep does not care: no ARC key, or no Resend
    // key, means no notifier and a silent sweep that still deletes on time.
    // `makeLogEmailLive` is deliberately NOT used as a stand-in — logging a
    // summary nobody reads is not delivery, and would make the compliance
    // record claim the couple was told when they were not.
    // The reason a refused RESEND_API_URL leaves no transport is logged after
    // the last sweep below, so no sweep waits on the logger.
    //
    // One address lookup serves this and the RSVP digest below. It keeps
    // "osn-api did not answer" apart from "no address", which both need: the
    // digest holds its markers on an outage, and the summary logs it, since no
    // later sweep resends a summary.
    const resend = resendEmailConfig(env, isDeployedTier(env));
    const resendConfig = resend.config;
    const organiserEmailLookup = await createOrganiserEmailLookupFromEnv({
      osnApiUrl: env.OSN_API_URL,
      arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
      arcKeyId: env.CIRE_API_ARC_KEY_ID,
    });
    const giftSummaryNotifier =
      organiserEmailLookup && resendConfig
        ? (notices: readonly GiftSummaryNotice[]) =>
            sendGiftSummaryEmails(notices, organiserEmailLookup).pipe(
              Effect.provide(makeResendEmailLive(resendConfig)),
            )
        : undefined;

    runSweep(() =>
      runCire(
        retentionService
          .sweepExpiredGuestData(new Date(), { sheets: env.SHEETS }, giftSummaryNotifier)
          .pipe(
            Effect.catch((err) =>
              Effect.logError("scheduled guest-data retention sweep failed", {
                reason: err.reason,
              }),
            ),
            Effect.provide(dbLayer),
          ),
      ),
    );

    // Expired vendor-claim tokens: 7-day TTL, nothing else ever deleted them.
    runSweep(() =>
      runCire(
        maintenanceSweeps.sweepExpiredVendorClaims().pipe(
          Effect.catch((err) =>
            Effect.logError("scheduled vendor-claim sweep failed", { reason: err.reason }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );

    // Vendor claims held for an operator: hand confirmed listings their
    // buffered enquiries, and log how many claims are still waiting. The zap
    // client is built the same way `fetch` builds it; null leaves the
    // enquiries buffered for a later run.
    const handoffZap = await createZapChatClientFromEnv({
      zapApiUrl: env.ZAP_API_URL,
      arcPrivateKeyJwk: env.CIRE_API_ARC_PRIVATE_KEY,
      arcKeyId: env.CIRE_API_ARC_KEY_ID,
    });
    // The operator reminder needs an address, a real transport and a deployed
    // tier; without them it is skipped and the sweep's log line stays the
    // signal.
    const alertTarget = claimReviewAlertTarget({
      CIRE_OPS_EMAIL: env.CIRE_OPS_EMAIL,
      RESEND_API_KEY: resendConfig?.apiKey,
      tier: parseDeploymentEnvironment(env.OSN_ENV),
    });
    const alertOperator =
      alertTarget && resendConfig
        ? (summary: PendingClaimsSummary) =>
            sendClaimReviewAlert({ ...alertTarget, summary }).pipe(
              Effect.provide(makeResendEmailLive(resendConfig)),
            )
        : undefined;
    // The vendor gate, as `fetch` builds it: a non-subscriber's buffered
    // enquiry is sent as an email, and an email the transport refused before
    // is tried again. Both need the couple's address and a real transport;
    // without them the enquiry waits for a later run and the sweep warns.
    const sweepOptions: ClaimReviewSweepOptions = {
      gate: {
        billing: env.BILLING ? createBillingClient(env.BILLING, env.OSN_ISSUER_URL) : null,
        enforced: vendorBillingFlags(env).enforced,
      },
    };
    if (alertOperator) sweepOptions.alertOperator = alertOperator;
    if (organiserEmailLookup && resendConfig) {
      const transport = makeResendEmailLive(resendConfig);
      sweepOptions.emailOnly = {
        lookup: organiserEmailLookup,
        sendEmail: (msg) =>
          EmailService.pipe(
            Effect.flatMap((email) => email.send(msg)),
            Effect.as(true),
            Effect.provide(transport),
            Effect.catch((error) =>
              Effect.logWarning("cire.claimReview: an email enquiry was not sent", {
                reason: error.reason,
              }).pipe(Effect.as(false)),
            ),
          ),
      };
    }
    runSweep(() =>
      runCire(
        claimReviewService.sweep(handoffZap, sweepOptions).pipe(
          Effect.catch((err) =>
            Effect.logError("scheduled vendor claim review sweep failed", {
              reason: err.reason,
            }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );

    // Abandoned `preview` change rows + their uploaded-sheet CSVs (guest PII
    // in `cire-sheets`) — previously only reclaimed when the whole wedding
    // aged out of retention, a year+ later.
    runSweep(() =>
      runCire(
        maintenanceSweeps.sweepStalePreviews(new Date(), { sheets: env.SHEETS }).pipe(
          Effect.catch((err) =>
            Effect.logError("scheduled stale-preview sweep failed", { reason: err.reason }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );

    // Soft-deleted weddings past their restore window, hard-deleted with every
    // child row and the sheet and image objects those rows name. Bounded per
    // run; a wedding with money still able to move is left for a later run.
    runSweep(() =>
      runCire(
        maintenanceSweeps
          .purgeDeletedWeddings(
            new Date(),
            { sheets: env.SHEETS, assets: env.ASSETS },
            // A purged wedding's unused Standard account is handed back to its
            // holder: at most PURGE_HAND_BACKS × MAX_PURGES_PER_RUN subrequests.
            { deauthorize: stripeConnectOAuthFromEnv(env).oauth?.deauthorize },
          )
          .pipe(
            Effect.catch((err) =>
              Effect.logError("scheduled wedding purge failed", { reason: err.reason }),
            ),
            Effect.provide(dbLayer),
          ),
      ),
    );

    // Upgrade payments a webhook could not finish. Gated on the Stripe key
    // alone, not on the platform webhook's secret: a refund cire owes must
    // keep being asked for even where upgrades are no longer sold.
    const upgradeStripe = createStripeClientFromEnv(env);
    if (upgradeStripe) {
      // A refund the reconciliation lands is told to the wedding's owners, as
      // the webhook's is, where cire can send owner mail.
      const refundNotices =
        organiserEmailLookup && resendConfig
          ? createOwnerNotices({
              lookup: organiserEmailLookup,
              emailLayer: makeResendEmailLive(resendConfig),
              portalUrl: organiserOriginFrom(env.WEB_ORIGIN).replace(/\/+$/, ""),
            })
          : undefined;
      const upgrades = createUpgradeService({
        stripe: upgradeStripe,
        // `reconcile` prices nothing; the service needs a catalogue to exist.
        catalogue: createUpgradeCatalogue({ stripe: upgradeStripe, prices: {} }),
        notifyRefund: refundNotices?.refundIssued,
      });
      runSweep(() =>
        runCire(
          upgrades.reconcile().pipe(
            Effect.catchDefect((cause) =>
              Effect.logError("scheduled upgrade reconcile failed", { cause: String(cause) }),
            ),
            Effect.provide(dbLayer),
          ),
        ),
      );
    }

    // Change-log rows older than 90 days. They hold ids and a kind, never a
    // name, but they are still a record of a household's replies.
    runSweep(() =>
      runCire(
        rsvpChangeService.sweepExpired(new Date()).pipe(
          Effect.catch((err) =>
            Effect.logError("scheduled rsvp change sweep failed", { reason: err.reason }),
          ),
          Effect.provide(dbLayer),
        ),
      ),
    );
    // Realtime subscribe budget rows of earlier days. A subscribe deletes them
    // too, but nothing subscribes while push is off, and each row names an
    // organiser.
    runSweep(() =>
      runCire(
        sweepRealtimeSubscribeBudget(new Date()).pipe(
          Effect.catch(() => Effect.logError("scheduled realtime budget sweep failed")),
          Effect.provide(dbLayer),
        ),
      ),
    );

    // The daily RSVP digest. Same two preconditions as the gift summary, for
    // the same reason: without a way to ask osn-api for addresses, or a real
    // transport, there is nobody to mail, and a log stand-in would move every
    // recipient's marker past changes nobody was told about. It shares the
    // gift summary's address lookup, so an outage holds the markers. The
    // portal link uses the tier's organiser origin, the second
    // entry of WEB_ORIGIN, so the digest is skipped when WEB_ORIGIN fails the
    // same check `fetch` applies: an isolate woken only by cron never runs it.
    const digestOriginProblem = webOriginProblem(env.WEB_ORIGIN ?? "", () => isDeployedTier(env));
    if (digestOriginProblem) {
      await runCire(
        Effect.logError("scheduled rsvp digest skipped: WEB_ORIGIN misconfigured", {
          detail: digestOriginProblem,
        }),
      );
    }
    if (organiserEmailLookup && resendConfig && !digestOriginProblem) {
      const organiserOrigin = organiserOriginFrom(env.WEB_ORIGIN);
      // Each email's one-click stop link points at this Worker's own origin
      // and is signed with a key derived from the secret the stop route
      // verifies with. Either value missing ⇒ the emails go without a stop
      // link or unsubscribe header.
      const apiOrigin = env.CIRE_API_ORIGIN?.replace(/\/+$/, "");
      const stopLinks =
        apiOrigin && env.CIRE_OIDC_CLIENT_SECRET
          ? { apiOrigin, secret: env.CIRE_OIDC_CLIENT_SECRET }
          : undefined;
      runSweep(() =>
        runCire(
          rsvpDigestService
            .sendDailyDigests({ organiserOrigin, lookup: organiserEmailLookup, stopLinks })
            .pipe(
              Effect.catch((err) =>
                Effect.logError("scheduled rsvp digest failed", { reason: err.reason }),
              ),
              Effect.provide(dbLayer),
              Effect.provide(makeResendEmailLive(resendConfig)),
            ),
        ),
      );
    }

    // The two R2 orphan reconcilers are the only cron jobs that delete objects
    // no row names, so they alone have stops: `reconcile/stop` in a bucket
    // (checked by the reconciler) and this flag for the whole tier. With the
    // flag set neither is handed to `waitUntil`, and the warning and alert
    // below say so on every run. Alerts go to the same operator address as the
    // claim reminder, on the same conditions.
    const reconcilersOff = reconcileDisabled(env.CIRE_R2_RECONCILE_DISABLED);
    const alertReconcile =
      alertTarget && resendConfig
        ? (alert: OperatorReconcileAlert) =>
            sendReconcileAlert({ ...alertTarget, alert }).pipe(
              Effect.provide(makeResendEmailLive(resendConfig)),
            )
        : undefined;

    // Reconcile orphaned `cire-assets` invite images (re-upload/remove
    // best-effort-delete failures leave objects no DB row references). Pass the
    // ASSETS binding; absent ⇒ the reconcile is a no-op. The service refuses to
    // delete anything unless it can positively confirm the live set (abort on a
    // failed/empty referenced-key read) and only reaps objects past a 7-day
    // grace window — so a freshly uploaded image whose row write lags is safe.
    if (!reconcilersOff) {
      runSweep(() =>
        runCire(
          assetReconcileService
            .reconcileOrphans(env.ASSETS, new Date(), { alertOperator: alertReconcile })
            .pipe(
              Effect.catch((err) =>
                Effect.logError("scheduled cire-assets reconciliation failed", {
                  reason: err.reason,
                }),
              ),
              Effect.provide(dbLayer),
            ),
        ),
      );
    }

    // Reconcile orphaned `cire-sheets` objects: every flow that deletes or
    // rewrites an `imports` row deletes its objects best-effort afterwards, and
    // a failed delete leaves guest PII that nothing else retries. Same guards as
    // the assets walk, plus a listing budget and a position kept in the bucket.
    // Absent SHEETS ⇒ no-op.
    if (!reconcilersOff) {
      runSweep(() =>
        runCire(
          sheetReconcileService
            .reconcileOrphans(env.SHEETS, new Date(), { alertOperator: alertReconcile })
            .pipe(
              Effect.catch((err) =>
                Effect.logError("scheduled cire-sheets reconciliation failed", {
                  reason: err.reason,
                }),
              ),
              Effect.provide(dbLayer),
            ),
        ),
      );
    }

    // Logged and mailed after every sweep is handed off, so no sweep waits on
    // either.
    if (reconcilersOff) {
      await runCire(
        Effect.logWarning(
          "r2 reconcile disabled by CIRE_R2_RECONCILE_DISABLED — no orphan objects deleted",
          { buckets: ["assets", "sheets"] },
        ),
      );
      if (alertReconcile) await runCire(alertReconcile({ kind: "disabled" }));
    }

    if (resend.problem) {
      await runCire(
        Effect.logError("email disabled: Resend misconfigured", { detail: resend.problem }),
      );
    }
    if (isUnnamedTier(env)) await logUnnamedTier();
  },
};

export default handler;

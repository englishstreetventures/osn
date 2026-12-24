import type { D1Database, R2Bucket } from "@cloudflare/workers-types";
import { makeDbD1Live } from "@osn/db/service";
import type { CoordinationNamespace } from "@shared/coordination";
import {
  missingDeletionRecordStore,
  r2DeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import type { WorkersRateLimitBinding } from "@shared/rate-limit";
import { Layer } from "effect";

import { createApp, type App } from "./app";
import { buildAppDeps } from "./build-deps";
import { createDurableCoordination } from "./lib/coordination/durable";
import { selectEmailLayer } from "./lib/email-layer";
import { readOsnRateLimitBindings } from "./lib/native-rate-limiters";
import { publishOutboundKeyInBackground } from "./lib/outbound-arc";
import { runSecretOf } from "./lib/run-secret";
import { osnLoggerLayer } from "./observability";
import type { AiExportAnswer } from "./services/account-export";
import type { OrganisationBillingBinding } from "./services/organisation-billing";

/** What `AiAccount` answers each call osn-api makes, untyped at run time like every RPC answer. */
export type AiAccountAnswer =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string };

/** The wallets and the profiles one `forget` names: at most 200 of each. */
export interface AiForgetInput {
  readonly wallets: readonly string[];
  readonly profiles: readonly string[];
}

/** Where a page of an export ended: what the next page starts after. */
export interface AiExportCursor {
  readonly at: number;
  readonly row: number;
}

/** One page of what the Worker holds of an account: its wallet's rows, or none for null, and those of 1 to 100 profiles. */
export interface AiExportInput {
  readonly wallet: string | null;
  readonly profiles: readonly string[];
  readonly after: AiExportCursor | null;
}

/** An approval for `product` to spend `wallet` for `profile`, up to `monthlyLimit` millionths of a US dollar a month. */
export interface AiApproveInput {
  readonly wallet: string;
  readonly product: "cire";
  readonly profile: string;
  readonly monthlyLimit: number;
}

/** What `approve` answers: the permission's id. */
export type AiPermissionAnswer =
  | { readonly ok: true; readonly permission: string }
  | { readonly ok: false; readonly error: string };

/** The Musubi AI Worker's `AiAccount`, as osn-api calls it over the binding. */
export interface AiAccountBinding {
  openWallet(input: { readonly wallet: string }): Promise<AiAccountAnswer>;
  approve(input: AiApproveInput): Promise<AiPermissionAnswer>;
  forget(input: AiForgetInput): Promise<AiAccountAnswer>;
  exportRows(input: AiExportInput): Promise<AiExportAnswer>;
  tidy(): Promise<AiAccountAnswer>;
  health(): Promise<AiAccountAnswer>;
}

/**
 * Worker bindings + vars. Mirrors `wrangler.toml` ([[d1_databases]], [vars],
 * secrets). Bindings/vars are optional in the type because a misconfigured
 * deployment must fail at the edge with a 503, not a type lie — `fetch` checks
 * the required set explicitly below.
 */
export interface Env {
  DB?: D1Database;
  COORDINATION?: CoordinationNamespace;
  DELETION_RECORDS?: R2Bucket;
  BILLING?: OrganisationBillingBinding;
  AI?: AiAccountBinding;
  AI_EXPECTED?: string;
  RL_AUTH_IP_5_60?: WorkersRateLimitBinding;
  RL_AUTH_IP_10_60?: WorkersRateLimitBinding;
  RL_AUTH_IP_20_60?: WorkersRateLimitBinding;
  RL_AUTH_IP_30_60?: WorkersRateLimitBinding;
  RL_AUTH_IP_60_60?: WorkersRateLimitBinding;
  RL_USER_20_60?: WorkersRateLimitBinding;
  RL_USER_60_60?: WorkersRateLimitBinding;
  OSN_ENV?: string;
  OSN_RP_ID?: string;
  OSN_RP_NAME?: string;
  OSN_ORIGIN?: string;
  OSN_ISSUER_URL?: string;
  OSN_CORS_ORIGIN?: string;
  OSN_COOKIE_DOMAIN?: string;
  OSN_ACCESS_TOKEN_TTL?: string;
  OSN_REFRESH_TOKEN_TTL?: string;
  OSN_ROTATED_SESSION_SWEEP_MAX_CHUNKS?: string;
  OSN_EMAIL_FROM?: string;
  OSN_EMAIL_OPTIONAL?: string;
  OSN_AUTHORIZE_UI_URL?: string;
  OSN_EMAIL_VERIFICATION_API?: string;
  OSN_EMAIL_VERIFICATION_EMULATOR_URL?: string;
  PULSE_API_URL?: string;
  ZAP_API_URL?: string;
  CIRE_API_URL?: string;
  CIRE_ORGANISER_ORIGIN?: string;
  OSN_DELETION_ABSENT_APPS?: string;
  OSN_DELETION_FANOUT_MAX_JOBS?: string;
  OSN_BILLING_FORGET_MAX_PASSES?: string;
  CIRE_OIDC_CLIENT_ID?: string;
  TRUSTED_PROXY_COUNT?: string;
  CIRE_INTERNAL_REVOKE_SECRET?: string;
  OSN_JWT_PRIVATE_KEY?: string;
  OSN_JWT_PUBLIC_KEY?: string;
  OSN_SESSION_IP_PEPPER?: string;
  OSN_SESSION_IP_PEPPER_PREVIOUS?: string;
  OSN_TOTP_ENCRYPTION_KEY?: string;
  OSN_TOTP_ENCRYPTION_KEY_PREVIOUS?: string;
  OSN_PAIRWISE_SALT?: string;
  RESEND_API_KEY?: string;
  RESEND_API_URL?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  CLOUDFLARE_EMAIL_API_TOKEN?: string;
  INTERNAL_SERVICE_SECRET?: string;
  OSN_ARC_KID_SECRET?: string;
  OSN_CHANGE_NOTICE_SECRET?: string;
  OSN_DELETION_REPLAY_SECRET?: string;
  OSN_AI_OPERATOR_SECRET?: string;
  TURNSTILE_SECRET_KEY?: string;
  DEV_LOGIN_SECRET?: string;
  DEV_LOGIN_RETURN_ORIGINS?: string;
  OSN_WEBAUTHN_SUPPORTED_ALGORITHM_IDS?: string;
}

/** Whether `env` names a deployed tier rather than local development. */
export const isNonLocal = (env: Env): boolean => !!env.OSN_ENV && env.OSN_ENV !== "local";

/** What {@link buildAll} builds once per isolate. */
export interface BuiltWorker {
  readonly app: App;
  /**
   * Starts the write of the isolate's outbound ARC key when one is due, on
   * the app's runtime, and answers it for `ctx.waitUntil`; null when none is
   * due (`publishOutboundKeyInBackground`).
   */
  readonly publishOutboundKey: () => Promise<void> | null;
}

/**
 * Build the full app graph for this isolate from the `env` binding. Does what
 * `local.ts`'s Bun composition root does, but FROM `env` and with the
 * workerd-safe runtime handles: the coordination stores on `env.COORDINATION`,
 * `makeDbD1Live(env.DB)`, the redacting `osnLoggerLayer`, and the per-request
 * observability plugin OFF (see AppDeps). `fetch` asserts both bindings are
 * present before this runs.
 */
export async function buildAll(env: Env): Promise<BuiltWorker> {
  const coordinationBinding = env.COORDINATION as CoordinationNamespace;

  const emailLayer = selectEmailLayer(env, osnLoggerLayer);

  const dbAndEmailLayer = Layer.merge(makeDbD1Live(env.DB as D1Database), emailLayer);

  const built = await buildAppDeps(env, {
    coordination: (onError) => createDurableCoordination(coordinationBinding, onError),
    dbAndEmailLayer,
    observabilityLayer: osnLoggerLayer,
    includeObservabilityPlugin: false,
    trustCloudflare: isNonLocal(env),
    rateLimitBindings: readOsnRateLimitBindings(env),
    deletionRecords: env.DELETION_RECORDS
      ? r2DeletionRecordStore(env.DELETION_RECORDS)
      : missingDeletionRecordStore(),
    deletionRecordBucket: env.DELETION_RECORDS ?? null,
    billing: env.BILLING ?? null,
    ai: env.AI ?? null,
    aiOperatorSecret: runSecretOf("OSN_AI_OPERATOR_SECRET"),
  });

  const { appRuntime, deletionApps } = built.deps;
  if (!appRuntime) throw new Error("the app runtime was not built");
  return {
    app: createApp(built.deps),
    publishOutboundKey: () =>
      publishOutboundKeyInBackground(deletionApps.arc, (effect) => appRuntime.runPromise(effect)),
  };
}

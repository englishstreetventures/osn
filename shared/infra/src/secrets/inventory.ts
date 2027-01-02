import { Data } from "effect";

import { knownCredentials } from "../accounts";
import type { Tier } from "../stage";

/**
 * Every secret each deployed Worker holds, per tier, and where the stacks take
 * it from (`source`):
 *
 *  - `environment` (dev): the GitHub Environment secret of the same name. The
 *    stack uploads every required name and every optional one that holds a
 *    value, so a secret a Worker should start holding is a change to this
 *    file, and one dropped from it is deleted by that Worker's next deploy.
 *  - `worker` (production): the Worker itself. The stacks upload no secret;
 *    each value is set on the Worker (`wrangler secret put`, or the
 *    set-osn-api-secret workflow), and every Alchemy upload keeps the secrets
 *    it does not name (the provider patch's `keep_bindings`). The release
 *    reads the live names before each deploy and refuses one that lacks a
 *    required name or holds a forbidden one.
 *
 * The production rows' required and present optional names equal `wrangler
 * secret list --name <scriptName>` on each live Worker. The dev rows name
 * what the dev account's Workers hold, which the dev stacks create with
 * these secrets. `bun run --cwd shared/infra secrets:check-live -- --tier
 * <tier>` compares either tier with what is live and reports any forbidden
 * name a Worker still holds.
 */
export type WorkerKey =
  | "osn-api"
  | "musubi-ai"
  | "musubi-support"
  | "billing-api-cire"
  | "cire-api"
  | "zap-api"
  | "cire-invites";

/**
 * Where a tier's Worker secrets come from: the GitHub Environment, which the
 * stack uploads on every deploy, or the Worker itself, which the stack never
 * uploads to and every upload keeps.
 */
export type SecretSource = "environment" | "worker";

export interface TierSecrets {
  /** The deployed script name, or null when the tier has no Worker. */
  readonly scriptName: string | null;
  readonly source: SecretSource;
  /**
   * Sorted names the Worker must hold. From the `environment`, each is
   * uploaded on every deploy and a missing value fails it; on the `worker`,
   * a deploy is refused while one is not live.
   */
  readonly secrets: readonly string[];
  /**
   * Sorted names the Worker may hold. From the `environment`, each is
   * uploaded only while its GitHub secret holds a value.
   */
  readonly optional: readonly string[];
  /** Names that must never be set on this Worker on this tier. */
  readonly forbidden: readonly string[];
  /**
   * Names this tier holds as plain-text vars although another tier holds them
   * as secrets: values that name no secret, such as a host derived from the
   * dev domain. `apiWorkerProps()` lets a var, and only a var, take one on
   * this tier.
   */
  readonly plainVars?: readonly string[];
}

export interface WorkerSecrets {
  readonly worker: WorkerKey;
  /** The source directory whose code reads these secrets. */
  readonly sourceDir: string;
  readonly tiers: Readonly<Record<Tier, TierSecrets>>;
}

export const SECRET_INVENTORY: readonly WorkerSecrets[] = [
  {
    worker: "osn-api",
    sourceDir: "osn/api/src",
    tiers: {
      dev: {
        scriptName: "osn-api-dev",
        source: "environment",
        secrets: [
          "DEV_LOGIN_SECRET",
          "INTERNAL_SERVICE_SECRET",
          "OSN_ARC_KID_SECRET",
          "OSN_JWT_PRIVATE_KEY",
          "OSN_JWT_PUBLIC_KEY",
          "OSN_PAIRWISE_SALT",
          "OSN_SESSION_IP_PEPPER",
          "OSN_TOTP_ENCRYPTION_KEY",
          "RESEND_API_KEY",
        ],
        optional: [
          "CIRE_INTERNAL_REVOKE_SECRET",
          "OSN_SESSION_IP_PEPPER_PREVIOUS",
          "OSN_TOTP_ENCRYPTION_KEY_PREVIOUS",
        ],
        forbidden: [
          "AI_HTTP_URL",
          "BILLING_HTTP_URL",
          "CIRE_AI_PROBE_SECRET",
          "MUSUBI_AI_ANTHROPIC_KEY",
          "OSN_EMAIL_VERIFICATION_EMULATOR_URL",
          "RESEND_API_URL",
          "SUPPORT_ACCESS_AUD",
          "SUPPORT_ACCESS_TEAM",
          "SUPPORT_HTTP_URL",
          "SUPPORT_OPERATOR_EMAIL",
        ],
      },
      production: {
        scriptName: "osn-api-production",
        source: "worker",
        secrets: [
          "INTERNAL_SERVICE_SECRET",
          "OSN_ARC_KID_SECRET",
          "OSN_JWT_PRIVATE_KEY",
          "OSN_JWT_PUBLIC_KEY",
          "OSN_PAIRWISE_SALT",
          "OSN_SESSION_IP_PEPPER",
          "OSN_TOTP_ENCRYPTION_KEY",
          "RESEND_API_KEY",
          "TURNSTILE_SECRET_KEY",
        ],
        optional: [
          "CIRE_INTERNAL_REVOKE_SECRET",
          "OSN_CHANGE_NOTICE_SECRET",
          "OSN_DELETION_REPLAY_SECRET",
          "OSN_SESSION_IP_PEPPER_PREVIOUS",
          "OSN_TOTP_ENCRYPTION_KEY_PREVIOUS",
        ],
        forbidden: [
          "AI_HTTP_URL",
          "BILLING_HTTP_URL",
          "CIRE_AI_PROBE_SECRET",
          "DEV_LOGIN_SECRET",
          "MUSUBI_AI_ANTHROPIC_KEY",
          "OSN_AI_OPERATOR_SECRET",
          "OSN_EMAIL_VERIFICATION_EMULATOR_URL",
          "RESEND_API_URL",
          "SUPPORT_ACCESS_AUD",
          "SUPPORT_ACCESS_TEAM",
          "SUPPORT_HTTP_URL",
          "SUPPORT_OPERATOR_EMAIL",
        ],
      },
    },
  },
  {
    worker: "musubi-ai",
    sourceDir: "musubi/ai/src",
    tiers: {
      dev: {
        scriptName: "musubi-ai-dev",
        source: "environment",
        secrets: [],
        optional: ["MUSUBI_AI_ANTHROPIC_KEY"],
        forbidden: [
          "ANTHROPIC_API_KEY",
          "ANTHROPIC_BASE_URL",
          "ANTHROPIC_CUSTOM_HEADERS",
          "ANTHROPIC_LOG",
          "CIRE_AI_PROBE_SECRET",
          "OSN_AI_OPERATOR_SECRET",
          "SUPPORT_ACCESS_AUD",
          "SUPPORT_ACCESS_TEAM",
          "SUPPORT_OPERATOR_EMAIL",
        ],
      },
      production: {
        scriptName: null,
        source: "worker",
        secrets: [],
        optional: [],
        forbidden: ["SUPPORT_ACCESS_AUD", "SUPPORT_ACCESS_TEAM", "SUPPORT_OPERATOR_EMAIL"],
      },
    },
  },
  {
    worker: "musubi-support",
    sourceDir: "musubi/support/src",
    tiers: {
      dev: {
        scriptName: "musubi-support-dev",
        source: "environment",
        secrets: [],
        optional: ["SUPPORT_ACCESS_AUD", "SUPPORT_ACCESS_TEAM", "SUPPORT_OPERATOR_EMAIL"],
        forbidden: ["CIRE_AI_PROBE_SECRET", "MUSUBI_AI_ANTHROPIC_KEY", "OSN_AI_OPERATOR_SECRET"],
      },
      production: {
        scriptName: null,
        source: "worker",
        secrets: [],
        optional: [],
        forbidden: ["MUSUBI_AI_ANTHROPIC_KEY"],
      },
    },
  },
  {
    worker: "billing-api-cire",
    sourceDir: "shared/billing-worker/src",
    tiers: {
      dev: {
        scriptName: "billing-api-cire-dev",
        source: "environment",
        secrets: ["BILLING_STRIPE_SECRET_KEY", "STRIPE_BILLING_WEBHOOK_SECRET"],
        optional: [],
        forbidden: [
          "CIRE_AI_PROBE_SECRET",
          "MUSUBI_AI_ANTHROPIC_KEY",
          "OSN_AI_OPERATOR_SECRET",
          "STRIPE_SECRET_KEY",
          "SUPPORT_ACCESS_AUD",
          "SUPPORT_ACCESS_TEAM",
          "SUPPORT_OPERATOR_EMAIL",
        ],
      },
      production: {
        scriptName: "billing-api-cire-production",
        source: "worker",
        secrets: ["BILLING_STRIPE_SECRET_KEY", "STRIPE_BILLING_WEBHOOK_SECRET"],
        optional: [],
        forbidden: [
          "CIRE_AI_PROBE_SECRET",
          "MUSUBI_AI_ANTHROPIC_KEY",
          "OSN_AI_OPERATOR_SECRET",
          "STRIPE_SECRET_KEY",
          "SUPPORT_ACCESS_AUD",
          "SUPPORT_ACCESS_TEAM",
          "SUPPORT_OPERATOR_EMAIL",
        ],
      },
    },
  },
  {
    worker: "cire-api",
    sourceDir: "cire/api/src",
    tiers: {
      dev: {
        scriptName: "cire-api-dev",
        source: "environment",
        secrets: [
          "CIRE_API_ARC_KEY_ID",
          "CIRE_API_ARC_PRIVATE_KEY",
          "CIRE_GUEST_LINK_SECRET",
          "CIRE_OIDC_CLIENT_SECRET",
          "CIRE_OWNER_NOTICE_MARK_SECRET",
          "OSN_ARC_KID_SECRET",
          "RESEND_API_KEY",
          "STRIPE_SECRET_KEY",
          "STRIPE_WEBHOOK_SECRET",
        ],
        optional: [
          "CIRE_INTERNAL_REVOKE_SECRET",
          "CIRE_MEMBER_STEP_EXCLUDED_WEDDING_IDS",
          "CIRE_OPS_EMAIL",
          "STRIPE_CONNECT_CLIENT_ID",
          "SUPPORT_TURNSTILE_SECRET_KEY",
        ],
        forbidden: [
          "AI_HTTP_URL",
          "BILLING_HTTP_URL",
          "CIRE_E2E_UNMETERED_CHANGES",
          "CIRE_LOCAL_VENDOR_CHAT",
          "MUSUBI_AI_ANTHROPIC_KEY",
          "OSN_AI_OPERATOR_SECRET",
          "RESEND_API_URL",
          "STRIPE_API_URL",
          "STRIPE_CONNECT_URL",
          "SUPPORT_ACCESS_AUD",
          "SUPPORT_ACCESS_TEAM",
          "SUPPORT_HTTP_URL",
          "SUPPORT_OPERATOR_EMAIL",
        ],
        plainVars: ["OSN_API_URL"],
      },
      production: {
        scriptName: "cire-api-production",
        source: "worker",
        secrets: [
          "CIRE_API_ARC_KEY_ID",
          "CIRE_API_ARC_PRIVATE_KEY",
          "CIRE_OIDC_CLIENT_SECRET",
          "CIRE_OWNER_NOTICE_MARK_SECRET",
          "GROWTHBOOK_CLIENT_KEY",
          "OSN_API_URL",
          "OSN_ARC_KID_SECRET",
        ],
        optional: [
          "CIRE_GUEST_LINK_SECRET",
          "CIRE_INTERNAL_REVOKE_SECRET",
          "CIRE_MEMBER_STEP_EXCLUDED_WEDDING_IDS",
          "CIRE_OPS_EMAIL",
          "RESEND_API_KEY",
          "SUPPORT_TURNSTILE_SECRET_KEY",
        ],
        forbidden: [
          "AI_HTTP_URL",
          "BILLING_HTTP_URL",
          "CIRE_AI_PROBE_SECRET",
          "CIRE_DELETION_REPLAY_SECRET",
          "CIRE_E2E_UNMETERED_CHANGES",
          "CIRE_LOCAL_VENDOR_CHAT",
          "CIRE_OPERATOR_ERASURE_SECRET",
          "MUSUBI_AI_ANTHROPIC_KEY",
          "OSN_AI_OPERATOR_SECRET",
          "RESEND_API_URL",
          "STRIPE_API_URL",
          "STRIPE_CONNECT_URL",
          "STRIPE_PLATFORM_WEBHOOK_SECRET",
          "SUPPORT_ACCESS_AUD",
          "SUPPORT_ACCESS_TEAM",
          "SUPPORT_HTTP_URL",
          "SUPPORT_OPERATOR_EMAIL",
        ],
      },
    },
  },
  {
    worker: "zap-api",
    sourceDir: "zap/api/src",
    tiers: {
      dev: {
        scriptName: "zap-api-dev",
        source: "environment",
        secrets: ["INTERNAL_SERVICE_SECRET", "OSN_ARC_KID_SECRET"],
        optional: [],
        forbidden: [
          "CIRE_AI_PROBE_SECRET",
          "GROWTHBOOK_CLIENT_KEY",
          "MUSUBI_AI_ANTHROPIC_KEY",
          "OSN_AI_OPERATOR_SECRET",
          "SUPPORT_ACCESS_AUD",
          "SUPPORT_ACCESS_TEAM",
          "SUPPORT_OPERATOR_EMAIL",
        ],
      },
      production: {
        scriptName: "zap-api-production",
        source: "worker",
        secrets: ["INTERNAL_SERVICE_SECRET", "OSN_ARC_KID_SECRET"],
        optional: ["ZAP_DELETION_REPLAY_SECRET"],
        forbidden: [
          "CIRE_AI_PROBE_SECRET",
          "GROWTHBOOK_CLIENT_KEY",
          "MUSUBI_AI_ANTHROPIC_KEY",
          "OSN_AI_OPERATOR_SECRET",
          "SUPPORT_ACCESS_AUD",
          "SUPPORT_ACCESS_TEAM",
          "SUPPORT_OPERATOR_EMAIL",
        ],
      },
    },
  },
  {
    worker: "cire-invites",
    sourceDir: "cire/invites/src",
    tiers: {
      dev: {
        scriptName: "cire-invites-dev",
        source: "environment",
        secrets: [],
        optional: [],
        forbidden: [
          "CIRE_AI_PROBE_SECRET",
          "MUSUBI_AI_ANTHROPIC_KEY",
          "OSN_AI_OPERATOR_SECRET",
          "SUPPORT_ACCESS_AUD",
          "SUPPORT_ACCESS_TEAM",
          "SUPPORT_OPERATOR_EMAIL",
        ],
      },
      production: {
        scriptName: "cire-invites",
        source: "worker",
        secrets: [],
        optional: [],
        forbidden: [
          "CIRE_AI_PROBE_SECRET",
          "MUSUBI_AI_ANTHROPIC_KEY",
          "OSN_AI_OPERATOR_SECRET",
          "SUPPORT_ACCESS_AUD",
          "SUPPORT_ACCESS_TEAM",
          "SUPPORT_OPERATOR_EMAIL",
        ],
      },
    },
  },
];

/**
 * A name two Workers hold on one tier must hold one value on both. On an
 * `environment` tier it is one GitHub secret, so the next deploy of each
 * stack gives both Workers its one value; on a `worker` tier each Worker
 * holds its own copy, set together. Each such pair is listed here on purpose.
 */
export const SHARED_SECRET_VALUES: readonly {
  readonly tier: Tier;
  readonly name: string;
  readonly workers: readonly WorkerKey[];
}[] = [
  { tier: "dev", name: "INTERNAL_SERVICE_SECRET", workers: ["osn-api", "zap-api"] },
  { tier: "production", name: "INTERNAL_SERVICE_SECRET", workers: ["osn-api", "zap-api"] },
  { tier: "dev", name: "CIRE_INTERNAL_REVOKE_SECRET", workers: ["cire-api", "osn-api"] },
  { tier: "production", name: "CIRE_INTERNAL_REVOKE_SECRET", workers: ["cire-api", "osn-api"] },
  { tier: "dev", name: "OSN_ARC_KID_SECRET", workers: ["cire-api", "osn-api", "zap-api"] },
  {
    tier: "production",
    name: "OSN_ARC_KID_SECRET",
    workers: ["cire-api", "osn-api", "zap-api"],
  },
  { tier: "dev", name: "RESEND_API_KEY", workers: ["cire-api", "osn-api"] },
  { tier: "production", name: "RESEND_API_KEY", workers: ["cire-api", "osn-api"] },
];

/**
 * Secrets a tier's GitHub Environment holds for its workflows alone: no Worker
 * holds one, and none is a Cloudflare credential. `secrets:check-github`
 * requires each on its tier, since the job that reads it fails without it.
 * `tests/secrets/environments.test.ts` holds this list to what the jobs bound
 * to each Environment read.
 */
export const WORKFLOW_SECRETS = {
  dev: ["ASTRO_KEY", "CF_ACCESS_CLIENT_ID", "CF_ACCESS_CLIENT_SECRET"],
  production: [],
} as const satisfies Readonly<Record<Tier, readonly string[]>>;

/**
 * Secrets a tier's GitHub Environment holds for one operator run alone: put
 * before the run, deleted after it, and read by a workflow job only while it
 * stands. `secrets:check-github` allows each and requires none, since the
 * Environment lacks it between runs. No Worker holds one past a run: each is
 * forbidden on the Worker row that takes it for the run.
 * `tests/secrets/environments.test.ts` counts these among what the jobs read.
 */
export const PER_RUN_WORKFLOW_SECRETS = {
  dev: [],
  production: ["CIRE_DELETION_REPLAY_SECRET"],
} as const satisfies Readonly<Record<Tier, readonly string[]>>;

/**
 * Worker secret names a `worker`-sourced tier's GitHub Environment still
 * holds, because a workflow reads the value: no stack uploads them.
 * `secrets:check-github` requires each. On an `environment` tier every
 * required Worker secret is required there already.
 */
export const ENVIRONMENT_WORKER_SECRETS = {
  dev: [],
  production: ["INTERNAL_SERVICE_SECRET"],
} as const satisfies Readonly<Record<Tier, readonly string[]>>;

/**
 * Names a deploy job already sets in its environment or reads as a
 * credential; no Worker secret may share one.
 */
export const DEPLOY_ENVIRONMENT: readonly string[] = [
  "CI",
  "DO_NOT_TRACK",
  ...knownCredentials(),
].toSorted();

export class NoWorkerOnTierError extends Data.TaggedError("NoWorkerOnTierError")<{
  readonly worker: WorkerKey;
  readonly tier: Tier;
  readonly message: string;
}> {}

/** The inventory row for one Worker on one tier; throws when that tier has no Worker. */
export function tierSecrets(
  worker: WorkerKey,
  tier: Tier,
): TierSecrets & { readonly scriptName: string } {
  const entry = SECRET_INVENTORY.find((candidate) => candidate.worker === worker);
  const row = entry?.tiers[tier];
  if (row === undefined || row.scriptName === null) {
    throw new NoWorkerOnTierError({
      worker,
      tier,
      message: `${worker} has no ${tier} Worker in the secret inventory; add one before declaring it.`,
    });
  }
  return { ...row, scriptName: row.scriptName };
}

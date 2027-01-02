import { WORKER_BUNDLE_EXTERNAL } from "@shared/infra/no-alchemy";

/**
 * The billing Worker's compatibility date and flags: what the cire stack
 * deploys on every stage, and what `@tools/local-billing` runs the same
 * bundle under in workerd.
 */
export const BILLING_WORKER_COMPATIBILITY = {
  date: "2025-03-01",
  flags: [
    "nodejs_compat",
    "nodejs_compat_populate_process_env",
    "temporal",
    "legacy_module_registry",
  ],
} as const satisfies { readonly date: string; readonly flags: readonly string[] };

/**
 * The rolldown options the billing Worker is bundled with: the `build` the
 * stack's Worker props carry, and what `@tools/local-billing` bundles it with.
 */
export const BILLING_WORKER_BUILD = {
  input: { external: [...WORKER_BUNDLE_EXTERNAL] },
  output: { sourcemapExcludeSources: true },
} as const satisfies {
  readonly input: { readonly external: readonly string[] };
  readonly output: { readonly sourcemapExcludeSources: true };
};

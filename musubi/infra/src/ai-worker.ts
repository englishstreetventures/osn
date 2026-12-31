import { WORKER_BUNDLE_EXTERNAL } from "@shared/infra/no-alchemy";

/**
 * The Musubi AI Worker's compatibility date and flags: what the musubi stack
 * deploys, and what `@tools/local-ai` runs the same bundle under in workerd.
 */
export const AI_WORKER_COMPATIBILITY = {
  date: "2025-03-01",
  flags: [
    "nodejs_compat",
    "nodejs_compat_populate_process_env",
    "temporal",
    "legacy_module_registry",
  ],
} as const satisfies { readonly date: string; readonly flags: readonly string[] };

/**
 * The rolldown options the Musubi AI Worker is bundled with, by the stack and
 * by `@tools/local-ai`.
 */
export const AI_WORKER_BUILD = {
  input: { external: [...WORKER_BUNDLE_EXTERNAL] },
  output: { sourcemapExcludeSources: true },
} as const satisfies {
  readonly input: { readonly external: readonly string[] };
  readonly output: { readonly sourcemapExcludeSources: true };
};

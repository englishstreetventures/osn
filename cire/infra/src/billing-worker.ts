/**
 * The billing Worker's compatibility date and flags: what the cire stack
 * deploys on every stage, and what `@tools/local-billing` runs the same
 * bundle under in workerd.
 */
export const BILLING_WORKER_COMPATIBILITY = {
  date: "2025-03-01",
  flags: ["nodejs_compat", "nodejs_compat_populate_process_env", "legacy_module_registry"],
} as const satisfies { readonly date: string; readonly flags: readonly string[] };

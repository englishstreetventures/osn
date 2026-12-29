/**
 * Modules only Bun can load, kept out of every Worker bundle as runtime
 * imports that never run there. `shared/db-utils` loads drizzle's bun-sqlite
 * driver through a non-literal specifier so that a bundler leaves it alone;
 * rolldown folds the constant and would bundle the driver, whose static
 * `bun:sqlite` import workerd cannot resolve.
 */
export const BUN_ONLY_MODULES: readonly string[] = ["drizzle-orm/bun-sqlite"];

/**
 * Rolldown's `external` for every Worker Alchemy bundles. An `input.external`
 * override replaces the list Alchemy sets itself (`lightningcss`, `fsevents`:
 * `@alchemy.run/cloudflare` src/Workers/Sources/Rolldown.ts) rather than
 * adding to it, so that list is repeated first.
 */
export const WORKER_BUNDLE_EXTERNAL: readonly string[] = [
  "lightningcss",
  "fsevents",
  ...BUN_ONLY_MODULES,
];

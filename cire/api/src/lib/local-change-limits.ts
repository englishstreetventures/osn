import type { AppOptions } from "../app";

type ChangeLimiterOptions = Pick<
  AppOptions,
  "changePreviewLimiter" | "changeApplyLimiter" | "changeRevertLimiter"
>;

/**
 * The limiters the local dev server (`src/local.ts`) gives the change routes:
 * none, so `createApp`'s own limits hold, unless `unmetered`, which only the
 * E2E stack sets (`CIRE_E2E_UNMETERED_CHANGES=1`). Its flows all save as one
 * organiser, more often in a minute than a person does.
 *
 * The deployed Worker (`src/index.ts`) never calls this.
 */
export function localChangeLimiters(unmetered: boolean): ChangeLimiterOptions {
  if (!unmetered) return {};
  const everyone = { check: () => true };
  return {
    changePreviewLimiter: everyone,
    changeApplyLimiter: everyone,
    changeRevertLimiter: everyone,
  };
}

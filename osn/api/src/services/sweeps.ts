import type { Db } from "@osn/db/service";
import { Cause, Effect } from "effect";

import { safeErrorSummary } from "../metrics";
import { runFanOutRetrySweep, runHardDeleteSweep, type DeletionNotices } from "./account-erasure";
import { drainAiForgets, type AiForgetConfig, NO_AI } from "./ai-forgets";
import { runExpiredAuthCodeSweep } from "./auth/oidc";
import { runRotatedSessionSweep } from "./auth/tokens";
import type { DeletionAppsConfig } from "./deletion-apps";
import {
  drainOrganisationBilling,
  NO_ORGANISATION_BILLING,
  type OrganisationBillingConfig,
} from "./organisation-billing";
import {
  runEmailChangeSweep,
  runHandleHoldSweep,
  runOrganisationInviteSweep,
  runSecurityEventSweep,
} from "./retention";
import { drainSupportForgets, NO_SUPPORT, type SupportForgetConfig } from "./support-forgets";

const isolated = <A, E>(failed: string, sweep: Effect.Effect<A, E, Db>) =>
  sweep.pipe(
    Effect.asVoid,
    Effect.catchCause((cause) => Effect.logError(failed, safeErrorSummary(Cause.squash(cause)))),
  );

/**
 * One pass of every sweep, in order: the deletion fan-out retry, the hard
 * delete, the billing forget of deleted organisations, the Musubi AI forget of
 * deleted wallets and profiles, the Musubi support forget of deleted profiles,
 * expired OIDC codes, rotated sessions, then the security-event, email-change,
 * handle-hold and organisation-invite retention sweeps. A sweep that fails is
 * logged and the next one still runs, so one broken sweep never stops the hard
 * delete or a retention sweep after it.
 *
 * `deletionApps` says where the fan-out reaches each app; `maxJobs` caps the
 * jobs the fan-out reaches and the accounts the hard delete erases in one pass;
 * `notices` says where the hard delete's emails point, and they go only where
 * the caller's runtime provides the email transport; `billing` says where the
 * billing forget reaches the billing Worker, and `ai` and `support` the same for
 * the Musubi AI and support Workers.
 */
export const runLocalSweeps = (
  deletionApps: DeletionAppsConfig,
  maxJobs: number,
  notices?: DeletionNotices,
  billing: OrganisationBillingConfig = NO_ORGANISATION_BILLING,
  ai: AiForgetConfig = NO_AI,
  support: SupportForgetConfig = NO_SUPPORT,
): Effect.Effect<void, never, Db> =>
  Effect.gen(function* () {
    yield* isolated(
      "fan-out retry sweep failed",
      runFanOutRetrySweep({ config: deletionApps, maxJobs }),
    );
    yield* isolated(
      "hard-delete sweep failed",
      runHardDeleteSweep({
        batchSize: maxJobs,
        notices,
        aiExpected: ai.expected,
        supportExpected: support.expected,
      }),
    );
    yield* drainOrganisationBilling(billing);
    yield* drainAiForgets(ai.binding);
    yield* drainSupportForgets(support.binding);
    yield* isolated("OIDC code sweep failed", runExpiredAuthCodeSweep());
    yield* isolated("rotated-session sweep failed", runRotatedSessionSweep());
    yield* isolated("security-event sweep failed", runSecurityEventSweep());
    yield* isolated("email-change sweep failed", runEmailChangeSweep());
    yield* isolated("handle-hold sweep failed", runHandleHoldSweep());
    yield* isolated("organisation-invite sweep failed", runOrganisationInviteSweep());
  });

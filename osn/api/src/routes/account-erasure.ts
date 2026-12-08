import { DbLive, type Db } from "@osn/db/service";
import {
  type DeletionRecord,
  type DeletionRecordStore,
  missingDeletionRecordStore,
  withDeletionRecord,
} from "@shared/db-utils/deletion-records";
import { EmailService, makeLogEmailLive } from "@shared/email";
import type { DeletionPlanLine } from "@shared/email/templates";
import {
  getClientIp,
  isUnresolvedIp,
  type ClientIpOptions,
  type RateLimiterBackend,
} from "@shared/rate-limit";
import { Effect, Layer } from "effect";
import { Elysia, t } from "elysia";

import { resolveAccessTokenPrincipal, resolveAccountWindowPrincipal } from "../lib/auth-derive";
import { forkBackground } from "../lib/background";
import type { CookieSessionConfig } from "../lib/cookie-session";
import { instrumentDeletionRecords, neverBlocking } from "../lib/deletion-records";
import { createLiveSessionCheck } from "../lib/live-session";
import { publicError } from "../lib/public-error";
import { makeAppRunner, type AppRuntime } from "../lib/route-runtime";
import { metricAccountDeletionRequested, metricAuthRateLimited } from "../metrics";
import * as accountErasure from "../services/account-erasure";
import { createAuthService, type AuthConfig } from "../services/auth";
import { isAuthError } from "../services/auth/errors";
import { frontendOrigin } from "../services/auth/helpers";
import {
  DISABLED_CIRE_ORGANISER_REVOKE,
  revokeCireOrganiserSessions,
  type CireOrganiserRevokeConfig,
} from "../services/cire-organiser-revoke";
import {
  endAppSessions,
  NO_DELETION_APPS,
  previewDeletionApps,
  type AppOpenAction,
  type AppPreview,
  type DeletionAppsConfig,
} from "../services/deletion-apps";
import { memoryLimiter, OSN_RATE_LIMITS } from "./auth/limiters";
import {
  accountDeletionBadRequestResponse,
  accountDeletionConflictResponse,
  accountDeletionPreviewResponse,
  accountDeletionScheduledResponse,
  accountDeletionStatusResponse,
  accountRestoreResponse,
  errorResponse,
  stepUpRequiredResponse,
} from "./auth/response-schemas";

/**
 * Per-account rate limits for the deletion endpoints. Tighter than the
 * normal auth surface because each call is a destructive ceremony — the
 * step-up gate is the primary defence; the limiter just curbs noise. The
 * deletion preview spends `accountDeletionStatus`.
 */
export interface AccountErasureRateLimiters {
  readonly accountDelete: RateLimiterBackend;
  readonly accountRestore: RateLimiterBackend;
  readonly accountDeletionStatus: RateLimiterBackend;
  /** Per account, not per IP: `POST /account/data-link` keys it on the account id. */
  readonly accountDataLink: RateLimiterBackend;
}

/** The in-memory bundle, single process only. Budgets are in `OSN_RATE_LIMITS`. */
export function createDefaultAccountErasureRateLimiters(): AccountErasureRateLimiters {
  return {
    accountDelete: memoryLimiter(OSN_RATE_LIMITS.accountDelete),
    accountRestore: memoryLimiter(OSN_RATE_LIMITS.accountRestore),
    accountDeletionStatus: memoryLimiter(OSN_RATE_LIMITS.accountDeletionStatus),
    accountDataLink: memoryLimiter(OSN_RATE_LIMITS.accountDataLink),
  };
}

const APP_DISPLAY_NAMES = new Map<string, string>([
  ["pulse", "Pulse"],
  ["zap", "Zap"],
  ["cire", "Cire"],
]);

/** An open action as the routes answer it, the fields the scheduled notice reads. */
interface PlannedAction {
  readonly id: string;
  readonly app: string;
  readonly label: string;
  readonly choices: ReadonlyArray<{
    readonly choice: string;
    readonly description: string;
    readonly erased_on: number | null;
  }>;
  readonly default_choice: string | null;
  readonly successor?: { readonly handle: string } | null;
  readonly candidates?: ReadonlyArray<{ readonly profile_id: string; readonly handle: string }>;
  /** Set on an organisation the account owns; its line names it by handle alone. */
  readonly organisation?: { readonly handle: string } | null;
}

/**
 * The scheduled notice's lines, from the preview this request checked and the
 * answers it stored, never from a default the server will not apply.
 *
 * Without "delete everything", each action with choices gets the description
 * of its answer, else of its default: the route has already refused an action
 * with choices, no default and no answer. A named successor is named by handle.
 * With "delete everything", nothing is stored: each app deletes what the
 * person has there as soon as it can, as the app contract says, and each
 * organisation passes to the member the preview named, or is deleted when
 * there is none. An app action whose one choice is its default is the
 * exception: that choice is what happens whatever was answered (cire's line
 * for a wedding whose payout account the person holds), so its own words
 * stand. An organisation is named by its handle, never by its name,
 * which any of its admins can rewrite.
 */
export function deletionPlan(
  actions: ReadonlyArray<PlannedAction>,
  choices: accountErasure.ErasureChoices,
  deleteEverything: boolean,
): DeletionPlanLine[] {
  return actions.map((action) => {
    const label = action.organisation ? `You own @${action.organisation.handle}.` : action.label;
    if (deleteEverything) {
      if (action.app === "osn") {
        const handle = action.successor?.handle;
        return {
          label,
          outcome: handle ? `It passes to @${handle}.` : "It is deleted.",
          keptUntil: null,
        };
      }
      const [only] = action.choices;
      if (action.choices.length === 1 && only && only.choice === action.default_choice) {
        return { label, outcome: only.description, keptUntil: only.erased_on };
      }
      const app = APP_DISPLAY_NAMES.get(action.app) ?? action.app;
      return {
        label,
        outcome: `You chose to delete everything, so ${app} deletes this as soon as it can.`,
        keptUntil: null,
      };
    }
    const answer = choices[action.id];
    const chosen = answer?.choice ?? action.default_choice;
    const choice = action.choices.find((c) => c.choice === chosen);
    if (!choice) return { label, outcome: "", keptUntil: null };
    const named =
      chosen === "successor"
        ? action.candidates?.find((c) => c.profile_id === answer?.successorProfileId)?.handle
        : undefined;
    return {
      label,
      outcome: named ? `@${named} becomes the owner.` : choice.description,
      keptUntil: choice.erased_on,
    };
  });
}

/**
 * Flow A — full OSN account erasure. The user holds an OSN access token
 * + a fresh step-up token. After verification the service tombstones the
 * account; the cross-service fan-out runs from the sweeper once the grace
 * window closes. Restore cancels a pending deletion with its own step-up.
 */
export function createAccountErasureRoutes(
  authConfig: AuthConfig,
  dbLayer: Layer.Layer<Db | EmailService> = Layer.merge(DbLive, makeLogEmailLive().layer),
  loggerLayer: Layer.Layer<never> = Layer.empty,
  rateLimiters: AccountErasureRateLimiters = createDefaultAccountErasureRateLimiters(),
  cookieConfig: CookieSessionConfig = { secure: false },
  clientIpConfig: Omit<ClientIpOptions, "socketIp"> = {},
  runtime?: AppRuntime,
  deletionApps: DeletionAppsConfig = NO_DELETION_APPS,
  cireOrganiserRevoke: CireOrganiserRevokeConfig = DISABLED_CIRE_ORGANISER_REVOKE,
  deletionRecords: DeletionRecordStore = missingDeletionRecordStore(),
) {
  const auth = createAuthService(authConfig);
  const rl = rateLimiters;
  const records = instrumentDeletionRecords(deletionRecords);

  const { run } = makeAppRunner(runtime, Layer.merge(dbLayer, loggerLayer));
  const { liveSession, liveSessionGate } = createLiveSessionCheck({ auth, run, cookieConfig });

  const handleError = (e: unknown) => publicError(e, loggerLayer);

  const appUrl = frontendOrigin(authConfig);

  type IpCtx = {
    server: { requestIP?: (req: Request) => { address?: string } | null } | null;
    request: Request;
  };
  const socketIpOf = (ctx: IpCtx): string | null =>
    ctx.server?.requestIP?.(ctx.request)?.address ?? null;

  async function rateLimit(
    headers: Record<string, string | undefined>,
    socketIp: string | null,
    endpoint:
      | "account_delete"
      | "account_restore"
      | "account_deletion_status"
      | "account_deletion_preview"
      | "account_data_link",
    limiter: RateLimiterBackend,
  ): Promise<{ error: string } | null> {
    const ip = getClientIp(headers, { ...clientIpConfig, socketIp });
    if (isUnresolvedIp(ip)) {
      metricAuthRateLimited(endpoint);
      return { error: "rate_limited" };
    }
    let allowed: boolean;
    try {
      allowed = await limiter.check(ip);
    } catch {
      allowed = false;
    }
    if (!allowed) {
      metricAuthRateLimited(endpoint);
      return { error: "rate_limited" };
    }
    return null;
  }

  const toOpenAction = (
    org: accountErasure.OwnedOrganisation,
    candidates: ReadonlyArray<accountErasure.SuccessorCandidate>,
  ) => ({
    id: accountErasure.organisationActionId(org.orgId),
    app: "osn",
    kind: "organisation_owned",
    label: `You own ${org.name} (@${org.handle}).`,
    choices: accountErasure.organisationChoices(org).map((choice) => ({
      choice,
      description:
        choice === "transfer"
          ? `@${org.successor?.handle ?? ""} becomes the owner.`
          : choice === "successor"
            ? "The member you name becomes the owner."
            : "The organisation and its memberships are deleted.",
      erased_on: null,
    })),
    default_choice: accountErasure.organisationDefaultChoice(org),
    link: null,
    organisation: { id: org.orgId, handle: org.handle, name: org.name },
    successor: org.successor
      ? {
          profile_id: org.successor.profileId,
          handle: org.successor.handle,
          display_name: org.successor.displayName,
          role: org.successor.role,
        }
      : null,
    candidates: candidates
      .filter((candidate) => candidate.orgId === org.orgId)
      .map((candidate) => ({
        profile_id: candidate.profileId,
        handle: candidate.handle,
        display_name: candidate.displayName,
        role: candidate.role,
      })),
  });

  const toAppOpenAction = (app: AppPreview["app"], action: AppOpenAction) => ({
    id: action.id,
    app,
    kind: action.kind,
    label: action.label,
    choices: action.choices.map((choice) => ({
      choice: choice.choice,
      description: choice.description,
      erased_on: choice.erasedOn,
    })),
    default_choice: action.defaultChoice,
    link: action.link,
  });

  const previewBody = (
    owned: ReadonlyArray<accountErasure.OwnedOrganisation>,
    apps: ReadonlyArray<AppPreview>,
    candidates: ReadonlyArray<accountErasure.SuccessorCandidate>,
  ) => ({
    open_actions: [
      ...owned.map((org) => toOpenAction(org, candidates)),
      ...apps.flatMap((preview) =>
        preview.status === "checked"
          ? preview.actions.map((action) => toAppOpenAction(preview.app, action))
          : [],
      ),
    ],
    could_not_check: apps.flatMap((preview) =>
      preview.status === "could_not_check" ? [preview.app] : [],
    ),
  });

  const preview = (accountId: string) =>
    Effect.all(
      [
        Effect.all(
          [
            accountErasure.listOwnedOrganisations(accountId),
            accountErasure.listSuccessorCandidates(accountId),
          ],
          { concurrency: 2 },
        ).pipe(Effect.map(([owned, candidates]) => ({ owned, candidates }))),
        accountErasure.profileIdsOf(accountId).pipe(
          Effect.flatMap((profileIds) =>
            previewDeletionApps(deletionApps, {
              profileIds,
              deletesAt: Math.floor(Date.now() / 1_000) + accountErasure.DELETION_WINDOW_SECONDS,
            }),
          ),
        ),
      ],
      { concurrency: "unbounded" },
    ).pipe(Effect.withSpan("account.deletion.preview"));

  return (
    new Elysia({ prefix: "/account" })
      .get(
        "/deletion-preview",
        async ({ headers, set, server, request }) => {
          set.headers["cache-control"] = "private, no-store";

          const rlErr = await rateLimit(
            headers,
            socketIpOf({ server, request }),
            "account_deletion_preview",
            rl.accountDeletionStatus,
          );
          if (rlErr) {
            set.status = 429;
            return rlErr;
          }
          try {
            const claims = await resolveAccessTokenPrincipal(auth, headers.authorization);
            if (!claims) {
              set.status = 401;
              return { error: "unauthorized" };
            }
            const profile = await run(auth.findProfileById(claims.profileId));
            if (!profile) {
              set.status = 401;
              return { error: "unauthorized" };
            }
            const [{ owned, candidates }, apps] = await run(preview(profile.accountId));
            return previewBody(owned, apps, candidates);
          } catch (e) {
            const { status, body: errBody } = handleError(e);
            set.status = status;
            return errBody;
          }
        },
        {
          response: {
            200: accountDeletionPreviewResponse,
            400: errorResponse,
            401: errorResponse,
            429: errorResponse,
            500: errorResponse,
          },
          detail: { operationId: "getAccountDeletionPreview", security: [{ bearerAuth: [] }] },
        },
      )
      .delete(
        "",
        async ({ body, headers, set, server, request }) => {
          const rlErr = await rateLimit(
            headers,
            socketIpOf({ server, request }),
            "account_delete",
            rl.accountDelete,
          );
          if (rlErr) {
            set.status = 429;
            metricAccountDeletionRequested("rate_limited");
            return rlErr;
          }
          try {
            const claims = await resolveAccountWindowPrincipal(auth, headers.authorization);
            if (!claims) {
              set.status = 401;
              metricAccountDeletionRequested("error");
              return { error: "unauthorized" };
            }
            const profile = await run(auth.findProfileByIdIncludingTombstoned(claims.profileId));
            if (!profile) {
              set.status = 401;
              metricAccountDeletionRequested("error");
              return { error: "unauthorized" };
            }

            if ((profile.accountDeletedAt ?? null) !== null) {
              const pending = await run(accountErasure.getDeletionStatus(profile.accountId));
              if (pending.scheduled) {
                metricAccountDeletionRequested("already_pending");
                set.status = 202;
                return { scheduled_for: pending.scheduledFor, already_pending: true };
              }
            }
            if (claims.pendingDeletion) {
              set.status = 401;
              metricAccountDeletionRequested("error");
              return { error: "unauthorized" };
            }

            if (body.confirm_handle !== profile.handle) {
              set.status = 400;
              metricAccountDeletionRequested("error");
              return { error: "handle_mismatch" };
            }

            const deleteEverything = body.delete_everything === true;
            if (deleteEverything && (body.choices ?? []).length > 0) {
              set.status = 400;
              metricAccountDeletionRequested("error");
              return { error: "choices_with_delete_everything" };
            }

            const live = await liveSession(
              "account_delete",
              profile.accountId,
              claims,
              headers.cookie,
            );
            if (live.sessionHash === null) {
              set.status = 409;
              metricAccountDeletionRequested("error");
              return live.refusal;
            }

            const [{ owned, candidates }, apps] = await run(preview(profile.accountId));
            const fresh = previewBody(owned, apps, candidates);
            if (fresh.could_not_check.length > 0) {
              set.status = 409;
              metricAccountDeletionRequested("could_not_check");
              return { error: "could_not_check", ...fresh };
            }

            let choices: accountErasure.ErasureChoices = {};
            if (!deleteEverything) {
              const checked = await run(
                accountErasure.checkErasureChoices(
                  profile.accountId,
                  owned,
                  candidates,
                  apps,
                  (body.choices ?? []).map((c) => ({
                    action: c.action,
                    choice: c.choice,
                    successorProfileId: c.successor_profile_id,
                  })),
                ),
              );
              if (checked.kind === "invalid") {
                set.status = 400;
                metricAccountDeletionRequested("error");
                return { error: "invalid_choice", action: checked.action };
              }
              if (checked.kind === "stale") {
                set.status = 409;
                metricAccountDeletionRequested("stale_choices");
                return { error: "stale_choices", ...fresh };
              }
              if (checked.kind === "open") {
                set.status = 409;
                metricAccountDeletionRequested("error");
                return {
                  error: "open_actions",
                  open_actions: [
                    ...checked.organisations.map((org) => toOpenAction(org, candidates)),
                    ...checked.appActions.map(({ app, action }) => toAppOpenAction(app, action)),
                  ],
                };
              }
              choices = checked.choices;
            }

            const stepUpToken = body.step_up_token ?? headers["x-step-up-token"];
            if (!stepUpToken) {
              set.status = 403;
              metricAccountDeletionRequested("step_up_failed");
              return { error: "step_up_required" };
            }
            try {
              await run(auth.verifyStepUpForAccountDelete(profile.accountId, stepUpToken));
            } catch (e) {
              if (!isAuthError(e)) throw e;
              set.status = 403;
              metricAccountDeletionRequested("step_up_failed");
              const { body: errBody } = handleError(e);
              return { error: "step_up_required", detail: errBody };
            }

            const result = await run(
              withDeletionRecord(records, {
                build: (job: accountErasure.ErasureJobAhead): DeletionRecord => ({
                  v: 1,
                  kind: "account_deletion_requested",
                  at: job.at,
                  accountId: profile.accountId,
                  jobId: job.jobId,
                  hardDeleteAt: job.hardDeleteAt,
                  deleteEverything,
                  choices: Object.entries(choices).map(([action, answer]) =>
                    answer.successorProfileId === undefined
                      ? { action, choice: answer.choice }
                      : {
                          action,
                          choice: answer.choice,
                          successorProfileId: answer.successorProfileId,
                        },
                  ),
                }),
                perform: (beforeWrite) =>
                  accountErasure.requestErasure({
                    accountId: profile.accountId,
                    cancel: { sessionId: live.sessionHash, familyId: live.familyId },
                    heldHandleDigest: auth.heldHandleDigest,
                    choices,
                    deleteEverything,
                    beforeWrite,
                  }),
                accepted: (scheduled) => scheduled.newlyScheduled,
                refused: (error) =>
                  error._tag === "AccountNotFoundError" || error._tag === "ErasureRaceLostError",
              }),
            );

            metricAccountDeletionRequested(result.newlyScheduled ? "ok" : "already_pending");

            if (result.newlyScheduled) {
              if (profile.email.length > 0) {
                await run(
                  forkBackground(
                    auth.notifySecurityEventTo(
                      profile.email,
                      "account_deletion_scheduled",
                      "account-deletion-scheduled",
                      {
                        deletesAt: result.scheduledFor,
                        appUrl,
                        deleteEverything,
                        plan: deletionPlan(fresh.open_actions, choices, deleteEverything),
                      },
                    ),
                  ),
                );
              }
              await run(forkBackground(endAppSessions(deletionApps, result.profileIds)));
              await run(
                forkBackground(
                  revokeCireOrganiserSessions(
                    cireOrganiserRevoke,
                    profile.accountId,
                    "account_deletion",
                  ),
                ),
              );
            }

            set.status = 202;
            return {
              scheduled_for: result.scheduledFor,
              already_pending: !result.newlyScheduled,
            };
          } catch (e) {
            metricAccountDeletionRequested("error");
            const { status, body: errBody } = handleError(e);
            set.status = status;
            return errBody;
          }
        },
        {
          body: t.Object({
            confirm_handle: t.String({ minLength: 1, maxLength: 64 }),
            step_up_token: t.Optional(t.String()),
            delete_everything: t.Optional(t.Boolean()),
            choices: t.Optional(
              t.Array(
                t.Object({
                  action: t.String({ maxLength: 128 }),
                  choice: t.String({ maxLength: 32 }),
                  successor_profile_id: t.Optional(t.String({ maxLength: 64 })),
                }),
                { maxItems: 200 },
              ),
            ),
          }),
          response: {
            202: accountDeletionScheduledResponse,
            400: accountDeletionBadRequestResponse,
            401: errorResponse,
            409: accountDeletionConflictResponse,
            403: stepUpRequiredResponse,
            429: errorResponse,
            500: errorResponse,
            503: errorResponse,
          },
          detail: { operationId: "requestAccountDeletion", security: [{ bearerAuth: [] }] },
        },
      )
      .post(
        "/restore",
        async ({ body, headers, set, server, request }) => {
          const rlErr = await rateLimit(
            headers,
            socketIpOf({ server, request }),
            "account_restore",
            rl.accountRestore,
          );
          if (rlErr) {
            set.status = 429;
            return rlErr;
          }
          try {
            const claims = await resolveAccountWindowPrincipal(auth, headers.authorization);
            if (!claims) {
              set.status = 401;
              return { error: "unauthorized" };
            }
            const profile = await run(auth.findProfileByIdIncludingTombstoned(claims.profileId));
            if (
              !profile ||
              (claims.pendingDeletion && (profile.accountDeletedAt ?? null) === null)
            ) {
              set.status = 401;
              return { error: "unauthorized" };
            }
            const staleErr = await liveSessionGate(
              "account_restore",
              profile.accountId,
              claims,
              headers.cookie,
            );
            if (staleErr) {
              set.status = 409;
              return staleErr;
            }

            if ((profile.accountDeletedAt ?? null) === null) return { cancelled: false };

            const stepUpToken = body?.step_up_token ?? headers["x-step-up-token"];
            if (!stepUpToken) {
              set.status = 403;
              return { error: "step_up_required" };
            }
            try {
              await run(auth.verifyStepUpForAccountRestore(profile.accountId, stepUpToken));
            } catch (e) {
              if (!isAuthError(e)) throw e;
              set.status = 403;
              const { body: errBody } = handleError(e);
              return { error: "step_up_required", detail: errBody };
            }

            const result = await run(
              withDeletionRecord(records, {
                build: (job: {
                  readonly jobId: string | null;
                  readonly at: number;
                }): DeletionRecord => ({
                  v: 1,
                  kind: "account_deletion_withdrawn",
                  at: job.at,
                  accountId: profile.accountId,
                  jobId: job.jobId,
                }),
                perform: (write) =>
                  accountErasure.cancelErasure(profile.accountId, neverBlocking(write)),
                accepted: (cancelled) => cancelled.cancelled,
                refused: () => false,
              }),
            );
            if (result.cancelled && profile.email.length > 0) {
              await run(
                forkBackground(
                  auth.notifySecurityEventTo(
                    profile.email,
                    "account_deletion_cancelled",
                    "account-deletion-cancelled",
                    { appUrl },
                  ),
                ),
              );
            }
            return { cancelled: result.cancelled };
          } catch (e) {
            const { status, body: errBody } = handleError(e);
            set.status = status;
            return errBody;
          }
        },
        {
          body: t.Optional(t.Object({ step_up_token: t.Optional(t.String()) })),
          response: {
            200: accountRestoreResponse,
            400: errorResponse,
            401: errorResponse,
            403: stepUpRequiredResponse,
            409: errorResponse,
            429: errorResponse,
            500: errorResponse,
          },
          detail: { operationId: "restoreAccount", security: [{ bearerAuth: [] }] },
        },
      )
      .post(
        "/data-link",
        async ({ headers, set, server, request }) => {
          const rlErr = await rateLimit(
            headers,
            socketIpOf({ server, request }),
            "account_data_link",
            rl.accountDeletionStatus,
          );
          if (rlErr) {
            set.status = 429;
            return rlErr;
          }
          try {
            const claims = await resolveAccessTokenPrincipal(auth, headers.authorization);
            if (!claims) {
              set.status = 401;
              return { error: "unauthorized" };
            }
            const profile = await run(auth.findProfileById(claims.profileId));
            if (!profile) {
              set.status = 401;
              return { error: "unauthorized" };
            }
            const staleErr = await liveSessionGate(
              "account_data_link",
              profile.accountId,
              claims,
              headers.cookie,
            );
            if (staleErr) {
              set.status = 409;
              return staleErr;
            }
            let allowed: boolean;
            try {
              allowed = await rl.accountDataLink.check(profile.accountId);
            } catch {
              allowed = false;
            }
            if (!allowed) {
              metricAuthRateLimited("account_data_link");
              set.status = 429;
              return { error: "rate_limited" };
            }
            await run(
              forkBackground(
                Effect.gen(function* () {
                  const email = yield* EmailService;
                  yield* email.send({
                    template: "account-data-link",
                    to: profile.email,
                    data: {
                      instanceName: authConfig.instanceName,
                      url: `${appUrl}/settings#account`,
                    },
                  });
                }).pipe(
                  Effect.catch(() =>
                    Effect.logWarning("account data link not sent", {
                      template: "account-data-link",
                    }),
                  ),
                ),
              ),
            );
            set.status = 202;
            return { sent: true };
          } catch (e) {
            const { status, body: errBody } = handleError(e);
            set.status = status;
            return errBody;
          }
        },
        {
          response: {
            202: t.Object({ sent: t.Literal(true) }),
            400: errorResponse,
            401: errorResponse,
            409: errorResponse,
            429: errorResponse,
            500: errorResponse,
          },
          detail: { operationId: "sendAccountDataLink", security: [{ bearerAuth: [] }] },
        },
      )
      .get(
        "/deletion-status",
        async ({ headers, set, server, request }) => {
          set.headers["cache-control"] = "private, no-store";

          const rlErr = await rateLimit(
            headers,
            socketIpOf({ server, request }),
            "account_deletion_status",
            rl.accountDeletionStatus,
          );
          if (rlErr) {
            set.status = 429;
            return rlErr;
          }
          try {
            const claims = await resolveAccountWindowPrincipal(auth, headers.authorization);
            if (!claims) {
              set.status = 401;
              return { error: "unauthorized" };
            }
            const profile = await run(auth.findProfileByIdIncludingTombstoned(claims.profileId));
            if (
              !profile ||
              (claims.pendingDeletion && (profile.accountDeletedAt ?? null) === null)
            ) {
              set.status = 401;
              return { error: "unauthorized" };
            }
            if ((profile.accountDeletedAt ?? null) === null) return { scheduled: false };
            return await run(accountErasure.getDeletionStatus(profile.accountId));
          } catch (e) {
            const { status, body: errBody } = handleError(e);
            set.status = status;
            return errBody;
          }
        },
        {
          response: {
            200: accountDeletionStatusResponse,
            400: errorResponse,
            401: errorResponse,
            429: errorResponse,
            500: errorResponse,
          },
          detail: { operationId: "getAccountDeletionStatus", security: [{ bearerAuth: [] }] },
        },
      )
  );
}

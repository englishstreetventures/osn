import type { RateLimiterBackend } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { Data, Effect, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import type { AiConfig } from "../lib/ai-worker";
import { dispatchNotice } from "../lib/owner-notice-email";
import type { OwnerChangedInput, OwnerNotices } from "../lib/owner-notice-email";
import {
  type HostRoleChangeResult,
  measureHostResolve,
  metricHostAdded,
  metricHostRemoved,
  metricHostRoleChanged,
  metricHostRunSheetScopeChanged,
} from "../metrics";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { rateLimitMiddlewareByUser } from "../middleware/rate-limit";
import { weddingMember } from "../middleware/wedding-member";
import { weddingOwner } from "../middleware/wedding-owner";
import { decideCapability, LISTEN_CAPABILITY } from "../middleware/wedding-role";
import { weddingSeat } from "../middleware/wedding-seat";
import { runCire } from "../observability";
import { AddHostBody, UpdateHostRoleBody, UpdateRunSheetScopeBody } from "../schemas/host";
import { DELETED_PROFILE } from "../services/account-erasure";
import { drainAiEndings } from "../services/ai-endings";
import { hostsService } from "../services/hosts";
import type {
  HoldsPayoutAccount,
  HostNotFound,
  HostWriteError,
  LastOwner,
  PeopleLimitReached,
  RunSheetScope,
  WeddingRole,
} from "../services/hosts";
import type {
  OsnBlockCheck,
  OsnHandleResolver,
  OsnProfileDisplayResolver,
} from "../services/osn-bridge";
import { type PurgeStopOptions, restoreStopState } from "../services/purge-stop";
import { createWeddingSignals, type WeddingSignals } from "../services/realtime";

const PREFIX = "/api/organiser";

const peopleLimitRefusal = (err: PeopleLimitReached) => ({
  error: "people_limit_reached" as const,
  ...err.peopleLimit,
});

interface HostPersonDto {
  osnProfileId: string;
  handle?: string;
  displayName?: string;
  avatarUrl?: string;
}

interface HostSeatDto extends HostPersonDto {
  hostId: string;
  role: WeddingRole;
  createdAt: number;
  addedByOsnProfileId?: string;
  addedByHandle?: string;
  runSheetScope?: RunSheetScope;
  payoutHolder?: true;
}

const helperScope = (seat: {
  role: WeddingRole;
  runSheetScope: RunSheetScope;
}): { runSheetScope?: RunSheetScope } =>
  seat.role === "helper" ? { runSheetScope: seat.runSheetScope } : {};

const HOLDS_PAYOUT_ACCOUNT = { error: "holds_payout_account" } as const;

function roleChangeFailure(
  err: HostNotFound | LastOwner | HoldsPayoutAccount | PeopleLimitReached | HostWriteError,
): HostRoleChangeResult {
  switch (err._tag) {
    case "HostNotFound":
      return "not_found";
    case "LastOwner":
      return "last_owner";
    case "HoldsPayoutAccount":
      return "holds_payout_account";
    case "PeopleLimitReached":
      return "people_limit_reached";
    case "HostWriteError":
      return "error";
  }
}

class OsnHandleLookupError extends Data.TaggedError("OsnHandleLookupError")<{
  reason: string;
}> {}

class OsnBlockCheckError extends Data.TaggedError("OsnBlockCheckError")<{
  reason: string;
}> {}

const NO_SUCH_HANDLE = { error: "No Musubi account with that handle" } as const;

const notifyOwnerChange = (
  db: Db,
  request: Request,
  notices: OwnerNotices | undefined,
  input: OwnerChangedInput,
): Effect.Effect<void> =>
  notices
    ? dispatchNotice(
        request,
        notices.ownerChanged(input).pipe(Effect.provideService(DbService, db)),
      )
    : Effect.void;

/** What a seat's removal needs to end what its holder lends the wedding. */
export interface HostAiOptions extends AiConfig {
  /** How the restore's stop is read; while it stands, the row waits for the cron. */
  readonly stop: Omit<PurgeStopOptions, "nowMs">;
}

const endLoans = (
  db: Db,
  request: Request,
  { binding, expected, stop }: HostAiOptions,
  seat: { readonly weddingId: string; readonly profileId: string },
): Effect.Effect<void> =>
  expected
    ? dispatchNotice(
        request,
        Effect.suspend(() =>
          restoreStopState({ ...stop, nowMs: Temporal.Now.instant().epochMilliseconds }),
        ).pipe(
          Effect.flatMap(({ stopped }) =>
            stopped ? Effect.void : Effect.asVoid(drainAiEndings(binding, { only: seat })),
          ),
          Effect.provideService(DbService, db),
        ),
      )
    : Effect.void;

/**
 * Seat LISTING — every member (weddingMember). Owners and co-hosts come back in
 * one list, each with their role, so an owner is shown the same way whether
 * they created the wedding or were invited to own it. Changing the list is the
 * write instance below (add, remove or re-role someone: owners only; leave: any
 * seat holder, for their own seat). Split from the mutating routes so the read
 * isn't behind the per-user host-management limiter.
 */
export const createOrganiserHostsReadRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  resolveOsnProfileDisplays?: OsnProfileDisplayResolver,
) =>
  new Elysia({ prefix: PREFIX })
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId", (group) =>
      group.use(weddingMember(db)).get("/hosts", ({ weddingId, weddingIsOwner, set }) => {
        if (!weddingId) {
          set.status = 500;
          return { error: "Internal error" };
        }
        return runCire(
          hostsService.list(weddingId).pipe(
            Effect.provideService(DbService, db),
            Effect.flatMap(({ hosts, total, peopleLimit }) =>
              Effect.gen(function* () {
                const displays = resolveOsnProfileDisplays
                  ? yield* Effect.tryPromise({
                      try: () =>
                        resolveOsnProfileDisplays([
                          ...new Set(
                            hosts.flatMap((h) =>
                              h.addedByOsnProfileId === DELETED_PROFILE
                                ? [h.osnProfileId]
                                : [h.osnProfileId, h.addedByOsnProfileId],
                            ),
                          ),
                        ]),
                      catch: () => null,
                    }).pipe(Effect.orElseSucceed(() => null))
                  : null;
                return {
                  hosts: hosts.map((h) => {
                    const display = displays?.get(h.osnProfileId);
                    const addedBy = displays?.get(h.addedByOsnProfileId);
                    const row: HostSeatDto = {
                      hostId: h.id,
                      osnProfileId: h.osnProfileId,
                      role: h.role,
                      createdAt: h.createdAt.epochMilliseconds,
                      addedByOsnProfileId:
                        h.addedByOsnProfileId === DELETED_PROFILE
                          ? undefined
                          : h.addedByOsnProfileId,
                      ...helperScope(h),
                    };
                    if (display) row.handle = display.handle;
                    if (display?.displayName) row.displayName = display.displayName;
                    if (display?.avatarUrl) row.avatarUrl = display.avatarUrl;
                    if (addedBy) row.addedByHandle = addedBy.handle;
                    if (weddingIsOwner && h.payoutHolder) row.payoutHolder = true;
                    return row;
                  }),
                  total,
                  peopleLimit,
                };
              }),
            ),
            Effect.catchDefect(() =>
              Effect.sync(() => {
                set.status = 500;
                return { error: "Internal error" };
              }),
            ),
          ),
        );
      }),
    );

/**
 * Seat ADD / REMOVE / ROLE CHANGE / LEAVE. Split into its own instance so the
 * per-user rate limiter gates the ARC-sign + S2S handle-resolve amplifier on the
 * add (and the host-management churn on remove) without touching the dashboard
 * reads. The handle is resolved to a profile id server-to-server over ARC; when
 * the bridge is unconfigured the add fails closed with 503 (the same
 * degradation as account-linking).
 *
 * **No one is seated who has a block with the owner adding them**, either way
 * round, asked of osn-api (`either-blocked`) before the write. The refusal is
 * the same 404 as an unknown handle, so it does not say a block exists; a
 * candidate who already holds a seat gets the usual 409 `already_host`
 * instead, as an unblocked one would. The add fails closed: with no block
 * check configured it answers 503 before the handle is resolved, and when
 * osn-api cannot answer the check (down, an error, a timeout) it answers 502
 * and seats no one. Only the adding owner is checked, not the wedding's other
 * owners: owners can be seated without their consent, so checking them would
 * let an owner learn whether two other people have a block.
 *
 * **Host management is owner-only.** Adding a seat at any role, changing a
 * role, setting a helper's run-sheet scope and removing a seat are all
 * `weddingOwner()`: an editor gets 403 `forbidden` for every one of them.
 * Leaving (`DELETE /hosts/me`) is the one exception, behind `weddingSeat()`:
 * any seat holder, a `helper` too, over their own seat only — the route takes
 * no profile id, so it cannot reach anyone else's.
 *
 * Owners are equals. Any owner may seat someone at any role, `owner` included,
 * demote or remove another owner, or step down or leave themselves; what no one
 * may do is leave the wedding with no owner (409 `last_owner`), or take the
 * owner seat of the person who holds the Stripe account its money gifts are
 * paid into (409 `holds_payout_account`, after `last_owner`), each enforced in
 * the writing statement itself.
 *
 * Each write that changed a seat — its role, or a helper's run-sheet scope —
 * then tells the wedding's open tabs (`signals.membersChanged`). A removal and
 * a leave also revoke that member's sockets: they close with 1008 and the tab
 * stops listening. So would a role change to one that may not listen
 * (`LISTEN_CAPABILITY`), which no role is today; any other change leaves their
 * sockets open, since a check could only admit them again.
 */
export const createOrganiserHostsWriteRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  limiter: RateLimiterBackend,
  ai: HostAiOptions,
  resolveOsnProfileByHandle?: OsnHandleResolver,
  osnBlockCheck?: OsnBlockCheck,
  ownerNotices?: OwnerNotices,
  signals: WeddingSignals = createWeddingSignals(undefined),
) =>
  new Elysia({ prefix: PREFIX })
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingOwner(db))
        .use(rateLimitMiddlewareByUser(limiter))
        .post(
          "/hosts",
          { parse: () => ({}) },
          async ({ request, weddingId, osnProfileId, set }) => {
            if (!weddingId || !osnProfileId) {
              set.status = 500;
              return { error: "Internal error" };
            }
            if (!resolveOsnProfileByHandle || !osnBlockCheck) {
              metricHostAdded("disabled");
              set.status = 503;
              return { error: "Adding hosts is not available" };
            }
            const resolveHandle = resolveOsnProfileByHandle;
            const checkBlock = osnBlockCheck;
            const addedByProfileId = osnProfileId;
            const scopedWeddingId = weddingId;

            const raw: unknown = await request.json().catch(() => null);

            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(AddHostBody)(raw);

                const resolution = yield* Effect.tryPromise({
                  try: () => resolveHandle(body.handle),
                  catch: (cause) => new OsnHandleLookupError({ reason: String(cause) }),
                }).pipe(measureHostResolve);
                if (!resolution.ok) {
                  yield* Effect.sync(() => metricHostAdded("handle_not_found", body.role));
                  set.status = 404;
                  return NO_SUCH_HANDLE;
                }

                if (resolution.profileId !== addedByProfileId) {
                  const blocked = yield* Effect.tryPromise({
                    try: () => checkBlock(resolution.profileId, addedByProfileId),
                    catch: (cause) => new OsnBlockCheckError({ reason: String(cause) }),
                  }).pipe(Effect.withSpan("cire.host.block_check"));
                  if (blocked) {
                    const seat = yield* hostsService.authorize(
                      scopedWeddingId,
                      resolution.profileId,
                    );
                    if (seat !== null && seat.hostId !== null) {
                      yield* Effect.sync(() => metricHostAdded("already_host", body.role));
                      set.status = 409;
                      return { error: "already_host" as const };
                    }
                    yield* Effect.sync(() => metricHostAdded("blocked", body.role));
                    set.status = 404;
                    return NO_SUCH_HANDLE;
                  }
                }

                const host = yield* hostsService
                  .add({
                    weddingId: scopedWeddingId,
                    osnProfileId: resolution.profileId,
                    addedByOsnProfileId: addedByProfileId,
                    role: body.role,
                  })
                  .pipe(
                    Effect.tapError((err) =>
                      Effect.sync(() =>
                        metricHostAdded(
                          err._tag === "HostConflict"
                            ? err.reason
                            : err._tag === "PeopleLimitReached"
                              ? "people_limit_reached"
                              : "error",
                          body.role,
                        ),
                      ),
                    ),
                  );

                yield* Effect.sync(() => metricHostAdded("ok", host.role));
                yield* signals.membersChanged(scopedWeddingId, request);
                if (host.role === "owner") {
                  yield* notifyOwnerChange(db, request, ownerNotices, {
                    weddingId: scopedWeddingId,
                    actorOsnProfileId: addedByProfileId,
                    subjectOsnProfileId: host.osnProfileId,
                    change: "added",
                  });
                }
                set.status = 201;
                return {
                  host: {
                    osnProfileId: host.osnProfileId,
                    handle: resolution.handle,
                    role: host.role,
                    createdAt: host.createdAt.epochMilliseconds,
                  },
                  peopleLimit: host.peopleLimit,
                };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTags({
                  SchemaError: () =>
                    Effect.sync(() => {
                      metricHostAdded("error");
                      set.status = 400;
                      return { error: "Missing or invalid fields" };
                    }),
                  HostConflict: (err) =>
                    Effect.sync(() => {
                      set.status = 409;
                      return { error: err.reason };
                    }),
                  PeopleLimitReached: (err) =>
                    Effect.sync(() => {
                      set.status = 409;
                      return peopleLimitRefusal(err);
                    }),
                  OsnHandleLookupError: (err) =>
                    Effect.logError("osn handle lookup failed", { reason: err.reason }).pipe(
                      Effect.flatMap(() =>
                        Effect.sync(() => {
                          metricHostAdded("osn_unavailable");
                          set.status = 502;
                          return { error: "Musubi handle lookup failed" };
                        }),
                      ),
                    ),
                  OsnBlockCheckError: (err) =>
                    Effect.logError("osn block check failed", { reason: err.reason }).pipe(
                      Effect.flatMap(() =>
                        Effect.sync(() => {
                          metricHostAdded("osn_unavailable");
                          set.status = 502;
                          return { error: "Musubi handle lookup failed" };
                        }),
                      ),
                    ),
                  HostWriteError: () =>
                    Effect.sync(() => {
                      set.status = 500;
                      return { error: "Could not add host" };
                    }),
                }),
                Effect.catchDefect(() =>
                  Effect.sync(() => {
                    set.status = 500;
                    return { error: "Internal error" };
                  }),
                ),
              ),
            );
          },
        )
        .put(
          "/hosts/:osnProfileId/role",
          { parse: () => ({}) },
          async ({ request, weddingId, osnProfileId, params, set }) => {
            if (!weddingId || !osnProfileId) {
              set.status = 500;
              return { error: "Internal error" };
            }
            const actorOsnProfileId = osnProfileId;
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(UpdateHostRoleBody)(raw);
                const host = yield* hostsService
                  .setRole({
                    weddingId,
                    osnProfileId: params.osnProfileId,
                    role: body.role,
                    actorOsnProfileId,
                  })
                  .pipe(
                    Effect.tapError((err) =>
                      Effect.sync(() => metricHostRoleChanged(roleChangeFailure(err), body.role)),
                    ),
                  );
                yield* Effect.sync(() => metricHostRoleChanged("ok", host.role));
                if (host.previousRole !== host.role) {
                  yield* signals.membersChanged(
                    weddingId,
                    request,
                    decideCapability(host.role, LISTEN_CAPABILITY).allowed
                      ? []
                      : [host.osnProfileId],
                  );
                }
                if (host.previousRole === "owner" && host.role !== "owner") {
                  yield* notifyOwnerChange(db, request, ownerNotices, {
                    weddingId,
                    actorOsnProfileId,
                    subjectOsnProfileId: host.osnProfileId,
                    change: "demoted",
                    newRole: host.role,
                    subjectSeat: host,
                  });
                } else if (host.previousRole !== "owner" && host.role === "owner") {
                  yield* notifyOwnerChange(db, request, ownerNotices, {
                    weddingId,
                    actorOsnProfileId,
                    subjectOsnProfileId: host.osnProfileId,
                    change: "promoted",
                  });
                }
                return {
                  host: {
                    osnProfileId: host.osnProfileId,
                    role: host.role,
                    createdAt: host.createdAt.epochMilliseconds,
                    ...helperScope(host),
                  },
                  peopleLimit: host.peopleLimit,
                };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTags({
                  SchemaError: () =>
                    Effect.sync(() => {
                      metricHostRoleChanged("error");
                      set.status = 400;
                      return { error: "Missing or invalid fields" };
                    }),
                  HostNotFound: () =>
                    Effect.sync(() => {
                      set.status = 404;
                      return { error: "host_not_found" };
                    }),
                  LastOwner: () =>
                    Effect.sync(() => {
                      set.status = 409;
                      return { error: "last_owner" };
                    }),
                  HoldsPayoutAccount: () =>
                    Effect.sync(() => {
                      set.status = 409;
                      return HOLDS_PAYOUT_ACCOUNT;
                    }),
                  PeopleLimitReached: (err) =>
                    Effect.sync(() => {
                      set.status = 409;
                      return peopleLimitRefusal(err);
                    }),
                  HostWriteError: () =>
                    Effect.sync(() => {
                      set.status = 500;
                      return { error: "Could not change role" };
                    }),
                }),
                Effect.catchDefect(() =>
                  Effect.sync(() => {
                    set.status = 500;
                    return { error: "Internal error" };
                  }),
                ),
              ),
            );
          },
        )
        .put(
          "/hosts/:osnProfileId/run-sheet-scope",
          { parse: () => ({}) },
          async ({ request, weddingId, osnProfileId, params, set }) => {
            if (!weddingId || !osnProfileId) {
              set.status = 500;
              return { error: "Internal error" };
            }
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(UpdateRunSheetScopeBody)(raw);
                const host = yield* hostsService
                  .setRunSheetScope({
                    weddingId,
                    osnProfileId: params.osnProfileId,
                    scope: body.scope,
                  })
                  .pipe(
                    Effect.tapError((err) =>
                      Effect.sync(() =>
                        metricHostRunSheetScopeChanged(
                          err._tag === "HostNotFound"
                            ? "not_found"
                            : err._tag === "NotAHelper"
                              ? "not_a_helper"
                              : "error",
                          body.scope,
                        ),
                      ),
                    ),
                  );
                yield* Effect.sync(() => metricHostRunSheetScopeChanged("ok", host.runSheetScope));
                if (host.changed) yield* signals.membersChanged(weddingId, request);
                return {
                  host: {
                    osnProfileId: host.osnProfileId,
                    role: host.role,
                    runSheetScope: host.runSheetScope,
                  },
                };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTags({
                  SchemaError: () =>
                    Effect.sync(() => {
                      metricHostRunSheetScopeChanged("error");
                      set.status = 400;
                      return { error: "Missing or invalid fields" };
                    }),
                  HostNotFound: () =>
                    Effect.sync(() => {
                      set.status = 404;
                      return { error: "host_not_found" };
                    }),
                  NotAHelper: () =>
                    Effect.sync(() => {
                      set.status = 409;
                      return { error: "not_a_helper" };
                    }),
                  HostWriteError: () =>
                    Effect.sync(() => {
                      set.status = 500;
                      return { error: "Could not change what they see" };
                    }),
                }),
                Effect.catchDefect(() =>
                  Effect.sync(() => {
                    set.status = 500;
                    return { error: "Internal error" };
                  }),
                ),
              ),
            );
          },
        )
        .delete("/hosts/:osnProfileId", ({ request, weddingId, osnProfileId, params, set }) => {
          if (!weddingId || !osnProfileId) {
            set.status = 500;
            return { error: "Internal error" };
          }
          return runCire(
            hostsService
              .remove({
                weddingId,
                osnProfileId: params.osnProfileId,
                withPeopleLimit: true,
                aiExpected: ai.expected,
              })
              .pipe(
                Effect.provideService(DbService, db),
                Effect.tap(() => Effect.sync(() => metricHostRemoved("ok", "owner"))),
                Effect.tap(({ removed }) =>
                  removed
                    ? signals.membersChanged(weddingId, request, [params.osnProfileId])
                    : Effect.void,
                ),
                Effect.tap(({ removed }) =>
                  removed?.role === "owner"
                    ? notifyOwnerChange(db, request, ownerNotices, {
                        weddingId,
                        actorOsnProfileId: osnProfileId,
                        subjectOsnProfileId: params.osnProfileId,
                        change: "removed",
                        subjectSeat: removed,
                      })
                    : Effect.void,
                ),
                Effect.tap(({ removed }) =>
                  removed
                    ? endLoans(db, request, ai, { weddingId, profileId: params.osnProfileId })
                    : Effect.void,
                ),
                Effect.map(({ peopleLimit }) => ({
                  removed: true,
                  osnProfileId: params.osnProfileId,
                  peopleLimit,
                })),
                Effect.catchTags({
                  LastOwner: () =>
                    Effect.sync(() => {
                      metricHostRemoved("last_owner", "owner");
                      set.status = 409;
                      return { error: "last_owner" };
                    }),
                  HoldsPayoutAccount: () =>
                    Effect.sync(() => {
                      metricHostRemoved("holds_payout_account", "owner");
                      set.status = 409;
                      return HOLDS_PAYOUT_ACCOUNT;
                    }),
                  HostWriteError: () =>
                    Effect.sync(() => {
                      metricHostRemoved("error", "owner");
                      set.status = 500;
                      return { error: "Could not remove host" };
                    }),
                }),
                Effect.catchDefect(() =>
                  Effect.sync(() => {
                    set.status = 500;
                    return { error: "Internal error" };
                  }),
                ),
              ),
          );
        }),
    )
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingSeat(db))
        .use(rateLimitMiddlewareByUser(limiter))
        .delete("/hosts/me", ({ request, weddingId, osnProfileId, set }) => {
          if (!weddingId || !osnProfileId) {
            set.status = 500;
            return { error: "Internal error" };
          }
          return runCire(
            hostsService.remove({ weddingId, osnProfileId, aiExpected: ai.expected }).pipe(
              Effect.provideService(DbService, db),
              Effect.tap(() => Effect.sync(() => metricHostRemoved("ok", "self"))),
              Effect.tap(({ removed }) =>
                removed ? signals.membersChanged(weddingId, request, [osnProfileId]) : Effect.void,
              ),
              Effect.tap(({ removed }) =>
                removed?.role === "owner"
                  ? notifyOwnerChange(db, request, ownerNotices, {
                      weddingId,
                      actorOsnProfileId: osnProfileId,
                      subjectOsnProfileId: osnProfileId,
                      change: "removed",
                    })
                  : Effect.void,
              ),
              Effect.tap(({ removed }) =>
                removed
                  ? endLoans(db, request, ai, { weddingId, profileId: osnProfileId })
                  : Effect.void,
              ),
              Effect.as({ left: true }),
              Effect.catchTags({
                LastOwner: () =>
                  Effect.sync(() => {
                    metricHostRemoved("last_owner", "self");
                    set.status = 409;
                    return { error: "last_owner" };
                  }),
                HoldsPayoutAccount: () =>
                  Effect.sync(() => {
                    metricHostRemoved("holds_payout_account", "self");
                    set.status = 409;
                    return HOLDS_PAYOUT_ACCOUNT;
                  }),
                HostWriteError: () =>
                  Effect.sync(() => {
                    metricHostRemoved("error", "self");
                    set.status = 500;
                    return { error: "Could not leave this wedding" };
                  }),
              }),
              Effect.catchDefect(() =>
                Effect.sync(() => {
                  set.status = 500;
                  return { error: "Internal error" };
                }),
              ),
            ),
          );
        }),
    );

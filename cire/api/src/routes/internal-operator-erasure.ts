import { timingSafeEqualString } from "@shared/crypto/timing-safe";
import {
  type DeletionRecord,
  type DeletionRecordStore,
  missingDeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { Effect, Option, Schema } from "effect";
import { Elysia, type HTTPHeaders } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { getClientIp, isUnresolvedIp } from "../lib/client-ip";
import {
  erasureOutcome,
  instrumentDeletionRecords,
  runToTheEnd,
  settleDeletionRecord,
} from "../lib/deletion-records";
import { deleteRecordedListing } from "../lib/listing-delete";
import { type RunSecret, runSecretFor } from "../lib/run-secret";
import { metricOperatorErasure } from "../metrics";
import type { OperatorErasureResult } from "../metrics";
import { runCire } from "../observability";
import {
  accountErasureService,
  answeredDeletes,
  erasureProgress,
  moneyGiftsPageOf,
} from "../services/account-erasure";
import { linkOrigin } from "../services/account-export";
import { accountRemovalService, MAX_LISTED_HOLDS } from "../services/account-removal";
import type { createDirectoryService } from "../services/directory";
import type { AssetsBucket } from "../services/invite-assets";
import type { OsnAccountResolution, OsnRemovalBridge } from "../services/osn-bridge";
import type { WeddingSignals } from "../services/realtime";

const PREFIX = "/internal";

/** The shortest secret the route accepts; a shorter one leaves it off (503). */
export const MIN_OPERATOR_ERASURE_SECRET_LENGTH = 32;

/**
 * Most profile ids one call may name: an account holds 5 unless an operator
 * raised its cap (`accounts.max_profiles`, osn/db), and each is one call to
 * osn-api, inside the 50 subrequests a Worker invocation may make on Workers
 * Free with the record's writes.
 */
export const MAX_OPERATOR_PROFILE_IDS = 20;

const MAX_LOOKUPS_IN_FLIGHT = 4;

const ProfileId = Schema.String.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^usr_[A-Za-z0-9_]+$/),
);

const EraseBody = Schema.Struct({
  profileIds: Schema.Array(ProfileId).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_OPERATOR_PROFILE_IDS),
  ),
  choices: Schema.optional(Schema.Record(Schema.String, Schema.Literal("delete"))),
  deleteEverything: Schema.optional(Schema.Boolean),
});

const DeleteListingBody = Schema.Struct({
  listingId: Schema.String.check(Schema.isPattern(/^dv_[A-Za-z0-9_-]{1,124}$/)),
});

const MAX_CHOICES = 101;
const MAX_ACTION_ID = 128;

const answersInBounds = (choices: Readonly<Record<string, "delete">> | undefined): boolean => {
  const ids = Object.keys(choices ?? {});
  return ids.length <= MAX_CHOICES && ids.every((id) => id.length <= MAX_ACTION_ID);
};

export interface OperatorErasureRouteOptions {
  /** The bearer the operator presents; absent, or too short, both routes answer 503. */
  readonly secret: RunSecret;
  /** Per-IP limiter for refused callers (fail-closed on an unresolved IP). */
  readonly limiter: RateLimiterBackend;
  /** osn-api's account lookup; absent (no ARC key), the route answers 503. */
  readonly bridge?: OsnRemovalBridge;
  /** The organiser portal, where each kept wedding's Money gifts page is. */
  readonly organiserOrigin: string;
  /** Where each erasure is recorded before it runs; absent, every call answers 503. */
  readonly deletionRecords?: DeletionRecordStore;
  /** The realtime hub's signals, to close the person's sockets on each wedding they left. */
  readonly signals?: WeddingSignals;
  /** Whether the Musubi AI Worker is expected here (`aiExpected`), so each seat that goes is queued for it. */
  readonly aiExpected: boolean;
  readonly directoryService: ReturnType<typeof createDirectoryService>;
  /** `cire-assets` R2 binding, which holds a listing's photos. */
  readonly assets?: AssetsBucket | undefined;
}

type SetStatus = { status?: number | string; headers: HTTPHeaders };

const BEARER = "Bearer ";

const bearer = (header: string | null): string | null =>
  header?.startsWith(BEARER) ? header.slice(BEARER.length) : null;

type Resolved =
  | { readonly ok: true; readonly accountId: string }
  | { readonly ok: false; readonly result: "unknown_account" | "several_accounts" | "unavailable" };

async function accountOf(
  bridge: OsnRemovalBridge,
  profileIds: ReadonlyArray<string>,
): Promise<Resolved> {
  try {
    const batches = Array.from(
      { length: Math.ceil(profileIds.length / MAX_LOOKUPS_IN_FLIGHT) },
      (_, i) => profileIds.slice(i * MAX_LOOKUPS_IN_FLIGHT, (i + 1) * MAX_LOOKUPS_IN_FLIGHT),
    );
    const answers = await batches.reduce<Promise<OsnAccountResolution[]>>(
      (chain, batch) =>
        chain.then(async (done) => [
          ...done,
          ...(await Promise.all(batch.map((id) => bridge.resolveAccount(id)))),
        ]),
      Promise.resolve([]),
    );
    let accountId: string | null = null;
    for (const answer of answers) {
      if (!answer.ok) return { ok: false, result: "unknown_account" };
      if (accountId !== null && answer.accountId !== accountId) {
        return { ok: false, result: "several_accounts" };
      }
      accountId = answer.accountId;
    }
    return accountId === null ? { ok: false, result: "unknown_account" } : { ok: true, accountId };
  } catch {
    return { ok: false, result: "unavailable" };
  }
}

/**
 * What an operator does in Cire at a person's written request, under one bearer
 * the operator puts on the Worker for a run and deletes after:
 *
 *   POST /internal/erase-cire-data        — a payout account holder's data, all but the held seat
 *   POST /internal/delete-vendor-listing  — a listing, as its own organisation's delete takes it
 *
 * Both check the bearer before they read a body, and record the deletion before
 * they write it. A listing goes whoever owns it, or nobody; one whose claim waits
 * is refused, since an operator settles that first.
 */
export const createInternalOperatorErasureRoutes = (
  db: Db,
  {
    secret: runSecret,
    limiter,
    bridge,
    organiserOrigin,
    deletionRecords,
    signals,
    aiExpected,
    directoryService,
    assets,
  }: OperatorErasureRouteOptions,
) => {
  const store = deletionRecords ?? missingDeletionRecordStore();
  const records = instrumentDeletionRecords(store);
  const origin = linkOrigin(organiserOrigin);

  const answer = <A>(set: SetStatus, status: number, result: OperatorErasureResult, body: A): A => {
    metricOperatorErasure(result);
    set.status = status;
    return body;
  };

  const refusedCaller = async (request: Request, set: SetStatus) => {
    const secret = runSecretFor(runSecret, request);
    if (!secret || secret.length < MIN_OPERATOR_ERASURE_SECRET_LENGTH) {
      return answer(set, 503, "disabled", { error: "unavailable" });
    }
    const presented = bearer(request.headers.get("authorization"));
    if (presented && timingSafeEqualString(secret, presented)) return null;
    const ip = getClientIp(request.headers);
    if (isUnresolvedIp(ip) || !(await limiter.check(ip))) {
      set.headers["retry-after"] = "60";
      return answer(set, 429, "unauthorised", { error: "Too many requests" });
    }
    return answer(set, 401, "unauthorised", { error: "unauthorised" });
  };

  const eraseRoutes = new Elysia({ prefix: PREFIX }).post(
    "/erase-cire-data",
    { parse: () => ({}) },
    async ({ request, set }) => {
      const refused = await refusedCaller(request, set);
      if (refused) return refused;

      const raw: unknown = await request.json().catch(() => null);
      const decoded = Schema.decodeUnknownOption(EraseBody)(raw);
      if (Option.isNone(decoded) || !answersInBounds(decoded.value.choices)) {
        return answer(set, 400, "invalid", { error: "invalid_request" });
      }
      const body = decoded.value;
      const profileIds = [...new Set(body.profileIds)];

      if (!bridge) return answer(set, 503, "unavailable", { error: "unavailable" });
      const resolved = await accountOf(bridge, profileIds);
      if (!resolved.ok) {
        const status = { unknown_account: 404, several_accounts: 409, unavailable: 503 }[
          resolved.result
        ];
        return answer(set, status, resolved.result, { error: resolved.result });
      }
      const { accountId } = resolved;
      const failed = Effect.sync(() => answer(set, 500, "error", { error: "internal_error" }));

      return runCire(
        Effect.gen(function* () {
          const actions = yield* accountErasureService.soleOwnerChoices(profileIds);
          const unanswered = actions.filter(
            (action) => !body.deleteEverything && body.choices?.[action.id] !== "delete",
          );
          if (unanswered.length > 0) {
            yield* Effect.logInfo("operator erasure refused: open actions").pipe(
              Effect.annotateLogs({ unanswered: unanswered.length }),
            );
            return answer(set, 409, "open_actions", {
              error: "open_actions",
              openActions: unanswered,
            });
          }

          const erasure = {
            v: 1,
            kind: "cire_data_erased",
            at: Temporal.Now.instant().epochMilliseconds,
            accountId,
            profileIds,
            deleteEverything: body.deleteEverything === true,
            deleteActions: actions.map((action) => action.id),
          } as const satisfies DeletionRecord;
          const recorded = yield* records
            .write(erasure)
            .pipe(Effect.catchTag("DeletionRecordWriteError", () => Effect.succeed(null)));
          if (!recorded) {
            return answer(set, 503, "not_recorded", { error: "deletion_not_recorded" });
          }

          const progress = erasureProgress();
          const { result, owned, lowerSeatWeddings } = yield* accountErasureService
            .eraseWithOutcomes(
              {
                accountId,
                profileIds,
                scope: "all_but_payout",
                answeredDeletes: answeredDeletes(body.choices, body.deleteEverything),
                aiExpected,
              },
              progress,
            )
            .pipe(
              Effect.onError(() =>
                settleDeletionRecord(records, recorded, {
                  ...erasure,
                  outcome: erasureOutcome(progress, false),
                }),
              ),
            );
          yield* settleDeletionRecord(records, recorded, {
            ...erasure,
            outcome: erasureOutcome(progress, result.status === "done"),
          });

          const held = yield* accountRemovalService.payoutHolds(profileIds, MAX_LISTED_HOLDS + 1);
          if (signals) {
            const kept = new Set(held.map((row) => row.weddingId));
            const touched = new Set([...owned.map((o) => o.weddingId), ...lowerSeatWeddings]);
            for (const weddingId of touched) {
              yield* signals.membersChanged(
                weddingId,
                request,
                kept.has(weddingId) ? [] : profileIds,
              );
            }
          }

          if (result.status === "not_finished") {
            yield* Effect.logInfo("operator erasure: not finished");
            return answer(set, 202, "not_finished", {
              status: "not_finished" as const,
              profiles: profileIds.length,
            });
          }
          const keptSeats = held.slice(0, MAX_LISTED_HOLDS).map(({ weddingId, name }) => ({
            weddingId,
            name,
            moneyGifts: origin ? moneyGiftsPageOf(origin, weddingId) : null,
          }));
          yield* Effect.logInfo("operator erasure: done").pipe(
            Effect.annotateLogs({ keptSeats: keptSeats.length, keptItems: result.kept.length }),
          );
          return answer(set, 200, "done", {
            status: "done" as const,
            profiles: profileIds.length,
            keptSeats,
            keptSeatsMore: held.length > MAX_LISTED_HOLDS,
            kept: result.kept,
          });
        }).pipe(
          Effect.provideService(DbService, db),
          Effect.withSpan("cire.operator_erasure.erase"),
          Effect.catch((err) =>
            Effect.logError("operator erasure failed").pipe(
              Effect.annotateLogs({ tag: err._tag }),
              Effect.andThen(failed),
            ),
          ),
          Effect.catchDefect(() =>
            Effect.logError("operator erasure failed").pipe(Effect.andThen(failed)),
          ),
        ),
      );
    },
  );

  return eraseRoutes.post(
    "/delete-vendor-listing",
    { parse: () => ({}) },
    async ({ request, set }) => {
      const refused = await refusedCaller(request, set);
      if (refused) return refused;

      const raw: unknown = await request.json().catch(() => null);
      const decoded = Schema.decodeUnknownOption(DeleteListingBody)(raw);
      if (Option.isNone(decoded)) {
        return answer(set, 400, "invalid", { error: "invalid_request" });
      }
      const { listingId } = decoded.value;
      const refuse = (status: number, result: OperatorErasureResult, error: string) =>
        Effect.sync(() => answer(set, status, result, { error }));
      const failed = (cause: unknown) =>
        Effect.logError("operator listing delete failed", { reason: String(cause) }).pipe(
          Effect.andThen(refuse(500, "error", "internal_error")),
        );

      return runToTheEnd(
        request,
        deleteRecordedListing(request, { deletionRecords: store, assets }, (beforeWrite) =>
          directoryService.deleteListingForOperator(listingId, { beforeWrite }),
        ).pipe(
          Effect.andThen(Effect.sync(() => answer(set, 200, "done", { deleted: true }))),
          Effect.provideService(DbService, db),
          Effect.withSpan("cire.operator_erasure.delete_listing"),
          Effect.catchTags({
            ListingNotFound: () => refuse(404, "unknown_listing", "listing_not_found"),
            ListingAwaitingConfirmation: () =>
              refuse(409, "claim_waiting", "listing_awaiting_confirmation"),
            DeletionRecordWriteError: () => refuse(503, "not_recorded", "deletion_not_recorded"),
            DeletionRecordRefused: failed,
          }),
          Effect.catchDefect(failed),
        ),
      );
    },
  );
};

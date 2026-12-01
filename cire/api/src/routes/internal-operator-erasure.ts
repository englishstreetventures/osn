import { timingSafeEqualString } from "@shared/crypto/timing-safe";
import {
  type DeletionRecord,
  type DeletionRecordStore,
  missingDeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect, Option, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { getClientIp, isUnresolvedIp } from "../lib/client-ip";
import {
  erasureOutcome,
  instrumentDeletionRecords,
  settleDeletionRecord,
} from "../lib/deletion-records";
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
import type { OsnAccountResolution, OsnRemovalBridge } from "../services/osn-bridge";
import type { WeddingSignals } from "../services/realtime";

/**
 * An operator erases a person's Cire data at their written request, all but
 * each owner seat whose profile holds a live wedding's payout account beside
 * another owner (`wiki/compliance/dsar.md`, the payout-account paragraph under
 * Art. 17): `POST /internal/erase-cire-data`. The person does not sign in.
 *
 * **Who may call it.** A bearer secret, `CIRE_OPERATOR_ERASURE_SECRET`,
 * compared in constant time. The operator puts a fresh one on the Worker for a
 * run and deletes it after, so between runs the route answers 503: an absent
 * secret, or one shorter than {@link MIN_OPERATOR_ERASURE_SECRET_LENGTH}
 * characters, leaves it off, never open. Only a refused caller spends the
 * per-IP limiter, as on the organiser-session revoke. Mounted before the CSRF
 * origin guard: the call comes from a terminal, with no browser `Origin`.
 *
 * **Whose data.** The body names the account's profile ids, from osn-api's own
 * records; osn-api, asked fresh for each, must know every one and place them
 * all in one account, which this call never takes from the body. A profile
 * the body leaves out keeps its seats: its owner seat reads as another owner
 * beside the ones named, so the erasure keeps more, never another person's.
 * The answer counts the profiles erased, for the operator to check against
 * the account's.
 *
 * **What it asks first.** As "Remove my Cire data": each live wedding the
 * account alone owns needs `delete` in `choices`, or `deleteEverything`; until
 * then it answers 409 `open_actions`, naming each, and writes nothing. Then
 * the request is recorded outside the database (`lib/deletion-records.ts`), or
 * refused with 503 and nothing erased.
 *
 * **What it does.** One call of the account erasure with the `all_but_payout`
 * scope (`services/account-erasure.ts`): everything an account's erasure takes,
 * organiser sessions, guest account links and vendor listing claims included,
 * but each held seat, with its notice row and the wedding's record of who
 * holds its account. Past three owned weddings or 200 seats below owner it
 * answers 202 `not_finished`, and the operator calls again with the same body.
 * Done, it names each wedding whose seat it kept, with its Money gifts page,
 * where the person hands money gifts to another owner or disconnects the
 * account. No owner is emailed, as for an account's erasure; each wedding a
 * seat went from re-reads its members, and the person's sockets there close.
 *
 * Logs and the metric carry counts and outcomes, never an id or a name.
 */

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

/** osn-api lookups one call has in flight at once. */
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
  /**
   * The person's answer to each wedding they alone own, by action id; `delete`
   * is the one there is. Its keys are bounded after the decode
   * ({@link answersInBounds}): a record's key check does not refuse.
   */
  choices: Schema.optional(Schema.Record(Schema.String, Schema.Literal("delete"))),
  /** Answers every wedding they alone own `delete`. */
  deleteEverything: Schema.optional(Schema.Boolean),
});

/** Most answers one call may carry, and the longest action id: the preview's own bounds. */
const MAX_CHOICES = 101;
const MAX_ACTION_ID = 128;

const answersInBounds = (choices: Readonly<Record<string, "delete">> | undefined): boolean => {
  const ids = Object.keys(choices ?? {});
  return ids.length <= MAX_CHOICES && ids.every((id) => id.length <= MAX_ACTION_ID);
};

export interface OperatorErasureRouteOptions {
  /** The bearer the operator presents; absent, or too short, the route answers 503. */
  readonly secret: string | null;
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
}

type SetStatus = { status?: number | string; headers: Record<string, string | number> };

const BEARER = "Bearer ";

/** The token of an `Authorization: Bearer <token>` header, exactly as sent, or null. */
const bearer = (header: string | null): string | null =>
  header?.startsWith(BEARER) ? header.slice(BEARER.length) : null;

/** The one account every profile belongs to, or why there is none. */
type Resolved =
  | { readonly ok: true; readonly accountId: string }
  | { readonly ok: false; readonly result: "unknown_account" | "several_accounts" | "unavailable" };

async function accountOf(
  bridge: OsnRemovalBridge,
  profileIds: ReadonlyArray<string>,
): Promise<Resolved> {
  try {
    // A few at a time: a Worker holds six connections open, and each lookup's
    // own 5-second limit starts when it is called.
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
    // The body names at least one profile, so an account answered.
    return accountId === null ? { ok: false, result: "unknown_account" } : { ok: true, accountId };
  } catch {
    return { ok: false, result: "unavailable" };
  }
}

export const createInternalOperatorErasureRoutes = (
  db: Db,
  {
    secret,
    limiter,
    bridge,
    organiserOrigin,
    deletionRecords,
    signals,
  }: OperatorErasureRouteOptions,
) => {
  const records = instrumentDeletionRecords(deletionRecords ?? missingDeletionRecordStore());
  const origin = linkOrigin(organiserOrigin);

  const answer = <A>(set: SetStatus, status: number, result: OperatorErasureResult, body: A): A => {
    metricOperatorErasure(result);
    set.status = status;
    return body;
  };

  return new Elysia({ prefix: PREFIX }).post(
    "/erase-cire-data",
    async ({ request, set }) => {
      if (!secret || secret.length < MIN_OPERATOR_ERASURE_SECRET_LENGTH) {
        return answer(set, 503, "disabled", { error: "unavailable" });
      }
      const presented = bearer(request.headers.get("authorization"));
      if (!presented || !timingSafeEqualString(secret, presented)) {
        const ip = getClientIp(request.headers);
        if (isUnresolvedIp(ip) || !(await limiter.check(ip))) {
          set.headers["retry-after"] = "60";
          return answer(set, 429, "unauthorised", { error: "Too many requests" });
        }
        return answer(set, 401, "unauthorised", { error: "unauthorised" });
      }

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
          // Every wedding the account alone owns needs its answer, on the rows
          // as they stand now, as "Remove my Cire data" asks it.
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

          // Recorded outside the database before anything is erased, or
          // refused with nothing erased.
          const erasure = {
            v: 1,
            kind: "cire_data_erased",
            at: Date.now(),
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
              },
              progress,
            )
            .pipe(
              // A failure, a defect or an interruption: what the call did
              // before it stopped, and the batch it had sent.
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

          // The weddings it kept an owner seat on, one more than the answer
          // names, to tell there are more.
          const held = yield* accountRemovalService.payoutHolds(profileIds, MAX_LISTED_HOLDS + 1);
          // Each wedding a seat went from: its open tabs re-read their members,
          // and the person's own sockets close, except where they still hold
          // an owner seat.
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
    // Sentinel parse hook: the body is read by hand once the secret checks.
    { parse: () => ({}) },
  );
};

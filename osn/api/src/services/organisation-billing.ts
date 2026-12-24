import { organisationBillingForgets, organisations } from "@osn/db/schema";
import { Db, type DbService } from "@osn/db/service";
import { commitBatch } from "@shared/db-utils";
import type { Temporal } from "@shared/temporal";
import { and, asc, eq, isNotNull, isNull, notExists, sql, type SQL } from "drizzle-orm";
import { Duration, Effect, Schema } from "effect";

import { bound } from "../lib/bound";
import { fromEpochSeconds, now, toEpochSeconds } from "../lib/clock";
import {
  metricOrgBillingForgets,
  type OrgBillingForgetOutcome,
  safeErrorSummary,
} from "../metrics";

/**
 * The Worker's answer to `forget`, as `shared/billing-worker/src/service.ts`
 * states it. An RPC answer is untyped at run time, so the drain decodes it
 * all the same before it reads a field.
 */
export type ForgetReply =
  | { readonly ok: true; readonly forgotten: boolean }
  | { readonly ok: false; readonly error: string };

/** The Worker's `forget`, as osn-api calls it over the binding. */
export interface OrganisationBillingBinding {
  forget(ref: string): Promise<ForgetReply>;
}

/** How this tier reaches the billing Worker. */
export interface OrganisationBillingConfig {
  /** The `BILLING` binding, or the local billing Worker; null when neither is there. */
  readonly binding: OrganisationBillingBinding | null;
  /** The origin of `OSN_ISSUER_URL`; null when it is unset or not an http(s) URL. */
  readonly issuerOrigin: string | null;
  /** A deployed tier (`OSN_ENV` set and not `local`), where a missing binding is logged as an error. */
  readonly deployed: boolean;
  /** How long one `forget` may take before it counts as failed. */
  readonly timeoutMs: number;
}

const FORGET_TIMEOUT_MS = 10_000;

/**
 * Most rows one pass sends. Each call is one of the 32 Worker invocations a
 * request may make over service bindings; the D1 cost is one read and one
 * batch whatever the count.
 */
export const FORGETS_PER_PASS = 8;

/**
 * Of a pass's rows, how many are kept for rows that have failed before, so a
 * queue full of new rows never starves a retry. Slots no failed row needs go
 * to never-failed rows.
 */
export const FAILED_SLOTS = 2;

const MAX_PASSES_CEILING = 3;

/**
 * The cron's pass cap from `OSN_BILLING_FORGET_MAX_PASSES`: 1 when unset,
 * `"invalid"` (and the caller uses 1) when not a whole number from 1 to
 * {@link MAX_PASSES_CEILING}. One pass is 2 D1 queries, which is what Workers
 * Free's 50 a cron run leaves room for (`wiki/shared/free-tier-limits.md`).
 */
export const billingForgetMaxPasses = (raw: string | undefined): number | "invalid" => {
  if (raw === undefined || raw.trim() === "") return 1;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= MAX_PASSES_CEILING
    ? parsed
    : "invalid";
};

const CONCURRENCY = 4;

/** No binding and no issuer: nothing is ever called. What a test or a caller with no billing passes. */
export const NO_ORGANISATION_BILLING: OrganisationBillingConfig = {
  binding: null,
  issuerOrigin: null,
  deployed: false,
  timeoutMs: FORGET_TIMEOUT_MS,
};

/** The variables {@link organisationBillingConfig} reads. */
export interface OrganisationBillingEnv {
  readonly OSN_ENV?: string;
  readonly OSN_ISSUER_URL?: string;
}

/**
 * This tier's billing settings. The issuer is `OSN_ISSUER_URL` as given, with
 * no default on any tier: a reference built from a default would name no
 * customer the Worker holds, which it answers `forgotten: false`, and the row
 * would go with the customer still there.
 */
export function organisationBillingConfig(
  env: OrganisationBillingEnv,
  binding: OrganisationBillingBinding | null,
): OrganisationBillingConfig {
  return {
    binding,
    issuerOrigin: issuerOriginOf(env.OSN_ISSUER_URL),
    deployed: !!env.OSN_ENV && env.OSN_ENV !== "local",
    timeoutMs: FORGET_TIMEOUT_MS,
  };
}

function issuerOriginOf(issuer: string | undefined): string | null {
  if (issuer === undefined || !URL.canParse(issuer)) return null;
  const url = new URL(issuer);
  return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
}

/** The Worker's customer reference for an organisation: `<issuer origin>:<organisation id>`. */
export const billingRef = (issuerOrigin: string, orgId: string): string =>
  `${issuerOrigin}:${orgId}`;

/**
 * The statement that queues the billing forget of every organisation `which`
 * selects. The deleting batch runs it just before the statement that deletes
 * those organisations, on the same condition, so it names exactly the
 * organisations that go. A row already queued for the same id is queued
 * again: its `queued_at` becomes this deletion's and its failure stamp is
 * cleared, so a drain whose call was out meanwhile, which clears and stamps
 * only the `(organisation_id, queued_at)` pairs it read, leaves it for the
 * next pass.
 */
export const queueBillingForgets = (
  db: DbService["db"],
  which: SQL | undefined,
  at: Temporal.Instant,
) =>
  db
    .insert(organisationBillingForgets)
    .select(
      db
        .select({
          organisationId: sql<string>`${organisations.id}`.as("organisation_id"),
          queuedAt: bound(toEpochSeconds(at), organisationBillingForgets.queuedAt),
          failedAt: bound(null, organisationBillingForgets.failedAt),
        })
        .from(organisations)
        .where(which),
    )
    .onConflictDoUpdate({
      target: organisationBillingForgets.organisationId,
      set: { queuedAt: sql`excluded.queued_at`, failedAt: null },
    });

const ErrorTag = Schema.String.check(Schema.isPattern(/^[a-z_]{1,40}$/));

const ForgetAnswer = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), forgotten: Schema.Boolean }),
  Schema.Struct({ ok: Schema.Literal(false), error: ErrorTag }),
]);

class OutsideContract {
  readonly error = "answer_outside_contract";
}

interface Queued {
  readonly orgId: string;
  readonly queuedAt: number;
}

interface Sent extends Queued {
  readonly outcome: Exclude<OrgBillingForgetOutcome, "not_configured">;
}

const stillQueued = (rows: readonly Queued[]): SQL =>
  sql`(${organisationBillingForgets.organisationId}, ${organisationBillingForgets.queuedAt}) IN (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(${JSON.stringify(rows.map((row) => [row.orgId, row.queuedAt]))}))`;

/**
 * What one pass did: rows it called for, rows the Worker answered `ok: true`
 * for (each deleted, unless queued again meanwhile), and rows it left.
 */
export interface DrainResult {
  readonly called: number;
  readonly cleared: number;
  readonly kept: number;
}

const NOTHING: DrainResult = { called: 0, cleared: 0, kept: 0 };

const forgetOne = (
  binding: OrganisationBillingBinding,
  issuerOrigin: string,
  timeoutMs: number,
  row: Queued,
  at: Temporal.Instant,
): Effect.Effect<Sent> => {
  const ageHours = Math.max(0, Math.floor(fromEpochSeconds(row.queuedAt).until(at).total("hours")));
  return Effect.tryPromise({
    try: () => binding.forget(billingRef(issuerOrigin, row.orgId)),
    catch: (cause) => cause,
  }).pipe(
    Effect.timeoutOrElse({
      duration: Duration.millis(timeoutMs),
      orElse: () => Effect.fail(new Error("forget timed out")),
    }),
    Effect.flatMap((raw) =>
      Schema.decodeUnknownEffect(ForgetAnswer)(raw).pipe(
        Effect.mapError(() => new OutsideContract()),
      ),
    ),
    Effect.matchEffect({
      onFailure: (cause) =>
        Effect.logWarning("org.billing forget failed", {
          outcome: "failed",
          age_hours: ageHours,
          ...(cause instanceof OutsideContract ? { error: cause.error } : safeErrorSummary(cause)),
        }).pipe(Effect.as<Sent>({ ...row, outcome: "failed" })),
      onSuccess: (answer) => {
        if (answer.ok) {
          return Effect.succeed<Sent>({
            ...row,
            outcome: answer.forgotten ? "forgotten" : "none_held",
          });
        }
        if (answer.error === "unavailable") {
          return Effect.logWarning("org.billing forget failed", {
            outcome: "unavailable",
            error: answer.error,
            age_hours: ageHours,
          }).pipe(Effect.as<Sent>({ ...row, outcome: "unavailable" }));
        }
        return Effect.logError("org.billing forget refused", {
          outcome: "refused",
          error: answer.error,
          age_hours: ageHours,
        }).pipe(Effect.as<Sent>({ ...row, outcome: "refused" }));
      },
    }),
    Effect.tap(({ outcome }) => Effect.sync(() => metricOrgBillingForgets(outcome, 1))),
    Effect.withSpan("org.billing.forget"),
  );
};

/**
 * One pass over the queue: up to {@link FORGETS_PER_PASS} rows whose
 * organisation no longer exists (`only`: that organisation's row alone), the
 * least recently queued of those that never failed and, in up to
 * {@link FAILED_SLOTS} slots, the least recently failed. Calls `forget` for each,
 * {@link CONCURRENCY} at once, then in one batch deletes the rows the Worker
 * answered `ok: true` for and stamps `failed_at` on the rest, each only while
 * its `queued_at` is still the one read: a row queued again during the calls
 * is left as the new deletion wrote it. With no binding
 * or no issuer it calls nothing and every row stays. Never fails: an error is
 * logged and the rows stay.
 */
export const drainOrganisationBilling = (
  config: OrganisationBillingConfig,
  options: { readonly now?: Temporal.Instant; readonly only?: string } = {},
): Effect.Effect<DrainResult, never, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const at = options.now ?? now();
    const q = organisationBillingForgets;
    const waiting = (failed: boolean, limit: number, alias: string) =>
      db
        .select({ orgId: q.organisationId, queuedAt: q.queuedAt, failedAt: q.failedAt })
        .from(q)
        .where(
          and(
            failed ? isNotNull(q.failedAt) : isNull(q.failedAt),
            options.only === undefined ? undefined : eq(q.organisationId, options.only),
            notExists(
              db
                .select({ one: sql`1` })
                .from(organisations)
                .where(eq(organisations.id, q.organisationId)),
            ),
          ),
        )
        .orderBy(asc(q.failedAt), asc(q.queuedAt))
        .limit(limit)
        .as(alias);
    const read = yield* Effect.tryPromise(() =>
      db
        .select()
        .from(waiting(false, FORGETS_PER_PASS, "never_failed"))
        .unionAll(db.select().from(waiting(true, FAILED_SLOTS, "failed"))),
    );
    const failedBefore = read
      .filter((row) => row.failedAt !== null)
      .toSorted((a, b) => a.failedAt! - b.failedAt! || a.queuedAt - b.queuedAt);
    const rows: Queued[] = [
      ...read
        .filter((row) => row.failedAt === null)
        .toSorted((a, b) => a.queuedAt - b.queuedAt)
        .slice(0, FORGETS_PER_PASS - failedBefore.length),
      ...failedBefore,
    ].map((row) => ({ orgId: row.orgId, queuedAt: row.queuedAt }));
    if (rows.length === 0) return NOTHING;

    const { binding, issuerOrigin } = config;
    if (binding === null || issuerOrigin === null) {
      metricOrgBillingForgets("not_configured", rows.length);
      if (binding !== null || config.deployed) {
        yield* Effect.logError("org.billing forget not configured", {
          reason: binding === null ? "no_binding" : "no_issuer",
          waiting: rows.length,
        });
      }
      return { called: 0, cleared: 0, kept: rows.length };
    }

    const sent = yield* Effect.forEach(
      rows,
      (row) => forgetOne(binding, issuerOrigin, config.timeoutMs, row, at),
      { concurrency: CONCURRENCY },
    );
    const cleared = sent.filter((s) => s.outcome === "forgotten" || s.outcome === "none_held");
    const kept = sent.filter((s) => s.outcome !== "forgotten" && s.outcome !== "none_held");
    yield* Effect.tryPromise(() =>
      commitBatch(db, [
        ...(cleared.length > 0 ? [db.delete(q).where(stillQueued(cleared))] : []),
        ...(kept.length > 0
          ? [
              db
                .update(q)
                .set({ failedAt: toEpochSeconds(at) })
                .where(stillQueued(kept)),
            ]
          : []),
      ]),
    );
    return { called: sent.length, cleared: cleared.length, kept: kept.length };
  }).pipe(
    Effect.catch((cause) =>
      Effect.logError("org.billing drain failed", safeErrorSummary(cause)).pipe(Effect.as(NOTHING)),
    ),
    Effect.tap((result) =>
      Effect.annotateCurrentSpan({
        called: result.called,
        cleared: result.cleared,
        kept: result.kept,
      }),
    ),
    Effect.withSpan("org.billing.drain"),
  );

/** What the cron's passes did, and how many it made. */
export interface QueueDrainResult extends DrainResult {
  readonly passes: number;
}

/**
 * The cron's drain: passes of {@link drainOrganisationBilling}, another while
 * the last sent a full {@link FORGETS_PER_PASS} and the Worker answered
 * `ok: true` for at least one, up to `maxPasses` (the tier's
 * {@link billingForgetMaxPasses}). A pass that was not full found the queue
 * empty behind it; one that cleared nothing means the Worker is not taking
 * calls, and the rest wait for the next run. Never fails.
 */
export const drainOrganisationBillingQueue = (
  config: OrganisationBillingConfig,
  options: { readonly maxPasses: number; readonly now?: Temporal.Instant },
): Effect.Effect<QueueDrainResult, never, Db> =>
  Effect.gen(function* () {
    let total: QueueDrainResult = { ...NOTHING, passes: 0 };
    while (total.passes < options.maxPasses) {
      const pass = yield* drainOrganisationBilling(config, { now: options.now });
      total = {
        called: total.called + pass.called,
        cleared: total.cleared + pass.cleared,
        kept: total.kept + pass.kept,
        passes: total.passes + 1,
      };
      if (pass.called < FORGETS_PER_PASS || pass.cleared === 0) break;
    }
    return total;
  });

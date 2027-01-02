import { accounts, deletionJobs, users } from "@osn/db/schema";
import { Db, DbLive } from "@osn/db/service";
import {
  getClientIp,
  isUnresolvedIp,
  type ClientIpOptions,
  type RateLimiterBackend,
} from "@shared/rate-limit";
import { and, eq, isNull } from "drizzle-orm";
import { Data, Effect, Layer, Schema } from "effect";
import { Elysia, t } from "elysia";
import { Value } from "typebox/value";

import { WorkerDone, WorkerRefused, askWorker } from "../lib/ask-worker";
import { refuseWithoutBearerSecret } from "../lib/bearer-secret";
import { makeAppRunner, type AppRuntime } from "../lib/route-runtime";
import { runSecretFor, type RunSecret } from "../lib/run-secret";
import { safeErrorSummary, type SafeErrorSummary } from "../metrics";
import type { AiAccountBinding } from "../services/ai-account";
import { walletOf } from "../services/ai-wallets";
import { DatabaseError } from "../services/auth/errors";

/** The shortest `OSN_AI_OPERATOR_SECRET` the route accepts; a shorter one leaves it off (501). */
export const AI_OPERATOR_SECRET_MIN_LENGTH = 32;

const WORKER_TIMEOUT_MS = 10_000;

export interface AiOperatorConfig {
  /** `OSN_ENV`. The route is there on `dev` and `local` alone. */
  readonly tier: string | undefined;
  /** `OSN_AI_OPERATOR_SECRET`, as each request finds it. */
  readonly secret: RunSecret;
  /** The Musubi AI Worker; null where none is bound, which the route answers 503. */
  readonly ai: Pick<AiAccountBinding, "openWallet" | "approve"> | null;
  /** The per-IP limiter `GET /health/ai` uses; this route keeps a count of its own on it. */
  readonly limiter: RateLimiterBackend;
  /** How long each call to the Worker may take. */
  readonly timeoutMs?: number;
}

const WalletBody = t.Object(
  {
    profileId: t.String({ pattern: "^usr_[A-Za-z0-9_]+$", maxLength: 64 }),
    monthlyLimit: t.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
  },
  { additionalProperties: false },
);

const Approved = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), permission: Schema.NonEmptyString }),
  WorkerRefused,
]);

class NoSuchProfile extends Data.TaggedError("NoSuchProfile")<{}> {}

class HeldByAnotherWallet extends Data.TaggedError("HeldByAnotherWallet")<{}> {}

class WalletFailed extends Data.TaggedError("WalletFailed")<{
  readonly reason: string;
  readonly summary?: SafeErrorSummary;
}> {}

const failedAs = (reason: string) => new WalletFailed({ reason });

const databaseFailed = (error: DatabaseError) =>
  new WalletFailed({ reason: "database_failed", summary: safeErrorSummary(error) });

const ask = <Answer, Raw>(
  call: () => Promise<Raw>,
  answer: Schema.Codec<Answer>,
  timeoutMs: number,
): Effect.Effect<Answer, WalletFailed> =>
  askWorker(call, answer, timeoutMs).pipe(Effect.mapError(failedAs));

const openApproved = (
  { ai, timeoutMs = WORKER_TIMEOUT_MS }: AiOperatorConfig,
  profile: string,
  monthlyLimit: number,
) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const [found] = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ accountId: users.accountId })
          .from(users)
          .innerJoin(accounts, eq(accounts.id, users.accountId))
          .leftJoin(deletionJobs, eq(deletionJobs.accountId, users.accountId))
          .where(
            and(eq(users.id, profile), isNull(accounts.deletedAt), isNull(deletionJobs.accountId)),
          )
          .limit(1),
      catch: (cause) => databaseFailed(new DatabaseError({ cause })),
    });
    if (found === undefined) return yield* Effect.fail(new NoSuchProfile());
    if (ai === null) return yield* Effect.fail(failedAs("not_bound"));
    const wallet = yield* walletOf(found.accountId).pipe(
      Effect.catchTags({
        WalletRefused: () => Effect.fail(new NoSuchProfile()),
        DatabaseError: (error) => Effect.fail(databaseFailed(error)),
      }),
    );
    const opened = yield* ask(() => ai.openWallet({ wallet }), WorkerDone, timeoutMs);
    if (!opened.ok) return yield* Effect.fail(failedAs(opened.error));
    const approved = yield* ask(
      () => ai.approve({ wallet, product: "cire", profile, monthlyLimit }),
      Approved,
      timeoutMs,
    );
    if (approved.ok) return { wallet, permission: approved.permission };
    // WARNING: read as held only here; the wallet is open and the input is well formed, so nothing else makes `approve` answer `bad_request`.
    return yield* Effect.fail(
      approved.error === "bad_request" ? new HeldByAnotherWallet() : failedAs(approved.error),
    );
  }).pipe(Effect.withSpan("musubi_ai.operator.wallet"));

/**
 * `POST /internal/ai/wallet`, body `{ profileId, monthlyLimit }`: an operator
 * opens the Musubi AI wallet of the account a live profile belongs to, and
 * approves Cire to spend it for that profile, up to `monthlyLimit` millionths
 * of a US dollar a month. Answers `{ wallet, permission }`. Sent again, it
 * answers the same two and sets the limit. It adds no money.
 *
 * Refusals, in order: 404 unless `OSN_ENV` is `dev` or `local`; 501 while the
 * secret is unset or short; 401; 429 from the per-IP limiter; 400 for the
 * body; 404 `no_such_profile`; 409 `held_by_another_wallet`; 503 when the
 * Worker or the database fails, which logs one error with a fixed reason or
 * the Worker's own error code, and no id.
 */
export function createAiOperatorRoutes(
  config: AiOperatorConfig,
  dbLayer: Layer.Layer<Db> = DbLive,
  loggerLayer: Layer.Layer<never> = Layer.empty,
  clientIpConfig: Omit<ClientIpOptions, "socketIp"> = {},
  runtime?: AppRuntime,
) {
  const { run } = makeAppRunner(runtime, Layer.merge(dbLayer, loggerLayer));
  const here = config.tier === "dev" || config.tier === "local";

  return new Elysia().post(
    "/internal/ai/wallet",
    { parse: () => ({}), detail: { hide: true } },
    async ({ headers, set, server, request }) => {
      set.headers["cache-control"] = "no-store";
      const refuse = (status: number, error: string) => {
        set.status = status;
        return { error };
      };
      if (!here) return refuse(404, "not_found");
      const refused = refuseWithoutBearerSecret(
        runSecretFor(config.secret, request) ?? undefined,
        headers.authorization,
        set,
        "The Musubi AI operator route is off on this instance",
        AI_OPERATOR_SECRET_MIN_LENGTH,
      );
      if (refused) return refused;

      const ip = getClientIp(headers, {
        ...clientIpConfig,
        socketIp: server?.requestIP?.(request)?.address ?? null,
      });
      let allowed = false;
      if (!isUnresolvedIp(ip)) {
        try {
          allowed = await config.limiter.check(`ai-operator:${ip}`);
        } catch {
          allowed = false;
        }
      }
      if (!allowed) return refuse(429, "rate_limited");

      const body: unknown = await request.json().catch(() => null);
      if (!Value.Check(WalletBody, body)) return refuse(400, "invalid_request");

      return run(
        openApproved(config, body.profileId, body.monthlyLimit).pipe(
          Effect.catchTags({
            NoSuchProfile: () => Effect.sync(() => refuse(404, "no_such_profile")),
            HeldByAnotherWallet: () => Effect.sync(() => refuse(409, "held_by_another_wallet")),
            WalletFailed: ({ reason, summary }) =>
              Effect.logError("Musubi AI operator wallet failed", { reason, ...summary }).pipe(
                Effect.map(() => refuse(503, "unavailable")),
              ),
          }),
        ),
      );
    },
  );
}

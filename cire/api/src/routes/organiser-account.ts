import { createHash } from "node:crypto";

import {
  type DeletionRecord,
  type DeletionRecordStore,
  missingDeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { Effect, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import {
  buildRemovalCookie,
  clearOrganiserSessionCookies,
  clearRemovalCookie,
  parseRemovalCookie,
} from "../lib/cookie";
import {
  afterWrite,
  erasureOutcome,
  instrumentDeletionRecords,
  settleDeletionRecord,
  supersede,
} from "../lib/deletion-records";
import { dispatchNotice } from "../lib/owner-notice-email";
import type { OwnerNotices } from "../lib/owner-notice-email";
import { metricAccountRemoval, metricGuestRemoval } from "../metrics";
import type { AccountRemovalResult, GuestRemovalResult } from "../metrics";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { rateLimitMiddlewareByUser } from "../middleware/rate-limit";
import { runCire } from "../observability";
import {
  accountErasureService,
  answeredDeletes,
  erasureProgress,
} from "../services/account-erasure";
import type { OpenAction } from "../services/account-erasure";
import { accountLinkService } from "../services/account-link";
import { accountRemovalService } from "../services/account-removal";
import type { HeldPayoutWedding, RemovalSeat } from "../services/account-removal";
import type { OsnRemovalBridge } from "../services/osn-bridge";
import type { WeddingSignals } from "../services/realtime";
import { forgetAtOnce, type SupportForgetting } from "../services/support-forgets";

const PREFIX = "/api/organiser";

const REMOVAL_COOKIE_SECONDS = 15 * 60;

const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;

const PreviewBody = Schema.Struct({
  code: Schema.optional(Schema.String.check(Schema.isMaxLength(64))),
});

const RemoveBody = Schema.Struct({
  code: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64)),
  choices: Schema.optional(
    Schema.Record(Schema.String.check(Schema.isMaxLength(128)), Schema.Literal("delete")),
  ),
  deleteEverything: Schema.optional(Schema.Boolean),
});

const GuestRemoveBody = Schema.Struct({
  code: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64)),
});

const sha256Hex = (value: string): string => createHash("sha256").update(value).digest("hex");

const randomToken = (): string =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");

function readRemovalCookie(
  header: string | null,
  secure: boolean,
): { requestId: string; secret: string } | null {
  const value = parseRemovalCookie(header, secure);
  if (!value) return null;
  const [requestId, secret, extra] = value.split(".");
  if (extra !== undefined || !requestId || !secret) return null;
  if (!TOKEN.test(requestId) || !TOKEN.test(secret)) return null;
  return { requestId, secret };
}

function wireAction(action: OpenAction) {
  const prefix = "cire:wedding:";
  return {
    id: action.id,
    weddingId: action.id.startsWith(prefix) ? action.id.slice(prefix.length) : null,
  };
}

const soleOwned = (profileIds: ReadonlyArray<string>, organiserOrigin: string) =>
  accountErasureService.preview({
    profileIds,
    deletesAt: Math.floor(Temporal.Now.instant().epochMilliseconds / 1000),
    organiserOrigin,
  });

const wirePlan = (
  listed: { readonly seats: ReadonlyArray<RemovalSeat>; readonly more: number },
  actions: ReadonlyArray<OpenAction>,
) => ({
  weddings: listed.seats,
  more: listed.more,
  openActions: actions.map(wireAction),
});

const plan = (profileIds: ReadonlyArray<string>, organiserOrigin: string) =>
  Effect.gen(function* () {
    const [listed, actions] = yield* Effect.all(
      [accountRemovalService.seats(profileIds), soleOwned(profileIds, organiserOrigin)],
      { concurrency: "unbounded" },
    );
    return wirePlan(listed, actions);
  });

type SetStatus = { status?: number | string };

const HOLDS_PAYOUT_ACCOUNT_MESSAGE =
  "You connected the Stripe account that money gifts are paid into on the weddings listed. Before you remove your Cire data, hand money gifts to another owner or disconnect the account in each wedding's Money gifts settings, then remove your data again.";

export interface OrganiserAccountRouteOptions {
  readonly limiter: RateLimiterBackend;
  /** osn-api's step-up request calls; absent (no ARC key), every route answers 503. */
  readonly bridge?: OsnRemovalBridge;
  readonly ownerNotices?: OwnerNotices;
  readonly signals?: WeddingSignals;
  /** The organiser portal, where Musubi sends the person back and the preview's links point. */
  readonly organiserOrigin: string;
  /** Cookie `Secure` flag — set for every https tier. */
  readonly secureCookies: boolean;
  /** Where each removal is recorded before it runs; absent, every removal answers 503. */
  readonly deletionRecords?: DeletionRecordStore;
  /** Whether the Musubi AI Worker is expected here (`aiExpected`), so each seat that goes is queued for it. */
  readonly aiExpected: boolean;
  /** The Musubi support Worker, asked at once to forget the people an erasure ends, and queued to be asked again where it is expected. */
  readonly support: SupportForgetting;
}

export const createOrganiserAccountRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  options: OrganiserAccountRouteOptions,
) => {
  const { bridge, organiserOrigin, secureCookies, aiExpected, support } = options;
  const origin = organiserOrigin.replace(/\/+$/, "");
  const returnTo = `${origin}/#/remove-data`;
  const records = instrumentDeletionRecords(
    options.deletionRecords ?? missingDeletionRecordStore(),
  );

  const unavailable = (set: SetStatus) => {
    set.status = 503;
    return { error: "unavailable" };
  };
  const counted = <A>(result: AccountRemovalResult, answer: A): A => {
    metricAccountRemoval(result);
    return answer;
  };
  const guestCounted = <A>(result: GuestRemovalResult, answer: A): A => {
    metricGuestRemoval(result);
    return answer;
  };
  const holdsRefusal = (set: SetStatus, held: ReadonlyArray<HeldPayoutWedding>) =>
    Effect.logInfo("account removal refused: holds payout account").pipe(
      Effect.andThen(
        Effect.sync(() => {
          set.status = 409;
          return counted("holds_payout_account", {
            error: "holds_payout_account",
            message: HOLDS_PAYOUT_ACCOUNT_MESSAGE,
            weddings: held,
          });
        }),
      ),
    );

  const confirmedProfiles = async (
    osnProfileId: string,
    cookieHeader: string | null,
    code: string | undefined,
  ): Promise<
    | { readonly ok: true; readonly accountId: string; readonly profileIds: string[] }
    | { readonly ok: false; readonly reason: "refused" | "unavailable" }
  > => {
    const held = readRemovalCookie(cookieHeader, secureCookies);
    if (!held || !code || !TOKEN.test(code)) return { ok: false, reason: "refused" };
    if (!bridge) return { ok: false, reason: "unavailable" };
    try {
      const [verified, own] = await Promise.all([
        bridge.verify({
          profileId: osnProfileId,
          requestId: held.requestId,
          binding: sha256Hex(held.secret),
          code,
        }),
        bridge.resolveAccount(osnProfileId),
      ]);
      if (!verified.ok) return { ok: false, reason: "refused" };
      if (!own.ok || own.accountId !== verified.accountId) {
        await runCire(Effect.logWarning("account removal: confirmed account is not the profile's"));
        return { ok: false, reason: "refused" };
      }
      return { ok: true, accountId: verified.accountId, profileIds: verified.profileIds };
    } catch {
      return { ok: false, reason: "unavailable" };
    }
  };

  return new Elysia({ prefix: PREFIX })
    .use(osnAuth(osnAuthOptions))
    .use(rateLimitMiddlewareByUser(options.limiter))
    .post(
      "/account/removal/preview",
      { parse: () => ({}) },
      async ({ osnProfileId, request, set }) => {
        if (!osnProfileId) {
          set.status = 500;
          return { error: "Internal error" };
        }
        const raw: unknown = await request.json().catch(() => ({}));
        const decoded = Schema.decodeUnknownOption(PreviewBody)(raw ?? {});
        if (decoded._tag === "None") {
          set.status = 400;
          return { error: "invalid_body" };
        }
        let profileIds = [osnProfileId];
        let confirmed = false;
        if (decoded.value.code !== undefined) {
          const found = await confirmedProfiles(
            osnProfileId,
            request.headers.get("cookie"),
            decoded.value.code,
          );
          if (!found.ok && found.reason === "unavailable") return unavailable(set);
          if (found.ok) {
            profileIds = found.profileIds;
            confirmed = true;
          }
        }
        return runCire(
          plan(profileIds, origin).pipe(
            Effect.provideService(DbService, db),
            Effect.map(({ weddings, more, openActions }) => ({
              weddings,
              more,
              openActions,
              confirmed,
            })),
            Effect.withSpan("cire.account_removal.preview"),
            Effect.catch(() =>
              Effect.sync(() => {
                set.status = 500;
                return { error: "Internal error" };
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
      },
    )
    .post("/account/removal/confirmation", { parse: () => ({}) }, async ({ osnProfileId, set }) => {
      if (!osnProfileId) {
        set.status = 500;
        return { error: "Internal error" };
      }
      if (!bridge) return unavailable(set);
      const secret = randomToken();
      try {
        const begun = await runCire(
          Effect.promise(() =>
            bridge.begin({ profileId: osnProfileId, binding: sha256Hex(secret), returnTo }),
          ).pipe(Effect.withSpan("cire.account_removal.confirm")),
        );
        if (!begun.ok) {
          if (begun.reason === "refused") {
            await runCire(Effect.logError("account removal: osn-api refused the return address"));
            return unavailable(set);
          }
          set.status = 409;
          return { error: "account_unavailable" };
        }
        if (!TOKEN.test(begun.requestId)) return unavailable(set);
        set.headers["set-cookie"] = buildRemovalCookie(`${begun.requestId}.${secret}`, {
          secure: secureCookies,
          maxAgeSeconds: REMOVAL_COOKIE_SECONDS,
        });
        return { requestId: begun.requestId };
      } catch {
        return unavailable(set);
      }
    })
    .delete("/account", { parse: () => ({}) }, async ({ osnProfileId, request, set }) => {
      if (!osnProfileId) {
        set.status = 500;
        return { error: "Internal error" };
      }
      const raw: unknown = await request.json().catch(() => null);
      const decoded = Schema.decodeUnknownOption(RemoveBody)(raw);
      if (decoded._tag === "None") {
        set.status = 400;
        return { error: "invalid_body" };
      }
      const body = decoded.value;

      const found = await confirmedProfiles(osnProfileId, request.headers.get("cookie"), body.code);
      if (!found.ok) {
        if (found.reason === "unavailable") return counted("unavailable", unavailable(set));
        set.status = 403;
        return counted("confirmation_required", { error: "confirmation_required" });
      }
      const { accountId, profileIds } = found;

      return runCire(
        Effect.gen(function* () {
          const [held, actions] = yield* Effect.all(
            [accountRemovalService.payoutHolds(profileIds), soleOwned(profileIds, origin)],
            { concurrency: "unbounded" },
          );
          if (held.length > 0) return yield* holdsRefusal(set, held);

          const unanswered = actions.filter(
            (action) => !body.deleteEverything && body.choices?.[action.id] !== "delete",
          );
          if (unanswered.length > 0) {
            const listed = yield* accountRemovalService.seats(profileIds);
            set.status = 409;
            return counted("open_actions", { error: "open_actions", ...wirePlan(listed, actions) });
          }
          const removal = {
            v: 1,
            kind: "organiser_data_removed",
            at: Temporal.Now.instant().epochMilliseconds,
            accountId,
            profileIds,
            deleteEverything: body.deleteEverything === true,
            deleteActions: actions.map((action) => action.id),
          } as const satisfies DeletionRecord;
          const recorded = yield* records
            .write(removal)
            .pipe(Effect.catchTag("DeletionRecordWriteError", () => Effect.succeed(null)));
          if (!recorded) {
            set.status = 503;
            return counted("error", { error: "deletion_not_recorded" });
          }

          const progress = erasureProgress();
          const erased = yield* accountErasureService
            .eraseWithOutcomes(
              {
                accountId,
                profileIds,
                scope: "host",
                answeredDeletes: answeredDeletes(body.choices, body.deleteEverything),
                aiExpected,
                supportExpected: support.expected,
              },
              progress,
            )
            .pipe(
              Effect.onError(() =>
                settleDeletionRecord(records, recorded, {
                  ...removal,
                  outcome: erasureOutcome(progress, false),
                }),
              ),
            );
          const { result, owned, lowerSeatWeddings, payoutHeld, forget } = erased;
          yield* settleDeletionRecord(
            records,
            recorded,
            payoutHeld.length > 0 && owned.length === 0
              ? null
              : { ...removal, outcome: erasureOutcome(progress, result.status === "done") },
          );
          yield* Effect.promise(() =>
            afterWrite(request, forgetAtOnce(support.binding, { people: forget })),
          );

          if (options.ownerNotices) {
            for (const { weddingId, outcome, leavers } of owned) {
              if (outcome !== "seat_removed") continue;
              for (const leaver of leavers) {
                yield* dispatchNotice(
                  request,
                  options.ownerNotices
                    .ownerLeft({ weddingId, leaverOsnProfileId: leaver })
                    .pipe(Effect.provideService(DbService, db)),
                );
              }
            }
          }
          if (options.signals) {
            const touched = new Set([...owned.map((o) => o.weddingId), ...lowerSeatWeddings]);
            for (const weddingId of touched) {
              yield* options.signals.membersChanged(
                weddingId,
                request,
                payoutHeld.includes(weddingId) ? [] : profileIds,
              );
            }
          }

          if (result.status === "not_finished") {
            set.status = 202;
            return counted("not_finished", { status: "not_finished" as const });
          }
          const headers = new Headers({ "content-type": "application/json" });
          for (const cookie of clearOrganiserSessionCookies({ secure: secureCookies })) {
            headers.append("set-cookie", cookie);
          }
          headers.append("set-cookie", clearRemovalCookie({ secure: secureCookies }));
          return counted(
            "done",
            new Response(JSON.stringify({ status: "done" }), { status: 200, headers }),
          );
        }).pipe(
          Effect.provideService(DbService, db),
          Effect.withSpan("cire.account_removal.remove"),
          Effect.catch((err) =>
            Effect.logError("account removal failed").pipe(
              Effect.annotateLogs({ tag: err._tag }),
              Effect.andThen(
                Effect.sync(() => {
                  set.status = 500;
                  return counted("error", { error: "Internal error" });
                }),
              ),
            ),
          ),
          Effect.catchDefect(() =>
            Effect.sync(() => {
              set.status = 500;
              return counted("error", { error: "Internal error" });
            }),
          ),
        ),
      );
    })
    .post(
      "/account/guest-removal/preview",
      { parse: () => ({}) },
      async ({ osnProfileId, request, set }) => {
        if (!osnProfileId) {
          set.status = 500;
          return { error: "Internal error" };
        }
        const raw: unknown = await request.json().catch(() => ({}));
        const decoded = Schema.decodeUnknownOption(PreviewBody)(raw ?? {});
        if (decoded._tag === "None") {
          set.status = 400;
          return { error: "invalid_body" };
        }
        let accountId: string | null = null;
        let profileIds = [osnProfileId];
        let confirmed = false;
        if (decoded.value.code !== undefined) {
          const found = await confirmedProfiles(
            osnProfileId,
            request.headers.get("cookie"),
            decoded.value.code,
          );
          if (!found.ok && found.reason === "unavailable") return unavailable(set);
          if (found.ok) {
            ({ accountId, profileIds } = found);
            confirmed = true;
          }
        }
        return runCire(
          accountRemovalService.guestPlan(accountId, profileIds).pipe(
            Effect.provideService(DbService, db),
            Effect.map(({ weddings, more }) => ({
              weddings: weddings.map(({ name, seats }) => ({ name, seats })),
              more,
              confirmed,
            })),
            Effect.withSpan("cire.guest_removal.preview"),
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
    .delete(
      "/account/guest-links",
      { parse: () => ({}) },
      async ({ osnProfileId, request, set }) => {
        if (!osnProfileId) {
          set.status = 500;
          return { error: "Internal error" };
        }
        const raw: unknown = await request.json().catch(() => null);
        const decoded = Schema.decodeUnknownOption(GuestRemoveBody)(raw);
        if (decoded._tag === "None") {
          set.status = 400;
          return { error: "invalid_body" };
        }
        const found = await confirmedProfiles(
          osnProfileId,
          request.headers.get("cookie"),
          decoded.value.code,
        );
        if (!found.ok) {
          if (found.reason === "unavailable") return guestCounted("unavailable", unavailable(set));
          set.status = 403;
          return guestCounted("confirmation_required", { error: "confirmation_required" });
        }
        const { accountId, profileIds } = found;

        return runCire(
          Effect.gen(function* () {
            const linked = yield* accountLinkService.countForAccount({ accountId, profileIds });
            if (linked === 0) return guestCounted("none", { removedLinks: 0, clearedReplies: 0 });
            const removal = {
              v: 1,
              kind: "guest_links_removed",
              at: Temporal.Now.instant().epochMilliseconds,
              accountId,
              profileIds,
            } as const satisfies DeletionRecord;
            const recorded = yield* records
              .write(removal)
              .pipe(Effect.catchTag("DeletionRecordWriteError", () => Effect.succeed(null)));
            if (!recorded) {
              set.status = 503;
              return guestCounted("error", { error: "deletion_not_recorded" });
            }
            const removed = yield* accountLinkService.removeForAccount({ accountId, profileIds });
            if (removed.removedLinks === 0) {
              yield* settleDeletionRecord(records, recorded, null);
              return guestCounted("none", removed);
            }
            const settled = { ...removal, doneAt: Temporal.Now.instant().epochMilliseconds };
            yield* Effect.promise(() =>
              afterWrite(
                request,
                settleDeletionRecord(records, recorded, settled).pipe(
                  Effect.andThen(supersede(records, recorded)),
                  Effect.catchDefect(() =>
                    Effect.logError("deletion record settle failed", { kind: settled.kind }),
                  ),
                ),
              ),
            );
            return guestCounted("done", removed);
          }).pipe(
            Effect.provideService(DbService, db),
            Effect.withSpan("cire.guest_removal.remove"),
            Effect.catch((err) =>
              Effect.logError("guest removal failed").pipe(
                Effect.annotateLogs({ tag: err._tag }),
                Effect.andThen(
                  Effect.sync(() => {
                    set.status = 500;
                    return guestCounted("error", { error: "Internal error" });
                  }),
                ),
              ),
            ),
            Effect.catchDefect(() =>
              Effect.sync(() => {
                set.status = 500;
                return guestCounted("error", { error: "Internal error" });
              }),
            ),
          ),
        );
      },
    );
};

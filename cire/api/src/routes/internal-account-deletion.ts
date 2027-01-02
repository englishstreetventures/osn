import {
  type DeletionRecord,
  type DeletionRecordStore,
  missingDeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import { Temporal } from "@shared/temporal";
import { Effect, Option, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import {
  afterWrite,
  erasureOutcome,
  instrumentDeletionRecords,
  settleDeletionRecord,
} from "../lib/deletion-records";
import { osnArcAdmits, OSN_ARC_SCOPES, type CireOsnArc } from "../lib/osn-arc";
import { dispatchNotice, type OwnerNotices } from "../lib/owner-notice-email";
import {
  missingOwnerNoticeMarkers,
  type OwnerNoticeMarkerStore,
} from "../lib/owner-notice-markers";
import { metricAccountDeletionErasure, metricAccountDeletionPreview } from "../metrics";
import { runCire } from "../observability";
import { accountErasureService, erasureProgress } from "../services/account-erasure";
import { forgetAtOnce, type SupportForgetting } from "../services/support-forgets";

const MAX_PROFILE_IDS = 100;

const MAX_CHOICES = 500;

const ProfileId = Schema.String.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^usr_[A-Za-z0-9_]+$/),
);
const ProfileIds = Schema.Array(ProfileId).check(Schema.isMaxLength(MAX_PROFILE_IDS));

const PreviewBody = Schema.Struct({
  profileIds: ProfileIds,
  deletesAt: Schema.Number.check(
    Schema.isInt(),
    Schema.isBetween({ minimum: 0, maximum: 32_503_680_000 }),
  ),
});

const ErasureBody = Schema.Struct({
  accountId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64)),
  profileIds: ProfileIds,
  choices: Schema.optional(
    Schema.Record(
      Schema.String.check(Schema.isMaxLength(128)),
      Schema.Struct({ choice: Schema.String.check(Schema.isMaxLength(32)) }),
    ),
  ),
  deleteEverything: Schema.optional(Schema.Boolean),
});

export interface InternalAccountDeletionOptions {
  /** Where osn-api's keys are, and the secret that gates fetching them. */
  readonly osnArc: CireOsnArc;
  /** The organiser portal, where an action's link points. */
  readonly organiserOrigin: string;
  /** The marketing site, where a kept item's privacy notice is; absent, it has no link. */
  readonly marketingOrigin?: string;
  /** Owner mail; absent where the deployment cannot send it, and then none is sent. */
  readonly ownerNotices?: OwnerNotices;
  /**
   * Where each erasure is recorded before it runs, so a restore of this
   * database cannot lose it once osn-api has marked cire done
   * (`lib/deletion-records.ts`). Absent, every erasure answers 503.
   */
  readonly deletionRecords?: DeletionRecordStore;
  /**
   * Where the owners' email is marked sent, per wedding and account, so a
   * restore cannot send it twice: the same bucket as `deletionRecords`.
   * Absent, every mark fails, and each email goes unguarded and logs it.
   */
  readonly ownerNoticeMarkers?: OwnerNoticeMarkerStore;
  /** Whether the Musubi AI Worker is expected here (`aiExpected`), so each seat that goes is queued for it. */
  readonly aiExpected: boolean;
  /** The Musubi support Worker, asked at once to forget the people an erasure ends, and queued to be asked again where it is expected. */
  readonly support: SupportForgetting;
}

const refused = (set: { status?: number | string }) => {
  set.status = 401;
  return { error: "unauthorized" } as const;
};

const badRequest = (set: { status?: number | string }) => {
  set.status = 400;
  return { error: "invalid_request" } as const;
};

export const createInternalAccountDeletionRoutes = (
  db: Db,
  {
    osnArc,
    organiserOrigin,
    marketingOrigin,
    ownerNotices,
    deletionRecords = missingDeletionRecordStore(),
    ownerNoticeMarkers = missingOwnerNoticeMarkers(),
    aiExpected,
    support,
  }: InternalAccountDeletionOptions,
) => {
  const records = instrumentDeletionRecords(deletionRecords);
  return new Elysia({ prefix: "/internal" })
    .post("/account-deletion-preview", { parse: () => ({}) }, async ({ request, set }) => {
      if (
        !(await osnArcAdmits(
          request.headers.get("authorization"),
          osnArc,
          OSN_ARC_SCOPES.deletionPreview,
        ))
      ) {
        return refused(set);
      }
      const raw: unknown = await request.json().catch(() => null);
      const body = Schema.decodeUnknownOption(PreviewBody)(raw);
      if (Option.isNone(body)) return badRequest(set);

      const result = await runCire(
        accountErasureService
          .deletionPreview({
            profileIds: body.value.profileIds,
            deletesAt: body.value.deletesAt,
            organiserOrigin,
          })
          .pipe(
            Effect.map((openActions) => ({ ok: true as const, openActions })),
            Effect.catchTag("AccountErasureError", (err) =>
              Effect.logError("account deletion preview failed").pipe(
                Effect.annotateLogs({ reason: err.reason }),
                Effect.as({ ok: false as const }),
              ),
            ),
            Effect.provideService(DbService, db),
          ),
      );
      if (!result.ok) {
        metricAccountDeletionPreview("error");
        set.status = 500;
        return { error: "internal_error" };
      }
      metricAccountDeletionPreview("ok");
      return { openActions: result.openActions };
    })
    .post("/account-deleted", { parse: () => ({}) }, async ({ request, set }) => {
      if (
        !(await osnArcAdmits(request.headers.get("authorization"), osnArc, OSN_ARC_SCOPES.erase))
      ) {
        return refused(set);
      }
      const raw: unknown = await request.json().catch(() => null);
      const decoded = Schema.decodeUnknownOption(ErasureBody)(raw);
      if (Option.isNone(decoded)) return badRequest(set);
      const body = decoded.value;
      if (Object.keys(body.choices ?? {}).length > MAX_CHOICES) return badRequest(set);

      const onPayoutHolderLeft = ownerNotices
        ? (weddingId: string) =>
            dispatchNotice(
              request,
              ownerNotices
                .payoutHolderErased({
                  weddingId,
                  accountId: body.accountId,
                  erasedProfileIds: body.profileIds,
                  markers: ownerNoticeMarkers,
                })
                .pipe(Effect.provideService(DbService, db)),
            )
        : undefined;
      const erasure = {
        v: 1,
        kind: "account_erased",
        at: Temporal.Now.instant().epochMilliseconds,
        accountId: body.accountId,
        profileIds: body.profileIds,
      } as const satisfies DeletionRecord;
      const result = await runCire(
        Effect.gen(function* () {
          const written = yield* records.write(erasure);
          const progress = erasureProgress();
          const erased = yield* accountErasureService
            .eraseWithOutcomes(
              {
                accountId: body.accountId,
                profileIds: body.profileIds,
                onPayoutHolderLeft,
                aiExpected,
                supportExpected: support.expected,
                marketingOrigin,
              },
              progress,
            )
            .pipe(
              Effect.onError(() =>
                settleDeletionRecord(records, written, {
                  ...erasure,
                  outcome: erasureOutcome(progress, false),
                }),
              ),
            );
          yield* settleDeletionRecord(records, written, {
            ...erasure,
            outcome: erasureOutcome(progress, erased.result.status === "done"),
          });
          yield* Effect.promise(() =>
            afterWrite(request, forgetAtOnce(support.binding, { people: erased.forget })),
          );
          return erased.result;
        }).pipe(
          Effect.catchTag("AccountErasureError", () =>
            Effect.succeed({ status: "error" } as const),
          ),
          Effect.catchTag("DeletionRecordRefused", () =>
            Effect.succeed({ status: "error" } as const),
          ),
          Effect.catchTag("DeletionRecordWriteError", () =>
            Effect.succeed({ status: "not_recorded" } as const),
          ),
          Effect.provideService(DbService, db),
        ),
      );
      if (result.status === "not_recorded") {
        metricAccountDeletionErasure("error");
        set.status = 503;
        return { error: "not_recorded" };
      }
      if (result.status === "error") {
        metricAccountDeletionErasure("error");
        set.status = 500;
        return { error: "internal_error" };
      }
      if (result.status === "not_finished") {
        metricAccountDeletionErasure("not_finished");
        set.status = 503;
        return { error: "not_finished" };
      }
      metricAccountDeletionErasure("done");
      return { kept: result.kept };
    });
};

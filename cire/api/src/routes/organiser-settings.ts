import { Effect } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { metricSettingsOwnerOnlyRefused } from "../metrics";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { weddingEditor } from "../middleware/wedding-editor";
import { weddingMember } from "../middleware/wedding-member";
import { runCire } from "../observability";
import { decodeSettingsBody, onlyCountryRefused, ownerOnlySettingsIn } from "../schemas/settings";
import { createWeddingSignals, type WeddingSignals } from "../services/realtime";
import { weddingSettingsService } from "../services/wedding-settings";

const manualParse = { parse: () => ({}) };

/**
 * Wedding-profile Settings routes (platform Phase 0), mounted under
 * /api/organiser/weddings/:weddingId. Siblings by authorisation level,
 * mirroring the organiser-weddings factory:
 *  - GET /settings — weddingMember() (any role incl. viewer; read-only).
 *  - PUT /settings — weddingEditor(), then a FIELD-level owner check: wedding
 *    identity + money stay owner-only in the roles matrix (platform-plan §3.5),
 *    but the RSVP deadline is editable by an `editor` co-host. The gate can't
 *    express that on its own, so the route splits it: the middleware decides
 *    who may reach the handler at all (a `viewer` still gets its 403
 *    `read_only_role`), and the handler rejects a non-owner patch that reaches
 *    past the deadline with 403 `owner_only_fields`. Rejected, never silently
 *    dropped — a save that reports success while discarding half the form is
 *    the worse failure.
 *
 * There is no separate event "location config" here: an event's place is its
 * venue name and free-text `address` (what the guest map queries). The
 * stored coordinates + pricing region that used to live on `events` (and the
 * geocode endpoint that fed them) were removed by migration 0036 — they only
 * ever served unbuilt Phase 3 planning features.
 */
export const createOrganiserSettingsRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  signals: WeddingSignals = createWeddingSignals(undefined),
) => {
  return new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId", (group) =>
      group.use(weddingMember(db)).get("/settings", ({ weddingId, set }) => {
        if (!weddingId) {
          set.status = 500;
          return { error: "Internal error" };
        }
        return runCire(
          weddingSettingsService.get(weddingId).pipe(
            Effect.provideService(DbService, db),
            Effect.map((wedding) => ({ wedding })),
            Effect.catchTag("WeddingNotFound", () =>
              Effect.sync(() => {
                set.status = 404;
                return { error: "wedding_not_found" };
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
    )
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingEditor(db))
        .put(
          "/settings",
          manualParse,
          async ({ weddingId, weddingIsOwner, osnProfileId, request, set }) => {
            if (!weddingId || !osnProfileId) {
              set.status = 500;
              return { error: "Internal error" };
            }
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const patch = yield* decodeSettingsBody(raw);
                const ownerOnly = weddingIsOwner ? [] : ownerOnlySettingsIn(patch);
                if (ownerOnly.length > 0) {
                  yield* Effect.logWarning("settings owner-only fields refused", {
                    weddingId,
                    fields: ownerOnly,
                  });
                  metricSettingsOwnerOnlyRefused();
                  set.status = 403;
                  return { error: "owner_only_fields", fields: ownerOnly };
                }
                const { wedding, tasksRedated } = yield* weddingSettingsService.save(
                  weddingId,
                  patch,
                  osnProfileId,
                );
                if (tasksRedated > 0) yield* signals.tasksChanged(weddingId, request);
                return { wedding };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTags({
                  SchemaError: (refused) =>
                    Effect.sync(() => {
                      set.status = 400;
                      return {
                        error: onlyCountryRefused(refused)
                          ? "unknown_country"
                          : "Missing or invalid fields",
                      };
                    }),
                  WeddingNotFound: () =>
                    Effect.sync(() => {
                      set.status = 404;
                      return { error: "wedding_not_found" };
                    }),
                  RsvpDeadlineInPast: () =>
                    Effect.sync(() => {
                      set.status = 400;
                      return { error: "rsvp_deadline_in_past" };
                    }),
                  UnknownCurrency: () =>
                    Effect.sync(() => {
                      set.status = 400;
                      return { error: "unknown_currency" };
                    }),
                  WeddingMonthInPast: () =>
                    Effect.sync(() => {
                      set.status = 400;
                      return { error: "wedding_month_in_past" };
                    }),
                  CurrencyLockedByCashGifts: () =>
                    Effect.sync(() => {
                      set.status = 409;
                      return { error: "currency_locked_by_cash_gifts" };
                    }),
                  SettingsWriteError: () =>
                    Effect.sync(() => {
                      set.status = 500;
                      return { error: "Could not save settings" };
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
        ),
    );
};

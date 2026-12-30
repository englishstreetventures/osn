import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { PAYLOAD_TOO_LARGE, readBoundedJson } from "../lib/bounded-json";
import { metricSettingsOwnerOnlyRefused } from "../metrics";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { rateLimitMiddlewareByUser } from "../middleware/rate-limit";
import { weddingEditor } from "../middleware/wedding-editor";
import { weddingMember } from "../middleware/wedding-member";
import { runCire } from "../observability";
import { decodeSettingsBody, onlyCountryRefused, ownerOnlySettingsIn } from "../schemas/settings";
import { createWeddingSignals, type WeddingSignals } from "../services/realtime";
import { weddingSettingsService } from "../services/wedding-settings";

const manualParse = { parse: () => ({}) };

const MAX_SETTINGS_BYTES = 4 * 1024;

const settingsDefect = (
  set: { status?: number | string },
  line: "settings read failed" | "settings save failed",
  fields: { weddingId: string; read?: "profile" | "plan" },
) =>
  Effect.gen(function* () {
    yield* Effect.logError(line, fields);
    set.status = 500;
    return { error: "Internal error" };
  });

/**
 * Wedding-profile Settings routes (platform Phase 0), mounted under
 * /api/organiser/weddings/:weddingId. Siblings by authorisation level,
 * mirroring the organiser-weddings factory:
 *  - GET /settings — weddingMember() (any role incl. viewer; read-only). With
 *    `?include=plan` it also answers the wedding's plan, how many guests and
 *    people it holds, and every plan's limits.
 *  - PUT /settings — weddingEditor(), then a FIELD-level owner check: wedding
 *    identity + money stay owner-only in the roles matrix (platform-plan §3.5),
 *    but the RSVP deadline is editable by an `editor` co-host. The gate can't
 *    express that on its own, so the route splits it: the middleware decides
 *    who may reach the handler at all (a `viewer` still gets its 403
 *    `read_only_role`), and the handler rejects a non-owner patch that reaches
 *    past the deadline with 403 `owner_only_fields`. Rejected, never silently
 *    dropped — a save that reports success while discarding half the form is
 *    the worse failure. Behind its gate it takes `writeLimiter`, per organiser,
 *    and a body of at most 4 KB, answering 429 and 413 past them.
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
  writeLimiter: RateLimiterBackend,
  signals: WeddingSignals = createWeddingSignals(undefined),
) => {
  return new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId", (group) =>
      group.use(weddingMember(db)).get("/settings", ({ weddingId, query, set }) => {
        if (!weddingId) {
          set.status = 500;
          return { error: "Internal error" };
        }
        const read = query.include === "plan" ? "plan" : "profile";
        const settings =
          read === "plan"
            ? weddingSettingsService.getWithPlan(weddingId)
            : weddingSettingsService.get(weddingId).pipe(Effect.map((wedding) => ({ wedding })));
        return runCire(
          settings.pipe(
            Effect.provideService(DbService, db),
            Effect.catchTag("WeddingNotFound", () =>
              Effect.sync(() => {
                set.status = 404;
                return { error: "wedding_not_found" };
              }),
            ),
            Effect.catchDefect(() =>
              settingsDefect(set, "settings read failed", { read, weddingId }),
            ),
          ),
        );
      }),
    )
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingEditor(db))
        .use(rateLimitMiddlewareByUser(writeLimiter))
        .put(
          "/settings",
          manualParse,
          async ({ weddingId, weddingIsOwner, osnProfileId, request, set }) => {
            if (!weddingId || !osnProfileId) {
              set.status = 500;
              return { error: "Internal error" };
            }
            const raw = await readBoundedJson(request, MAX_SETTINGS_BYTES);
            if (raw === null) {
              set.status = 413;
              return PAYLOAD_TOO_LARGE;
            }
            return runCire(
              Effect.gen(function* () {
                const patch = yield* decodeSettingsBody(raw.value);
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
                  WeddingNameShowsNothing: () =>
                    Effect.sync(() => {
                      set.status = 400;
                      return { error: "Missing or invalid fields" };
                    }),
                  RsvpDeadlineInPast: () =>
                    Effect.sync(() => {
                      set.status = 400;
                      return { error: "rsvp_deadline_in_past" };
                    }),
                  UnknownCountry: () =>
                    Effect.sync(() => {
                      set.status = 400;
                      return { error: "unknown_country" };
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
                  RsvpDeadlineMoved: () =>
                    Effect.sync(() => {
                      set.status = 409;
                      return { error: "rsvp_deadline_moved" };
                    }),
                  CurrencyLockedByCashGifts: () =>
                    Effect.sync(() => {
                      set.status = 409;
                      return { error: "currency_locked_by_cash_gifts" };
                    }),
                  BudgetCurrencyChanged: () =>
                    Effect.sync(() => {
                      set.status = 500;
                      return { error: "Could not save settings" };
                    }),
                  SettingsWriteError: () =>
                    Effect.sync(() => {
                      set.status = 500;
                      return { error: "Could not save settings" };
                    }),
                }),
                Effect.catchDefect(() =>
                  settingsDefect(set, "settings save failed", { weddingId }),
                ),
              ),
            );
          },
        ),
    );
};

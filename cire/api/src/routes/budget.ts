import { Effect, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { isBudgetExtraKey } from "../lib/budget-extras";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { weddingEditor } from "../middleware/wedding-editor";
import { weddingMember } from "../middleware/wedding-member";
import { weddingOwner } from "../middleware/wedding-owner";
import { weddingTier } from "../middleware/wedding-tier";
import { runCire } from "../observability";
import {
  AddBudgetExtrasBody,
  CreateBudgetItemBody,
  CreatePaymentBody,
  LinkVendorBody,
  SetBudgetTotalBody,
  UpdateBudgetItemBody,
  UpdatePaymentBody,
} from "../schemas/budget";
import { budgetService } from "../services/budget";
import { weddingSettingsService } from "../services/wedding-settings";

const manualParse = { parse: () => ({}) };

const badRequest = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 400;
    return { error: "Missing or invalid fields" };
  });

const itemNotFound = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 404;
    return { error: "budget_item_not_found" };
  });

const unknownEvent = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 400;
    return { error: "unknown_event" };
  });

const paymentNotFound = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 404;
    return { error: "payment_not_found" };
  });

const vendorNotFound = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 404;
    return { error: "vendor_not_found" };
  });

const anotherVendor = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 409;
    return { error: "line_has_another_vendor" };
  });

const extraNotFound = (set: { status?: number | string }) => {
  set.status = 404;
  return { error: "extra_not_found" };
};

const extraOnBudget = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 409;
    return { error: "extra_on_budget" };
  });

const weddingNotFound = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 404;
    return { error: "wedding_not_found" };
  });

const internal = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 500;
    return { error: "Internal error" };
  });

function internalSync(set: { status?: number | string }) {
  set.status = 500;
  return { error: "Internal error" };
}

/**
 * Budget v1 — READ surface (platform Phase 1, [[platform-plan]] §4.2):
 *
 *   GET /api/organiser/weddings/:weddingId/budget   (weddingMember — any role incl. viewer)
 *
 * Split from the write factory so the read gate (weddingMember) never
 * cross-contaminates the write gates. Mirrors createTaskReadRoutes.
 *
 * Budget is a Gold module: every route here and in the write factory sits
 * behind `weddingTier(db, "gold")`, reads included, so a wedding below Gold
 * gets 402 `payment_required` and its data stays where it is. The one
 * exception is a line's vendor, which needs `"crimson"`. The wedding's
 * total is the one budget figure outside the gate — `PUT /settings` still
 * writes `budget_total_minor`, because onboarding asks for it on every tier.
 */
export const createBudgetReadRoutes = (db: Db, osnAuthOptions: OsnAuthOptions) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingMember(db))
        .use(weddingTier(db, "gold"))
        .get("/budget", async ({ weddingId, set }) => {
          if (!weddingId) return internalSync(set);
          return runCire(
            budgetService.get(weddingId).pipe(
              Effect.provideService(DbService, db),
              Effect.catchDefect(() => internal(set)),
            ),
          );
        }),
    );

/**
 * Budget v1 — WRITE surface (platform Phase 1, [[platform-plan]] §4.2):
 *
 *   POST   /budget/items                                   (weddingEditor)
 *   PATCH  /budget/items/:itemId                           (weddingEditor)
 *   DELETE /budget/items/:itemId                           (weddingEditor)
 *   POST   /budget/items/:itemId/payments                  (weddingEditor)
 *   PATCH  /budget/items/:itemId/payments/:paymentId       (weddingEditor)
 *   DELETE /budget/items/:itemId/payments/:paymentId       (weddingEditor)
 *   PUT    /budget/items/:itemId/vendor                    (weddingEditor, Crimson)
 *   POST   /budget/extras                                  (weddingEditor)
 *   POST   /budget/extras/:key/dismiss                     (weddingEditor)
 *   PUT    /budget/total                                   (weddingOwner)
 *
 * Gold only, like the read: a wedding below it gets 402 `payment_required`
 * after the role gate's 403. Linking a line to a vendor needs Crimson, as the
 * vendors do; on Gold the line keeps the link it has, and everything else about
 * it still reads and edits.
 *
 * The two `extras` routes add costs couples often miss as ordinary items, or
 * dismiss them. Both can be repeated: adding answers the item that is there. A
 * key that is not on the list is a 400 when adding and a 404 `extra_not_found`
 * when dismissing, and one with an item is a 409 `extra_on_budget` to dismiss.
 *
 * A per-head line naming an event outside the wedding is a 400 `unknown_event`.
 * A viewer gets 403 `read_only_role` on the editor writes; an editor gets 403 on
 * `PUT /budget/total` (owner-only, matching the Settings save it replaces). The
 * service re-scopes every write by wedding_id (payments via their parent item),
 * so a cross-tenant id 404s. `PUT /budget/total` delegates to the settings
 * service so `weddings.budget_total_minor` keeps ONE writer.
 */
export const createBudgetWriteRoutes = (db: Db, osnAuthOptions: OsnAuthOptions) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingEditor(db))
        .use(weddingTier(db, "gold"))
        .post("/budget/items", manualParse, async ({ weddingId, request, set }) => {
          if (!weddingId) return internalSync(set);
          const raw: unknown = await request.json().catch(() => null);
          return runCire(
            Effect.gen(function* () {
              const body = yield* Schema.decodeUnknownEffect(CreateBudgetItemBody)(raw);
              const item = yield* budgetService.createItem({ weddingId, ...body });
              return { item };
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.catchTag("SchemaError", () => badRequest(set)),
              Effect.catchTag("EventNotInWedding", () => unknownEvent(set)),
              Effect.catchDefect(() => internal(set)),
            ),
          );
        })
        .patch(
          "/budget/items/:itemId",
          manualParse,
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return internalSync(set);
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(UpdateBudgetItemBody)(raw);
                const item = yield* budgetService.updateItem({
                  weddingId,
                  itemId: params.itemId,
                  patch: body,
                });
                return { item };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTag("SchemaError", () => badRequest(set)),
                Effect.catchTag("BudgetItemNotInWedding", () => itemNotFound(set)),
                Effect.catchTag("EventNotInWedding", () => unknownEvent(set)),
                Effect.catchDefect(() => internal(set)),
              ),
            );
          },
        )
        .delete("/budget/items/:itemId", async ({ weddingId, params, set }) => {
          if (!weddingId) return internalSync(set);
          return runCire(
            budgetService.removeItem(weddingId, params.itemId).pipe(
              Effect.map(() => ({ ok: true as const })),
              Effect.provideService(DbService, db),
              Effect.catchTag("BudgetItemNotInWedding", () => itemNotFound(set)),
              Effect.catchDefect(() => internal(set)),
            ),
          );
        })
        .post("/budget/extras", manualParse, async ({ weddingId, request, set }) => {
          if (!weddingId) return internalSync(set);
          const raw: unknown = await request.json().catch(() => null);
          return runCire(
            Effect.gen(function* () {
              const { keys } = yield* Schema.decodeUnknownEffect(AddBudgetExtrasBody)(raw);
              return yield* budgetService.addExtras(weddingId, keys);
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.catchTag("SchemaError", () => badRequest(set)),
              Effect.catchDefect(() => internal(set)),
            ),
          );
        })
        .post("/budget/extras/:key/dismiss", manualParse, async ({ weddingId, params, set }) => {
          if (!weddingId) return internalSync(set);
          const { key } = params;
          if (!isBudgetExtraKey(key)) return extraNotFound(set);
          return runCire(
            budgetService.dismissExtra(weddingId, key).pipe(
              Effect.map(() => ({ ok: true as const })),
              Effect.provideService(DbService, db),
              Effect.catchTag("ExtraOnBudget", () => extraOnBudget(set)),
              Effect.catchDefect(() => internal(set)),
            ),
          );
        })
        .post(
          "/budget/items/:itemId/payments",
          manualParse,
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return internalSync(set);
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(CreatePaymentBody)(raw);
                const payment = yield* budgetService.addPayment({
                  weddingId,
                  itemId: params.itemId,
                  label: body.label,
                  amountMinor: body.amountMinor,
                  dueAt: body.dueAt,
                });
                return { payment };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTag("SchemaError", () => badRequest(set)),
                Effect.catchTag("BudgetItemNotInWedding", () => itemNotFound(set)),
                Effect.catchDefect(() => internal(set)),
              ),
            );
          },
        )
        .patch(
          "/budget/items/:itemId/payments/:paymentId",
          manualParse,
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return internalSync(set);
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(UpdatePaymentBody)(raw);
                const payment = yield* budgetService.updatePayment({
                  weddingId,
                  itemId: params.itemId,
                  paymentId: params.paymentId,
                  patch: body,
                });
                return { payment };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTag("SchemaError", () => badRequest(set)),
                Effect.catchTag("BudgetItemNotInWedding", () => itemNotFound(set)),
                Effect.catchTag("PaymentNotInItem", () => paymentNotFound(set)),
                Effect.catchDefect(() => internal(set)),
              ),
            );
          },
        )
        .delete("/budget/items/:itemId/payments/:paymentId", async ({ weddingId, params, set }) => {
          if (!weddingId) return internalSync(set);
          return runCire(
            budgetService
              .removePayment({
                weddingId,
                itemId: params.itemId,
                paymentId: params.paymentId,
              })
              .pipe(
                Effect.map(() => ({ ok: true as const })),
                Effect.provideService(DbService, db),
                Effect.catchTag("BudgetItemNotInWedding", () => itemNotFound(set)),
                Effect.catchTag("PaymentNotInItem", () => paymentNotFound(set)),
                Effect.catchDefect(() => internal(set)),
              ),
          );
        }),
    )
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingEditor(db))
        .use(weddingTier(db, "crimson"))
        .put(
          "/budget/items/:itemId/vendor",
          manualParse,
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return internalSync(set);
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(LinkVendorBody)(raw);
                const item = yield* budgetService.linkVendor({
                  weddingId,
                  itemId: params.itemId,
                  ...body,
                });
                return { item };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTag("SchemaError", () => badRequest(set)),
                Effect.catchTag("BudgetItemNotInWedding", () => itemNotFound(set)),
                Effect.catchTag("VendorNotInWedding", () => vendorNotFound(set)),
                Effect.catchTag("LineHasAnotherVendor", () => anotherVendor(set)),
                Effect.catchDefect(() => internal(set)),
              ),
            );
          },
        ),
    )
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingOwner(db))
        .use(weddingTier(db, "gold"))
        .put("/budget/total", manualParse, async ({ weddingId, osnProfileId, request, set }) => {
          if (!weddingId || !osnProfileId) return internalSync(set);
          const raw: unknown = await request.json().catch(() => null);
          return runCire(
            Effect.gen(function* () {
              const body = yield* Schema.decodeUnknownEffect(SetBudgetTotalBody)(raw);
              const settings = yield* weddingSettingsService.update(
                weddingId,
                { budgetTotalMinor: body.budgetTotalMinor },
                osnProfileId,
              );
              return { budgetTotalMinor: settings.budgetTotalMinor };
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.catchTag("SchemaError", () => badRequest(set)),
              Effect.catchTag("WeddingNotFound", () => weddingNotFound(set)),
              Effect.catchTag("SettingsWriteError", () => internal(set)),
              Effect.catchTag("WeddingNameShowsNothing", () => internal(set)),
              Effect.catchTag("RsvpDeadlineInPast", () => internal(set)),
              Effect.catchTag("UnknownCountry", () => internal(set)),
              Effect.catchTag("UnknownCurrency", () => internal(set)),
              Effect.catchTag("WeddingMonthInPast", () => internal(set)),
              Effect.catchTag("RsvpDeadlineMoved", () => internal(set)),
              Effect.catchTag("CurrencyLockedByCashGifts", () => internal(set)),
              Effect.catchDefect(() => internal(set)),
            ),
          );
        }),
    );

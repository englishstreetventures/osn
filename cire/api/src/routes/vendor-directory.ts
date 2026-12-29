import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService, driverErrorText } from "../db";
import type { Db } from "../db";
import { isServiceCategory } from "../lib/service-categories";
import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { rateLimitMiddlewareByUser } from "../middleware/rate-limit";
import { weddingEditor } from "../middleware/wedding-editor";
import { weddingMember } from "../middleware/wedding-member";
import { weddingTier } from "../middleware/wedding-tier";
import { runCire } from "../observability";
import { AddFromDirectoryBody } from "../schemas/vendors";
import { coupleCalendar } from "../services/couple-availability";
import { directoryService } from "../services/directory";
import { vendorsService } from "../services/vendors";

function clampInt(raw: unknown, def: number, min: number, max: number): number {
  const n = typeof raw === "string" ? Number.parseInt(raw, 10) : NaN;
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}

function internalSync(set: { status?: number | string }) {
  set.status = 500;
  return { error: "Internal error" };
}

const internal = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 500;
    return { error: "Internal error" };
  });

const manualParse = { parse: () => ({}) };

const badRequest = (set: { status?: number | string }, code = "invalid_category") =>
  Effect.sync(() => {
    set.status = 400;
    return { error: code };
  });
const notFound = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 404;
    return { error: "listing_not_found" };
  });
const conflict = (set: { status?: number | string }) =>
  Effect.sync(() => {
    set.status = 409;
    return { error: "already_in_wedding" };
  });

/**
 * Whether a failed add is the listing already in the wedding: the
 * `vendors_wedding_directory_uniq` index refusing the insert, which happens
 * when a second add lands between this one's listing read and its insert. The
 * read's `inWedding` column answers the common case; this maps the rare
 * concurrent collision to 409 instead of 500.
 *
 * Read through `driverErrorText`: on D1 the database's reason sits on the
 * error's `cause`, under drizzle's `Failed query: <statement>`. Matched on the
 * database's unquoted `table.column` wording, which the statement, quoting
 * every name, never contains.
 */
export function isDirectoryDuplicate(defect: unknown): boolean {
  const text = driverErrorText(defect);
  return text.includes("UNIQUE constraint failed") && text.includes("vendors.directory_vendor_id");
}

/**
 * The vendor directory, READ surface, on every plan:
 *
 *   GET /directory                                  (weddingMember) — one page of live listings
 *   GET /directory/:directoryVendorId/contact       (weddingMember) — a live listing's address and phone number, photos and packages
 *   GET /directory/:directoryVendorId/availability  (weddingMember) — when the vendor is free
 *
 * An owner, an editor or a viewer reads it; a helper does not. The order is auth
 * (401) → role (403) → `limiter` (429), whose budget is per person and shared with
 * {@link createVendorDirectoryWriteRoutes}. Each listing says whether it is in
 * the couple's vendor list (`inWedding`) and whether they have written to it
 * (`enquired`). A page holds no address and no phone number, so that a couple
 * asks for them one listing at a time, and of a listing's photos it holds the
 * first alone, as `cover`. `total` is counted for the first page alone, and null
 * on the others.
 */
export const createVendorDirectoryReadRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  limiter: RateLimiterBackend,
) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingMember(db))
        .use(rateLimitMiddlewareByUser(limiter))
        .get("/directory", async ({ weddingId, query, set }) => {
          if (!weddingId) return internalSync(set);
          const q = query as Record<string, string | undefined>;
          const category = q.category && isServiceCategory(q.category) ? q.category : null;
          return runCire(
            directoryService
              .browse(weddingId, {
                category,
                q: q.q ?? null,
                location: q.location ?? null,
                limit: clampInt(q.limit, 24, 1, 50),
                offset: clampInt(q.offset, 0, 0, 10_000),
              })
              .pipe(
                Effect.provideService(DbService, db),
                Effect.catchDefect(() => internal(set)),
              ),
          );
        })
        .get("/directory/:directoryVendorId/contact", ({ weddingId, params, set }) => {
          if (!weddingId) return internalSync(set);
          return runCire(
            Effect.gen(function* () {
              const details = yield* directoryService.getLiveDetails(params.directoryVendorId);
              if (!details) return yield* notFound(set);
              return details;
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.catchDefect(() => internal(set)),
            ),
          );
        })
        .get("/directory/:directoryVendorId/availability", async ({ weddingId, params, set }) => {
          if (!weddingId) return internalSync(set);
          return runCire(
            Effect.gen(function* () {
              const availability = yield* coupleCalendar(weddingId, params.directoryVendorId);
              if (!availability) return yield* notFound(set);
              return { availability };
            }).pipe(
              Effect.provideService(DbService, db),
              Effect.catchDefect(() =>
                Effect.logError("vendor availability failed", { action: "couple_read" }).pipe(
                  Effect.andThen(internal(set)),
                ),
              ),
            ),
          );
        }),
    );

/**
 * The vendor directory, WRITE surface, on Crimson alone:
 *
 *   POST /directory/:directoryVendorId/add  (weddingEditor) — add a live listing to the vendor list
 *
 * It writes the couple's vendor list, which is part of Crimson: a wedding below
 * it gets 402 `payment_required`. The order is auth (401) → role (403) → tier
 * (402) → `limiter` (429), so a 402 spends none of the budget.
 */
export const createVendorDirectoryWriteRoutes = (
  db: Db,
  osnAuthOptions: OsnAuthOptions,
  limiter: RateLimiterBackend,
) =>
  new Elysia({ prefix: "/api/organiser" })
    .use(osnAuth(osnAuthOptions))
    .group("/weddings/:weddingId", (group) =>
      group
        .use(weddingEditor(db))
        .use(weddingTier(db, "crimson"))
        .use(rateLimitMiddlewareByUser(limiter))
        .post(
          "/directory/:directoryVendorId/add",
          manualParse,
          async ({ weddingId, params, request, set }) => {
            if (!weddingId) return internalSync(set);
            const raw: unknown = await request.json().catch(() => null);
            return runCire(
              Effect.gen(function* () {
                const body = yield* Schema.decodeUnknownEffect(AddFromDirectoryBody)(raw);
                const listing = yield* directoryService.getLiveListingById(
                  params.directoryVendorId,
                  weddingId,
                );
                if (!listing) return yield* notFound(set);
                if (!listing.categories.includes(body.category)) return yield* badRequest(set);
                if (listing.inWedding) return yield* conflict(set);
                const vendor = yield* vendorsService.create({
                  weddingId,
                  name: listing.name,
                  category: body.category,
                  status: "researching",
                  contactName: null,
                  email: listing.email,
                  phone: listing.phone,
                  notes: null,
                  quotedMinor: null,
                  directoryVendorId: listing.id,
                });
                set.status = 201;
                return { vendor };
              }).pipe(
                Effect.provideService(DbService, db),
                Effect.catchTag("SchemaError", () => badRequest(set)),
                Effect.catchDefect((d) =>
                  isDirectoryDuplicate(d) ? conflict(set) : internal(set),
                ),
              ),
            );
          },
        ),
    );

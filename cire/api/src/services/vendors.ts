import { directoryVendors, vendors, type VendorStatus } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { and, asc, desc, eq } from "drizzle-orm";
import { Data, Effect } from "effect";

import { DbService, commitGroupedBatches, dbQuery } from "../db";
import { inviteEmail, linkedListing } from "./vendor-invitable";

/** No vendor with this id under this wedding (missing or another wedding's). 404-class. */
export class VendorNotInWedding extends Data.TaggedError("VendorNotInWedding") {}

export interface VendorDto {
  id: string;
  weddingId: string;
  directoryVendorId: string | null;
  name: string;
  category: string;
  status: VendorStatus;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  notes: string | null;
  quotedMinor: number | null;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

/** A vendor as `GET …/vendors` answers it. No write answers `inviteEmail` or `listingGone`. */
export interface VendorListItemDto extends VendorDto {
  /** The listing's address, while its claim invite can be sent again; null when it cannot. Never says why. */
  inviteEmail: string | null;
  /** Whether the vendor was linked to a listing that has since been deleted. */
  listingGone: boolean;
}

interface CreateVendorInput {
  weddingId: string;
  name: string;
  category: string;
  status?: VendorStatus;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  notes: string | null;
  quotedMinor: number | null;
  directoryVendorId?: string | null;
}

interface UpdateVendorPatch {
  name?: string;
  category?: string;
  status?: VendorStatus;
  contactName?: string | null;
  email?: string | null;
  phone?: string | null;
  notes?: string | null;
  quotedMinor?: number | null;
}

export interface VendorRow {
  id: string;
  weddingId: string;
  directoryVendorId: string | null;
  name: string;
  category: string;
  status: VendorStatus;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  notes: string | null;
  quotedMinor: number | null;
  sortOrder: number;
  createdAt: Temporal.Instant;
  updatedAt: Temporal.Instant;
}

export const toVendorDto = (r: VendorRow): VendorDto => ({
  id: r.id,
  weddingId: r.weddingId,
  directoryVendorId: r.directoryVendorId,
  name: r.name,
  category: r.category,
  status: r.status,
  contactName: r.contactName,
  email: r.email,
  phone: r.phone,
  notes: r.notes,
  quotedMinor: r.quotedMinor,
  sortOrder: r.sortOrder,
  createdAt: r.createdAt.epochMilliseconds,
  updatedAt: r.updatedAt.epochMilliseconds,
});

export const vendorsService = {
  list(weddingId: string): Effect.Effect<VendorListItemDto[], never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const rows = yield* dbQuery(() =>
        db
          .select({ vendor: vendors, inviteEmail, listingId: directoryVendors.id })
          .from(vendors)
          .leftJoin(directoryVendors, linkedListing)
          .where(eq(vendors.weddingId, weddingId))
          .orderBy(asc(vendors.status), asc(vendors.sortOrder))
          .all(),
      );
      return rows.map((row) =>
        Object.assign(toVendorDto(row.vendor), {
          inviteEmail: row.inviteEmail,
          listingGone: row.vendor.directoryVendorId !== null && row.listingId === null,
        }),
      );
    }).pipe(Effect.withSpan("cire.vendors.list"));
  },

  create(input: CreateVendorInput): Effect.Effect<VendorDto, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const status = input.status ?? "researching";
      const [top] = yield* dbQuery(() =>
        db
          .select({ sortOrder: vendors.sortOrder })
          .from(vendors)
          .where(and(eq(vendors.weddingId, input.weddingId), eq(vendors.status, status)))
          .orderBy(desc(vendors.sortOrder))
          .limit(1)
          .all(),
      );
      const maxSort = top?.sortOrder ?? -1;
      const id = `ven_${crypto.randomUUID()}`;
      const now = Temporal.Now.instant();
      const row: VendorRow = {
        id,
        weddingId: input.weddingId,
        directoryVendorId: input.directoryVendorId ?? null,
        name: input.name,
        category: input.category,
        status,
        contactName: input.contactName,
        email: input.email,
        phone: input.phone,
        notes: input.notes,
        quotedMinor: input.quotedMinor,
        sortOrder: maxSort + 1,
        createdAt: now,
        updatedAt: now,
      };
      yield* dbQuery(() => db.insert(vendors).values(row).run());
      return toVendorDto(row);
    }).pipe(Effect.withSpan("cire.vendors.create"));
  },

  update(
    weddingId: string,
    vendorId: string,
    patch: UpdateVendorPatch,
  ): Effect.Effect<VendorDto, VendorNotInWedding, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;

      const set: Partial<VendorRow> = { updatedAt: Temporal.Now.instant() };
      if (patch.name !== undefined) set.name = patch.name;
      if (patch.category !== undefined) set.category = patch.category;
      if (patch.status !== undefined) set.status = patch.status;
      if (patch.contactName !== undefined) set.contactName = patch.contactName;
      if (patch.email !== undefined) set.email = patch.email;
      if (patch.phone !== undefined) set.phone = patch.phone;
      if (patch.notes !== undefined) set.notes = patch.notes;
      if (patch.quotedMinor !== undefined) set.quotedMinor = patch.quotedMinor;

      const [updated] = yield* dbQuery(() =>
        db
          .update(vendors)
          .set(set)
          .where(and(eq(vendors.id, vendorId), eq(vendors.weddingId, weddingId)))
          .returning()
          .all(),
      );
      if (!updated) return yield* Effect.fail(new VendorNotInWedding());
      return toVendorDto(updated as VendorRow);
    }).pipe(Effect.withSpan("cire.vendors.update"));
  },

  remove(weddingId: string, vendorId: string): Effect.Effect<void, VendorNotInWedding, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [removed] = yield* dbQuery(() =>
        db
          .delete(vendors)
          .where(and(eq(vendors.id, vendorId), eq(vendors.weddingId, weddingId)))
          .returning({ id: vendors.id })
          .all(),
      );
      if (!removed) return yield* Effect.fail(new VendorNotInWedding());
    }).pipe(Effect.withSpan("cire.vendors.remove"));
  },

  reorder(
    weddingId: string,
    status: VendorStatus,
    orderedIds: readonly string[],
  ): Effect.Effect<void, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      yield* dbQuery(() =>
        commitGroupedBatches(
          db,
          orderedIds.map((id, index) => [
            db
              .update(vendors)
              .set({ sortOrder: index })
              .where(
                and(
                  eq(vendors.id, id),
                  eq(vendors.weddingId, weddingId),
                  eq(vendors.status, status),
                ),
              ),
          ]),
        ),
      );
    }).pipe(Effect.withSpan("cire.vendors.reorder"));
  },
};

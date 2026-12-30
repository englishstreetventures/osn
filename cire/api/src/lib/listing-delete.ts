import {
  type DeletionRecord,
  type DeletionRecordRefused,
  type DeletionRecordStore,
  type DeletionRecordWriteError,
  withDeletionRecord,
  type WriteDeletionRecord,
} from "@shared/db-utils/deletion-records";
import { Effect } from "effect";

import type { DbService } from "../db";
import { metricVendorListingDeleted } from "../metrics";
import type {
  DeletedListing,
  ListingAwaitingConfirmation,
  ListingDeletion,
  ListingNotFound,
} from "../services/directory";
import type { AssetsBucket } from "../services/invite-assets";
import { reapR2Objects } from "../services/r2-cleanup";
import { afterWrite, instrumentDeletionRecords } from "./deletion-records";

type Refused = ListingAwaitingConfirmation | ListingNotFound;
type Unrecorded = DeletionRecordRefused | DeletionRecordWriteError;

const isRefused = (error: Refused | Unrecorded): error is Refused =>
  error._tag === "ListingNotFound" || error._tag === "ListingAwaitingConfirmation";

/**
 * Every delete of a listing, whoever asks: its record first, taken back when
 * `remove` refuses, then the listing, then its photos' objects once the answer
 * no longer waits on them. Counts how it ended. Run it under `runToTheEnd`.
 */
export const deleteRecordedListing = (
  request: Request,
  {
    deletionRecords,
    assets,
  }: {
    readonly deletionRecords: DeletionRecordStore;
    readonly assets: AssetsBucket | undefined;
  },
  remove: (
    beforeWrite: WriteDeletionRecord<ListingDeletion>,
  ) => Effect.Effect<DeletedListing, Refused | Unrecorded, DbService>,
): Effect.Effect<void, Refused | Unrecorded, DbService> =>
  withDeletionRecord(instrumentDeletionRecords(deletionRecords), {
    build: ({ at, listingId }: ListingDeletion): DeletionRecord => ({
      v: 1,
      kind: "vendor_listing_deleted",
      at,
      listingId,
    }),
    perform: remove,
    accepted: () => true,
    refused: isRefused,
  }).pipe(
    Effect.tap(({ imageKeys }) =>
      Effect.promise(() =>
        afterWrite(request, Effect.asVoid(reapR2Objects(assets, "assets", imageKeys))),
      ),
    ),
    Effect.tap(() => Effect.sync(() => metricVendorListingDeleted("ok"))),
    Effect.tapError((error) =>
      Effect.sync(() => metricVendorListingDeleted(isRefused(error) ? "refused" : "error")),
    ),
    Effect.tapDefect(() => Effect.sync(() => metricVendorListingDeleted("error"))),
    Effect.asVoid,
  );

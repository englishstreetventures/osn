import { expect, it } from "bun:test";

import { directoryVendors } from "@cire/db";
import { memoryDeletionRecordBucket, SWEEP_STOP_KEY } from "@shared/db-utils/deletion-replay";
import { Temporal } from "@shared/temporal";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb } from "../../src/db/setup";
import { runCire } from "../../src/observability";
import { claimReviewService } from "../../src/services/claim-review";

it("a sweep the restore stop holds hands nothing over, and answers how many claims still wait", async () => {
  const db = createDb(":memory:");
  const now = Temporal.Now.instant();
  db.insert(directoryVendors)
    .values({
      id: "dv_waiting",
      name: "Rosewood",
      listed: "draft",
      reviewOrgId: "org_waiting",
      reviewProfileId: "usr_waiting",
      reviewRequestedAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  const bucket = memoryDeletionRecordBucket();
  await bucket.put(SWEEP_STOP_KEY, "restore");
  const swept = await runCire(
    claimReviewService
      .sweep(null, { restoreStop: { bucket, deployed: true } })
      .pipe(Effect.provideService(DbService, db)),
  );
  expect(swept).toEqual({ handedOff: 0, pending: 1 });
});

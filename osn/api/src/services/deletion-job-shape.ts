// DEFER: this module, for deletion jobs written before the restore record, stays until englishstreetventures/osn#2299 lands.
import { deletionJobs, type DeletionJob } from "@osn/db/schema";
import type { DbService } from "@osn/db/service";
import { and, eq, exists, isNull, sql, type SQL } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";

/** Whether `job` predates the restore record. */
export const jobPredatesRestoreRecord = (job: Pick<DeletionJob, "restore">): boolean =>
  job.restore === null;

/**
 * True for a row whose account has a pending deletion job that predates the
 * restore record: the same test as {@link jobPredatesRestoreRecord}, in SQL.
 */
export const accountHasJobPredatingRestoreRecord = (
  db: DbService["db"],
  accountColumn: AnySQLiteColumn,
): SQL =>
  exists(
    db
      .select({ one: sql`1` })
      .from(deletionJobs)
      .where(and(eq(deletionJobs.accountId, accountColumn), isNull(deletionJobs.restore))),
  );

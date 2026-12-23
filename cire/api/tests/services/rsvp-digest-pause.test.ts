import { describe, expect, it } from "bun:test";

import { hostRsvpNotices } from "@cire/db";
import { memoryDeletionRecordBucket, SWEEP_STOP_KEY } from "@shared/db-utils/deletion-replay";
import { EmailService, type SendEmailInput } from "@shared/email";
import { Temporal } from "@shared/temporal";
import { Effect, Layer } from "effect";

import { DbService } from "../../src/db";
import { createDb } from "../../src/db/setup";
import { runCire } from "../../src/observability";
import type { PurgeStopOptions } from "../../src/services/purge-stop";
import { rsvpDigestService, type RsvpDigestResult } from "../../src/services/rsvp-digest";
import { recordStatements } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { fullWeddingStatements } from "../test-helpers/full-wedding";

const W = "wed_paused";
const OWNER = "usr_paused_owner";
const NONE = { sent: 0, failed: 0, noAddress: 0, lookupFailed: 0, deferred: 0 };

type RestoreStop = Pick<PurgeStopOptions, "bucket" | "deployed">;

async function digest(restoreStop: RestoreStop, now = Temporal.Now.instant()) {
  const db = createDb(":memory:");
  for (const statement of fullWeddingStatements(W, { owner: OWNER })) db.run(statement);
  const before = db.select().from(hostRsvpNotices).all();
  const sent: string[] = [];
  const asked: string[] = [];
  const statements = recordStatements(db);
  let result: RsvpDigestResult | undefined;
  const logs = await captureLogs(async () => {
    result = await runCire(
      rsvpDigestService
        .sendDailyDigests({
          organiserOrigin: "https://host.example.test",
          lookup: async (ids) => {
            asked.push(...ids);
            return { answered: true, emails: new Map([[OWNER, "owner@example.test"]]) };
          },
          restoreStop,
          now,
        })
        .pipe(
          Effect.provideService(DbService, db),
          Effect.provide(
            Layer.succeed(EmailService, {
              send: (input: SendEmailInput) => Effect.sync(() => void sent.push(input.to)),
            }),
          ),
        ),
    );
  });
  const queries = statements.length;
  const moved = JSON.stringify(db.select().from(hostRsvpNotices).all()) !== JSON.stringify(before);
  return { result, sent, asked, queries, moved, logs };
}

describe("the daily RSVP digest while a restore's stop stands", () => {
  const stopped = async () => {
    const bucket = memoryDeletionRecordBucket();
    await bucket.put(SWEEP_STOP_KEY, "restore\n");
    return bucket;
  };
  const PAUSED = { result: NONE, sent: [], asked: [], queries: 0, moved: false };

  it("reads and mails nothing, moves no marker, and warns with the stop's age", async () => {
    const now = Temporal.Now.instant().add({ hours: 48, minutes: 1 });
    for (const deployed of [true, false]) {
      // oxlint-disable-next-line no-await-in-loop -- one tier at a time
      const { logs, ...run } = await digest({ bucket: await stopped(), deployed }, now);
      expect(run).toEqual(PAUSED);
      expect(logs).toMatch(/WARN[^\n]*rsvp digest paused by the restore stop\s*\{"age_days":2\}/);
      for (const id of [W, OWNER]) expect(logs).not.toContain(id);
    }
  });

  it("does the same, as an error, when the bucket cannot say or a deployed Worker has none bound", async () => {
    for (const restoreStop of [
      { bucket: { head: () => Promise.reject(new Error("R2 unavailable")) }, deployed: true },
      { bucket: undefined, deployed: true },
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one bucket at a time
      const { logs, ...run } = await digest(restoreStop);
      expect(run).toEqual(PAUSED);
      expect(logs).toMatch(/ERROR[^\n]*rsvp digest paused by the restore stop/);
    }
  });

  it("sends when no stop stands, or a local run binds no bucket", async () => {
    for (const restoreStop of [
      { bucket: memoryDeletionRecordBucket(), deployed: true },
      { bucket: undefined, deployed: false },
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one bucket at a time
      const { logs, sent, moved, result } = await digest(restoreStop);
      expect({ sent, moved, result }).toEqual({
        sent: ["owner@example.test"],
        moved: true,
        result: { ...NONE, sent: 1 },
      });
      expect(logs).not.toContain("paused");
    }
  });
});

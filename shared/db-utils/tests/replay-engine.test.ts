import { Cause, Effect, Exit } from "effect";
import { describe, expect, it } from "vitest";

import { type DeletionRecord, r2DeletionRecordStore } from "../src/deletion-records";
import { memoryDeletionRecordBucket } from "../src/deletion-replay";
import { type ReplayProduct, runReplayCall } from "../src/replay-engine";

// The one way a replay call can go wrong that no product's route test
// reaches: a product that makes no progress at all. Each call would answer
// the same cursor, and the operator's script would call again until its call
// limit. The engine dies instead, before it writes the operator list.

const SINCE = 1_790_000_000_000;
const UNTIL = SINCE + 3_600_000;
const RUN = SINCE + 7_200_000;

type Erased = Extract<DeletionRecord, { readonly kind: "account_erased" }>;

describe("runReplayCall", () => {
  it("dies when a call records nothing and spends nothing", async () => {
    const bucket = memoryDeletionRecordBucket();
    await Effect.runPromise(
      r2DeletionRecordStore(bucket).write({
        v: 1,
        kind: "account_erased",
        at: SINCE,
        accountId: "acc_stuck",
        profileIds: ["usr_stuck"],
      }),
    );
    const stuck: ReplayProduct<Erased, "account_erased", null> = {
      kinds: ["account_erased"],
      isRecord: (record): record is Erased => record.kind === "account_erased",
      subjectOf: (record) => record.accountId,
      budget: 40,
      metric: () => {},
      context: () => Effect.succeed(null),
      // Cannot afford even its first step, on every call.
      apply: ({ subject, fromIndex }) =>
        Effect.succeed({ spent: 0, stoppedAt: subject.records[fromIndex]!.key }),
    };

    const exit = await Effect.runPromiseExit(
      runReplayCall(stuck, {
        bucket,
        sinceMs: SINCE,
        untilMs: UNTIL,
        run: RUN,
        dryRun: false,
        cursor: null,
      }),
    );

    expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
    expect(Exit.isFailure(exit) && Cause.hasFails(exit.cause)).toBe(false);
    // The check runs before the live call's list write.
    const lists = await bucket.list({ prefix: "operator/" });
    expect(lists.objects).toEqual([]);
  });
});

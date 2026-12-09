import { Cause, Effect, Exit } from "effect";
import { describe, expect, it } from "vitest";

import { type DeletionRecord, r2DeletionRecordStore } from "../src/deletion-records";
import {
  type DeletionRecordBucket,
  memoryDeletionRecordBucket,
  type OperatorEntry,
  operatorListKey,
} from "../src/deletion-replay";
import { type ReplayCallInput, type ReplayProduct, runReplayCall } from "../src/replay-engine";

const SINCE = 1_790_000_000_000;
const UNTIL = SINCE + 3_600_000;
const RUN = SINCE + 7_200_000;

type Erased = Extract<DeletionRecord, { readonly kind: "account_erased" }>;

const erased = (bucket: DeletionRecordBucket, accountId: string, at: number) =>
  Effect.runPromise(
    r2DeletionRecordStore(bucket).write({
      v: 1,
      kind: "account_erased",
      at,
      accountId,
      profileIds: [`usr_${accountId}`],
    }),
  );

const product = <Ctx>(
  rest: Pick<ReplayProduct<Erased, "account_erased", Ctx>, "context" | "apply">,
): ReplayProduct<Erased, "account_erased", Ctx> => ({
  kinds: ["account_erased"],
  isRecord: (record): record is Erased => record.kind === "account_erased",
  subjectOf: (record) => record.accountId,
  budget: 40,
  metric: () => {},
  ...rest,
});

const live = (bucket: DeletionRecordBucket, cursor: string | null = null): ReplayCallInput => ({
  bucket,
  sinceMs: SINCE,
  untilMs: UNTIL,
  run: RUN,
  dryRun: false,
  cursor,
});

const storedList = async (bucket: DeletionRecordBucket) => {
  const object = await bucket.get(operatorListKey(SINCE, RUN));
  if (object === null) return null;
  return (JSON.parse(await object.text()) as { entries: OperatorEntry[] }).entries;
};

const dies = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) && Cause.hasDies(exit.cause) && !Cause.hasFails(exit.cause);

describe("runReplayCall", () => {
  it("dies when a call records nothing and spends nothing", async () => {
    const bucket = memoryDeletionRecordBucket();
    await erased(bucket, "acc_stuck", SINCE);
    const stuck = product({
      context: () => Effect.succeed(null),
      apply: ({ subject, fromIndex }) =>
        Effect.succeed({ spent: 0, stoppedAt: subject.records[fromIndex]!.key }),
    });

    const exit = await Effect.runPromiseExit(runReplayCall(stuck, live(bucket)));

    expect(dies(exit)).toBe(true);
    const lists = await bucket.list({ prefix: "operator/" });
    expect(lists.objects).toEqual([]);
  });

  it("finishes a call whose only progress is an entry sent to the operator, and lists it", async () => {
    const bucket = memoryDeletionRecordBucket();
    await erased(bucket, "acc_owner", SINCE);
    const sendsOnly = product({
      context: () => Effect.succeed(null),
      apply: ({ subject, toOperator }) =>
        Effect.sync(() => {
          toOperator({
            key: subject.records[0]!.key,
            kind: "wedding",
            reason: "would_leave_no_owner",
            subject: "wed_kept",
          });
          return { spent: 0, stoppedAt: null };
        }),
    });

    const result = await Effect.runPromise(runReplayCall(sendsOnly, live(bucket)));

    expect({ done: result.done, operatorList: result.operatorList }).toEqual({
      done: true,
      operatorList: 1,
    });
    expect(
      (await storedList(bucket))?.map(({ kind, reason, subject }) => [kind, reason, subject]),
    ).toEqual([["wedding", "would_leave_no_owner", "wed_kept"]]);
  });

  it("dies when an entry sent to the operator names a record of another subject, writing no list", async () => {
    const bucket = memoryDeletionRecordBucket();
    await erased(bucket, "acc_a", SINCE);
    await erased(bucket, "acc_b", SINCE + 1);
    const foreign = product({
      context: ({ pending }) =>
        Effect.succeed(pending.flatMap(({ subject }) => subject.records.map((r) => r.key))),
      apply: ({ subject, ctx, record, toOperator }) =>
        Effect.sync(() => {
          const own = subject.records[0]!.key;
          record({ key: own, kind: "account_erased", outcome: "applied" });
          toOperator({
            key: ctx.find((key) => key !== own)!,
            kind: "wedding",
            reason: "would_leave_no_owner",
            subject: "wed_kept",
          });
          return { spent: 1, stoppedAt: null };
        }),
    });

    const exit = await Effect.runPromiseExit(runReplayCall(foreign, live(bucket)));

    expect(dies(exit)).toBe(true);
    expect((await bucket.list({ prefix: "operator/" })).objects).toEqual([]);
  });

  it("lists an entry once when one call sends it twice and a later call of the run sends it again", async () => {
    const bucket = memoryDeletionRecordBucket();
    await erased(bucket, "acc_a", SINCE);
    await erased(bucket, "acc_a", SINCE + 1);
    const send = (toOperator: (entry: OperatorEntry) => void, key: string, reason: string) =>
      toOperator({ key, kind: "wedding", reason, subject: "wed_kept" });
    const twice = product({
      context: () => Effect.succeed(null),
      apply: ({ subject, fromIndex, record, toOperator }) =>
        Effect.sync(() => {
          const [first, second] = subject.records.map((r) => r.key) as [string, string];
          if (fromIndex === 0) {
            record({ key: first, kind: "account_erased", outcome: "applied" });
            send(toOperator, first, "first_send");
            send(toOperator, first, "second_send");
            return { spent: 1, stoppedAt: second };
          }
          record({ key: second, kind: "account_erased", outcome: "applied" });
          send(toOperator, first, "later_call");
          return { spent: 1, stoppedAt: null };
        }),
    });

    const one = await Effect.runPromise(runReplayCall(twice, live(bucket)));
    expect(one.operatorList).toBe(1);
    expect((await storedList(bucket))?.map((e) => e.reason)).toEqual(["second_send"]);

    const two = await Effect.runPromise(runReplayCall(twice, live(bucket, one.cursor)));
    expect({ done: two.done, operatorList: two.operatorList }).toEqual({
      done: true,
      operatorList: 1,
    });
    expect((await storedList(bucket))?.map((e) => e.reason)).toEqual(["later_call"]);
  });

  it("keeps two entries of one record and kind that name different subjects", async () => {
    const bucket = memoryDeletionRecordBucket();
    await erased(bucket, "acc_owner", SINCE);
    const twoWeddings = product({
      context: () => Effect.succeed(null),
      apply: ({ subject, toOperator }) =>
        Effect.sync(() => {
          const key = subject.records[0]!.key;
          for (const wedding of ["wed_a", "wed_b"]) {
            toOperator({ key, kind: "wedding", reason: "would_leave_no_owner", subject: wedding });
          }
          return { spent: 0, stoppedAt: null };
        }),
    });

    const result = await Effect.runPromise(runReplayCall(twoWeddings, live(bucket)));

    expect(result.operatorList).toBe(2);
    expect((await storedList(bucket))?.map((e) => e.subject).toSorted()).toEqual([
      "wed_a",
      "wed_b",
    ]);
  });

  it("lists the same key, kind and subject once when two calls of a run send it", async () => {
    const bucket = memoryDeletionRecordBucket();
    await erased(bucket, "acc_a", SINCE);
    await erased(bucket, "acc_a", SINCE + 1);
    const sendsSame = product({
      context: () => Effect.succeed(null),
      apply: ({ subject, fromIndex, record, toOperator }) =>
        Effect.sync(() => {
          const [first, second] = subject.records.map((r) => r.key) as [string, string];
          toOperator({
            key: first,
            kind: "wedding",
            reason: "would_leave_no_owner",
            subject: "wed_a",
          });
          if (fromIndex === 0) {
            record({ key: first, kind: "account_erased", outcome: "applied" });
            return { spent: 1, stoppedAt: second };
          }
          record({ key: second, kind: "account_erased", outcome: "applied" });
          return { spent: 1, stoppedAt: null };
        }),
    });

    const one = await Effect.runPromise(runReplayCall(sendsSame, live(bucket)));
    const two = await Effect.runPromise(runReplayCall(sendsSame, live(bucket, one.cursor)));

    expect(two.done).toBe(true);
    expect((await storedList(bucket))?.map((e) => [e.kind, e.subject])).toEqual([
      ["wedding", "wed_a"],
    ]);
  });
});

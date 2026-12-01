import { describe, expect, it } from "bun:test";

import { Effect, Exit } from "effect";

import {
  memoryOwnerNoticeMarkers,
  type OwnerNoticeMarker,
  r2OwnerNoticeMarkers,
} from "../../src/lib/owner-notice-markers";

/**
 * The marker that a wedding's remaining owners were told an erasure took their
 * payout account's holder. It lives in the deletion-record bucket, beside
 * erased people's records, so it must hold ids and nothing else, and its key
 * must name no one.
 */

const MARKER: OwnerNoticeMarker = {
  v: 1,
  kind: "payout_holder_erased",
  at: 1_790_000_000_000,
  weddingId: "wed_one",
  accountId: "acc_erased",
};

/** A bucket that records every call it gets and keeps what it is given. */
function recordingBucket() {
  const objects = new Map<string, string>();
  const calls: string[] = [];
  const types: (string | undefined)[] = [];
  return {
    objects,
    calls,
    types,
    head: async (key: string) => {
      calls.push(`head ${key}`);
      return objects.has(key) ? {} : null;
    },
    put: async (
      key: string,
      value: string,
      options?: { httpMetadata?: { contentType?: string } },
    ) => {
      calls.push(`put ${key}`);
      types.push(options?.httpMetadata?.contentType);
      objects.set(key, value);
      return {};
    },
  };
}

const failure = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? JSON.stringify(exit.cause) : "succeeded";

describe("owner-notice markers", () => {
  it("refuses an address or a name in place of an id, and asks the bucket nothing", async () => {
    const bucket = recordingBucket();
    const markers = r2OwnerNoticeMarkers(bucket);
    for (const bad of [
      { ...MARKER, accountId: "person@example.test" },
      { ...MARKER, weddingId: "Ama and Jonah" },
      { ...MARKER, weddingId: "../records/x" },
    ]) {
      const marked = await Effect.runPromiseExit(markers.mark(bad));
      expect(failure(marked)).toContain('"reason":"refused"');
      const seen = await Effect.runPromiseExit(markers.seen(bad));
      expect(failure(seen)).toContain('"reason":"refused"');
    }
    // A field the marker does not carry is refused too.
    const extra = await Effect.runPromiseExit(
      markers.mark({ ...MARKER, email: "person@example.test" } as OwnerNoticeMarker),
    );
    expect(failure(extra)).toContain('"reason":"refused"');
    expect(bucket.calls).toEqual([]);
  });

  it("keys each wedding and account apart, under a key that names neither", async () => {
    const bucket = recordingBucket();
    const markers = r2OwnerNoticeMarkers(bucket);
    await Effect.runPromise(markers.mark(MARKER));
    const [key, ...rest] = [...bucket.objects.keys()];
    expect(rest).toEqual([]);
    expect(key).toMatch(/^owner-notices\/payout-holder-erased\/[0-9a-f]{64}\.json$/);
    expect(key).not.toContain("wed_one");
    expect(key).not.toContain("acc_erased");
    // The body holds the ids and nothing more, stored as JSON.
    expect(JSON.parse(bucket.objects.get(key!)!)).toEqual(MARKER);
    expect(bucket.types).toEqual(["application/json"]);

    expect(await Effect.runPromise(markers.seen(MARKER))).toBe(true);
    for (const other of [
      { ...MARKER, accountId: "acc_other" },
      { ...MARKER, weddingId: "wed_two" },
      // The ids swapped name another pair.
      { ...MARKER, weddingId: "acc_erased", accountId: "wed_one" },
    ]) {
      expect({ other, seen: await Effect.runPromise(markers.seen(other)) }).toEqual({
        other,
        seen: false,
      });
    }
  });

  it("answers a bucket that fails or does not answer in time as a failure, never as seen", async () => {
    const markers = r2OwnerNoticeMarkers(
      {
        head: () => Promise.reject(new Error("r2 down")),
        put: () => new Promise(() => undefined),
      },
      { timeoutMs: 20 },
    );
    expect(failure(await Effect.runPromiseExit(markers.seen(MARKER)))).toContain(
      '"reason":"failed"',
    );
    expect(failure(await Effect.runPromiseExit(markers.mark(MARKER)))).toContain(
      '"reason":"timeout"',
    );
    const hung = r2OwnerNoticeMarkers(
      { head: () => new Promise(() => undefined), put: () => Promise.reject(new Error("no")) },
      { timeoutMs: 20 },
    );
    expect(failure(await Effect.runPromiseExit(hung.seen(MARKER)))).toContain('"reason":"timeout"');
    expect(failure(await Effect.runPromiseExit(hung.mark(MARKER)))).toContain('"reason":"failed"');
  });

  it("the memory store finds what it marked, by the same key", async () => {
    const markers = memoryOwnerNoticeMarkers();
    expect(await Effect.runPromise(markers.seen(MARKER))).toBe(false);
    await Effect.runPromise(markers.mark(MARKER));
    expect(await Effect.runPromise(markers.seen(MARKER))).toBe(true);
    expect(markers.markers()).toEqual([MARKER]);
  });
});

import { describe, expect, it } from "bun:test";

import { Effect, Exit } from "effect";

import {
  LOCAL_OWNER_NOTICE_MARK_SECRET,
  type OwnerNoticeMarker,
  ownerNoticeMarkersFor,
  r2OwnerNoticeMarkers,
} from "../../src/lib/owner-notice-markers";

/**
 * The mark that a wedding's remaining owners were told an erasure took their
 * payout account's holder. It lives in the deletion-record bucket, beside
 * erased people's records, so it holds ids and keyed digests of the owners
 * told, and nothing else; its key names no one; and with no key it keeps
 * nothing.
 */

const KEY = "test-owner-notice-mark-secret-of-32+chars";
const TOLD = "a".repeat(64);

const MARKER: OwnerNoticeMarker = {
  v: 1,
  kind: "payout_holder_erased",
  at: 1_790_000_000_000,
  weddingId: "wed_one",
  accountId: "acc_erased",
  told: [TOLD],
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
    get: async (key: string) => {
      calls.push(`get ${key}`);
      const body = objects.get(key);
      return body === undefined ? null : { text: async () => body };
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
  it("refuses an address or a name in place of an id or a digest, and asks the bucket nothing", async () => {
    const bucket = recordingBucket();
    const markers = r2OwnerNoticeMarkers(bucket, { key: KEY });
    for (const bad of [
      { ...MARKER, accountId: "person@example.test" },
      { ...MARKER, weddingId: "Ama and Jonah" },
      { ...MARKER, weddingId: "../records/x" },
      { ...MARKER, told: ["usr_other_owner"] },
      { ...MARKER, told: ["owner@example.test"] },
      { ...MARKER, told: [`zz${TOLD}`] },
      { ...MARKER, told: [`${TOLD}zz`] },
      { ...MARKER, told: Array.from({ length: 501 }, () => TOLD) },
    ]) {
      const marked = await Effect.runPromiseExit(markers.mark(bad));
      expect(failure(marked)).toContain('"_tag":"OwnerNoticeMarkerError"');
      expect(failure(marked)).toContain('"reason":"refused"');
    }
    for (const bad of [
      { ...MARKER, accountId: "person@example.test" },
      { ...MARKER, weddingId: "../records/x" },
    ]) {
      const read = await Effect.runPromiseExit(markers.read(bad));
      expect(failure(read)).toContain('"reason":"refused"');
    }
    // A field the mark does not carry is refused too, a salt included.
    for (const extra of [
      { ...MARKER, email: "person@example.test" },
      { ...MARKER, salt: "0123456789abcdef0123456789abcdef" },
    ]) {
      const exit = await Effect.runPromiseExit(markers.mark(extra as OwnerNoticeMarker));
      expect(failure(exit)).toContain('"reason":"refused"');
    }
    expect(bucket.calls).toEqual([]);
  });

  it("holds up to 500 owners told", async () => {
    const markers = r2OwnerNoticeMarkers(recordingBucket(), { key: KEY });
    const full = { ...MARKER, told: Array.from({ length: 500 }, () => TOLD) };
    await Effect.runPromise(markers.mark(full));
    expect(await Effect.runPromise(markers.read(full))).toEqual(full);
  });

  it("keys each wedding and account apart, under a key that names neither, and reads back what it wrote", async () => {
    const bucket = recordingBucket();
    const markers = r2OwnerNoticeMarkers(bucket, { key: KEY });
    await Effect.runPromise(markers.mark(MARKER));
    const [key, ...rest] = [...bucket.objects.keys()];
    expect(rest).toEqual([]);
    expect(key).toMatch(/^owner-notices\/payout-holder-erased\/[0-9a-f]{64}\.json$/);
    expect(key).not.toContain("wed_one");
    expect(key).not.toContain("acc_erased");
    // The body holds the ids and the digests, and nothing more, as JSON.
    expect(JSON.parse(bucket.objects.get(key!)!)).toEqual(MARKER);
    expect(bucket.types).toEqual(["application/json"]);

    expect(await Effect.runPromise(markers.read(MARKER))).toEqual(MARKER);
    for (const other of [
      { ...MARKER, accountId: "acc_other" },
      { ...MARKER, weddingId: "wed_two" },
      // The ids swapped name another pair.
      { ...MARKER, weddingId: "acc_erased", accountId: "wed_one" },
    ]) {
      expect({ other, read: await Effect.runPromise(markers.read(other)) }).toEqual({
        other,
        read: null,
      });
    }
  });

  it("reads a body that is not a mark as a failure, never as told", async () => {
    const bucket = recordingBucket();
    const markers = r2OwnerNoticeMarkers(bucket, { key: KEY });
    await Effect.runPromise(markers.mark(MARKER));
    const [key] = [...bucket.objects.keys()];
    for (const body of [
      "not json",
      JSON.stringify({ ...MARKER, told: ["usr_other_owner"] }),
      JSON.stringify({ ...MARKER, extra: true }),
    ]) {
      bucket.objects.set(key!, body);
      expect(failure(await Effect.runPromiseExit(markers.read(MARKER)))).toContain(
        '"reason":"unreadable"',
      );
    }
  });

  it("digests an owner with HMAC-SHA-256 of `<wedding>:<profile>` under the key: another wedding or key gives another digest", async () => {
    const markers = r2OwnerNoticeMarkers(recordingBucket(), { key: KEY });
    const digest = await Effect.runPromise(markers.digest("wed_one", "usr_other_owner"));
    // The formula the compliance pages state, under the test key.
    expect(digest).toBe("b1cc9bd4ffc2ca11ddbe4984385f8016d9e143e5d5294540e22892968123027a");
    expect(await Effect.runPromise(markers.digest("wed_one", "usr_other_owner"))).toBe(digest);
    expect(await Effect.runPromise(markers.digest("wed_two", "usr_other_owner"))).not.toBe(digest);
    expect(await Effect.runPromise(markers.digest("wed_one", "usr_third_owner"))).not.toBe(digest);
    const otherKey = r2OwnerNoticeMarkers(recordingBucket(), { key: `${KEY}-rotated` });
    expect(await Effect.runPromise(otherKey.digest("wed_one", "usr_other_owner"))).not.toBe(digest);
  });

  it("with no key, or one under 32 characters, reads, writes and digests nothing", async () => {
    for (const key of [undefined, "", "k".repeat(31)]) {
      const bucket = recordingBucket();
      const markers = r2OwnerNoticeMarkers(bucket, { key });
      for (const exit of [
        await Effect.runPromiseExit(markers.read(MARKER)),
        await Effect.runPromiseExit(markers.mark(MARKER)),
        await Effect.runPromiseExit(markers.digest("wed_one", "usr_other_owner")),
      ]) {
        expect({ key, failure: failure(exit) }).toEqual({
          key,
          failure: expect.stringContaining('"reason":"no_key"'),
        });
      }
      expect(bucket.calls).toEqual([]);
    }
    // 32 characters is a key.
    const markers = r2OwnerNoticeMarkers(recordingBucket(), { key: "k".repeat(32) });
    expect(await Effect.runPromise(markers.digest("wed_one", "usr_other_owner"))).toMatch(
      /^[0-9a-f]{64}$/,
    );
  });

  it("the Worker's store keys the bound bucket with the secret, and refuses without either", async () => {
    const bucket = recordingBucket();
    await Effect.runPromise(ownerNoticeMarkersFor(bucket, KEY).mark(MARKER));
    expect(bucket.objects.size).toBe(1);
    const unkeyed = recordingBucket();
    expect(
      failure(await Effect.runPromiseExit(ownerNoticeMarkersFor(unkeyed, undefined).mark(MARKER))),
    ).toContain('"reason":"no_key"');
    expect(unkeyed.calls).toEqual([]);
    expect(
      failure(await Effect.runPromiseExit(ownerNoticeMarkersFor(undefined, KEY).read(MARKER))),
    ).toContain('"reason":"no_bucket"');
    // The local key is public: a Worker given it keeps no mark.
    const local = recordingBucket();
    const store = ownerNoticeMarkersFor(local, LOCAL_OWNER_NOTICE_MARK_SECRET);
    for (const exit of [
      await Effect.runPromiseExit(store.read(MARKER)),
      await Effect.runPromiseExit(store.mark(MARKER)),
      await Effect.runPromiseExit(store.digest("wed_one", "usr_other_owner")),
    ]) {
      expect(failure(exit)).toContain('"reason":"no_key"');
    }
    expect(local.calls).toEqual([]);
  });

  it("answers a bucket that fails or does not answer in time as a failure, never as told", async () => {
    const markers = r2OwnerNoticeMarkers(
      {
        get: () => Promise.reject(new Error("r2 down")),
        put: () => new Promise(() => undefined),
      },
      { key: KEY, timeoutMs: 20 },
    );
    expect(failure(await Effect.runPromiseExit(markers.read(MARKER)))).toContain(
      '"reason":"failed"',
    );
    expect(failure(await Effect.runPromiseExit(markers.mark(MARKER)))).toContain(
      '"reason":"timeout"',
    );
    const hung = r2OwnerNoticeMarkers(
      { get: () => new Promise(() => undefined), put: () => Promise.reject(new Error("no")) },
      { key: KEY, timeoutMs: 20 },
    );
    expect(failure(await Effect.runPromiseExit(hung.read(MARKER)))).toContain('"reason":"timeout"');
    expect(failure(await Effect.runPromiseExit(hung.mark(MARKER)))).toContain('"reason":"failed"');
    // A body that cannot be read out in time is a failure too.
    const slowBody = r2OwnerNoticeMarkers(
      {
        get: async () => ({ text: () => new Promise<string>(() => undefined) }),
        put: async () => ({}),
      },
      { key: KEY, timeoutMs: 20 },
    );
    expect(failure(await Effect.runPromiseExit(slowBody.read(MARKER)))).toContain(
      '"reason":"timeout"',
    );
  });
});

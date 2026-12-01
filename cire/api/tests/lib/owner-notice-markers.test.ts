import { describe, expect, it } from "bun:test";

import { Effect, Exit } from "effect";

import {
  newMarkerSalt,
  type OwnerNoticeMarker,
  ownerDigest,
  r2OwnerNoticeMarkers,
} from "../../src/lib/owner-notice-markers";

/**
 * The mark that a wedding's remaining owners were told an erasure took their
 * payout account's holder. It lives in the deletion-record bucket, beside
 * erased people's records, so it holds ids, a salt and salted digests of the
 * owners told, and nothing else, and its key names no one.
 */

const SALT = "0123456789abcdef0123456789abcdef";
const TOLD = "a".repeat(64);

const MARKER: OwnerNoticeMarker = {
  v: 1,
  kind: "payout_holder_erased",
  at: 1_790_000_000_000,
  weddingId: "wed_one",
  accountId: "acc_erased",
  salt: SALT,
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
    const markers = r2OwnerNoticeMarkers(bucket);
    for (const bad of [
      { ...MARKER, accountId: "person@example.test" },
      { ...MARKER, weddingId: "Ama and Jonah" },
      { ...MARKER, weddingId: "../records/x" },
      { ...MARKER, told: ["usr_other_owner"] },
      { ...MARKER, told: ["owner@example.test"] },
      { ...MARKER, salt: "not a salt" },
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
    // A field the mark does not carry is refused too.
    const extra = await Effect.runPromiseExit(
      markers.mark({ ...MARKER, email: "person@example.test" } as OwnerNoticeMarker),
    );
    expect(failure(extra)).toContain('"reason":"refused"');
    expect(bucket.calls).toEqual([]);
  });

  it("holds up to 500 owners told", async () => {
    const bucket = recordingBucket();
    const markers = r2OwnerNoticeMarkers(bucket);
    const full = { ...MARKER, told: Array.from({ length: 500 }, () => TOLD) };
    await Effect.runPromise(markers.mark(full));
    expect(await Effect.runPromise(markers.read(full))).toEqual(full);
  });

  it("keys each wedding and account apart, under a key that names neither, and reads back what it wrote", async () => {
    const bucket = recordingBucket();
    const markers = r2OwnerNoticeMarkers(bucket);
    await Effect.runPromise(markers.mark(MARKER));
    const [key, ...rest] = [...bucket.objects.keys()];
    expect(rest).toEqual([]);
    expect(key).toMatch(/^owner-notices\/payout-holder-erased\/[0-9a-f]{64}\.json$/);
    expect(key).not.toContain("wed_one");
    expect(key).not.toContain("acc_erased");
    // The body holds the ids, the salt and the digests, and nothing more, as JSON.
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
    const markers = r2OwnerNoticeMarkers(bucket);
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

  it("digests an owner's id under the mark's salt: another salt or another owner gives another digest", async () => {
    const digest = await Effect.runPromise(ownerDigest(SALT, "usr_other_owner"));
    // The formula the compliance pages state: SHA-256 of `<salt>:<profile id>`.
    expect(digest).toBe("2c80e390017a111553927b5d2262f3cfaff6b6ac726cc23512cf5c925badd320");
    expect(digest).not.toContain("usr_other_owner");
    expect(await Effect.runPromise(ownerDigest(SALT, "usr_other_owner"))).toBe(digest);
    expect(await Effect.runPromise(ownerDigest(SALT, "usr_third_owner"))).not.toBe(digest);
    const salt = newMarkerSalt();
    expect(salt).toMatch(/^[0-9a-f]{32}$/);
    expect(newMarkerSalt()).not.toBe(salt);
    expect(await Effect.runPromise(ownerDigest(salt, "usr_other_owner"))).not.toBe(digest);
  });

  it("answers a bucket that fails or does not answer in time as a failure, never as told", async () => {
    const markers = r2OwnerNoticeMarkers(
      {
        get: () => Promise.reject(new Error("r2 down")),
        put: () => new Promise(() => undefined),
      },
      { timeoutMs: 20 },
    );
    expect(failure(await Effect.runPromiseExit(markers.read(MARKER)))).toContain(
      '"reason":"failed"',
    );
    expect(failure(await Effect.runPromiseExit(markers.mark(MARKER)))).toContain(
      '"reason":"timeout"',
    );
    const hung = r2OwnerNoticeMarkers(
      { get: () => new Promise(() => undefined), put: () => Promise.reject(new Error("no")) },
      { timeoutMs: 20 },
    );
    expect(failure(await Effect.runPromiseExit(hung.read(MARKER)))).toContain('"reason":"timeout"');
    expect(failure(await Effect.runPromiseExit(hung.mark(MARKER)))).toContain('"reason":"failed"');
    // A body that cannot be read out in time is a failure too.
    const slowBody = r2OwnerNoticeMarkers(
      {
        get: async () => ({ text: () => new Promise<string>(() => undefined) }),
        put: async () => ({}),
      },
      { timeoutMs: 20 },
    );
    expect(failure(await Effect.runPromiseExit(slowBody.read(MARKER)))).toContain(
      '"reason":"timeout"',
    );
  });
});

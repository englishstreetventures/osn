const wait = Atomics.wait;

function waitForChange(
  array: Int32Array,
  index: number,
  value: number,
  timeout?: number,
): ReturnType<typeof wait> {
  if (timeout !== undefined) return wait(array, index, value, timeout);
  let outcome = wait(array, index, value);
  while (outcome === "ok" && Atomics.load(array, index) === value) {
    outcome = wait(array, index, value);
  }
  return outcome;
}

// WARNING: Miniflare 4 waits once, so the last call's late notify wakes the next call before its reply exists.
Atomics.wait = waitForChange as typeof wait;

export { Miniflare, Response } from "miniflare";
export type { RemoteProxyConnectionString, Request } from "miniflare";

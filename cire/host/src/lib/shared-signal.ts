import { type Accessor, createSignal, type Setter } from "solid-js";

/**
 * A signal written from anywhere and read back at once. Solid shows a write
 * to a plain signal only after the next flush, and refuses one made in a
 * component body or a cleanup; a cache is written from both (a view seeding
 * it as it mounts, a wedding dropped as the dashboard leaves it) and read
 * straight after its own writes (a load that writes, then peeks). So the
 * value is held here as well: a read returns the last write, while every
 * computation that reads it still tracks the signal and reruns on the flush.
 *
 * The third function answers the last write and tracks nothing. The
 * `hasCached…` checks of the stores that refresh behind what they show read
 * it, as `has` on the caches does, for a load that asks once whether to read
 * again. A view draws from the accessor, never from such a
 * check: the check does not track, so what it drew would never change.
 */
export function createSharedSignal<T>(initial: T): [Accessor<T>, Setter<T>, () => T] {
  let current = initial;
  const [version, setVersion] = createSignal(0, { ownedWrite: true });
  const read = () => {
    version();
    return current;
  };
  const write = (next: T | ((prev: T) => T)): T => {
    const value = typeof next === "function" ? (next as (prev: T) => T)(current) : next;
    if (value !== current) {
      current = value;
      setVersion((n) => n + 1);
    }
    return value;
  };
  return [read, write as Setter<T>, () => current];
}

import {
  type Accessor,
  createMemo,
  createSignal,
  isPending,
  onFlush,
  refresh,
  untrack,
} from "solid-js";

type Answer<S, T> =
  | { readonly key: S; readonly failed: false; readonly value: T }
  | {
      readonly key: S;
      readonly failed: true;
      readonly error: unknown;
      readonly value: T | undefined;
    };

/**
 * `unresolved` with nothing read (the source off, nothing answered yet);
 * `pending` while the first read is out; `refreshing` while a later one is,
 * with the last value still returned when there is one; then `ready` or
 * `errored`.
 */
export type ReadState = "unresolved" | "pending" | "ready" | "refreshing" | "errored";

/** One value a page reads from the network, drawn outside any `<Loading>`. */
export interface Read<T> {
  /**
   * The last value read, kept while a newer read is out and after a reread of
   * the same source fails; undefined before the first lands, and after a read
   * for a different source fails.
   */
  (): T | undefined;
  /** The last read's failure; undefined once one lands, and before any fails. */
  error: Accessor<unknown>;
  /** True while a read is out: the first, one for a new source, and `reread`'s. */
  loading(): boolean;
  state(): ReadState;
  /** Reads again for the same source; resolves once that read has landed. Never rejects. */
  reread(): Promise<void>;
}

const off = (source: unknown) => source === null || source === undefined || source === false;

const plain = (value: unknown): value is object =>
  typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype;

function sameSource(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!plain(a) || !plain(b)) return false;
  const left = Object.entries(a);
  const right = new Map(Object.entries(b));
  return (
    left.length === right.size &&
    left.every(([field, value]) => right.has(field) && Object.is(value, right.get(field)))
  );
}

/**
 * Reads `fetch(source)` each time `source` changes, and nothing while it is
 * null, undefined or false (the last answer stays). A source that re-runs to
 * the same value (`===`) reads nothing. Never suspends: the first read shows
 * as `loading` with no value, and a failure is kept as `error` rather than
 * thrown, so a reader outside any `<Loading>` draws its own pending and failed
 * states. A failure keeps the last value only when that value answered the
 * same source: the same value, or a plain object with the same fields.
 */
export function createRead<S, T>(
  source: () => S | null | undefined | false,
  fetch: (source: S) => Promise<T>,
): Read<T> {
  const key = createMemo(() => source());
  const answer = createMemo<Answer<S, T> | undefined>(
    (prev) => {
      const from = key();
      if (off(from)) return prev;
      const kept = prev !== undefined && sameSource(prev.key, from) ? prev.value : undefined;
      return untrack(() => fetch(from as S)).then(
        (value): Answer<S, T> => ({ key: from as S, failed: false, value }),
        (error: unknown): Answer<S, T> => ({ key: from as S, failed: true, error, value: kept }),
      );
    },
    { loadingValue: undefined },
  );

  let out = 0;
  const [rereading, setRereading] = createSignal(false, { ownedWrite: true });

  const read = (() => answer()?.value) as Read<T>;
  read.error = () => {
    const now = answer();
    return now?.failed ? now.error : undefined;
  };
  read.loading = () =>
    (answer() === undefined && !off(key())) || isPending(() => answer()) || rereading();
  read.state = () => {
    const now = answer();
    if (read.loading()) return now === undefined ? "pending" : "refreshing";
    if (now === undefined) return "unresolved";
    return now.failed ? "errored" : "ready";
  };
  read.reread = () => {
    out += 1;
    setRereading(true);
    return new Promise<void>((done) =>
      onFlush(
        () =>
          void refresh(answer).finally(() => {
            out -= 1;
            if (out === 0) setRereading(false);
            done();
          }),
      ),
    );
  };
  return read;
}

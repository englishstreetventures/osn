import {
  type Accessor,
  createMemo,
  createSignal,
  isPending,
  onFlush,
  refresh,
  untrack,
} from "solid-js";

type Answer<T> =
  | { readonly failed: false; readonly value: T }
  | { readonly failed: true; readonly error: unknown; readonly value: T | undefined };

/**
 * `unresolved` with nothing read (the source off, nothing answered yet);
 * `pending` while the first read is out; `refreshing` while a later one is,
 * the last answer still shown; then `ready` or `errored`.
 */
export type ReadState = "unresolved" | "pending" | "ready" | "refreshing" | "errored";

/** One value a page reads from the network, drawn outside any `<Loading>`. */
export interface Read<T> {
  /**
   * The last value read, kept while a newer read is out and after one fails;
   * undefined before the first lands.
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

/**
 * Reads `fetch(source)` each time `source` changes, and nothing while it is
 * null, undefined or false (the last answer stays). Never suspends: the first
 * read shows as `loading` with no value, and a failure is kept as `error`
 * rather than thrown, so a reader outside any `<Loading>` draws its own
 * pending and failed states.
 */
export function createRead<S, T>(
  source: () => S | null | undefined | false,
  fetch: (source: S) => Promise<T>,
): Read<T> {
  const answer = createMemo<Answer<T> | undefined>(
    (prev) => {
      const from = source();
      if (off(from)) return prev;
      return untrack(() => fetch(from as S)).then(
        (value): Answer<T> => ({ failed: false, value }),
        (error: unknown): Answer<T> => ({ failed: true, error, value: prev?.value }),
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
    (answer() === undefined && !off(source())) || isPending(() => answer()) || rereading();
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

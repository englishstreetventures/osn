import { isAuthExpiredError, type Session } from "@osn/client";
import { useAuth } from "@osn/client/solid";
import { createMemo, createSignal, onCleanup, untrack } from "solid-js";

type Status = "idle" | "pending" | "ready" | "refreshing" | "errored";

interface Entry<T> {
  readonly name: string;
  readonly read: () => Promise<T>;
  readonly countRows: (value: T) => number;
  readonly rowKinds: ((value: T) => readonly string[]) | undefined;
  readonly seen: () => number;
  readonly changed: () => void;
  value: T | undefined;
  status: Status;
  error: unknown;
  seq: number;
  inFlight: Promise<void> | null;
  readers: number;
}

interface QueryStore {
  forgetAll(): void;
  invalidateAll(): void;
}

let scope: string | null = null;
let generation = 0;
let scopeEnded = gate();
const [version, setVersion] = createSignal(0, { ownedWrite: true });
const serials = new WeakMap<Session, number>();
let lastSerial = 0;
const stores = new Map<string, QueryStore>();
const rowsSeen = new Map<string, number>();
const kindsSeen = new Map<string, readonly string[]>();

function gate() {
  let open = () => {};
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

/**
 * Binds the cache to `session`, the object `AuthProvider`'s session resource
 * holds, or `null` while signed out. Any change clears everything.
 */
export function bindScope(session: Session | null | undefined): void {
  let next: string | null = null;
  if (session) {
    let serial = serials.get(session);
    if (serial === undefined) {
      lastSerial += 1;
      serial = lastSerial;
      serials.set(session, serial);
    }
    next = String(serial);
  }
  if (next === scope) return;
  scope = next;
  generation += 1;
  const ended = scopeEnded;
  scopeEnded = gate();
  for (const store of stores.values()) store.forgetAll();
  rowsSeen.clear();
  kindsSeen.clear();
  ended.open();
  setVersion(generation);
}

/**
 * Keeps the cache bound to the session of the nearest `AuthProvider`. A
 * session that failed to load, or has not loaded yet, counts as none: reading
 * a failed session throws.
 */
export function useSessionScope(): void {
  const { session, sessionError } = useAuth();
  createMemo(() => {
    bindScope(sessionError() !== undefined ? null : (session() ?? null));
  });
}

/**
 * Mounted once by the shell, inside its `AuthProvider`: the cache follows the
 * session even with no page reading it, and is cleared when the shell goes
 * (a bare route mounts none).
 */
export function PageCacheScope(): null {
  useSessionScope();
  onCleanup(() => bindScope(null));
  return null;
}

/**
 * Marks every entry of the queries named (`PAGE_DATA`) out of date, as their
 * `invalidate()` does, for code that changes a page's rows without loading
 * the page's queries. A query not yet loaded holds nothing to mark.
 */
export function invalidatePages(...names: string[]): void {
  for (const name of names) stores.get(name)?.invalidateAll();
}

/** The scope a mutation starts under; pass it to `update` once its answer lands. */
export function scopeMark(): number {
  return generation;
}

/** How many placeholder rows `name`'s page draws: the rows it last landed, one when none. */
export function placeholderRows(name: string): number {
  return Math.max(1, rowsSeen.get(name) ?? 1);
}

/**
 * Each row's kind, in order, as `name`'s page last landed them, where its
 * query names them (`pageQuery`'s `rowKinds`); undefined when it names none
 * or nothing has landed under this scope.
 */
export function placeholderKinds(name: string): readonly string[] | undefined {
  return kindsSeen.get(name);
}

const landed = <T>(entry: Entry<T>) => entry.status === "ready" || entry.status === "refreshing";

function forget<T>(entry: Entry<T>): void {
  entry.seq += 1;
  entry.inFlight = null;
  entry.value = undefined;
  entry.error = undefined;
  entry.status = "idle";
  entry.changed();
}

function keepSame<T>(prev: T | undefined, next: T): T {
  if (prev === undefined) return next;
  const held = new Map<string, object>();
  JSON.stringify(prev, (_key, value: unknown) => {
    if (value !== null && typeof value === "object") held.set(JSON.stringify(value), value);
    return value;
  });
  if (held.size === 0) return next;
  return JSON.parse(JSON.stringify(next), (_key, value: unknown) =>
    value !== null && typeof value === "object"
      ? (held.get(JSON.stringify(value)) ?? value)
      : value,
  ) as T;
}

function land<T>(entry: Entry<T>, answer: T): void {
  const value = keepSame(entry.value, answer);
  entry.value = value;
  entry.error = undefined;
  entry.status = "ready";
  entry.changed();
  rowsSeen.set(entry.name, entry.countRows(value));
  if (entry.rowKinds) kindsSeen.set(entry.name, entry.rowKinds(value));
}

function send<T>(entry: Entry<T>, refreshing = false): Promise<void> {
  entry.seq += 1;
  const seq = entry.seq;
  const sentUnder = generation;
  if (!landed(entry)) {
    entry.error = undefined;
    entry.status = "pending";
    entry.changed();
  } else if (refreshing) {
    entry.status = "refreshing";
    entry.changed();
  }
  const current = () => sentUnder === generation && seq === entry.seq;
  let answer: Promise<T>;
  try {
    answer = entry.read();
  } catch (err) {
    answer = Promise.reject(err);
  }
  const settled = answer
    .then(
      (value) => (current() ? land(entry, value) : undefined),
      (err: unknown) => {
        if (!current()) return;
        if (isAuthExpiredError(err)) {
          if (entry.status === "refreshing") {
            entry.status = "ready";
            entry.changed();
          }
          return;
        }
        entry.value = undefined;
        entry.error = err;
        entry.status = "errored";
        entry.changed();
      },
    )
    .finally(() => {
      if (entry.seq === seq) entry.inFlight = null;
    });
  entry.inFlight = settled;
  return settled;
}

async function quiet<T>(entry: Entry<T>, under: number, ended: Promise<void>): Promise<void> {
  if (!entry.inFlight || under !== generation) return;
  await Promise.race([entry.inFlight, ended]);
  return quiet(entry, under, ended);
}

/** What a page reads: the rows, the read's state, and how many placeholders to draw. */
export interface PageRead<T> {
  /**
   * The rows last landed; `undefined` before the first lands. Throws the
   * failure when the last read failed, as a resource does, so a page that
   * names no failure falls to its error boundary.
   */
  (): T | undefined;
  /**
   * `unresolved` with nothing to read (no session yet, no arguments);
   * `pending` while a first read is out; `refreshing` while a read the page
   * asked for with `refresh` is out, rows on screen. A read behind rows a
   * page shows again leaves the state `ready`.
   */
  readonly state: "unresolved" | "pending" | "ready" | "refreshing" | "errored";
  /**
   * No rows yet, or a read the page asked for with `refresh` is out: the
   * region's `aria-busy`. A read behind rows already on screen marks nothing:
   * the rows are whole, and a screen reader may pass over a busy region.
   */
  readonly busy: boolean;
  readonly error: unknown;
  /** Placeholder rows to draw for a first load. */
  readonly rows: number;
  /**
   * Waits until no read of the rows is out, then resolves them; `undefined`
   * when the scope changed meanwhile or nothing has landed. A row action
   * awaits it, so it never acts on a row the read in flight removes.
   */
  settled(): Promise<T | undefined>;
}

export interface PageQuery<A extends unknown[], T> {
  /**
   * Reads the rows for `args` in a component; `undefined` args read nothing.
   * Each time the page shows them (it mounts, its arguments or the scope
   * change) they are read: behind the rows when some have landed, joining a
   * read already out.
   */
  use(args: () => A | undefined): PageRead<T>;
  /**
   * Starts a read for a link about to be followed, only for rows never read
   * (or forgotten) with none out: landed rows are read again when shown, and a
   * failed read is tried again when shown, not on every hover. Signed out it
   * sends nothing.
   */
  preload(...args: A): void;
  /**
   * Reads again now and marks the rows `refreshing` until it answers. Settles
   * when that read answers, fails or is dropped; never rejects.
   */
  refresh(...args: A): Promise<void>;
  /**
   * Writes a mutation's known outcome into landed rows, and drops any read
   * still out, which may predate it. Nothing is written when the scope has
   * changed since `mark` (`scopeMark()`, taken before the request) or nothing
   * has landed.
   */
  update(args: A, change: (value: T) => T, mark: number): void;
  /**
   * The rows are out of date. A page showing them reads them again now; for
   * one not on screen, any read out is dropped (the next show reads anyway).
   * With no arguments: every entry of this query.
   */
  invalidate(...args: A | []): void;
  /** Forgets the rows (a deleted organisation): the next show is a first load. Sends nothing. */
  drop(...args: A): void;
  /** Placeholder rows to draw for this page's first load. */
  rows(): number;
  /** Each placeholder row's kind, in order, where `pageQuery`'s `rowKinds` names them. */
  kinds(): readonly string[] | undefined;
}

/**
 * One kind of page read: `read` fetches it, `countRows` says how many rows
 * the answer draws, which sets the next first load's placeholder count. A
 * page whose rows differ in height also passes `rowKinds`, which names each
 * row's kind in order (`placeholderKinds`), so each placeholder takes its
 * row's height.
 */
export function pageQuery<A extends unknown[], T>(
  name: string,
  read: (...args: A) => Promise<T>,
  countRows: (value: T) => number,
  rowKinds?: (value: T) => readonly string[],
): PageQuery<A, T> {
  const entries = new Map<string, Entry<T>>();

  const keyOf = (args: readonly unknown[]) => `${scope}\u0000${name}\u0000${JSON.stringify(args)}`;
  const existing = (args: readonly unknown[]) =>
    scope === null ? undefined : entries.get(keyOf(args));

  function entryFor(args: A): Entry<T> | undefined {
    if (scope === null) return undefined;
    const key = keyOf(args);
    const held = entries.get(key);
    if (held) return held;
    const [seen, setSeen] = createSignal(0, { ownedWrite: true });
    const entry: Entry<T> = {
      name,
      read: () => read(...args),
      countRows,
      rowKinds,
      seen,
      changed: () => setSeen((n) => n + 1),
      value: undefined,
      status: "idle",
      error: undefined,
      seq: 0,
      inFlight: null,
      readers: 0,
    };
    entries.set(key, entry);
    return entry;
  }

  function stale(entry: Entry<T>): void {
    if (entry.readers > 0) {
      void send(entry);
      return;
    }
    entry.seq += 1;
    entry.inFlight = null;
    if (entry.status === "pending" || entry.status === "refreshing") {
      entry.status = entry.status === "pending" ? "idle" : "ready";
      entry.changed();
    }
  }

  stores.set(name, {
    forgetAll() {
      for (const entry of entries.values()) forget(entry);
      entries.clear();
    },
    invalidateAll() {
      if (scope !== null) for (const entry of entries.values()) stale(entry);
    },
  });

  function use(args: () => A | undefined): PageRead<T> {
    useSessionScope();
    const entry = createMemo(() => {
      version();
      const a = args();
      return a === undefined ? undefined : entryFor(a);
    });
    createMemo(() => {
      const shown = entry();
      if (!shown) return;
      shown.readers += 1;
      onCleanup(() => {
        shown.readers -= 1;
      });
      untrack(() => {
        if (!shown.inFlight) void send(shown);
      });
    });

    const shownNow = () => {
      const shown = entry();
      shown?.seen();
      return shown;
    };
    const current = (() => {
      const shown = shownNow();
      if (!shown) return undefined;
      if (shown.status === "errored") throw shown.error;
      return shown.value;
    }) as PageRead<T>;
    Object.defineProperties(current, {
      state: {
        get: () => {
          const status = shownNow()?.status ?? "idle";
          return status === "idle" ? "unresolved" : status;
        },
      },
      busy: {
        get: () => {
          const shown = shownNow();
          if (!shown) return true;
          const status = shown.status;
          return status === "idle" || status === "pending" || status === "refreshing";
        },
      },
      error: { get: () => shownNow()?.error },
      rows: { get: () => placeholderRows(name) },
    });
    current.settled = async () => {
      const under = generation;
      const shown = untrack(entry);
      if (!shown) return undefined;
      await quiet(shown, under, scopeEnded.promise);
      return under === generation && landed(shown) ? shown.value : undefined;
    };
    return current;
  }

  return {
    use,
    preload(...args) {
      const entry = entryFor(args);
      if (!entry || entry.inFlight || entry.status !== "idle") return;
      void send(entry);
    },
    refresh(...args) {
      const entry = entryFor(args);
      if (!entry) return Promise.resolve();
      return Promise.race([send(entry, true), scopeEnded.promise]);
    },
    update(args, change, mark) {
      if (mark !== generation) return;
      const entry = existing(args);
      const value = entry?.value;
      if (!entry || !landed(entry) || value === undefined) return;
      entry.seq += 1;
      entry.inFlight = null;
      land(entry, change(value));
    },
    invalidate(...args) {
      if (scope === null) return;
      const matches =
        args.length === 0 ? [...entries.values()] : [existing(args)].filter((e) => e !== undefined);
      for (const entry of matches) stale(entry);
    },
    drop(...args) {
      const entry = existing(args);
      if (entry) forget(entry);
    },
    rows: () => placeholderRows(name),
    kinds: () => placeholderKinds(name),
  };
}

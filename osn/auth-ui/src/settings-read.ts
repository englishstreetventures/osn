import { createSignal } from "solid-js";

/**
 * How a write ended, for the read whose rows it may have changed.
 *
 * - `{ outcome }`: it succeeded, and its effect on the rows is known exactly
 *   (a passkey renamed to the label sent, a passkey removed by its id).
 * - `"unchanged"`: nothing the read shows changed — the server refused the
 *   write (400–499), or the request touched nothing shown (an enrolment
 *   started, then left). The rows are still read again: the step-up before
 *   it moved the "Last used" of the factor it used.
 * - `"unknown"`: anything else — a success whose effect only the server knows
 *   (a new passkey's fields, an authenticator's times, a new set's count), no
 *   answer at all, a 5xx, an ended session.
 */
export type WriteEnd<T> = { readonly outcome: (held: T) => T } | "unchanged" | "unknown";

/**
 * The end of a write that threw `err`: unchanged when the server refused it
 * (400–499). The status is read as `describeAuthError` reads it, from any
 * error that carries one, as every `OsnApiError` does; `0` (no answer) and a
 * missing status are unknown.
 */
export function writeEnd<T>(err: unknown): WriteEnd<T> {
  const status =
    typeof err === "object" && err !== null ? (err as { status?: unknown }).status : undefined;
  return typeof status === "number" && status >= 400 && status < 500 ? "unchanged" : "unknown";
}

/** A read that failed: what it failed with, for the view's "didn't load" line. */
export interface ReadFailure {
  readonly error: unknown;
}

/**
 * What a Settings view reads, and what it tells the read when it writes. A
 * host with a cache of its own hands one in (`read` on `PasskeysView`,
 * `TotpView` and `RecoveryCodesView`); without one the view reads for itself
 * (`ownRead`).
 *
 * After a write settles, no screen shows a row the write may have changed:
 * an exact outcome is written at once, an unchanged end keeps the rows, anything
 * else forgets them (the view draws its first-load placeholder); the rows are
 * then read again.
 */
export interface SettingsRead<T> {
  /**
   * The rows last landed. `undefined` before the first lands, after a read
   * fails, and after a write forgot them. Never throws.
   */
  value(): T | undefined;
  /** `pending`: nothing to show and a read out. A read behind rows already shown stays `ready`. */
  state(): "pending" | "ready" | "errored";
  /** The last read's failure, while `state()` is `errored`; `null` otherwise. */
  failure(): ReadFailure | null;
  /** Waits until no read is out, then the rows; `undefined` when none landed. */
  settled(): Promise<T | undefined>;
  /** Reads again now: a failed read's Try again. */
  retry(): void;
  /**
   * How many placeholder rows to draw while `pending`: the rows last landed,
   * one when none is known. Omitted, one.
   */
  rows?(): number;
  /**
   * Each placeholder row's kind, in order, where the host keeps them, for a
   * view whose rows differ in height (`SessionsView`: `"current"` for this
   * device's, which ends in a tag). Omitted or `undefined`, the view guesses.
   */
  rowKinds?(): readonly string[] | undefined;
  /**
   * Called just before a request that may change what this read shows. Call
   * what it returns once, when that request settles, with how it ended.
   * `steppedUp: false` says the request ran no step-up of its own (an
   * enrolment's confirm), so no factor's "Last used" moved with it.
   */
  write(options?: { readonly steppedUp?: boolean }): (end: WriteEnd<T>) => void;
}

/**
 * The read a view makes for itself when its host hands it none: the rows live
 * as long as the view, in plain signals, so a read never joins a host's
 * `Loading` boundary.
 */
export function ownRead<T>(fetch: () => Promise<T>): SettingsRead<T> {
  // The read's own state, written wherever a read is sent: the first goes
  // out as the view is made.
  const [value, setValueSignal] = createSignal<T | undefined>(undefined, { ownedWrite: true });
  const [state, setState] = createSignal<"pending" | "ready" | "errored">("pending", {
    ownedWrite: true,
  });
  const [error, setError] = createSignal<unknown>(undefined, { ownedWrite: true });
  // The rows as last written, read here: a signal shows a write only once
  // Solid flushes it, and a write and a send can come in one run.
  let rows: T | undefined;
  function setValue(next: T | undefined) {
    rows = next;
    setValueSignal(() => next);
  }
  let seq = 0;
  let inFlight: Promise<void> | null = null;

  function send(): Promise<void> {
    seq += 1;
    const mine = seq;
    if (rows === undefined) {
      setError(undefined);
      setState("pending");
    }
    let answer: Promise<T>;
    try {
      answer = fetch();
    } catch (err) {
      answer = Promise.reject(err);
    }
    const land = async () => {
      try {
        const landed = await answer;
        if (mine !== seq) return;
        setValue(landed);
        setError(undefined);
        setState("ready");
      } catch (err) {
        if (mine !== seq) return;
        // No rows left behind a failure.
        setValue(undefined);
        setError(err);
        setState("errored");
      } finally {
        if (mine === seq) inFlight = null;
      }
    };
    const settled = land();
    inFlight = settled;
    return settled;
  }

  /** Waits until no read is out, the ones sent while waiting included. */
  const quiet = async (): Promise<void> => {
    const out = inFlight;
    if (!out) return;
    await out;
    return quiet();
  };

  void send();

  return {
    value,
    state,
    failure: () => (state() === "errored" ? { error: error() } : null),
    async settled() {
      await quiet();
      return rows;
    },
    retry: () => void send(),
    write() {
      let ended = false;
      return (end) => {
        if (ended) return;
        ended = true;
        const held = rows;
        if (typeof end === "object") {
          if (held !== undefined) setValue(end.outcome(held));
        } else if (end === "unknown") {
          setValue(undefined);
        }
        void send();
      };
    },
  };
}

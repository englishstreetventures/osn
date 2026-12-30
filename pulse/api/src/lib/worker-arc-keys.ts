import { Effect, type ManagedRuntime } from "effect";

import { ARC_TOKEN_LIFE_MS } from "./arc-key-life";
import { currentTime } from "./clock";

/** When a registered key ends and when it is replaced, Unix ms. */
export interface KeyTimes {
  readonly expiresAt: number;
  readonly rotateAt: number;
}

export interface ArcKeySource {
  readonly name: "graph" | "leave-app";
  /**
   * Makes a new key, registers it with osn-api and, once osn-api accepts it,
   * signs with it. Resolves with its times, or `undefined` when nothing was
   * sent; rejects on any failure.
   */
  readonly register: () => Promise<KeyTimes | undefined>;
}

/** The longest a request waits for a registration before it is answered anyway. */
export const BLOCK_BUDGET_MS = 3_000;

interface KeyState {
  readonly source: ArcKeySource;
  accepted: KeyTimes | undefined;
  skipped: boolean;
  attempt: Promise<void> | undefined;
}

/** The runtime the keeper writes its lines through: the isolate's logger, built once. */
export type LogRuntime = ManagedRuntime.ManagedRuntime<never, never>;

function report(
  logs: LogRuntime,
  key: ArcKeySource["name"],
  log: Effect.Effect<void>,
): Promise<void> {
  return logs
    .runPromise(log.pipe(Effect.annotateLogs({ service: "pulse-api", key })))
    .catch(() => undefined);
}

function startAttempt(state: KeyState, logs: LogRuntime): Promise<void> {
  const { name } = state.source;
  return state.source
    .register()
    .then(
      (times) => {
        if (times) {
          state.accepted = times;
          return undefined;
        }
        state.skipped = true;
        return report(
          logs,
          name,
          Effect.logWarning(
            "pulse-api: ARC key registration skipped — INTERNAL_SERVICE_SECRET is unset. " +
              "Calls to osn-api will be refused until it is set.",
          ),
        );
      },
      (err: unknown) =>
        report(logs, name, Effect.logError("pulse-api: ARC key registration failed", err)),
    )
    .finally(() => {
      state.attempt = undefined;
    });
}

/**
 * Keeps pulse-api's outbound ARC keys registered with osn-api from the
 * Worker, whose timers do not outlive a request: each request checks each
 * key, and the requests an isolate serves do what the Bun host's timers do
 * (`local.ts`).
 *
 * Per key, per isolate:
 *
 *   - A key osn-api accepted, before its rotation point: nothing.
 *   - Otherwise one attempt is in flight at a time. The request that starts it
 *     hands it to its own `waitUntil`, so it runs to its end (each source gives
 *     up after 10 seconds) whatever happens to that request.
 *   - A request waits for the attempt only while no usable key signs: none
 *     accepted yet, or the accepted one ends within an ARC token's life. It
 *     waits at most `BLOCK_BUDGET_MS`, on a timer of its own, then is answered
 *     anyway. A key that still signs is replaced after the answer.
 *   - An attempt that fails is logged, and the next request starts another.
 *     A request is never refused for it: calls to osn-api fail closed on
 *     osn-api's refusal of a key it does not hold.
 *   - A source that sends nothing (`INTERNAL_SERVICE_SECRET` unset in local
 *     development) is warned about once and never asked again.
 *
 * A key osn-api revokes or loses after accepting it stays in use until its
 * rotation point or the isolate's end.
 *
 * Returns the keeper for `sources`, holding one isolate's state. Call it once
 * per request, before the app answers, with the isolate's log runtime and the
 * request's `ctx.waitUntil`. It never rejects.
 */
export function makeArcKeyKeeper(
  sources: readonly ArcKeySource[],
): (logs: LogRuntime, waitUntil: (work: Promise<unknown>) => void) => Promise<void> {
  const states: KeyState[] = sources.map((source) => ({
    source,
    accepted: undefined,
    skipped: false,
    attempt: undefined,
  }));

  return async (logs, waitUntil) => {
    const now = currentTime().epochMilliseconds;
    const waits: Promise<void>[] = [];
    for (const state of states) {
      if (state.skipped) continue;
      if (state.accepted && now < state.accepted.rotateAt) continue;
      if (!state.attempt) {
        state.attempt = startAttempt(state, logs);
        waitUntil(state.attempt);
      }
      const usable = state.accepted && now < state.accepted.expiresAt - ARC_TOKEN_LIFE_MS;
      if (!usable) waits.push(state.attempt);
    }
    if (waits.length === 0) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const budget = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, BLOCK_BUDGET_MS);
    });
    try {
      await Promise.race([Promise.all(waits), budget]);
    } finally {
      clearTimeout(timer);
    }
  };
}

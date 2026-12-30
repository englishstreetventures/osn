import { Logger, ManagedRuntime, References } from "effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { BLOCK_BUDGET_MS, makeArcKeyKeeper, type KeyTimes } from "../../src/lib/worker-arc-keys";
import { nowMs } from "../helpers/time";

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(err: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function source() {
  const attempts: Deferred<KeyTimes | undefined>[] = [];
  const register = vi.fn(() => {
    const attempt = deferred<KeyTimes | undefined>();
    attempts.push(attempt);
    return attempt.promise;
  });
  return { register, attempts };
}

interface LogLine {
  level: string;
  text: string;
  annotations: Record<string, unknown>;
}

function captureLogs() {
  const lines: LogLine[] = [];
  const layer = Logger.layer([
    Logger.make(({ logLevel, message, fiber }) => {
      lines.push({
        level: logLevel,
        text: (Array.isArray(message) ? message : [message]).map(String).join(" "),
        annotations: { ...fiber.getRef(References.CurrentLogAnnotations) },
      });
    }),
  ]);
  return { lines, runtime: ManagedRuntime.make(layer) };
}

function track(promise: Promise<void>) {
  const state = { done: false };
  void promise.finally(() => {
    state.done = true;
  });
  return state;
}

const flush = () => vi.advanceTimersByTimeAsync(0);

const timesAt = (now: number): KeyTimes => ({
  expiresAt: now + 24 * HOUR_MS,
  rotateAt: now + 22 * HOUR_MS,
});

let handed: Promise<unknown>[];
const waitUntil = (work: Promise<unknown>) => {
  handed.push(work);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  handed = [];
});

afterEach(() => {
  vi.useRealTimers();
});

async function acceptedAtZero() {
  const graph = source();
  const logs = captureLogs();
  const keep = makeArcKeyKeeper([{ name: "graph", register: graph.register }]);
  const first = keep(logs.runtime, waitUntil);
  await flush();
  graph.attempts[0]!.resolve(timesAt(0));
  await first;
  return { graph, logs, keep };
}

it("replaces a key past its rotation point after the answer, and sends nothing more until the new one is due", async () => {
  const { graph, logs, keep } = await acceptedAtZero();
  expect(handed).toHaveLength(1);

  vi.setSystemTime(22 * HOUR_MS + MINUTE_MS);
  const due = track(keep(logs.runtime, waitUntil));
  await flush();
  expect(graph.register).toHaveBeenCalledTimes(2);
  expect(due.done).toBe(true);
  expect(handed).toHaveLength(2);

  await keep(logs.runtime, waitUntil);
  expect(graph.register).toHaveBeenCalledTimes(2);
  expect(handed).toHaveLength(2);

  graph.attempts[1]!.resolve(timesAt(22 * HOUR_MS + MINUTE_MS));
  await flush();
  vi.setSystemTime(40 * HOUR_MS);
  await keep(logs.runtime, waitUntil);
  expect(graph.register).toHaveBeenCalledTimes(2);
});

it("keeps the old key when its replacement fails, logs the key's name, and tries again on the next request", async () => {
  const { graph, logs, keep } = await acceptedAtZero();

  vi.setSystemTime(22 * HOUR_MS + MINUTE_MS);
  const failed = keep(logs.runtime, waitUntil);
  await flush();
  graph.attempts[1]!.reject(new Error("HTTP 503"));
  await failed;
  await Promise.all(handed);

  const errors = logs.lines.filter((line) => line.level === "Error");
  expect(errors).toHaveLength(1);
  expect(errors[0]!.annotations).toMatchObject({ key: "graph" });

  const next = track(keep(logs.runtime, waitUntil));
  await flush();
  expect(graph.register).toHaveBeenCalledTimes(3);
  expect(next.done).toBe(true);
  expect(handed).toHaveLength(3);
});

it("holds a request whose key ends within an ARC token's life until a new key registers or the budget passes", async () => {
  const { graph, logs, keep } = await acceptedAtZero();

  vi.setSystemTime(24 * HOUR_MS - 4 * MINUTE_MS);
  const held = track(keep(logs.runtime, waitUntil));
  await flush();
  expect(graph.register).toHaveBeenCalledTimes(2);
  expect(held.done).toBe(false);

  graph.attempts[1]!.resolve(timesAt(nowMs()));
  await flush();
  expect(held.done).toBe(true);

  vi.setSystemTime(48 * HOUR_MS - 4 * MINUTE_MS);
  const unanswered = track(keep(logs.runtime, waitUntil));
  await vi.advanceTimersByTimeAsync(BLOCK_BUDGET_MS - 1);
  expect(unanswered.done).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(unanswered.done).toBe(true);
});

it("warns once and never registers again when the source sends nothing", async () => {
  const leave = source();
  const logs = captureLogs();
  const keep = makeArcKeyKeeper([{ name: "leave-app", register: leave.register }]);

  const first = keep(logs.runtime, waitUntil);
  await flush();
  leave.attempts[0]!.resolve(undefined);
  await first;
  await Promise.all(handed);

  await keep(logs.runtime, waitUntil);
  vi.setSystemTime(30 * HOUR_MS);
  await keep(logs.runtime, waitUntil);

  expect(leave.register).toHaveBeenCalledTimes(1);
  const warnings = logs.lines.filter((line) => line.level === "Warn");
  expect(warnings).toHaveLength(1);
  expect(warnings[0]!.annotations).toMatchObject({ key: "leave-app" });
});

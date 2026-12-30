import { REDACT_KEYS, REDACTION_PLACEHOLDER } from "@shared/observability/logger";

/**
 * Capture everything Effect's logger writes for one run. The cire redacting
 * logger emits through `globalThis.console`, so the console methods are swapped
 * for a sink for the duration of `run`. (`globalThis.console` rather than the
 * bare `console` global so the no-console lint rule, which targets production
 * code, is not tripped by this test-only interception.)
 */
export async function captureLogs(run: () => unknown | Promise<unknown>): Promise<string> {
  const lines: string[] = [];
  const sink = (...args: unknown[]): void => {
    lines.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
  };
  const c = (globalThis as typeof globalThis & { console: Console }).console;
  const original = { log: c.log, info: c.info, warn: c.warn, error: c.error, debug: c.debug };
  Object.assign(c, { log: sink, info: sink, warn: sink, error: sink, debug: sink });
  try {
    await run();
  } finally {
    Object.assign(c, original);
  }
  return lines.join("\n");
}

/**
 * What `run` logs while the redaction list also names `field`, with each value
 * of that field that was scrubbed counted. A line written past the redacting
 * logger keeps its value and is not counted.
 */
export async function captureScrubbed(
  field: string,
  run: () => unknown | Promise<unknown>,
): Promise<{ logs: string; scrubbed: number }> {
  const denied = REDACT_KEYS as Set<string>;
  if (denied.has(field)) throw new Error(`${field} is on the redaction list already`);
  denied.add(field);
  try {
    const logs = await captureLogs(run);
    return { logs, scrubbed: logs.split(REDACTION_PLACEHOLDER).length - 1 };
  } finally {
    denied.delete(field);
  }
}

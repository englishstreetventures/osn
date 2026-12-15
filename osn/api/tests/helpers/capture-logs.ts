/**
 * Everything the osn logger writes while `run` runs, which sees the lines so
 * far. The logger writes through `globalThis.console`, so its methods are
 * swapped for a sink until `run` ends.
 */
export async function captureLogs(
  run: (lines: readonly string[]) => unknown | Promise<unknown>,
): Promise<string> {
  const lines: string[] = [];
  const sink = (...args: unknown[]): void => {
    lines.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
  };
  const c = globalThis.console;
  const original = { log: c.log, info: c.info, warn: c.warn, error: c.error, debug: c.debug };
  Object.assign(c, { log: sink, info: sink, warn: sink, error: sink, debug: sink });
  try {
    await run(lines);
  } finally {
    Object.assign(c, original);
  }
  return lines.join("\n");
}

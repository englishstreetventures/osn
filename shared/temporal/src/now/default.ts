interface Candidate {
  readonly Now?: { readonly instant?: unknown };
}

interface Clock {
  readonly Now: { instant(): { readonly epochMilliseconds: number } };
}

const isClock = (candidate: Candidate | undefined): candidate is Clock =>
  typeof candidate?.Now?.instant === "function";

/**
 * The current time in milliseconds since the Unix epoch, read on every call:
 * the runtime's own `Temporal.Now.instant().epochMilliseconds` where it has
 * a Temporal namespace, else `Date.now()`, the clock temporal-polyfill reads
 * too. Browsers, Node, Bun and Vitest take this module. It imports no
 * polyfill, so a bundle that only reads the clock carries none, and it looks
 * the global up on each call, so Vitest's fake timers and Playwright's
 * `page.clock` are followed whenever they are installed.
 */
export function epochMilliseconds(): number {
  const { Temporal: candidate } = globalThis as { Temporal?: Candidate };
  if (isClock(candidate)) return candidate.Now.instant().epochMilliseconds;
  // oxlint-disable-next-line house/no-date -- no Temporal in this runtime, and temporal-polyfill reads this same clock
  return Date.now();
}

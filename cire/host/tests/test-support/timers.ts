import { vi } from "vitest";

const LONGEST_MS = 2_000;

/** What the timers begun since {@link watchTimers} have done. */
export interface Timers {
  /** Whether one of this length has run. */
  ran: (ms: number) => boolean;
  /** Answers once each of up to two seconds has run or been called off, and any
   *  those began. */
  done: () => Promise<void>;
}

/** Watches the page's timers, which run as they would, until `vi.restoreAllMocks`. */
export function watchTimers(): Timers {
  const begin = window.setTimeout.bind(window);
  const callOff = window.clearTimeout.bind(window);
  const out = new Set<number>();
  const lengths = new Set<number>();
  vi.spyOn(window, "setTimeout").mockImplementation(((work: () => void, ms = 0) => {
    const id = begin(() => {
      out.delete(id);
      lengths.add(ms);
      work();
    }, ms);
    if (ms <= LONGEST_MS) out.add(id);
    return id;
  }) as typeof window.setTimeout);
  vi.spyOn(window, "clearTimeout").mockImplementation((id) => {
    out.delete(id as number);
    callOff(id);
  });
  const frame = () => new Promise(requestAnimationFrame);
  return {
    ran: (ms) => lengths.has(ms),
    done: async () => {
      do {
        // oxlint-disable-next-line no-await-in-loop
        await frame().then(frame);
      } while (out.size > 0);
    },
  };
}

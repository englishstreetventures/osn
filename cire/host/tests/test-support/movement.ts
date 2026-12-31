import { expect, onTestFinished, vi } from "vitest";
import { cdp } from "vitest/browser";

/** Shares of its length to read a movement on `--ease-out` at, each well past the one before. */
export const EASE_OUT_PARTS: readonly number[] = [0, 0.05, 0.1, 0.2, 0.3];

/** The same for `--ease-in-out`, which hardly moves at first. */
export const EASE_IN_OUT_PARTS: readonly number[] = [0, 0.3, 0.4, 0.5, 0.6];

const LEAST_STEP = 0.05;
const MOST_STEP = 0.5;
const START_SLACK = 0.002;
const HELD_BY_MS = 10_000;
const EASING = " (if the easing changed, choose new parts)";

const nextFrame = () => new Promise<number>((done) => requestAnimationFrame(done));

/**
 * Reads a movement at `parts` of its own length, held still at each, then
 * plays it from its start. It all happens in one task, so no frame or timer
 * comes between. Call it in the task that starts the movement, or on the first
 * frame that shows it. With no runs to hold it reads nothing.
 */
export function readHeld<T>(
  runs: readonly Animation[],
  read: () => T,
  parts: readonly number[] = EASE_OUT_PARTS,
): T[] {
  if (runs.length === 0) return [];
  for (const run of runs) run.pause();
  const lasts = Math.max(
    ...runs.map((run) => Number(run.effect?.getComputedTiming().endTime ?? 0)),
  );
  const readings = parts.map((part) => {
    for (const run of runs) run.currentTime = part * lasts;
    return read();
  });
  for (const run of runs) {
    run.currentTime = 0;
    run.play();
  }
  return readings;
}

/**
 * Whether every one of `runs` reaches its end, and none is cancelled on the
 * way. Call it before any can end: a run cancelled after its end, as one is
 * when its class goes, has a new promise that never settles.
 */
export async function ranToEnd(runs: readonly Animation[]): Promise<boolean> {
  const ends = await Promise.allSettled(runs.map((run) => run.finished));
  return ends.every((end) => end.status === "fulfilled");
}

/** Waits for a movement to be held, and fails by its name when none is in ten seconds. */
export async function heldInTime(held: Promise<void>, what: string): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${what}: no transition was held in ${HELD_BY_MS / 1000} s`)),
      HELD_BY_MS,
    );
  });
  try {
    await Promise.race([held, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * What stops `passed`, read at set points between `from` and `to`, being a
 * movement and not a jump, or null when nothing does. It judges shares of the
 * way, not pixels: the first reading is at the start, and each one after it,
 * `to` included, is further on by a twentieth to a half of the way.
 */
export function movementFault(from: number, passed: readonly number[], to: number): string | null {
  if (passed.length === 0) return `no transition was held, from ${from} to ${to}`;
  const said = `from ${from} through ${passed.join(", ")} to ${to}`;
  if (from === to) return `ends where it began, ${said}`;
  const shares = [...passed, to].map((at) => (at - from) / (to - from));
  if (Math.abs(shares[0]!) > START_SLACK) return `not at the start first, ${said}`;
  const steps = shares.slice(1).map((share, i) => share - shares[i]!);
  if (Math.min(...steps) < LEAST_STEP) return `stands still or turns back, ${said}${EASING}`;
  if (Math.max(...steps) > MOST_STEP) return `jumps, ${said}${EASING}`;
  return null;
}

/** Fails unless `passed` is a movement from `from` to `to`, by {@link movementFault}. */
export function expectMovement(from: number, passed: readonly number[], to: number): void {
  const fault = movementFault(from, passed, to);
  if (fault !== null) expect.fail(fault);
}

interface Started {
  id: string;
  name: string;
  source?: { delay: number; duration: number };
}

// WARNING: `getAnimations()` does not list a `::details-content` transition, so DevTools holds and seeks it.
async function holdTimeline() {
  const session = cdp();
  const started: Started[] = [];
  const note = (event: { animation: Started }) => {
    started.push(event.animation);
  };
  onTestFinished(async () => {
    session.off("Animation.animationStarted", note);
    await session.send("Animation.setPlaybackRate", { playbackRate: 1 });
    await session.send("Animation.disable");
  });
  await session.send("Animation.enable");
  session.on("Animation.animationStarted", note);
  await session.send("Animation.setPlaybackRate", { playbackRate: 0 });
  const ids = () => started.map((a) => a.id);
  return {
    started,
    seek: async (currentTime: number) => {
      await session.send("Animation.seekAnimations", { animations: ids(), currentTime });
      await nextFrame();
      await nextFrame();
    },
    play: async () => {
      await session.send("Animation.setPlaybackRate", { playbackRate: 1 });
      await session.send("Animation.setPaused", { animations: ids(), paused: false });
    },
  };
}

/**
 * Opens a disclosure with its clock held and reads it at {@link EASE_OUT_PARTS}
 * of its opening. The opening is still held after: `finish` ends it, `replay`
 * runs it from its start.
 */
export async function holdOpening<T>(open: () => unknown, read: () => T) {
  const timeline = await holdTimeline();
  timeline.started.length = 0;
  await open();
  await vi.waitFor(
    () =>
      expect(
        timeline.started.map((a) => a.name),
        "transitions started by the opening",
      ).toContain("height"),
    { timeout: 10_000 },
  );
  await nextFrame();
  await nextFrame();
  const end = Math.max(
    ...timeline.started.map((a) => (a.source?.delay ?? 0) + (a.source?.duration ?? 0)),
  );
  const passed: T[] = [];
  for (const part of EASE_OUT_PARTS) {
    // oxlint-disable-next-line no-await-in-loop -- one point at a time
    await timeline.seek(part * end);
    passed.push(read());
  }
  return {
    passed,
    finish: async () => {
      await timeline.seek(end);
      await timeline.play();
    },
    replay: async () => {
      await timeline.seek(0);
      await timeline.play();
    },
  };
}

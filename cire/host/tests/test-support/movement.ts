import { expect, onTestFinished, vi } from "vitest";
import { cdp } from "vitest/browser";

/** Shares of its length to read a movement on `--ease-out` at, each well past the one before. */
export const EASE_OUT_PARTS: readonly number[] = [0, 0.05, 0.1, 0.2, 0.3];

/** The same for `--ease-in-out`, which hardly moves at first. */
export const EASE_IN_OUT_PARTS: readonly number[] = [0, 0.3, 0.4, 0.5, 0.6];

const LEAST_STEP = 0.05;
const MOST_STEP = 0.5;
const START_SLACK = 0.02;

const nextFrame = () => new Promise<number>((done) => requestAnimationFrame(done));

/**
 * Reads a movement at `parts` of its own length, held still at each, then
 * plays it from its start. It all happens in one task, so no frame or timer
 * comes between. Call it in the task that starts the movement, or on the first
 * frame that shows it.
 */
export function readHeld<T>(
  runs: readonly Animation[],
  read: () => T,
  parts: readonly number[] = EASE_OUT_PARTS,
): T[] {
  for (const run of runs) run.pause();
  const lasts = Math.max(
    0,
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
 * What stops `passed`, read at set points between `from` and `to`, being a
 * movement and not a jump, or null when nothing does. It judges shares of the
 * way, not pixels: the first reading is at the start, and each one after it,
 * `to` included, is further on by a twentieth to a half of the way.
 */
export function movementFault(from: number, passed: readonly number[], to: number): string | null {
  const said = `from ${from} through ${passed.join(", ")} to ${to}`;
  if (from === to || passed.length < 3) return `no movement ${said}`;
  const shares = [...passed, to].map((at) => (at - from) / (to - from));
  if (Math.abs(shares[0]!) > START_SLACK) return `not at the start first, ${said}`;
  const steps = shares.slice(1).map((share, i) => share - shares[i]!);
  if (Math.min(...steps) < LEAST_STEP) return `stands still or turns back, ${said}`;
  if (Math.max(...steps) > MOST_STEP) return `jumps, ${said}`;
  return null;
}

/** Fails unless `passed` is a movement from `from` to `to`, by {@link movementFault}. */
export function expectMovement(from: number, passed: readonly number[], to: number): void {
  expect(movementFault(from, passed, to), "what stops this being a movement").toBeNull();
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

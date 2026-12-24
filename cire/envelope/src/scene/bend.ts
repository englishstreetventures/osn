/** A point on bent paper: how far along and how far out it has come, and which way it faces. */
export interface BentPoint {
  /** Distance from the fold, measured in the direction the paper set off in when flat. */
  readonly along: number;
  /** Distance out of that plane, towards the viewer. */
  readonly out: number;
  /** The paper's angle there, in radians from flat. */
  readonly angle: number;
}

/**
 * Where paper `length` units from a fold ends up when it leaves the fold at
 * `angle` and turns by `curl` more, evenly, over its first `supple` units,
 * then runs straight. The paper keeps its length: it is an arc, not a stretch.
 */
export function bendPaper(length: number, angle: number, curl: number, supple: number): BentPoint {
  const curved = Math.min(length, supple);
  const straight = length - curved;
  const end = angle + (curl * curved) / supple;
  const [sin, cos] = [Math.sin(end), Math.cos(end)];
  if (Math.abs(end - angle) < 1e-4) {
    return { along: length * cos, out: length * sin, angle: end };
  }
  const radius = curved / (end - angle);
  return {
    along: radius * (sin - Math.sin(angle)) + straight * cos,
    out: radius * (Math.cos(angle) - cos) + straight * sin,
    angle: end,
  };
}

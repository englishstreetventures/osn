import { BufferAttribute, BufferGeometry, Vector3 } from "three";

/** Writes the place of the paper at `u` across and `v` along, both 0 to 1, into `out`. */
export type Place = (u: number, v: number, out: Vector3) => void;

/** A grid of paper whose points can be moved each frame. */
export interface Sheet {
  readonly geometry: BufferGeometry;
  /** Moves every point to where `place` puts it, and turns the normals to match. */
  arrange(place: Place): void;
}

/**
 * Lays the sheet at `from` and at `to`, and returns a way to set it any part of
 * the way between them, 0 to 1. Every point has to move in a straight line.
 */
export function between(sheet: Sheet, from: Place, to: Place): (part: number) => void {
  const position = sheet.geometry.getAttribute("position");
  const poses = [from, to].map((place) => {
    sheet.arrange(place);
    const normal = sheet.geometry.getAttribute("normal");
    return [Float32Array.from(position.array), Float32Array.from(normal.array)] as const;
  });
  const [start, end] = poses as [(typeof poses)[0], (typeof poses)[0]];
  return (part) => {
    const live = [position, sheet.geometry.getAttribute("normal")];
    live.forEach((attribute, which) => {
      const [a, b] = [start[which]!, end[which]!];
      for (let i = 0; i < a.length; i++) attribute.array[i] = a[i]! + (b[i]! - a[i]!) * part;
      attribute.needsUpdate = true;
    });
  };
}

/**
 * Where a grid's lines fall along a side `length` units long: `count` even
 * steps, with extra lines inside `fold` units of each end so a folded edge
 * rounds over instead of breaking at one line.
 */
export function foldedStations(length: number, count: number, fold: number): number[] {
  const edge = [0, 0.06, 0.2, 0.42, 0.7, 1].map((t) => (t * fold) / length);
  const inner = edge[edge.length - 1]!;
  const middle = Array.from(
    { length: count - 1 },
    (_, i) => inner + ((i + 1) / count) * (1 - 2 * inner),
  );
  return [...edge, ...middle, ...edge.map((_, i) => 1 - edge[edge.length - 1 - i]!)];
}

const TIP_STEPS = [0, 0.008, 0.017, 0.027, 0.039, 0.053, 0.07];

/** Adds lines close round the middle, where a flap's rounded tip turns fastest. */
export function tippedStations(stations: readonly number[]): number[] {
  const last = TIP_STEPS.length - 1;
  const clear = TIP_STEPS[last]! * 1.15;
  return [
    ...stations.filter((t) => t < 0.5 - clear),
    ...TIP_STEPS.map((_, i) => 0.5 - TIP_STEPS[last - i]!),
    ...TIP_STEPS.slice(1).map((t) => 0.5 + t),
    ...stations.filter((t) => t > 0.5 + clear),
  ];
}

/** `count` even steps from 0 to 1. */
export function evenStations(count: number): number[] {
  return Array.from({ length: count + 1 }, (_, i) => i / count);
}

/** Builds a sheet with a grid line at each station, its texture laid by `uv`. */
export function createSheet(
  across: readonly number[],
  along: readonly number[],
  uv: (u: number, v: number) => readonly [number, number],
): Sheet {
  const cols = across.length;
  const rows = along.length;
  const position = new BufferAttribute(new Float32Array(cols * rows * 3), 3);
  const uvs = new Float32Array(cols * rows * 2);
  const index: number[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const [s, t] = uv(across[c]!, along[r]!);
      const i = r * cols + c;
      uvs[i * 2] = s;
      uvs[i * 2 + 1] = t;
      if (r === 0 || c === 0) continue;
      const [a, b, d] = [i - cols - 1, i - cols, i - 1];
      index.push(a, b, d, b, i, d);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setIndex(index);
  geometry.setAttribute("position", position);
  geometry.setAttribute("uv", new BufferAttribute(uvs, 2));
  const at = new Vector3();
  return {
    geometry,
    arrange(place) {
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          place(across[c]!, along[r]!, at);
          position.setXYZ(r * cols + c, at.x, at.y, at.z);
        }
      }
      position.needsUpdate = true;
      geometry.computeVertexNormals();
    },
  };
}

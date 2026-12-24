import { BufferGeometry, Float32BufferAttribute } from "three";

import { centroid, type Outline, rimReach } from "./shapes";

const RINGS = [
  0, 0.2, 0.38, 0.52, 0.6, 0.64, 0.67, 0.7, 0.73, 0.77, 0.82, 0.87, 0.91, 0.94, 0.965, 0.985, 0.996,
  1,
];
const PLATE = 0.62;
const WALL = 0.74;
const CROWN = 0.84;

const ease = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

/**
 * How thick the wax is at a point of a seal of radius `r`: a flat plate where
 * the die pressed, a wall up to the wax it pushed out, and a rounded lip down
 * to the paper, fuller in some places than others.
 */
export function waxDepth(x: number, y: number, r: number): number {
  const angle = Math.atan2(y, x);
  const out = Math.sqrt(x * x + y * y) / (r * rimReach(angle));
  if (out >= 1) return 0;
  const full = r * 0.25 * (1 + 0.1 * Math.sin(3 * angle + 0.6) + 0.07 * Math.sin(7 * angle + 2));
  const plate = r * 0.13;
  if (out <= WALL) return plate + (full * 0.94 - plate) * ease((out - PLATE) / (WALL - PLATE));
  if (out <= CROWN) return full * (0.94 + 0.06 * ease((out - WALL) / (CROWN - WALL)));
  return full * Math.sqrt(1 - ((out - CROWN) / (1 - CROWN)) ** 2);
}

/**
 * A piece of the seal as a solid: the pressed face (material 0), then its
 * broken sides and its back (material 1). Every piece is cut from the same
 * wax, so the pieces of a break fill the whole seal exactly.
 */
export function waxPiece(outline: Outline, r: number): BufferGeometry {
  const whole = outline.every(([x, y]) => waxDepth(x, y, r) < 1e-3);
  const [cx, cy] = whole ? [0, 0] : centroid(outline);
  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const n = outline.length;
  const step = r * 0.012;
  const point = (x: number, y: number, z: number, normalAt: readonly [number, number, number]) => {
    position.push(x, y, z);
    normal.push(...normalAt);
    uv.push(x / (2 * r) + 0.5, y / (2 * r) + 0.5);
    return position.length / 3 - 1;
  };
  const rings = whole ? RINGS : RINGS.map((_, i) => i / (RINGS.length - 1));
  for (const s of rings) {
    for (const [ox, oy] of outline) {
      const x = cx + (ox - cx) * s;
      const y = cy + (oy - cy) * s;
      const dx = waxDepth(x - step, y, r) - waxDepth(x + step, y, r);
      const dy = waxDepth(x, y - step, r) - waxDepth(x, y + step, r);
      const length = Math.sqrt(dx * dx + dy * dy + 4 * step * step);
      point(x, y, waxDepth(x, y, r), [dx / length, dy / length, (2 * step) / length]);
    }
  }
  for (let ring = 1; ring < rings.length; ring++) {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const [a, b] = [(ring - 1) * n + i, (ring - 1) * n + j];
      const [c, d] = [ring * n + i, ring * n + j];
      index.push(a, c, b, b, c, d);
    }
  }
  const face = index.length;
  const centre = point(cx, cy, 0, [0, 0, -1]);
  for (let i = 0; i < n; i++) {
    const [ax, ay] = outline[i]!;
    const [bx, by] = outline[(i + 1) % n]!;
    const length = Math.hypot(bx - ax, by - ay) || 1;
    const side = [(by - ay) / length, (ax - bx) / length, 0.25] as const;
    const a = point(ax, ay, waxDepth(ax, ay, r), side);
    const b = point(bx, by, waxDepth(bx, by, r), side);
    const c = point(ax, ay, 0, side);
    const d = point(bx, by, 0, side);
    index.push(a, c, b, b, c, d);
    const e = point(ax, ay, 0, [0, 0, -1]);
    const f = point(bx, by, 0, [0, 0, -1]);
    index.push(centre, f, e);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(position, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(normal, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.addGroup(0, face, 0);
  geometry.addGroup(face, index.length - face, 1);
  return geometry;
}

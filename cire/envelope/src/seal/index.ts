import {
  Color,
  Group,
  Mesh,
  MeshMatcapMaterial,
  type Object3D,
  TetrahedronGeometry,
  Vector2,
} from "three";

import type { BreakStyle } from "../index";
import { dieMark, waxMatcap } from "../scene/paint";
import { centroid, crumbs, type Outline, rim, splitHalves } from "./shapes";
import { waxPiece } from "./wax";

export interface Seal {
  /** The seal, centred on its own origin, facing +z. The scene places it on the flap's tip. */
  readonly group: Group;
  /**
   * Starts the break. Resolves once the seal no longer holds the flap shut,
   * which is when the scene may open it; pieces may go on falling after that.
   */
  break(style: BreakStyle): Promise<void>;
  /** Advances the seal's motion by `dt` animation seconds. */
  update(dt: number): void;
  dispose(): void;
}

interface SealOptions {
  /** World units (CSS pixels). */
  readonly radius: number;
  /** A point on the flap under the seal: a piece that stays on the flap is attached here and moves with it. */
  readonly flap: Object3D;
  /** How far a piece falls before it is off the screen. */
  readonly drop: number;
  /** The CSS font the die's letter is drawn in. */
  readonly font: string;
}

type Triple = [number, number, number];

const GRAVITY = 2600;
const CHIPS = 6;

interface Piece {
  readonly mesh: Mesh;
  readonly outline: Outline;
  readonly velocity: Triple;
  readonly spin: Triple;
  falling: boolean;
}

export function buildSeal(options: SealOptions): Seal {
  const r = options.radius;
  const matcap = waxMatcap("pressed");
  const dull = waxMatcap("broken");
  const die = dieMark("C", options.font);
  const pressed = new MeshMatcapMaterial({
    matcap,
    map: die.tint,
    normalMap: die.relief,
    normalScale: new Vector2(0.9, 0.9),
  });
  const broken = new MeshMatcapMaterial({ matcap: dull, color: new Color(1.3, 1.15, 1.15) });
  const chip = new TetrahedronGeometry(r * 0.11);

  const group = new Group();
  let pieces: Piece[] = [];
  let pivot: Group | null = null;
  let elapsed = 0;
  let style: BreakStyle | null = null;
  let release: (() => void) | null = null;
  let releaseAt = 0;

  const makePiece = (outline: Outline): Piece => {
    const mesh = new Mesh(waxPiece(outline, r), [pressed, broken]);
    mesh.castShadow = true;
    return { mesh, outline, velocity: [0, 0, 0], spin: [0, 0, 0], falling: false };
  };

  const show = (next: Piece[]) => {
    for (const piece of pieces) disposePiece(piece);
    pivot?.removeFromParent();
    pivot = null;
    pieces = next;
    for (const piece of pieces) group.add(piece.mesh);
  };

  show([makePiece(rim(r))]);

  const fall = (piece: Piece, velocity: Triple, spin: Triple) => {
    piece.velocity.splice(0, 3, ...velocity);
    piece.spin.splice(0, 3, ...spin);
    piece.falling = true;
  };

  const scatter = () => {
    for (let i = 0; i < CHIPS; i++) {
      const side = i / (CHIPS - 1) - 0.5;
      const lively = Math.abs(Math.sin(i * 12.9));
      const mesh = new Mesh(chip, broken);
      mesh.scale.set(0.6 + lively, 0.5 + 0.5 * lively, 0.45);
      mesh.position.set(side * r * 1.7, r * 0.05 * Math.sin(i * 5), r * 0.3);
      mesh.rotation.set(i, i * 2.1, i * 0.7);
      mesh.castShadow = true;
      group.add(mesh);
      const piece: Piece = {
        mesh,
        outline: [],
        velocity: [0, 0, 0],
        spin: [0, 0, 0],
        falling: false,
      };
      fall(
        piece,
        [side * r * (4 + 3 * lively), r * (2 + 5 * lively), r * (4 + 5 * (1 - lively))],
        [9 * lively, 11 * side, 7],
      );
      pieces.push(piece);
    }
  };

  const pose = (t: number) => {
    if (style === "split") {
      const k = Math.min(1, t / 0.16);
      const [upper, lower] = pieces;
      if (upper && lower) {
        upper.mesh.rotation.z = 0.05 * k;
        lower.mesh.position.y = -r * 0.035 * k;
        lower.mesh.rotation.z = -0.035 * k;
      }
    } else if (style === "peel") {
      const piece = pieces[0];
      if (piece && pivot && !piece.falling) {
        const k = Math.min(1, t / 0.28);
        pivot.rotation.y = -1.15 * k * k;
        pivot.position.z = r * 0.6 * k;
        if (k >= 1) fall(piece, [r * 2.4, r * 3, r * 5], [1.4, 2.4, 3.1]);
      }
    } else if (style === "crumble") {
      if (t < 0.1) {
        pieces.forEach((piece, i) => {
          piece.mesh.position.x = Math.sin(t * 160 + i) * r * 0.016;
          piece.mesh.position.y = Math.cos(t * 150 + i * 2) * r * 0.016;
        });
      } else if (!pieces.some((p) => p.falling)) {
        pieces.forEach((piece, i) => {
          const [cx, cy] = centroid(piece.outline);
          const length = Math.hypot(cx, cy) || 1;
          const speed = r * (3.4 + (i % 3) * 0.9);
          fall(
            piece,
            [(cx / length) * speed, (cy / length) * speed + r * 4, r * (5 + (i % 2) * 2)],
            [(i % 2 ? 1 : -1) * (3 + i), 2 + i * 0.7, (i % 3 ? -1 : 1) * (4 + i)],
          );
        });
        scatter();
      }
    }
  };

  return {
    group,
    break(next) {
      style = next;
      elapsed = 0;
      if (next === "split") {
        const halves = splitHalves(r);
        const upper = makePiece(halves.upper);
        show([upper, makePiece(halves.lower)]);
        options.flap.attach(upper.mesh);
        scatter();
        releaseAt = 0.16;
      } else if (next === "peel") {
        const whole = makePiece(rim(r));
        show([whole]);
        pivot = new Group();
        pivot.position.x = -r;
        whole.mesh.position.x = r;
        pivot.add(whole.mesh);
        group.add(pivot);
        releaseAt = 0.2;
      } else {
        show(crumbs(r, 6).map(makePiece));
        releaseAt = 0.12;
      }
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    },
    update(dt) {
      if (!style) return;
      elapsed += dt;
      pose(elapsed);
      for (const piece of pieces) {
        if (!piece.falling || !piece.mesh.visible) continue;
        const target = piece.mesh.parent === group ? piece.mesh : (piece.mesh.parent as Object3D);
        piece.velocity[1] -= GRAVITY * dt;
        target.position.x += piece.velocity[0] * dt;
        target.position.y += piece.velocity[1] * dt;
        target.position.z += piece.velocity[2] * dt;
        target.rotation.x += piece.spin[0] * dt;
        target.rotation.y += piece.spin[1] * dt;
        target.rotation.z += piece.spin[2] * dt;
        piece.mesh.visible = target.position.y > -options.drop;
      }
      if (release && elapsed >= releaseAt) {
        release();
        release = null;
      }
    },
    dispose() {
      for (const piece of pieces) disposePiece(piece);
      pieces = [];
      pivot?.removeFromParent();
      pivot = null;
      for (const kept of [pressed, broken, matcap, dull, die.relief, die.tint, chip])
        kept.dispose();
      release?.();
      release = null;
    },
  };
}

function disposePiece(piece: Piece): void {
  piece.mesh.removeFromParent();
  piece.mesh.geometry.dispose();
}

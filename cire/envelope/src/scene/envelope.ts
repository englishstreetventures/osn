import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  FrontSide,
  Group,
  type Material,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  ShadowMaterial,
  type Texture,
  Vector2,
  type Vector3,
} from "three";

import { bendPaper } from "./bend";
import {
  CONTACT_SPREAD,
  contactTexture,
  creaseTexture,
  type LinerColours,
  linerTextures,
  PAPER_TILE,
  paperTextures,
} from "./paint";
import {
  between,
  createSheet,
  evenStations,
  foldedStations,
  type Place,
  type Sheet,
  tippedStations,
} from "./sheet";
import { clamp01, lerp } from "./timeline";

/** How far each layer of paper lies in front of the envelope's back, in world units. */
export const DEPTH = {
  TABLE: -9,
  CARD: 3,
  SIDES: 6,
  BOTTOM: 8.5,
  FLAP: 11,
} as const;

const FOLD = 5;
const SIDE_ROUND = 0.05;
const TIP_ROUND = 0.11;
const LINER_MARGIN = 6;
const SEAL_GAP = 0.7;

/** Where things sit, in world units (CSS pixels), from the envelope's centre. */
export interface EnvelopeLayout {
  /** Envelope width and height. */
  readonly width: number;
  readonly height: number;
  /** How far the closed flap's tip reaches down from the top edge. */
  readonly flapDepth: number;
  /** How far the pocket's open mouth dips at the middle. */
  readonly mouthDepth: number;
  readonly sealRadius: number;
  /** The seal's centre, on the flap's tip. */
  readonly sealY: number;
  /** The card's size inside the envelope, and its centre at rest and clear of the mouth. */
  readonly cardWidth: number;
  readonly cardHeight: number;
  readonly cardRestY: number;
  readonly cardClearY: number;
  /** The envelope's centre on screen: sealed, with the flap up, and dropped away from the card. */
  readonly restY: number;
  readonly openY: number;
  readonly dropY: number;
}

/**
 * The envelope's size and positions for a viewport. Portrait screens get a
 * portrait envelope opening on its short edge, landscape ones a landscape
 * envelope; either way it takes a little over half the screen's height. It
 * sits near the middle while sealed and sinks as the flap comes up, so the
 * flap stays on screen; then it drops until the card is clear of it.
 */
export function envelopeLayout(viewportWidth: number, viewportHeight: number): EnvelopeLayout {
  const portrait = viewportHeight > viewportWidth;
  const aspect = portrait ? 1 / 1.38 : 1.42;
  let width = portrait ? Math.min(viewportWidth * 0.82, 440) : viewportHeight * 0.56 * aspect;
  let height = width / aspect;
  const maxHeight = viewportHeight * 0.56;
  if (height > maxHeight) {
    height = maxHeight;
    width = height * aspect;
  }
  if (width > viewportWidth * 0.82) {
    width = viewportWidth * 0.82;
    height = width / aspect;
  }
  const flapDepth = Math.min(width * 0.6, height * 0.58);
  const mouthDepth = flapDepth * 0.78;
  const sealRadius = Math.min(width, height) * 0.125;
  const cardWidth = width * 0.9;
  const cardHeight = Math.min(height * 0.9, (cardWidth * viewportHeight) / viewportWidth);
  return {
    width,
    height,
    flapDepth,
    mouthDepth,
    sealRadius,
    sealY: height / 2 - flapDepth + sealRadius * 0.35,
    cardWidth,
    cardHeight,
    cardRestY: -height / 2 + cardHeight / 2 + height * 0.04,
    cardClearY: height / 2 + cardHeight / 2 - mouthDepth * 0.08,
    restY: viewportHeight * 0.01,
    openY: -viewportHeight * 0.1,
    dropY: -viewportHeight * 0.2 - height / 2,
  };
}

/** How the flap stands: its angle at the fold, how much further it turns by its tip, and its twist. */
export interface FlapPose {
  /** 0 is sealed, π lies flat open. */
  readonly angle: number;
  readonly curl: number;
  readonly twist: number;
}

export interface EnvelopeModel {
  /** The whole envelope; the scene moves it. */
  readonly group: Group;
  /** A point on the flap under the seal, which bends with the paper. What rides the flap is attached here. */
  readonly flap: Group;
  setFlap(pose: FlapPose): void;
  /** How full the pocket is, 1 with the card in it to 0 without. */
  setFill(full: number): void;
  dispose(): void;
}

function taper(u: number, round: number): number {
  const reach = Math.hypot(1, round) - round;
  return 1 - (Math.hypot(2 * u - 1, round) - round) / reach;
}

function foldRise(distance: number): number {
  const t = clamp01(1 - distance / FOLD);
  return Math.sqrt(1 - t * t);
}

const paperUv =
  (width: number, height: number) =>
  (u: number, v: number): readonly [number, number] => [
    (u * width) / PAPER_TILE,
    (v * height) / PAPER_TILE,
  ];

export function buildEnvelope(
  layout: EnvelopeLayout,
  liner: LinerColours,
  texelsPerUnit: number,
): EnvelopeModel {
  const { width, height, flapDepth, mouthDepth } = layout;
  const top = height / 2;
  const group = new Group();
  const textures: Texture[] = [];
  const keep = <T extends Texture>(t: T) => (textures.push(t), t);

  const { map, normal } = paperTextures();
  keep(map);
  keep(normal);
  const paper = new MeshStandardMaterial({
    map,
    normalMap: normal,
    normalScale: new Vector2(0.42, 0.42),
    roughness: 0.94,
    side: FrontSide,
    shadowSide: DoubleSide,
  });
  const bottomTip = (u: number) => -top + (height - flapDepth * 0.72) * taper(u, TIP_ROUND);
  const crease = keep(
    creaseTexture(width, height, (ctx) => {
      ctx.moveTo(-10, height);
      for (let i = 0; i <= 60; i++) ctx.lineTo((i / 60) * width, top - bottomTip(i / 60));
      ctx.lineTo(width + 10, height);
    }),
  );
  crease.channel = 1;
  paper.aoMap = crease;
  const linedMaterial = (
    w: number,
    h: number,
    trim: (ctx: CanvasRenderingContext2D) => void,
    side: typeof FrontSide | typeof BackSide,
  ) => {
    const lined = linerTextures(w, h, texelsPerUnit, liner, trim);
    keep(lined.map);
    keep(lined.foil);
    return new MeshStandardMaterial({
      map: lined.map,
      roughnessMap: lined.foil,
      metalnessMap: lined.foil,
      metalness: 0.4,
      roughness: 1,
      side,
      shadowSide: DoubleSide,
    });
  };

  const puff = (u: number, y: number, full: number) =>
    (1 - Math.abs(2 * u - 1) ** 3) *
    (1 - Math.abs((2 * y) / height) ** 3) *
    Math.min(width, height) *
    0.022 *
    (0.35 + 0.65 * full);
  const fromSides = (u: number) => Math.min(u, 1 - u) * width;

  const across = tippedStations(foldedStations(width, 32, FOLD));
  const upwards = foldedStations(height, 30, FOLD);
  const backHeight = mouthDepth + height * 0.06;
  const back = createSheet(evenStations(1), evenStations(1), (u, v) => [u, v]);
  back.arrange((u, v, out) => out.set((u - 0.5) * width, top - backHeight * (1 - v), v - 1));
  const mouth = (u: number) => top - mouthDepth * taper(u, SIDE_ROUND);
  const sides = createSheet(across, upwards, paperUv(width, height));
  const sidesUv = sides.geometry.getAttribute("uv");
  const onFront = sidesUv.clone();
  for (let i = 0; i < onFront.count; i++) {
    const u = (sidesUv.getX(i) * PAPER_TILE) / width;
    const v = (sidesUv.getY(i) * PAPER_TILE) / height;
    onFront.setXY(i, u, (v * (mouth(u) + top)) / height);
  }
  sides.geometry.setAttribute("uv1", onFront);
  const bottom = createSheet(across, upwards, paperUv(width, height * 0.8));
  const clearOfCrease = (count: number) =>
    new BufferAttribute(new Float32Array(count * 2).fill(0.999), 2);
  bottom.geometry.setAttribute(
    "uv1",
    clearOfCrease(bottom.geometry.getAttribute("position").count),
  );
  const placeSides =
    (full: number): Place =>
    (u, v, out) => {
      const y = lerp(-top, mouth(u), v);
      const rise = foldRise(Math.min(fromSides(u), y + top));
      out.set((u - 0.5) * width, y, DEPTH.SIDES * rise + puff(u, y, full));
    };
  const placeBottom =
    (full: number): Place =>
    (u, v, out) => {
      const y = lerp(-top, bottomTip(u), v);
      const rise = foldRise(Math.min(fromSides(u) + 1.5, y + top));
      out.set((u - 0.5) * width, y, DEPTH.BOTTOM * rise + puff(u, y, full));
    };

  const flapSheet = createSheet(across, evenStations(28), (u, v) => [
    u,
    1 - (1 - v) * taper(u, TIP_ROUND),
  ]);
  const flapUv = flapSheet.geometry.getAttribute("uv").clone();
  for (let i = 0; i < flapUv.count; i++) {
    flapUv.setXY(
      i,
      (flapUv.getX(i) * width) / PAPER_TILE,
      (flapUv.getY(i) * flapDepth) / PAPER_TILE,
    );
  }

  const meshes: Mesh<BufferGeometry, Material>[] = [];
  const add = (sheet: Sheet, material: MeshStandardMaterial, casts = true) => {
    const mesh = new Mesh(sheet.geometry, material);
    mesh.castShadow = casts;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    meshes.push(mesh);
    group.add(mesh);
    return mesh;
  };
  const m = LINER_MARGIN;
  add(
    back,
    linedMaterial(
      width,
      backHeight,
      (ctx) => ctx.rect(width * 0.05, -m, width * 0.9, backHeight + 2 * m),
      FrontSide,
    ),
    false,
  );
  add(sides, paper);
  add(bottom, paper);
  add(
    flapSheet,
    linedMaterial(
      width,
      flapDepth,
      (ctx) => {
        const steps = 40;
        ctx.moveTo(m * 2.4, -m);
        for (let i = 0; i <= steps; i++) {
          const u = i / steps;
          const x = m * 2.4 + u * (width - m * 4.8);
          ctx.lineTo(x, (flapDepth - m * 1.6) * taper(u, TIP_ROUND));
        }
        ctx.lineTo(width - m * 2.4, -m);
        ctx.closePath();
      },
      BackSide,
    ),
  );
  const outer = new Mesh(new BufferGeometry(), paper);
  outer.geometry.setIndex(flapSheet.geometry.getIndex());
  outer.geometry.setAttribute("position", flapSheet.geometry.getAttribute("position"));
  outer.geometry.setAttribute("uv", flapUv);
  outer.geometry.setAttribute("uv1", clearOfCrease(flapUv.count));
  outer.receiveShadow = true;
  outer.frustumCulled = false;
  meshes.push(outer);
  group.add(outer);

  const table = new Mesh(
    new PlaneGeometry(width * 6, height * 5),
    new ShadowMaterial({ color: 0x000000, opacity: 0.34, depthWrite: false }),
  );
  table.position.z = DEPTH.TABLE;
  table.receiveShadow = true;
  const contact = new Mesh(
    new PlaneGeometry(width * CONTACT_SPREAD, height * CONTACT_SPREAD),
    new MeshBasicMaterial({
      map: keep(contactTexture(width, height)),
      transparent: true,
      depthWrite: false,
    }),
  );
  contact.position.set(width * 0.008, -height * 0.014, DEPTH.TABLE + 1);
  group.add(table, contact);

  const flap = new Group();
  group.add(flap);
  const sealAt = top - layout.sealY;
  const supple = sealAt - layout.sealRadius * 0.95;

  let flapPose: FlapPose | null = null;
  const setFlap = (next: FlapPose) => {
    const { angle, curl, twist } = next;
    if (flapPose?.angle === angle && flapPose.curl === curl && flapPose.twist === twist) return;
    flapPose = next;
    const closed = 1 - clamp01(angle / 1.1);
    const lay = (s: number, u: number) => {
      const bent = bendPaper(s, Math.min(Math.PI, angle + twist * (u - 0.5)), curl, supple);
      const lift = closed * (DEPTH.FLAP * foldRise(s) + puff(u, top - s, 1));
      return {
        y: top - bent.along + Math.sin(bent.angle) * lift,
        z: bent.out + Math.cos(bent.angle) * lift,
        angle: bent.angle,
      };
    };
    flapSheet.arrange((u: number, v: number, out: Vector3) => {
      const at = lay((1 - v) * flapDepth * taper(u, TIP_ROUND), u);
      out.set((u - 0.5) * width, at.y, at.z);
    });
    outer.geometry.setAttribute("normal", flapSheet.geometry.getAttribute("normal"));
    const under = lay(sealAt, 0.5);
    flap.position
      .set(0, Math.sin(under.angle), Math.cos(under.angle))
      .multiplyScalar(SEAL_GAP)
      .add({ x: 0, y: under.y, z: under.z });
    flap.rotation.x = -under.angle;
  };

  const fillSides = between(sides, placeSides(0), placeSides(1));
  const fillBottom = between(bottom, placeBottom(0), placeBottom(1));
  let full = 1;
  setFlap({ angle: 0, curl: 0, twist: 0 });

  return {
    group,
    flap,
    setFlap,
    setFill(next) {
      if (next === full) return;
      full = next;
      fillSides(full);
      fillBottom(full);
    },
    dispose() {
      for (const mesh of [...meshes, table, contact]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      for (const t of textures) t.dispose();
    },
  };
}

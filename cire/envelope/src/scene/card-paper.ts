import {
  BufferAttribute,
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  Quaternion,
  ShadowMaterial,
  type Texture,
  Vector3,
} from "three";

import { bendPaper } from "./bend";
import { KEY_DIRECTION } from "./light";
import { CARD_PAPER } from "./paint";
import { createSheet, evenStations } from "./sheet";
import { smooth } from "./timeline";

const ROWS = 28;
const COLUMNS = 10;
const RIPPLES = 1.15;
const SLANT = 0.9;
const FILL_LIGHT = 0.5;
const SHADOW = 0.36;
const FACE_BRIGHTEST = 1.05;
const RIM_BRIGHTEST = 0.88;

/** How the card is drawn in one frame, in world units. */
export interface CardPose {
  readonly width: number;
  readonly height: number;
  /** How wide its paper edge shows. */
  readonly edge: number;
  /** How far its top has turned towards the viewer, in radians, above `from` (its own y). */
  readonly curl: number;
  readonly from: number;
  /** How far a ripple moves the part of it that is free, in world units, and how far along the ripple is, in waves. */
  readonly flutter: number;
  readonly beat: number;
  /** How far its sides stand forward of its middle, in world units. */
  readonly cup: number;
  /** How much of the scene's light and shadow falls on it: 0 leaves the hero's own pixels. */
  readonly light: number;
}

export interface CardPaper {
  /** Turn and move it before {@link pose}, which lights the card for the way it faces. */
  readonly group: Group;
  readonly texture: Texture;
  pose(pose: CardPose): void;
  dispose(): void;
}

/**
 * The card: a sheet that bends, showing the hero's texture. Its light is a
 * tint on each of its points and its shadows a second sheet over the first, so
 * with no light on it every texel reaches the screen as the browser drew it:
 * the texture is already in screen colour, and the material skips the output
 * conversion.
 */
export function createCardPaper(texture: Texture): CardPaper {
  const across = evenStations(COLUMNS);
  const along = evenStations(ROWS);
  const build = () => {
    const sheet = createSheet(across, along, (u, v) => [u, v]);
    const tint = new BufferAttribute(new Float32Array(across.length * along.length * 3), 3);
    sheet.geometry.setAttribute("color", tint);
    return { sheet, tint };
  };
  const face = build();
  const rim = build();

  const faceMaterial = new MeshBasicMaterial({
    map: texture,
    vertexColors: true,
    toneMapped: false,
  });
  faceMaterial.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <colorspace_fragment>", "");
  };
  const rimMaterial = new MeshBasicMaterial({ color: new Color(CARD_PAPER), vertexColors: true });
  const shadowMaterial = new ShadowMaterial({
    color: 0x140b05,
    opacity: SHADOW,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });

  const group = new Group();
  const faceMesh = new Mesh(face.sheet.geometry, faceMaterial);
  const rimMesh = new Mesh(rim.sheet.geometry, rimMaterial);
  const shadowMesh = new Mesh(face.sheet.geometry, shadowMaterial);
  rimMesh.position.z = -1.3;
  rimMesh.castShadow = true;
  shadowMesh.receiveShadow = true;
  shadowMesh.renderOrder = 1;
  for (const mesh of [rimMesh, faceMesh, shadowMesh]) {
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  const key = new Vector3();
  const facing = new Quaternion();

  const lay = (
    { sheet, tint }: ReturnType<typeof build>,
    pose: CardPose,
    edge: number,
    brightest: number,
  ) => {
    const w = pose.width + 2 * edge;
    const h = pose.height + 2 * edge;
    sheet.arrange((u, v, out) => {
      const x = (u - 0.5) * w;
      const y = (v - 0.5) * h;
      const clear = y - pose.from;
      if (clear <= 0) return out.set(x, y, 0);
      const free = smooth(clear / (pose.height * 0.45));
      const waves = (y / pose.height) * RIPPLES + (x / pose.width) * SLANT - pose.beat;
      const ripple = Math.sin(waves * Math.PI * 2);
      const loose = free * (pose.flutter * ripple + pose.cup * ((2 * x) / pose.width) ** 2);
      const bent = bendPaper(clear, 0, pose.curl, pose.height);
      return out.set(x, pose.from + bent.along, bent.out + loose);
    });
    const normal = sheet.geometry.getAttribute("normal");
    for (let i = 0; i < tint.count; i++) {
      const towards = normal.getX(i) * key.x + normal.getY(i) * key.y + normal.getZ(i) * key.z;
      const shone = FILL_LIGHT + ((1 - FILL_LIGHT) * Math.max(0, towards)) / KEY_DIRECTION.z;
      const lit = 1 + pose.light * (Math.min(brightest, shone) - 1);
      tint.setXYZ(i, lit, lit, lit);
    }
    tint.needsUpdate = true;
  };

  return {
    group,
    texture,
    pose(pose) {
      key.copy(KEY_DIRECTION).applyQuaternion(facing.copy(group.quaternion).invert());
      lay(face, pose, 0, FACE_BRIGHTEST);
      rimMesh.visible = pose.edge > 0.01;
      if (rimMesh.visible) lay(rim, pose, pose.edge, RIM_BRIGHTEST);
      shadowMesh.visible = pose.light > 0.01;
      shadowMaterial.opacity = SHADOW * pose.light;
    },
    dispose() {
      for (const { sheet } of [face, rim]) sheet.geometry.dispose();
      for (const material of [faceMaterial, rimMaterial, shadowMaterial]) material.dispose();
    },
  };
}

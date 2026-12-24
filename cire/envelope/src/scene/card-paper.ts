import {
  BufferAttribute,
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  ShadowMaterial,
  type Texture,
  type Vector3,
} from "three";

import { KEY_DIRECTION } from "./light";
import { CARD_PAPER } from "./paint";
import { createSheet, evenStations } from "./sheet";
import { lerp } from "./timeline";

const ROWS = 48;
const COLUMNS = 1;
const FILL_LIGHT = 0.5;
const SHADOW = 0.36;
const FACE_BRIGHTEST = 1.05;
const RIM_BRIGHTEST = 0.88;
const NO_EDGE = [0, 0] as const;

/** How the card is drawn in one frame. */
export interface CardPose {
  /** Puts a point of it in the world: `u` across and `v` up it, both 0 to 1, and a little past either for its paper edge. */
  readonly place: (u: number, v: number, out: Vector3) => void;
  /** How wide its paper edge shows, as parts of its width and of its height. */
  readonly edge: readonly [across: number, along: number];
  /** How much of the scene's light and shadow falls on it: 0 leaves the hero's own pixels. */
  readonly light: number;
}

export interface CardPaper {
  readonly group: Group;
  pose(pose: CardPose): void;
  dispose(): void;
}

/**
 * The card: a flat sheet showing the hero's texture, in rows, so the part of it
 * below the pocket can be folded out of sight. Its light is a
 * tint on each of its points and its shadows a second sheet over the first, so
 * with no light on it every texel reaches the screen as the browser drew it:
 * the texture is already in screen colour, and the material skips the output
 * conversion.
 */
export function createCardPaper(texture: Texture): CardPaper {
  const columns = evenStations(COLUMNS);
  const rows = evenStations(ROWS);
  const build = () => {
    const sheet = createSheet(columns, rows, (u, v) => [u, v]);
    const tint = new BufferAttribute(new Float32Array(columns.length * rows.length * 3), 3);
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
  const rimMaterial = new MeshBasicMaterial({
    color: new Color(CARD_PAPER),
    vertexColors: true,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 2,
  });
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

  const key = KEY_DIRECTION;

  const lay = (
    { sheet, tint }: ReturnType<typeof build>,
    pose: CardPose,
    [across, along]: CardPose["edge"],
    brightest: number,
  ) => {
    sheet.arrange((u, v, out) =>
      pose.place(lerp(-across, 1 + across, u), lerp(-along, 1 + along, v), out),
    );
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
    pose(pose) {
      lay(face, pose, NO_EDGE, FACE_BRIGHTEST);
      rimMesh.visible = pose.edge[0] > 1e-5;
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

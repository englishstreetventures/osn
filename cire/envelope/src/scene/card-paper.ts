import {
  BufferAttribute,
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  ShadowMaterial,
  type Texture,
} from "three";

import { bendPaper } from "./bend";
import { KEY_DIRECTION } from "./light";
import { CARD_PAPER } from "./paint";
import { createSheet, evenStations } from "./sheet";

const ROWS = 36;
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
  /** The tilt of the card as a whole, for its light: the top towards the viewer is positive. */
  readonly tilt: number;
  /** How much of the scene's light and shadow falls on it: 0 leaves the hero's own pixels. */
  readonly light: number;
}

export interface CardPaper {
  readonly group: Group;
  readonly texture: Texture;
  pose(pose: CardPose): void;
  dispose(): void;
}

function litAt(angle: number): number {
  const facing = -Math.sin(angle) * KEY_DIRECTION.y + Math.cos(angle) * KEY_DIRECTION.z;
  return FILL_LIGHT + ((1 - FILL_LIGHT) * Math.max(0, facing)) / KEY_DIRECTION.z;
}

/**
 * The card: a sheet that bends, showing the hero's texture. Its light is a
 * tint on each row of points and its shadows a second sheet over the first, so
 * with no light on it every texel reaches the screen as the browser drew it:
 * the texture is already in screen colour, and the material skips the output
 * conversion.
 */
export function createCardPaper(texture: Texture): CardPaper {
  const across = evenStations(2);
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
  rimMesh.position.z = -0.8;
  rimMesh.castShadow = true;
  shadowMesh.receiveShadow = true;
  shadowMesh.renderOrder = 1;
  for (const mesh of [rimMesh, faceMesh, shadowMesh]) {
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  const lay = (
    { sheet, tint }: ReturnType<typeof build>,
    pose: CardPose,
    edge: number,
    brightest: number,
  ) => {
    const w = pose.width + 2 * edge;
    const h = pose.height + 2 * edge;
    const place = (v: number) => {
      const y = (v - 0.5) * h;
      if (y <= pose.from || pose.curl === 0) return { along: y, out: 0, angle: 0 };
      const bent = bendPaper(y - pose.from, 0, pose.curl, pose.height);
      return { along: pose.from + bent.along, out: bent.out, angle: bent.angle };
    };
    sheet.arrange((u, v, out) => {
      const at = place(v);
      out.set((u - 0.5) * w, at.along, at.out);
    });
    for (let row = 0; row < along.length; row++) {
      const facing = litAt(pose.tilt + place(along[row]!).angle);
      const lit = 1 + pose.light * (Math.min(brightest, facing) - 1);
      for (let c = 0; c < across.length; c++) tint.setXYZ(row * across.length + c, lit, lit, lit);
    }
    tint.needsUpdate = true;
  };

  return {
    group,
    texture,
    pose(pose) {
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

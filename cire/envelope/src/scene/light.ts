import { DirectionalLight, HemisphereLight, type Scene, Vector3 } from "three";

/** From the envelope towards the key light: high, a little to the left, in front of the paper. */
export const KEY_DIRECTION = new Vector3(-0.34, 0.8, 0.84).normalize();

/**
 * The scene's light: a warm key that casts the shadows, a soft fill from the
 * room, and a low light from the right that only foil and lifted paper catch.
 */
export interface Light {
  /** Sizes the shadow to a viewport. */
  fit(width: number, height: number): void;
  dispose(): void;
}

export function createLight(scene: Scene): Light {
  const key = new DirectionalLight(0xfffaf2, 2.05);
  const fill = new HemisphereLight(0xfffaf3, 0xd8c8ae, 1.72);
  const rim = new DirectionalLight(0xffe2b8, 0.35);
  rim.position.set(0.9, 0.35, 0.3);
  key.castShadow = true;
  key.shadow.bias = -0.0004;
  key.shadow.radius = 3;
  scene.add(key, key.target, fill, rim);
  return {
    fit(width, height) {
      const reach = Math.max(width, height) * 0.72;
      const across = Math.min(reach, width * 0.95);
      key.position.copy(KEY_DIRECTION).multiplyScalar(reach * 2);
      const { camera, mapSize } = key.shadow;
      camera.left = -across;
      camera.right = across;
      camera.top = reach;
      camera.bottom = -reach;
      camera.near = reach * 0.6;
      camera.far = reach * 3.4;
      camera.updateProjectionMatrix();
      const columns = across < reach * 0.7 ? 1024 : 2048;
      if (mapSize.x !== columns || mapSize.y !== 2048) {
        mapSize.set(columns, 2048);
        key.shadow.map?.dispose();
        key.shadow.map = null;
      }
      const texel = Math.max((across * 2) / columns, (reach * 2) / 2048);
      key.shadow.normalBias = texel * 2.6;
    },
    dispose() {
      key.dispose();
      fill.dispose();
      rim.dispose();
    },
  };
}

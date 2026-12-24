import { type Leaves, SCATTERS, type Scatter } from "../../../src/components/setup/scene/catalogue";
import { canvas } from "./brush";
import { folds, weave } from "./cloth";
import { grain } from "./grain";
import { layOut } from "./loose";
import { sunThrough } from "./sunlight";

const KINDS: readonly Leaves[] = [
  "bare",
  "bud",
  "young",
  "full",
  "turning",
  "last",
  "palm",
  "bamboo",
];

const drawn = (from: HTMLCanvasElement, scale: number, ground?: string) => {
  const c = canvas(Math.round(from.width * scale), Math.round(from.height * scale));
  const ctx = c.getContext("2d")!;
  if (ground) {
    ctx.fillStyle = ground;
    ctx.fillRect(0, 0, c.width, c.height);
  }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(from, 0, 0, c.width, c.height);
  return c;
};
const webp = (c: HTMLCanvasElement, quality: number) => c.toDataURL("image/webp", quality);
const stepped = (from: HTMLCanvasElement, by: number) => {
  const c = drawn(from, 1);
  const ctx = c.getContext("2d")!;
  const image = ctx.getImageData(0, 0, c.width, c.height);
  for (let i = 0; i < image.data.length; i += 4) {
    const a = Math.round(image.data[i + 3]! / by) * by;
    const ink = a === 0 || image.data[i]! < 128 ? 0 : 255;
    image.data[i] = image.data[i + 1] = image.data[i + 2] = ink;
    image.data[i + 3] = a;
  }
  ctx.putImageData(image, 0, 0);
  return webp(c, 1);
};
const took: Record<string, number> = {};
const timed = <T>(name: string, work: () => T): T => {
  const at = performance.now();
  const out = work();
  took[name] = (took[name] ?? 0) + performance.now() - at;
  return out;
};
const out = {
  weave: stepped(timed("weave", weave), 8),
  grain: webp(grain(), 1),
  folds: webp(timed("folds", folds), 0.9),
  light: Object.fromEntries(
    KINDS.map((kind) => [
      kind,
      webp(
        drawn(
          timed("light", () => sunThrough(kind)),
          1,
          "#000",
        ),
        0.86,
      ),
    ]),
  ),
  loose: Object.fromEntries(
    (Object.keys(SCATTERS) as Scatter[]).map((name) => [
      name,
      SCATTERS[name].map((p) => {
        const l = timed("pieces", () => layOut(p));
        return {
          piece: webp(l.piece, 0.9),
          shadow: webp(drawn(l.shadow, 0.5), 0.7),
          wide: l.wide,
          shadowWide: l.shadowWide,
        };
      }),
    ]),
  ),
};
Object.assign(window, { baked: out, took });

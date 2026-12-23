import type { Leaves, Scatter } from "./catalogue";
import widths from "./widths.json";

const FILES = import.meta.glob<string>("./pictures/*.webp", {
  eager: true,
  import: "default",
  query: "?url&no-inline",
});
const address = (name: string): string => FILES[`./pictures/${name}.webp`]!;

/** The linen's threads, one tile of them, and the folds that lie over the whole cloth. */
export const LINEN = { weave: address("weave"), folds: address("folds") };

async function picture(name: string): Promise<HTMLImageElement | null> {
  const img = new Image();
  img.src = address(name);
  img.alt = "";
  img.draggable = false;
  try {
    await img.decode();
    return img;
  } catch {
    return null;
  }
}

function keep<K, T>(read: (key: K) => Promise<T>, lost: (made: T, key: K) => boolean) {
  const held = new Map<K, Promise<T>>();
  return (key: K): Promise<T> => {
    const known = held.get(key);
    if (known) return known;
    const made = read(key);
    held.set(key, made);
    void made.then((one) => lost(one, key) && held.delete(key));
    return made;
  };
}

/** One thing on the cloth and the shadow it throws. */
export interface Laid {
  piece: HTMLImageElement;
  shadow: HTMLImageElement;
  /** Its place in its scatter. */
  at: number;
  /** Widths in hundredths of the card. */
  wide: number;
  shadowWide: number;
}

/** One scatter's pictures, decoded and ready to fall, without any that did not
 *  arrive. They are read once; asking again after one was lost reads them again. */
export const thingsOf: (name: Scatter) => Promise<Laid[]> = keep(
  async (name: Scatter) => {
    const file = name.replaceAll(" ", "-");
    const all = await Promise.all(
      widths[name].map(async ([wide, shadowWide], at) => {
        const [piece, shadow] = await Promise.all([
          picture(`${file}-${at}`),
          picture(`${file}-${at}-shade`),
        ]);
        return piece && shadow ? { piece, shadow, at, wide: wide!, shadowWide: shadowWide! } : null;
      }),
    );
    return all.filter((one) => one !== null);
  },
  (laid, name) => laid.length < widths[name].length,
);

/** The light through one kind of tree, or null when its picture did not arrive.
 *  The file is grey; here the grey becomes how much light gets through. */
export const lightThrough: (kind: Leaves) => Promise<HTMLCanvasElement | null> = keep(
  async (kind: Leaves) => {
    const img = await picture(`light-${kind}`);
    const canvas = document.createElement("canvas");
    const ctx = img && canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    ctx.drawImage(img, 0, 0);
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const px = image.data;
    for (let i = 0; i < px.length; i += 4) {
      px[i + 3] = px[i]!;
      px[i] = px[i + 1] = px[i + 2] = 255;
    }
    ctx.putImageData(image, 0, 0);
    return canvas;
  },
  (canvas) => canvas === null,
);

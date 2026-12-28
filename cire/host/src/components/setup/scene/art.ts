import { type Leaves, SCATTERS, type Scatter } from "./catalogue";
import widths from "./widths.json";

const FILES = import.meta.glob<string>("./pictures/*.webp", {
  eager: true,
  import: "default",
  query: "?url&no-inline",
});
const address = (name: string): string => FILES[`./pictures/${name}.webp`]!;

/** The linen's threads, one tile of them, and the folds that lie over the whole cloth. */
export const LINEN = { weave: address("weave"), folds: address("folds") };

/** The grain of the paper everything on the desk is made of, one tile of it. */
export const GRAIN = address("grain");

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

function onceUnlessLost<T>(read: (name: string) => Promise<T | null>) {
  const held = new Map<string, Promise<T | null>>();
  return (name: string): Promise<T | null> => {
    const known = held.get(name);
    if (known) return known;
    const made = read(name);
    held.set(name, made);
    void made.then((one) => one === null && held.delete(name));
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

const LOWEST_ON_A_PHONE = 44;

/** Whether a piece lies on the cloth in a narrow window or in a wide one. `scene.css` shows it by the same two. */
export const liesOn = (scatter: Scatter, at: number) => {
  const { y, far } = SCATTERS[scatter][at]!;
  return { narrow: y <= LOWEST_ON_A_PHONE, wide: far !== true };
};

/** The desk's pictures, each read when it is first asked for and held for as long as the desk is. */
export interface Art {
  /** A scatter's pieces for the window's layout, decoded and ready to fall,
   *  without any that did not arrive. */
  thingsOf: (scatter: Scatter, isWide: boolean) => Promise<Laid[]>;
  /** The light through one kind of tree, grey on black, or null when it did not arrive. */
  lightThrough: (kind: Leaves) => Promise<HTMLImageElement | null>;
}

export function createArt(): Art {
  const read = onceUnlessLost(picture);
  const thingsOf = async (scatter: Scatter, isWide: boolean) => {
    const file = scatter.replaceAll(" ", "-");
    const all = await Promise.all(
      widths[scatter].map(async ([wide, shadowWide], at) => {
        if (!liesOn(scatter, at)[isWide ? "wide" : "narrow"]) return null;
        const [piece, shadow] = await Promise.all([
          read(`${file}-${at}`),
          read(`${file}-${at}-shade`),
        ]);
        return piece && shadow ? { piece, shadow, at, wide: wide!, shadowWide: shadowWide! } : null;
      }),
    );
    return all.filter((one) => one !== null);
  };
  return { thingsOf, lightThrough: (kind) => read(`light-${kind}`) };
}

/** The module that holds the Gilded wave. */
export type GildedModule = typeof import("@cire/waves/gilded");

let load: Promise<GildedModule> | undefined;

/** Loads the Gilded wave once for every caller. A load that fails rejects and
 *  is forgotten, so the next call tries again. */
export function loadGilded(): Promise<GildedModule> {
  load ??= import("@cire/waves/gilded").catch((error: unknown) => {
    load = undefined;
    throw error;
  });
  return load;
}

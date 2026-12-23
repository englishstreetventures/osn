import { EDGE_HERO_ATTR } from "./edge-boot";

/**
 * The inline script for `<head>` that shows the hero photo once it has loaded,
 * whether or not the page's islands are running yet. It writes what
 * `InviteHeader` writes when `createHeroBackdrop` says `loaded`: the section's
 * `--hero-photo`, which the photo and its crop layers take their opacity from,
 * and `data-hero-backdrop`, which the envelope waits on before it copies the
 * hero. Hydration leaves both alone, and the island then says the same. It
 * listens on the way down because an image's `load` does not bubble.
 */
export const HERO_PHOTO_BOOT_SCRIPT = `document.addEventListener("load",function(e){var h=e.target.closest("[${EDGE_HERO_ATTR}]");h&&(h.style.setProperty("--hero-photo","1"),h.dataset.heroBackdrop="loaded")},true)`;

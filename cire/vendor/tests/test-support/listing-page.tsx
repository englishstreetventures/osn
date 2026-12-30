import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeAll, beforeEach, expect } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";
import VendorApp from "../../src/components/VendorApp";
import { setThemePreference } from "../../src/lib/preferences";
import { useFallbackFonts } from "./fonts";
import { api, resetApi, stored, type StoredListing } from "./listing-api";

const SHOTS = "../../../../e2e-artifacts/cire-vendor/listing";
const THEMES = ["light", "dark"] as const;
/** The widths a listing's page is measured and drawn at. */
export const WIDTHS = [390, 834, 1440] as const;

beforeAll(() => {
  const still = document.createElement("style");
  still.textContent = "*, *::before, *::after { transition: none !important }";
  document.head.append(still);
});
beforeEach(resetApi);
afterEach(() => {
  cleanup();
  setThemePreference("system");
  localStorage.clear();
  document.documentElement.removeAttribute("style");
  history.replaceState(null, "", "/");
});

/** Waits for the fonts and for every animation to end. */
export const settle = async () => {
  await document.fonts.ready;
  await Promise.all(document.getAnimations().map((one) => one.finished.catch(() => {})));
};

/** Opens the organisation's listing at `width`, or its empty form for `null`. */
export async function open(width: number, listing: Partial<StoredListing> | null, canEdit = true) {
  useFallbackFonts();
  await page.viewport(width, 900);
  api.listing = listing === null ? null : stored(listing);
  api.canEdit = canEdit;
  history.replaceState(null, "", "/#/orgs/org_rosewood");
  render(() => (
    <div class="@container/frame">
      <VendorApp />
    </div>
  ));
  await screen.findByText(canEdit ? "Save listing" : "Name", {}, { timeout: 5_000 });
  await waitFor(() => expect(document.querySelector("[aria-busy]")).toBeNull());
  await settle();
}

/** Draws the whole page at `width` in both themes, into `e2e-artifacts/`. */
export async function shoot(name: string, width: number) {
  await page.viewport(width, Math.max(900, document.documentElement.scrollHeight));
  await Promise.all([...document.images].map((image) => image.decode().catch(() => {})));
  await settle();
  for (const theme of THEMES) {
    setThemePreference(theme);
    // oxlint-disable-next-line no-await-in-loop -- one page, one theme at a time
    await page.viewport(width, Math.max(900, document.documentElement.scrollHeight));
    // oxlint-disable-next-line no-await-in-loop -- as above
    await settle();
    // oxlint-disable-next-line no-await-in-loop -- as above
    await page.screenshot({ path: `${SHOTS}/${name}-${width}-${theme}.png` });
  }
}

/** Picks `files` for the listing. */
export const choose = (...files: File[]) =>
  fireEvent.change(screen.getByLabelText("Add photos"), { target: { files } });

/** What of the page reaches past `width`. */
export function outside(width: number): string[] {
  const parts = document.querySelectorAll("main :is(input, textarea, select, button, img, p)");
  const past = [...parts].filter((part) => part.getBoundingClientRect().right > width);
  if (document.documentElement.scrollWidth > width) past.push(document.documentElement);
  return past.map((part) => part.outerHTML.slice(0, 120));
}

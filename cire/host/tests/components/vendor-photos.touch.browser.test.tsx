import { cleanup } from "@tools/solid-testing";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { cdp, page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "p_me" }),
}));
vi.mock("../../src/lib/listing-photo", async () => {
  const { flatPhoto } = await import("../test-support/opened-listing");
  return { listingPhotoUrl: () => flatPhoto("pale") };
});

import { __resetDirectoryCache } from "../../src/lib/directory-store";
import { useFallbackFonts } from "../test-support/fonts";
import { answerBrowse, openListing, renderBrowse } from "../test-support/opened-listing";
import { BARN, photosOf } from "../test-support/vendor-listings";

beforeAll(() => import("../../src/components/DirectoryBrowseView"), 60_000);
beforeEach(async () => {
  useFallbackFonts();
  answerBrowse(authFetch, { rows: [BARN], photos: photosOf(3), packages: [] });
  await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
});
afterEach(async () => {
  cleanup();
  __resetDirectoryCache();
  authFetch.mockReset();
  document.documentElement.removeAttribute("style");
  await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: false });
});

it.each([
  [834, 16],
  [834, 32],
  [1440, 16],
])("gives a finger 44px to turn the photos, at %ipx with %ipx text", async (width, text) => {
  document.documentElement.style.fontSize = `${text}px`;
  await page.viewport(width, 1194);
  expect(matchMedia("(pointer: coarse)").matches).toBe(true);
  renderBrowse();
  const opened = await openListing();
  for (const name of ["Previous photo", "Next photo"]) {
    const { width: wide, height } = opened.within
      .getByRole("button", { name })
      .getBoundingClientRect();
    expect([wide, height]).toEqual([44, 44]);
  }
});

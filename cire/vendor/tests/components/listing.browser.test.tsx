import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

vi.mock("@shared/rp-auth/solid", async () => {
  const { SESSION, dashboardFetch } = await import("../test-support/dashboard");
  const { listingFetch } = await import("../test-support/listing-api");
  return {
    AuthProvider: (props: { children: unknown }) => props.children,
    useAuth: () => ({
      session: () => SESSION,
      activeProfileId: () => SESSION.osnProfileId,
      authFetch: (input: RequestInfo | URL, init?: RequestInit) =>
        /\/listing(\/|$)/.test(new URL(String(input)).pathname)
          ? listingFetch(input, init)
          : dashboardFetch(input),
      logout: async () => {},
      sessionError: () => null,
      refresh: async () => SESSION,
    }),
  };
});
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin: () => {},
  signOutToLogin: async () => {},
}));
vi.mock("../../src/lib/vendor-store", async (importOriginal) => {
  const { drawnPhoto } = await import("../test-support/drawn-photos");
  return {
    ...(await importOriginal<typeof import("../../src/lib/vendor-store")>()),
    photoUrl: (id: string) =>
      id === "dvp_unread" ? "data:image/webp,none" : drawnPhoto(Number(/\d+/.exec(id)?.[0] ?? 0)),
  };
});

import VendorApp from "../../src/components/VendorApp";
import { setThemePreference } from "../../src/lib/preferences";
import { useFallbackFonts } from "../test-support/fonts";
import {
  aPackage,
  api,
  photo,
  resetApi,
  stored,
  type StoredListing,
} from "../test-support/listing-api";

const SHOTS = "../../../../e2e-artifacts/cire-vendor/listing";
const WIDTHS = [390, 834, 1440] as const;
const THEMES = ["light", "dark"] as const;
const WORDS = ["The barn at dusk, doors open", "Long tables under the oaks", ""] as const;

const photos = (count: number) =>
  Array.from({ length: count }, (_, at) => photo(String(at), WORDS[at] ?? ""));

const PACKAGES = [
  aPackage({
    name: "Barn day hire",
    description: "The barn, the garden and the kitchen from 9am to midnight.",
    price: { amountMinor: 480_000, currency: "AUD", kind: "from" },
  }),
  aPackage({
    name: "Shared table dinner",
    description: "Three courses down the middle of the table.",
    price: { amountMinor: 12_550, currency: "AUD", kind: "per_person" },
  }),
  aPackage({ name: "Garden ceremony", description: null }),
];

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

const settle = async () => {
  await document.fonts.ready;
  await Promise.all(document.getAnimations().map((one) => one.finished.catch(() => {})));
};

async function open(width: number, listing: Partial<StoredListing> | null, canEdit = true) {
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

async function shoot(name: string, width: number) {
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

const file = (number: number, name = `photo ${number}.jpg`) =>
  new File([String(number)], name, { type: "image/jpeg" });
const choose = (...files: File[]) =>
  fireEvent.change(screen.getByLabelText("Add photos"), { target: { files } });
const rows = () => within(screen.getByRole("list", { name: "Photos" })).getAllByRole("listitem");
const top = (el: Element) => el.getBoundingClientRect().top + window.scrollY;
const removeAt = () => screen.getByRole("button", { name: "Delete listing" });

function outside(width: number): string[] {
  const parts = document.querySelectorAll("main :is(input, textarea, select, button, img, p)");
  const past = [...parts].filter((part) => part.getBoundingClientRect().right > width);
  if (document.documentElement.scrollWidth > width) past.push(document.documentElement);
  return past.map((part) => part.outerHTML.slice(0, 120));
}

const STATES: Record<string, (width: number) => Promise<unknown>> = {
  new: (width) => open(width, null),
  "photos-none": (width) => open(width, {}),
  "photo-refused": async (width) => {
    await open(width, {});
    choose(new File([new Uint8Array(5 * 1024 * 1024 + 1)], "the-barn-at-dusk-original.jpg"));
    await screen.findByRole("alert");
  },
  "photos-three": (width) => open(width, { photos: [...photos(2), photo("unread")] }),
  "photos-twelve": (width) => open(width, { photos: photos(12) }),
  delete: async (width) => {
    await open(width, { photos: photos(3) });
    fireEvent.click(removeAt());
    await screen.findByRole("heading", { name: "Delete this listing?" });
  },
  member: (width) => open(width, { photos: photos(3), packages: PACKAGES }, false),
  packages: async (width) => {
    await open(width, { packages: PACKAGES });
    fireEvent.input(screen.getAllByLabelText("Amount")[1]!, { target: { value: "1,200.50" } });
    fireEvent.click(screen.getByRole("button", { name: "Save listing" }));
    await screen.findByRole("alert");
  },
};

describe.each(WIDTHS)("a listing's photos, packages and delete at %ipx", (width) => {
  it("moves nothing when a photo arrives, the twelfth among them", async () => {
    await open(width, { photos: photos(10) });
    let land = () => {};
    const hold = () => {
      api.hold = new Promise((done) => {
        land = done;
      });
    };
    hold();
    choose(file(10), file(11));
    await screen.findByText("Adding 2 photos…");
    const before = [top(rows()[0]!), top(rows()[9]!), top(removeAt())];

    for (const count of [11, 12]) {
      // oxlint-disable-next-line no-await-in-loop -- one photo lands after the other
      await waitFor(() => expect(api.uploading).toBe(1));
      const next = land;
      hold();
      next();
      // oxlint-disable-next-line no-await-in-loop -- one photo lands after the other
      await waitFor(() => expect(rows()).toHaveLength(count));
      const now = [top(rows()[0]!), top(rows()[9]!), top(removeAt())];
      now.forEach((at, which) => expect(Math.abs(at - before[which]!)).toBeLessThanOrEqual(1));
    }
    expect(screen.getByLabelText("Add photos")).toBeDisabled();
    const heights = rows().map((row) => Math.round(row.getBoundingClientRect().height));
    expect(new Set(heights).size).toBe(1);
  });

  it.each(Object.keys(STATES))("keeps everything inside the page: %s", async (state) => {
    await STATES[state]!(width);
    expect(outside(width)).toEqual([]);
    await shoot(state, width);
  });
});

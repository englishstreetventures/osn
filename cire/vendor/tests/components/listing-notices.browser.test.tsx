import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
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
const PHOTOS = ["The barn at dusk, doors open", "Long tables under the oaks", ""].map((words, at) =>
  photo(String(at), words),
);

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

function outside(width: number): string[] {
  const parts = document.querySelectorAll("main :is(input, textarea, select, button, img, p)");
  const past = [...parts].filter((part) => part.getBoundingClientRect().right > width);
  if (document.documentElement.scrollWidth > width) past.push(document.documentElement);
  return past.map((part) => part.outerHTML.slice(0, 120));
}

const choose = (...files: File[]) =>
  fireEvent.change(screen.getByLabelText("Add photos"), { target: { files } });
const describeFirst = (words: string) => {
  const field = screen.getAllByLabelText("Describe this photo")[0]!;
  fireEvent.input(field, { target: { value: words } });
  fireEvent.blur(field);
};
const alerts = (count: number) =>
  waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(count));

const STATES: Record<string, (width: number) => Promise<unknown>> = {
  "photos-refused-and-changed": async (width) => {
    await open(width, { photos: PHOTOS });
    choose(
      new File([], "the-long-table-with-every-candle-lit.jpg"),
      new File([new Uint8Array(5 * 1024 * 1024 + 1)], "barn.jpg"),
    );
    await alerts(1);
    api.refusals = [{ on: "PATCH /photos", status: 409, error: "photos_changed" }];
    describeFirst("The barn at noon");
    await alerts(2);
  },
  "photos-order-failed": async (width) => {
    await open(width, { photos: PHOTOS });
    api.refusals = [{ on: "PUT /photos", status: 500, error: "internal" }];
    fireEvent.click(screen.getByRole("button", { name: "Move photo 1 down" }));
    await alerts(1);
  },
  "photos-claim-waits": async (width) => {
    await open(width, { photos: PHOTOS });
    api.refusals = [{ on: "POST /photos", status: 409, error: "listing_awaiting_confirmation" }];
    choose(
      new File(["1"], "arch.jpg", { type: "image/jpeg" }),
      new File(["2"], "table.jpg", { type: "image/jpeg" }),
    );
    await alerts(1);
  },
  "listing-gone-while-away": async (width) => {
    await open(width, { photos: PHOTOS });
    let land = () => {};
    api.hold = new Promise((done) => {
      land = done;
    });
    choose(new File(["1"], "arch.jpg", { type: "image/jpeg" }));
    await waitFor(() => expect(api.uploading).toBe(1));
    fireEvent.click(screen.getByRole("button", { name: "← All organisations" }));
    const back = await screen.findByRole("button", { name: /Rosewood Barn/ });
    api.listing = null;
    fireEvent.click(back);
    await alerts(1);
    land();
    await settle();
  },
  "packages-yen": async (width) => {
    await open(width, {
      packages: [
        aPackage({ price: { amountMinor: 480_000, currency: "JPY", kind: "from" } }),
        aPackage({
          name: "Shared table dinner",
          price: { amountMinor: 12_000, currency: "JPY", kind: "per_person" },
        }),
      ],
    });
    fireEvent.input(screen.getAllByLabelText("Amount")[1]!, { target: { value: "1200.50" } });
    fireEvent.click(screen.getByRole("button", { name: "Save listing" }));
    await screen.findByText("Amounts in JPY have no decimals.");
  },
};

describe.each(WIDTHS)("what a listing's page says at %ipx", (width) => {
  it.each(Object.keys(STATES))("stays inside the page, apart from the rest: %s", async (state) => {
    await STATES[state]!(width);
    expect(outside(width)).toEqual([]);
    const said = screen.getAllByRole("alert").map((one) => one.getBoundingClientRect());
    said.slice(1).forEach((box, at) => expect(box.top).toBeGreaterThan(said[at]!.bottom));
    await shoot(state, width);
  });
});

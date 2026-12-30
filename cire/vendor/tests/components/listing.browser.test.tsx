import { fireEvent, screen, waitFor, within } from "@tools/solid-testing";
import { describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () =>
  (await import("../test-support/listing-page-mocks")).signedIn(),
);
vi.mock("../../src/lib/api", async (importOriginal) =>
  (await import("../test-support/listing-page-mocks")).withNoRedirect(await importOriginal()),
);
vi.mock("../../src/lib/vendor-store", async (importOriginal) =>
  (await import("../test-support/listing-page-mocks")).withDrawnPhotos(await importOriginal()),
);

import { aPackage, api, photo } from "../test-support/listing-api";
import { choose, open, outside, shoot, WIDTHS } from "../test-support/listing-page";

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

const file = (number: number, name = `photo ${number}.jpg`) =>
  new File([String(number)], name, { type: "image/jpeg" });
const rows = () => within(screen.getByRole("list", { name: "Photos" })).getAllByRole("listitem");
const top = (el: Element) => el.getBoundingClientRect().top + window.scrollY;
const removeAt = () => screen.getByRole("button", { name: "Delete listing" });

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

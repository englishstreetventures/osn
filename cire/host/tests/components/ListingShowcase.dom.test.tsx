import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));

import DirectoryBrowseView from "../../src/components/DirectoryBrowseView";
import { __resetDirectoryCache } from "../../src/lib/directory-store";
import { json, LISTING } from "../test-support/vendor-days";

const CONTACT = { email: "hello@acme.example", phone: "02 5550 0101" };
const photo = (id: string, altText = "") => ({ id, altText });
const COVER = photo("dvp_1", "The barn at dusk");
const PACKAGES = [
  {
    id: "dvk_1",
    name: "Barn day hire",
    description: "The barn and the garden from 9am.",
    price: { amountMinor: 120_000, currency: "AUD", kind: "from" },
  },
  {
    id: "dvk_2",
    name: "Shared table dinner",
    description: null,
    price: { amountMinor: 9_500, currency: "AUD", kind: "per_person" },
  },
  {
    id: "dvk_3",
    name: "Whole weekend",
    description: null,
    price: { amountMinor: 240_000, currency: "AUD", kind: "fixed" },
  },
];

let rows: object[];
let details: () => Response | Promise<Response>;

beforeEach(() => {
  rows = [{ ...LISTING, cover: COVER }];
  details = () => json({ contact: CONTACT, photos: [COVER], packages: [] });
  authFetch.mockImplementation(async (url: string) => {
    const { pathname } = new URL(url, location.href);
    if (pathname.endsWith("/contact")) return details();
    return json({ listings: rows, total: rows.length });
  });
});
afterEach(() => {
  cleanup();
  __resetDirectoryCache();
  vi.clearAllMocks();
});

const browse = async () => {
  render(() => <DirectoryBrowseView weddingId="w1" canEdit />);
  return within((await screen.findByText("Acme Venue")).closest("li")!);
};
const open = async () => {
  fireEvent.click((await browse()).getByRole("button", { name: "View" }));
  return within(await screen.findByRole("dialog", { name: "Acme Venue" }));
};
const opened = async () => {
  const dialog = await open();
  await dialog.findByText(CONTACT.email);
  return dialog;
};
const photosIn = (dialog: Awaited<ReturnType<typeof open>>) =>
  within(dialog.getByRole("list", { name: "Photos" })).getAllByRole("listitem");

describe("a vendor's card in the directory", () => {
  it("shows the cover, read at the size of a card, only as it comes near the screen", async () => {
    const cover = (await browse()).getByRole("img", { name: "The barn at dusk" });
    expect(new URL(cover.getAttribute("src")!, location.href)).toMatchObject({
      pathname: "/api/vendor/photos/dvp_1",
      search: "?size=card",
    });
    expect(cover).toHaveAttribute("loading", "lazy");
  });

  it.each([
    ["with no photo", { cover: null }],
    ["from an API that sends no cover", {}],
  ])("has no picture for a listing %s", async (_which, over) => {
    rows = [{ ...LISTING, ...over }];
    expect((await browse()).queryByRole("img")).toBeNull();
  });

  it("draws the letter of a vendor with no photo for the eye alone", async () => {
    rows = [
      { ...LISTING, cover: COVER },
      { ...LISTING, id: "LB", name: "Quiet Quartet", cover: null },
    ];
    await browse();
    const plate = screen.getByText("Q");
    expect(plate.closest("[data-cover]")).not.toBeNull();
    expect(plate.closest("[aria-hidden='true']")).not.toBeNull();
  });

  it("draws the letter in place of a cover that does not load, and keeps its words", async () => {
    const card = await browse();
    fireEvent.error(card.getByRole("img"));
    const plate = await card.findByText("A");
    expect(plate.closest("[aria-hidden='true']")).not.toBeNull();
    expect(card.getByText("The barn at dusk")).toBeInTheDocument();
  });

  it("opens the listing from its cover, and closing hands the focus to View", async () => {
    const card = await browse();
    fireEvent.click(card.getByRole("img"));
    const dialog = within(await screen.findByRole("dialog", { name: "Acme Venue" }));
    fireEvent.click(dialog.getByRole("button", { name: "Close" }));
    expect(document.activeElement).toBe(card.getByRole("button", { name: "View" }));
  });
});

describe("an opened listing's photos", () => {
  it("shows the cover at once, and keeps that picture as the others land", async () => {
    let land: (res: Response) => void = () => {};
    details = () => new Promise((resolve) => (land = resolve));
    const dialog = await open();
    const first = dialog.getByRole("img", { name: "The barn at dusk" });
    land(json({ contact: CONTACT, photos: [COVER, photo("dvp_2"), photo("dvp_3")], packages: [] }));
    await waitFor(() => expect(photosIn(dialog)).toHaveLength(3));
    expect(dialog.getAllByRole("img")[0]).toBe(first);
  });

  it("names every photo, by its vendor where the vendor wrote nothing", async () => {
    const photos = Array.from({ length: 12 }, (_, at) => photo(`dvp_${at + 1}`));
    details = () =>
      json({ contact: CONTACT, photos: [COVER, ...photos.slice(1)], packages: PACKAGES });
    const dialog = await opened();
    expect(dialog.getAllByRole("img").map((img) => img.getAttribute("alt"))).toEqual([
      "The barn at dusk",
      ...Array.from({ length: 11 }, () => "Photo from Acme Venue"),
    ]);
  });

  it("turns from one photo to the next by its buttons, and stops at each end", async () => {
    details = () => json({ contact: CONTACT, photos: [COVER, photo("dvp_2")], packages: [] });
    const dialog = await opened();
    const back = dialog.getByRole("button", { name: "Previous photo" });
    const on = dialog.getByRole("button", { name: "Next photo" });
    expect(dialog.getByText("1 of 2")).toBeInTheDocument();
    expect(back).toHaveAttribute("aria-disabled", "true");
    on.focus();
    fireEvent.click(on);
    expect(await dialog.findByText("2 of 2")).toBeInTheDocument();
    expect(on).toHaveAttribute("aria-disabled", "true");
    expect(document.activeElement).toBe(on);
    fireEvent.click(on);
    expect(dialog.getByText("2 of 2")).toBeInTheDocument();
    fireEvent.click(back);
    expect(await dialog.findByText("1 of 2")).toBeInTheDocument();
  });

  it("says which photo it is as a whole each time it turns", async () => {
    details = () => json({ contact: CONTACT, photos: [COVER, photo("dvp_2")], packages: [] });
    const dialog = await opened();
    const said = dialog.getByText("1 of 2").closest("[aria-live='polite']")!;
    expect(said).toHaveAttribute("aria-atomic", "true");
    expect(said.textContent).toBe("Photo 1 of 2");
    fireEvent.click(dialog.getByRole("button", { name: "Next photo" }));
    await waitFor(() => expect(said.textContent).toBe("Photo 2 of 2"));
  });

  it("offers nothing to turn for one photo", async () => {
    const dialog = await opened();
    expect(photosIn(dialog)).toHaveLength(1);
    expect(dialog.queryByRole("button", { name: /photo$/ })).toBeNull();
    expect(dialog.queryByText(/\d of \d/)).toBeNull();
  });

  it("leaves no broken picture when one does not load, and keeps its place", async () => {
    details = () => json({ contact: CONTACT, photos: [COVER, photo("dvp_2")], packages: [] });
    const dialog = await opened();
    fireEvent.error(dialog.getByRole("img", { name: "Photo from Acme Venue" }));
    await waitFor(() =>
      expect(dialog.queryByRole("img", { name: "Photo from Acme Venue" })).toBeNull(),
    );
    expect(photosIn(dialog)).toHaveLength(2);
    expect(photosIn(dialog)[1]).toHaveTextContent("Photo from Acme Venue");
  });

  it("come with the packages on the read that is tried again", async () => {
    details = () => json({ error: "nope" }, 500);
    const dialog = await open();
    const again = await dialog.findByRole("button", { name: "Try again" });
    expect(photosIn(dialog)).toHaveLength(1);
    details = () => json({ contact: CONTACT, photos: [COVER, photo("dvp_2")], packages: PACKAGES });
    fireEvent.click(again);
    await waitFor(() => expect(photosIn(dialog)).toHaveLength(2));
    expect(dialog.getByRole("heading", { name: "Packages" })).toBeInTheDocument();
  });

  it("are read once, with the contact details", async () => {
    await opened();
    const asked = authFetch.mock.calls.map(([url]) => new URL(url, location.href).pathname);
    expect(asked.filter((path) => path.includes("/directory/"))).toEqual([
      "/api/organiser/weddings/w1/directory/LA/contact",
    ]);
  });
});

describe("an opened listing's packages", () => {
  it("say each price in words, under the button that writes to the vendor", async () => {
    details = () => json({ contact: CONTACT, photos: [COVER], packages: PACKAGES });
    const dialog = await opened();
    const list = dialog.getByRole("list", { name: "Packages" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((item) =>
          [...item.querySelectorAll("p")].map((line) => line.textContent.replace("A$", "$")),
        ),
    ).toEqual([
      ["Barn day hire", "From $1,200.00", "The barn and the garden from 9am."],
      ["Shared table dinner", "$95.00 per person"],
      ["Whole weekend", "$2,400.00"],
    ]);
    const add = dialog.getByRole("button", { name: "Add to wedding" });
    expect(add.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("run the way the vendor's own words do", async () => {
    details = () => json({ contact: CONTACT, photos: [], packages: PACKAGES.slice(0, 1) });
    const [name, price, holds] = within(
      (await opened()).getByRole("list", { name: "Packages" }),
    ).getAllByText(/./, { selector: "p" });
    expect(name).toHaveAttribute("dir", "auto");
    expect(price).not.toHaveAttribute("dir");
    expect(holds).toHaveAttribute("dir", "auto");
  });

  it("show no price, and no kind of one, for a package that has none", async () => {
    details = () =>
      json({
        contact: CONTACT,
        photos: [],
        packages: [{ id: "dvk_1", name: "Garden ceremony", description: null, price: null }],
      });
    const dialog = await opened();
    expect(dialog.getByRole("list", { name: "Packages" })).toHaveTextContent(/^Garden ceremony$/);
  });
});

describe("a listing with neither", () => {
  it.each([
    ["none of either", { cover: null }, { photos: [], packages: [] }],
    ["an API that knows of neither", {}, {}],
  ])("shows no empty section: %s", async (_which, row, more) => {
    rows = [{ ...LISTING, ...row }];
    details = () => json({ contact: CONTACT, ...more });
    const dialog = await opened();
    expect(dialog.queryByRole("list", { name: "Photos" })).toBeNull();
    expect(dialog.queryByRole("heading", { name: "Packages" })).toBeNull();
    expect(dialog.queryByRole("img")).toBeNull();
    expect(dialog.getByText(CONTACT.phone)).toBeInTheDocument();
  });
});

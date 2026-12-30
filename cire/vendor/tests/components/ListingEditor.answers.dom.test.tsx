import { toast } from "@shared/toast";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ListingEditor from "../../src/components/ListingEditor";
import { haptic } from "../../src/lib/touch-feedback";
import {
  dropNext,
  holdNext,
  loseNext,
  refuseNext,
  resetHeld,
} from "../test-support/held-listing-api";
import { aPackage, api, photo, resetApi, sentTo, stored } from "../test-support/listing-api";

vi.mock("@shared/rp-auth/solid", async () => {
  const { heldListingFetch: authFetch } = await import("../test-support/held-listing-api");
  return { useAuth: () => ({ authFetch }) };
});
vi.mock("@shared/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("../../src/lib/touch-feedback", () => ({ haptic: vi.fn() }));

const GONE =
  "Someone at your organisation deleted this listing, so nothing was saved. Save again to make a new one.";

beforeEach(() => {
  resetApi();
  resetHeld();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const open = () => {
  const onGone = vi.fn();
  render(() => (
    <ListingEditor orgId="o1" orgName="Rosewood" orgHandle="rosewood" onGone={onGone} />
  ));
  return { onGone };
};
const button = (name: string) => screen.findByRole("button", { name });
const nameField = () => screen.findByRole("textbox", { name: /^Name/ });
const save = async (count: number) => {
  await waitFor(async () => expect(await button("Save listing")).toBeEnabled());
  fireEvent.click(await button("Save listing"));
  await waitFor(() => expect(sentTo("PUT /listing")).toHaveLength(count));
};
const landed = (route: string, count: number) =>
  waitFor(() => expect(sentTo(route)).toHaveLength(count));
const remove = async () => {
  fireEvent.click(await button("Delete listing"));
  await screen.findByRole("heading", { name: "Delete this listing?" });
  const go = await button("Delete listing");
  go.focus();
  fireEvent.click(go);
};
const heading = () => screen.getByRole("heading", { name: "Rosewood" });
const lastSaved = () => sentTo("PUT /listing").at(-1);

describe("deleting the listing", () => {
  it("moves focus to the organisation's name", async () => {
    api.listing = stored();
    open();
    await nameField();
    await remove();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Listing deleted"));
    expect(heading()).toHaveFocus();
    expect(haptic).toHaveBeenCalledExactlyOnceWith("commit");
  });

  it("says who may, once the person is no longer an admin", async () => {
    api.listing = stored();
    open();
    await nameField();
    refuseNext("DELETE /listing", 403, "forbidden");
    await remove();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Only an admin of this organisation can delete the listing.",
    );
    expect(haptic).toHaveBeenCalledExactlyOnceWith("reject");
  });

  it("is no success of the vendor's when a colleague did it first", async () => {
    api.listing = stored();
    open();
    await nameField();
    api.listing = null;
    await remove();
    await waitFor(() => expect(haptic).toHaveBeenCalledExactlyOnceWith("reject"));
    expect(toast.success).not.toHaveBeenCalled();
    expect(heading()).toHaveFocus();
  });

  it("is refused while a claim waits, and the page shows that it does", async () => {
    api.listing = stored();
    open();
    await nameField();
    api.listing.awaitingConfirmation = true;
    refuseNext("DELETE /listing", 409, "listing_awaiting_confirmation");
    await remove();
    expect(await screen.findByText(/^Awaiting confirmation/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete listing" })).not.toBeInTheDocument();
    expect(heading()).toHaveFocus();
    expect(haptic).toHaveBeenCalledExactlyOnceWith("reject");
  });

  it("says why a waiting claim stops it, when the listing cannot be read again", async () => {
    api.listing = stored();
    open();
    await nameField();
    refuseNext("DELETE /listing", 409, "listing_awaiting_confirmation");
    refuseNext("GET /listing", 500, "Internal error");
    await remove();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You can't delete this listing until we confirm your claim on it.",
    );
  });
});

describe("a delete whose answer is lost", () => {
  it("is a delete still, once the listing is seen to have gone", async () => {
    api.listing = stored({ name: "Rosewood" });
    const { onGone } = open();
    loseNext("DELETE /listing");
    await remove();
    await waitFor(() => expect(toast.success).toHaveBeenCalledExactlyOnceWith("Listing deleted"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(await nameField()).toHaveValue("");
    expect(onGone).toHaveBeenCalledOnce();
  });

  it("says that it can't tell when nothing can be read, and blames nobody on the next try", async () => {
    api.listing = stored({ name: "Rosewood" });
    open();
    await nameField();
    loseNext("DELETE /listing");
    refuseNext("GET /listing", 500, "Internal error");
    await remove();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We can't tell whether your listing was deleted. Reload the page to see.",
    );
    expect(toast.success).not.toHaveBeenCalled();
    fireEvent.click(await button("Delete listing"));
    await waitFor(() => expect(toast.success).toHaveBeenCalledExactlyOnceWith("Listing deleted"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("can't be told from one still on its way, which is the vendor's own once it is done", async () => {
    api.listing = stored({ name: "Rosewood" });
    open();
    await nameField();
    const land = dropNext("DELETE /listing");
    await remove();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We can't tell whether your listing was deleted. Reload the page to see.",
    );
    await land();
    fireEvent.click(await button("Delete listing"));
    await waitFor(() => expect(toast.success).toHaveBeenCalledExactlyOnceWith("Listing deleted"));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("a first save whose answer is lost", () => {
  const typeFirst = async () => {
    fireEvent.input(await nameField(), { target: { value: "Rosewood Barn" } });
    fireEvent.click(screen.getByLabelText("Venue"));
  };

  it("is a save still once the listing is read, and keeps what was typed since", async () => {
    open();
    await typeFirst();
    loseNext("PUT /listing");
    const read = holdNext("GET /listing");
    await save(1);
    const words = screen.getByRole("textbox", { name: "Description" });
    fireEvent.input(words, { target: { value: "By the river" } });
    await read();
    await waitFor(() => expect(toast.success).toHaveBeenCalledExactlyOnceWith("Listing saved"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(words).toHaveValue("By the river");
    expect(await screen.findByLabelText("Add photos")).toBeInTheDocument();
    await save(2);
    expect(lastSaved()).toMatchObject({
      listingId: api.listing!.id,
      description: "By the river",
    });
  });

  it("says that it can't tell when nothing can be read, and the next save goes to that listing", async () => {
    open();
    await typeFirst();
    loseNext("PUT /listing");
    refuseNext("GET /listing", 500, "Internal error");
    await save(1);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We can't tell whether your listing was saved. Reload the page to see.",
    );
    fireEvent.input(await nameField(), { target: { value: "Rosewood Barn and Garden" } });
    await waitFor(async () => expect(await button("Save listing")).toBeEnabled());
    fireEvent.click(await button("Save listing"));
    await waitFor(() => expect(toast.success).toHaveBeenCalledExactlyOnceWith("Listing saved"));
    expect(api.listing!.name).toBe("Rosewood Barn and Garden");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("can't be told from one still on its way, which the next save goes to", async () => {
    open();
    await typeFirst();
    const land = dropNext("PUT /listing");
    fireEvent.click(await button("Save listing"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We can't tell whether your listing was saved. Reload the page to see.",
    );
    await land();
    const made = api.listing!.id;
    fireEvent.input(await nameField(), { target: { value: "Rosewood Barn and Garden" } });
    fireEvent.click(await button("Save listing"));
    await waitFor(() => expect(toast.success).toHaveBeenCalledExactlyOnceWith("Listing saved"));
    expect(api.listing).toMatchObject({ id: made, name: "Rosewood Barn and Garden" });
  });

  it("is followed by a save that takes down a package removed since", async () => {
    open();
    await typeFirst();
    fireEvent.click(await button("Add package"));
    fireEvent.input(screen.getByRole("textbox", { name: /^Package name/ }), {
      target: { value: "Day" },
    });
    loseNext("PUT /listing");
    refuseNext("GET /listing", 500, "Internal error");
    await save(1);
    await screen.findByRole("alert");
    expect(api.listing!.packages).toMatchObject([{ name: "Day" }]);
    fireEvent.click(await button("Remove Day"));
    fireEvent.click(await button("Save listing"));
    await waitFor(() => expect(toast.success).toHaveBeenCalledExactlyOnceWith("Listing saved"));
    expect(lastSaved()).toMatchObject({ packages: [] });
    expect(api.listing!.packages).toEqual([]);
  });
});

describe("a save of the listing", () => {
  const packageName = () => screen.findByRole("textbox", { name: /^Package name/ });
  const saved = (count: number) =>
    waitFor(() => expect(toast.success).toHaveBeenCalledTimes(count));

  it("carries the packages only when the form changed them", async () => {
    api.listing = stored({ packages: [aPackage()] });
    open();
    fireEvent.input(await nameField(), { target: { value: "Rosewood Barn" } });
    await save(1);
    expect(lastSaved()).toMatchObject({ name: "Rosewood Barn" });
    expect(lastSaved()).not.toHaveProperty("packages");
    await saved(1);

    fireEvent.input(await packageName(), { target: { value: "Garden ceremony" } });
    await save(2);
    expect(lastSaved()).toMatchObject({ packages: [{ name: "Garden ceremony" }] });
    await saved(2);

    await save(3);
    expect(lastSaved()).not.toHaveProperty("packages");
    await saved(3);

    fireEvent.click(await button("Remove Garden ceremony"));
    await save(4);
    expect(lastSaved()).toMatchObject({ packages: [] });
  });

  it("sends the packages after one whose answer was lost, though they are put back, until one is answered", async () => {
    const day = (amountMinor: number) =>
      aPackage({ name: "Day", price: { amountMinor, currency: "AUD", kind: "from" } });
    api.listing = stored({ packages: [day(90_000)] });
    open();
    const amount = await screen.findByRole("textbox", { name: "Amount" });
    fireEvent.input(amount, { target: { value: "1900" } });
    loseNext("PUT /listing");
    await save(1);
    await screen.findByRole("alert");
    expect(api.listing.packages).toMatchObject([{ price: { amountMinor: 190_000 } }]);

    fireEvent.input(amount, { target: { value: "900" } });
    await save(2);
    await saved(1);
    expect(api.listing.packages).toMatchObject([{ price: { amountMinor: 90_000 } }]);
    expect(amount).toHaveValue("900");

    await save(3);
    expect(lastSaved()).not.toHaveProperty("packages");
  });

  it("sends no packages the form does not show, after a lost answer too", async () => {
    api.older = true;
    api.listing = stored({ packages: [aPackage()] });
    open();
    await nameField();
    loseNext("PUT /listing");
    await save(1);
    await screen.findByRole("alert");
    await save(2);
    await saved(1);
    expect(lastSaved()).not.toHaveProperty("packages");
    expect(api.listing.packages).toHaveLength(1);
  });

  it.each<[string, () => Promise<unknown>]>([
    ["the save before it", () => save(1)],
    [
      "a photo's removal",
      async () => {
        fireEvent.click(await button("Remove photo 1"));
        await screen.findByText(GONE);
      },
    ],
    ["a delete here, a colleague's first", remove],
    [
      "the page read again for a waiting claim",
      async () => {
        refuseNext("PUT /listing", 409, "listing_awaiting_confirmation");
        fireEvent.click(await button("Save listing"));
        await landed("GET /listing", 2);
      },
    ],
  ])("makes a listing with every package shown, after one found gone by %s", async (_, find) => {
    api.listing = stored({ photos: [photo("a")], packages: [aPackage()] });
    open();
    await button("Remove photo 1");
    api.listing = null;
    await find();
    await screen.findByText("Save your listing first, then add photos.");
    expect(await packageName()).toHaveValue("Barn day hire");
    fireEvent.click(await button("Save listing"));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Listing saved"));
    expect(lastSaved()).toMatchObject({ listingId: null, packages: [{ name: "Barn day hire" }] });
    expect(api.listing).toMatchObject({ packages: [{ name: "Barn day hire" }] });
    expect(await packageName()).toHaveValue("Barn day hire");
  });

  it("carries the packages to a listing a colleague has made in its place", async () => {
    api.listing = stored({ packages: [aPackage()] });
    open();
    expect(await packageName()).toHaveValue("Barn day hire");
    api.listing = stored({ id: "dv_anew", packages: [aPackage({ name: "Dinner" })] });
    refuseNext("PUT /listing", 409, "listing_awaiting_confirmation");
    fireEvent.click(await button("Save listing"));
    await screen.findByText(GONE);
    await screen.findByLabelText("Add photos");
    await save(1);
    await saved(1);
    expect(lastSaved()).toMatchObject({
      listingId: "dv_anew",
      packages: [{ name: "Barn day hire" }],
    });
    expect(await packageName()).toHaveValue("Barn day hire");
  });

  it("carries none for a new listing with none", async () => {
    open();
    fireEvent.input(await nameField(), { target: { value: "Rosewood Barn" } });
    fireEvent.click(screen.getByLabelText("Venue"));
    await save(1);
    expect(lastSaved()).not.toHaveProperty("packages");
    await saved(1);
    await save(2);
    expect(lastSaved()).not.toHaveProperty("packages");
  });

  it("keeps the packages a colleague changed since, and shows them", async () => {
    api.listing = stored({ packages: [aPackage()] });
    open();
    expect(await packageName()).toHaveValue("Barn day hire");
    const theirs = [
      aPackage({ name: "Dinner", price: { amountMinor: 9000, currency: "NZD", kind: "fixed" } }),
    ];
    api.listing.packages = theirs;
    await save(1);
    await saved(1);
    expect(api.listing).toMatchObject({ packages: [{ name: "Dinner" }] });
    await waitFor(async () => expect(await packageName()).toHaveValue("Dinner"));
    expect(screen.getByRole("combobox", { name: "Prices in" })).toHaveValue("NZD");
    await save(2);
    expect(lastSaved()).not.toHaveProperty("packages");
  });

  it("takes down what a photo had found, that the listing was gone", async () => {
    api.listing = stored({ photos: [photo("a")] });
    open();
    await button("Remove photo 1");
    api.listing = null;
    fireEvent.click(await button("Remove photo 1"));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(GONE));
    await save(1);
    await screen.findByLabelText("Add photos");
    expect(screen.queryAllByRole("alert")).toEqual([]);
  });

  it("is a save still when the API's answer says nothing of photos", async () => {
    api.listing = stored({ photos: [photo("a")] });
    open();
    await button("Remove photo 1");
    api.older = true;
    await save(1);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Listing saved"));
    expect(screen.queryAllByRole("alert")).toEqual([]);
  });

  it("found gone leaves focus where it is, tells the page once, and is made anew by the next", async () => {
    api.listing = stored({ photos: [photo("a")], packages: [aPackage()] });
    const { onGone } = open();
    const name = await nameField();
    api.listing = null;
    name.focus();
    await save(1);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(GONE));
    expect(name).toHaveFocus();
    expect(onGone).toHaveBeenCalledTimes(1);
    expect(haptic).toHaveBeenCalledExactlyOnceWith("reject");

    await save(2);
    expect(lastSaved()).toMatchObject({ listingId: null, packages: [{ name: "Barn day hire" }] });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Listing saved"));
    await screen.findByLabelText("Add photos");
    expect(screen.queryAllByRole("alert")).toEqual([]);
  });

  it("found gone from an API that knows no photos is made anew by the next", async () => {
    api.older = true;
    api.listing = stored();
    const { onGone } = open();
    await nameField();
    expect(screen.queryByRole("button", { name: "Add package" })).not.toBeInTheDocument();
    api.listing = null;
    await save(1);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(GONE));
    expect(onGone).toHaveBeenCalledTimes(1);
    await save(2);
    expect(lastSaved()).toMatchObject({ listingId: null });
  });

  it("is refused while a colleague's claim waits, and the page shows that it does", async () => {
    open();
    const name = await nameField();
    fireEvent.input(name, { target: { value: "Rosewood Barn" } });
    fireEvent.click(screen.getByLabelText("Venue"));
    api.listing = stored({ awaitingConfirmation: true, listed: "draft" });
    api.refusals = [{ on: "PUT /listing", status: 409, error: "listing_awaiting_confirmation" }];
    name.focus();
    await save(1);
    expect(await screen.findByText(/^Awaiting confirmation/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save listing" })).not.toBeInTheDocument();
    expect(heading()).toHaveFocus();
    expect(haptic).toHaveBeenCalledExactlyOnceWith("reject");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("says why a waiting claim stops it, and keeps what is typed when the claim has ended since", async () => {
    api.listing = stored();
    open();
    fireEvent.input(await nameField(), { target: { value: "Rosewood Garden" } });
    api.refusals = [{ on: "PUT /listing", status: 409, error: "listing_awaiting_confirmation" }];
    await save(1);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You can't change this listing until we confirm your claim on it.",
    );
    await landed("GET /listing", 2);
    expect(await nameField()).toHaveValue("Rosewood Garden");
    await save(2);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Listing saved"));
    expect(screen.queryAllByRole("alert")).toEqual([]);
  });

  it("that fails leaves the listing as it is, and the next one still names it", async () => {
    api.listing = stored({ photos: [photo("a")] });
    const { onGone } = open();
    await nameField();
    api.refusals = [{ on: "PUT /listing", status: 500, error: "Internal error" }];
    await save(1);
    await screen.findByRole("alert");
    expect(onGone).not.toHaveBeenCalled();
    expect(await button("Remove photo 1")).toBeInTheDocument();
    await save(2);
    expect(lastSaved()).toMatchObject({ listingId: "dv_rosewood" });
  });

  it("shows the photos it answers with", async () => {
    api.listing = stored({ photos: [photo("a", "The barn")] });
    open();
    await nameField();
    api.listing.photos = [photo("a", "The barn"), photo("b", "The table")];
    await save(1);
    await waitFor(() =>
      expect(within(screen.getByRole("list", { name: "Photos" })).getAllByRole("img")).toHaveLength(
        2,
      ),
    );
  });

  it("with a package unfinished is not sent, and focus goes to what is wrong", async () => {
    api.listing = stored();
    open();
    fireEvent.click(await button("Add package"));
    fireEvent.click(await button("Save listing"));
    await waitFor(() => expect(haptic).toHaveBeenCalledExactlyOnceWith("reject"));
    expect(screen.getByRole("textbox", { name: /^Package name/ })).toHaveFocus();
    expect(sentTo("PUT /listing")).toEqual([]);
  });
});

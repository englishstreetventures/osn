import { toast } from "@shared/toast";
import { Chip } from "@shared/ui/ui/chip";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ListingEditor from "../../src/components/ListingEditor";
import { haptic } from "../../src/lib/touch-feedback";
import { holdNext, refuseNext, resetHeld } from "../test-support/held-listing-api";
import { api, photo, resetApi, sentTo, stored } from "../test-support/listing-api";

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
    const focus = vi.spyOn(heading(), "focus");
    await remove();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Listing deleted"));
    expect(heading()).toHaveFocus();
    expect(focus).toHaveBeenCalledExactlyOnceWith();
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

  it("is no success of the vendor's when a colleague did it first, and does not scroll", async () => {
    api.listing = stored();
    open();
    await nameField();
    const focus = vi.spyOn(heading(), "focus");
    api.listing = null;
    await remove();
    await waitFor(() => expect(haptic).toHaveBeenCalledExactlyOnceWith("reject"));
    expect(toast.success).not.toHaveBeenCalled();
    expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
  });

  it("is not followed by word of a save from before it", async () => {
    api.listing = stored();
    open();
    await nameField();
    const answer = holdNext("PUT /listing");
    await save(1);
    await remove();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Listing deleted"));
    await answer();
    fireEvent.input(await nameField(), { target: { value: "Rosewood Garden" } });
    fireEvent.click(screen.getByLabelText("Venue"));
    await save(2);
    await screen.findByLabelText("Add photos");
    expect(vi.mocked(toast.success).mock.calls).toEqual([["Listing deleted"], ["Listing saved"]]);
  });
});

describe("a listing's mark beside the organisation's name", () => {
  it.each([
    ["live", { listed: "live" }, "live", "success"],
    ["hidden", { listed: "hidden" }, "hidden", "neutral"],
    ["awaiting", { awaitingConfirmation: true }, "awaiting confirmation", "pending"],
  ] as const)("is drawn for one that is %s", async (_, over, words, tone) => {
    api.listing = stored({ ...over });
    open();
    const drawn = (await screen.findByText(words)).className;
    cleanup();
    render(() => <Chip tone={tone}>{words}</Chip>);
    expect(drawn).toBe(screen.getByText(words).className);
  });
});

describe("a save of the listing", () => {
  it("sends the packages the last one answered with, none of them included", async () => {
    open();
    fireEvent.input(await nameField(), { target: { value: "Rosewood Barn" } });
    fireEvent.click(screen.getByLabelText("Venue"));
    await save(1);
    expect(lastSaved()).not.toHaveProperty("packages");
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Listing saved"));
    await save(2);
    expect(lastSaved()).toMatchObject({ packages: [] });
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
    api.listing = stored({ photos: [photo("a")] });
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
    expect(lastSaved()).toMatchObject({ listingId: null });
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

import { toast } from "@shared/toast";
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
const WAITS = "You can't change the photos until we confirm your claim on this listing.";

beforeEach(() => {
  resetApi();
  resetHeld();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const open = () =>
  render(() => <ListingEditor orgId="o1" orgName="Rosewood" orgHandle="rosewood" />);
const picker = () => screen.findByLabelText("Add photos");
const file = (name: string) => new File(["1"], name, { type: "image/jpeg" });
const pick = async (...names: string[]) =>
  fireEvent.change(await picker(), { target: { files: names.map(file) } });
const shown = () =>
  screen
    .queryAllByRole("img")
    .map((img) => new URL((img as HTMLImageElement).src).pathname.split("/").at(-1));
const said = () =>
  screen
    .queryAllByRole("alert")
    .map((notice) => notice.textContent?.replace(/^(Error|Warning): /, ""));
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const nameField = () => screen.findByRole("textbox", { name: /^Name/ });
const landed = (route: string, count: number) =>
  waitFor(() => expect(sentTo(route)).toHaveLength(count));
const askToDelete = async () => {
  press("Delete listing");
  await screen.findByRole("heading", { name: "Delete this listing?" });
  press("Delete listing");
};
const emptied = async () => {
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Listing deleted"));
  await waitFor(async () => expect(await nameField()).toHaveValue(""));
};

describe("a listing being deleted here", () => {
  it("sends no file that was still waiting, and blames nobody", async () => {
    api.listing = stored({ photos: [photo("a")] });
    open();
    const upload = holdNext("POST /photos");
    await pick("arch.jpg", "table.jpg");
    await landed("POST /photos", 1);
    const deleted = holdNext("DELETE /listing");
    await askToDelete();
    await landed("DELETE /listing", 1);
    await upload();
    void deleted();

    await emptied();
    expect(sentTo("POST /photos")).toHaveLength(1);
    expect(said()).toEqual([]);
    expect(haptic).toHaveBeenCalledTimes(1);
    expect(haptic).toHaveBeenCalledWith("commit");
  });

  it("blames nobody when a file on its way finds it gone before the delete is answered", async () => {
    api.listing = stored({ photos: [photo("a")] });
    open();
    const upload = holdNext("POST /photos");
    refuseNext("POST /photos", 404, "listing_not_found");
    await pick("arch.jpg");
    const deleted = holdNext("DELETE /listing");
    await askToDelete();
    await landed("DELETE /listing", 1);
    await upload();
    expect(said()).toEqual([]);
    void deleted();

    await emptied();
    expect(said()).toEqual([]);
  });

  it("blames nobody when a save on its way finds it gone before the delete is answered", async () => {
    api.listing = stored();
    open();
    await nameField();
    const save = holdNext("PUT /listing");
    refuseNext("PUT /listing", 409, "listing_gone");
    press("Save listing");
    const deleted = holdNext("DELETE /listing");
    await askToDelete();
    await landed("DELETE /listing", 1);
    await save();
    await screen.findByRole("button", { name: "Save listing" });
    expect(said()).toEqual([]);
    void deleted();

    await emptied();
    expect(said()).toEqual([]);
    expect(haptic).toHaveBeenCalledTimes(1);
  });

  it("holds the waiting files, and takes them after all when the delete is refused", async () => {
    api.listing = stored({ photos: [photo("a")] });
    open();
    const upload = holdNext("POST /photos");
    await pick("arch.jpg", "table.jpg");
    await landed("POST /photos", 1);
    const refused = holdNext("DELETE /listing");
    refuseNext("DELETE /listing", 500, "Internal error");
    await askToDelete();
    await upload();
    await waitFor(() => expect(shown()).toHaveLength(2));
    press("Save listing");
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Listing saved"));
    expect(sentTo("POST /photos")).toHaveLength(1);
    await refused();

    await landed("POST /photos", 2);
    await waitFor(() => expect(shown()).toHaveLength(3));
    expect(said()).toEqual(["We couldn't delete your listing. Please try again."]);
  });

  it("is said to have gone when the delete is refused and a file had found it gone", async () => {
    api.listing = stored({ photos: [photo("a")] });
    open();
    const upload = holdNext("POST /photos");
    refuseNext("POST /photos", 404, "listing_not_found");
    await pick("arch.jpg");
    const refused = holdNext("DELETE /listing");
    refuseNext("DELETE /listing", 500, "Internal error");
    await askToDelete();
    await upload();
    await refused();

    await waitFor(() => expect(said()).toEqual([GONE]));
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe("a listing made again after a colleague deleted it", () => {
  const madeAgain = async () => {
    api.listing = null;
    press("Save listing");
    await waitFor(() => expect(said()).toEqual([GONE]));
    press("Save listing");
    await waitFor(() => expect(api.listing).not.toBeNull());
  };

  it("takes no file that was picked for the one before it", async () => {
    api.listing = stored({ photos: [photo("a")] });
    open();
    const upload = holdNext("POST /photos");
    await pick("arch.jpg", "table.jpg");
    await landed("POST /photos", 1);
    await madeAgain();
    await screen.findByRole("button", { name: "Delete listing" });
    const reads = sentTo("GET /listing").length;
    await upload();

    await landed("GET /listing", reads + 1);
    expect(sentTo("POST /photos")).toHaveLength(1);
    expect(api.listing!.photos).toEqual([]);
  });

  it("shows a file that was already on its way and landed on it", async () => {
    api.listing = stored({ photos: [photo("a")] });
    open();
    const upload = holdNext("POST /photos");
    await pick("arch.jpg");
    await landed("POST /photos", 1);
    await madeAgain();
    await waitFor(() => expect(shown()).toEqual([]));
    await screen.findByRole("button", { name: "Delete listing" });
    api.listing!.photos = [photo("arch")];
    await upload();

    await waitFor(() => expect(shown()).toEqual(["dvp_arch"]));
    expect(said()).toEqual([]);
  });

  it("shows such a file when its answer comes before the save's", async () => {
    api.listing = stored({ photos: [photo("a")] });
    open();
    const upload = holdNext("POST /photos");
    await pick("arch.jpg");
    await landed("POST /photos", 1);
    api.listing = null;
    press("Save listing");
    await waitFor(() => expect(said()).toEqual([GONE]));
    const save = holdNext("PUT /listing");
    press("Save listing");
    await waitFor(() => expect(api.listing).not.toBeNull());
    api.listing!.photos = [photo("arch")];
    await upload();
    await save();

    await waitFor(() => expect(shown()).toEqual(["dvp_arch"]));
  });
});

describe("a listing found gone by a save and a photo at once", () => {
  it.each([["the photo first"], ["the save first"]])("says so once: %s", async (order) => {
    api.listing = stored({ photos: [photo("a")] });
    open();
    const upload = holdNext("POST /photos");
    refuseNext("POST /photos", 404, "listing_not_found");
    await pick("arch.jpg");
    const save = holdNext("PUT /listing");
    refuseNext("PUT /listing", 409, "listing_gone");
    press("Save listing");
    const [first, second] = order === "the photo first" ? [upload, save] : [save, upload];
    await first();
    await waitFor(() => expect(said()).toEqual([GONE]));
    await second();

    await screen.findByRole("button", { name: "Save listing" });
    await waitFor(() => expect(haptic).toHaveBeenCalledTimes(2));
    expect(said()).toEqual([GONE]);
  });
});

describe("a listing whose claim waits", () => {
  it("shows as waiting once a photo is refused for it, and nothing more is sent", async () => {
    api.listing = stored({ photos: [photo("a")] });
    open();
    refuseNext("POST /photos", 409, "listing_awaiting_confirmation");
    await picker();
    api.listing.awaitingConfirmation = true;
    await pick("arch.jpg", "table.jpg");

    expect(await screen.findByText(/^Awaiting confirmation/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Add photos")).not.toBeInTheDocument();
    expect(sentTo("POST /photos")).toEqual([]);
  });

  it("names every file it stopped, and takes files again once it is confirmed", async () => {
    api.listing = stored({ photos: [photo("a")] });
    open();
    const upload = holdNext("POST /photos");
    refuseNext("POST /photos", 409, "listing_awaiting_confirmation");
    await pick("arch.jpg", "table.jpg");
    await pick("barn.jpg");
    await upload();

    await waitFor(() =>
      expect(said()).toEqual([`${WAITS}“arch.jpg”, “table.jpg” and “barn.jpg” weren't added.`]),
    );
    await landed("GET /listing", 2);
    expect(sentTo("POST /photos")).toEqual([]);
    await waitFor(() => expect(screen.queryByText(/^Adding /)).not.toBeInTheDocument());

    await pick("barn.jpg");
    await waitFor(() => expect(shown()).toHaveLength(2));
    expect(said()).toEqual([]);
  });

  it("says so for a change that is not a file, and is read again", async () => {
    api.listing = stored({ photos: [photo("a"), photo("b")] });
    open();
    await picker();
    refuseNext("PUT /photos", 409, "listing_awaiting_confirmation");
    press("Move photo 2 up");

    await waitFor(() =>
      expect(said()).toEqual([`Couldn't save the new order. It has been put back.${WAITS}`]),
    );
    await landed("GET /listing", 2);
  });
});

describe("why photos were not taken", () => {
  it.each([
    [429, "Too many requests", "Too many requests. Wait a minute, then try again."],
    [403, "forbidden", "Only an admin of this organisation can change the photos."],
  ])("is said for a %i, and stops the rest", async (status, error, words) => {
    api.listing = stored({ photos: [photo("a")] });
    open();
    refuseNext("POST /photos", status, error);
    await pick("arch.jpg", "table.jpg");

    await waitFor(() =>
      expect(said()).toEqual([`${words}“arch.jpg” and “table.jpg” weren't added.`]),
    );
    expect(sentTo("POST /photos")).toEqual([]);
  });
});

describe("a colleague's change", () => {
  it("is no longer said once the vendor starts a change", async () => {
    api.listing = stored({ photos: [photo("a"), photo("b")] });
    open();
    await picker();
    refuseNext("PUT /photos", 409, "photos_changed");
    press("Move photo 2 up");
    await waitFor(() =>
      expect(said()).toEqual([
        "Someone else at your organisation changed the photos. Here they are now.",
      ]),
    );

    const answer = holdNext("PATCH /photos");
    const field = screen.getAllByRole("textbox", { name: "Describe this photo" })[0]!;
    fireEvent.input(field, { target: { value: "The barn" } });
    fireEvent.blur(field);
    await waitFor(() => expect(said()).toEqual([]));
    await answer();
    await waitFor(() =>
      expect(within(field.closest("li")!).getByRole("img")).toHaveAttribute("alt", "The barn"),
    );
  });
});

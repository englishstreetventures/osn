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

const MB = 1024 * 1024;
const NOT_ORDERED = "Couldn't save the new order. It has been put back.";
const NOT_DESCRIBED = "Couldn't save that description. It has been put back.";
const CHANGED = "Someone else at your organisation changed the photos. Here they are now.";
const FULL = "You can have 12 photos. Remove one to add another.";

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
const list = () => screen.findByRole("list", { name: "Photos" });
const picker = () => screen.findByLabelText("Add photos");
const shown = async () =>
  within(await list())
    .getAllByRole("img")
    .map((img) => new URL((img as HTMLImageElement).src).pathname.split("/").at(-1));
const describing = (at: number) =>
  screen.getAllByRole<HTMLInputElement>("textbox", { name: "Describe this photo" })[at]!;
const describeAs = (at: number, words: string) => {
  fireEvent.input(describing(at), { target: { value: words } });
  fireEvent.blur(describing(at));
};
const press = (name: string) => {
  const button = screen.getByRole("button", { name });
  button.focus();
  fireEvent.click(button);
};
const pick = async (...files: File[]) => fireEvent.change(await picker(), { target: { files } });
const file = (name: string, size = 1) =>
  new File([new Uint8Array(size)], name, { type: "image/jpeg" });
const said = () =>
  screen
    .queryAllByRole("alert")
    .map((notice) => notice.textContent?.replace(/^(Error|Warning): /, ""));
const three = () => stored({ photos: [photo("a", "The barn"), photo("b"), photo("c")] });
const landed = (route: string, count: number) =>
  waitFor(() => expect(sentTo(route)).toHaveLength(count));

describe("why a photo change could not be saved", () => {
  it("stays said when a change queued behind it is saved", async () => {
    api.listing = three();
    open();
    await list();
    const answer = holdNext("PUT /photos");
    refuseNext("PUT /photos", 500, "Internal error");

    press("Move photo 3 up");
    describeAs(0, "Long tables ");
    await answer();

    await waitFor(() => expect(describing(0)).toHaveValue("Long tables"));
    expect(api.listing.photos[0]!.altText).toBe("Long tables");
    expect(said()).toEqual([NOT_ORDERED]);
  });

  it("is said for each change that failed, not for the last alone", async () => {
    api.listing = three();
    open();
    await list();
    const answer = holdNext("PUT /photos");
    refuseNext("PUT /photos", 500, "Internal error");
    refuseNext("PATCH /photos", 500, "Internal error");

    press("Move photo 3 up");
    describeAs(0, "The barn at noon");
    await answer();

    await waitFor(() => expect(said()).toEqual([NOT_ORDERED + NOT_DESCRIBED]));
  });

  it("goes when the vendor starts another change", async () => {
    api.listing = three();
    open();
    await list();
    refuseNext("PUT /photos", 500, "Internal error");
    press("Move photo 3 up");
    await waitFor(() => expect(said()).toEqual([NOT_ORDERED]));

    const answer = holdNext("PATCH /photos");
    describeAs(1, "Long tables");
    await waitFor(() => expect(said()).toEqual([]));
    await answer();
  });

  it("goes when the same photo's description is saved after all", async () => {
    api.listing = three();
    open();
    await list();
    const answer = holdNext("PATCH /photos");
    refuseNext("PATCH /photos", 500, "Internal error");
    describeAs(0, "The barn at noon");
    describeAs(0, "The barn at night");
    await answer();

    await waitFor(() => expect(api.listing!.photos[0]!.altText).toBe("The barn at night"));
    await waitFor(() => expect(said()).toEqual([]));
    expect(describing(0)).toHaveValue("The barn at night");
  });
});

describe("a description", () => {
  it("typed back to the saved words while another is on its way is sent too", async () => {
    api.listing = three();
    open();
    await list();
    const answer = holdNext("PATCH /photos");

    describeAs(0, "The barn at noon");
    await waitFor(() => expect(api.listing!.photos[0]!.altText).toBe("The barn at noon"));
    describeAs(0, "The barn");
    await answer();

    await landed("PATCH /photos", 2);
    expect(sentTo("PATCH /photos")).toEqual([
      { altText: "The barn at noon" },
      { altText: "The barn" },
    ]);
    await waitFor(() => expect(api.listing!.photos[0]!.altText).toBe("The barn"));
    await waitFor(() => expect(describing(0)).toHaveValue("The barn"));
  });

  it("left twice while it is on its way is sent once and stays in its field", async () => {
    api.listing = three();
    open();
    await list();
    const answer = holdNext("PATCH /photos");

    describeAs(0, "The barn at noon");
    await landed("PATCH /photos", 1);
    fireEvent.blur(describing(0));
    await Promise.resolve();
    expect(describing(0)).toHaveValue("The barn at noon");
    await answer();
    describeAs(1, "The long table");
    await waitFor(() => expect(api.listing!.photos[1]!.altText).toBe("The long table"));
    expect(sentTo("PATCH /photos")).toEqual([
      { altText: "The barn at noon" },
      { altText: "The long table" },
    ]);
  });
});

describe("a refused file", () => {
  const BIG = "“barn.jpg” is over 5 MB. Choose a smaller photo.";

  it("stays named while a second pick goes up beside the first", async () => {
    api.listing = three();
    open();
    await list();
    const answer = holdNext("POST /photos");
    await pick(file("barn.jpg", 5 * MB + 1), file("arch.jpg"));
    await waitFor(() => expect(said()).toEqual([BIG]));

    await pick(file("table.jpg"));
    await answer();
    await waitFor(() => expect(api.listing!.photos).toHaveLength(5));
    await waitFor(async () => expect(await shown()).toHaveLength(5));
    expect(said()).toEqual([BIG]);
  });

  it("stays named when an order fails and when one is saved", async () => {
    api.listing = three();
    open();
    await list();
    await pick(file("barn.jpg", 5 * MB + 1));
    await waitFor(() => expect(said()).toEqual([BIG]));

    refuseNext("PUT /photos", 500, "Internal error");
    press("Move photo 3 up");
    await waitFor(() => expect(said()).toEqual([BIG + NOT_ORDERED]));

    press("Move photo 3 up");
    await waitFor(() => expect(api.listing!.photos[1]!.id).toBe("dvp_c"));
    await waitFor(() => expect(said()).toEqual([BIG]));
  });

  it("goes with the next pick once the first has ended", async () => {
    api.listing = three();
    open();
    await pick(file("barn.jpg", 5 * MB + 1));
    await waitFor(() => expect(said()).toEqual([BIG]));

    await pick(file("barn small.jpg"));
    await waitFor(() => expect(said()).toEqual([]));
  });

  it("is called too large, and no number of megabytes, when it is small and the API says so", async () => {
    api.listing = three();
    open();
    refuseNext("POST /photos", 413, "image_too_large");
    await pick(file("panorama.jpg"));

    await waitFor(() =>
      expect(said()).toEqual(["“panorama.jpg” is too large. Choose a smaller photo."]),
    );
  });

  it("is called empty when it is, and is not sent", async () => {
    api.listing = three();
    open();
    await pick(file("nothing.jpg", 0));

    await waitFor(() => expect(said()).toEqual(["“nothing.jpg” is empty. Choose another photo."]));
    expect(sentTo("POST /photos")).toEqual([]);
  });

  it("of a pick that was stopped is named with the rest, and nothing is left waiting", async () => {
    api.listing = three();
    open();
    refuseNext("POST /photos", 429, "photo_budget_spent");
    await pick(file("a.jpg"), file("b.jpg"), file("c.jpg"));

    await waitFor(() =>
      expect(said()).toEqual([
        "We can't take more photos this month. Everything else on your listing still saves.“a.jpg”, “b.jpg” and “c.jpg” weren't added.",
      ]),
    );
    expect(sentTo("POST /photos")).toEqual([]);
    await waitFor(() => expect(screen.queryByText(/^Adding /)).not.toBeInTheDocument());
    expect(await picker()).toBeEnabled();
  });
});

describe("a listing a colleague is also changing", () => {
  const twelve = () => Array.from({ length: 12 }, (_, at) => photo(String(at)));

  it("shows its twelve photos when a file is refused for being one too many", async () => {
    api.listing = stored({ photos: twelve().slice(0, 2) });
    open();
    await list();
    api.listing.photos = twelve();
    await pick(file("arch.jpg"));

    await waitFor(async () => expect(await shown()).toHaveLength(12));
    expect(said()).toEqual([`${FULL}“arch.jpg” wasn't added.`, CHANGED]);
  });

  it("no longer says it is full once a photo is removed", async () => {
    api.listing = stored({ photos: twelve().slice(0, 11) });
    open();
    await list();
    await pick(file("arch.jpg"), file("table.jpg"));
    await waitFor(() => expect(said()).toEqual([`${FULL}“table.jpg” wasn't added.`]));
    await waitFor(async () => expect(await shown()).toHaveLength(12));

    press("Remove photo 1");
    await waitFor(async () => expect(await shown()).toHaveLength(11));
    await waitFor(() => expect(said()).toEqual([]));
  });

  it("keeps the newer photos when a save answers with the ones before them", async () => {
    api.listing = three();
    open();
    await list();
    const answer = holdNext("PUT /listing");
    fireEvent.click(screen.getByRole("button", { name: "Save listing" }));
    await landed("PUT /listing", 1);
    await pick(file("arch.jpg"));
    await waitFor(async () => expect(await shown()).toHaveLength(4));
    await answer();

    await screen.findByRole("button", { name: "Save listing" });
    await waitFor(() => expect(haptic).toHaveBeenCalledTimes(2));
    expect(await shown()).toHaveLength(4);
  });

  it("does not answer a pick as done when the listing has gone", async () => {
    api.listing = three();
    open();
    await list();
    api.listing = null;
    await pick(file("arch.jpg"));

    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    await waitFor(() => expect(haptic).toHaveBeenCalledTimes(1));
    expect(haptic).toHaveBeenCalledWith("reject");
  });
});

describe("the order", () => {
  it("sent is the latest of those chosen while another change was on its way", async () => {
    api.listing = three();
    open();
    await list();
    const answer = holdNext("PATCH /photos");
    describeAs(0, "The barn at noon");
    await landed("PATCH /photos", 1);

    press("Move photo 3 up");
    await waitFor(async () => expect(await shown()).toEqual(["dvp_a", "dvp_c", "dvp_b"]));
    press("Move photo 2 up");
    await waitFor(async () => expect(await shown()).toEqual(["dvp_c", "dvp_a", "dvp_b"]));
    await answer();

    await waitFor(() => expect(api.listing!.photos[0]!.id).toBe("dvp_c"));
    expect(sentTo("PUT /photos")).toEqual([{ photoIds: ["dvp_c", "dvp_a", "dvp_b"] }]);
    expect(await shown()).toEqual(["dvp_c", "dvp_a", "dvp_b"]);
  });
});

describe("focus, when a photo goes", () => {
  const focused = () => document.activeElement as HTMLElement;
  const rowOf = async (id: string) =>
    (await list()).querySelector<HTMLElement>(`[data-photo="${id}"]`)!;

  it("moves to the photo that took its place, and to the picker after the last", async () => {
    api.listing = stored({ photos: [photo("a"), photo("b")] });
    open();
    await list();

    press("Remove photo 1");
    await waitFor(async () => expect(await rowOf("dvp_b")).toContainElement(focused()));
    press("Remove photo 1");
    await waitFor(async () => expect(await picker()).toHaveFocus());
  });

  it("moves the same way when a colleague had removed that photo already", async () => {
    api.listing = three();
    open();
    await list();
    api.listing.photos = [photo("a"), photo("c")];

    press("Remove photo 2");
    await waitFor(() => expect(said()).toEqual([CHANGED]));
    await waitFor(async () => expect(await rowOf("dvp_c")).toContainElement(focused()));
  });

  it("moves to the organisation's name when the listing itself has gone", async () => {
    api.listing = three();
    open();
    await list();
    api.listing = null;

    press("Remove photo 2");
    await waitFor(() => expect(screen.getByRole("heading", { name: "Rosewood" })).toHaveFocus());
  });
});

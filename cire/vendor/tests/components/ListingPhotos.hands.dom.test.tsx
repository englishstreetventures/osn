import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ListingEditor from "../../src/components/ListingEditor";
import { haptic } from "../../src/lib/touch-feedback";
import { dragTo } from "../test-support/drag";
import { holdNext, refuseNext, resetHeld } from "../test-support/held-listing-api";
import { api, photo, resetApi, sentTo, stored } from "../test-support/listing-api";

vi.mock("@shared/rp-auth/solid", async () => {
  const { heldListingFetch: authFetch } = await import("../test-support/held-listing-api");
  return { useAuth: () => ({ authFetch }) };
});
vi.mock("@shared/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("../../src/lib/touch-feedback", () => ({ haptic: vi.fn() }));

const FULL = "You can have 12 photos. Remove one to add another.";

beforeEach(() => {
  resetApi();
  resetHeld();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const open = async (names: string[]) => {
  api.listing = stored({ photos: names.map((name) => photo(name)) });
  render(() => <ListingEditor orgId="o1" orgName="Rosewood" orgHandle="rosewood" />);
  await screen.findByRole("list", { name: "Photos" });
};
const rows = () => within(screen.getByRole("list", { name: "Photos" })).getAllByRole("listitem");
const order = () => rows().map((row) => row.getAttribute("data-photo"));
const picker = () => screen.getByLabelText("Add photos");
const file = (name: string) => new File(["x"], name, { type: "image/jpeg" });
const pick = (...files: File[]) => fireEvent.change(picker(), { target: { files } });
const press = (name: string) => {
  const button = screen.getByRole("button", { name });
  button.focus();
  fireEvent.click(button);
  return button;
};
const grip = (place: number) =>
  screen.getByRole("button", { name: new RegExp(`^Reorder photo ${place},`) });
const felt = () => vi.mocked(haptic).mock.calls.map(([name]) => name);
const names = (count: number) => Array.from({ length: count }, (_, at) => String(at));

describe("what a change to the photos does to the hand", () => {
  it("is one tick for a file added and one for a photo removed", async () => {
    await open(["a", "b"]);
    pick(file("arch.jpg"));
    await waitFor(() => expect(haptic).toHaveBeenCalledExactlyOnceWith("commit"));
    vi.mocked(haptic).mockClear();
    press("Remove photo 1");
    await waitFor(() => expect(haptic).toHaveBeenCalledExactlyOnceWith("commit"));
  });

  it("is one tick for a move, which is read out and stays so once it is saved", async () => {
    await open(["a", "b", "c"]);
    const answer = holdNext("PUT /photos");
    press("Move photo 1 down");
    expect(haptic).toHaveBeenCalledExactlyOnceWith("commit");
    await waitFor(() => expect(screen.getByText(/moved to position 2 of 3/)).toBeInTheDocument());
    const field = screen.getAllByRole("textbox", { name: "Describe this photo" })[0]!;
    fireEvent.input(field, { target: { value: "The barn" } });
    fireEvent.blur(field);
    await answer();
    await waitFor(() => expect(sentTo("PATCH /photos")).toHaveLength(1));
    expect(screen.getByText(/moved to position 2 of 3/)).toBeInTheDocument();
    press("Move photo 1 down");
    await waitFor(() => expect(api.listing!.photos[0]!.id).toBe("dvp_a"));
    expect(vi.mocked(haptic).mock.calls).toEqual([["commit"], ["commit"]]);
    expect(screen.getByText(/moved to position 2 of 3/)).toBeInTheDocument();
  });

  it("is a refusal for a move that was not saved, which is read out no more", async () => {
    await open(["a", "b", "c"]);
    const answer = holdNext("PUT /photos");
    refuseNext("PUT /photos", 500, "Internal error");
    press("Move photo 1 down");
    await waitFor(() => expect(screen.getByText(/moved to position 2 of 3/)).toBeInTheDocument());
    await answer();
    await waitFor(() => expect(order()).toEqual(["dvp_a", "dvp_b", "dvp_c"]));
    await waitFor(() => expect(vi.mocked(haptic).mock.calls).toEqual([["commit"], ["reject"]]));
    expect(screen.queryByText(/moved to position/)).not.toBeInTheDocument();
  });

  it("follows a photo that is dragged: picked up, each place it passes, and landed", async () => {
    await open(["a", "b", "c"]);
    dragTo(grip(1), 1, 2);
    await waitFor(() => expect(order()).toEqual(["dvp_b", "dvp_c", "dvp_a"]));
    expect(felt()).toEqual(["pickup", "step", "step", "commit"]);
  });

  it("does not land a photo that is dragged and put back, and nothing is sent", async () => {
    await open(["a", "b", "c"]);
    dragTo(grip(2), 2, 1);
    expect(felt()).toEqual(["pickup", "step", "step"]);
    vi.mocked(haptic).mockClear();
    dragTo(grip(2));
    expect(felt()).toEqual(["pickup"]);
    expect(order()).toEqual(["dvp_a", "dvp_b", "dvp_c"]);
    expect(sentTo("PUT /photos")).toEqual([]);
  });

  it("ends in a refusal when a dragged photo's place was not saved", async () => {
    await open(["a", "b", "c"]);
    refuseNext("PUT /photos", 500, "Internal error");
    dragTo(grip(1), 1);
    await waitFor(() => expect(felt()).toEqual(["pickup", "step", "commit", "reject"]));
    expect(order()).toEqual(["dvp_a", "dvp_b", "dvp_c"]);
  });
});

describe("a list that fills up", () => {
  it("moves focus from the picker to the words that say so, files on their way counted", async () => {
    await open(names(10));
    const answer = holdNext("POST /photos");
    picker().focus();
    pick(file("arch.jpg"), file("table.jpg"));
    await waitFor(() => expect(screen.getByText(FULL)).toHaveFocus());
    expect(picker()).toBeDisabled();
    await answer();
    await waitFor(() => expect(rows()).toHaveLength(12));
    expect(screen.getByText(FULL)).toHaveFocus();
  });

  it("leaves focus where it is when it is not on the picker", async () => {
    await open(names(11));
    const describing = screen.getAllByRole("textbox", { name: "Describe this photo" })[2]!;
    describing.focus();
    pick(file("arch.jpg"));
    await waitFor(() => expect(picker()).toBeDisabled());
    await waitFor(() => expect(rows()).toHaveLength(12));
    expect(describing).toHaveFocus();
  });
});

describe("focus, when a photo is removed", () => {
  it("goes to the one before when the last in the list goes", async () => {
    await open(["a", "b", "c"]);
    press("Remove photo 3");
    await waitFor(() => expect(rows()[1]).toContainElement(document.activeElement as HTMLElement));
    expect(order()).toEqual(["dvp_a", "dvp_b"]);
  });

  it("stays on its button when the photo could not be removed", async () => {
    await open(["a", "b", "c"]);
    refuseNext("DELETE /photos", 500, "Internal error");
    const button = press("Remove photo 2");
    await waitFor(() => expect(haptic).toHaveBeenCalledExactlyOnceWith("reject"));
    expect(button).toHaveFocus();
    expect(order()).toHaveLength(3);
  });

  it("stays where the vendor has moved it meanwhile", async () => {
    await open(["a", "b", "c"]);
    const answer = holdNext("DELETE /photos");
    press("Remove photo 2");
    const name = screen.getByRole("textbox", { name: /^Name/ });
    name.focus();
    await answer();
    await waitFor(() => expect(haptic).toHaveBeenCalledExactlyOnceWith("commit"));
    expect(order()).toEqual(["dvp_a", "dvp_c"]);
    expect(name).toHaveFocus();
  });
});

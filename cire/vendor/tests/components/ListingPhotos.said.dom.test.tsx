import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ListingEditor from "../../src/components/ListingEditor";
import { holdNext, loseNext, refuseNext, resetHeld } from "../test-support/held-listing-api";
import { api, photo, resetApi, sentTo, stored } from "../test-support/listing-api";

vi.mock("@shared/rp-auth/solid", async () => {
  const { heldListingFetch: authFetch } = await import("../test-support/held-listing-api");
  return { useAuth: () => ({ authFetch }) };
});
vi.mock("@shared/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("../../src/lib/touch-feedback", () => ({ haptic: vi.fn() }));

beforeEach(() => {
  resetApi();
  resetHeld();
});
afterEach(cleanup);

const open = async (photos: ReturnType<typeof photo>[]) => {
  api.listing = stored({ photos });
  render(() => <ListingEditor orgId="o1" orgName="Rosewood" orgHandle="rosewood" />);
  await screen.findByLabelText("Add photos");
};
const three = () => [photo("a"), photo("b"), photo("c")];
const region = () => document.querySelector("output")!;
const heard = () => region().textContent;
const press = (name: string) => {
  const button = screen.getByRole("button", { name });
  button.focus();
  fireEvent.click(button);
};
const file = (name: string, size = 1) =>
  new File([new Uint8Array(size)], name, { type: "image/jpeg" });
const pick = (...files: File[]) =>
  fireEvent.change(screen.getByLabelText("Add photos"), { target: { files } });
const describeAs = (at: number, words: string) => {
  const field = screen.getAllByRole("textbox", { name: "Describe this photo" })[at]!;
  fireEvent.input(field, { target: { value: words } });
  fireEvent.blur(field);
};
const everyWord = () => {
  const words: string[] = [];
  const watcher = new MutationObserver(() => {
    const now = heard();
    if (now && now !== words.at(-1)) words.push(now);
  });
  watcher.observe(region(), { childList: true, characterData: true, subtree: true });
  return words;
};

describe("what is read out as the photos change", () => {
  it("is a photo added, with how many there are", async () => {
    await open(three());
    pick(file("arch.jpg"));
    await waitFor(() => expect(heard()).toBe("Photo added. 4 of 12."));
  });

  it("is one line for a set of files, once the last has landed", async () => {
    await open(three());
    const words = everyWord();
    pick(file("a.jpg"), file("b.jpg"), file("empty.jpg", 0));
    await waitFor(() => expect(heard()).toBe("2 photos added. 5 of 12."));
    expect(words.filter((line) => line.includes("added"))).toEqual(["2 photos added. 5 of 12."]);
  });

  it("is nothing for a file that was not added, whose own words are an alert", async () => {
    await open(three());
    pick(file("empty.jpg", 0));
    expect(await screen.findByRole("alert")).toHaveTextContent("“empty.jpg” is empty.");
    expect(heard()).toBe("");
  });

  it("is a photo removed, by the place it had", async () => {
    await open(three());
    press("Remove photo 2");
    await waitFor(() => expect(heard()).toBe("Photo 2 removed. 2 left."));
    press("Remove photo 2");
    await waitFor(() => expect(heard()).toBe("Photo 2 removed. 1 left."));
    press("Remove photo 1");
    await waitFor(() => expect(heard()).toBe("Photo 1 removed. None left."));
  });

  it("is a photo removed though the answer was lost, once the listing shows it", async () => {
    await open(three());
    loseNext("DELETE /photos");
    press("Remove photo 2");
    await waitFor(() => expect(heard()).toBe("Photo 2 removed. 2 left."));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("is nothing for a photo that could not be removed", async () => {
    await open(three());
    pick(file("arch.jpg"));
    await waitFor(() => expect(heard()).toBe("Photo added. 4 of 12."));
    refuseNext("DELETE /photos", 403, "forbidden");
    press("Remove photo 2");
    await screen.findByRole("alert");
    expect(heard()).toBe("");
  });

  it("is a description saved, each time", async () => {
    await open(three());
    describeAs(1, "The barn");
    await waitFor(() => expect(heard()).toBe("Description of photo 2 saved."));
    pick(file("empty.jpg", 0));
    await waitFor(() => expect(heard()).toBe(""));
    describeAs(1, "The barn at noon");
    await waitFor(() => expect(heard()).toBe("Description of photo 2 saved."));
    expect(sentTo("PATCH /photos")).toHaveLength(2);
  });

  it("is nothing for a description left as it was", async () => {
    await open([photo("a"), photo("b", "The barn"), photo("c")]);
    const words = everyWord();
    describeAs(1, "The barn ");
    describeAs(2, "Long tables");
    await waitFor(() => expect(heard()).toBe("Description of photo 3 saved."));
    expect(words).toEqual(["Description of photo 3 saved."]);
    expect(sentTo("PATCH /photos")).toHaveLength(1);
  });

  it("is said beside the files still on their way", async () => {
    await open(three());
    const answer = holdNext("PATCH /photos");
    describeAs(0, "The barn");
    pick(file("arch.jpg"));
    await waitFor(() => expect(heard()).toBe("Adding 1 photo…"));
    const upload = holdNext("POST /photos");
    await answer();
    await waitFor(() => expect(heard()).toBe("Description of photo 1 saved. Adding 1 photo…"));
    await upload();
    await waitFor(() => expect(heard()).toBe("Photo added. 4 of 12."));
  });

  it("leaves the words a move puts in their own region", async () => {
    await open([photo("a", "The barn"), photo("b"), photo("c")]);
    press("Move photo 1 down");
    const moved = await screen.findByText("The barn moved to position 2 of 3.");
    describeAs(0, "Long tables");
    await waitFor(() => expect(heard()).toBe("Description of photo 1 saved."));
    expect(moved).toHaveTextContent("The barn moved to position 2 of 3.");
  });
});

describe("what a moved photo is called", () => {
  const LONG = "The barn at dusk with every lantern lit along the drive";

  it.each([
    ["its description", "The barn", "The barn moved to position 2 of 3."],
    [
      "its description cut short",
      LONG,
      "The barn at dusk with every lantern lit… moved to position 2 of 3.",
    ],
    ["the place it had, with none", "", "Photo 1 moved to position 2 of 3."],
  ])("is %s", async (_, altText, words) => {
    await open([photo("a", altText), photo("b"), photo("c")]);
    press("Move photo 1 down");
    expect(await screen.findByText(words)).toBeInTheDocument();
  });
});

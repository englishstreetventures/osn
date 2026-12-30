import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ListingEditor from "../../src/components/ListingEditor";
import { api, photo, resetApi, sentTo, stored } from "../test-support/listing-api";

vi.mock("@shared/rp-auth/solid", async () => {
  const { listingFetch: authFetch } = await import("../test-support/listing-api");
  return { useAuth: () => ({ authFetch }) };
});

const MB = 1024 * 1024;

beforeEach(resetApi);
afterEach(cleanup);

const open = () =>
  render(() => <ListingEditor orgId="o1" orgName="Rosewood" orgHandle="rosewood" />);
const list = () => screen.findByRole("list", { name: "Photos" });
const order = async () =>
  within(await list())
    .getAllByRole("img")
    .map((img) => new URL((img as HTMLImageElement).src).pathname.split("/").at(-1));
const describing = () => screen.getAllByRole("textbox", { name: "Describe this photo" });

describe("a listing's photos, for an admin", () => {
  it("names each refused file and still sends the ones after it, one at a time", async () => {
    api.listing = stored();
    open();

    fireEvent.change(await screen.findByLabelText("Add photos"), {
      target: {
        files: [
          new File([new Uint8Array(5 * MB + 1)], "barn at dusk.jpg", { type: "image/jpeg" }),
          new File(["a list"], "notes.png", { type: "text/plain" }),
          new File(["1"], "arch.jpg", { type: "image/jpeg" }),
          new File(["2"], "table.webp", { type: "image/webp" }),
        ],
      },
    });

    await waitFor(async () => expect(await order()).toHaveLength(2));
    const said = screen.getByRole("alert");
    expect(said).toHaveTextContent("“barn at dusk.jpg” is over 5 MB. Choose a smaller photo.");
    expect(said).toHaveTextContent("“notes.png” isn't a JPEG, PNG or WebP photo.");
    expect(api.listing.photos.map(({ id }) => id)).toEqual([
      expect.stringContaining("arch.jpg"),
      expect.stringContaining("table.webp"),
    ]);
    expect(api.uploadsAtOnce).toBe(1);
  });

  it("puts the order back when it was not saved", async () => {
    api.listing = stored({ photos: [photo("a"), photo("b"), photo("c")] });
    api.refusals = [{ on: "PUT /photos", status: 500, error: "Internal error" }];
    open();

    fireEvent.click(await screen.findByRole("button", { name: "Move photo 3 up" }));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Couldn't save the new order. It has been put back.",
      ),
    );
    expect(sentTo("PUT /photos")).toEqual([{ photoIds: ["dvp_a", "dvp_c", "dvp_b"] }]);
    expect(await order()).toEqual(["dvp_a", "dvp_b", "dvp_c"]);
  });

  it("puts a description back when it was not saved", async () => {
    api.listing = stored({ photos: [photo("a", "The barn at dusk"), photo("b")] });
    api.refusals = [{ on: "PATCH /photos", status: 500, error: "Internal error" }];
    open();
    await list();

    const field = describing()[0]!;
    fireEvent.input(field, { target: { value: "The barn at noon" } });
    fireEvent.blur(field);

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Couldn't save that description. It has been put back.",
      ),
    );
    expect(sentTo("PATCH /photos")).toEqual([{ altText: "The barn at noon" }]);
    expect(describing().map((input) => (input as HTMLInputElement).value)).toEqual([
      "The barn at dusk",
      "",
    ]);
  });

  it("shows the photos as they now are when a colleague changed them", async () => {
    api.listing = stored({ photos: [photo("a"), photo("b")] });
    open();
    await list();
    api.listing.photos = [photo("b", "Long tables"), photo("d"), photo("e")];

    fireEvent.click(screen.getByRole("button", { name: "Move photo 2 up" }));

    expect(
      await screen.findByText(
        "Someone else at your organisation changed the photos. Here they are now.",
      ),
    ).toBeInTheDocument();
    expect(await order()).toEqual(["dvp_b", "dvp_d", "dvp_e"]);
    expect(describing()[0]).toHaveValue("Long tables");
  });
});

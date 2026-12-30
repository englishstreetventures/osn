import { toast } from "@shared/toast";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ListingEditor from "../../src/components/ListingEditor";
import { aPackage, api, photo, resetApi, sentTo, stored } from "../test-support/listing-api";

vi.mock("@shared/rp-auth/solid", async () => {
  const { listingFetch: authFetch } = await import("../test-support/listing-api");
  return { useAuth: () => ({ authFetch }) };
});
vi.mock("@shared/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

beforeEach(resetApi);
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const open = () =>
  render(() => <ListingEditor orgId="o1" orgName="Rosewood" orgHandle="rosewood" />);
const button = (name: string) => screen.findByRole("button", { name });
const nameField = () => screen.findByRole("textbox", { name: /^Name/ });

describe("deleting a listing", () => {
  it("asks before it deletes, then leaves an empty form and says so", async () => {
    api.listing = stored();
    open();

    fireEvent.click(await button("Delete listing"));
    expect(await screen.findByRole("heading", { name: "Delete this listing?" })).toHaveFocus();
    expect(sentTo("DELETE /listing")).toEqual([]);

    fireEvent.click(await button("Delete listing"));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Listing deleted"));
    expect(sentTo("DELETE /listing")).toEqual(["dv_rosewood"]);
    expect(await nameField()).toHaveValue("");
    expect(screen.queryByRole("button", { name: "Delete listing" })).not.toBeInTheDocument();
  });

  it("keeps the form as it was typed when the delete is refused", async () => {
    api.listing = stored();
    api.refusals = [
      { on: "DELETE /listing", status: 503, error: "Could not delete listing, try again" },
    ];
    open();

    const name = await nameField();
    fireEvent.input(name, { target: { value: "Rosewood Barn and Garden" } });
    fireEvent.click(await button("Delete listing"));
    await screen.findByRole("heading", { name: "Delete this listing?" });
    fireEvent.click(await button("Delete listing"));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We couldn't delete your listing. Please try again.",
    );
    expect(name).toBeInTheDocument();
    expect(name).toHaveValue("Rosewood Barn and Garden");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("shows a member the photos and packages, with nothing to change or delete", async () => {
    api.canEdit = false;
    api.listing = stored({
      photos: [photo("a", "The barn at dusk"), photo("b")],
      packages: [
        aPackage({ price: { amountMinor: 120_000, currency: "AUD", kind: "from" } }),
        aPackage({
          name: "Dinner",
          price: { amountMinor: 9500, currency: "AUD", kind: "per_person" },
        }),
      ],
    });
    open();

    expect(await screen.findByText("Photos")).toBeInTheDocument();
    expect(screen.getAllByRole("img").map((img) => img.getAttribute("alt"))).toEqual([
      "The barn at dusk",
      "Photo from Rosewood Barn",
    ]);
    expect(screen.getByText("Barn day hire").closest("li")).toHaveTextContent(/From A?\$1,200\.00/);
    expect(screen.getByText("Dinner").closest("li")).toHaveTextContent(/A?\$95\.00 per person/);
    expect(screen.queryAllByRole("button")).toEqual([]);
    expect(screen.queryAllByRole("textbox")).toEqual([]);
    expect(screen.queryByLabelText("Add photos")).not.toBeInTheDocument();
  });
});

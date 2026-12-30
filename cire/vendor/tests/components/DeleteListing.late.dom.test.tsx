import { toast } from "@shared/toast";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import OrgView from "../../src/components/OrgView";
import type { OrgAvailability } from "../../src/lib/org-availability";
import type { OrgBilling } from "../../src/lib/org-billing";
import { ORGS } from "../test-support/dashboard";
import { holdNext, resetHeld } from "../test-support/held-listing-api";
import { api, photo, resetApi, sentTo, stored } from "../test-support/listing-api";

vi.mock("@shared/rp-auth/solid", async () => {
  const { heldListingFetch: authFetch } = await import("../test-support/held-listing-api");
  return { useAuth: () => ({ authFetch }) };
});
vi.mock("@shared/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const refresh = vi.fn();
const availability = { read: () => undefined, refresh } as unknown as OrgAvailability;
const billing = { read: () => undefined } as unknown as OrgBilling;

beforeEach(() => {
  resetApi();
  resetHeld();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const open = () =>
  render(() => (
    <OrgView
      org={ORGS[0]!}
      pane="listing"
      billing={billing}
      availability={availability}
      onPane={() => {}}
      onBack={() => {}}
    />
  ));
const button = (name: string) => screen.findByRole("button", { name });
const nameField = () => screen.findByRole("textbox", { name: /^Name/ });
const remove = async () => {
  fireEvent.click(await button("Delete listing"));
  await screen.findByRole("heading", { name: "Delete this listing?" });
  const go = await button("Delete listing");
  go.focus();
  fireEvent.click(go);
};

describe("a listing deleted here", () => {
  it("stays gone when a save sent before the delete is answered after it", async () => {
    api.listing = stored();
    open();
    await nameField();
    const answer = holdNext("PUT /listing");
    fireEvent.click(await button("Save listing"));
    await waitFor(() => expect(sentTo("PUT /listing")).toHaveLength(1));
    await remove();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Listing deleted"));

    await answer();
    fireEvent.input(await nameField(), { target: { value: "Rosewood Garden" } });
    fireEvent.click(screen.getByLabelText("Venue"));
    fireEvent.click(await button("Save listing"));
    await screen.findByLabelText("Add photos");

    expect(sentTo("PUT /listing").at(-1)).toMatchObject({
      name: "Rosewood Garden",
      listingId: null,
    });
    expect(vi.mocked(toast.success).mock.calls).toEqual([["Listing deleted"], ["Listing saved"]]);
  });

  it("has its calendar read again", async () => {
    api.listing = stored();
    open();
    await remove();
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  });
});

describe("a listing a colleague deleted first", () => {
  const GONE =
    "Someone at your organisation had already deleted this listing. Reload the page to see whether there is a new one.";

  it("says so on a delete, with focus on the organisation's name and what was typed kept", async () => {
    api.listing = stored();
    open();
    const name = await nameField();
    fireEvent.input(name, { target: { value: "Rosewood Barn and Garden" } });
    api.listing = null;
    await remove();

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(GONE));
    expect(screen.getByRole("heading", { name: ORGS[0]!.name })).toHaveFocus();
    expect(name).toHaveValue("Rosewood Barn and Garden");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("has its calendar read again when a photo finds it gone", async () => {
    api.listing = stored({ photos: [photo("a"), photo("b")] });
    open();
    await button("Remove photo 1");
    api.listing = null;
    fireEvent.click(await button("Remove photo 1"));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  });
});

describe("a first save", () => {
  it("says so when a colleague made the listing first, and keeps what was typed", async () => {
    open();
    const name = await nameField();
    fireEvent.input(name, { target: { value: "Rosewood Barn" } });
    fireEvent.click(screen.getByLabelText("Venue"));
    api.listing = stored({ name: "Rosewood" });
    fireEvent.click(await button("Save listing"));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Someone at your organisation has already made this listing. Reload the page to see it before you save.",
      ),
    );
    expect(name).toHaveValue("Rosewood Barn");
    expect(toast.success).not.toHaveBeenCalled();
  });
});

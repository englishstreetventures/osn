import { AuthProvider } from "@shared/rp-auth/solid";
import type { JSX } from "@solidjs/web";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

import ListingEditor from "../../src/components/ListingEditor";
import * as store from "../../src/lib/vendor-store";

vi.mock("@shared/rp-auth/solid", () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  AuthProvider: (props: { children: JSX.Element | any }) => props.children,
  useAuth: () => ({ authFetch: vi.fn() }),
}));

vi.mock("@shared/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
  Toaster: () => null,
}));

const listing = (over = {}) => ({
  id: "l1",
  ownerOrgId: "o1",
  name: "Acme Venues",
  description: "Nice",
  email: null,
  phone: null,
  website: null,
  instagram: null,
  locationText: "Sydney",
  priceBand: "$$",
  priceMinMinor: null,
  priceMaxMinor: null,
  listed: "live",
  categories: ["venue"],
  createdAt: 0,
  updatedAt: 0,
  ...over,
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const renderEditor = () =>
  render(() => (
    <AuthProvider config={{ apiBase: "http://localhost:8787" }}>
      <ListingEditor orgId="o1" orgName="Acme" />
    </AuthProvider>
  ));

describe("ListingEditor", () => {
  it("shows a held claim as awaiting confirmation, with no form", async () => {
    vi.spyOn(store, "fetchListing").mockResolvedValue(
      listing({ ownerOrgId: null, listed: "draft", awaitingConfirmation: true }),
    );
    renderEditor();
    await waitFor(() => expect(screen.getByText("awaiting confirmation")).toBeInTheDocument());
    expect(screen.getByText(/We check every claim by hand/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save listing" })).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue("Acme Venues")).not.toBeInTheDocument();
  });

  it("shows a listing it could not load as an error, with no form to save blanks from", async () => {
    vi.spyOn(store, "fetchListing").mockRejectedValue(new Error("network"));
    renderEditor();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not load your listing. Please refresh.");
    expect(screen.queryByLabelText(/^name/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /save listing/i })).not.toBeInTheDocument();
    expect(screen.queryByText("Loading listing…")).not.toBeInTheDocument();
  });

  it("shows only that it is loading until the listing comes, then fills the form from it", async () => {
    let answer: (value: ReturnType<typeof listing>) => void = () => {};
    vi.spyOn(store, "fetchListing").mockReturnValue(
      new Promise((resolve) => (answer = resolve)) as ReturnType<typeof store.fetchListing>,
    );
    renderEditor();

    expect(await screen.findByText("Loading listing…")).toBeInTheDocument();
    expect(screen.queryByLabelText(/^name/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /save listing/i })).not.toBeInTheDocument();

    answer(listing());
    await waitFor(() => expect(screen.getByLabelText(/^name/i)).toHaveValue("Acme Venues"));
    expect(screen.queryByText("Loading listing…")).not.toBeInTheDocument();
  });

  it("loads the existing listing into the form", async () => {
    vi.spyOn(store, "fetchListing").mockResolvedValue(listing());
    renderEditor();
    await waitFor(() => expect(screen.getByDisplayValue("Acme Venues")).toBeInTheDocument());
    expect((screen.getByLabelText("Venue") as HTMLInputElement).checked).toBe(true);
  });

  it("saves edits via putListing", async () => {
    vi.spyOn(store, "fetchListing").mockResolvedValue(listing());
    const put = vi.spyOn(store, "putListing").mockResolvedValue(listing({ name: "Acme Weddings" }));
    renderEditor();
    await waitFor(() => expect(screen.getByDisplayValue("Acme Venues")).toBeInTheDocument());
    fireEvent.input(screen.getByLabelText(/^name/i), { target: { value: "Acme Weddings" } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith(
        expect.anything(),
        "o1",
        expect.objectContaining({ name: "Acme Weddings", categories: ["venue"] }),
      ),
    );
  });

  it("renders an empty form when the org has no listing yet", async () => {
    vi.spyOn(store, "fetchListing").mockResolvedValue(null);
    renderEditor();
    await waitFor(() => expect(screen.getByLabelText(/^name/i)).toHaveValue(""));
  });

  it("money round-trip: loads major units from minor, saves back to minor, blank → null", async () => {
    vi.spyOn(store, "fetchListing").mockResolvedValue(
      listing({ priceMinMinor: 125000, priceMaxMinor: 500000 }),
    );
    const put = vi
      .spyOn(store, "putListing")
      .mockResolvedValue(listing({ priceMinMinor: 150000, priceMaxMinor: 500000 }));
    renderEditor();

    const minInput = await waitFor(() => screen.getByLabelText(/price min/i) as HTMLInputElement);
    expect(minInput.value).toBe("1250");
    expect((screen.getByLabelText(/price max/i) as HTMLInputElement).value).toBe("5000");

    fireEvent.input(minInput, { target: { value: "1500" } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith(
        expect.anything(),
        "o1",
        expect.objectContaining({ priceMinMinor: 150000 }),
      ),
    );

    put.mockClear();
    put.mockResolvedValue(listing({ priceMinMinor: null, priceMaxMinor: 500000 }));

    fireEvent.input(minInput, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith(
        expect.anything(),
        "o1",
        expect.objectContaining({ priceMinMinor: null }),
      ),
    );
  });

  it("keeps a rejected save on the surface, not only in a toast", async () => {
    vi.spyOn(store, "fetchListing").mockResolvedValue(listing());
    vi.spyOn(store, "putListing").mockRejectedValue(new Error("not_org_member"));
    renderEditor();

    await waitFor(() => expect(screen.getByLabelText(/^name/i)).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /save listing/i }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/don't have access to that organisation/i);
  });

  it("clears the previous rejection when the next save succeeds", async () => {
    vi.spyOn(store, "fetchListing").mockResolvedValue(listing());
    const put = vi.spyOn(store, "putListing").mockRejectedValue(new Error("not_org_member"));
    renderEditor();

    await waitFor(() => expect(screen.getByLabelText(/^name/i)).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /save listing/i }));
    await screen.findByRole("alert");

    put.mockResolvedValue(listing());
    fireEvent.click(screen.getByRole("button", { name: /save listing/i }));

    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });
});

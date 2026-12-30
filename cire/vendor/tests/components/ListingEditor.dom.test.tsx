import { AuthProvider } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import type { JSX } from "@solidjs/web";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

import ListingEditor from "../../src/components/ListingEditor";
import { OSN_ACCOUNT_URL } from "../../src/lib/osn";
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

const editable = (over = {}) => ({ listing: listing(over), canEdit: true });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const renderEditor = () =>
  render(() => (
    <AuthProvider config={{ apiBase: "http://localhost:8787" }}>
      <ListingEditor orgId="o1" orgName="Acme" orgHandle="acme" />
    </AuthProvider>
  ));

describe("ListingEditor", () => {
  it("shows a held claim as awaiting confirmation, with no form", async () => {
    vi.spyOn(store, "fetchListing").mockResolvedValue(
      editable({ ownerOrgId: null, listed: "draft", awaitingConfirmation: true }),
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
    expect(alert).toHaveTextContent("Could not load your listing. Reload the page.");
    expect(screen.queryByRole("textbox", { name: /^name/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /save listing/i })).not.toBeInTheDocument();
    expect(screen.queryByText("Loading listing…")).not.toBeInTheDocument();
  });

  it("shows only that it is loading until the listing comes, then fills the form from it", async () => {
    let answer: (value: ReturnType<typeof editable>) => void = () => {};
    vi.spyOn(store, "fetchListing").mockReturnValue(
      new Promise((resolve) => (answer = resolve)) as ReturnType<typeof store.fetchListing>,
    );
    renderEditor();

    expect(await screen.findByText("Loading listing…")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /^name/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /save listing/i })).not.toBeInTheDocument();

    answer(editable());
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: /^name/i })).toHaveValue("Acme Venues"),
    );
    expect(screen.queryByText("Loading listing…")).not.toBeInTheDocument();
  });

  it("loads the existing listing into the form", async () => {
    vi.spyOn(store, "fetchListing").mockResolvedValue(editable());
    renderEditor();
    await waitFor(() => expect(screen.getByDisplayValue("Acme Venues")).toBeInTheDocument());
    expect((screen.getByLabelText("Venue") as HTMLInputElement).checked).toBe(true);
  });

  it("saves edits via putListing", async () => {
    vi.spyOn(store, "fetchListing").mockResolvedValue(editable());
    const put = vi.spyOn(store, "putListing").mockResolvedValue(listing({ name: "Acme Weddings" }));
    renderEditor();
    await waitFor(() => expect(screen.getByDisplayValue("Acme Venues")).toBeInTheDocument());
    fireEvent.input(screen.getByRole("textbox", { name: /^name/i }), {
      target: { value: "Acme Weddings" },
    });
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
    vi.spyOn(store, "fetchListing").mockResolvedValue({ listing: null, canEdit: true });
    renderEditor();
    await waitFor(() => expect(screen.getByRole("textbox", { name: /^name/i })).toHaveValue(""));
  });

  it("money round-trip: loads major units from minor, saves back to minor, blank → null", async () => {
    vi.spyOn(store, "fetchListing").mockResolvedValue(
      editable({ priceMinMinor: 125000, priceMaxMinor: 500000 }),
    );
    const put = vi
      .spyOn(store, "putListing")
      .mockResolvedValue(listing({ priceMinMinor: 150000, priceMaxMinor: 500000 }));
    renderEditor();

    const minInput = await waitFor(
      () => screen.getByRole("spinbutton", { name: /price min/i }) as HTMLInputElement,
    );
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

  it("says why a save was refused once, on the form", async () => {
    vi.spyOn(store, "fetchListing").mockResolvedValue(editable());
    vi.spyOn(store, "putListing").mockRejectedValue(new Error("not_org_member"));
    renderEditor();

    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: /^name/i })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /save listing/i }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/don't have access to that organisation/i);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("clears the previous rejection when the next save succeeds", async () => {
    vi.spyOn(store, "fetchListing").mockResolvedValue(editable());
    const put = vi.spyOn(store, "putListing").mockRejectedValue(new Error("not_org_member"));
    renderEditor();

    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: /^name/i })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /save listing/i }));
    await screen.findByRole("alert");

    put.mockResolvedValue(listing());
    fireEvent.click(screen.getByRole("button", { name: /save listing/i }));

    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });

  describe("what a save sends", () => {
    const FULL = {
      name: "Acme Venues",
      categories: ["venue", "catering"],
      description: "Nice",
      email: "hello@acme.test",
      phone: "0400 000 000",
      website: "https://acme.test",
      instagram: "@acme",
      locationText: "Sydney",
      priceBand: "$$",
      priceMinMinor: 125_050,
      priceMaxMinor: 500_000,
    };
    const BLANK = {
      description: null,
      email: null,
      phone: null,
      website: null,
      instagram: null,
      locationText: null,
      priceBand: null,
      priceMinMinor: null,
      priceMaxMinor: null,
    };

    async function openForm(read: { listing: ReturnType<typeof listing> | null }) {
      vi.spyOn(store, "fetchListing").mockResolvedValue({ ...read, canEdit: true });
      const put = vi.spyOn(store, "putListing").mockResolvedValue(listing());
      renderEditor();
      const name = await waitFor(() => screen.getByRole("textbox", { name: /^name/i }));
      return { put, name };
    }
    const save = () => fireEvent.click(screen.getByRole("button", { name: /save listing/i }));
    const sent = async (put: { mock: { calls: unknown[][] } }) => {
      await waitFor(() => expect(put.mock.calls).toHaveLength(1));
      return put.mock.calls[0]![2];
    };

    it("sends every field back as it was read when nothing was changed", async () => {
      const { put } = await openForm({ listing: listing(FULL) });
      save();
      expect(await sent(put)).toEqual({ ...FULL, listingId: "l1" });
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Listing saved"));
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("sends nothing for the fields a listing has empty", async () => {
      const { put } = await openForm({ listing: listing(BLANK) });
      save();
      expect(await sent(put)).toEqual({
        ...BLANK,
        name: "Acme Venues",
        categories: ["venue"],
        listingId: "l1",
      });
    });

    it("sends only what a first listing was given, with the spaces round it gone", async () => {
      const { put, name } = await openForm({ listing: null });
      fireEvent.input(name, { target: { value: "  Acme  " } });
      for (const label of ["Description", "Email", "Phone", "Website", "Instagram", "Location"]) {
        fireEvent.input(screen.getByRole("textbox", { name: new RegExp(`^${label}`) }), {
          target: { value: "   " },
        });
      }
      fireEvent.click(screen.getByLabelText("Catering"));
      save();
      expect(await sent(put)).toEqual({
        ...BLANK,
        name: "Acme",
        categories: ["catering"],
        listingId: null,
      });
    });

    it("keeps the other categories when one is ticked or unticked", async () => {
      const { put } = await openForm({ listing: listing({ categories: ["venue", "catering"] }) });
      fireEvent.click(screen.getByLabelText("Venue"));
      save();
      expect(await sent(put)).toMatchObject({ categories: ["catering"] });
    });

    it("cannot be saved with a blank name or no category, by the button or by Enter", async () => {
      const { put, name } = await openForm({ listing: null });
      const button = screen.getByRole("button", { name: /save listing/i });
      const pressEnter = () => fireEvent.submit(name.closest("form")!);
      fireEvent.click(screen.getByLabelText("Venue"));
      await waitFor(() => expect(button).toBeDisabled());
      pressEnter();
      fireEvent.input(name, { target: { value: "Acme" } });
      await waitFor(() => expect(button).toBeEnabled());
      fireEvent.click(screen.getByLabelText("Venue"));
      await waitFor(() => expect(button).toBeDisabled());
      expect(pressEnter()).toBe(false);
      expect(put).not.toHaveBeenCalled();
    });

    it("sends one save however often it is pressed while that one is on its way", async () => {
      const { put, name } = await openForm({ listing: listing() });
      put.mockReturnValue(new Promise(() => {}));
      save();
      await waitFor(() =>
        expect(name.closest("form")!.querySelector("[type=submit]")).toBeDisabled(),
      );
      fireEvent.submit(name.closest("form")!);
      expect(put).toHaveBeenCalledTimes(1);
    });
  });

  describe("for a member who is not an admin", () => {
    const readBy = (over = {}) =>
      vi.spyOn(store, "fetchListing").mockResolvedValue({ listing: listing(over), canEdit: false });
    const rows = () =>
      Object.fromEntries(
        screen
          .getAllByRole("term")
          .map((term) => [term.textContent, term.nextElementSibling?.textContent]),
      );

    it("shows the listing's details without the form, and nothing for the ones left out", async () => {
      readBy({
        email: "hello@acme.test",
        categories: ["venue", "catering"],
        priceMinMinor: 125_050,
        priceMaxMinor: 500_000,
      });
      renderEditor();
      expect(await screen.findByText("Acme Venues")).toBeInTheDocument();
      expect(rows()).toEqual({
        Name: "Acme Venues",
        Categories: "Venue, Catering",
        Description: "Nice",
        Email: "hello@acme.test",
        Location: "Sydney",
        "Price band": "$$",
        "Price min ($)": "1250.50",
        "Price max ($)": "5000.00",
      });
      expect(screen.getByText("live")).toBeInTheDocument();
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
      expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /save/i })).not.toBeInTheDocument();
    });

    it("says who edits it, with a link to the organisation in musubi", async () => {
      readBy();
      renderEditor();
      const link = await screen.findByRole("link", { name: /^An admin of this organisation/ });
      expect(link).toHaveAttribute("href", `${OSN_ACCOUNT_URL}/organisations/acme`);
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
      expect(link).toHaveAccessibleName(/opens in a new tab/);
      expect(link.closest("div")).toHaveTextContent(
        /edits the listing\. You can still answer enquiries\.$/,
      );
    });

    it("offers no form to make a first listing", async () => {
      vi.spyOn(store, "fetchListing").mockResolvedValue({ listing: null, canEdit: false });
      renderEditor();
      expect(await screen.findByText("There is no listing yet")).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: /^An admin of this organisation/ }),
      ).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /save/i })).not.toBeInTheDocument();
      expect(screen.queryByRole("term")).not.toBeInTheDocument();
    });

    it("keeps what was typed when the save is refused because they are no longer an admin", async () => {
      vi.spyOn(store, "fetchListing").mockResolvedValue(editable());
      vi.spyOn(store, "putListing").mockRejectedValue(new Error("forbidden"));
      renderEditor();
      const name = await screen.findByRole("textbox", { name: /^name/i });
      fireEvent.input(name, { target: { value: "Acme Weddings" } });
      fireEvent.click(screen.getByRole("button", { name: /save listing/i }));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Your changes weren't saved. Only an admin of this organisation can edit the listing.",
      );
      expect(toast.error).not.toHaveBeenCalled();
      expect(name).toHaveValue("Acme Weddings");
    });
  });
});

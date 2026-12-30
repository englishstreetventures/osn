import { toast } from "@shared/toast";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ListingEditor from "../../src/components/ListingEditor";
import { aPackage, api, resetApi, sentTo, stored } from "../test-support/listing-api";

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
const type = (field: HTMLElement, value: string) => fireEvent.input(field, { target: { value } });
const choose = (field: HTMLElement, value: string) =>
  fireEvent.change(field, { target: { value } });
const field = (name: string | RegExp) => screen.findByRole("textbox", { name });
const save = async () =>
  fireEvent.click(await screen.findByRole("button", { name: "Save listing" }));
const saves = (count: number) => waitFor(() => expect(sentTo("PUT /listing")).toHaveLength(count));

describe("a listing's packages, for an admin", () => {
  it("leaves the packages alone when the API's answers carry none, and keeps what was typed", async () => {
    api.listing = stored({ packages: [aPackage()] });
    api.older = true;
    open();

    await save();
    await saves(1);
    expect(sentTo("PUT /listing")[0]).not.toHaveProperty("packages");

    api.listing = null;
    cleanup();
    open();
    type(await field(/^Name/), "Rosewood Barn");
    fireEvent.click(screen.getByLabelText("Venue"));
    fireEvent.click(await screen.findByRole("button", { name: "Add package" }));
    type(await field(/^Package name/), "Garden ceremony");
    await save();
    await saves(2);
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(2));
    expect(await field(/^Package name/)).toHaveValue("Garden ceremony");
    await save();
    await saves(3);
    for (const body of sentTo("PUT /listing").slice(1)) {
      expect(body).toMatchObject({
        packages: [{ name: "Garden ceremony", description: null, price: null }],
      });
    }
  });

  const priced = (currency: string) =>
    stored({ packages: [aPackage({ price: { amountMinor: 900, currency, kind: "from" } })] });

  it.each([
    ["1200.50", "AUD", 120_050],
    ["1200", "JPY", 1200],
  ] as const)(
    "reads “%s” in %s as %i of its smallest unit",
    async (typed, currency, amountMinor) => {
      api.listing = priced(currency);
      open();

      type(await field("Amount"), typed);
      await save();
      await saves(1);

      expect(sentTo("PUT /listing")[0]).toMatchObject({
        packages: [{ price: { amountMinor, currency, kind: "from" } }],
      });
    },
  );

  it.each([
    ["1,200.50", "AUD", "Write the amount like 1200.50, with no commas or symbols."],
    ["1,200", "JPY", "Write the amount like 1200, with no commas or symbols."],
    ["", "AUD", "Write an amount, or choose “No price”."],
  ] as const)(
    "refuses “%s” in %s beside the field, and sends nothing",
    async (typed, currency, words) => {
      api.listing = priced(currency);
      open();

      const amount = await field("Amount");
      type(amount, typed);
      await save();

      await waitFor(() =>
        expect(amount).toHaveAccessibleDescription(expect.stringContaining(words)),
      );
      expect(amount).toBeInvalid();
      expect(amount).toHaveFocus();
      expect(sentTo("PUT /listing")).toEqual([]);
    },
  );

  it("sends each package at its kind of price, or at none", async () => {
    api.listing = stored({ packages: [aPackage()] });
    open();

    choose(await screen.findByRole("combobox", { name: "Price" }), "per_person");
    type(await field("Amount"), "95");
    choose(screen.getByRole("combobox", { name: "Prices in" }), "NZD");
    await save();
    await saves(1);

    choose(screen.getByRole("combobox", { name: "Price" }), "");
    await save();
    await saves(2);

    expect(sentTo("PUT /listing")).toMatchObject([
      { packages: [{ price: { amountMinor: 9500, currency: "NZD", kind: "per_person" } }] },
      { packages: [{ price: null }] },
    ]);
  });
});

describe("a save after a colleague has deleted the listing", () => {
  const fill = async () => {
    type(await field(/^Name/), "Rosewood Barn");
    fireEvent.click(screen.getByLabelText("Venue"));
    await save();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Listing saved"));
    vi.mocked(toast.success).mockClear();
  };

  it.each([
    ["was there already", async () => {}],
    ["the form itself made", fill],
  ] as const)(
    "keeps what was typed, says so, and makes a new listing on the next save, for one that %s",
    async (which, make) => {
      if (which === "was there already") api.listing = stored();
      open();
      const name = await field(/^Name/);
      await make();
      const old = api.listing!.id;
      api.listing = null;
      type(name, "Rosewood Barn and Garden");
      await save();

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Someone at your organisation deleted this listing, so nothing was saved. Save again to make a new one.",
      );
      expect(name).toHaveValue("Rosewood Barn and Garden");
      expect(toast.success).not.toHaveBeenCalled();
      expect(sentTo("PUT /listing").at(-1)).toMatchObject({ listingId: old });

      await save();
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Listing saved"));
      expect(sentTo("PUT /listing").at(-1)).toMatchObject({
        name: "Rosewood Barn and Garden",
        listingId: null,
      });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    },
  );
});

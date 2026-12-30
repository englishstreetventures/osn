import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ListingEditor from "../../src/components/ListingEditor";
import { browserThatGives, realBrowser } from "../test-support/browser-decimals";
import { aPackage, api, resetApi, sentTo, stored } from "../test-support/listing-api";

vi.mock("@shared/rp-auth/solid", async () => {
  const { listingFetch: authFetch } = await import("../test-support/listing-api");
  return { useAuth: () => ({ authFetch }) };
});
vi.mock("@shared/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

beforeEach(resetApi);
afterEach(() => {
  cleanup();
  realBrowser();
});

const open = () =>
  render(() => <ListingEditor orgId="o1" orgName="Rosewood" orgHandle="rosewood" />);
const type = (field: HTMLElement, value: string) => fireEvent.input(field, { target: { value } });
const amounts = () => screen.findAllByRole("textbox", { name: "Amount" });
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save listing" }));
const saves = (count: number) => waitFor(() => expect(sentTo("PUT /listing")).toHaveLength(count));
const priced = (amountMinor: number, currency: string, name = "Barn day hire") =>
  aPackage({ name, price: { amountMinor, currency, kind: "from" } });

describe("a package's price", () => {
  it.each([0, 2])(
    "is read, stored and shown by ISO 4217's decimals in a browser that gives %i",
    async (gives) => {
      browserThatGives(gives);
      api.listing = stored({ packages: [priced(90_000, "HUF")] });
      open();

      const [amount] = await amounts();
      expect(amount).toHaveValue("900");
      type(amount!, "1200");
      expect(amount).toHaveAccessibleDescription(/^Couples see “From HUF\s1,200\.00”$/);
      save();
      await saves(1);

      expect(sentTo("PUT /listing")[0]).toMatchObject({
        packages: [{ price: { amountMinor: 120_000, currency: "HUF" } }],
      });
    },
  );

  it.each([
    ["4.500", "EUR", "Amounts in EUR have up to 2 decimals, like 1200.50."],
    ["12.000", "EUR", "Amounts in EUR have up to 2 decimals, like 1200.50."],
    ["1.2345", "KWD", "Amounts in KWD have up to 3 decimals, like 1200.500."],
    ["1200.50", "JPY", "Amounts in JPY have no decimals."],
    ["1.200", "JPY", "Amounts in JPY have no decimals."],
    ["1e3", "AUD", "Write the amount like 1200.50, with no commas or symbols."],
    ["0x10", "AUD", "Write the amount like 1200.50, with no commas or symbols."],
    ["-5", "AUD", "Write the amount like 1200.50, with no commas or symbols."],
    ["90000000001", "AUD", "That amount is too high."],
  ])(
    "of “%s” in %s is refused with its reason, and nothing is sent",
    async (typed, currency, words) => {
      api.listing = stored({ packages: [priced(900, currency)] });
      open();

      const [amount] = await amounts();
      type(amount!, typed);
      save();

      await waitFor(() => expect(amount).toBeInvalid());
      expect(amount).toHaveAccessibleDescription(words);
      expect(sentTo("PUT /listing")).toEqual([]);
    },
  );

  it.each([
    [" 12.5 ", "AUD", 1250],
    [".5", "AUD", 50],
    ["1200.", "JPY", 1200],
    ["1.500", "KWD", 1500],
    ["90000000000", "AUD", 9_000_000_000_000],
  ])("of “%s” in %s is saved as %i of its smallest unit", async (typed, currency, amountMinor) => {
    api.listing = stored({ packages: [priced(900, currency)] });
    open();

    const [amount] = await amounts();
    type(amount!, typed);
    save();
    await saves(1);

    expect(sentTo("PUT /listing")[0]).toMatchObject({ packages: [{ price: { amountMinor } }] });
  });

  it("in another currency than the listing's first is asked for again, never carried over", async () => {
    api.listing = stored({
      packages: [priced(48_000, "AUD"), priced(1500, "KWD", "Garden ceremony")],
    });
    open();

    const [first, second] = await amounts();
    expect(first).toHaveValue("480");
    expect(second).toHaveValue("");
    expect(second).toBeEnabled();
    save();

    await waitFor(() =>
      expect(second).toHaveAccessibleDescription("Write an amount, or choose “No price”."),
    );
    expect(second).toHaveFocus();
    expect(sentTo("PUT /listing")).toEqual([]);

    type(second!, "7");
    save();
    await saves(1);
    expect(sentTo("PUT /listing")[0]).toMatchObject({
      packages: [
        { price: { amountMinor: 48_000, currency: "AUD" } },
        { price: { amountMinor: 700, currency: "AUD" } },
      ],
    });
  });
});

describe("a package added after a save was refused", () => {
  it("is not called wrong before the next save", async () => {
    api.listing = stored({ packages: [aPackage({ name: "" })] });
    open();
    await screen.findByRole("textbox", { name: /^Package name/ });
    save();
    await waitFor(() => expect(screen.getAllByText("Give this package a name.")).toHaveLength(1));

    fireEvent.click(screen.getByRole("button", { name: "Add package" }));
    const names = screen.getAllByRole("textbox", { name: /^Package name/ });
    expect(names).toHaveLength(2);
    expect(names[0]).toBeInvalid();
    expect(names[1]).not.toBeInvalid();

    save();
    await waitFor(() => expect(names[1]).toBeInvalid());
  });
});

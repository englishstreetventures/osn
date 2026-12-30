import "@testing-library/jest-dom/vitest";
import { isDeepStrictEqual } from "node:util";

import type { PackagePrice } from "@cire/places";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ListingEditor from "../../src/components/ListingEditor";
import { createPackageDrafts, type PackageDrafts } from "../../src/components/ListingPackages";
import { browserThatGives, realBrowser } from "../test-support/browser-decimals";
import { aPackage, api, resetApi, sentTo, stored } from "../test-support/listing-api";
import { drawnAmount } from "./package-price-amounts";
import {
  type Currency,
  DECIMALS,
  LIMIT,
  modelRead,
  modelShown,
  modelUntouched,
} from "./package-price-model";
import { seeded } from "./seeded";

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

type Prices = (PackagePrice | null)[];

const CURRENCIES = Object.keys(DECIMALS) as Currency[];
const price = (amountMinor: number, currency: Currency, kind: PackagePrice["kind"] = "from") => ({
  amountMinor,
  currency,
  kind,
});
const packages = (prices: Prices) =>
  prices.map((one, at) => ({ name: `Package ${at + 1}`, description: null, price: one }));

function opened(prices: Prices): PackageDrafts {
  const made: PackageDrafts[] = [];
  render(() => {
    made.push(createPackageDrafts(packages(prices)));
    return null;
  });
  return made[0]!;
}
const sent = (drafts: PackageDrafts) => drafts.read()?.map((one) => one.price) ?? null;

const NAMED: [string, Prices][] = [
  [
    "the least and the most, in two decimals",
    [price(0, "AUD"), price(1, "AUD"), price(LIMIT - 1, "AUD"), price(LIMIT, "AUD")],
  ],
  ["in none", [price(0, "JPY"), price(120_050, "JPY"), price(LIMIT, "JPY")]],
  ["in three", [price(1, "KWD"), price(1005, "KWD"), price(LIMIT - 1, "KWD")]],
  ["in a currency some browsers give no decimals", [price(120_050, "HUF"), price(90_000, "HUF")]],
  ["in a currency on no list", [price(29, "ZZZ"), price(120_050, "ZZZ")]],
  [
    "of each kind, and none",
    [null, price(9500, "AUD", "per_person"), null, price(9500, "AUD", "fixed"), price(9500, "AUD")],
  ],
  ["none at all", [null, null]],
  ["no package", []],
];

const MIXED: [string, Prices][] = [
  ["the same decimals", [price(48_000, "AUD"), price(48_000, "NZD")]],
  ["fewer decimals", [price(120_050, "AUD"), price(1200, "JPY")]],
  ["more decimals", [null, price(1200, "JPY"), price(1500, "KWD"), price(7, "JPY")]],
];

describe("a form opened on saved packages and left untouched", () => {
  it.each(NAMED)("sends the prices that were saved: %s", (_, prices) => {
    expect(sent(opened(prices))).toEqual(prices);
    expect(modelUntouched(prices)).toEqual(prices);
  });

  it.each(MIXED)("is not saved while a price is in another currency, with %s", (_, prices) => {
    const drafts = opened(prices);
    const first = prices.find((one) => one !== null)!.currency;
    expect(drafts.rows().map((row) => row.amount())).toEqual(
      prices.map((one) =>
        one?.currency === first ? modelShown(one.amountMinor, first as Currency) : "",
      ),
    );
    expect(sent(drafts)).toBeNull();
    expect(modelUntouched(prices)).toBeNull();
  });

  it("does what the model does on listings drawn from a fixed seed, and never sends another price", () => {
    browserThatGives(0);
    const { int, pick, chance } = seeded(8211);
    const listings: Prices[] = Array.from({ length: 1500 }, () => {
      const own = pick(CURRENCIES);
      return Array.from({ length: int(7) }, () =>
        chance(0.2)
          ? null
          : price(
              drawnAmount(int),
              chance(0.1) ? pick(CURRENCIES) : own,
              pick(["from", "per_person", "fixed"]),
            ),
      );
    });
    const saves = listings.map((prices) => {
      const kept = sent(opened(prices));
      cleanup();
      return { prices, kept };
    });
    const parted = saves.filter(
      ({ prices, kept }) => !isDeepStrictEqual(kept, modelUntouched(prices)),
    );
    expect(parted.slice(0, 3)).toEqual([]);
    const taken = saves.filter(({ kept }) => kept !== null);
    expect(
      taken.filter(({ prices, kept }) => !isDeepStrictEqual(kept, prices)).slice(0, 3),
    ).toEqual([]);
    expect(taken.length).toBeGreaterThan(500);
    expect(saves.length - taken.length).toBeGreaterThan(200);
  });

  it.each([0, 2])(
    "saves over the wire what it was given, in a browser that gives every currency %i decimals",
    async (gives) => {
      browserThatGives(gives);
      const prices = [0, 1, 1005, 899_999_999_999, LIMIT - 1, LIMIT].map((minor) =>
        price(minor, "KWD"),
      );
      api.listing = stored({ packages: packages(prices).map((one) => aPackage(one)) });
      render(() => <ListingEditor orgId="o1" orgName="Rosewood" orgHandle="rosewood" />);
      await screen.findAllByRole("textbox", { name: "Amount" });
      fireEvent.input(screen.getAllByRole("textbox", { name: "What's included" })[0]!, {
        target: { value: "Chairs" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save listing" }));
      await waitFor(() => expect(sentTo("PUT /listing")).toHaveLength(1));
      const [first, ...others] = packages(prices);
      expect(sentTo("PUT /listing")[0]).toMatchObject({
        packages: [{ ...first, description: "Chairs" }, ...others],
      });
    },
  );
});

describe("another currency picked with the amount left as it was", () => {
  it.each([
    ["AUD", 120_000, "JPY", 1200],
    ["AUD", 120_050, "KWD", 1_200_500],
    ["JPY", 1200, "AUD", 120_000],
    ["AUD", 120_050, "JPY", null],
    ["JPY", LIMIT, "KWD", null],
  ] as const)(
    "keeps the number shown or is refused: %s %i to %s is %s",
    (from, minor, to, moved) => {
      const drafts = opened([price(minor, from)]);
      drafts.setCurrency(to);
      flush();
      expect(sent(drafts)).toEqual(moved === null ? null : [price(moved, to)]);
      const read = modelRead(modelShown(minor, from), to);
      expect(typeof read === "number" ? read : null).toBe(moved);
    },
  );
});

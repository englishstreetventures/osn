import "@testing-library/jest-dom/vitest";
import type { PackagePrice } from "@cire/places";
import { toast } from "@shared/toast";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import ListingEditor from "../../src/components/ListingEditor";
import { dropNext, loseNext, refuseNext, resetHeld } from "../test-support/held-listing-api";
import { aPackage, api, resetApi, stored } from "../test-support/listing-api";
import { type FormPrices, modelSends, modelShown, modelStep } from "./package-price-model";
import { seeded } from "./seeded";

const { puts } = vi.hoisted(() => ({ puts: [] as { packages?: unknown }[] }));
vi.mock("@shared/rp-auth/solid", async () => {
  const { heldListingFetch } = await import("../test-support/held-listing-api");
  const authFetch: typeof heldListingFetch = (input, init) => {
    if (init?.method === "PUT") puts.push(JSON.parse(String(init.body)) as { packages?: unknown });
    return heldListingFetch(input, init);
  };
  return { useAuth: () => ({ authFetch }) };
});
vi.mock("@shared/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

beforeEach(() => {
  resetApi();
  vi.spyOn(navigator, "language", "get").mockReturnValue("en-AU");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  resetHeld();
});

type Prices = (PackagePrice | null)[];
type Ending = "answered" | "stored" | "unstored" | "gone";

const PRICES: Prices = [
  null,
  { amountMinor: 90_000, currency: "AUD", kind: "from" },
  { amountMinor: 190_000, currency: "AUD", kind: "from" },
  { amountMinor: 90_000, currency: "AUD", kind: "per_person" },
];
const NAME = "Hire";
const storedPrices = () => (api.listing?.packages ?? []).map(({ price }) => price);

const each = <T extends HTMLElement>(selector: string) => [
  ...document.querySelectorAll<T>(`[data-package] ${selector}`),
];
const names = () => each<HTMLInputElement>('input[maxlength="100"]');
const kinds = () => each<HTMLSelectElement>("select");
const amounts = () => each<HTMLInputElement>('input[inputmode="decimal"]');
const press = (words: string) => {
  const found = [...document.querySelectorAll("button")].filter(
    (one) => one.textContent === words && !one.disabled,
  );
  expect(found).toHaveLength(1);
  fireEvent.click(found[0]!);
  flush();
};
const written = () =>
  kinds().map((kind, at) => [kind.value, kind.value === "" ? "" : amounts()[at]!.value]);
const asWritten = (prices: FormPrices["shown"]) =>
  prices.map((price) =>
    price === null ? ["", ""] : [price.kind, modelShown(price.amountMinor, "AUD")],
  );

function write(at: number, price: PackagePrice | null) {
  fireEvent.change(kinds()[at]!, { target: { value: price?.kind ?? "" } });
  flush();
  if (price === null) return;
  fireEvent.input(amounts()[at]!, { target: { value: modelShown(price.amountMinor, "AUD") } });
  flush();
}

function add(price: PackagePrice | null) {
  press("Add package");
  fireEvent.input(names().at(-1)!, { target: { value: NAME } });
  write(names().length - 1, price);
}

async function saveIsTold(): Promise<boolean> {
  const before = vi.mocked(toast.success).mock.calls.length;
  press("Save listing");
  await waitFor(() => expect(screen.queryByText("Saving…")).toBeNull());
  return vi.mocked(toast.success).mock.calls.length > before;
}

interface Met {
  stored: readonly unknown[];
  written: string[][];
  carriedPackages: boolean[];
}
interface Moment {
  met: Met;
  due: Met;
}

async function walk({ int, pick, chance }: ReturnType<typeof seeded>, seen: Set<string>) {
  const moments: Moment[] = [];
  const drawn = Array.from({ length: int(3) }, () => pick(PRICES));
  const start = chance(0.6) ? drawn : null;
  api.listing =
    start && stored({ packages: start.map((price) => aPackage({ name: NAME, price })) });
  let form: FormPrices = { shown: start ?? [], known: start ?? [], stored: start ?? [] };
  let hasListing = start !== null;
  render(() => <ListingEditor orgId="o1" orgName="Rosewood" orgHandle="rosewood" />);
  const name = await screen.findByRole("textbox", { name: /^Name/ });
  if (!hasListing) {
    fireEvent.input(name, { target: { value: "Rosewood Barn" } });
    fireEvent.click(screen.getByLabelText("Venue"));
  }

  const saveOnce = async () => {
    const ending = pick<Ending>(["answered", "answered", "stored", "unstored", "gone"]);
    const isGone = ending === "gone" && hasListing;
    const drops = chance(0.5);
    if (isGone) api.listing = null;
    if (ending === "stored") loseNext("PUT /listing", drops ? "drop" : "fault");
    if (ending === "unstored" && drops) dropNext("PUT /listing");
    if (ending === "unstored" && !drops) refuseNext("PUT /listing", 500, "Internal error");
    if (!hasListing && ending !== "answered" && chance(0.5))
      refuseNext("GET /listing", 500, "Internal error");

    const { shown } = form;
    const held = api.listing;
    const sends = modelSends(form);
    puts.length = 0;
    const isSaved = await saveIsTold();
    resetHeld();
    const lost = api.listing === held ? "LostUnstored" : "LostStored";
    const end = isSaved ? "Answered" : isGone ? "Gone" : lost;
    form = modelStep(end, form);
    if (isSaved || isGone) hasListing = isSaved;
    seen.add(end);
    if (!sends) seen.add("left out");
    if (sends && shown.length === 0) seen.add("sent none");
    return {
      sent: puts.map((put) => "packages" in put),
      due: puts.map(() => sends),
      stored: isSaved ? shown : form.stored,
    };
  };

  for (let step = 0; step < 14; step++) {
    const { shown } = form;
    const at = int(Math.max(1, shown.length));
    const how = pick(["add", "remove", "write", "write", "save", "save", "save"] as const);
    let sending = { sent: [] as boolean[], due: [] as boolean[], stored: form.stored };
    if (how === "save") {
      // oxlint-disable-next-line no-await-in-loop -- one form, one step at a time
      sending = await saveOnce();
    } else if (how === "add" && shown.length < 6) {
      const price = pick(PRICES);
      add(price);
      form = modelStep([...shown, price], form);
    } else if (how === "remove" && shown.length > 0) {
      fireEvent.click(each(`button[aria-label="Remove ${NAME}"]`)[at]!);
      flush();
      form = modelStep(shown.toSpliced(at, 1), form);
    } else if (how === "write" && shown.length > 0) {
      const price = pick(PRICES);
      write(at, price);
      form = modelStep(shown.toSpliced(at, 1, price), form);
    }
    moments.push({
      met: { stored: storedPrices(), written: written(), carriedPackages: sending.sent },
      due: {
        stored: [...sending.stored],
        written: asWritten(form.shown),
        carriedPackages: sending.due,
      },
    });
  }
  return moments;
}

it.each([3, 9, 32, 320, 3209, 5, 12, 30])(
  "stores the prices the form shows, after any edits and any saves answered, lost or finding the listing gone: seed %i",
  async (seed) => {
    const draw = seeded(seed);
    const seen = new Set<string>();
    for (let walks = 0; walks < 5; walks++) {
      // oxlint-disable-next-line no-await-in-loop -- one form at a time
      const moments = await walk(draw, seen);
      cleanup();
      expect(moments.map(({ met }) => met)).toEqual(moments.map(({ due }) => due));
    }
    expect([...seen].toSorted()).toEqual([
      "Answered",
      "Gone",
      "LostStored",
      "LostUnstored",
      "left out",
      "sent none",
    ]);
  },
);

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import ListingPackages, {
  createPackageDrafts,
  type PackageDrafts,
} from "../../src/components/ListingPackages";
import { haptic } from "../../src/lib/touch-feedback";
import type { ListingPackage } from "../../src/lib/vendor-store";
import { dragTo } from "../test-support/drag";

vi.mock("../../src/lib/touch-feedback", () => ({ haptic: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

const pack = (over: Partial<ListingPackage> = {}): ListingPackage => ({
  name: "Barn day hire",
  description: null,
  price: null,
  ...over,
});
const at = (amountMinor: number, currency = "AUD"): Partial<ListingPackage> => ({
  price: { amountMinor, currency, kind: "from" },
});

function open(from: readonly ListingPackage[] | undefined): PackageDrafts {
  const made: PackageDrafts[] = [];
  render(() => {
    const drafts = createPackageDrafts(from);
    made.push(drafts);
    return <ListingPackages drafts={drafts} />;
  });
  return made[0]!;
}

const change = (run: () => unknown) => {
  run();
  flush();
};
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const nameFields = () => screen.getAllByRole("textbox", { name: /^Package name/ });
const typed = () => nameFields().map((field) => (field as HTMLInputElement).value);
const amount = () => screen.getByRole("textbox", { name: "Amount" });
const felt = () => vi.mocked(haptic).mock.calls.map(([name]) => name);
const press = (name: string) => change(() => fireEvent.click(button(name)));

describe("the packages a save answers with", () => {
  it("take the place of what was sent, prices and currency too", () => {
    const drafts = open([pack(at(90_000))]);
    const sent = drafts.read() ?? undefined;
    change(() => drafts.take([pack({ name: "Barn", ...at(5000, "NZD") })], sent));
    expect(drafts.currency()).toBe("NZD");
    expect(drafts.read()).toEqual([pack({ name: "Barn", ...at(5000, "NZD") })]);
    expect(typed()).toEqual(["Barn"]);
  });

  it("keep the form's currency when none of them has a price", () => {
    const drafts = open([pack(at(90_000, "NZD"))]);
    change(() => drafts.take([pack()], drafts.read() ?? undefined));
    expect(drafts.currency()).toBe("NZD");
    expect(drafts.read()).toEqual([pack()]);
  });

  it.each<[string, (drafts: PackageDrafts) => void]>([
    ["a name", (drafts) => drafts.rows()[0]!.setName("Garden ceremony")],
    ["a name taken out", (drafts) => drafts.rows()[0]!.setName("")],
    ["what is included", (drafts) => drafts.rows()[0]!.setDescription("Chairs")],
    ["an amount", (drafts) => drafts.rows()[0]!.setAmount("12")],
    ["a kind of price", (drafts) => drafts.rows()[0]!.setKind("fixed")],
    ["a currency", (drafts) => drafts.setCurrency("NZD")],
    ["another package", (drafts) => drafts.add().setName("Dinner")],
  ])("leave the form alone once it has moved on by %s", (_, moveOn) => {
    const drafts = open([pack(at(90_000))]);
    const sent = drafts.read() ?? undefined;
    change(() => moveOn(drafts));
    const before = drafts.rows();
    change(() => drafts.take([pack({ name: "Barn" })], sent));
    expect(drafts.rows()).toBe(before);
  });

  it("leave the rows as they are when they say what was sent", () => {
    const drafts = open([pack(at(90_000))]);
    const before = drafts.rows();
    change(() => drafts.take([pack(at(90_000))], drafts.read() ?? undefined));
    expect(drafts.rows()).toBe(before);
  });

  it("are the first the form knows of, so that a later save sends an empty list", () => {
    const drafts = open(undefined);
    expect(drafts.read()).toBeUndefined();
    change(() => drafts.take(undefined, undefined));
    expect(drafts.read()).toBeUndefined();
    change(() => drafts.take([], undefined));
    expect(drafts.read()).toEqual([]);

    const later = createPackageDrafts(undefined);
    change(() => later.take([pack()], undefined));
    expect(later.read()).toEqual([pack()]);
  });
});

describe("whether the form changed the packages", () => {
  const changed = (drafts: PackageDrafts) => drafts.changed(drafts.read()!);
  const rename = (drafts: PackageDrafts, name: string) =>
    change(() => drafts.rows()[0]!.setName(name));

  it("is no until something in them differs from what it opened with, and no again once put back", () => {
    const drafts = open([pack(at(90_000))]);
    expect(changed(drafts)).toBe(false);
    rename(drafts, "Barn");
    expect(changed(drafts)).toBe(true);
    rename(drafts, " Barn day hire ");
    expect(changed(drafts)).toBe(false);
    change(() => drafts.setCurrency("NZD"));
    expect(changed(drafts)).toBe(true);
  });

  it("is yes for any written before the API has said what it holds", () => {
    const drafts = open(undefined);
    change(() => drafts.add().setName("Dinner"));
    expect(changed(drafts)).toBe(true);
  });

  it("goes by the last save that carried them, though more was typed as it went", () => {
    const drafts = open([pack()]);
    rename(drafts, "Barn");
    const sent = drafts.read()!;
    rename(drafts, "Barn day hire");
    change(() => drafts.take([pack({ name: "Barn" })], sent));
    expect(changed(drafts)).toBe(true);
    rename(drafts, "Barn");
    expect(changed(drafts)).toBe(false);
  });

  it("goes by what the form shows, when a save that carried none answers a colleague's", () => {
    const drafts = open([pack()]);
    const sent = drafts.read()!;
    rename(drafts, "Barn");
    change(() => drafts.take([pack({ name: "Dinner" })], sent));
    expect(typed()).toEqual(["Barn"]);
    rename(drafts, "Barn day hire");
    expect(changed(drafts)).toBe(false);
  });
});

describe("a package's name", () => {
  it.each([
    ["is missing", "  ", "Give this package a name."],
    [
      "has a character that cannot be seen",
      "Barn\u200B hire",
      "This has characters we can't store. Please type it again.",
    ],
  ])("that %s keeps the save back, and says why beside its field", (_, name, words) => {
    const drafts = open([pack(), pack({ name })]);
    expect(screen.queryByText(words)).toBeNull();
    let sent: unknown;
    change(() => {
      sent = drafts.read();
    });
    expect(sent).toBeNull();
    expect(screen.getByText(words)).toBeInTheDocument();
    expect(nameFields()[1]).toHaveAttribute("aria-invalid", "true");
    expect(nameFields()[0]).not.toHaveAttribute("aria-invalid", "true");
    change(() => drafts.rows()[1]!.setName("Barn hire"));
    expect(screen.queryByText(words)).toBeNull();
  });
});

describe("the currency of a first package", () => {
  it.each([
    ["en-NZ", "NZD"],
    ["en-GB", "GBP"],
    ["en", "AUD"],
    ["en-AQ", "AUD"],
    ["not a language", "AUD"],
  ])("follows a browser in “%s”: %s", (language, currency) => {
    vi.spyOn(navigator, "language", "get").mockReturnValue(language);
    expect(createPackageDrafts([]).currency()).toBe(currency);
  });

  it("is the first saved price's, past packages with none", () => {
    expect(createPackageDrafts([pack(), pack(at(100, "GBP"))]).currency()).toBe("GBP");
  });
});

describe("the list of packages", () => {
  const three = () => ["Barn", "Dinner", "Band"].map((name) => pack({ name }));

  it("gives a new package its place at the end, and its name the focus", () => {
    open([pack()]);
    press("Add package");
    expect(typed()).toEqual(["Barn day hire", ""]);
    expect(nameFields()[1]).toHaveFocus();
    press("Add package");
    expect(nameFields()[2]).toHaveFocus();
  });

  it("holds six", () => {
    open(Array.from({ length: 5 }, () => pack()));
    press("Add package");
    expect(nameFields()).toHaveLength(6);
    expect(button("Add package")).toBeDisabled();
    expect(
      screen.getByText("You can have 6 packages. Remove one to add another."),
    ).toBeInTheDocument();
  });

  it("puts focus on the package that takes a removed one's place, or on “Add package”", () => {
    const drafts = open(three());
    const rowOf = (name: string) =>
      screen.getAllByRole("listitem").find((row) => within(row).queryByDisplayValue(name))!;
    press("Remove Dinner");
    expect(typed()).toEqual(["Barn", "Band"]);
    expect(rowOf("Band")).toContainElement(document.activeElement as HTMLElement);
    press("Remove Band");
    expect(rowOf("Barn")).toContainElement(document.activeElement as HTMLElement);
    press("Remove Barn");
    expect(button("Add package")).toHaveFocus();
    expect(drafts.read()).toEqual([]);
  });

  it("names a package by what is typed, cut short, or by its place", () => {
    const long = "The whole barn from Friday noon to Sunday";
    open([pack({ name: "x".repeat(40) }), pack({ name: long }), pack({ name: "  " })]);
    expect(long).toHaveLength(41);
    expect(button(`Remove ${"x".repeat(40)}`)).toBeInTheDocument();
    expect(button("Remove The whole barn from Friday noon to Sund…")).toBeInTheDocument();
    expect(button("Remove package 3")).toBeInTheDocument();
  });

  it("cuts a long name with no space before the dots, and leaves out spaces round it", () => {
    open([pack({ name: `${"x".repeat(38)} and more` }), pack({ name: " Dinner " })]);
    expect(button(`Remove ${"x".repeat(38)}…`)).toHaveAttribute(
      "aria-label",
      `Remove ${"x".repeat(38)}…`,
    );
    expect(button("Remove Dinner")).toHaveAttribute("aria-label", "Remove Dinner");
  });

  it("moves a package, tells the hand once, and says where it went", async () => {
    const drafts = open(three());
    press("Move Barn down");
    expect(typed()).toEqual(["Dinner", "Barn", "Band"]);
    expect(drafts.read()?.map(({ name }) => name)).toEqual(["Dinner", "Barn", "Band"]);
    expect(haptic).toHaveBeenCalledExactlyOnceWith("commit");
    await waitFor(() => expect(screen.getByText(/Barn.*position 2 of 3/i)).toBeInTheDocument());
  });

  it("tells the hand a dragged package is picked up, each place it passes, and landed", () => {
    open(three());
    change(() => dragTo(button(/^Reorder Barn,/), 1, 2));
    expect(typed()).toEqual(["Dinner", "Band", "Barn"]);
    expect(felt()).toEqual(["pickup", "step", "step", "commit"]);
  });

  it("does not land a package that is dragged and put back", () => {
    open(three());
    change(() => dragTo(button(/^Reorder Dinner,/), 2, 1));
    expect(felt()).toEqual(["pickup", "step", "step"]);
    vi.mocked(haptic).mockClear();
    change(() => dragTo(button(/^Reorder Dinner,/)));
    expect(felt()).toEqual(["pickup"]);
    expect(typed()).toEqual(["Barn", "Dinner", "Band"]);
  });
});

describe("what a package's form says", () => {
  it("tells what couples see, or how to write a price", () => {
    const drafts = open([pack()]);
    const row = drafts.rows()[0]!;
    expect(amount()).toBeDisabled();
    expect(amount()).toHaveAccessibleDescription("Couples see no price.");
    change(() => row.setKind("from"));
    expect(amount()).toBeEnabled();
    expect(amount()).toHaveAccessibleDescription("For example, 1200.50");
    change(() => row.setAmount("90"));
    expect(amount()).toHaveAccessibleDescription(/^Couples see “From .*90\.00”$/);
    change(() => row.setAmount("90,5"));
    expect(amount()).toHaveAccessibleDescription("For example, 1200.50");
    expect(amount()).not.toBeInvalid();
  });

  it("asks for a name that is only spaces, and for no price of one with none", () => {
    const drafts = open([pack({ name: "  " })]);
    change(() => expect(drafts.read()).toBeNull());
    expect(nameFields()[0]).toBeInvalid();
    expect(nameFields()[0]).toHaveAccessibleDescription(/Give this package a name\./);
    expect(amount()).not.toBeInvalid();

    change(() => {
      drafts.rows()[0]!.setName(" Barn ");
      drafts.rows()[0]!.setDescription("  ");
    });
    change(() => expect(drafts.read()).toEqual([pack({ name: "Barn" })]));
    change(() => drafts.rows()[0]!.setName(""));
    expect(nameFields()[0]).not.toBeInvalid();
    change(() => drafts.rows()[0]!.setDescription(" Chairs "));
    change(() => drafts.rows()[0]!.setName("Barn"));
    expect(drafts.read()).toEqual([pack({ name: "Barn", description: "Chairs" })]);
  });

  it("lists the currencies by name, and one the browser has no name for by its code", () => {
    open([pack(at(100, "ZZZ"))]);
    const field = screen.getByRole<HTMLSelectElement>("combobox", { name: "Prices in" });
    const [first, ...rest] = [...field.options].map(({ text }) => text);
    expect(first).toBe("ZZZ");
    expect(rest).toContain("AUD Australian Dollar");
    const named = rest.map((text) => text.slice(4));
    expect(named).toEqual(named.toSorted((a, b) => a.localeCompare(b, "en")));
    cleanup();

    open([pack(at(100, "NZD"))]);
    const known = screen.getByRole<HTMLSelectElement>("combobox", { name: "Prices in" });
    expect(known.options).toHaveLength(rest.length);
  });
});

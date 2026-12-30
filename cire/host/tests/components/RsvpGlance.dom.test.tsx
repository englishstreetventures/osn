import "@testing-library/jest-dom/vitest";
import { DIETARY_PRESETS, presetLabel } from "@cire/dietary";
import { cleanup, render, screen, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";

import { ForTheCaterer, RsvpGlance } from "../../src/components/RsvpGlance";
import type { RsvpFilterGuest } from "../../src/lib/rsvp-filter";
import type { RsvpEvent } from "../../src/lib/rsvps-store";

afterEach(cleanup);

let made = 0;
const guest = (given: Partial<RsvpFilterGuest> & { firstName: string }): RsvpFilterGuest => ({
  guestId: `g${(made += 1)}`,
  lastName: "Rao",
  familyName: "Rao",
  familyCode: "RAO-KITE-AB3K9",
  status: "attending",
  dietary: "",
  dietaryPresets: [],
  toldToCaterer: true,
  consentSource: "guest",
  statusRecordedByHost: false,
  submittedBy: null,
  plusOneOf: null,
  plusOneOfName: null,
  ...given,
});

function eventOf(guests: RsvpFilterGuest[]): RsvpEvent {
  const attending = guests.filter((g) => g.status === "attending").length;
  return {
    id: "evt_1",
    name: "Reception",
    invited: guests.length,
    attending,
    declined: 0,
    maybe: 0,
    responded: guests.length,
    noResponse: 0,
    guests,
    unresponded: [],
  };
}

const draw = (guests: RsvpFilterGuest[]) => render(() => <ForTheCaterer event={eventOf(guests)} />);

const needs = () =>
  screen
    .queryAllByRole("term")
    .map((term) => `${term.textContent}: ${term.nextElementSibling!.textContent}`);
const notes = () => within(screen.getByRole("list", { name: "Notes" })).getAllByRole("listitem");

describe("what the caterer is told", () => {
  it("counts who is coming, and nobody who said no or maybe", () => {
    draw([
      guest({ firstName: "Ada", dietaryPresets: ["vegan"] }),
      guest({ firstName: "Bo", status: "maybe", dietaryPresets: ["vegan"], dietary: "No soy" }),
      guest({ firstName: "Cy", status: "declined", dietaryPresets: ["halal"], dietary: "No egg" }),
    ]);
    expect(screen.getByText("Dietary needs of the one guest attending")).toBeInTheDocument();
    expect(needs()).toEqual(["Vegan: 1"]);
    expect(screen.queryByText("No soy")).toBeNull();
    expect(screen.queryByText("No egg")).toBeNull();
  });

  it("puts the commonest need first, and Other last", () => {
    draw([
      guest({ firstName: "Ada", dietaryPresets: ["other", "nuts"] }),
      guest({ firstName: "Bo", dietaryPresets: ["other", "vegan"] }),
      guest({ firstName: "Cy", dietaryPresets: ["vegan"] }),
    ]);
    expect(needs()).toEqual(["Vegan: 2", "Nuts: 1", "Other: 2"]);
  });

  it.each([
    ["first", ["other", "nuts", "vegan"]],
    ["last", ["vegan", "nuts", "other"]],
  ])("puts the commonest first whatever the form's order, and Other last, sent %s", (_at, keys) => {
    const count: Record<string, number> = { vegan: 1, nuts: 2, other: 3 };
    draw(
      [0, 1, 2].map((n) =>
        guest({ firstName: `Guest${n}`, dietaryPresets: keys.filter((key) => count[key]! > n) }),
      ),
    );
    expect(needs()).toEqual(["Nuts: 2", "Vegan: 1", "Other: 3"]);
  });

  it("reads a blank need and a blank note as nothing told", () => {
    draw([
      guest({ firstName: "Ada", dietaryPresets: [" ", "vegan"] }),
      guest({ firstName: "Bo", dietaryPresets: [" "], toldToCaterer: false }),
      guest({ firstName: "Cy", dietary: "  ", toldToCaterer: false }),
      guest({ firstName: "Di", toldToCaterer: false }),
      guest({ firstName: "Ed", dietary: "No egg", toldToCaterer: false }),
    ]);
    expect(needs()).toEqual(["Vegan: 1"]);
    expect(screen.getByText(/^One guest's needs are not listed/)).toBeInTheDocument();
  });

  it("keeps its heading line for a note alone, and never says no needs were given beside one", () => {
    draw([guest({ firstName: "Ada", dietary: "No egg" })]);
    expect(needs()).toEqual([]);
    expect(screen.getByText("Dietary needs of the one guest attending")).toBeInTheDocument();
    cleanup();
    render(() => <RsvpGlance event={eventOf([guest({ firstName: "Ada", dietary: "No egg" })])} />);
    expect(screen.getByText("Dietary needs of the one guest attending")).toBeInTheDocument();
    expect(screen.queryByText(/No needs given/)).toBeNull();
  });

  it("keeps an Other that came with no words", () => {
    draw([guest({ firstName: "Ada", dietaryPresets: ["other"] })]);
    expect(needs()).toEqual(["Other: 1"]);
  });

  it("keeps a need this build has no name for", () => {
    draw([guest({ firstName: "Ada", dietaryPresets: ["low_salt"] })]);
    expect(needs()).toEqual(["Low salt: 1"]);
  });

  it("counts a guest once for a need sent twice", () => {
    draw([guest({ firstName: "Ada", dietaryPresets: ["vegan", "vegan"] })]);
    expect(needs()).toEqual(["Vegan: 1"]);
  });

  it("names the guest over each note, and leaves none out", () => {
    draw(
      Array.from({ length: 12 }, (_, i) =>
        guest({ firstName: `Guest${i}`, dietary: ` Note ${i} ` }),
      ),
    );
    expect(notes()).toHaveLength(12);
    expect(notes()[11]!.textContent).toBe("Guest11 RaoNote 11");
  });

  it("keeps needs with the same count in the form's order", () => {
    draw([
      guest({ firstName: "Ada", dietaryPresets: ["nuts", "vegan"] }),
      guest({ firstName: "Bo", dietaryPresets: ["vegan", "nuts"] }),
    ]);
    const order = DIETARY_PRESETS.filter((key) => key === "nuts" || key === "vegan");
    expect(needs()).toEqual(order.map((key) => `${presetLabel(key)}: 2`));
  });

  it("lists no need the caterer may not be told, and says how many it leaves out", () => {
    draw([
      guest({ firstName: "Ada", dietaryPresets: ["vegan"] }),
      guest({ firstName: "Bo", dietaryPresets: ["vegan"], toldToCaterer: false }),
      guest({ firstName: "Cy", dietary: "No egg", toldToCaterer: false }),
      guest({ firstName: "Di", toldToCaterer: false }),
      guest({ firstName: "Ed", status: "maybe", dietaryPresets: ["nuts"], toldToCaterer: false }),
    ]);
    expect(needs()).toEqual(["Vegan: 1"]);
    expect(screen.queryByText("No egg")).toBeNull();
    expect(screen.getByText(/^2 guests' needs are not listed/)).toBeInTheDocument();
    expect(screen.queryByText(/Cy|Bo/)).toBeNull();
  });

  it("reads a reply with no word on the caterer as one not to pass on", () => {
    draw([guest({ firstName: "Ada", dietaryPresets: ["vegan"], toldToCaterer: undefined })]);
    expect(needs()).toEqual([]);
    expect(screen.getByText(/^One guest's needs are not listed/)).toBeInTheDocument();
    expect(screen.queryByText(/No needs given/)).toBeNull();
  });

  it("gives a name and the note under it a direction each, and keeps the note's lines", () => {
    draw([guest({ firstName: "Ada", dietary: "بدون مكسرات\nNo sesame" })]);
    const [name, note] = notes()[0]!.children;
    expect([name!.getAttribute("dir"), note!.getAttribute("dir")]).toEqual(["auto", "auto"]);
    expect(note).toHaveClass("whitespace-pre-line");
    expect(note!.textContent).toBe("بدون مكسرات\nNo sesame");
  });

  it("says so when nobody coming has told of a need", () => {
    draw([guest({ firstName: "Ada", dietary: "   " }), guest({ firstName: "Bo" })]);
    expect(needs()).toEqual([]);
    expect(screen.queryByRole("list", { name: "Notes" })).toBeNull();
    expect(screen.getByText("No needs given by the 2 attending.")).toBeInTheDocument();
  });

  it("says nobody is coming yet rather than that nobody has a need", () => {
    draw([guest({ firstName: "Ada", status: "maybe", dietaryPresets: ["vegan"] })]);
    expect(needs()).toEqual([]);
    expect(screen.getByText("Nobody is attending yet.")).toBeInTheDocument();
  });
});

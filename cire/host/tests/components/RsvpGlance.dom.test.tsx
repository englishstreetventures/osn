import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";

import { ForTheCaterer } from "../../src/components/RsvpGlance";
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
  consentSource: "guest",
  statusRecordedByHost: false,
  submittedBy: null,
  plusOneOf: null,
  plusOneOfName: null,
  ...given,
});

function draw(guests: RsvpFilterGuest[]) {
  const attending = guests.filter((g) => g.status === "attending").length;
  const event: RsvpEvent = {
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
  render(() => <ForTheCaterer event={event} />);
}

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
    expect(screen.getByText("Dietary needs of the 1 attending")).toBeInTheDocument();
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

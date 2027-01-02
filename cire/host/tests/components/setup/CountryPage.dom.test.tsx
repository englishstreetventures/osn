import { cleanup, fireEvent, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const place = vi.hoisted(() => ({ zone: "Australia/Sydney" }));
vi.mock("../../../src/lib/timezones", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/timezones")>()),
  browserTimeZone: () => place.zone,
}));
vi.mock("@shared/rp-auth/solid", async () => {
  const { signedInMock } = await import("../../test-support/setup-api");
  return signedInMock();
});
vi.mock("@shared/toast", async () => {
  const { toastsMock } = await import("../../test-support/setup-api");
  return toastsMock();
});
vi.mock("@shared/realtime/solid", () => ({ useTopic: () => {} }));
vi.mock("../../../src/components/ModuleShell", () => ({
  warmPanel: () => {},
  default: (props: { weddingId: string }) => (
    <h2 tabindex="-1" data-testid="dashboard">
      {props.weddingId}
    </h2>
  ),
}));

import { inSetup, json, profile } from "../../test-support/setup-api";
import { button, openPortal, question, resetPortal } from "../../test-support/setup-portal";

beforeEach(() => {
  place.zone = "Australia/Sydney";
});

beforeAll(async () => {
  await (await import("../../../src/components/setup/load-setup")).loadSetup();
});

afterEach(() => {
  cleanup();
  resetPortal();
});

const country = () => screen.getByRole<HTMLInputElement>("combobox", { name: /^Country/ });
async function pick(name: string) {
  fireEvent.input(country(), { target: { value: name } });
  if (name !== "") fireEvent.click(await screen.findByRole("option", { name }));
}
const GO_ON = 'PUT /weddings/wed_a/onboarding {"step":"month"}';
const moving = (from: string, to: string, based?: string) =>
  `PUT /weddings/wed_a/settings ${JSON.stringify({ country: based, startingCurrency: { from, to } })}`;

async function open(over = {}, step: "country" | "size" = "country") {
  const api = openPortal("/#/w/wed_a/setup/country", {
    weddings: [inSetup(step)],
    profile: profile(over),
  });
  await question("Where are you based?");
  await screen.findByRole("combobox", { name: /^Country/ });
  return api;
}

describe("the country page", () => {
  it("fills in the guess, says where it came from, and saves it with its money", async () => {
    place.zone = "Europe/London";
    const api = await open();
    expect(country().value).toBe("United Kingdom");
    expect(screen.getByText(/We guessed from your device’s time zone/)).toBeTruthy();
    expect(screen.getByText(/Your budget will be in British pounds/i)).toBeTruthy();
    fireEvent.click(button("Continue"));
    await question("When is it?");
    expect(api.writes()).toEqual([moving("AUD", "GBP", "GB"), GO_ON]);
  });

  it("drops the word on guessing once a country is chosen", async () => {
    await open();
    await pick("New Zealand");
    expect(screen.queryByText(/We guessed/)).toBeNull();
  });

  it("keeps the rows that still match as more is typed", async () => {
    await open();
    fireEvent.input(country(), { target: { value: "austr" } });
    const first = await screen.findByRole("option", { name: /^Australia/ });
    fireEvent.input(country(), { target: { value: "austra" } });
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(1));
    expect(screen.getByRole("option")).toBe(first);
  });

  it("saves the guessed money and no country when it is skipped the first time", async () => {
    place.zone = "Europe/London";
    const api = await open();
    fireEvent.click(button("Skip for now"));
    await question("When is it?");
    expect(api.writes()).toEqual([moving("AUD", "GBP"), GO_ON]);
  });

  it("changes nothing when it is skipped on a later visit", async () => {
    place.zone = "Europe/London";
    const api = await open({ country: "NZ", currency: "NZD" }, "size");
    expect(country().value).toBe("New Zealand");
    await pick("France");
    fireEvent.click(button("Skip for now"));
    await question("When is it?");
    expect(api.writes()).toEqual([GO_ON]);
  });

  it("takes a saved country away when the field is emptied", async () => {
    const api = await open({ country: "AU" }, "size");
    await pick("");
    fireEvent.click(button("Continue"));
    await question("When is it?");
    expect(api.writes()[0]).toBe('PUT /weddings/wed_a/settings {"country":null}');
  });

  it("asks for a country from the list, and names no money, while the text is none", async () => {
    await open();
    fireEvent.input(country(), { target: { value: "atlantis" } });
    expect(
      await screen.findByText("Choose a country from the list, or clear this to leave it for now."),
    ).toBeTruthy();
    expect(screen.queryByText(/We guessed/)).toBeNull();
    expect(screen.queryByText(/Your budget will be/)).toBeNull();
    fireEvent.input(country(), { target: { value: "" } });
    expect(await screen.findByText(/You can leave this empty/)).toBeTruthy();
  });

  it("says that the country may be left out", async () => {
    await open();
    expect(document.querySelector(`label[for="${country().id}"]`)?.textContent).toBe(
      "Country (optional)",
    );
  });

  it("describes the field by what the country does to their money", async () => {
    await open({ country: "AU" }, "size");
    await pick("New Zealand");
    const described = country().getAttribute("aria-describedby")!.split(" ");
    const said = described.map((id) => document.getElementById(id));
    expect(said.map((one) => one?.textContent).join()).toContain(
      "Your budget will be in New Zealand dollars (NZD).",
    );
    expect(said.some((one) => one?.getAttribute("aria-live") === "polite")).toBe(true);
  });

  it("guesses nothing for a couple who left the field empty before", async () => {
    await open({ country: null }, "size");
    expect(country().value).toBe("");
  });

  it("leaves alone money they chose, and says so", async () => {
    const api = await open({ country: "AU", currency: "EUR" }, "size");
    await pick("New Zealand");
    expect(screen.getByText(/Your budget stays in euros/i)).toBeTruthy();
    fireEvent.click(button("Continue"));
    await question("When is it?");
    expect(api.writes()[0]).toBe('PUT /weddings/wed_a/settings {"country":"NZ"}');
  });

  it("saves the country without the money that gifts have locked, and says it stays", async () => {
    const api = await open();
    api.next("PUT", /settings/, () => json({ error: "currency_locked_by_cash_gifts" }, 409));
    await pick("United Kingdom");
    fireEvent.click(button("Continue"));
    expect(
      await screen.findByText(
        "Money gifts are turned on, so your currency stays in Australian dollars (AUD).",
      ),
    ).toBeTruthy();
    expect(api.world.profile).toMatchObject({ country: "GB", currency: "AUD" });
    expect(api.count("PUT", /onboarding/)).toBe(0);
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    await question("When is it?");
    expect(api.world.profile.currency).toBe("AUD");
  });

  it("reads no country from an older API as none, and sends none back", async () => {
    const { country: _none, ...old } = profile();
    const api = openPortal("/#/w/wed_a/setup/country", {
      weddings: [inSetup("size")],
      profile: old,
    });
    await question("Where are you based?");
    await screen.findByRole("combobox", { name: /^Country/ });
    expect(country().value).toBe("");
    fireEvent.click(button("Continue"));
    await question("When is it?");
    expect(api.writes()).toEqual([GO_ON]);
  });

  it("takes a country and its money back when they were saved and the step was not", async () => {
    const api = await open();
    api.next("PUT", /onboarding/, () => json({}, 500));
    await pick("United Kingdom");
    fireEvent.click(button("Continue"));
    await screen.findByRole("alert");
    expect(api.world.profile).toMatchObject({ country: "GB", currency: "GBP" });
    await pick("");
    fireEvent.click(button("Continue"));
    await question("When is it?");
    expect(api.world.profile).toMatchObject({ country: null, currency: "AUD" });
  });

  describe("Skip, after a save that landed and a step that was not saved", () => {
    async function savedOnce() {
      const api = await open();
      api.next("PUT", /onboarding/, () => json({}, 500));
      await pick("United Kingdom");
      fireEvent.click(button("Continue"));
      await screen.findByRole("alert");
      expect(api.world.profile).toMatchObject({ country: "GB", currency: "GBP" });
      return api;
    }

    async function skip() {
      fireEvent.click(button("Skip for now"));
      await question("When is it?");
    }

    it("puts back what was there", async () => {
      const api = await savedOnce();
      await skip();
      expect(api.world.profile).toMatchObject({ country: null, currency: "AUD" });
    });

    it("leaves the country and the money a co-owner has saved since", async () => {
      const api = await savedOnce();
      api.world.profile = { ...api.world.profile, country: "FR", currency: "EUR" };
      await skip();
      expect(api.world.profile).toMatchObject({ country: "FR", currency: "EUR" });
      expect(api.count("PUT", /settings/)).toBe(1);
    });

    it("puts the country back alone when gifts have locked the money since", async () => {
      const api = await savedOnce();
      api.next("PUT", /settings/, () => json({ error: "currency_locked_by_cash_gifts" }, 409));
      await skip();
      expect(api.world.profile).toMatchObject({ country: null, currency: "GBP" });
    });
  });

  it("sends the money again when it was saved and the step was not", async () => {
    const api = await open();
    api.next("PUT", /onboarding/, () => json({}, 500));
    await pick("United Kingdom");
    fireEvent.click(button("Continue"));
    await screen.findByRole("alert");
    expect(country().value).toBe("United Kingdom");
    fireEvent.click(button("Continue"));
    await question("When is it?");
    expect(api.writes()).toEqual([
      moving("AUD", "GBP", "GB"),
      GO_ON,
      'PUT /weddings/wed_a/settings {"country":"GB"}',
      GO_ON,
    ]);
    expect(api.world.profile.currency).toBe("GBP");
  });

  describe("when a co-owner has saved a budget since the page was drawn", () => {
    async function withTheirBudget() {
      place.zone = "America/New_York";
      const api = await open();
      const theirs = { country: "GB", currency: "GBP", budgetTotalMinor: 4_000_000 };
      api.world.profile = { ...api.world.profile, ...theirs };
      return api;
    }

    it("saves the country and leaves the budget its money", async () => {
      const api = await withTheirBudget();
      fireEvent.click(button("Continue"));
      await question("When is it?");
      expect(api.world.profile).toMatchObject({
        country: "US",
        currency: "GBP",
        budgetTotalMinor: 4_000_000,
      });
    });

    it("leaves it all on Skip for now", async () => {
      const api = await withTheirBudget();
      fireEvent.click(button("Skip for now"));
      await question("When is it?");
      expect(api.world.profile).toMatchObject({
        country: "GB",
        currency: "GBP",
        budgetTotalMinor: 4_000_000,
      });
    });
  });

  it("moves the money on from a save that landed with its answer lost", async () => {
    const api = await open();
    api.next("PUT", /settings/, () => {
      api.world.profile = { ...api.world.profile, country: "GB", currency: "GBP" };
      throw new TypeError("Failed to fetch");
    });
    await pick("United Kingdom");
    fireEvent.click(button("Continue"));
    await screen.findByRole("alert");
    await pick("France");
    fireEvent.click(button("Continue"));
    await question("When is it?");
    expect(api.world.profile).toMatchObject({ country: "FR", currency: "EUR" });
  });
});

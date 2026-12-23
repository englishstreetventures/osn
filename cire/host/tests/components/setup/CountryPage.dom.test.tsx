import { cleanup, fireEvent, screen } from "@tools/solid-testing";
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
  await import("../../../src/components/setup/Setup");
});

afterEach(() => {
  cleanup();
  resetPortal();
});

const country = () => screen.getByRole<HTMLInputElement>("combobox", { name: "Country" });
function pick(name: string) {
  fireEvent.input(country(), { target: { value: name } });
  if (name !== "") fireEvent.keyDown(country(), { key: "Enter" });
}
const GO_ON = 'PUT /weddings/wed_a/onboarding {"step":"month"}';

async function open(over = {}, step: "country" | "size" = "country") {
  const api = openPortal("/#/w/wed_a/setup/country", {
    weddings: [inSetup(step)],
    profile: profile(over),
  });
  await question("Where are you based?");
  await screen.findByRole("combobox", { name: "Country" });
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
    expect(api.writes()).toEqual([
      'PUT /weddings/wed_a/settings {"country":"GB","currency":"GBP"}',
      GO_ON,
    ]);
  });

  it("drops the word on guessing once a country is chosen", async () => {
    await open();
    pick("New Zealand");
    expect(screen.queryByText(/We guessed/)).toBeNull();
  });

  it("saves the guessed money and no country when it is skipped the first time", async () => {
    place.zone = "Europe/London";
    const api = await open();
    fireEvent.click(button("Skip for now"));
    await question("When is it?");
    expect(api.writes()).toEqual(['PUT /weddings/wed_a/settings {"currency":"GBP"}', GO_ON]);
  });

  it("changes nothing when it is skipped on a later visit", async () => {
    place.zone = "Europe/London";
    const api = await open({ country: "NZ", currency: "NZD" }, "size");
    expect(country().value).toBe("New Zealand");
    pick("France");
    fireEvent.click(button("Skip for now"));
    await question("When is it?");
    expect(api.writes()).toEqual([GO_ON]);
  });

  it("takes a saved country away when the field is emptied", async () => {
    const api = await open({ country: "AU" }, "size");
    pick("");
    fireEvent.click(button("Continue"));
    await question("When is it?");
    expect(api.writes()[0]).toBe('PUT /weddings/wed_a/settings {"country":null}');
  });

  it("describes the field by what the country does to their money", async () => {
    await open({ country: "AU" }, "size");
    pick("New Zealand");
    const described = country().getAttribute("aria-describedby")!.split(" ");
    const said = described.map((id) => document.getElementById(id));
    expect(said.map((one) => one?.textContent).join()).toContain(
      "Your budget will be in New Zealand dollars (NZD).",
    );
    expect(said.some((one) => one?.getAttribute("aria-live") === "polite")).toBe(true);
  });

  it("takes another name for a country that is typed and left", async () => {
    const api = await open({ country: "AU" }, "size");
    country().focus();
    fireEvent.input(country(), { target: { value: "England" } });
    button("Continue").focus();
    fireEvent.click(button("Continue"));
    await question("When is it?");
    expect(api.world.profile.country).toBe("GB");
  });

  it("guesses nothing for a couple who left the field empty before", async () => {
    await open({ country: null }, "size");
    expect(country().value).toBe("");
  });

  it("leaves alone money they chose, and says so", async () => {
    const api = await open({ country: "AU", currency: "EUR" }, "size");
    pick("New Zealand");
    expect(screen.getByText(/Your budget stays in euros/i)).toBeTruthy();
    fireEvent.click(button("Continue"));
    await question("When is it?");
    expect(api.writes()[0]).toBe('PUT /weddings/wed_a/settings {"country":"NZ"}');
  });

  it("saves the country without the money that gifts have locked, and says it stays", async () => {
    const api = await open();
    api.next("PUT", /settings/, () => json({ error: "currency_locked_by_cash_gifts" }, 409));
    pick("United Kingdom");
    fireEvent.click(button("Continue"));
    expect(await screen.findByText(/stays in Australian dollars/)).toBeTruthy();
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
    await screen.findByRole("combobox", { name: "Country" });
    expect(country().value).toBe("");
    fireEvent.click(button("Continue"));
    await question("When is it?");
    expect(api.writes()).toEqual([GO_ON]);
  });

  it("takes a country and its money back when they were saved and the step was not", async () => {
    const api = await open();
    api.next("PUT", /onboarding/, () => json({}, 500));
    pick("United Kingdom");
    fireEvent.click(button("Continue"));
    await screen.findByRole("alert");
    expect(api.world.profile).toMatchObject({ country: "GB", currency: "GBP" });
    pick("");
    fireEvent.click(button("Continue"));
    await question("When is it?");
    expect(api.world.profile).toMatchObject({ country: null, currency: "AUD" });
  });

  describe("Skip, after a save that landed and a step that was not saved", () => {
    async function savedOnce() {
      const api = await open();
      api.next("PUT", /onboarding/, () => json({}, 500));
      pick("United Kingdom");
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
    pick("United Kingdom");
    fireEvent.click(button("Continue"));
    await screen.findByRole("alert");
    expect(country().value).toBe("United Kingdom");
    fireEvent.click(button("Continue"));
    await question("When is it?");
    const answers = 'PUT /weddings/wed_a/settings {"country":"GB","currency":"GBP"}';
    expect(api.writes()).toEqual([answers, GO_ON, answers, GO_ON]);
  });
});

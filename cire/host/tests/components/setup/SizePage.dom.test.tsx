import { cleanup, fireEvent, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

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

import { BOTH_PLANS, held, inSetup, json, profile } from "../../test-support/setup-api";
import {
  button,
  openPortal,
  question,
  resetPortal,
  SEALED_MS,
  setupHasHidden,
} from "../../test-support/setup-portal";

beforeAll(async () => {
  await (await import("../../../src/components/setup/load-setup")).loadSetup();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  resetPortal();
});

const guests = () => screen.getByRole<HTMLInputElement>("spinbutton", { name: /Guests expected/ });
const budget = () => screen.getByRole<HTMLInputElement>("spinbutton", { name: /Budget/ });
const currency = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Currency" });
const type = (el: HTMLElement, value: string) => fireEvent.input(el, { target: { value } });
const DONE = 'PUT /weddings/wed_a/onboarding {"completed":true}';

async function open(over = {}, upgrades: typeof BOTH_PLANS = []) {
  const api = openPortal("/#/w/wed_a/setup/size", {
    weddings: [inSetup("size")],
    profile: profile(over),
    upgrades,
  });
  await question("How big, and how much?");
  await screen.findByRole("combobox", { name: "Currency" });
  return api;
}

describe("the size page", () => {
  it("saves the numbers and finishes where no plan is sold", async () => {
    const api = await open();
    type(guests(), "120");
    type(budget(), "40000");
    fireEvent.click(await screen.findByRole("button", { name: "Open your dashboard" }));
    await setupHasHidden(SEALED_MS);
    expect(api.writes()).toEqual([
      'PUT /weddings/wed_a/settings {"guestCountEstimate":120,"budgetTotalMinor":4000000,"currency":"AUD"}',
      DONE,
    ]);
  });

  it("goes on to the plans where they are sold", async () => {
    const api = await open({}, BOTH_PLANS);
    fireEvent.click(button("Continue"));
    await question("Which plan suits you?");
    expect(api.writes()).toEqual(['PUT /weddings/wed_a/onboarding {"step":"plan"}']);
  });

  it("sends only the answer changed here, so a co-owner's stands", async () => {
    const api = await open({ guestCountEstimate: 80, budgetTotalMinor: 100000 }, BOTH_PLANS);
    api.world.profile = { ...api.world.profile, budgetTotalMinor: 500000 };
    type(guests(), "90");
    fireEvent.click(button("Continue"));
    await question("Which plan suits you?");
    expect(api.world.profile).toMatchObject({ guestCountEstimate: 90, budgetTotalMinor: 500000 });
  });

  it("saves a budget in the money it was typed in, though a co-owner has changed that since", async () => {
    const api = await open({}, BOTH_PLANS);
    api.world.profile = { ...api.world.profile, currency: "JPY" };
    type(budget(), "40000");
    fireEvent.click(button("Continue"));
    await question("Which plan suits you?");
    expect(api.world.profile).toMatchObject({ currency: "AUD", budgetTotalMinor: 4_000_000 });
  });

  it("leaves a co-owner's money when no budget goes, or an empty one", async () => {
    const api = await open({ budgetTotalMinor: 100_000 }, BOTH_PLANS);
    api.world.profile = { ...api.world.profile, currency: "JPY" };
    type(budget(), "");
    fireEvent.click(button("Continue"));
    await question("Which plan suits you?");
    expect(api.world.profile).toMatchObject({ currency: "JPY", budgetTotalMinor: null });
  });

  it.each([
    ["was saved and the step was not", /onboarding/, () => json({}, 500)],
    [
      "may have been saved, its answer lost",
      /settings/,
      () => {
        throw new TypeError("Failed to fetch");
      },
    ],
  ])("takes a number back when it %s", async (_why, path, answer) => {
    const api = await open({}, BOTH_PLANS);
    api.next("PUT", path, () => {
      api.world.profile = { ...api.world.profile, guestCountEstimate: 120 };
      return answer();
    });
    type(guests(), "120");
    fireEvent.click(button("Continue"));
    await screen.findByRole("alert");
    type(guests(), "");
    fireEvent.click(button("Continue"));
    await question("Which plan suits you?");
    expect(api.world.profile.guestCountEstimate).toBeNull();
  });

  it("leaves a co-owner's number alone on a second press after a failed step", async () => {
    const api = await open({ guestCountEstimate: 80, budgetTotalMinor: 100000 }, BOTH_PLANS);
    api.world.profile = { ...api.world.profile, budgetTotalMinor: 500000 };
    api.next("PUT", /onboarding/, () => json({}, 500));
    type(guests(), "90");
    fireEvent.click(button("Continue"));
    await screen.findByRole("alert");
    fireEvent.click(button("Continue"));
    await question("Which plan suits you?");
    expect(api.world.profile).toMatchObject({ guestCountEstimate: 90, budgetTotalMinor: 500000 });
  });

  it("sends the budget again when other money makes it another amount", async () => {
    const api = await open({ budgetTotalMinor: 100000 }, BOTH_PLANS);
    fireEvent.change(currency(), { target: { value: "JPY" } });
    fireEvent.click(button("Continue"));
    await question("Which plan suits you?");
    expect(api.world.profile).toMatchObject({ currency: "JPY", budgetTotalMinor: 1000 });
  });

  it.each(["0", "1.5", "10001", "-3"])("refuses %s guests at the field", async (typed) => {
    const api = await open();
    type(guests(), typed);
    fireEvent.click(await screen.findByRole("button", { name: "Open your dashboard" }));
    expect(screen.getByText("Enter a whole number between 1 and 10,000.")).toBeTruthy();
    expect(document.activeElement).toBe(guests());
    expect(api.writes()).toEqual([]);
  });

  it("refuses a budget it cannot read at the field", async () => {
    const api = await open();
    type(budget(), "-5");
    fireEvent.click(await screen.findByRole("button", { name: "Open your dashboard" }));
    expect(screen.getByText("Enter an amount, like 40000.")).toBeTruthy();
    expect(document.activeElement).toBe(budget());
    expect(api.writes()).toEqual([]);
  });

  it("puts the saved money back when gifts have locked it, and says why", async () => {
    const api = await open({}, BOTH_PLANS);
    api.next("PUT", /settings/, () => json({ error: "currency_locked_by_cash_gifts" }, 409));
    fireEvent.change(currency(), { target: { value: "GBP" } });
    type(guests(), "90");
    fireEvent.click(button("Continue"));
    expect(
      await screen.findByText(
        "Money gifts are turned on, so your currency stays in Australian dollars (AUD).",
      ),
    ).toBeTruthy();
    expect(currency().value).toBe("AUD");
    expect(guests().value).toBe("90");
  });

  it("puts back the money a co-owner has since turned gifts on in", async () => {
    const api = await open({}, BOTH_PLANS);
    api.world.profile = { ...api.world.profile, currency: "GBP" };
    api.next("PUT", /settings/, () => json({ error: "currency_locked_by_cash_gifts" }, 409));
    type(budget(), "40000");
    fireEvent.click(button("Continue"));
    expect(await screen.findByText(/stays in British pounds/)).toBeTruthy();
    expect(currency().value).toBe("GBP");
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    await question("Which plan suits you?");
    expect(api.world.profile).toMatchObject({ currency: "GBP", budgetTotalMinor: 4_000_000 });
  });

  it("keeps a saved currency that is not on the list on offer", async () => {
    await open({ currency: "XTS" });
    expect(currency().value).toBe("XTS");
  });

  const offered = (group: string) =>
    [...currency().querySelectorAll(`optgroup[label="${group}"] option`)].map(
      (option) => option.textContent,
    );

  it("offers a saved currency that is not on the list in its place by name", async () => {
    await open({ currency: "DEM" });
    expect(currency().value).toBe("DEM");
    const all = offered("All currencies");
    const at = all.indexOf("DEM German Mark");
    expect(all.slice(at - 1, at + 2)).toEqual([
      "GEL Georgian Lari",
      "DEM German Mark",
      "GHS Ghanaian Cedi",
    ]);
  });

  it("offers the money of where they are based first, and once", async () => {
    await open({ country: "GB", currency: "EUR" });
    expect(offered("Where you are based")).toEqual(["GBP British Pound"]);
    expect(offered("All currencies")).toContain("EUR Euro");
    expect(offered("All currencies")).not.toContain("GBP British Pound");
    expect(currency().value).toBe("EUR");
  });

  it("offers one list to a couple based nowhere yet", async () => {
    await open();
    expect(currency().querySelectorAll("optgroup")).toHaveLength(1);
    expect(currency().value).toBe("AUD");
  });
});

describe("Skip, after a save that landed and a step that was not saved", () => {
  async function savedOnce() {
    const api = await open({ guestCountEstimate: 80, budgetTotalMinor: 100000 }, BOTH_PLANS);
    api.next("PUT", /onboarding/, () => json({}, 500));
    type(guests(), "120");
    fireEvent.click(button("Continue"));
    await screen.findByRole("alert");
    expect(api.world.profile.guestCountEstimate).toBe(120);
    return api;
  }

  async function skip() {
    fireEvent.click(button("Skip for now"));
    await question("Which plan suits you?");
  }

  it("puts back the number that was there", async () => {
    const api = await savedOnce();
    await skip();
    expect(api.world.profile.guestCountEstimate).toBe(80);
  });

  it("leaves a number a co-owner has saved since", async () => {
    const api = await savedOnce();
    api.world.profile = { ...api.world.profile, guestCountEstimate: 200, budgetTotalMinor: 7 };
    await skip();
    expect(api.world.profile).toMatchObject({ guestCountEstimate: 200, budgetTotalMinor: 7 });
    expect(api.count("PUT", /settings/)).toBe(1);
  });

  it("leaves a budget whose money a co-owner has changed since", async () => {
    const api = await open({ budgetTotalMinor: 100_000 }, BOTH_PLANS);
    api.next("PUT", /onboarding/, () => json({}, 500));
    type(budget(), "2000");
    fireEvent.click(button("Continue"));
    await screen.findByRole("alert");
    api.world.profile = { ...api.world.profile, currency: "JPY" };
    await skip();
    expect(api.world.profile).toMatchObject({ currency: "JPY", budgetTotalMinor: 200_000 });
  });

  it("puts a budget back with the money it was in", async () => {
    const api = await open({ budgetTotalMinor: 100_000 }, BOTH_PLANS);
    api.next("PUT", /onboarding/, () => json({}, 500));
    fireEvent.change(currency(), { target: { value: "JPY" } });
    fireEvent.click(button("Continue"));
    await screen.findByRole("alert");
    expect(api.world.profile).toMatchObject({ currency: "JPY", budgetTotalMinor: 1000 });
    await skip();
    expect(api.world.profile).toMatchObject({ currency: "AUD", budgetTotalMinor: 100_000 });
  });

  it("puts nothing back when what is saved now cannot be read", async () => {
    const api = await savedOnce();
    api.next("GET", /settings/, () => json({}, 500));
    await skip();
    expect(api.world.profile.guestCountEstimate).toBe(120);
    expect(api.count("PUT", /settings/)).toBe(1);
  });
});

describe("the size page, while the plans are unread", () => {
  it("waits for them before it says how many steps there are", async () => {
    let answer!: (res: Response) => void;
    const api = openPortal("/#/w/wed_a/setup/partner", { weddings: [inSetup("size")] });
    api.next("GET", /catalogue/, () => new Promise((resolve) => (answer = resolve)));
    await question("Planning together?");
    expect(screen.getByText("Step 2")).toBeTruthy();
    answer(json({ tier: "ivory", upgrades: BOTH_PLANS }));
    expect(await screen.findByText("Step 2 of 6")).toBeTruthy();
  });

  it("holds the press until they are read, and then goes on to them", async () => {
    let answer!: (res: Response) => void;
    const api = openPortal("/#/w/wed_a/setup/size", {
      weddings: [inSetup("size")],
      upgrades: BOTH_PLANS,
    });
    api.next("GET", /catalogue/, () => new Promise((resolve) => (answer = resolve)));
    await question("How big, and how much?");
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    expect(button("Saving…").getAttribute("aria-busy")).toBe("true");
    answer(json({ tier: "ivory", upgrades: BOTH_PLANS }));
    await question("Which plan suits you?");
  });

  it("waits 3 s for them and no longer", async () => {
    const api = openPortal("/#/w/wed_a/setup/size", {
      weddings: [inSetup("size")],
      upgrades: BOTH_PLANS,
    });
    api.next("GET", /catalogue/, held().response);
    const go = await screen.findByRole("button", { name: "Continue" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.click(go);
    await vi.advanceTimersByTimeAsync(2_999);
    expect(api.writes()).toEqual([]);
    expect(button("Saving…").getAttribute("aria-busy")).toBe("true");
    await vi.advanceTimersByTimeAsync(1);
    expect(api.writes()).toEqual([DONE]);
    await vi.advanceTimersByTimeAsync(3_000);
    vi.useRealTimers();
    await setupHasHidden();
  });

  it("reads them once more when the read fails while the press waits", async () => {
    const first = held();
    const api = openPortal("/#/w/wed_a/setup/size", {
      weddings: [inSetup("size")],
      upgrades: BOTH_PLANS,
    });
    api.next("GET", /catalogue/, first.response);
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    first.answer(json({}, 500));
    await question("Which plan suits you?");
    expect(api.count("GET", /catalogue/)).toBe(2);
    expect(api.writes()).toEqual(['PUT /weddings/wed_a/onboarding {"step":"plan"}']);
  });

  it("is the last page, and says so, once they could not be read twice", async () => {
    const api = openPortal("/#/w/wed_a/setup/plan", { weddings: [inSetup("plan")] });
    api.next("GET", /catalogue/, () => json({}, 500));
    api.next("GET", /catalogue/, () => json({}, 500));
    await screen.findByText(/other plans/);
    expect(screen.queryByText("Step 6 of 5")).toBeNull();
    fireEvent.click(button("Back"));
    await question("How big, and how much?");
    expect(await screen.findByRole("button", { name: "Open your dashboard" })).toBeTruthy();
    expect(screen.queryByText(/on the next page/)).toBeNull();
    expect(screen.getByText("Step 5 of 5")).toBeTruthy();
  });

  it("tries a failed read once more, then finishes with no plan page", async () => {
    const api = openPortal("/#/w/wed_a/setup/size", {
      weddings: [inSetup("size")],
      upgrades: BOTH_PLANS,
    });
    api.next("GET", /catalogue/, () => json({}, 500));
    api.next("GET", /catalogue/, () => json({}, 500));
    await question("How big, and how much?");
    await waitFor(() => expect(api.count("GET", /catalogue/)).toBe(1));
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    await setupHasHidden(SEALED_MS);
    expect(api.count("GET", /catalogue/)).toBe(2);
    expect(api.writes()).toEqual([DONE]);
  });
});

describe("a finishing save that never answers", () => {
  it("has failed after 15 s, may be sent again, and closes nothing if it answers late", async () => {
    const api = await open();
    const go = await screen.findByRole("button", { name: "Open your dashboard" });
    const never = held();
    api.next("PUT", /onboarding/, never.response);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.click(go);
    await vi.advanceTimersByTimeAsync(14_999);
    expect(screen.queryByRole("alert")).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(screen.getByRole("alert").textContent).toContain("That was not saved.");
    never.answer(json({ setup: null }));
    await vi.advanceTimersByTimeAsync(0);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("How big, and how much?");
    vi.useRealTimers();
    fireEvent.click(button("Open your dashboard"));
    await setupHasHidden(SEALED_MS);
    expect(api.writes()).toEqual([DONE, DONE]);
  });

  it("does not let the first save undo the second", async () => {
    const api = await open();
    const go = await screen.findByRole("button", { name: "Open your dashboard" });
    const slow = held();
    api.next("PUT", /settings/, async (init) => {
      await slow.response();
      if (!init?.signal?.aborted) {
        api.world.profile = { ...api.world.profile, guestCountEstimate: 120 };
      }
      return json({ wedding: api.world.profile });
    });
    type(guests(), "120");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.click(go);
    await vi.advanceTimersByTimeAsync(15_000);
    vi.useRealTimers();
    type(guests(), "90");
    fireEvent.click(button("Open your dashboard"));
    await setupHasHidden(SEALED_MS);
    slow.answer(json({}));
    await new Promise(requestAnimationFrame);
    expect(api.world.profile.guestCountEstimate).toBe(90);
  });

  it("does not ask them to finish a setup that it did finish", async () => {
    const api = await open();
    const go = await screen.findByRole("button", { name: "Open your dashboard" });
    api.next("PUT", /onboarding/, () => {
      api.change("wed_a", { setup: undefined });
      return held().response();
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.click(go);
    await vi.advanceTimersByTimeAsync(15_000);
    vi.useRealTimers();
    fireEvent.click(button("Finish later"));
    await setupHasHidden();
    await screen.findByTestId("dashboard");
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: "Finish setting up" })).toBeNull(),
    );
  });

  it("does not finish setup behind them when its answers are saved late", async () => {
    const api = await open();
    const go = await screen.findByRole("button", { name: "Open your dashboard" });
    const never = held();
    api.next("PUT", /settings/, never.response);
    type(guests(), "120");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.click(go);
    await vi.advanceTimersByTimeAsync(15_000);
    never.answer(json({ wedding: profile({ guestCountEstimate: 120 }) }));
    await vi.advanceTimersByTimeAsync(0);
    expect(api.count("PUT", /onboarding/)).toBe(0);
    expect(button("Open your dashboard")).toBeTruthy();
  });
});

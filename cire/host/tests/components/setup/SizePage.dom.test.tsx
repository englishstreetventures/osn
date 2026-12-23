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
  default: (props: { weddingId: string }) => (
    <h2 tabindex="-1" data-testid="dashboard">
      {props.weddingId}
    </h2>
  ),
}));

import { BOTH_PLANS, inSetup, json, profile } from "../../test-support/setup-api";
import {
  button,
  openPortal,
  question,
  resetPortal,
  setupIsGone,
} from "../../test-support/setup-portal";

beforeAll(async () => {
  await import("../../../src/components/setup/Setup");
});

afterEach(() => {
  cleanup();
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
    await setupIsGone();
    expect(api.writes()).toEqual([
      'PUT /weddings/wed_a/settings {"guestCountEstimate":120,"budgetTotalMinor":4000000}',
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
    expect(await screen.findByText(/money gifts are already on/)).toBeTruthy();
    expect(currency().value).toBe("AUD");
    expect(guests().value).toBe("90");
  });

  it("keeps a saved currency that is not on the list on offer", async () => {
    await open({ currency: "XTS" });
    expect(currency().value).toBe("XTS");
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
    await setupIsGone();
    expect(api.count("GET", /catalogue/)).toBe(2);
    expect(api.writes()).toEqual([DONE]);
  });
});

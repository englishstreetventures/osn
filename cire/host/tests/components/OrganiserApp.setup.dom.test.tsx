import { cleanup, fireEvent, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { signedInMock } = await import("../test-support/setup-api");
  return signedInMock();
});
vi.mock("@shared/toast", async () => {
  const { toastsMock } = await import("../test-support/setup-api");
  return toastsMock();
});
vi.mock("@shared/realtime/solid", () => ({ useTopic: () => {} }));
vi.mock("../../src/components/ModuleShell", () => ({
  warmPanel: () => {},
  default: (props: {
    weddingId: string;
    module: string;
    tier: string;
    entitlements: string[];
    onModule: (module: string) => void;
  }) => (
    <>
      <h2
        tabindex="-1"
        data-testid="dashboard"
        data-tier={props.tier}
        data-entitlements={props.entitlements.join(" ")}
      >
        {props.weddingId} {props.module}
      </h2>
      <button onClick={() => props.onModule("guests")}>go-guests</button>
    </>
  ),
}));

import { rememberSetupCheckout } from "../../src/lib/upgrade-return";
import { BOTH_PLANS, held, inSetup, json, said, wedding } from "../test-support/setup-api";
import {
  button,
  hash,
  openPortal,
  question,
  reloadPortal,
  resetPortal,
  SEALED_MS,
  setupHasHidden,
} from "../test-support/setup-portal";

beforeAll(async () => {
  await (await import("../../src/components/setup/load-setup")).loadSetup();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  resetPortal();
});

const GONE = {
  id: "wed_gone",
  slug: "gone",
  displayName: "Gone & Back",
  deletedAt: "2026-10-01T12:00:00.000Z",
  restoreUntil: "2026-10-08T12:00:00.000Z",
};
const dashboard = () => screen.findByTestId("dashboard");
const planButton = () => screen.findByRole("button", { name: /^Plan / });

describe("where a first load lands", () => {
  it("opens the names for somebody with no wedding", async () => {
    openPortal("/");
    await question("Whose wedding is it?");
    expect(hash()).toBe("#/weddings/new");
  });

  it("opens the partner page of the wedding they make there", async () => {
    openPortal("/");
    await question("Whose wedding is it?");
    fireEvent.input(screen.getByRole("textbox", { name: "Your partner’s name" }), {
      target: { value: "Sam" },
    });
    fireEvent.click(button("Continue"));
    await question("Planning together?");
    expect(hash()).toBe("#/w/wed_new/setup/partner");
  });

  it.each([
    ["with a wedding", [wedding()]],
    ["with none", []],
  ])("opens the names from a ?name= link, for somebody %s", async (_who, weddings) => {
    openPortal("/?name=Amara%20%26%20Sam", { weddings });
    await question("Whose wedding is it?");
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Your name" }).value).toBe(
      "Amara",
    );
  });

  it("shows the list to somebody who has a wedding", async () => {
    openPortal("/", { weddings: [wedding()] });
    await planButton();
    expect(hash()).toBe("#/weddings");
  });

  it("shows the list when a deleted wedding can still be restored", async () => {
    openPortal("/", { deleted: [GONE] });
    expect(await screen.findByText("Gone & Back")).toBeTruthy();
    expect(hash()).toBe("#/weddings");
  });

  it("does not send them back once they press Not now", async () => {
    openPortal("/");
    await question("Whose wedding is it?");
    fireEvent.click(button("Not now"));
    await planButton();
    await setupHasHidden();
    expect(hash()).toBe("#/weddings");
  });
});

describe("opening a wedding in setup", () => {
  it("opens it at the page it has reached, from the list", async () => {
    openPortal("/", {
      weddings: [inSetup("month"), wedding({ id: "wed_b", displayName: "B & C" })],
    });
    fireEvent.click(await screen.findByRole("button", { name: /Mia & Sam/ }));
    await question("When is it?");
    expect(hash()).toBe("#/w/wed_a/setup/month");
  });

  it("opens a finished one on its dashboard", async () => {
    openPortal("/", { weddings: [wedding()] });
    fireEvent.click(await screen.findByRole("button", { name: /Mia & Sam/ }));
    expect((await dashboard()).textContent).toContain("wed_a");
    expect(hash()).toBe("#/w/wed_a");
  });

  it("shows the page reached for an address past it", async () => {
    openPortal("/#/w/wed_a/setup/size", { weddings: [inSetup("country")] });
    await question("Where are you based?");
    expect(hash()).toBe("#/w/wed_a/setup/country");
  });

  it.each([
    ["setup is finished", wedding()],
    ["somebody else owns", inSetup("month", { role: "editor" })],
  ])("shows the dashboard for a wedding whose %s", async (_why, one) => {
    openPortal("/#/w/wed_a/setup/month", { weddings: [one] });
    await dashboard();
    expect(hash()).toBe("#/w/wed_a");
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
  });

  it("shows the list for a wedding they cannot see", async () => {
    openPortal("/#/w/wed_x/setup/month", { weddings: [wedding()] });
    await planButton();
    expect(hash()).toBe("#/weddings");
  });

  it("mounts the dashboard beneath only from the last page on", async () => {
    openPortal("/#/w/wed_a/setup/month", { weddings: [inSetup("month")] });
    await question("When is it?");
    expect(screen.queryByTestId("dashboard")).toBeNull();
    fireEvent.click(await screen.findByRole("radio", { name: "We haven’t decided" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await question("How big, and how much?");
    expect(screen.queryByTestId("dashboard")).toBeNull();
    const beneath = await screen.findByTestId("dashboard", {}, { timeout: 4_000 });
    fireEvent.click(await screen.findByRole("button", { name: "Skip for now" }));
    await setupHasHidden(SEALED_MS);
    expect(screen.getByTestId("dashboard")).toBe(beneath);
  });

  it("mounts no dashboard for a last page they went back from at once", async () => {
    openPortal("/#/w/wed_a/setup/month", { weddings: [inSetup("month")] });
    fireEvent.click(await screen.findByRole("radio", { name: "We haven’t decided" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await question("How big, and how much?");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => void vi.useRealTimers());
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("When is it?");
    expect(screen.queryByTestId("dashboard")).toBeNull();
  });
});

describe("the link back to setup", () => {
  it("stands over every module, and opens the page reached", async () => {
    openPortal("/#/w/wed_a", { weddings: [inSetup("month")] });
    fireEvent.click(await screen.findByText("go-guests"));
    expect((await dashboard()).textContent).toContain("guests");
    fireEvent.click(screen.getByRole("link", { name: "Finish setting up" }));
    await question("When is it?");
  });

  it.each([
    ["an editor", inSetup("month", { role: "editor" })],
    ["a wedding with setup finished", wedding()],
  ])("is not shown for %s", async (_who, one) => {
    openPortal("/#/w/wed_a", { weddings: [one] });
    await dashboard();
    expect(screen.queryByRole("link", { name: "Finish setting up" })).toBeNull();
  });
});

describe("back from Stripe", () => {
  const PAID = "?w=wed_a&m=setup&upgrade=upg_1";
  const PLAN = "#/w/wed_a/setup/plan";
  const comeBack = (search: string, status: string, one = inSetup("plan")) =>
    openPortal(`/${search}`, {
      weddings: [one],
      upgrades: BOTH_PLANS,
      purchase: { status, tier: "gold" },
    });

  it("confirms a payment, says the plan, and clears the address at once", async () => {
    const api = comeBack(PAID, "pending");
    await question("Confirming your payment");
    expect(hash()).toBe(PLAN);
    expect(window.location.search).toBe("");
    expect(JSON.stringify(history.state)).toContain("upg_1");
    api.world.purchase.status = "succeeded";
    await question("Your wedding is on Gold");
    expect(screen.getByText(/Your payment went through\./)).toBeTruthy();
    expect(JSON.stringify(history.state)).not.toContain("upg_1");
    expect(said).toEqual([]);
  });

  it("asks again after a reload, since the history entry holds the payment", async () => {
    const api = comeBack(PAID, "pending");
    await question("Confirming your payment");
    api.world.purchase.status = "succeeded";
    reloadPortal();
    await question("Your wedding is on Gold");
    expect(api.count("GET", /purchases\/upg_1/)).toBe(2);
  });

  it("says a cancel charged nothing, over the plans, and clears the address", async () => {
    const api = comeBack("?w=wed_a&m=setup", "pending");
    await question("Which plan suits you?");
    expect(
      screen.getByText("The payment was not completed, and nothing was charged."),
    ).toBeTruthy();
    expect(window.location.search).toBe("");
    expect(api.count("GET", /purchases/)).toBe(0);
  });

  it.each([
    ["failed", "The payment was not completed, and nothing was charged."],
    ["refunding", /we are refunding it in full/],
    ["refunded", /was refunded/],
  ])("says a payment that is %s over the plans", async (status, words) => {
    comeBack(PAID, status);
    expect(await screen.findByText(words)).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Which plan suits you?");
    expect(window.location.search).toBe("");
  });

  it("says after the last read that it is still being confirmed, and holds the payment until setup closes", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    comeBack(PAID, "pending");
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(31_500);
    vi.useRealTimers();
    await question("Your payment is still being confirmed");
    expect(JSON.stringify(history.state)).toContain("upg_1");
    fireEvent.click(button("Open your dashboard"));
    await setupHasHidden(SEALED_MS);
    await waitFor(() => expect(JSON.stringify(history.state)).not.toContain("upg_1"));
    expect(said).toEqual([]);
  });

  it("leaves the outcome to a toast when setup closes before it is known", async () => {
    const api = comeBack(PAID, "pending");
    await question("Confirming your payment");
    api.world.purchase.status = "succeeded";
    fireEvent.click(button("Finish later"));
    await waitFor(() =>
      expect(said).toEqual([
        { tone: "success", text: "Upgrade complete — this wedding is on Gold." },
      ]),
    );
    expect(window.location.search).toBe("");
  });

  it("is setup's when the open checkout it took up was begun on the dashboard", async () => {
    rememberSetupCheckout("wed_a");
    const api = comeBack("?w=wed_a&m=registry&upgrade=upg_1", "pending");
    await question("Confirming your payment");
    expect(sessionStorage.length).toBe(0);
    api.world.purchase.status = "succeeded";
    reloadPortal();
    await question("Your wedding is on Gold");
  });

  it("is the dashboard's, by a toast, when setup did not send them", async () => {
    comeBack("?w=wed_a&m=registry&upgrade=upg_1", "succeeded");
    await waitFor(() => expect(said).toHaveLength(1));
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
  });

  it("shows a return although this browser holds an older step", async () => {
    comeBack("?w=wed_a&m=setup", "pending", inSetup("size"));
    await question("Which plan suits you?");
    expect(hash()).toBe(PLAN);
  });
});

describe("the wedding setup holds", () => {
  it("carries a changed title to the dashboard", async () => {
    openPortal("/#/w/wed_a/setup/names", { weddings: [inSetup("month")] });
    await question("Whose wedding is it?");
    fireEvent.input(screen.getByRole("textbox", { name: "Your partner’s name" }), {
      target: { value: "Samuel" },
    });
    fireEvent.click(button("Continue"));
    await question("Planning together?");
    fireEvent.click(button("Finish later"));
    await dashboard();
    expect(document.body.textContent).toContain("Mia & Samuel");
  });

  it("does not go back with a list from before its last step", async () => {
    const api = openPortal("/#/w/wed_a/setup/partner", { weddings: [inSetup("partner")] });
    await question("Planning together?");
    api.next("PUT", /onboarding/, () => json({ setup: { step: "partner" } }));
    fireEvent.click(button("Skip for now"));
    await question("Where are you based?");
    expect(hash()).toBe("#/w/wed_a/setup/country");
  });

  it("stays finished when a step sent before the last save answers after it", async () => {
    const api = openPortal("/#/w/wed_a/setup/size", {
      weddings: [inSetup("size")],
      upgrades: BOTH_PLANS,
    });
    await question("How big, and how much?");
    const step = held();
    api.next("PUT", /onboarding/, step.response);
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    await waitFor(() => expect(api.count("PUT", /onboarding/)).toBe(1));
    fireEvent.click(button("Back"));
    await question("When is it?");
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    await question("How big, and how much?");
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    await question("Which plan suits you?");
    fireEvent.click(await screen.findByRole("button", { name: "Start with Ivory for free" }));
    await setupHasHidden(SEALED_MS);
    step.answer(json({ setup: { step: "plan" } }));
    await dashboard();
    await new Promise((resolve) => setTimeout(resolve));
    expect(screen.queryByRole("link", { name: "Finish setting up" })).toBeNull();
  });

  it("stays finished when a list read begun before the last save answers after it", async () => {
    const api = openPortal("/#/w/wed_a/setup/plan", {
      weddings: [inSetup("plan")],
      upgrades: BOTH_PLANS,
    });
    await screen.findByRole("radio", { name: /Gold/ });
    const old = held();
    api.next("POST", /upgrade\/session/, () => {
      api.change("wed_a", { tier: "crimson" });
      return json({ error: "already_held" }, 409);
    });
    api.next("GET", /^\/weddings$/, old.response);
    fireEvent.click(screen.getByRole("radio", { name: /Crimson/ }));
    fireEvent.click(button("Continue to payment"));
    await question("Your wedding is on Crimson");
    await waitFor(() => expect(api.count("GET", /^\/weddings$/)).toBe(2));
    fireEvent.click(button("Open your dashboard"));
    await setupHasHidden(SEALED_MS);
    old.answer(json({ weddings: [inSetup("plan", { tier: "crimson" })] }));
    await waitFor(() => expect(api.count("GET", /^\/weddings$/)).toBe(3));
    await dashboard();
    expect(screen.queryByRole("link", { name: "Finish setting up" })).toBeNull();
  });

  it("carries the plan a code gave to the dashboard, with no further read of the list", async () => {
    const api = openPortal("/#/w/wed_a/setup/plan", {
      weddings: [inSetup("plan")],
      upgrades: BOTH_PLANS,
    });
    await screen.findByRole("radio", { name: /Gold/ });
    api.next("POST", /unlock-code/, () => {
      api.change("wed_a", { tier: "crimson", entitlements: ["premium_templates"] });
      return json({ tier: "crimson" });
    });
    fireEvent.click(button("Have a code?"));
    fireEvent.input(await screen.findByRole("textbox", { name: "Code" }), {
      target: { value: "abcd" },
    });
    fireEvent.click(button("Use code"));
    await question("Your wedding is on Crimson");
    fireEvent.click(button("Open your dashboard"));
    await setupHasHidden(SEALED_MS);
    const shown = await dashboard();
    expect(shown.dataset.tier).toBe("crimson");
    expect(shown.dataset.entitlements).toBe("premium_templates");
    expect(api.count("GET", /^\/weddings$/)).toBe(1);
  });

  it("carries a paid plan to the dashboard when the list cannot be read again", async () => {
    const api = openPortal("/#/w/wed_a/setup/plan", {
      weddings: [inSetup("plan")],
      upgrades: BOTH_PLANS,
    });
    await screen.findByRole("radio", { name: /Gold/ });
    api.next("POST", /upgrade\/session/, () => {
      api.change("wed_a", { tier: "gold" });
      return json({ error: "already_held" }, 409);
    });
    api.next("GET", /^\/weddings$/, () => json({}, 500));
    fireEvent.click(screen.getByRole("radio", { name: /Gold/ }));
    fireEvent.click(button("Continue to payment"));
    await question("Your wedding is on Gold");
    await waitFor(() => expect(api.count("GET", /^\/weddings$/)).toBe(2));
    fireEvent.click(button("Open your dashboard"));
    await setupHasHidden(SEALED_MS);
    expect((await dashboard()).dataset.tier).toBe("gold");
    expect(api.count("GET", /^\/weddings$/)).toBe(2);
  });

  it("says setup could not be read, and reads it again", async () => {
    const api = openPortal("/#/w/wed_a/setup/month", { weddings: [inSetup("month")] });
    api.next("GET", /settings/, () => json({}, 500));
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("group", { name: "Wedding month" })).toBeTruthy();
  });
});

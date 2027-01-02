import { AuthExpiredError } from "@shared/rp-auth";
import { cleanup, fireEvent, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const { left, toLogin } = vi.hoisted(() => ({ left: vi.fn(), toLogin: vi.fn() }));
vi.mock("../../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/api")>()),
  navigateTo: left,
  redirectToLogin: toLogin,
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

import { setupCheckout } from "../../../src/lib/upgrade-return";
import {
  BOTH_PLANS,
  held,
  inSetup,
  json,
  offer,
  profile,
  said,
} from "../../test-support/setup-api";
import {
  button,
  hash,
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
  left.mockReset();
  toLogin.mockReset();
  resetPortal();
});

const plan = (name: RegExp) => screen.getByRole<HTMLInputElement>("radio", { name });

async function open(address = "/#/w/wed_a/setup/plan", world = {}) {
  const api = openPortal(address, { weddings: [inSetup("plan")], upgrades: BOTH_PLANS, ...world });
  await screen.findByRole("radio", { name: /Gold/ });
  return api;
}

describe("the plan page", () => {
  it("offers Ivory, and what is for sale at the catalogue's price", async () => {
    await open(undefined, { upgrades: [offer("gold", 2900)] });
    expect(plan(/Ivory/).checked).toBe(true);
    expect(plan(/Gold.*29/)).toBeTruthy();
    expect(screen.queryByRole("radio", { name: /Crimson/ })).toBeNull();
  });

  it("names a card by its plan and price, and describes it by what it holds", async () => {
    await open(undefined, {
      profile: profile({ guestCountEstimate: 140 }),
      upgrades: [offer("gold", 2900), offer("crimson", 5950)],
    });
    const words = (radio: HTMLElement, by: string) =>
      radio
        .getAttribute(by)!
        .split(" ")
        .map((id) => document.getElementById(id)!.textContent)
        .join(" ");
    expect(words(plan(/Ivory/), "aria-labelledby")).toBe("Ivory Free");
    expect(words(plan(/Gold/), "aria-labelledby")).toMatch(/^Gold \D*29 paid once$/);
    expect(words(plan(/Crimson/), "aria-labelledby")).toMatch(/^Crimson \D*59\.50 paid once$/);
    expect(await screen.findByText("You expect 140 guests. Ivory holds 100.")).toBeTruthy();
    const ivory = words(plan(/Ivory/), "aria-describedby");
    expect(ivory).toContain("Up to 100 guests");
    expect(ivory).toContain("You expect 140 guests. Ivory holds 100.");
    expect(words(plan(/Gold/), "aria-describedby")).not.toContain("You expect");
  });

  it("finishes on Ivory", async () => {
    const api = await open();
    fireEvent.click(button("Start with Ivory for free"));
    await setupHasHidden(SEALED_MS);
    expect(api.writes()).toEqual(['PUT /weddings/wed_a/onboarding {"completed":true}']);
  });

  it("goes to Stripe's page for a paid plan, and finishes nothing", async () => {
    const api = await open();
    api.next("POST", /upgrade\/session/, () =>
      json({ purchaseId: "upg_1", url: "https://pay.test/x" }),
    );
    fireEvent.click(plan(/Gold/));
    fireEvent.click(button("Continue to payment"));
    await waitFor(() => expect(left).toHaveBeenCalledWith("https://pay.test/x"));
    expect(api.writes()).toEqual([
      'POST /weddings/wed_a/upgrade/session {"tier":"gold","module":"setup"}',
    ]);
    expect(setupCheckout()).toBe("wed_a");
  });

  it.each([
    ["Finish later", ""],
    ["Back", "How big, and how much?"],
  ])("does not go to Stripe's page once they press %s", async (way, next) => {
    const slow = held();
    const api = await open();
    api.next("POST", /upgrade\/session/, slow.response);
    fireEvent.click(plan(/Gold/));
    fireEvent.click(button("Continue to payment"));
    await waitFor(() => expect(api.count("POST", /session/)).toBe(1));
    fireEvent.click(button(way));
    if (next) await question(next);
    else await setupHasHidden();
    slow.answer(json({ purchaseId: "upg_1", url: "https://pay.test/x" }));
    await new Promise(requestAnimationFrame);
    expect(left).not.toHaveBeenCalled();
    expect(setupCheckout()).toBeNull();
  });

  it("says so when an earlier payment is still not confirmed after the last read", async () => {
    const api = await open();
    api.next("POST", /upgrade\/session/, () => json({ error: "processing" }, 409));
    fireEvent.click(plan(/Gold/));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.click(button("Continue to payment"));
    await vi.advanceTimersByTimeAsync(31_499);
    expect(screen.queryByText(/still not confirmed/)).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(screen.getByText(/still not confirmed/).closest('[role="alert"]')).toBeTruthy();
    expect(plan(/Gold/).checked).toBe(true);
  });

  it("says so under a refused last press too, when that is found while the press is out", async () => {
    const api = await open();
    const saved = held();
    api.next("POST", /upgrade\/session/, () => json({ error: "processing" }, 409));
    api.next("PUT", /onboarding/, saved.response);
    fireEvent.click(plan(/Gold/));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.click(button("Continue to payment"));
    await vi.advanceTimersByTimeAsync(31_000);
    fireEvent.click(plan(/Ivory/));
    fireEvent.click(button("Start with Ivory for free"));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(screen.queryByText(/still not confirmed/)).toBeNull();
    saved.answer(json({}, 500));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(screen.getByText(/still not confirmed/)).toBeTruthy();
    expect(screen.getByText(/That was not saved/).closest('[role="alert"]')).toBeTruthy();
    fireEvent.click(plan(/Gold/));
    api.next("POST", /upgrade\/session/, () => json({}, 502));
    fireEvent.click(button("Continue to payment"));
    await vi.advanceTimersByTimeAsync(100);
    expect(screen.queryByText(/That was not saved/)).toBeNull();
    expect(screen.getByText(/Could not start checkout/)).toBeTruthy();
  });

  it("lets another plan be pressed when the browser never left for Stripe's page", async () => {
    const api = await open();
    api.next("POST", /upgrade\/session/, () =>
      json({ purchaseId: "upg_1", url: "https://pay.test/x" }),
    );
    fireEvent.click(plan(/Gold/));
    fireEvent.click(button("Continue to payment"));
    await waitFor(() => expect(left).toHaveBeenCalled());
    expect(button("Opening checkout…").getAttribute("aria-busy")).toBe("true");
    fireEvent.click(plan(/Ivory/));
    fireEvent.click(await screen.findByRole("button", { name: "Start with Ivory for free" }));
    await setupHasHidden(SEALED_MS);
    expect(api.writes().at(-1)).toBe('PUT /weddings/wed_a/onboarding {"completed":true}');
  });

  it("says a refused checkout and keeps the plan chosen", async () => {
    const api = await open();
    api.next("POST", /upgrade\/session/, () => json({}, 502));
    fireEvent.click(plan(/Crimson/));
    fireEvent.click(button("Continue to payment"));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Could not start checkout. Please try again.",
    );
    expect(plan(/Crimson/).checked).toBe(true);
  });

  it("shows the plan when an earlier payment lands after a checkout refused as processing", async () => {
    const api = await open();
    api.next("POST", /upgrade\/session/, () => json({ error: "processing" }, 409));
    api.next("GET", /catalogue/, () => {
      api.change("wed_a", { tier: "gold" });
      return json({ tier: "gold", upgrades: [offer("crimson", 3000)] });
    });
    fireEvent.click(plan(/Gold/));
    fireEvent.click(button("Continue to payment"));
    expect(await screen.findByText(/Your previous payment is still being confirmed/)).toBeTruthy();
    await question("Your wedding is on Gold");
  });

  it("shows the plan a wedding already holds when a checkout is refused for it", async () => {
    const api = await open();
    api.next("POST", /upgrade\/session/, () => {
      api.change("wed_a", { tier: "gold" });
      return json({ error: "already_held" }, 409);
    });
    fireEvent.click(plan(/Gold/));
    fireEvent.click(button("Continue to payment"));
    await question("Your wedding is on Gold");
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it.each([
    ["cannot be read", () => json({}, 500), 0],
    ["finds the session expired", () => Promise.reject(new AuthExpiredError()), 1],
  ])("keeps the plan it holds when the list, read again, %s", async (_case, answer, logins) => {
    const api = await open();
    api.next("POST", /upgrade\/session/, () => {
      api.change("wed_a", { tier: "gold" });
      return json({ error: "already_held" }, 409);
    });
    api.next("GET", /^\/weddings$/, answer);
    fireEvent.click(plan(/Gold/));
    fireEvent.click(button("Continue to payment"));
    await question("Your wedding is on Gold");
    await waitFor(() => expect(api.count("GET", /^\/weddings$/)).toBe(2));
    await waitFor(() => expect(toLogin).toHaveBeenCalledTimes(logins));
    expect(screen.getAllByText("Gold plan")).toHaveLength(2);
  });

  it("shows the plan an accepted code gives, with no toast", async () => {
    const api = await open();
    api.next("POST", /unlock-code/, () => {
      api.change("wed_a", { tier: "crimson" });
      return json({ tier: "crimson" });
    });
    fireEvent.click(button("Have a code?"));
    fireEvent.input(await screen.findByRole("textbox", { name: "Code" }), {
      target: { value: "abcd" },
    });
    fireEvent.click(button("Use code"));
    await question("Your wedding is on Crimson");
    expect(screen.getByText(/Your code was accepted\./)).toBeTruthy();
    expect(screen.getAllByText("Crimson plan")).toHaveLength(2);
    expect(said).toEqual([]);
    expect(api.count("PUT", /onboarding/)).toBe(0);
    expect(api.count("GET", /^\/weddings$/)).toBe(1);
  });

  it("stays, with Ivory, when the prices cannot be read", async () => {
    const api = openPortal("/#/w/wed_a/setup/plan", { weddings: [inSetup("plan")] });
    api.next("GET", /catalogue/, () => json({}, 500));
    api.next("GET", /catalogue/, () => json({}, 500));
    await question("Which plan suits you?");
    expect(await screen.findByText(/other plans/)).toBeTruthy();
    expect(screen.getAllByRole("radio")).toHaveLength(1);
    expect(hash()).toBe("#/w/wed_a/setup/plan");
  });
});

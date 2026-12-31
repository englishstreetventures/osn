import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});
vi.mock("@shared/toast", async () => {
  const { toastMock } = await import("../test-support/mocks");
  return toastMock();
});
const navigateTo = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return { ...(await organiserApiMock()), navigateTo };
});

import WeddingPlan from "../../src/components/WeddingPlan";
import type { PlanUse } from "../../src/lib/plan-use";
import { type PaidTier, type Tier, TIER_LABEL } from "../../src/lib/tiers";
import { __resetUpgradeStore } from "../../src/lib/upgrade-store";
import { HELP_PLACE, WithHelp } from "../test-support/help";
import { authFetchMock, resetOrganiserMocks } from "../test-support/mocks";

const LIMITS = {
  ivory: { guests: 100, people: 6 },
  gold: { guests: 500, people: 15 },
  crimson: { guests: 1000, people: 40 },
};
const useOf = (tier: Tier, guests = 62, people = 4): PlanUse => ({
  tier,
  guests,
  people,
  limits: LIMITS,
});

const plan = () => screen.getByRole("region", { name: "Plan" });
const buttons = () =>
  within(plan())
    .queryAllByRole("button")
    .map((button) => button.textContent);
const headings = () =>
  within(plan())
    .queryAllByRole("heading", { level: 4 })
    .map((heading) => heading.textContent);

function show(
  tier: Tier,
  options: {
    use?: PlanUse | null;
    canManage?: boolean;
    onTierRaised?: (tier: PaidTier) => void;
  } = {},
) {
  const [held, setHeld] = createSignal(tier);
  render(() => (
    <WeddingPlan
      weddingId="wed_1"
      tier={held()}
      use={options.use === undefined ? useOf(tier) : options.use}
      canManage={options.canManage ?? true}
      onTierRaised={options.onTierRaised}
    />
  ));
  return {
    setHeld: (next: Tier) => {
      setHeld(next);
      flush();
    },
  };
}

afterEach(() => {
  cleanup();
  resetOrganiserMocks();
  navigateTo.mockReset();
  __resetUpgradeStore();
});

describe("what the plan offers an owner", () => {
  it("offers both higher plans on Ivory, lowest first, each with its limits, and a code", () => {
    show("ivory");
    expect(plan()).toHaveTextContent("This wedding is on Ivory.");
    expect(headings()).toEqual(["Gold", "Crimson"]);
    expect(buttons()).toEqual(["Upgrade to Gold", "Upgrade to Crimson", "Have a code?"]);
    expect(plan()).toHaveTextContent("Up to 500 guests and 15 people");
    expect(plan()).toHaveTextContent("Up to 1,000 guests and 40 people");
    expect(within(plan()).getByText("Seating chart")).toBeInTheDocument();
    expect(within(plan()).getByText("Your vendors in one place")).toBeInTheDocument();
  });

  it("offers Crimson alone on Gold, and a code", () => {
    show("gold");
    expect(headings()).toEqual(["Crimson"]);
    expect(buttons()).toEqual(["Upgrade to Crimson", "Have a code?"]);
    expect(plan()).not.toHaveTextContent("Up to 500 guests");
  });

  it("offers nothing on Crimson", () => {
    show("crimson");
    expect(plan()).toHaveTextContent("This wedding is on Crimson.");
    expect(headings()).toEqual([]);
    expect(buttons()).toEqual([]);
    expect(plan()).not.toHaveTextContent("An owner can upgrade this wedding.");
  });

  it("writes no price on the page", () => {
    show("ivory");
    expect(plan().textContent).not.toMatch(/[$€£]/);
    expect(authFetchMock).not.toHaveBeenCalled();
  });
});

describe("what is used", () => {
  it("counts the guests and the people against the wedding's own plan", () => {
    show("gold");
    expect(within(plan()).getByText("62 of 500 guests")).toBeInTheDocument();
    expect(within(plan()).getByText("4 of 15 people")).toBeInTheDocument();
    expect(plan()).toHaveTextContent("The first two owners don't count as people.");
  });

  it("groups the thousands", () => {
    show("crimson", { use: useOf("crimson", 1234, 40) });
    expect(within(plan()).getByText("1,234 of 1,000 guests")).toBeInTheDocument();
  });

  it("keeps the plan, the upgrades and the code when the counts are missing", () => {
    show("ivory", { use: null });
    expect(plan()).toHaveTextContent("This wedding is on Ivory.");
    expect(headings()).toEqual(["Gold", "Crimson"]);
    expect(buttons()).toEqual(["Upgrade to Gold", "Upgrade to Crimson", "Have a code?"]);
    expect(within(plan()).getByText("Seating chart")).toBeInTheDocument();
    expect(plan().textContent).not.toMatch(/ of |Up to|don't count/);
  });

  it("stands the same counts beside the new plan's limits when the tier rises, and asks for nothing", () => {
    const { setHeld } = show("gold");
    setHeld("crimson");
    expect(plan()).toHaveTextContent("This wedding is on Crimson.");
    expect(within(plan()).getByText("62 of 1,000 guests")).toBeInTheDocument();
    expect(within(plan()).getByText("4 of 40 people")).toBeInTheDocument();
    expect(buttons()).toEqual([]);
    expect(authFetchMock).not.toHaveBeenCalled();
  });
});

describe("a wedding over its plan's limit", () => {
  const GUESTS =
    "This wedding is over its plan's guest limit. Everyone keeps their place, but you can't add more.";
  const PEOPLE =
    "This wedding is over its plan's people limit. Everyone keeps their place, but you can't add more.";

  it.each([
    ["the guests", 140, 6, [GUESTS]],
    ["the people", 100, 9, [PEOPLE]],
    ["both", 140, 9, [GUESTS, PEOPLE]],
    ["neither, at exactly the limits", 100, 6, []],
  ])("says so for %s", (_which, guests, people, said) => {
    show("ivory", { use: useOf("ivory", guests, people) });
    const lines = within(plan())
      .queryAllByText(/over its plan's/)
      .map((line) => line.textContent?.replace(/^Warning: /, ""));
    expect(lines).toEqual(said);
    expect(within(plan()).queryAllByText(/^Warning:/)).toHaveLength(said.length);
  });
});

describe("asking for help from a limit", () => {
  const showWithHelp = (use: PlanUse, on?: boolean | null) => {
    const ask = vi.fn();
    render(() => (
      <WithHelp ask={ask} on={on}>
        <WeddingPlan weddingId="wed_1" tier="ivory" use={use} canManage={false} />
      </WithHelp>
    ));
    return ask;
  };

  it("offers it once, however many limits are passed", () => {
    const ask = showWithHelp(useOf("ivory", 140, 9));
    fireEvent.click(within(plan()).getByRole("button", { name: "Ask for help" }));
    expect(ask).toHaveBeenCalledWith({ ...HELP_PLACE, reason: "plan_full" });
  });

  it("offers nothing within the limits", () => {
    showWithHelp(useOf("ivory", 100, 6));
    expect(buttons()).toEqual([]);
  });

  it.each([false, null])("offers nothing past them while Help reads %s", (on) => {
    showWithHelp(useOf("ivory", 140, 9), on);
    expect(buttons()).toEqual([]);
  });
});

describe("a co-host", () => {
  it("reads the plan and both counts, with nothing to press, and who can upgrade", () => {
    show("ivory", { canManage: false });
    expect(plan()).toHaveTextContent("This wedding is on Ivory.");
    expect(within(plan()).getByText("62 of 100 guests")).toBeInTheDocument();
    expect(within(plan()).getByText("4 of 6 people")).toBeInTheDocument();
    expect(plan()).toHaveTextContent("An owner can upgrade this wedding.");
    expect(headings()).toEqual([]);
    expect(buttons()).toEqual([]);
  });

  it("is told of no upgrade on Crimson", () => {
    show("crimson", { canManage: false });
    expect(plan()).not.toHaveTextContent("An owner can upgrade this wedding.");
    expect(buttons()).toEqual([]);
  });
});

describe("raising the plan", () => {
  it("asks for the pressed plan's checkout, to come back to Settings", async () => {
    authFetchMock.mockImplementation(async (url: string) =>
      url.endsWith("/catalogue")
        ? Response.json({
            tier: "ivory",
            upgrades: (["gold", "crimson"] as const).map((tier) => ({
              tier,
              fromTier: "ivory",
              title: tier === "gold" ? "Gold" : "Crimson",
              blurb: "…",
              amountMinor: 100,
              currency: "AUD",
            })),
          })
        : Response.json({ purchaseId: "upg_1", url: "https://pay.test/cs_1" }),
    );
    show("ivory");
    fireEvent.click(within(plan()).getByRole("button", { name: "Upgrade to Crimson" }));
    const dialog = await screen.findByRole("dialog", { name: "Upgrade: Crimson" });
    const pay = within(dialog).getByRole("button", { name: "Continue to payment" });
    await waitFor(() => expect(pay).toBeEnabled());
    fireEvent.click(pay);
    await waitFor(() => expect(navigateTo).toHaveBeenCalledWith("https://pay.test/cs_1"));
    const [, init] = authFetchMock.mock.calls.at(-1) as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ tier: "crimson", module: "settings" });
  });

  it("hands up the tier a code gave", async () => {
    const onTierRaised = vi.fn();
    show("ivory", { onTierRaised });
    fireEvent.click(within(plan()).getByRole("button", { name: "Have a code?" }));
    fireEvent.input(screen.getByLabelText("Code"), { target: { value: "3f9a-0c1e" } });
    authFetchMock.mockResolvedValueOnce(Response.json({ tier: "gold" }));
    fireEvent.click(screen.getByRole("button", { name: "Use code" }));
    await waitFor(() => expect(onTierRaised).toHaveBeenCalledWith("gold"));
  });

  it("leaves the focus alone when the page opens on a wedding already on Crimson", async () => {
    show("crimson");
    flush();
    await Promise.resolve();
    expect(within(plan()).getByRole("heading", { name: "Plan" })).toBeInTheDocument();
    expect(document.body).toHaveFocus();
  });

  it("takes the focus once a code leaves nothing to offer, and at no other rise", async () => {
    const heading = () => within(plan()).getByRole("heading", { name: "Plan" });
    const useCode = async (gives: Tier) => {
      fireEvent.click(within(plan()).getByRole("button", { name: "Have a code?" }));
      fireEvent.input(screen.getByLabelText("Code"), { target: { value: "3f9a-0c1e" } });
      authFetchMock.mockResolvedValueOnce(Response.json({ tier: gives }));
      fireEvent.click(screen.getByRole("button", { name: "Use code" }));
      await waitFor(() => expect(plan()).toHaveTextContent(`on ${TIER_LABEL[gives]}.`));
    };
    const page = show("ivory", { onTierRaised: (tier) => page.setHeld(tier) });
    await useCode("gold");
    page.setHeld("crimson");
    expect(heading()).not.toHaveFocus();

    page.setHeld("gold");
    await useCode("crimson");
    await waitFor(() => expect(heading()).toHaveFocus());
  });
});

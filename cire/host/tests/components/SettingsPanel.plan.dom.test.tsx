import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});
vi.mock("@shared/toast", async () => {
  const { toastMock } = await import("../test-support/mocks");
  return toastMock();
});
vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

import SettingsPanel from "../../src/components/SettingsPanel";
import { __resetModuleRowsStore } from "../../src/lib/module-rows-store";
import { settingsAccessor } from "../../src/lib/settings-store";
import type { Tier } from "../../src/lib/tiers";
import { authFetchMock, resetOrganiserMocks, toastSuccess } from "../test-support/mocks";

const PROFILE = {
  id: "wed_1",
  slug: "aisha-and-ben",
  displayName: "Aisha & Ben",
  country: null,
  weddingMonth: null,
  weddingDate: null,
  guestCountEstimate: 120,
  currency: "AUD",
  budgetTotalMinor: null,
  rsvpDeadline: null,
  rsvpDeadlineTimezone: null,
  codeStyle: "secure",
};
const PLAN = {
  tier: "gold",
  guests: 62,
  people: 4,
  limits: {
    ivory: { guests: 100, people: 6 },
    gold: { guests: 500, people: 15 },
    crimson: { guests: 1000, people: 40 },
  },
};
const CODES = { href: "#/w/wed_1/invite/codes", onOpen: () => {} };

const region = (name: string) => screen.queryByRole("region", { name });

async function open(options: { body: unknown; tier?: Tier; canManage?: boolean }) {
  authFetchMock.mockResolvedValueOnce(Response.json(options.body));
  const onTierOutdated = vi.fn();
  render(() => (
    <SettingsPanel
      exportPage={{ href: "#/w/wed_1/settings/export", onOpen: () => {} }}
      weddingId="wed_1"
      tier={options.tier ?? "gold"}
      canManage={options.canManage ?? true}
      canEditRsvpDeadline
      codesPage={options.canManage === false ? undefined : CODES}
      onTierOutdated={onTierOutdated}
    />
  ));
  await screen.findByDisplayValue("Aisha & Ben");
  return { onTierOutdated };
}

afterEach(() => {
  cleanup();
  resetOrganiserMocks();
  __resetModuleRowsStore();
});

describe("Settings › Profile, the plan's counts", () => {
  it("asks for them with the settings, and caches the profile alone", async () => {
    await open({ body: { wedding: PROFILE, plan: PLAN } });
    expect(authFetchMock.mock.calls[0]![0]).toBe(
      "https://api.test/api/organiser/weddings/wed_1/settings?include=plan",
    );
    expect(region("Plan")).toHaveTextContent("62 of 500 guests");
    expect(region("Plan")).toHaveTextContent("4 of 15 people");
    expect(settingsAccessor("wed_1")()).toEqual(PROFILE);
  });

  it("counts from nought, as a new wedding has", async () => {
    await open({
      body: { wedding: PROFILE, plan: { ...PLAN, tier: "ivory", guests: 0, people: 0 } },
      tier: "ivory",
    });
    expect(region("Plan")).toHaveTextContent("0 of 100 guests");
    expect(region("Plan")).toHaveTextContent("0 of 6 people");
  });

  it("keeps them after a save, whose answer holds none", async () => {
    await open({ body: { wedding: PROFILE, plan: PLAN } });
    authFetchMock.mockResolvedValueOnce(
      Response.json({ wedding: { ...PROFILE, displayName: "Aisha & Benjamin" } }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Settings saved"));
    expect(screen.getByDisplayValue("Aisha & Benjamin")).toBeInTheDocument();
    expect(region("Plan")).toHaveTextContent("62 of 500 guests");
  });

  it("shows a co-host the plan and what is used of it, and no way to raise it", async () => {
    await open({ body: { wedding: PROFILE, plan: PLAN }, canManage: false });
    expect(region("Plan")).toHaveTextContent("This wedding is on Gold.");
    expect(region("Plan")).toHaveTextContent("62 of 500 guests");
    expect(within(region("Plan")!).queryAllByRole("button")).toEqual([]);
  });

  it.each<[string, unknown]>([
    ["no plan", undefined],
    ["null", null],
    ["a word", "gold"],
    ["an unknown tier", { ...PLAN, tier: "platinum" }],
    ["no guests", { ...PLAN, guests: undefined }],
    ["guests as a word", { ...PLAN, guests: "62" }],
    ["fewer than no guests", { ...PLAN, guests: -1 }],
    ["part of a person", { ...PLAN, people: 4.5 }],
    ["no limits", { ...PLAN, limits: undefined }],
    ["limits of null", { ...PLAN, limits: null }],
    ["one plan's limits null", { ...PLAN, limits: { ...PLAN.limits, gold: null } }],
    ["one plan's limits missing", { ...PLAN, limits: { ...PLAN.limits, crimson: undefined } }],
    [
      "a plan with no guest limit",
      { ...PLAN, limits: { ...PLAN.limits, ivory: { guests: null, people: 6 } } },
    ],
    [
      "a plan with no people limit",
      { ...PLAN, limits: { ...PLAN.limits, crimson: { guests: 1000 } } },
    ],
  ])("draws the plan without them for an answer with %s", async (_what, plan) => {
    const { onTierOutdated } = await open({ body: { wedding: PROFILE, plan } });
    expect(region("Plan")).toHaveTextContent("This wedding is on Gold.");
    expect(region("Plan")!.textContent).not.toMatch(/ of \d|Up to/);
    expect(screen.getByRole("button", { name: "Upgrade to Crimson" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Have a code?" })).toBeInTheDocument();
    expect(onTierOutdated).not.toHaveBeenCalled();
  });
});

describe("Settings › Profile, a plan the portal has not heard of yet", () => {
  it.each([
    ["higher", "crimson", 1],
    ["lower", "ivory", 1],
    ["the same", "gold", 0],
  ])("says the tier is out of date when the API's is %s", async (_which, tier, times) => {
    const { onTierOutdated } = await open({ body: { wedding: PROFILE, plan: { ...PLAN, tier } } });
    expect(onTierOutdated).toHaveBeenCalledTimes(times);
  });
});

describe("Settings › Profile, closed before its answer", () => {
  it("does not say the tier is out of date", async () => {
    let answer!: (response: Response) => void;
    authFetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (answer = resolve)));
    const onTierOutdated = vi.fn();
    const { unmount } = render(() => (
      <SettingsPanel
        exportPage={{ href: "#/w/wed_1/settings/export", onOpen: () => {} }}
        weddingId="wed_1"
        tier="gold"
        canManage
        onTierOutdated={onTierOutdated}
      />
    ));
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(1));
    unmount();
    answer(Response.json({ wedding: PROFILE, plan: { ...PLAN, tier: "crimson" } }));
    await waitFor(() => expect(settingsAccessor("wed_1")()).toEqual(PROFILE));
    await Promise.resolve();
    expect(onTierOutdated).not.toHaveBeenCalled();
  });
});

describe("Settings › Profile, the household codes", () => {
  it("names the style above the plan, with an owner's way to change it", async () => {
    await open({ body: { wedding: PROFILE, plan: PLAN } });
    expect(region("Household codes")).toHaveTextContent("Secure.");
    expect(screen.getByRole("link", { name: "Change the codes' style" })).toHaveAttribute(
      "href",
      CODES.href,
    );
    expect(
      region("Household codes")!.compareDocumentPosition(region("Plan")!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("shows a co-host the style and no way to change it", async () => {
    await open({ body: { wedding: PROFILE, plan: PLAN }, canManage: false });
    expect(region("Household codes")).toHaveTextContent("Secure.");
    expect(screen.queryByRole("link", { name: "Change the codes' style" })).toBeNull();
  });

  it("draws nothing of them for an API that does not say", async () => {
    const { codeStyle: _style, ...older } = PROFILE;
    await open({ body: { wedding: older } });
    expect(region("Plan")).toBeInTheDocument();
    expect(region("Household codes")).toBeNull();
  });
});

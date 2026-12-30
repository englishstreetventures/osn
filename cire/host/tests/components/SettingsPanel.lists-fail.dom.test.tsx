import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
vi.mock("../../src/components/PlaceFields", () => {
  throw new Error("Failed to fetch dynamically imported module");
});

import SettingsPanel from "../../src/components/SettingsPanel";
import { __resetHostsCache, setFreshHosts } from "../../src/lib/hosts-store";
import { authFetchMock, resetOrganiserMocks } from "../test-support/mocks";

const PROFILE = {
  id: "wed_1",
  slug: "aisha-and-ben",
  displayName: "Aisha & Ben",
  country: "GB",
  weddingMonth: "2099-03",
  weddingDate: "2099-03-01",
  guestCountEstimate: 120,
  currency: "GBP",
  budgetTotalMinor: null,
  rsvpDeadline: null,
  rsvpDeadlineTimezone: null,
};

beforeEach(() => setFreshHosts("wed_1", []));

afterEach(() => {
  cleanup();
  resetOrganiserMocks();
  __resetHostsCache();
});

const RELOAD = /did not load. Reload the page/;
const text = (name: string) => screen.findByRole<HTMLInputElement>("textbox", { name });

async function open(canManage: boolean) {
  authFetchMock.mockResolvedValueOnce(
    new Response(JSON.stringify({ wedding: PROFILE }), {
      headers: { "Content-Type": "application/json" },
    }),
  );
  render(() => (
    <SettingsPanel
      exportPage={{ href: "#/w/wed_1/settings/export", onOpen: () => {} }}
      weddingId="wed_1"
      tier="gold"
      canManage={canManage}
    />
  ));
  await screen.findByDisplayValue("Aisha & Ben");
}

describe("Settings, where the lists of countries and currencies did not load", () => {
  it("tells an owner to reload, and shows both in words", async () => {
    await open(true);
    expect(await screen.findByText(RELOAD)).toBeTruthy();
    expect((await text("Where you are based")).value).toBe("United Kingdom");
    expect((await text("Currency")).value).toBe("GBP British Pound");
  });

  it("tells a co-host nothing of it, and shows both in words", async () => {
    await open(false);
    expect((await text("Where you are based")).value).toBe("United Kingdom");
    expect((await text("Currency")).value).toBe("GBP British Pound");
    await expect(import("../../src/components/PlaceFields")).rejects.toBeInstanceOf(Error);
    expect(screen.queryByText(RELOAD)).toBeNull();
  });
});

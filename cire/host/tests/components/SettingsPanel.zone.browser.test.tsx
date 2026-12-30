import { epochMillisecondsToLocalIso, isoToEpochMilliseconds } from "@shared/temporal/iso";
import { cleanup, screen } from "@tools/solid-testing";
import { afterEach, expect, it, vi } from "vitest";
import { cdp, page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "usr_1" }),
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

const zone = (timezoneId: string) => cdp().send("Emulation.setTimezoneOverride", { timezoneId });

afterEach(async () => {
  cleanup();
  await zone("");
});

it("gives guests' last day to reply as chosen, to a host west of Greenwich", async () => {
  await zone("America/Los_Angeles");
  const { renderOrganiserPage, routeFetch } = await import("../test-support/organiser-page");
  await page.viewport(1280, 800);
  routeFetch(authFetch, {
    settings: {
      wedding: {
        id: "wed_1",
        slug: "rosa-and-viktor",
        displayName: "Rosa & Viktor",
        country: "US",
        weddingMonth: "2099-06",
        weddingDate: "2099-06-01",
        guestCountEstimate: 120,
        currency: "USD",
        budgetTotalMinor: null,
        rsvpDeadline: "2099-05-01",
        rsvpDeadlineTimezone: "America/Los_Angeles",
      },
    },
  });
  renderOrganiserPage({ module: "settings", sub: "wedding" });
  expect(epochMillisecondsToLocalIso(isoToEpochMilliseconds("2099-05-01T00:00:00Z"))).toBe(
    "2099-04-30T17:00:00.000",
  );
  expect(await screen.findByText("RSVP by Friday 1 May")).toBeVisible();
});

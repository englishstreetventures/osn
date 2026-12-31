import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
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

import RemintPanel from "../../src/components/RemintPanel";
import {
  __resetGuestsCache,
  ensureGuestsLoaded,
  hasCachedGuests,
  type OrganiserGuestRow,
} from "../../src/lib/guests-store";
import {
  __resetHouseholdsCache,
  ensureHouseholdsLoaded,
  hasCachedHouseholds,
  type OrganiserHouseholdRow,
} from "../../src/lib/households-store";
import { ensureRsvpsLoaded, hasTableRsvps } from "../../src/lib/rsvps-store";
import {
  authFetchMock,
  redirectSpy,
  resetOrganiserMocks,
  toastError,
  toastSuccess,
} from "../test-support/mocks";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const household = (over: Partial<OrganiserHouseholdRow>): OrganiserHouseholdRow => ({
  familyId: "fam_a",
  publicId: "SHARMA-WIDGET-AB3K9-X7QPM",
  familyName: "Sharma",
  guestCount: 2,
  codeSharedAt: null,
  firstOpenedAt: null,
  deactivatedAt: null,
  ...over,
});

const HOUSEHOLDS = [
  household({}),
  household({
    familyId: "fam_b",
    publicId: "JONES-KITE-77Q2",
    guestCount: 1,
    codeSharedAt: 1_700_000_000_000,
  }),
];

const OPENED_ONLY_HOUSEHOLDS = [
  household({}),
  household({
    familyId: "fam_b",
    publicId: "JONES-KITE-77Q2",
    guestCount: 1,
    firstOpenedAt: 1_700_000_500_000,
  }),
];

describe("RemintPanel", () => {
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
    __resetGuestsCache();
    __resetHouseholdsCache();
  });

  async function warmRosters() {
    await ensureGuestsLoaded("wed_a", async () => [] as OrganiserGuestRow[]);
    await ensureHouseholdsLoaded("wed_a", async () => HOUSEHOLDS);
  }

  function serve(households: OrganiserHouseholdRow[], remint?: Response) {
    authFetchMock.mockImplementation(async (url: string) =>
      url.endsWith("/remint") ? (remint ?? json({}, 500)) : json(households),
    );
  }

  async function remintWith(answer: Response) {
    serve(HOUSEHOLDS, answer);
    render(() => <RemintPanel weddingId="wed_a" />);
    const remintBtn = await waitFor(() => {
      const btn = screen.getByRole("button", { name: /Re-mint all codes/i });
      expect((btn as HTMLButtonElement).disabled).toBe(false);
      return btn;
    });
    fireEvent.click(remintBtn);
    await waitFor(() => expect(hasCachedHouseholds("wed_a")).toBe(true));
    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Yes, re-mint/i })));
  }

  it("recommends the secure style and not the simple one", async () => {
    serve(HOUSEHOLDS);
    render(() => <RemintPanel weddingId="wed_a" />);
    const words = async (style: RegExp) =>
      (await screen.findByRole("radio", { name: style })).closest("label")?.textContent;
    expect(await words(/^Secure/)).toMatch(/harder to guess\. Recommended\.$/);
    expect(await words(/^Simple/)).not.toContain("Recommended");
  });

  it("sends the cached rosters back to the server once the codes change", async () => {
    await warmRosters();
    await ensureRsvpsLoaded("wed_a", async () => ({ events: [], withBadges: true }));

    await remintWith(json({ codeStyle: "simple", reminted: 2 }));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    expect(hasCachedGuests("wed_a")).toBe(false);
    expect(hasCachedHouseholds("wed_a")).toBe(false);
    expect(hasTableRsvps("wed_a")).toBe(false);
  });

  it("keeps the cached rosters when the re-mint is refused", async () => {
    await warmRosters();

    await remintWith(json({ error: "forbidden" }, 403));

    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(hasCachedGuests("wed_a")).toBe(true);
    expect(hasCachedHouseholds("wed_a")).toBe(true);
  });

  it("says some codes may have changed when the refusal is a page and not an answer", async () => {
    await remintWith(new Response("<h1>Bad gateway</h1>", { status: 502 }));
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Some codes may have changed. Check them under “Invite message”, or re-mint again.",
      ),
    );
  });

  it("says another change is being saved, and keeps the cached rosters, when that is why the re-mint was refused", async () => {
    await warmRosters();

    await remintWith(json({ error: "Busy", reason: "change_in_progress" }, 409));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Another change is being saved. Try again in a moment.",
      ),
    );
    expect(hasCachedGuests("wed_a")).toBe(true);
    expect(hasCachedHouseholds("wed_a")).toBe(true);
  });

  it("counts an OPENED (but never-copied) household toward the already-sent warning", async () => {
    serve(OPENED_ONLY_HOUSEHOLDS);
    render(() => <RemintPanel weddingId="wed_a" />);

    const remintBtn = await waitFor(() => {
      const btn = screen.getByRole("button", { name: /Re-mint all codes/i });
      expect((btn as HTMLButtonElement).disabled).toBe(false);
      return btn;
    });
    fireEvent.click(remintBtn);

    await waitFor(() =>
      expect(screen.getByText(/1 household has already been sent its code/i)).toBeTruthy(),
    );
  });

  it("does not POST until the organiser confirms", async () => {
    serve(HOUSEHOLDS);
    render(() => <RemintPanel weddingId="wed_a" />);

    const remintBtn = await waitFor(() => {
      const btn = screen.getByRole("button", { name: /Re-mint all codes/i });
      expect((btn as HTMLButtonElement).disabled).toBe(false);
      return btn;
    });
    fireEvent.click(remintBtn);
    await waitFor(() => expect(screen.getByRole("button", { name: /Yes, re-mint/i })).toBeTruthy());

    expect(
      authFetchMock.mock.calls.some(
        (c) => String(c[0]) === "https://api.test/api/organiser/weddings/wed_a/remint",
      ),
    ).toBe(false);
  });

  it("sends the chosen 'secure' style when selected", async () => {
    serve(HOUSEHOLDS, json({ codeStyle: "secure", reminted: 2 }));
    render(() => <RemintPanel weddingId="wed_a" />);
    await waitFor(() => {
      const btn = screen.getByRole("button", { name: /Re-mint all codes/i });
      expect((btn as HTMLButtonElement).disabled).toBe(false);
    });

    fireEvent.click(screen.getByRole("radio", { name: /Secure/i }));
    fireEvent.click(screen.getByRole("button", { name: /Re-mint all codes/i }));
    fireEvent.click(screen.getByRole("button", { name: /Yes, re-mint/i }));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    const remintCall = authFetchMock.mock.calls.find(
      (c) => String(c[0]) === "https://api.test/api/organiser/weddings/wed_a/remint",
    );
    expect(JSON.parse(String((remintCall![1] as RequestInit).body)).codeStyle).toBe("secure");
  });

  it.each([
    ["throws that the session expired", () => Promise.reject(new Error("AuthExpiredError"))],
    ["answers 401", async () => json({ error: "unauthorized" }, 401)],
  ])("sends them to sign in when its own read %s", async (_how, read) => {
    authFetchMock.mockImplementation(read);
    render(() => <RemintPanel weddingId="wed_a" />);
    await waitFor(() => expect(redirectSpy).toHaveBeenCalledTimes(1));
  });
});

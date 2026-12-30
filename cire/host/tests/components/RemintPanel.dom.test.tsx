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

const GUESTS = [
  {
    familyId: "fam_a",
    publicId: "SHARMA-WIDGET-AB3K9-X7QPM",
    codeSharedAt: null,
    firstOpenedAt: null,
  },
  {
    familyId: "fam_a",
    publicId: "SHARMA-WIDGET-AB3K9-X7QPM",
    codeSharedAt: null,
    firstOpenedAt: null,
  },
  {
    familyId: "fam_b",
    publicId: "JONES-KITE-77Q2",
    codeSharedAt: 1_700_000_000_000,
    firstOpenedAt: null,
  },
];

const OPENED_ONLY_GUESTS = [
  {
    familyId: "fam_a",
    publicId: "SHARMA-WIDGET-AB3K9-X7QPM",
    codeSharedAt: null,
    firstOpenedAt: null,
  },
  {
    familyId: "fam_b",
    publicId: "JONES-KITE-77Q2",
    codeSharedAt: null,
    firstOpenedAt: 1_700_000_500_000,
  },
];

describe("RemintPanel", () => {
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
    __resetGuestsCache();
    __resetHouseholdsCache();
  });

  async function warmRosters() {
    await ensureGuestsLoaded("wed_a", async () => GUESTS as unknown as OrganiserGuestRow[]);
    await ensureHouseholdsLoaded("wed_a", async () => [] as OrganiserHouseholdRow[]);
  }

  async function remintWith(answer: Response) {
    authFetchMock.mockResolvedValueOnce(json(GUESTS));
    render(() => <RemintPanel weddingId="wed_a" />);
    const remintBtn = await waitFor(() => {
      const btn = screen.getByRole("button", { name: /Re-mint all codes/i });
      expect((btn as HTMLButtonElement).disabled).toBe(false);
      return btn;
    });
    fireEvent.click(remintBtn);
    authFetchMock.mockResolvedValueOnce(answer);
    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Yes, re-mint/i })));
  }

  it("recommends the secure style and not the simple one", async () => {
    authFetchMock.mockResolvedValueOnce(json(GUESTS));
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

    await remintWith(json({ error: "Could not re-mint codes" }, 500));

    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(hasCachedGuests("wed_a")).toBe(true);
    expect(hasCachedHouseholds("wed_a")).toBe(true);
  });

  it("asks to try again when the refusal is a page and not an answer", async () => {
    await remintWith(new Response("<h1>Bad gateway</h1>", { status: 502 }));
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Could not re-mint the codes. Please try again."),
    );
  });

  it("says another change is being saved when that is why the re-mint was refused", async () => {
    await remintWith(json({ error: "Busy", reason: "change_in_progress" }, 409));
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Another change is being saved. Try again in a moment.",
      ),
    );
  });

  it("counts an OPENED (but never-copied) household toward the already-sent warning", async () => {
    authFetchMock.mockResolvedValueOnce(json(OPENED_ONLY_GUESTS));
    render(() => <RemintPanel weddingId="wed_a" />);

    const remintBtn = await waitFor(() => {
      const btn = screen.getByRole("button", { name: /Re-mint all codes/i });
      expect((btn as HTMLButtonElement).disabled).toBe(false);
      return btn;
    });
    fireEvent.click(remintBtn);

    await waitFor(() =>
      expect(screen.getByText(/1 household has already been sent their code/i)).toBeTruthy(),
    );
  });

  it("does not POST until the organiser confirms", async () => {
    authFetchMock.mockResolvedValueOnce(json(GUESTS));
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
    authFetchMock.mockResolvedValueOnce(json(GUESTS));
    render(() => <RemintPanel weddingId="wed_a" />);
    await waitFor(() => {
      const btn = screen.getByRole("button", { name: /Re-mint all codes/i });
      expect((btn as HTMLButtonElement).disabled).toBe(false);
    });

    fireEvent.click(screen.getByRole("radio", { name: /Secure/i }));
    fireEvent.click(screen.getByRole("button", { name: /Re-mint all codes/i }));
    authFetchMock.mockResolvedValueOnce(json({ codeStyle: "secure", reminted: 2 }));
    fireEvent.click(screen.getByRole("button", { name: /Yes, re-mint/i }));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    const remintCall = authFetchMock.mock.calls.find(
      (c) => String(c[0]) === "https://api.test/api/organiser/weddings/wed_a/remint",
    );
    expect(JSON.parse(String((remintCall![1] as RequestInit).body)).codeStyle).toBe("secure");
  });
});

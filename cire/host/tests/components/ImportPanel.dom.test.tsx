import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const redirectToLoginMock = vi.hoisted(() => vi.fn());

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});

vi.mock("../../src/lib/api", async () => {
  const actual = await vi.importActual<typeof import("../../src/lib/api")>("../../src/lib/api");
  return {
    ...actual,
    apiUrl: (path: string) => `https://api.test${path}`,
    isAuthExpired: (err: unknown) => String(err).includes("AuthExpiredError"),
    redirectToLogin: redirectToLoginMock,
  };
});

const invalidateEventsMock = vi.hoisted(() => vi.fn());
const invalidateGuestsMock = vi.hoisted(() => vi.fn());
const invalidateHouseholdsMock = vi.hoisted(() => vi.fn());

vi.mock("../../src/lib/events-store", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  invalidateEvents: invalidateEventsMock,
}));
vi.mock("../../src/lib/guests-store", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  invalidateGuests: invalidateGuestsMock,
}));
vi.mock("../../src/lib/households-store", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  invalidateHouseholds: invalidateHouseholdsMock,
}));

const scheduleChangedMock = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/schedule-changed", () => ({ scheduleChanged: scheduleChangedMock }));

import ImportPanel from "../../src/components/ImportPanel";
import { resetImportHelpSeen } from "../../src/lib/import-help";
import { ensureRsvpsLoaded, hasTableRsvps } from "../../src/lib/rsvps-store";
import { HELP_PLACE, WithHelp } from "../test-support/help";
import { authFetchMock, resetOrganiserMocks } from "../test-support/mocks";

const createdBlobs: Blob[] = [];
let revoked: string[] = [];
const realCreate = URL.createObjectURL;
const realRevoke = URL.revokeObjectURL;

beforeEach(() => {
  createdBlobs.length = 0;
  revoked = [];
  resetImportHelpSeen();
  URL.createObjectURL = (blob: Blob) => {
    createdBlobs.push(blob);
    return `blob:mock/${createdBlobs.length}`;
  };
  URL.revokeObjectURL = (url: string) => {
    revoked.push(url);
  };
});

afterEach(() => {
  cleanup();
  resetOrganiserMocks();
  redirectToLoginMock.mockReset();
  invalidateEventsMock.mockReset();
  invalidateGuestsMock.mockReset();
  invalidateHouseholdsMock.mockReset();
  scheduleChangedMock.mockReset();
  URL.createObjectURL = realCreate;
  URL.revokeObjectURL = realRevoke;
});

async function blobText(blob: Blob): Promise<string> {
  if (typeof blob.text === "function") return blob.text();
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(String(reader.result ?? "")));
    reader.readAsText(blob);
  });
}

function csvFile(name: string, body = "x") {
  return new File([body], name, { type: "text/csv" });
}

function choose(file: File) {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  fireEvent.change(input);
}

const SHEET = { guestsCsv: "x" };

const previewsSent = () =>
  authFetchMock.mock.calls
    .filter(([url]) => String(url).endsWith("/changes/preview"))
    .map(([, init]) => JSON.parse((init as { body: string }).body) as unknown);

const previewButton = () => screen.getByRole("button", { name: /^preview$/i }) as HTMLButtonElement;

describe("ImportPanel — one sheet per module", () => {
  it("offers only the events sheet in the events module", () => {
    render(() => <ImportPanel weddingId="wed_a" kind="events" />);
    expect(document.querySelectorAll('input[type="file"]')).toHaveLength(1);
    expect(screen.getByText("events.csv")).toBeTruthy();
    expect(screen.queryByText("guests.csv")).toBeNull();
    expect(screen.getByRole("button", { name: /download events template/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /download guests template/i })).toBeNull();
  });

  it("offers only the guests sheet in the guests module", () => {
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    expect(document.querySelectorAll('input[type="file"]')).toHaveLength(1);
    expect(screen.getByText("guests.csv")).toBeTruthy();
    expect(screen.queryByText("events.csv")).toBeNull();
    expect(screen.getByRole("button", { name: /download guests template/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /download events template/i })).toBeNull();
  });

  it("shows only that sheet's guidance — no sheet toggle to get lost in", () => {
    render(() => <ImportPanel weddingId="wed_a" kind="events" />);
    expect(screen.queryByRole("tablist", { name: /choose a sheet/i })).toBeNull();
    const body = document.body.textContent ?? "";
    expect(body).toContain("One row per event.");
    expect(body).not.toContain("One row per guest.");
  });

  it("keeps the events-before-guests ordering note on the guests sheet, where it applies", () => {
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    const body = (document.body.textContent ?? "").toLowerCase();
    expect(body).toContain("events first");
    expect(body).toContain("before the guests sheet");
  });
});

describe("ImportPanel — CSV format help", () => {
  const helpDetails = () =>
    [...document.querySelectorAll("details")].find((d) =>
      /csv format/i.test(d.querySelector("summary")?.textContent ?? ""),
    )!;
  const helpGlow = () => helpDetails().parentElement!;

  it("opens itself — and glows — the FIRST time an organiser meets it", () => {
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    expect(helpDetails().open).toBe(true);
    expect(helpGlow().className).toContain("attention-glow");
  });

  it("starts collapsed and quiet on every visit after that", () => {
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    cleanup();
    render(() => <ImportPanel weddingId="wed_a" kind="events" />);
    expect(helpDetails().open).toBe(false);
    expect(helpGlow().className).not.toContain("attention-glow");
  });

  it("drops the glow as soon as the disclosure is touched", () => {
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    fireEvent.click(helpDetails().querySelector("summary")!);
    expect(helpGlow().className).not.toContain("attention-glow");
  });

  it("does not mistake its own opening for a touch", () => {
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    fireEvent(helpDetails(), new Event("toggle"));
    expect(helpGlow().className).toContain("attention-glow");
  });

  it("renders the key exactly once", () => {
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    const keys = [...document.querySelectorAll("*")].filter(
      (el) => el.children.length === 0 && /^Key$/.test((el.textContent ?? "").trim()),
    );
    expect(keys.length).toBe(1);
  });

  it("marks mandatory columns by more than colour, in ink strong enough to read", () => {
    render(() => <ImportPanel weddingId="wed_a" kind="events" />);
    const chip = [...document.querySelectorAll("code")].find((c) =>
      (c.textContent ?? "").startsWith("Event Name"),
    )!;
    expect(chip.className).toContain("text-gold-ink");
    expect(chip.className).not.toContain("text-gold-dim");
    expect(chip.textContent).toContain("*");
    expect(chip.querySelector(".sr-only")?.textContent).toMatch(/mandatory/i);

    const optional = [...document.querySelectorAll("code")].find(
      (c) => (c.textContent ?? "").trim() === "Location",
    )!;
    expect(optional.textContent).not.toContain("*");
    expect(optional.querySelector(".sr-only")).toBeNull();
  });

  it("documents the events timestamp + dress-code palette formats", () => {
    render(() => <ImportPanel weddingId="wed_a" kind="events" />);
    const body = document.body.textContent ?? "";
    expect(body).toContain("2026-11-14T15:00");
    expect(body).not.toContain("2026-11-14T15:00+");
    expect(body).toContain("DisplayName:#RGB");
  });
});

describe("ImportPanel — single-sheet uploads", () => {
  function previewBody(): Record<string, unknown> {
    return JSON.parse(String(authFetchMock.mock.calls[0]![1].body)) as Record<string, unknown>;
  }

  const previewResponse = (scope: string) =>
    new Response(
      JSON.stringify({
        changeId: "chg_1",
        scope,
        warnings: [],
        plan: {
          eventCreates: [],
          eventUpdates: [],
          eventRemoves: [],
          familyCreates: [],
          familyRemoves: [],
          guestCreates: [],
          guestUpdates: [],
          guestRemoves: [],
          eventLinkCreates: [],
          eventLinkRemoves: [],
          warnings: [],
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );

  it("posts only eventsCsv from the events module", async () => {
    authFetchMock.mockResolvedValueOnce(previewResponse("events"));
    render(() => <ImportPanel weddingId="wed_a" kind="events" />);
    choose(csvFile("events.csv", "Event Name,Start,Timezone\r\n"));
    fireEvent.click(previewButton());

    await waitFor(() => expect(authFetchMock).toHaveBeenCalled());
    const body = previewBody();
    expect(body).toHaveProperty("eventsCsv");
    expect(body).not.toHaveProperty("guestsCsv");
  });

  it("posts only guestsCsv from the guests module", async () => {
    authFetchMock.mockResolvedValueOnce(previewResponse("guests"));
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    choose(csvFile("guests.csv", "Family ID,Family Name\r\n"));
    fireEvent.click(previewButton());

    await waitFor(() => expect(authFetchMock).toHaveBeenCalled());
    const body = previewBody();
    expect(body).toHaveProperty("guestsCsv");
    expect(body).not.toHaveProperty("eventsCsv");
  });

  it("keeps Preview disabled until a sheet is chosen", () => {
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    expect(previewButton().disabled).toBe(true);
    choose(csvFile("guests.csv"));
    expect(previewButton().disabled).toBe(false);
  });

  it("names the half this upload leaves alone", () => {
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    choose(csvFile("guests.csv"));
    expect(document.body.textContent ?? "").toMatch(/events won't be touched/i);
  });

  it("names the other half in the events module too", () => {
    render(() => <ImportPanel weddingId="wed_a" kind="events" />);
    choose(csvFile("events.csv"));
    expect(document.body.textContent ?? "").toMatch(/guest list won't be touched/i);
  });

  it.each([
    { kind: "guests", other: "events" },
    { kind: "events", other: "guests" },
  ] as const)(
    "says so when the server reports a wider scope than the $kind module's",
    async ({ kind, other }) => {
      authFetchMock.mockResolvedValueOnce(previewResponse(other));
      render(() => <ImportPanel weddingId="wed_a" kind={kind} />);
      choose(csvFile(`${kind}.csv`));
      fireEvent.click(previewButton());

      const notice = await waitFor(() => screen.getByText(/this change covers more than your/i));
      expect(notice.textContent).toContain(`This change covers more than your ${kind}`);
      expect(notice.textContent).toContain(`the server reports a scope of “${other}”`);
    },
  );

  it("asks for the email attestation afresh on each preview, never ticked for the organiser", async () => {
    const attesting = async () => {
      const res = previewResponse("guests");
      const body = (await res.json()) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...body, emailAttestations: 2 }), { status: 200 });
    };
    authFetchMock.mockImplementation(attesting);
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    choose(csvFile("guests.csv"));
    fireEvent.click(previewButton());

    const apply = () => screen.getByRole("button", { name: "Apply import" }) as HTMLButtonElement;
    const tick = () => screen.getByRole("checkbox") as HTMLInputElement;
    await waitFor(() => expect(apply()).toBeTruthy());
    expect([tick().checked, apply().disabled]).toEqual([false, true]);

    fireEvent.click(tick());
    await waitFor(() => expect(apply().disabled).toBe(false));

    fireEvent.click(previewButton());
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect([tick().checked, apply().disabled]).toEqual([false, true]));
  });

  it("Remove clears the chosen sheet and any preview computed from it", async () => {
    authFetchMock.mockResolvedValueOnce(previewResponse("guests"));
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    choose(csvFile("guests.csv"));
    fireEvent.click(previewButton());
    await waitFor(() => expect(screen.getByText(/diff preview/i)).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: /remove guests\.csv/i }));
    expect(screen.queryByText(/diff preview/i)).toBeNull();
    expect(previewButton().disabled).toBe(true);
  });

  it("drops a standing preview when a DIFFERENT file is picked (S-M1)", async () => {
    authFetchMock.mockResolvedValueOnce(previewResponse("guests"));
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    choose(csvFile("guests-old.csv"));
    fireEvent.click(previewButton());
    await waitFor(() => expect(screen.getByText(/diff preview/i)).toBeTruthy());

    choose(csvFile("guests-new.csv"));
    expect(screen.queryByText(/diff preview/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /apply import/i })).toBeNull();
    expect(previewButton().disabled).toBe(false);
  });

  it("refuses an oversized file before reading or uploading it (S-L1)", () => {
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    const tooBig = csvFile("huge.csv");
    Object.defineProperty(tooBig, "size", { value: 2 * 1024 * 1024 });
    choose(tooBig);
    fireEvent.click(previewButton());

    expect(screen.getByText(/limit is 1 MB per import/i)).toBeTruthy();
    expect(authFetchMock).not.toHaveBeenCalled();
  });

  it("fails before the network when the file can't be read (T-S3)", async () => {
    const RealFileReader = globalThis.FileReader;
    class FailingReader extends RealFileReader {
      override readAsText() {
        setTimeout(() => this.dispatchEvent(new Event("error")), 0);
      }
    }
    vi.stubGlobal("FileReader", FailingReader);
    try {
      render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
      choose(csvFile("guests.csv"));
      fireEvent.click(previewButton());

      await waitFor(() => expect(screen.getByText(/couldn't be read/i)).toBeTruthy());
      expect(authFetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("errors when no sheet is chosen", () => {
    render(() => <ImportPanel weddingId="wed_a" kind="events" />);
    fireEvent.submit(document.querySelector("form")!);
    expect(screen.getByText(/choose an? events\.csv file/i)).toBeTruthy();
    expect(authFetchMock).not.toHaveBeenCalled();
  });
});

describe("ImportPanel — surfacing import failures", () => {
  it("renders the row, column, sheet and fix hint from a 422 — not the bare error", async () => {
    authFetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: "Malformed spreadsheet",
          reason: "Start must be an ISO-8601 timestamp",
          row: 4,
          column: 2,
          sheet: "events",
        }),
        { status: 422, headers: { "Content-Type": "application/json" } },
      ),
    );
    render(() => (
      <WithHelp ask={() => {}}>
        <ImportPanel weddingId="wed_a" kind="events" />
      </WithHelp>
    ));
    choose(csvFile("events_export.csv", "Event Name,Start,Timezone\r\n"));
    fireEvent.click(previewButton());

    await waitFor(() => expect(document.body.textContent).toMatch(/row 4/i));
    expect(screen.queryByRole("button", { name: "Ask for help" })).toBeNull();
    const body = document.body.textContent ?? "";
    expect(body).toContain("column 2");
    expect(body).toContain("events sheet");
    expect(body).toContain("2026-11-14T15:00");
    expect(body).not.toContain("2026-11-14T15:00+");
    expect(body).not.toMatch(/^Malformed spreadsheet$/m);
  });

  it("formats an APPLY failure too, not just a preview failure", async () => {
    authFetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            changeId: "chg_1",
            scope: "guests",
            warnings: [],
            plan: {
              eventCreates: [],
              eventUpdates: [],
              eventRemoves: [],
              familyCreates: [],
              familyRemoves: [],
              guestCreates: [],
              guestUpdates: [],
              guestRemoves: [],
              eventLinkCreates: [],
              eventLinkRemoves: [],
              warnings: [],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "payment_required", limit: 100, current: 98 }), {
          status: 402,
          headers: { "Content-Type": "application/json" },
        }),
      );

    const ask = vi.fn();
    render(() => (
      <WithHelp ask={ask}>
        <ImportPanel weddingId="wed_a" kind="guests" />
      </WithHelp>
    ));
    choose(csvFile("guests.csv"));
    fireEvent.click(previewButton());
    await waitFor(() => expect(screen.getByText(/diff preview/i)).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: /apply import/i }));
    await waitFor(() => expect(document.body.textContent).toMatch(/limit of 100 guests/i));
    expect(document.body.textContent).not.toMatch(/payment_required/);
    fireEvent.click(screen.getByRole("button", { name: "Ask for help" }));
    expect(ask).toHaveBeenCalledWith({ ...HELP_PLACE, reason: "plan_full" });
    expect(screen.getByRole("button", { name: /apply import/i })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/may already be saved/);
    expect(invalidateEventsMock).not.toHaveBeenCalled();
    expect(invalidateGuestsMock).not.toHaveBeenCalled();
    expect(invalidateHouseholdsMock).not.toHaveBeenCalled();
  });

  describe("an apply refused after its preview", () => {
    const jsonResponse = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    const preview = {
      changeId: "chg_1",
      scope: "guests",
      warnings: [],
      plan: {
        eventCreates: [],
        eventUpdates: [],
        eventRemoves: [],
        familyCreates: [],
        familyRemoves: [],
        guestCreates: [],
        guestUpdates: [],
        guestRemoves: [],
        eventLinkCreates: [],
        eventLinkRemoves: [],
        warnings: [],
      },
    };

    async function applyRefused(refusal: Response) {
      authFetchMock
        .mockResolvedValueOnce(jsonResponse(preview))
        .mockResolvedValueOnce(refusal)
        .mockResolvedValueOnce(jsonResponse({ ...preview, changeId: "chg_2" }));
      render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
      choose(csvFile("guests.csv"));
      fireEvent.click(previewButton());
      await waitFor(() => expect(screen.getByText(/diff preview/i)).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: /apply import/i }));
    }

    it("drops a preview the guest cap refused while writing, and the cached rows with it", async () => {
      await applyRefused(
        jsonResponse(
          {
            error: "payment_required",
            entitlement: "capacity",
            tier: "gold",
            limit: 100,
            current: 100,
            reason: "head_moved",
          },
          402,
        ),
      );

      await waitFor(() =>
        expect(document.body.textContent).toContain(
          "This import would take you past your plan's limit of 100 guests. Remove some guests from the sheet, or upgrade to Gold. Some of it may already be saved, so press Preview to compare your sheet with the guest list as it is now.",
        ),
      );
      expect(document.body.textContent).not.toMatch(/payment_required/);
      expect(screen.queryByRole("button", { name: /apply import/i })).toBeNull();
      expect(screen.queryByText(/diff preview/i)).toBeNull();
      expect(invalidateEventsMock).toHaveBeenCalledWith("wed_a");
      expect(invalidateGuestsMock).toHaveBeenCalledWith("wed_a");
      expect(invalidateHouseholdsMock).toHaveBeenCalledWith("wed_a");

      fireEvent.click(previewButton());
      await waitFor(() =>
        expect(screen.getByRole("button", { name: /apply import/i })).toBeTruthy(),
      );
      const previews = authFetchMock.mock.calls.filter((c) =>
        String(c[0]).endsWith("/changes/preview"),
      );
      expect(previews).toHaveLength(2);
    });

    it("drops a preview whose head moved before it applied, and the cached rows with it", async () => {
      await ensureRsvpsLoaded("wed_a", async () => ({ events: [], withBadges: true }));
      await applyRefused(
        jsonResponse({ error: "State changed — re-preview", reason: "head_moved" }, 409),
      );

      await waitFor(() =>
        expect(document.body.textContent).toMatch(/Someone else changed this wedding/),
      );
      expect(screen.queryByRole("button", { name: /apply import/i })).toBeNull();
      expect(invalidateEventsMock).toHaveBeenCalledWith("wed_a");
      expect(invalidateGuestsMock).toHaveBeenCalledWith("wed_a");
      expect(invalidateHouseholdsMock).toHaveBeenCalledWith("wed_a");
      expect(hasTableRsvps("wed_a")).toBe(false);
    });

    it("drops a preview a 409 with no reason refused, since it cannot apply either", async () => {
      await applyRefused(jsonResponse({ error: "State changed — re-preview" }, 409));

      await waitFor(() =>
        expect(document.body.textContent).toMatch(/Someone else changed this wedding/),
      );
      expect(screen.queryByRole("button", { name: /apply import/i })).toBeNull();
    });

    it("keeps the preview and the sheet when there were too many changes in a minute", async () => {
      await applyRefused(jsonResponse({ error: "Too many requests" }, 429));

      await waitFor(() =>
        expect(document.body.textContent).toContain(
          "Too many changes at once. Wait a minute and try again.",
        ),
      );
      expect(screen.getByRole("button", { name: /apply import/i })).toBeTruthy();
      expect(invalidateGuestsMock).not.toHaveBeenCalled();

      fireEvent.click(previewButton());
      await waitFor(() => expect(previewsSent()).toEqual([SHEET, SHEET]));
    });

    it("keeps the preview while another change is still being written", async () => {
      await applyRefused(
        jsonResponse(
          {
            error: "Another change is being saved — try again in a moment",
            reason: "change_in_progress",
          },
          409,
        ),
      );

      await waitFor(() =>
        expect(document.body.textContent).toMatch(/Another change is being saved/),
      );
      expect(screen.getByRole("button", { name: /apply import/i })).toBeTruthy();
      expect(invalidateEventsMock).not.toHaveBeenCalled();
      expect(invalidateGuestsMock).not.toHaveBeenCalled();
      expect(invalidateHouseholdsMock).not.toHaveBeenCalled();
    });
  });

  it("keeps the chosen sheet when there were too many previews in a minute", async () => {
    authFetchMock.mockResolvedValue(Response.json({ error: "Too many requests" }, { status: 429 }));
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    choose(csvFile("guests.csv"));
    fireEvent.click(previewButton());
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        "Too many changes at once. Wait a minute and try again.",
      ),
    );

    fireEvent.click(previewButton());
    await waitFor(() => expect(previewsSent()).toEqual([SHEET, SHEET]));
  });

  it("drops an expired preview and has Preview upload the same sheet again", async () => {
    const jsonResponse = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    const preview = {
      changeId: "chg_1",
      scope: "guests",
      warnings: [],
      plan: {
        eventCreates: [],
        eventUpdates: [],
        eventRemoves: [],
        familyCreates: [],
        familyRemoves: [],
        guestCreates: [],
        guestUpdates: [],
        guestRemoves: [],
        eventLinkCreates: [],
        eventLinkRemoves: [],
        warnings: [],
      },
    };
    authFetchMock
      .mockResolvedValueOnce(jsonResponse(preview))
      .mockResolvedValueOnce(
        jsonResponse(
          {
            error: "This preview has expired — preview the change again",
            reason: "preview_expired",
          },
          409,
        ),
      )
      .mockResolvedValueOnce(jsonResponse({ ...preview, changeId: "chg_2" }));

    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    choose(csvFile("guests.csv"));
    fireEvent.click(previewButton());
    await waitFor(() => expect(screen.getByText(/diff preview/i)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /apply import/i }));

    await waitFor(() =>
      expect(document.body.textContent).toMatch(/Press Preview to upload your sheet again/),
    );
    expect(screen.queryByRole("button", { name: /apply import/i })).toBeNull();
    expect(screen.queryByText(/diff preview/i)).toBeNull();

    fireEvent.click(previewButton());
    await waitFor(() => expect(screen.getByRole("button", { name: /apply import/i })).toBeTruthy());
    const previews = authFetchMock.mock.calls.filter((c) =>
      String(c[0]).endsWith("/changes/preview"),
    );
    expect(previews).toHaveLength(2);
  });

  it("renders the families-updated count in the applied summary (and 0 when absent)", async () => {
    await ensureRsvpsLoaded("wed_a", async () => ({ events: [], withBadges: true }));
    authFetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            changeId: "chg_1",
            scope: "guests",
            warnings: [],
            plan: {
              eventCreates: [],
              eventUpdates: [],
              eventRemoves: [],
              familyCreates: [],
              familyUpdates: [{}],
              familyRemoves: [],
              guestCreates: [],
              guestUpdates: [],
              guestRemoves: [],
              eventLinkCreates: [],
              eventLinkRemoves: [],
              warnings: [],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            summary: {
              changeId: "chg_1",
              eventsCreated: 0,
              eventsUpdated: 0,
              eventsRemoved: 0,
              familiesCreated: 2,
              familiesUpdated: 1,
              familiesRemoved: 0,
              guestsCreated: 3,
              guestsUpdated: 0,
              guestsRemoved: 0,
              warnings: [],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    choose(csvFile("guests.csv"));
    fireEvent.click(previewButton());
    await waitFor(() => expect(screen.getByText(/diff preview/i)).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: /apply import/i }));
    await waitFor(() => expect(document.body.textContent).toMatch(/applied/i));
    expect(document.body.textContent).toContain("chg_1");
    expect(document.body.textContent).toContain("households: +2 / ~1 / -0");
    expect(document.body.textContent).not.toContain("undefined");

    expect(invalidateEventsMock).toHaveBeenCalledWith("wed_a");
    expect(invalidateGuestsMock).toHaveBeenCalledWith("wed_a");
    expect(invalidateHouseholdsMock).toHaveBeenCalledWith("wed_a");
    expect(hasTableRsvps("wed_a")).toBe(false);
  });

  it("falls back to ~0 families updated when an older API omits the field", async () => {
    authFetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            changeId: "chg_1",
            scope: "guests",
            warnings: [],
            plan: {
              eventCreates: [],
              eventUpdates: [],
              eventRemoves: [],
              familyCreates: [],
              familyRemoves: [],
              guestCreates: [],
              guestUpdates: [],
              guestRemoves: [],
              eventLinkCreates: [],
              eventLinkRemoves: [],
              warnings: [],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            summary: {
              changeId: "chg_1",
              eventsCreated: 0,
              eventsUpdated: 0,
              eventsRemoved: 0,
              familiesCreated: 1,
              familiesRemoved: 0,
              guestsCreated: 0,
              guestsUpdated: 0,
              guestsRemoved: 0,
              warnings: [],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    choose(csvFile("guests.csv"));
    fireEvent.click(previewButton());
    await waitFor(() => expect(screen.getByText(/diff preview/i)).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: /apply import/i }));
    await waitFor(() => expect(document.body.textContent).toMatch(/applied/i));
    expect(document.body.textContent).toContain("households: +1 / ~0 / -0");
  });

  it("bounces an expired token on PREVIEW to login rather than rendering it (T-S1)", async () => {
    authFetchMock.mockRejectedValueOnce(new Error("AuthExpiredError"));
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    choose(csvFile("guests.csv"));
    fireEvent.click(previewButton());

    await waitFor(() => expect(redirectToLoginMock).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("bounces an expired token on APPLY too (T-S1)", async () => {
    authFetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            changeId: "chg_1",
            scope: "guests",
            warnings: [],
            plan: {
              eventCreates: [],
              eventUpdates: [],
              eventRemoves: [],
              familyCreates: [],
              familyRemoves: [],
              guestCreates: [],
              guestUpdates: [],
              guestRemoves: [],
              eventLinkCreates: [],
              eventLinkRemoves: [],
              warnings: [],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockRejectedValueOnce(new Error("AuthExpiredError"));

    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    choose(csvFile("guests.csv"));
    fireEvent.click(previewButton());
    await waitFor(() => expect(screen.getByText(/diff preview/i)).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: /apply import/i }));
    await waitFor(() => expect(redirectToLoginMock).toHaveBeenCalled());
  });

  it("names the offending column on a 422 missing-column failure", async () => {
    authFetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ error: "Missing required column", column: "Timezone", sheet: "events" }),
        { status: 422, headers: { "Content-Type": "application/json" } },
      ),
    );
    render(() => <ImportPanel weddingId="wed_a" kind="events" />);
    choose(csvFile("events.csv"));
    fireEvent.click(previewButton());

    await waitFor(() => expect(document.body.textContent).toMatch(/"Timezone" column/i));
  });
});

describe("ImportPanel — download templates", () => {
  it("downloads an events template whose first line is the exact parser header row", async () => {
    render(() => <ImportPanel weddingId="wed_a" kind="events" />);
    fireEvent.click(screen.getByRole("button", { name: /download events template/i }));

    await waitFor(() => expect(createdBlobs.length).toBeGreaterThan(0));
    const text = await blobText(createdBlobs[0]!);
    expect(text.split("\r\n")[0]).toBe(
      "Event Name,Start,Timezone,End,Location,Address,City,Country,Description,Dress Code Description,Dress Code Palette,Pinterest URL,Maps URL,Run of Show,Getting There,Children,Plus-Ones,Guest Policy Note",
    );
    expect(createdBlobs[0]!.type).toContain("text/csv");
  });

  it("downloads a guests template whose first line is the exact parser header row", async () => {
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    fireEvent.click(screen.getByRole("button", { name: /download guests template/i }));

    await waitFor(() => expect(createdBlobs.length).toBeGreaterThan(0));
    const text = await blobText(createdBlobs[0]!);
    expect(text.split("\r\n")[0]).toBe(
      "Family ID,Family Name,Guest First Name,Guest Last Name,Guest Nickname,Guest Email,Ceremony,Reception",
    );
  });

  it("revokes the object URL after triggering the download", async () => {
    render(() => <ImportPanel weddingId="wed_a" kind="events" />);
    fireEvent.click(screen.getByRole("button", { name: /download events template/i }));
    await waitFor(() => expect(revoked.length).toBeGreaterThan(0));
  });
});

describe("ImportPanel — download current data (round-trip export)", () => {
  it("fetches the server export and downloads its bytes", async () => {
    const csv = "Event Name,Start,Timezone\r\nCeremony,2026-11-14T15:00:00+11:00,Australia/Sydney";
    authFetchMock.mockResolvedValueOnce(
      new Response(csv, { status: 200, headers: { "Content-Type": "text/csv" } }),
    );
    render(() => <ImportPanel weddingId="wed_a" kind="events" canManage />);
    fireEvent.click(screen.getByRole("button", { name: /download events to edit/i }));

    await waitFor(() => expect(createdBlobs.length).toBeGreaterThan(0));
    expect(authFetchMock).toHaveBeenCalledWith(
      "https://api.test/api/organiser/weddings/wed_a/export/events.csv",
    );
    expect(await blobText(createdBlobs[0]!)).toBe(csv);
  });

  it("hits the guests export URL from the guests module", async () => {
    authFetchMock.mockResolvedValueOnce(new Response("Family ID", { status: 200 }));
    render(() => <ImportPanel weddingId="wed_a" kind="guests" canManage />);
    fireEvent.click(screen.getByRole("button", { name: /download current guests/i }));

    await waitFor(() =>
      expect(authFetchMock).toHaveBeenCalledWith(
        "https://api.test/api/organiser/weddings/wed_a/export/guests.csv",
      ),
    );
  });

  it("redirects to login on a 401 export instead of surfacing an error", async () => {
    authFetchMock.mockResolvedValueOnce(new Response("unauthorised", { status: 401 }));
    render(() => <ImportPanel weddingId="wed_a" kind="events" canManage />);
    fireEvent.click(screen.getByRole("button", { name: /download events to edit/i }));

    await waitFor(() => expect(redirectToLoginMock).toHaveBeenCalled());
    expect(createdBlobs).toHaveLength(0);
    expect(screen.queryByText(/export failed/i)).toBeNull();
  });

  it("surfaces a failed export inline instead of downloading", async () => {
    authFetchMock.mockResolvedValueOnce(new Response("nope", { status: 500 }));
    render(() => <ImportPanel weddingId="wed_a" kind="events" canManage />);
    fireEvent.click(screen.getByRole("button", { name: /download events to edit/i }));

    await waitFor(() => expect(screen.getByText(/export failed \(500\)/i)).toBeTruthy());
    expect(createdBlobs).toHaveLength(0);
  });

  it("says to wait a minute when the rate limit refuses the export", async () => {
    authFetchMock.mockResolvedValueOnce(new Response("slow", { status: 429 }));
    render(() => <ImportPanel weddingId="wed_a" kind="events" canManage />);
    fireEvent.click(screen.getByRole("button", { name: /download events to edit/i }));

    await waitFor(() =>
      expect(screen.getByText("Too many downloads. Wait a minute and try again.")).toBeTruthy(),
    );
    expect(createdBlobs).toHaveLength(0);
  });

  it("offers the download to an owner only", () => {
    render(() => <ImportPanel weddingId="wed_a" kind="guests" />);
    expect(screen.queryByRole("button", { name: /download current guests/i })).toBeNull();
    expect(screen.getByRole("button", { name: /download guests template/i })).toBeTruthy();
  });
});

describe("ImportPanel — checklist tasks linked to an event the upload removes", () => {
  const preview = () =>
    new Response(
      JSON.stringify({
        changeId: "chg_1",
        scope: "events",
        warnings: [],
        plan: {
          eventCreates: [],
          eventUpdates: [],
          eventRemoves: [{ id: "evt_rec", name: "Reception" }],
          familyCreates: [],
          familyUpdates: [],
          familyRemoves: [],
          guestCreates: [],
          guestUpdates: [],
          guestRemoves: [],
          eventLinkCreates: [],
          eventLinkRemoves: [],
          warnings: [],
          linkedTasks: [
            {
              id: "tsk_cake",
              title: "Set up the cake table",
              eventId: "evt_rec",
              frozenRunAt: "2099-06-20T17:00:00+10:00",
              frozenTimezone: "Australia/Sydney",
            },
          ],
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  const applied = () =>
    new Response(
      JSON.stringify({
        summary: {
          changeId: "chg_1",
          eventsCreated: 0,
          eventsUpdated: 0,
          eventsRemoved: 1,
          familiesCreated: 0,
          familiesUpdated: 0,
          familiesRemoved: 0,
          guestsCreated: 0,
          guestsUpdated: 0,
          guestsRemoved: 0,
          warnings: [],
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );

  async function applyWith(tick: boolean): Promise<Record<string, unknown>> {
    authFetchMock.mockResolvedValueOnce(preview()).mockResolvedValueOnce(applied());
    render(() => <ImportPanel weddingId="wed_a" kind="events" />);
    choose(csvFile("events.csv"));
    fireEvent.click(previewButton());
    const box = await screen.findByRole("checkbox", {
      name: "Also remove this task from the checklist",
    });
    expect((box as HTMLInputElement).checked).toBe(false);
    if (tick) fireEvent.click(box);
    fireEvent.click(screen.getByRole("button", { name: /apply import/i }));
    await waitFor(() => expect(scheduleChangedMock).toHaveBeenCalledWith("wed_a"));
    const [, init] = authFetchMock.mock.calls[1] as [string, RequestInit];
    return JSON.parse(String(init.body)) as Record<string, unknown>;
  }

  it("keeps the linked tasks unless the box is ticked", async () => {
    expect(await applyWith(false)).toEqual({ changeId: "chg_1" });
  });

  it("names the linked tasks for removal when the box is ticked, and drops the checklist and run sheet", async () => {
    expect(await applyWith(true)).toEqual({ changeId: "chg_1", removeLinkedTasks: ["tsk_cake"] });
  });
});

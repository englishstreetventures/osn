import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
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

import GuestsEditor from "../../src/components/GuestsEditor";
import { ViewBarContext, type ViewBarContextValue } from "../../src/components/ViewBar";
import {
  __resetEventsCache,
  ensureEventsLoaded,
  eventsFailedAccessor,
} from "../../src/lib/events-store";
import type { DesiredStateWire } from "../../src/lib/guest-event-draft";
import {
  __resetGuestsCache,
  ensureGuestsLoaded,
  hasCachedGuests,
} from "../../src/lib/guests-store";
import {
  __resetHouseholdsCache,
  ensureHouseholdsLoaded,
  hasCachedHouseholds,
  invalidateHouseholds,
} from "../../src/lib/households-store";
import { ensureRsvpsLoaded, hasTableRsvps } from "../../src/lib/rsvps-store";
import { confirmNavigation } from "../../src/lib/unsaved-guard";
import { HELP_PLACE, WithHelp } from "../test-support/help";
import {
  authFetchMock,
  redirectSpy,
  resetOrganiserMocks,
  toastSuccess,
} from "../test-support/mocks";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const HEAD = "rev_head";

function fallback(url: unknown) {
  return String(url).endsWith("/changes/head") ? json({ revision: HEAD }) : json({});
}

const EVENTS = [
  {
    id: "evt_1",
    name: "Ceremony",
    slug: "ceremony",
    sortOrder: 0,
    startAt: "2026-11-14T15:00+11:00",
    endAt: "",
    timezone: "Australia/Sydney",
    address: "St Mary's",
    description: "",
    dressCodeDescription: null,
    dressCodePalette: null,
    pinterestUrl: null,
    mapsUrl: null,
    imageUrl: null,
    imageCrop: null,
  },
];

const GUESTS = [
  {
    guestId: "g_1",
    familyId: "fam_a",
    publicId: "SHARMA-KITE-77Q2",
    familyName: "Sharma",
    firstName: "Ada",
    lastName: "Sharma",
    nickname: null,
    events: ["evt_1"],
    codeSharedAt: null,
    firstOpenedAt: null,
    deactivatedAt: null,
  },
];

const HOUSEHOLDS = [
  {
    familyId: "fam_a",
    publicId: "SHARMA-KITE-77Q2",
    familyName: "Sharma",
    guestCount: 1,
    codeSharedAt: null,
    firstOpenedAt: null,
    deactivatedAt: null,
  },
];

const BEN = {
  guestId: "g_2",
  familyId: "fam_a",
  publicId: "SHARMA-KITE-77Q2",
  familyName: "Sharma",
  firstName: "Ben",
  lastName: "Sharma",
  nickname: null,
  events: ["evt_1"],
  codeSharedAt: null,
  firstOpenedAt: null,
  deactivatedAt: null,
};

function primeLoad() {
  authFetchMock.mockImplementation((url: string) => {
    if (String(url).endsWith("/events")) return Promise.resolve(json(EVENTS));
    if (String(url).endsWith("/guests")) return Promise.resolve(json(GUESTS));
    if (String(url).endsWith("/households")) return Promise.resolve(json(HOUSEHOLDS));
    return Promise.resolve(fallback(url));
  });
}

describe("GuestsEditor", () => {
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
    __resetGuestsCache();
    __resetHouseholdsCache();
    __resetEventsCache();
  });

  it("renders households with an attendance matrix column per event", async () => {
    primeLoad();
    render(() => <GuestsEditor weddingId="wed_a" />);
    await waitFor(() =>
      expect((screen.getByLabelText("Household name") as HTMLInputElement).value).toBe("Sharma"),
    );
    expect(screen.getByDisplayValue("Ada")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Ceremony" })).toBeTruthy();
    const box = screen.getByRole("checkbox", { name: /Ada attends Ceremony/i });
    expect((box as HTMLInputElement).checked).toBe(true);
  });

  it("shows a load error instead of seeding an empty draft when a household load resolves stale", async () => {
    let resolveHouseholdsFetch!: (res: Response) => void;
    const householdsFetch = new Promise<Response>((resolve) => {
      resolveHouseholdsFetch = resolve;
    });
    authFetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.endsWith("/events")) return Promise.resolve(json(EVENTS));
      if (u.endsWith("/guests")) return Promise.resolve(json(GUESTS));
      if (u.endsWith("/households")) return householdsFetch;
      return Promise.resolve(fallback(url));
    });

    render(() => <GuestsEditor weddingId="wed_a" />);

    await waitFor(() =>
      expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/households"))).toBe(true),
    );

    invalidateHouseholds("wed_a");

    resolveHouseholdsFetch(json(HOUSEHOLDS));

    await waitFor(() => expect(screen.getByText(/Could not load the guest list/i)).toBeTruthy());
    expect(screen.queryByDisplayValue("Sharma")).toBeNull();
  });

  it("shows the sticky save bar only once an edit makes the draft dirty", async () => {
    primeLoad();
    render(() => <GuestsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
    expect(screen.queryByRole("button", { name: /Save changes/i })).toBeNull();

    fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });
    await waitFor(() => expect(screen.getByRole("button", { name: /Save changes/i })).toBeTruthy());
  });

  it("blocks save with an inline error when a required name is blanked", async () => {
    primeLoad();
    render(() => <GuestsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());

    const first = screen.getByDisplayValue("Ada");
    const household = screen.getByRole("textbox", { name: "Household name" });
    expect([first.getAttribute("aria-invalid"), household.getAttribute("aria-invalid")]).toEqual([
      "false",
      "false",
    ]);
    fireEvent.input(first, { target: { value: "" } });
    await waitFor(() => expect(screen.getByText(/First name is required/i)).toBeTruthy());
    expect(first.getAttribute("aria-invalid")).toBe("true");
    fireEvent.input(household, { target: { value: "" } });
    await waitFor(() => expect(household.getAttribute("aria-invalid")).toBe("true"));
    const save = screen.getByRole("button", { name: /Save changes/i }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    const cell = screen.getByText(/First name is required/i).closest("td")!;
    const headers = cell.closest("table")!.querySelectorAll("thead th");
    expect(cell.colSpan).toBe(headers.length);
  });

  it("marks an address that is not one address invalid, and points the field at the error", async () => {
    authFetchMock.mockImplementation((url: string) => {
      if (String(url).endsWith("/events")) return Promise.resolve(json(EVENTS));
      if (String(url).endsWith("/guests")) {
        return Promise.resolve(
          json(
            GUESTS.map((g) => ({
              ...g,
              email: "ada@example.test",
              emailSource: "organiser_attested",
              emailOptedOut: false,
              emailUnsubscribed: false,
            })),
          ),
        );
      }
      if (String(url).endsWith("/households")) return Promise.resolve(json(HOUSEHOLDS));
      return Promise.resolve(fallback(url));
    });
    render(() => <GuestsEditor weddingId="wed_a" />);
    const field = (await screen.findByRole("textbox", { name: "Email" })) as HTMLInputElement;
    expect(field.value).toBe("ada@example.test");
    expect(field.getAttribute("aria-invalid")).not.toBe("true");
    expect(field.getAttribute("aria-describedby")).toBeNull();

    fireEvent.input(field, { target: { value: "Ada <ada@example.test>" } });
    const error = await screen.findByText("Enter one email address, like name@example.com.");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(field.getAttribute("aria-describedby")).toBe(error.closest("td")!.id);
    const save = screen.getByRole("button", { name: /Save changes/i }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
  });

  function primeLoadWithEvents(events: unknown[]) {
    authFetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.endsWith("/events")) return Promise.resolve(json(events));
      if (u.endsWith("/guests")) return Promise.resolve(json(GUESTS));
      if (u.endsWith("/households")) return Promise.resolve(json(HOUSEHOLDS));
      if (u.endsWith("/changes/preview")) return Promise.resolve(json({}, 500));
      return Promise.resolve(fallback(url));
    });
  }

  it("saves the guest list while an event holds stored values the checks refuse", async () => {
    primeLoadWithEvents([
      { ...EVENTS[0], name: "", startAt: "2026-11-14T15:00", timezone: "AEST" },
    ]);
    render(() => <GuestsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());

    fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });
    const save = (await waitFor(() =>
      screen.getByRole("button", { name: /Save changes/i }),
    )) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    expect(screen.queryByText(/before saving/i)).toBeNull();
    fireEvent.click(save);
    await waitFor(() =>
      expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/changes/preview"))).toBe(
        true,
      ),
    );
  });

  it("still blocks the guest list on two events of one name, which attendance is linked by", async () => {
    primeLoadWithEvents([
      EVENTS[0],
      { ...EVENTS[0], id: "evt_2", slug: "ceremony-2", sortOrder: 1 },
    ]);
    render(() => <GuestsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());

    fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });
    const save = (await waitFor(() =>
      screen.getByRole("button", { name: /Save changes/i }),
    )) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect(
      screen.getByText(/^Two events are called .+\. Rename one on the Events page\.$/),
    ).toBeTruthy();
  });

  it("names what a guests save waits on, and nothing it does not", async () => {
    primeLoadWithEvents([
      EVENTS[0],
      { ...EVENTS[0], id: "evt_2", slug: "ceremony-2", sortOrder: 1 },
      { ...EVENTS[0], id: "evt_3", slug: "untitled", name: "", timezone: "AEST", sortOrder: 2 },
    ]);
    render(() => <GuestsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());

    fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });
    const save = (await waitFor(() =>
      screen.getByRole("button", { name: /Save changes/i }),
    )) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect(screen.getByText(/^Two events are called /)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Fix / })).toBeNull();
  });

  describe("Fix N errors", () => {
    const OKAFOR = {
      familyId: "fam_b",
      publicId: "OKAFOR-KITE-88R3",
      familyName: "Okafor",
    };

    function primeTwoHouseholds() {
      authFetchMock.mockImplementation((url: string) => {
        const u = String(url);
        if (u.endsWith("/events")) return Promise.resolve(json(EVENTS));
        if (u.endsWith("/guests")) {
          return Promise.resolve(
            json([...GUESTS, { ...GUESTS[0], ...OKAFOR, guestId: "g_3", firstName: "Chidi" }]),
          );
        }
        if (u.endsWith("/households")) {
          return Promise.resolve(json([...HOUSEHOLDS, { ...HOUSEHOLDS[0], ...OKAFOR }]));
        }
        return Promise.resolve(fallback(url));
      });
    }

    it("takes focus to the first card in the list with an error, not the last made", async () => {
      primeTwoHouseholds();
      render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByDisplayValue("Chidi")).toBeTruthy());

      fireEvent.input(screen.getByDisplayValue("Chidi"), { target: { value: "" } });
      fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "" } });
      const fix = await screen.findByRole("button", { name: "Fix 2 errors" });
      fireEvent.click(fix);

      await waitFor(() => {
        const focused = document.activeElement;
        expect(focused?.getAttribute("aria-label")).toBe("First name");
        expect(focused?.closest("[data-family-key]")?.getAttribute("data-family-key")).toBe(
          "fam_a",
        );
      });
    });

    it("takes focus to the household's name before its guests' fields", async () => {
      primeLoad();
      render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());

      const name = screen.getByRole("textbox", { name: "Household name" });
      fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "" } });
      fireEvent.input(name, { target: { value: "" } });
      fireEvent.click(await screen.findByRole("button", { name: "Fix 2 errors" }));

      await waitFor(() => expect(document.activeElement).toBe(name));
    });

    it("offers the button when a card holds an error as well as an event", async () => {
      primeLoadWithEvents([EVENTS[0], { ...EVENTS[0], id: "evt_2", slug: "ceremony-2" }]);
      render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());

      fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "" } });
      fireEvent.click(await screen.findByRole("button", { name: "Fix 2 errors" }));

      await waitFor(() =>
        expect(document.activeElement?.getAttribute("aria-label")).toBe("First name"),
      );
    });
  });

  it("runs the save flow: preview → shared modal → apply → toast", async () => {
    primeLoad();
    await ensureRsvpsLoaded("wed_a", async () => ({ events: [], withBadges: true }));
    render(() => <GuestsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());

    fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });
    await waitFor(() => expect(screen.getByRole("button", { name: /Save changes/i })).toBeTruthy());

    authFetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.endsWith("/changes/preview")) {
        return Promise.resolve(
          json({
            changeId: "chg_1",
            baseRevision: "genesis",
            clears: null,
            warnings: ["1 guest will keep their RSVPs (rename)."],
            plan: {
              eventCreates: [],
              eventUpdates: [{}],
              eventRemoves: [],
              familyCreates: [],
              familyRemoves: [],
              guestCreates: [],
              guestUpdates: [{}],
              guestRemoves: [],
              eventLinkCreates: [],
              eventLinkRemoves: [],
              warnings: ["1 guest will keep their RSVPs (rename)."],
            },
          }),
        );
      }
      if (u.endsWith("/changes/apply")) {
        return Promise.resolve(json({ summary: { changeId: "chg_1" } }));
      }
      if (u.endsWith("/events")) return Promise.resolve(json(EVENTS));
      if (u.endsWith("/households")) return Promise.resolve(json(HOUSEHOLDS));
      if (u.endsWith("/guests"))
        return Promise.resolve(json([{ ...GUESTS[0], firstName: "Adaeze" }]));
      return Promise.resolve(fallback(url));
    });

    fireEvent.click(screen.getByRole("button", { name: /Save changes/i }));

    await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
    expect(screen.getByText(/keep their RSVPs/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Confirm & save/i }));

    await waitFor(() =>
      expect(
        authFetchMock.mock.calls.some(
          (c) => String(c[0]) === "https://api.test/api/organiser/weddings/wed_a/changes/apply",
        ),
      ).toBe(true),
    );
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    expect(toastSuccess.mock.calls[0]![0]).toMatch(/saved/i);

    const applyCall = authFetchMock.mock.calls.find(
      (c) => String(c[0]) === "https://api.test/api/organiser/weddings/wed_a/changes/apply",
    )!;
    expect(JSON.parse(String((applyCall[1] as RequestInit).body))).toEqual({ changeId: "chg_1" });
    expect(hasTableRsvps("wed_a")).toBe(false);
  });

  it("adds a household and a guest", async () => {
    primeLoad();
    render(() => <GuestsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: /Add household/i }));
    await waitFor(() => expect(screen.getByText(/code minted on save/i)).toBeTruthy());
  });

  it("takes focus to the new household's name, wherever the list was scrolled", async () => {
    primeLoad();
    render(() => <GuestsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: /Add household/i }));
    await waitFor(() => {
      const names = screen.getAllByRole("textbox", { name: "Household name" });
      expect(names).toHaveLength(2);
      expect(document.activeElement).toBe(names[1]);
    });
  });

  it("takes focus to the new household's name from an empty list", async () => {
    authFetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.endsWith("/events")) return Promise.resolve(json(EVENTS));
      if (u.endsWith("/guests") || u.endsWith("/households")) return Promise.resolve(json([]));
      return Promise.resolve(fallback(url));
    });
    render(() => <GuestsEditor weddingId="wed_a" />);
    await screen.findByText("No households yet");

    fireEvent.click(screen.getAllByRole("button", { name: "Add household" }).at(-1)!);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Household name" })),
    );
  });

  describe("deleting", () => {
    function primeTwoGuests() {
      authFetchMock.mockImplementation((url: string) => {
        const u = String(url);
        if (u.endsWith("/events")) return Promise.resolve(json(EVENTS));
        if (u.endsWith("/guests")) return Promise.resolve(json([...GUESTS, BEN]));
        if (u.endsWith("/households"))
          return Promise.resolve(json([{ ...HOUSEHOLDS[0], guestCount: 2 }]));
        return Promise.resolve(fallback(url));
      });
    }

    interface PreviewPost {
      desiredState: DesiredStateWire;
    }

    function capturePreview(): { body: () => PreviewPost | null } {
      let captured: PreviewPost | null = null;
      authFetchMock.mockImplementation((url: string, init?: RequestInit) => {
        if (String(url).endsWith("/changes/preview")) {
          captured = JSON.parse(String(init?.body));
          return Promise.resolve(
            json({
              changeId: "chg_1",
              baseRevision: "genesis",
              warnings: [],
              plan: {
                eventCreates: [],
                eventUpdates: [],
                eventRemoves: [],
                familyCreates: [],
                familyRemoves: [],
                guestCreates: [],
                guestUpdates: [],
                guestRemoves: [{ id: "g_2", firstName: "Ben" }],
                eventLinkCreates: [],
                eventLinkRemoves: [],
                warnings: [],
              },
            }),
          );
        }
        return Promise.resolve(fallback(url));
      });
      return { body: () => captured };
    }

    it("removing a guest drops the row and the wire entry", async () => {
      primeTwoGuests();
      render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByDisplayValue("Ben")).toBeTruthy());

      fireEvent.click(screen.getByRole("button", { name: /Remove Ben/i }));
      await waitFor(() => expect(screen.queryByDisplayValue("Ben")).toBeNull());
      expect(screen.getByDisplayValue("Ada")).toBeTruthy();

      const preview = capturePreview();
      fireEvent.click(screen.getByRole("button", { name: /Save changes/i }));
      await waitFor(() => expect(preview.body()).not.toBeNull());

      const posted = preview.body()!;
      expect(posted.desiredState.families[0]!.guests.map((g) => g.id)).toEqual(["g_1"]);
      expect(posted.desiredState.events.map((e) => ["description" in e, "venueName" in e])).toEqual(
        [[false, false]],
      );
    });

    it("names a household's code in text, and leaves no hover title on its card", async () => {
      primeTwoGuests();
      render(() => <GuestsEditor weddingId="wed_a" />);
      const code = await screen.findByText("SHARMA-KITE-77Q2");
      expect(code.parentElement!.textContent).toBe("Code SHARMA-KITE-77Q2");
      expect(screen.getByRole("button", { name: "Delete household" })).toBeTruthy();
      expect(document.querySelector("[title]")).toBeNull();
    });

    it("removing a household drops it from the wire", async () => {
      primeTwoGuests();
      render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());

      fireEvent.click(screen.getByRole("button", { name: /Delete household/i }));
      await waitFor(() => expect(screen.getByText(/No households yet/i)).toBeTruthy());

      const preview = capturePreview();
      fireEvent.click(screen.getByRole("button", { name: /Save changes/i }));
      await waitFor(() => expect(preview.body()).not.toBeNull());

      const posted = preview.body()!;
      expect(posted.desiredState.families).toHaveLength(0);
    });
  });

  it("shows a household that holds no guests instead of dropping it", async () => {
    authFetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.endsWith("/events")) return Promise.resolve(json(EVENTS));
      if (u.endsWith("/guests")) return Promise.resolve(json(GUESTS));
      if (u.endsWith("/households"))
        return Promise.resolve(
          json([
            ...HOUSEHOLDS,
            {
              familyId: "fam_empty",
              publicId: "EMPTY-CODE-0001",
              familyName: "Code Only",
              guestCount: 0,
              codeSharedAt: null,
              firstOpenedAt: null,
              deactivatedAt: null,
            },
          ]),
        );
      return Promise.resolve(fallback(url));
    });

    render(() => <GuestsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByDisplayValue("Code Only")).toBeTruthy());
    expect(screen.getByText(/No guests in this household yet/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Save changes/i })).toBeNull();
  });

  it("registers beforeunload only while the draft is dirty", async () => {
    primeLoad();
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    render(() => <GuestsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());

    const beforeUnloadAdds = () => add.mock.calls.filter((c) => c[0] === "beforeunload").length;
    expect(beforeUnloadAdds()).toBe(0);

    fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });
    await waitFor(() => expect(beforeUnloadAdds()).toBe(1));

    fireEvent.click(screen.getByRole("button", { name: /^Undo$/i }));
    await waitFor(() => expect(remove.mock.calls.some((c) => c[0] === "beforeunload")).toBe(true));
    add.mockRestore();
    remove.mockRestore();
  });

  it("keeps the preview modal open on a failed apply and says why", async () => {
    primeLoad();
    render(() => (
      <WithHelp ask={() => {}}>
        <GuestsEditor weddingId="wed_a" />
      </WithHelp>
    ));
    await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
    fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });
    await waitFor(() => expect(screen.getByRole("button", { name: /Save changes/i })).toBeTruthy());

    authFetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.endsWith("/changes/preview")) {
        return Promise.resolve(
          json({
            changeId: "chg_1",
            baseRevision: "genesis",
            warnings: [],
            plan: {
              eventCreates: [],
              eventUpdates: [],
              eventRemoves: [],
              familyCreates: [],
              familyRemoves: [],
              guestCreates: [],
              guestUpdates: [{}],
              guestRemoves: [],
              eventLinkCreates: [],
              eventLinkRemoves: [],
              warnings: [],
            },
          }),
        );
      }
      if (u.endsWith("/changes/apply"))
        return Promise.resolve(json({ error: "Apply failed" }, 500));
      return Promise.resolve(fallback(url));
    });

    fireEvent.click(screen.getByRole("button", { name: /Save changes/i }));
    await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Confirm & save/i }));

    await waitFor(() => expect(screen.getByRole("dialog").textContent).toMatch(/Apply failed/i));
    expect(screen.queryByRole("button", { name: "Ask for help" })).toBeNull();
  });

  it("guards in-app navigation while the draft is dirty", async () => {
    primeLoad();
    render(() => <GuestsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
    expect(confirmNavigation()).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /Remove Ada/i }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Save changes/i })).toBeTruthy());

    const confirmSpy = vi.fn().mockReturnValue(false);
    vi.stubGlobal("confirm", confirmSpy);
    expect(confirmNavigation()).toBe(false);
    expect(confirmSpy).toHaveBeenCalledWith(
      "You have unsaved changes to your guest list. Leave without saving?",
    );
    expect(confirmSpy).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("surfaces a 409 as a re-preview prompt", async () => {
    primeLoad();
    render(() => <GuestsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
    fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });
    await waitFor(() => expect(screen.getByRole("button", { name: /Save changes/i })).toBeTruthy());

    authFetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.endsWith("/changes/preview")) {
        return Promise.resolve(
          json({
            changeId: "chg_1",
            baseRevision: "genesis",
            warnings: [],
            plan: {
              eventCreates: [],
              eventUpdates: [],
              eventRemoves: [],
              familyCreates: [],
              familyRemoves: [],
              guestCreates: [],
              guestUpdates: [{}],
              guestRemoves: [],
              eventLinkCreates: [],
              eventLinkRemoves: [],
              warnings: [],
            },
          }),
        );
      }
      if (u.endsWith("/changes/apply"))
        return Promise.resolve(json({ error: "State changed — re-preview" }, 409));
      return Promise.resolve(fallback(url));
    });

    fireEvent.click(screen.getByRole("button", { name: /Save changes/i }));
    await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Confirm & save/i }));

    await waitFor(() => expect(screen.getByText(/changed elsewhere/i)).toBeTruthy());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  function previewResponse(extra: Record<string, unknown> = {}) {
    return json({
      changeId: "chg_1",
      baseRevision: HEAD,
      warnings: [],
      clears: null,
      plan: {
        eventCreates: [],
        eventUpdates: [],
        eventRemoves: [],
        familyCreates: [],
        familyRemoves: [],
        guestCreates: [],
        guestUpdates: [{}],
        guestRemoves: [],
        eventLinkCreates: [],
        eventLinkRemoves: [],
        warnings: [],
      },
      ...extra,
    });
  }

  describe("the change head the draft is built on", () => {
    it("reads the head before any row, and saves with it as a guests-only change", async () => {
      primeLoad();
      render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());

      const urls = authFetchMock.mock.calls.map((c) => String(c[0]));
      expect(urls[0]).toBe("https://api.test/api/organiser/weddings/wed_a/changes/head");
      expect(urls.slice(1).some((u) => u.endsWith("/changes/head"))).toBe(false);

      fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });
      let posted: Record<string, unknown> | null = null;
      authFetchMock.mockImplementation((url: string, init?: RequestInit) => {
        if (String(url).endsWith("/changes/preview")) {
          posted = JSON.parse(String(init?.body));
          return Promise.resolve(previewResponse());
        }
        return Promise.resolve(fallback(url));
      });
      fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Save changes/i })));
      await waitFor(() => expect(posted).not.toBeNull());

      expect(posted!.scope).toBe("guests");
      expect(posted!.removeManual).toBe(true);
      expect(posted!.baseRevision).toBe(HEAD);
    });

    it("loads all three slices fresh even when the shared caches already hold them", async () => {
      await ensureGuestsLoaded("wed_a", async () => [{ ...GUESTS[0]!, firstName: "Stale" }]);
      await ensureHouseholdsLoaded("wed_a", async () => HOUSEHOLDS);
      await ensureEventsLoaded("wed_a", async () => [{ ...EVENTS[0]!, name: "Stale Ceremony" }]);
      const codeOnly = {
        familyId: "fam_empty",
        publicId: "EMPTY-CODE-0001",
        familyName: "Code Only",
        guestCount: 0,
        codeSharedAt: null,
        firstOpenedAt: null,
        deactivatedAt: null,
      };
      authFetchMock.mockImplementation((url: string) => {
        const u = String(url);
        if (u.endsWith("/events")) return Promise.resolve(json(EVENTS));
        if (u.endsWith("/guests")) return Promise.resolve(json(GUESTS));
        if (u.endsWith("/households")) return Promise.resolve(json([...HOUSEHOLDS, codeOnly]));
        return Promise.resolve(fallback(url));
      });
      render(() => <GuestsEditor weddingId="wed_a" />);
      expect(screen.queryByDisplayValue("Stale")).toBeNull();

      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
      expect(screen.queryByDisplayValue("Stale")).toBeNull();
      expect(screen.getByDisplayValue("Code Only")).toBeTruthy();
      expect(screen.getAllByText("Ceremony").length).toBeGreaterThan(0);
      expect(screen.queryByText("Stale Ceremony")).toBeNull();
    });

    it("reopens on the rows it read after the head, sending nothing before they are drawn", async () => {
      primeLoad();
      const first = render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
      first.unmount();
      authFetchMock.mockClear();

      render(() => <GuestsEditor weddingId="wed_a" />);
      expect(screen.getByDisplayValue("Ada")).toBeTruthy();
      expect(authFetchMock).not.toHaveBeenCalled();
      await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(1));
      expect(String(authFetchMock.mock.calls[0]![0])).toMatch(/\/changes\/head$/);
    });

    it("reads the rows again when the head moved and the draft is untouched", async () => {
      primeLoad();
      const first = render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
      first.unmount();
      authFetchMock.mockImplementation((url: string) => {
        const u = String(url);
        if (u.endsWith("/changes/head")) return Promise.resolve(json({ revision: "rev_moved" }));
        if (u.endsWith("/events")) return Promise.resolve(json(EVENTS));
        if (u.endsWith("/guests")) {
          return Promise.resolve(
            json([{ ...GUESTS[0]!, firstName: "Adaeze" }, ...GUESTS.slice(1)]),
          );
        }
        if (u.endsWith("/households")) return Promise.resolve(json(HOUSEHOLDS));
        return Promise.resolve(fallback(url));
      });

      render(() => <GuestsEditor weddingId="wed_a" />);
      expect(screen.getByDisplayValue("Ada")).toBeTruthy();
      await waitFor(() => expect(screen.getByDisplayValue("Adaeze")).toBeTruthy());
    });

    it("stops showing a cached draft when the head is refused once drawn", async () => {
      primeLoad();
      const first = render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
      first.unmount();
      authFetchMock.mockImplementation(async (url: string) =>
        String(url).endsWith("/changes/head") ? json({ error: "Forbidden" }, 403) : fallback(url),
      );

      render(() => <GuestsEditor weddingId="wed_a" />);
      expect(screen.getByDisplayValue("Ada")).toBeTruthy();
      await waitFor(() => expect(screen.queryByDisplayValue("Ada")).toBeNull());
      expect(screen.getByText(/You can no longer edit the guest list/i)).toBeTruthy();
    });

    it("keeps the edits and says the list is stale when the head moved under a dirty draft", async () => {
      primeLoad();
      const first = render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
      first.unmount();
      authFetchMock.mockClear();
      let answerHead!: (res: Response) => void;
      authFetchMock.mockImplementation((url: string) => {
        if (String(url).endsWith("/changes/head")) {
          return new Promise<Response>((resolve) => {
            answerHead = resolve;
          });
        }
        return Promise.resolve(fallback(url));
      });

      render(() => <GuestsEditor weddingId="wed_a" />);
      fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });
      await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(1));
      answerHead(json({ revision: "rev_moved" }));

      await waitFor(() =>
        expect(
          screen.getByText("Someone else changed the guest list since you opened the editor."),
        ).toBeTruthy(),
      );
      expect(screen.getByDisplayValue("Adaeze")).toBeTruthy();
      expect(authFetchMock).toHaveBeenCalledTimes(1);
    });

    it("keeps an edit made while the moved head's rows are read, and holds Save until they land", async () => {
      primeLoad();
      const first = render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
      first.unmount();
      authFetchMock.mockClear();
      const household = { familyId: "fam_o", familyName: "Okafor", publicId: "OKAFOR-CODE-0008" };
      const okafor = {
        ...GUESTS[0]!,
        ...household,
        guestId: "g_8",
        firstName: "Obi",
        lastName: "Okafor",
      };
      const okaforHousehold = { ...HOUSEHOLDS[0]!, ...household };
      let releaseGuests!: () => void;
      const guestsHeld = new Promise<void>((resolve) => (releaseGuests = resolve));
      const posted: Record<string, unknown>[] = [];
      authFetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
        const u = String(url);
        if (u.endsWith("/changes/head")) return json({ revision: "rev_moved" });
        if (u.endsWith("/events")) return json(EVENTS);
        if (u.endsWith("/guests")) {
          await guestsHeld;
          return json([...GUESTS, okafor]);
        }
        if (u.endsWith("/households")) return json([...HOUSEHOLDS, okaforHousehold]);
        if (u.endsWith("/changes/preview")) {
          posted.push(JSON.parse(String(init?.body)));
          return previewResponse();
        }
        return fallback(url);
      });

      render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() =>
        expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/guests"))).toBe(true),
      );
      fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });
      const working = await waitFor(
        () => screen.getByRole("button", { name: "Working…" }) as HTMLButtonElement,
      );
      expect(working.disabled).toBe(true);

      releaseGuests();
      await waitFor(() => expect(screen.getByDisplayValue("Obi")).toBeTruthy());
      expect(screen.getByDisplayValue("Adaeze")).toBeTruthy();
      expect(
        screen.queryByText("Someone else changed the guest list since you opened the editor."),
      ).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: /Save changes/i }));
      await waitFor(() => expect(posted).toHaveLength(1));
      expect(posted[0]!.baseRevision).toBe("rev_moved");
      const wire = posted[0]!.desiredState as DesiredStateWire;
      expect(wire.families.map((f) => f.familyName)).toEqual(["Sharma", "Okafor"]);
      expect(wire.families[0]!.guests[0]).toMatchObject({ id: "g_1", firstName: "Adaeze" });
    });

    it("says nothing when the head that answers is the one this tab's own save left", async () => {
      primeLoad();
      const first = render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
      first.unmount();
      let answerHead: ((res: Response) => void) | undefined;
      authFetchMock.mockImplementation((url: string) => {
        const u = String(url);
        if (u.endsWith("/changes/head")) {
          return new Promise<Response>((resolve) => (answerHead = resolve));
        }
        if (u.endsWith("/changes/preview")) return Promise.resolve(previewResponse());
        if (u.endsWith("/changes/apply")) {
          return Promise.resolve(json({ summary: { changeId: "chg_1" }, revision: "rev_saved" }));
        }
        if (u.endsWith("/events")) return Promise.resolve(json(EVENTS));
        if (u.endsWith("/guests")) return Promise.resolve(json(GUESTS));
        if (u.endsWith("/households")) return Promise.resolve(json(HOUSEHOLDS));
        return Promise.resolve(fallback(url));
      });

      render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(answerHead).toBeDefined());
      fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });
      fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Save changes/i })));
      await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: /Confirm & save/i }));
      await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
      fireEvent.input(await waitFor(() => screen.getByDisplayValue("Ada")), {
        target: { value: "Ada B" },
      });

      answerHead!(json({ revision: "rev_saved" }));
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(
        screen.queryByText("Someone else changed the guest list since you opened the editor."),
      ).toBeNull();
      expect(screen.getByDisplayValue("Ada B")).toBeTruthy();
    });

    it("reads nothing more when the editor closed before the head answered", async () => {
      primeLoad();
      const first = render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
      first.unmount();
      authFetchMock.mockClear();
      let answerHead: ((res: Response) => void) | undefined;
      authFetchMock.mockImplementation((url: string) => {
        const u = String(url);
        if (u.endsWith("/changes/head") && !answerHead) {
          return new Promise<Response>((resolve) => {
            answerHead = resolve;
          });
        }
        if (u.endsWith("/changes/head")) return Promise.resolve(json({ revision: "rev_moved" }));
        if (u.endsWith("/events")) return Promise.resolve(json(EVENTS));
        if (u.endsWith("/guests")) return Promise.resolve(json(GUESTS));
        if (u.endsWith("/households")) return Promise.resolve(json(HOUSEHOLDS));
        return Promise.resolve(fallback(url));
      });

      const second = render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(1));
      second.unmount();
      answerHead!(json({ revision: "rev_moved" }));
      await new Promise((r) => setTimeout(r, 20));

      expect(authFetchMock).toHaveBeenCalledTimes(1);
    });

    it("records no head for the rows when one slice failed to load", async () => {
      authFetchMock.mockImplementation((url: string) => {
        const u = String(url);
        if (u.endsWith("/events")) return Promise.resolve(json(EVENTS));
        if (u.endsWith("/guests")) return Promise.resolve(json(GUESTS));
        if (u.endsWith("/households")) return Promise.resolve(json({ error: "boom" }, 500));
        return Promise.resolve(fallback(url));
      });
      const first = render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByText(/Could not load the guest list/i)).toBeTruthy());
      first.unmount();
      primeLoad();
      render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
      const urls = authFetchMock.mock.calls.map((c) => String(c[0]));
      expect(urls.some((u) => u.endsWith("/households"))).toBe(true);
      expect(urls.some((u) => u.endsWith("/guests"))).toBe(true);
    });

    it("saves again with the head read after the last save", async () => {
      let heads = ["rev_1", "rev_2"];
      const posted: Record<string, unknown>[] = [];
      authFetchMock.mockImplementation((url: string, init?: RequestInit) => {
        const u = String(url);
        if (u.endsWith("/changes/head")) {
          const revision = heads[0]!;
          heads = heads.length > 1 ? heads.slice(1) : heads;
          return Promise.resolve(json({ revision }));
        }
        if (u.endsWith("/changes/preview")) {
          posted.push(JSON.parse(String(init?.body)));
          return Promise.resolve(previewResponse());
        }
        if (u.endsWith("/changes/apply")) {
          return Promise.resolve(json({ summary: { changeId: "chg_1" } }));
        }
        if (u.endsWith("/events")) return Promise.resolve(json(EVENTS));
        if (u.endsWith("/guests")) return Promise.resolve(json(GUESTS));
        if (u.endsWith("/households")) return Promise.resolve(json(HOUSEHOLDS));
        return Promise.resolve(fallback(url));
      });
      render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());

      fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });
      fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Save changes/i })));
      await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: /Confirm & save/i }));
      await waitFor(() => expect(toastSuccess).toHaveBeenCalled());

      fireEvent.input(await waitFor(() => screen.getByDisplayValue("Ada")), {
        target: { value: "Ada B" },
      });
      fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Save changes/i })));
      await waitFor(() => expect(posted).toHaveLength(2));
      expect(posted.map((p) => p.baseRevision)).toEqual(["rev_1", "rev_2"]);
    });

    it("builds the next draft on the head the apply returned, without reading it again", async () => {
      const posted: Record<string, unknown>[] = [];
      let headReads = 0;
      authFetchMock.mockImplementation((url: string, init?: RequestInit) => {
        const u = String(url);
        if (u.endsWith("/changes/head")) {
          headReads += 1;
          return Promise.resolve(json({ revision: "rev_1" }));
        }
        if (u.endsWith("/changes/preview")) {
          posted.push(JSON.parse(String(init?.body)));
          return Promise.resolve(previewResponse());
        }
        if (u.endsWith("/changes/apply")) {
          return Promise.resolve(json({ summary: { changeId: "chg_1" }, revision: "rev_2" }));
        }
        if (u.endsWith("/events")) return Promise.resolve(json(EVENTS));
        if (u.endsWith("/guests")) return Promise.resolve(json(GUESTS));
        if (u.endsWith("/households")) return Promise.resolve(json(HOUSEHOLDS));
        return Promise.resolve(fallback(url));
      });
      render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());

      fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });
      fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Save changes/i })));
      await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: /Confirm & save/i }));
      await waitFor(() => expect(toastSuccess).toHaveBeenCalled());

      fireEvent.input(await waitFor(() => screen.getByDisplayValue("Ada")), {
        target: { value: "Ada B" },
      });
      fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Save changes/i })));
      await waitFor(() => expect(posted).toHaveLength(2));
      expect(posted.map((p) => p.baseRevision)).toEqual(["rev_1", "rev_2"]);
      expect(headReads).toBe(1);
    });

    it("says another save is under way when the apply is refused for that", async () => {
      primeLoad();
      render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
      fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });
      authFetchMock.mockImplementation((url: string) => {
        const u = String(url);
        if (u.endsWith("/changes/preview")) return Promise.resolve(previewResponse());
        if (u.endsWith("/changes/apply")) {
          return Promise.resolve(
            json(
              {
                error: "Another change is being saved — try again in a moment",
                reason: "change_in_progress",
              },
              409,
            ),
          );
        }
        return Promise.resolve(fallback(url));
      });
      fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Save changes/i })));
      await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: /Confirm & save/i }));
      await waitFor(() => expect(screen.getByText(/Another change is being saved/i)).toBeTruthy());
      expect(screen.queryByText(/changed elsewhere/i)).toBeNull();
      expect(screen.queryByRole("button", { name: /Reload and keep my edits/i })).toBeNull();
    });

    it("asks for Save again, not a reload, when the apply finds the preview expired", async () => {
      primeLoad();
      render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
      fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });
      authFetchMock.mockImplementation((url: string) => {
        const u = String(url);
        if (u.endsWith("/changes/preview")) return Promise.resolve(previewResponse());
        if (u.endsWith("/changes/apply")) {
          return Promise.resolve(
            json(
              {
                error: "This preview has expired — preview the change again",
                reason: "preview_expired",
              },
              409,
            ),
          );
        }
        return Promise.resolve(fallback(url));
      });
      fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Save changes/i })));
      await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: /Confirm & save/i }));

      await waitFor(() =>
        expect(screen.getByText(/Press Save changes to preview your edits again/)).toBeTruthy(),
      );
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.queryByText(/changed elsewhere/i)).toBeNull();
      expect(screen.queryByRole("button", { name: /Reload and keep my edits/i })).toBeNull();
      expect(screen.getByDisplayValue("Adaeze")).toBeTruthy();
      expect(screen.getByRole("button", { name: /Save changes/i })).toBeTruthy();
    });

    it("shows a load error, not a draft, when the head cannot be read", async () => {
      authFetchMock.mockImplementation((url: string) => {
        if (String(url).endsWith("/changes/head")) {
          return Promise.resolve(json({ error: "Internal error" }, 500));
        }
        return Promise.resolve(fallback(url));
      });
      render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByText(/Could not load the guest list/i)).toBeTruthy());
      expect(eventsFailedAccessor("wed_a")()).toBe(true);
      expect(screen.queryByLabelText("Household name")).toBeNull();
    });

    it("says someone else changed the list when the draft is older than the head", async () => {
      primeLoad();
      render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
      fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });

      authFetchMock.mockImplementation((url: string) => {
        if (String(url).endsWith("/changes/preview")) {
          return Promise.resolve(
            json({ error: "State changed — reload the editor", reason: "stale_draft" }, 409),
          );
        }
        return Promise.resolve(fallback(url));
      });
      fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Save changes/i })));
      await waitFor(() =>
        expect(screen.getByText(/Someone else changed the guest list/i)).toBeTruthy(),
      );
      expect(screen.getByRole("button", { name: /Reload and keep my edits/i })).toBeTruthy();
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  describe("reload and keep my edits", () => {
    const PATEL = {
      guestId: "g_9",
      familyId: "fam_p",
      publicId: "PATEL-CODE-0009",
      familyName: "Patel",
      firstName: "Raj",
      lastName: "Patel",
      nickname: null,
      events: ["evt_1"],
      codeSharedAt: null,
      firstOpenedAt: null,
      deactivatedAt: null,
    };
    const PATEL_HOUSEHOLD = {
      familyId: "fam_p",
      publicId: "PATEL-CODE-0009",
      familyName: "Patel",
      guestCount: 1,
      codeSharedAt: null,
      firstOpenedAt: null,
      deactivatedAt: null,
    };

    function coHostSaves(refusal: "preview" | "apply") {
      let head = "rev_1";
      let rows = { guests: GUESTS, households: HOUSEHOLDS };
      const posted: Record<string, unknown>[] = [];
      authFetchMock.mockImplementation((url: string, init?: RequestInit) => {
        const u = String(url);
        if (u.endsWith("/changes/head")) return Promise.resolve(json({ revision: head }));
        if (u.endsWith("/events")) return Promise.resolve(json(EVENTS));
        if (u.endsWith("/guests")) return Promise.resolve(json(rows.guests));
        if (u.endsWith("/households")) return Promise.resolve(json(rows.households));
        if (u.endsWith("/changes/preview")) {
          const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
          posted.push(body);
          if (refusal === "preview" && body.baseRevision === "rev_1") {
            head = "rev_2";
            rows = { guests: [...GUESTS, PATEL], households: [...HOUSEHOLDS, PATEL_HOUSEHOLD] };
            return Promise.resolve(
              json({ error: "State changed — reload the editor", reason: "stale_draft" }, 409),
            );
          }
          return Promise.resolve(previewResponse());
        }
        if (u.endsWith("/changes/apply") && refusal === "apply" && head === "rev_1") {
          head = "rev_2";
          rows = { guests: [...GUESTS, PATEL], households: [...HOUSEHOLDS, PATEL_HOUSEHOLD] };
          return Promise.resolve(
            json({ error: "State changed — re-preview", reason: "head_moved" }, 409),
          );
        }
        return Promise.resolve(fallback(url));
      });
      return posted;
    }

    it("reloads the new rows with the organiser's rename still in place, and saves on the new head", async () => {
      const posted = coHostSaves("preview");
      render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
      fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });

      fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Save changes/i })));
      fireEvent.click(
        await waitFor(() => screen.getByRole("button", { name: /Reload and keep my edits/i })),
      );

      await waitFor(() => expect(screen.getByDisplayValue("Raj")).toBeTruthy());
      expect(screen.getByDisplayValue("Adaeze")).toBeTruthy();
      expect(screen.getByRole("button", { name: /Save changes/i })).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: /Save changes/i }));
      await waitFor(() => expect(posted).toHaveLength(2));
      expect(posted[1]!.baseRevision).toBe("rev_2");
      const wire = posted[1]!.desiredState as DesiredStateWire;
      expect(wire.families.map((f) => f.familyName)).toEqual(["Sharma", "Patel"]);
      expect(wire.families[0]!.guests[0]).toMatchObject({ id: "g_1", firstName: "Adaeze" });
      expect(wire.families[1]!.guests[0]).toMatchObject({ id: "g_9", firstName: "Raj" });
    });

    it("offers the same reload when the apply finds the head has moved", async () => {
      const posted = coHostSaves("apply");
      render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
      fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });

      fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Save changes/i })));
      await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: /Confirm & save/i }));
      fireEvent.click(
        await waitFor(() => screen.getByRole("button", { name: /Reload and keep my edits/i })),
      );
      await waitFor(() => expect(screen.getByDisplayValue("Raj")).toBeTruthy());
      expect(screen.getByDisplayValue("Adaeze")).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: /Save changes/i }));
      await waitFor(() => expect(posted).toHaveLength(2));
      expect(posted[1]!.baseRevision).toBe("rev_2");
    });

    it("keeps the button and the edit when the reload fails", async () => {
      let failReload = false;
      authFetchMock.mockImplementation((url: string) => {
        const u = String(url);
        if (u.endsWith("/changes/head")) {
          return Promise.resolve(
            failReload ? json({ error: "Internal error" }, 500) : json({ revision: "rev_1" }),
          );
        }
        if (u.endsWith("/events")) return Promise.resolve(json(EVENTS));
        if (u.endsWith("/guests")) return Promise.resolve(json(GUESTS));
        if (u.endsWith("/households")) return Promise.resolve(json(HOUSEHOLDS));
        if (u.endsWith("/changes/preview")) {
          failReload = true;
          return Promise.resolve(
            json({ error: "State changed — reload the editor", reason: "stale_draft" }, 409),
          );
        }
        return Promise.resolve(fallback(url));
      });
      render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
      fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });
      fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Save changes/i })));
      fireEvent.click(
        await waitFor(() => screen.getByRole("button", { name: /Reload and keep my edits/i })),
      );

      await waitFor(() =>
        expect(screen.getByText(/Could not reload the guest list/i)).toBeTruthy(),
      );
      expect(screen.getByDisplayValue("Adaeze")).toBeTruthy();
      expect(screen.getByRole("button", { name: /Reload and keep my edits/i })).toBeTruthy();
    });

    it("sends an expired session to sign in when the reload finds it", async () => {
      let expire = false;
      authFetchMock.mockImplementation((url: string) => {
        const u = String(url);
        if (u.endsWith("/changes/head")) {
          return Promise.resolve(
            expire ? json({ error: "unauthenticated" }, 401) : json({ revision: "rev_1" }),
          );
        }
        if (u.endsWith("/events")) return Promise.resolve(json(EVENTS));
        if (u.endsWith("/guests")) return Promise.resolve(json(GUESTS));
        if (u.endsWith("/households")) return Promise.resolve(json(HOUSEHOLDS));
        if (u.endsWith("/changes/preview")) {
          expire = true;
          return Promise.resolve(
            json({ error: "State changed — reload the editor", reason: "stale_draft" }, 409),
          );
        }
        return Promise.resolve(fallback(url));
      });
      render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
      fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });
      fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Save changes/i })));
      fireEvent.click(
        await waitFor(() => screen.getByRole("button", { name: /Reload and keep my edits/i })),
      );
      await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
    });

    it("names an edit it could not keep", async () => {
      let head = "rev_1";
      let rows = { guests: GUESTS, households: HOUSEHOLDS };
      authFetchMock.mockImplementation((url: string) => {
        const u = String(url);
        if (u.endsWith("/changes/head")) return Promise.resolve(json({ revision: head }));
        if (u.endsWith("/events")) return Promise.resolve(json(EVENTS));
        if (u.endsWith("/guests")) return Promise.resolve(json(rows.guests));
        if (u.endsWith("/households")) return Promise.resolve(json(rows.households));
        if (u.endsWith("/changes/preview")) {
          head = "rev_2";
          rows = { guests: [PATEL], households: [PATEL_HOUSEHOLD] };
          return Promise.resolve(
            json({ error: "State changed — reload the editor", reason: "stale_draft" }, 409),
          );
        }
        return Promise.resolve(fallback(url));
      });
      render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
      fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });

      fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Save changes/i })));
      fireEvent.click(
        await waitFor(() => screen.getByRole("button", { name: /Reload and keep my edits/i })),
      );
      await waitFor(() => expect(screen.getByText(/“Sharma” was removed elsewhere/)).toBeTruthy());
      expect(screen.queryByDisplayValue("Adaeze")).toBeNull();
      expect(screen.getByDisplayValue("Raj")).toBeTruthy();
    });
  });

  describe("too many changes in a minute", () => {
    const SAYS =
      "Too many changes at once. Your edits are still here. Wait a minute, then save again.";

    async function saveRefusedAt(step: "preview" | "apply") {
      primeLoad();
      render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
      fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });
      authFetchMock.mockImplementation((url: string) => {
        const u = String(url);
        if (u.endsWith(`/changes/${step}`)) {
          return Promise.resolve(json({ error: "Too many requests" }, 429));
        }
        if (u.endsWith("/changes/preview")) return Promise.resolve(previewResponse());
        return Promise.resolve(fallback(url));
      });
      fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Save changes/i })));
    }

    it("keeps the draft, and Save changes, when the preview is refused", async () => {
      await saveRefusedAt("preview");
      await waitFor(() => expect(screen.getByRole("alert").textContent).toContain(SAYS));
      expect(screen.getByDisplayValue("Adaeze")).toBeTruthy();
      expect(screen.getByRole("button", { name: /Save changes/i })).toHaveProperty(
        "disabled",
        false,
      );
      expect(screen.queryByRole("button", { name: /Reload and keep my edits/i })).toBeNull();
    });

    it("keeps the preview open when the apply is refused", async () => {
      await saveRefusedAt("apply");
      await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: /Confirm & save/i }));
      await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain(SAYS));
      expect(screen.getByRole("button", { name: /Confirm & save/i })).toBeTruthy();
      expect(screen.getByDisplayValue("Adaeze")).toBeTruthy();
    });
  });

  describe("the guest cap refusing the apply", () => {
    const CAP_402 = {
      error: "payment_required",
      tier: "gold",
      limit: 100,
      current: 100,
    };

    it("closes a preview refused while writing, marks the draft stale and drops the cached rows", async () => {
      primeLoad();
      await ensureRsvpsLoaded("wed_a", async () => ({ events: [], withBadges: true }));
      const ask = vi.fn();
      render(() => (
        <WithHelp ask={ask}>
          <GuestsEditor weddingId="wed_a" />
        </WithHelp>
      ));
      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
      fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });
      authFetchMock.mockImplementation((url: string) => {
        const u = String(url);
        if (u.endsWith("/changes/preview")) return Promise.resolve(previewResponse());
        if (u.endsWith("/changes/apply")) {
          return Promise.resolve(json({ ...CAP_402, reason: "head_moved" }, 402));
        }
        return Promise.resolve(fallback(url));
      });

      fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Save changes/i })));
      await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: /Confirm & save/i }));

      await waitFor(() =>
        expect(document.body.textContent).toContain(
          "These changes would take you past your plan's limit of 100 guests. Remove some guests, or upgrade to Gold. Some of them may already be saved, so reload before you save again.",
        ),
      );
      expect(document.body.textContent).not.toMatch(/payment_required/);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.getByRole("button", { name: /Reload and keep my edits/i })).toBeTruthy();
      expect(hasCachedGuests("wed_a")).toBe(false);
      expect(hasCachedHouseholds("wed_a")).toBe(false);
      expect(hasTableRsvps("wed_a")).toBe(false);
      fireEvent.click(screen.getByRole("button", { name: "Ask for help" }));
      expect(ask).toHaveBeenCalledWith({ ...HELP_PLACE, reason: "plan_full" });
    });

    it("keeps a preview refused before writing open, and names the cap inside it", async () => {
      primeLoad();
      const ask = vi.fn();
      render(() => (
        <WithHelp ask={ask}>
          <GuestsEditor weddingId="wed_a" />
        </WithHelp>
      ));
      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
      fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });
      authFetchMock.mockImplementation((url: string) => {
        const u = String(url);
        if (u.endsWith("/changes/preview")) return Promise.resolve(previewResponse());
        if (u.endsWith("/changes/apply")) return Promise.resolve(json(CAP_402, 402));
        return Promise.resolve(fallback(url));
      });

      fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Save changes/i })));
      await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: /Confirm & save/i }));

      await waitFor(() =>
        expect(screen.getByRole("dialog").textContent).toContain(
          "These changes would take you past your plan's limit of 100 guests. Remove some guests, or upgrade to Gold.",
        ),
      );
      expect(document.body.textContent).not.toMatch(/payment_required/);
      expect(document.body.textContent).not.toMatch(/may already be saved/);
      expect(screen.queryByRole("button", { name: /Reload and keep my edits/i })).toBeNull();
      const inDialog = within(screen.getByRole("dialog"));
      fireEvent.click(inDialog.getByRole("button", { name: "Ask for help" }));
      expect(ask).toHaveBeenCalledWith({ ...HELP_PLACE, reason: "plan_full" });

      fireEvent.click(inDialog.getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      const bar = screen.getByRole("button", { name: "Discard changes" }).closest(".fixed")!;
      fireEvent.click(within(bar as HTMLElement).getByRole("button", { name: "Ask for help" }));
      expect(ask).toHaveBeenCalledTimes(2);
      expect(ask).toHaveBeenLastCalledWith({ ...HELP_PLACE, reason: "plan_full" });
    });
  });

  it("drops the draft when the reload after a successful apply fails, and re-seeds on remount", async () => {
    primeLoad();
    const first = render(() => <GuestsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());

    fireEvent.click(screen.getAllByRole("button", { name: /Add household/i })[0]!);
    const names = screen.getAllByLabelText("Household name") as HTMLInputElement[];
    fireEvent.input(names[names.length - 1]!, { target: { value: "Newcomer" } });

    let applied = false;
    authFetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.endsWith("/changes/preview")) return Promise.resolve(previewResponse());
      if (u.endsWith("/changes/apply")) {
        applied = true;
        return Promise.resolve(json({ summary: { changeId: "chg_1" } }));
      }
      if (applied) return Promise.resolve(json({ error: "Internal error" }, 500));
      return Promise.resolve(fallback(url));
    });

    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Save changes/i })));
    await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Confirm & save/i }));

    await waitFor(() =>
      expect(screen.getByText(/Saved, but the editor could not reload/i)).toBeTruthy(),
    );
    expect(screen.queryByRole("button", { name: /Save changes/i })).toBeNull();
    expect(screen.queryByLabelText("Household name")).toBeNull();
    expect(screen.queryByRole("button", { name: /Add household/i })).toBeNull();
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(confirmNavigation()).toBe(true);

    first.unmount();
    primeLoad();
    render(() => <GuestsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
    expect(screen.queryByDisplayValue("Newcomer")).toBeNull();
    expect(screen.queryByRole("button", { name: /Save changes/i })).toBeNull();
  });

  it("drops the draft before signing in again when the reload finds the session expired", async () => {
    primeLoad();
    render(() => <GuestsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
    fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });

    let applied = false;
    authFetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.endsWith("/changes/preview")) return Promise.resolve(previewResponse());
      if (u.endsWith("/changes/apply")) {
        applied = true;
        return Promise.resolve(json({ summary: { changeId: "chg_1" } }));
      }
      if (applied) return Promise.reject(new Error("AuthExpiredError"));
      return Promise.resolve(fallback(url));
    });

    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Save changes/i })));
    await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Confirm & save/i }));

    await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: /Save changes/i })).toBeNull();
    expect(screen.queryByLabelText("Household name")).toBeNull();
    expect(confirmNavigation()).toBe(true);
  });

  it("names a save that removes every household, and confirms the count on apply", async () => {
    primeLoad();
    render(() => <GuestsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Delete household/i }));

    let applyBody: Record<string, unknown> | null = null;
    authFetchMock.mockImplementation((url: string, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith("/changes/preview")) {
        return Promise.resolve(previewResponse({ clears: { events: 0, households: 1 } }));
      }
      if (u.endsWith("/changes/apply")) {
        applyBody = JSON.parse(String(init?.body));
        return Promise.resolve(json({ summary: { changeId: "chg_1" } }));
      }
      if (u.endsWith("/events")) return Promise.resolve(json(EVENTS));
      if (u.endsWith("/guests")) return Promise.resolve(json([]));
      if (u.endsWith("/households")) return Promise.resolve(json([]));
      return Promise.resolve(fallback(url));
    });

    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Save changes/i })));
    await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
    expect(screen.getByRole("dialog").textContent).toMatch(/deletes every household \(1\)/i);

    fireEvent.click(screen.getByRole("button", { name: /Confirm & save/i }));
    await waitFor(() => expect(applyBody).not.toBeNull());
    expect(applyBody).toEqual({ changeId: "chg_1", confirmClears: { events: 0, households: 1 } });
  });
});

describe("GuestsEditor's hold on the panel", () => {
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
    __resetGuestsCache();
    __resetHouseholdsCache();
    __resetEventsCache();
  });

  function renderHeld() {
    const released = vi.fn();
    const bar: ViewBarContextValue = {
      mount: () => undefined,
      panelWidth: () => null,
      hold: () => released,
      replaceTabs: () => () => {},
    };
    render(() => (
      <ViewBarContext value={bar}>
        <GuestsEditor weddingId="wed_a" />
      </ViewBarContext>
    ));
    return released;
  }

  it("holds the panel until the guest list arrives", async () => {
    let answer: () => void = () => {};
    const gate = new Promise<void>((resolve) => (answer = resolve));
    authFetchMock.mockImplementation(async (url: string) => {
      await gate;
      if (String(url).endsWith("/events")) return json(EVENTS);
      if (String(url).endsWith("/guests")) return json(GUESTS);
      if (String(url).endsWith("/households")) return json(HOUSEHOLDS);
      return fallback(url);
    });
    const released = renderHeld();
    await waitFor(() => expect(authFetchMock).toHaveBeenCalled());
    expect(released).not.toHaveBeenCalled();

    answer();
    await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
    expect(released).toHaveBeenCalledTimes(1);
  });

  it("lets the panel go when the guest list cannot be read", async () => {
    authFetchMock.mockImplementation(() => Promise.reject(new TypeError("Failed to fetch")));
    const released = renderHeld();
    await waitFor(() => expect(screen.getByText(/Could not load the guest list/i)).toBeTruthy());
    expect(released).toHaveBeenCalledTimes(1);
  });
});

// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * GuestsEditor is the interactive guest editor (E5): a household-grouped editable
 * list with a per-guest × per-event attendance matrix and a Save flow that posts
 * the whole draft as DesiredState to changes/preview, renders the shared preview,
 * then applies. Auth/api/toast are stubbed; the stores are reset per test.
 */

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
import { __resetEventsCache, ensureEventsLoaded } from "../../src/lib/events-store";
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

/** The change head each editor reads before it loads its rows. */
const HEAD = "rev_head";

/** What an unrouted request gets: the change head for `/changes/head`, else `{}`. */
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

/** A second guest in the same household, so a delete has something to leave
 *  behind (and so the row that survives can be told apart from the one that
 *  doesn't). */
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

/** Prime the onMount events + guests + households loads (order-independent —
 *  the component requests all three; each URL is matched below). */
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
    // Guest name field + the event column header.
    expect(screen.getByDisplayValue("Ada")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Ceremony" })).toBeTruthy();
    // The attendance checkbox for Ada × Ceremony is present + checked.
    const box = screen.getByRole("checkbox", { name: /Ada attends Ceremony/i });
    expect((box as HTMLInputElement).checked).toBe(true);
  });

  // The draft-save posts the WHOLE DesiredState,
  // so a household slice that resolves without filling the cache must not
  // fall back to `?? []` — that reads as "delete every household", taking its
  // live claim code with it. A generation-discarded load (an invalidate
  // landing while `ensureHouseholdsLoaded`'s fetch is still in flight — the
  // exact sequence a real save-then-refetch produces) resolves `false` rather
  // than throwing, so this is reachable without a rejected fetch.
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

    // Wait for the households fetch to actually be issued before invalidating
    // — otherwise the invalidate could land before `ensureHouseholdsLoaded`
    // even reads the starting generation, which isn't the race this targets.
    await waitFor(() =>
      expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/households"))).toBe(true),
    );

    // A mutation elsewhere invalidates households for this wedding WHILE the
    // fetch above is still in flight — this is what a save-then-refetch does
    // for real. It bumps the generation the in-flight load started under.
    invalidateHouseholds("wed_a");

    // The in-flight fetch now resolves — but against a generation that has
    // since moved on, so `ensureHouseholdsLoaded` discards the rows instead
    // of caching them and resolves `false`.
    resolveHouseholdsFetch(json(HOUSEHOLDS));

    // The load must surface as an error, not seed the draft from an empty
    // household slice: the roster never renders, and neither does a blank
    // state that would let Save reach the wire with every household wiped.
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

    fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "" } });
    await waitFor(() => expect(screen.getByText(/First name is required/i)).toBeTruthy());
    const save = screen.getByRole("button", { name: /Save changes/i }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    // The error row spans the whole table, Email and event columns included.
    const cell = screen.getByText(/First name is required/i).closest("td")!;
    const headers = cell.closest("table")!.querySelectorAll("thead th");
    expect(cell.colSpan).toBe(headers.length);
  });

  // A refused address is announced on the field itself: invalid, and
  // described by the row's error, as assistive technology reads it.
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
            })),
          ),
        );
      }
      if (String(url).endsWith("/households")) return Promise.resolve(json(HOUSEHOLDS));
      return Promise.resolve(fallback(url));
    });
    render(() => <GuestsEditor weddingId="wed_a" />);
    // A host's address is a field, filled in, and points at no error yet.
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

  /** Load `events` in place of the default schedule, with the default guests. */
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
    // A guests save writes no event, so the API checks no event field on it,
    // and an unchanged one is taken as stored on any save. Neither does this
    // editor wait on them.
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
    expect(screen.getByText(/Fix 1 error before saving/i)).toBeTruthy();
  });

  it("counts every error a guests save waits on, and none it does not", async () => {
    // The duplicate name counts. The stored blank name and zone do not: the
    // save sends them as stored, and the API takes them so.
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
    expect(screen.getByText("Fix 1 error before saving.")).toBeTruthy();
    // The one error is on an event, which this editor shows nowhere: the
    // words name it, and no button offers a field that is not there.
    expect(screen.queryByRole("button", { name: /^Fix / })).toBeNull();
  });

  /**
   * "Fix N errors" takes focus to the first error on a card, wherever it is:
   * the first card in list order holding one, and in it the household's name
   * before any guest's field. Where the address is a guest's only error, the
   * Email field is the target (`GuestsStack.browser.test.tsx`, which also
   * checks where the field lands).
   */
  describe("Fix N errors", () => {
    const OKAFOR = {
      familyId: "fam_b",
      publicId: "OKAFOR-KITE-88R3",
      familyName: "Okafor",
    };

    /** Sharma (Ada) first, then Okafor (Chidi). */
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
      // Two errors, the event's clash and the guest's blank name: the count
      // names both, and the button goes to the one on the card.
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

    // Make an edit.
    fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });
    await waitFor(() => expect(screen.getByRole("button", { name: /Save changes/i })).toBeTruthy());

    // The preview POST returns a plan with a warning; then the apply POST; then
    // the reload (events + guests) — matched by URL in the impl below.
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

    // The shared preview modal appears with the diff + warning.
    await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
    expect(screen.getByText(/keep their RSVPs/i)).toBeTruthy();

    // Confirm apply (the modal's confirm button is labelled distinctly).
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

    // The apply call carried the previewed changeId.
    const applyCall = authFetchMock.mock.calls.find(
      (c) => String(c[0]) === "https://api.test/api/organiser/weddings/wed_a/changes/apply",
    )!;
    // Exactly the id: an ordinary save's `clears` is null, and a `confirmClears:
    // null` would fail the API's decode and refuse every save.
    expect(JSON.parse(String((applyCall[1] as RequestInit).body))).toEqual({ changeId: "chg_1" });
    // The replies the RSVP table and the Overview show are read again.
    expect(hasTableRsvps("wed_a")).toBe(false);
  });

  it("adds a household and a guest", async () => {
    primeLoad();
    render(() => <GuestsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: /Add household/i }));
    // A new blank household field appears (the "New — code minted on save" badge).
    await waitFor(() => expect(screen.getByText(/code minted on save/i)).toBeTruthy());
  });

  it("takes focus to the new household's name, wherever the list was scrolled", async () => {
    // Add household sits in the stuck view bar, so the card it adds can be a
    // long way down the page; the name field is the first thing to fill in.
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
    // The cards' list is drawn by the update that adds the first household,
    // so it is there to hand the new card focus.
    authFetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.endsWith("/events")) return Promise.resolve(json(EVENTS));
      if (u.endsWith("/guests") || u.endsWith("/households")) return Promise.resolve(json([]));
      return Promise.resolve(fallback(url));
    });
    render(() => <GuestsEditor weddingId="wed_a" />);
    await screen.findByText("No households yet");

    // The empty state's own button, after the bar's.
    fireEvent.click(screen.getAllByRole("button", { name: "Add household" }).at(-1)!);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Household name" })),
    );
  });

  /**
   * Deletion is the whole point of these: the editor expresses it by dropping
   * the row from the DesiredState it posts, so anything that keeps the row in
   * the payload — or never marks the draft dirty — is a delete that silently
   * doesn't happen, which is exactly what an organiser sees as "the guest I
   * deleted came back after a reload".
   */
  describe("deleting", () => {
    /** Load with two guests in the one household. */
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

    /**
     * The envelope the editor POSTs to `changes/preview`. The wire shape is
     * already named in `guest-event-draft` — the assertions below read the
     * real thing, so they should be checked against it rather than against an
     * `unknown` each test re-describes for itself.
     */
    interface PreviewPost {
      desiredState: DesiredStateWire;
    }

    /** Swap in a preview stub that records the posted DesiredState. */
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
      // A guests save governs no event, so its events carry only what the
      // attendance columns need: no description and no venue name.
      expect(posted.desiredState.events.map((e) => ["description" in e, "venueName" in e])).toEqual(
        [[false, false]],
      );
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
    // The guest rows can't describe this household — only the households read
    // can. If the editor didn't carry it, the next save would delete it and its
    // claim code without ever having shown it.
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
    // Showing it is not an edit — the save bar stays away.
    expect(screen.queryByRole("button", { name: /Save changes/i })).toBeNull();
  });

  it("registers beforeunload only while the draft is dirty", async () => {
    primeLoad();
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    render(() => <GuestsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());

    const beforeUnloadAdds = () => add.mock.calls.filter((c) => c[0] === "beforeunload").length;
    // Clean draft ⇒ no listener. Registering unconditionally is the obvious
    // "simplification" and it makes the page bfcache-ineligible in Firefox/Safari.
    expect(beforeUnloadAdds()).toBe(0);

    fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });
    await waitFor(() => expect(beforeUnloadAdds()).toBe(1));

    // …and it comes off again once the draft is clean (undo back to baseline).
    fireEvent.click(screen.getByRole("button", { name: /^Undo$/i }));
    await waitFor(() => expect(remove.mock.calls.some((c) => c[0] === "beforeunload")).toBe(true));
    add.mockRestore();
    remove.mockRestore();
  });

  it("keeps the preview modal open on a failed apply and says why", async () => {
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
        return Promise.resolve(json({ error: "Apply failed" }, 500));
      return Promise.resolve(fallback(url));
    });

    fireEvent.click(screen.getByRole("button", { name: /Save changes/i }));
    await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Confirm & save/i }));

    // A retryable failure leaves the modal up — and the error has to render
    // INSIDE it, because the sticky bar it would otherwise appear in sits behind
    // this modal's overlay ("nothing happened at all", from the organiser's side).
    await waitFor(() => expect(screen.getByRole("dialog").textContent).toMatch(/Apply failed/i));
  });

  it("guards in-app navigation while the draft is dirty", async () => {
    primeLoad();
    render(() => <GuestsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
    // Clean draft ⇒ navigation is free.
    expect(confirmNavigation()).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /Remove Ada/i }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Save changes/i })).toBeTruthy());

    // Dirty ⇒ the guard asks. Without it, a stray sidebar click threw the
    // deletion away with no prompt at all.
    // happy-dom ships no window.confirm — stub it, as unsaved-guard's own tests do.
    const confirmSpy = vi.fn().mockReturnValue(false);
    vi.stubGlobal("confirm", confirmSpy);
    expect(confirmNavigation()).toBe(false);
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
    // A 409 means the previewed diff is stale, so the modal is dismissed —
    // re-confirming it could only 409 again.
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  /** A preview body with nothing in it but what a test sets. */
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

  /**
   * The draft is built once, at load, and the save reads every row it lacks as
   * a removal. So it carries the change head it was loaded at, read BEFORE the
   * rows: rows read first could miss a co-host's change the head already
   * counts.
   */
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

      // The guests editor never changes the schedule, so its save carries no
      // authority over it.
      expect(posted!.scope).toBe("guests");
      expect(posted!.removeManual).toBe(true);
      expect(posted!.baseRevision).toBe(HEAD);
    });

    it("loads all three slices fresh even when the shared caches already hold them", async () => {
      // Other views filled the caches earlier. Those rows could predate the
      // head the editor is about to read, so none of them may seed the draft —
      // a household missing from a stale households slice would be removed.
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
      // Not drawn from the caches first either: nothing vouches for their age.
      expect(screen.queryByDisplayValue("Stale")).toBeNull();

      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
      expect(screen.queryByDisplayValue("Stale")).toBeNull();
      expect(screen.getByDisplayValue("Code Only")).toBeTruthy();
      // One attendance column per household card, each named from the fresh schedule.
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
      // Drawn in the mount itself, from the rows read after the recorded head.
      expect(screen.getByDisplayValue("Ada")).toBeTruthy();
      expect(authFetchMock).not.toHaveBeenCalled();
      // Then, once drawn, the head is checked; it has not moved, so no row is read.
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
      // The seat lost its edit rights: the editor-only head is refused.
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
      // The edits stay: no row is read to replace them.
      expect(authFetchMock).toHaveBeenCalledTimes(1);
    });

    it("keeps an edit made while the moved head's rows are read, and holds Save until they land", async () => {
      primeLoad();
      const first = render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
      first.unmount();
      authFetchMock.mockClear();
      // A co-host added the Okafor household since the rows were cached.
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
      // Save waits for the rows: a save now would start a second reload beside them.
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
      // Saved before the head check answers, then edited again.
      fireEvent.input(screen.getByDisplayValue("Ada"), { target: { value: "Adaeze" } });
      fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Save changes/i })));
      await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: /Confirm & save/i }));
      await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
      fireEvent.input(await waitFor(() => screen.getByDisplayValue("Ada")), {
        target: { value: "Ada B" },
      });

      // The head the check reads is the one this tab's own save left.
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
      // The households slice now loads, but the events and guests rows have no
      // recorded head of their own: the editor reads the head and every slice.
      render(() => <GuestsEditor weddingId="wed_a" />);
      await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());
      const urls = authFetchMock.mock.calls.map((c) => String(c[0]));
      expect(urls.some((u) => u.endsWith("/households"))).toBe(true);
      expect(urls.some((u) => u.endsWith("/guests"))).toBe(true);
    });

    it("saves again with the head read after the last save", async () => {
      // The head moves with every commit, including this editor's own; a
      // second save still sending the first head would be refused every time.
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
      // The edit is still there to save.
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

  /**
   * A co-host's save makes this draft stale. Reloading with the edits kept
   * reads the new head and rows, and puts the organiser's unsaved edits back
   * on top, so nothing has to be redone and the next save is not refused.
   */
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

    /** Loads at rev_1; after the refusal the server holds Patel at rev_2. */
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

      // The co-host's household is there, and so is the organiser's rename.
      await waitFor(() => expect(screen.getByDisplayValue("Raj")).toBeTruthy());
      expect(screen.getByDisplayValue("Adaeze")).toBeTruthy();
      // Still dirty: the rename is unsaved.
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
      // The co-host deleted Ada's household while the organiser renamed her.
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

  /**
   * The apply answers 402 when the change would take the wedding past its
   * tier's guest cap. Refused by the check before the write, nothing was saved
   * and the same preview applies after an upgrade. Refused while writing
   * (`reason: "head_moved"`), the batches before the refused one are saved and
   * the head has moved, so the preview is spent and the draft is stale.
   */
  describe("the guest cap refusing the apply", () => {
    const CAP_402 = {
      error: "payment_required",
      entitlement: "capacity",
      tier: "gold",
      limit: 100,
      current: 100,
    };

    it("closes a preview refused while writing, marks the draft stale and drops the cached rows", async () => {
      primeLoad();
      await ensureRsvpsLoaded("wed_a", async () => ({ events: [], withBadges: true }));
      render(() => <GuestsEditor weddingId="wed_a" />);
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
      // Confirming the spent preview again could only be refused.
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.getByRole("button", { name: /Reload and keep my edits/i })).toBeTruthy();
      // What the change saved is not in the shared caches the other views read.
      expect(hasCachedGuests("wed_a")).toBe(false);
      expect(hasCachedHouseholds("wed_a")).toBe(false);
      expect(hasTableRsvps("wed_a")).toBe(false);
    });

    it("keeps a preview refused before writing open, and names the cap inside it", async () => {
      primeLoad();
      render(() => <GuestsEditor weddingId="wed_a" />);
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

      // Nothing was saved: the same preview applies after an upgrade.
      await waitFor(() =>
        expect(screen.getByRole("dialog").textContent).toContain(
          "These changes would take you past your plan's limit of 100 guests. Remove some guests, or upgrade to Gold.",
        ),
      );
      expect(document.body.textContent).not.toMatch(/payment_required/);
      expect(document.body.textContent).not.toMatch(/may already be saved/);
      expect(screen.queryByRole("button", { name: /Reload and keep my edits/i })).toBeNull();
    });
  });

  /**
   * The apply went through, but the reload that would hand the draft the new
   * rows' server ids did not. That draft still describes the households it
   * just created as new, so saving it again would create them a second time
   * (and remove the first ones, claim codes and all).
   */
  it("drops the draft when the reload after a successful apply fails, and re-seeds on remount", async () => {
    primeLoad();
    const first = render(() => <GuestsEditor weddingId="wed_a" />);
    await waitFor(() => expect(screen.getByDisplayValue("Ada")).toBeTruthy());

    // A new household — the kind of row that has no id until the reload.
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
      // Every read after the apply fails.
      if (applied) return Promise.resolve(json({ error: "Internal error" }, 500));
      return Promise.resolve(fallback(url));
    });

    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Save changes/i })));
    await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Confirm & save/i }));

    await waitFor(() =>
      expect(screen.getByText(/Saved, but the editor could not reload/i)).toBeTruthy(),
    );
    // Nothing left to save: no bar, no rows, no way to add one.
    expect(screen.queryByRole("button", { name: /Save changes/i })).toBeNull();
    expect(screen.queryByLabelText("Household name")).toBeNull();
    expect(screen.queryByRole("button", { name: /Add household/i })).toBeNull();
    expect(toastSuccess).not.toHaveBeenCalled();
    // Nothing unsaved to guard, either.
    expect(confirmNavigation()).toBe(true);

    // Opening the editor again seeds it from the server.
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
    // A cancelled redirect must not leave the stale draft saveable either.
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
    expect(screen.getByRole("dialog").textContent).toMatch(/removes every household \(1\)/i);

    fireEvent.click(screen.getByRole("button", { name: /Confirm & save/i }));
    await waitFor(() => expect(applyBody).not.toBeNull());
    expect(applyBody).toEqual({ changeId: "chg_1", confirmClears: { events: 0, households: 1 } });
  });
});

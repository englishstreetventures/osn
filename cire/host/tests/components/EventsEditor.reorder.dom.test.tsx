import { readFileSync } from "node:fs";
import { join } from "node:path";

import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});

vi.mock("@shared/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("../../src/lib/api", async () => {
  const actual = await vi.importActual<typeof import("../../src/lib/api")>("../../src/lib/api");
  return {
    ...actual,
    apiUrl: (path: string) => `https://api.test${path}`,
    isAuthExpired: () => false,
    redirectToLogin: () => {},
  };
});

import EventsEditor from "../../src/components/EventsEditor";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetGuestsCache } from "../../src/lib/guests-store";
import { __resetHouseholdsCache } from "../../src/lib/households-store";
import { authFetchMock, resetOrganiserMocks } from "../test-support/mocks";

function json(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

const HEAD = "rev_head";

function fallback(url: unknown) {
  return String(url).endsWith("/changes/head") ? json({ revision: HEAD }) : json({});
}

const baseEvent = {
  slug: "",
  endAt: "",
  timezone: "Australia/Sydney",
  address: null,
  description: "",
  dressCodeDescription: null,
  dressCodePalette: null,
  pinterestUrl: null,
  mapsUrl: null,
  imageUrl: null,
  imageCrop: null,
};

const EVENTS = [
  {
    ...baseEvent,
    id: "evt_1",
    name: "Ceremony",
    sortOrder: 0,
    startAt: "2026-11-14T15:00:00+11:00",
  },
  {
    ...baseEvent,
    id: "evt_2",
    name: "Reception",
    sortOrder: 1,
    startAt: "2026-11-14T18:00:00+11:00",
  },
  { ...baseEvent, id: "evt_3", name: "Brunch", sortOrder: 2, startAt: "2026-11-15T10:00:00+11:00" },
];

const ROW_HEIGHT = 100;

function rows() {
  const list = document.querySelector('ul[data-testid="event-list"]');
  return [...(list?.querySelectorAll(":scope > li") ?? [])] as HTMLLIElement[];
}

function stubRowGeometry() {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
    this: Element,
  ): DOMRect {
    const index = rows().indexOf(this as HTMLLIElement);
    if (index === -1) return new DOMRect(0, 0, 0, 0);
    return new DOMRect(0, index * ROW_HEIGHT, 500, ROW_HEIGHT);
  });
}

function renderedOrder() {
  return rows().map((li) => li.querySelector("p")?.textContent?.trim() ?? "");
}

function gripLabels() {
  return rows().map(
    (li) =>
      [...li.querySelectorAll("button")]
        .find((b) => (b.getAttribute("aria-label") ?? "").startsWith("Reorder "))
        ?.getAttribute("aria-label") ?? "",
  );
}

function grip(name: string) {
  return screen.getByRole("button", { name: new RegExp(`Reorder ${name}`, "i") });
}

function liveRegion() {
  return screen.getByRole("status");
}

beforeEach(() => {
  Object.defineProperty(window, "confirm", {
    configurable: true,
    value: vi.fn().mockReturnValue(true),
  });
  authFetchMock.mockImplementation((url: string) => {
    if (String(url).endsWith("/events")) return Promise.resolve(json(EVENTS));
    if (String(url).endsWith("/guests")) return Promise.resolve(json([]));
    if (String(url).endsWith("/households")) return Promise.resolve(json([]));
    return Promise.resolve(fallback(url));
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  resetOrganiserMocks();
  __resetGuestsCache();
  __resetHouseholdsCache();
  __resetEventsCache();
});

async function mounted() {
  render(() => <EventsEditor weddingId="wed_a" />);
  await waitFor(() => expect(screen.getByText("Brunch")).toBeTruthy());
  expect(renderedOrder()).toEqual(["Ceremony", "Reception", "Brunch"]);
}

describe("EventsEditor — re-ordering by keyboard", () => {
  it("moves a row down with ArrowDown from the focused grip", async () => {
    await mounted();

    fireEvent.keyDown(grip("Ceremony"), { key: "ArrowDown" });

    await waitFor(() => expect(renderedOrder()).toEqual(["Reception", "Ceremony", "Brunch"]));
    expect(screen.getByRole("status").textContent).toMatch(/Ceremony moved to position 2 of 3/i);
    expect(screen.getByRole("button", { name: /Save changes/i })).toBeTruthy();
  });

  it("moves a row up with ArrowUp", async () => {
    await mounted();

    fireEvent.keyDown(grip("Brunch"), { key: "ArrowUp" });

    await waitFor(() => expect(renderedOrder()).toEqual(["Ceremony", "Brunch", "Reception"]));
    expect(screen.getByRole("status").textContent).toMatch(/Brunch moved to position 2 of 3/i);
  });

  it("keeps focus on the moved row's grip so it can be moved again", async () => {
    await mounted();

    const handle = grip("Ceremony");
    handle.focus();
    fireEvent.keyDown(handle, { key: "ArrowDown" });
    await waitFor(() => expect(renderedOrder()).toEqual(["Reception", "Ceremony", "Brunch"]));

    expect(grip("Ceremony")).toBe(handle);
    expect(document.activeElement).toBe(handle);
    fireEvent.keyDown(handle, { key: "ArrowDown" });
    await waitFor(() => expect(renderedOrder()).toEqual(["Reception", "Brunch", "Ceremony"]));
  });

  it("ignores a move off either end of the list", async () => {
    await mounted();

    fireEvent.keyDown(grip("Ceremony"), { key: "ArrowUp" });
    fireEvent.keyDown(grip("Brunch"), { key: "ArrowDown" });

    expect(renderedOrder()).toEqual(["Ceremony", "Reception", "Brunch"]);
    expect(screen.queryByRole("button", { name: /Save changes/i })).toBeNull();
  });

  it("leaves other keys alone", async () => {
    await mounted();

    fireEvent.keyDown(grip("Ceremony"), { key: "ArrowLeft" });
    fireEvent.keyDown(grip("Ceremony"), { key: "Enter" });

    expect(renderedOrder()).toEqual(["Ceremony", "Reception", "Brunch"]);
  });

  it("re-labels every grip with its new position after a move", async () => {
    await mounted();
    expect(gripLabels()).toEqual([
      "Reorder Ceremony, position 1 of 3",
      "Reorder Reception, position 2 of 3",
      "Reorder Brunch, position 3 of 3",
    ]);

    fireEvent.keyDown(grip("Ceremony"), { key: "ArrowDown" });
    await waitFor(() => expect(renderedOrder()).toEqual(["Reception", "Ceremony", "Brunch"]));

    expect(gripLabels()).toEqual([
      "Reorder Reception, position 1 of 3",
      "Reorder Ceremony, position 2 of 3",
      "Reorder Brunch, position 3 of 3",
    ]);
  });

  it("re-announces an identical consecutive move", async () => {
    await mounted();

    fireEvent.keyDown(grip("Ceremony"), { key: "ArrowDown" });
    await waitFor(() => expect(liveRegion().textContent).toMatch(/position 2 of 3/i));

    const seen: string[] = [];
    new MutationObserver((records) => {
      for (const _ of records) seen.push(liveRegion().textContent ?? "");
    }).observe(liveRegion(), { childList: true, characterData: true, subtree: true });

    fireEvent.keyDown(grip("Reception"), { key: "ArrowDown" });
    await waitFor(() => expect(renderedOrder()).toEqual(["Ceremony", "Reception", "Brunch"]));
    fireEvent.keyDown(grip("Ceremony"), { key: "ArrowDown" });
    await waitFor(() => expect(renderedOrder()).toEqual(["Reception", "Ceremony", "Brunch"]));

    await waitFor(() => expect(seen.length).toBeGreaterThan(0));
    expect(liveRegion().textContent).toMatch(/Ceremony moved to position 2 of 3/i);
  });

  it("clears a stale announcement when the move is undone", async () => {
    await mounted();

    fireEvent.keyDown(grip("Ceremony"), { key: "ArrowDown" });
    await waitFor(() => expect(liveRegion().textContent).toMatch(/position 2 of 3/i));

    fireEvent.click(screen.getByRole("button", { name: /^Undo$/i }));

    await waitFor(() => expect(renderedOrder()).toEqual(["Ceremony", "Reception", "Brunch"]));
    expect(liveRegion().textContent).toBe("");
  });

  it("names an unnamed event the same way the row does", async () => {
    await mounted();

    fireEvent.click(screen.getByRole("button", { name: /Add event/i }));
    await waitFor(() => expect(rows()).toHaveLength(4));

    expect(gripLabels()).toEqual([
      "Reorder Ceremony, position 1 of 4",
      "Reorder Reception, position 2 of 4",
      "Reorder Brunch, position 3 of 4",
      "Reorder Untitled event, position 4 of 4",
    ]);
    expect(renderedOrder()[3]).toBe("Untitled event");

    fireEvent.keyDown(grip("Untitled event"), { key: "ArrowUp" });
    await waitFor(() =>
      expect(liveRegion().textContent).toMatch(/Untitled event moved to position 3 of 4/i),
    );
  });

  it("still re-orders after the sortable id list changes", async () => {
    await mounted();

    fireEvent.click(screen.getAllByRole("button", { name: /^Delete$/i })[1]!);
    await waitFor(() => expect(renderedOrder()).toEqual(["Ceremony", "Brunch"]));

    fireEvent.keyDown(grip("Brunch"), { key: "ArrowUp" });
    await waitFor(() => expect(renderedOrder()).toEqual(["Brunch", "Ceremony"]));
    expect(liveRegion().textContent).toMatch(/Brunch moved to position 1 of 2/i);
  });

  it("ignores auto-repeat so a held key is one move, not thirty", async () => {
    await mounted();

    const handle = grip("Ceremony");
    fireEvent.keyDown(handle, { key: "ArrowDown" });
    await waitFor(() => expect(renderedOrder()).toEqual(["Reception", "Ceremony", "Brunch"]));

    for (let i = 0; i < 20; i++) fireEvent.keyDown(handle, { key: "ArrowDown", repeat: true });

    expect(renderedOrder()).toEqual(["Reception", "Ceremony", "Brunch"]);
    fireEvent.click(screen.getByRole("button", { name: /^Undo$/i }));
    await waitFor(() => expect(renderedOrder()).toEqual(["Ceremony", "Reception", "Brunch"]));
    expect(screen.queryByRole("button", { name: /Save changes/i })).toBeNull();
  });

  it("traps Up/Down on a focused grip even at the list ends", async () => {
    await mounted();

    const top = new KeyboardEvent("keydown", { key: "ArrowUp", cancelable: true, bubbles: true });
    grip("Ceremony").dispatchEvent(top);
    expect(top.defaultPrevented).toBe(true);
    expect(renderedOrder()).toEqual(["Ceremony", "Reception", "Brunch"]);
  });
});

describe("EventsEditor — re-ordering for assistive tech", () => {
  it("moves a row via the screen-reader-only move buttons", async () => {
    await mounted();

    fireEvent.click(screen.getByRole("button", { name: /Move Brunch up/i }));

    await waitFor(() => expect(renderedOrder()).toEqual(["Ceremony", "Brunch", "Reception"]));
    expect(liveRegion().textContent).toMatch(/Brunch moved to position 2 of 3/i);

    fireEvent.click(screen.getByRole("button", { name: /Move Ceremony down/i }));
    await waitFor(() => expect(renderedOrder()).toEqual(["Brunch", "Ceremony", "Reception"]));
  });

  it("disables the move button at each end of the list", async () => {
    await mounted();

    const up = (name: string) =>
      screen.getByRole("button", { name: new RegExp(`Move ${name} up`, "i") }) as HTMLButtonElement;
    const down = (name: string) =>
      screen.getByRole("button", {
        name: new RegExp(`Move ${name} down`, "i"),
      }) as HTMLButtonElement;

    expect(up("Ceremony").disabled).toBe(true);
    expect(down("Ceremony").disabled).toBe(false);
    expect(down("Brunch").disabled).toBe(true);
    expect(up("Brunch").disabled).toBe(false);

    fireEvent.click(down("Ceremony"));
    await waitFor(() => expect(renderedOrder()).toEqual(["Reception", "Ceremony", "Brunch"]));
    expect(up("Ceremony").disabled).toBe(false);
    expect(up("Reception").disabled).toBe(true);
  });
});

describe("EventsEditor — re-ordering by pointer drag", () => {
  function drag(handle: HTMLElement, toY: number) {
    fireEvent.pointerDown(handle, { pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent(
      document,
      new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: 30 }),
    );
    fireEvent(
      document,
      new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: toY }),
    );
    fireEvent(document, new PointerEvent("pointerup", { pointerId: 1, clientX: 10, clientY: toY }));
  }

  it("drops a row onto a lower slot and commits the new order", async () => {
    await mounted();
    stubRowGeometry();

    drag(grip("Ceremony"), 10 + 2 * ROW_HEIGHT);

    await waitFor(() => expect(renderedOrder()).toEqual(["Reception", "Brunch", "Ceremony"]));
    expect(screen.getByRole("status").textContent).toMatch(/Ceremony moved to position 3 of 3/i);
    expect(screen.getByRole("button", { name: /Save changes/i })).toBeTruthy();
  });

  it("drops a row onto a higher slot", async () => {
    await mounted();
    stubRowGeometry();

    drag(grip("Brunch"), 10 - 2 * ROW_HEIGHT);

    await waitFor(() => expect(renderedOrder()).toEqual(["Brunch", "Ceremony", "Reception"]));
  });

  it("a press with no movement leaves the order untouched", async () => {
    await mounted();
    stubRowGeometry();

    const handle = grip("Reception");
    fireEvent.pointerDown(handle, { pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent(document, new PointerEvent("pointerup", { clientX: 10, clientY: 10 }));

    expect(renderedOrder()).toEqual(["Ceremony", "Reception", "Brunch"]);
    expect(screen.queryByRole("button", { name: /Save changes/i })).toBeNull();
  });
});

describe("EventsEditor — a re-order reaches the wire", () => {
  it("sends the new order as gap-free sortOrder in the preview payload", async () => {
    await mounted();

    fireEvent.keyDown(grip("Ceremony"), { key: "ArrowDown" });
    await waitFor(() => expect(renderedOrder()).toEqual(["Reception", "Ceremony", "Brunch"]));

    authFetchMock.mockImplementation((url: string) => {
      if (String(url).endsWith("/changes/preview")) {
        return Promise.resolve(
          json({
            changeId: "chg_1",
            baseRevision: "genesis",
            warnings: [],
            plan: {
              eventCreates: [],
              eventUpdates: [{}, {}],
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
        );
      }
      return Promise.resolve(fallback(url));
    });

    fireEvent.click(screen.getByRole("button", { name: /Save changes/i }));
    await waitFor(() =>
      expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/changes/preview"))).toBe(
        true,
      ),
    );

    const call = authFetchMock.mock.calls.find((c) => String(c[0]).endsWith("/changes/preview"))!;
    const body = JSON.parse(String((call[1] as RequestInit).body)) as {
      desiredState: { events: { name: string; sortOrder: number }[] };
    };
    expect(body.desiredState.events.map((e) => [e.name, e.sortOrder])).toEqual([
      ["Reception", 0],
      ["Ceremony", 1],
      ["Brunch", 2],
    ]);
  });
});

describe("EventsEditor — the grip's target size is measured elsewhere", () => {
  it("keeps the call site's classes identical to the ones the browser tier measures", () => {
    const source = readFileSync(
      join(import.meta.dirname, "..", "..", "src", "components", "EventsEditor.tsx"),
      "utf8",
    );

    expect(source).toContain('class="cursor-grab touch-none active:cursor-grabbing"');
  });
});

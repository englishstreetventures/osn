import { cleanup, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import "../../src/styles/global.css";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});
vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

import {
  cardButton,
  cardOf,
  eventForm,
  openEventsAt,
  resetEventPage,
} from "../test-support/event-page";
import { createEventServer, eventRow, heldBack, json } from "../test-support/event-server";
import { settle } from "../test-support/picture-each";

const MINIMUM_TARGET = 24;

const KITCHEN_TEA = eventRow({
  id: "evt_tea",
  name: "Kitchen Tea",
  startAt: "2026-11-20T16:00:00+11:00",
  endAt: "2026-11-20T18:00:00+11:00",
  venueName: "The Glasshouse",
  address: "124 Sample Avenue, Exampleville NSW 2001",
  runOfShow: [
    { time: "16:00", label: "Tea is poured" },
    { time: "15:30", label: "Doors" },
    { time: "17:15", label: "Speeches from both families, then a toast. ".repeat(4).trim() },
  ],
  gettingThere: "Park on Sample Lane.",
  childrenPolicy: "adults_only",
  plusOnePolicy: "welcome",
});

let server: ReturnType<typeof createEventServer>;

beforeEach(() => {
  server = createEventServer([KITCHEN_TEA]);
});

afterEach(() => {
  cleanup();
  resetEventPage();
});

const PLACES = [
  ["under its card, on a phone", 390, 844],
  ["in the side column, on a desktop", 1280, 800],
] as const;

async function openTea(width: number, height: number) {
  await openEventsAt(server, width, height);
  await userEvent.click(cardButton("Kitchen Tea"));
  const form = await eventForm();
  await settle();
  return form;
}

async function openRunOfShow(width: number, height: number) {
  const form = await openTea(width, height);
  const list = within(form).getByTestId("run-of-show");
  list.scrollIntoView({ block: "center" });
  await settle();
  return { form, list };
}

const box = (el: Element) => el.getBoundingClientRect();

function overlaps(a: DOMRect, b: DOMRect): boolean {
  return (
    a.left < b.right - 0.5 &&
    b.left < a.right - 0.5 &&
    a.top < b.bottom - 0.5 &&
    b.top < a.bottom - 0.5
  );
}

describe.each(PLACES)("the run of show in the event form, %s", (_name, width, height) => {
  it("fits every item's controls inside the form, each at least 24px", async () => {
    const { form, list } = await openRunOfShow(width, height);
    expect(form.scrollWidth).toBeLessThanOrEqual(form.clientWidth);
    const rows = [...list.querySelectorAll<HTMLElement>(":scope > li")];
    expect(rows).toHaveLength(3);
    const edge = box(list).right;
    for (const row of rows) {
      const controls = [...row.querySelectorAll<HTMLElement>("input, button")].filter(
        (el) => el.getClientRects().length > 0 && getComputedStyle(el).position !== "absolute",
      );
      expect(controls).toHaveLength(4);
      for (const control of controls) {
        const at = box(control);
        const name = control.getAttribute("aria-label") ?? control.id;
        const fits = {
          w: at.width >= MINIMUM_TARGET,
          h: at.height >= MINIMUM_TARGET,
          inside: at.right <= edge + 0.5,
        };
        expect({ name, ...fits }).toEqual({ name, w: true, h: true, inside: true });
      }
    }
  });

  it("marks only the item a guest reads as after midnight", async () => {
    const { list } = await openRunOfShow(width, height);
    const marked = [...list.querySelectorAll<HTMLElement>(":scope > li")].map((row) =>
      row.textContent?.includes("guests read it as after midnight"),
    );
    expect(marked).toEqual([false, true, false]);
  });

  it("keeps every control clear of the others while a move button is focused", async () => {
    const { form, list } = await openRunOfShow(width, height);
    const moves = [...list.querySelectorAll<HTMLButtonElement>("button")].filter(
      (b) => (b.textContent ?? "").startsWith("Move ") && !b.disabled,
    );
    expect(moves.length).toBeGreaterThan(0);
    for (const move of moves) {
      move.focus();
      await settle();
      expect(box(move).width).toBeGreaterThan(MINIMUM_TARGET);
      const boxes = [...list.querySelectorAll<HTMLElement>("input, button")]
        .map((el) => ({
          name: el.getAttribute("aria-label") ?? el.textContent ?? el.id,
          box: box(el),
        }))
        .filter((item) => item.box.width > 1 && item.box.height > 1);
      const clashes = boxes.flatMap((a, i) =>
        boxes
          .slice(i + 1)
          .filter((b) => overlaps(a.box, b.box))
          .map((b) => `${a.name} / ${b.name}`),
      );
      expect({ focused: move.textContent, clashes }).toEqual({
        focused: move.textContent,
        clashes: [],
      });
      expect(form.scrollWidth).toBeLessThanOrEqual(form.clientWidth);
    }
  });

  it("puts focus on a neighbour's grip, then on Add item, as items are removed", async () => {
    const { form, list } = await openRunOfShow(width, height);
    const remove = (name: string) =>
      userEvent.click(within(form).getByRole("button", { name: `Remove ${name}` }));
    await remove("Tea is poured");
    expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^Reorder Doors,/);
    const last = list.querySelectorAll<HTMLElement>(":scope > li")[1]!;
    await userEvent.click(within(last).getByRole("button", { name: /^Remove / }));
    expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^Reorder Doors,/);
    await remove("Doors");
    expect(document.activeElement?.textContent).toBe("Add item");
  });

  it("focuses a new item's name, and names its error only once it is left", async () => {
    const { form } = await openRunOfShow(width, height);
    await userEvent.click(within(form).getByRole("button", { name: "Add item" }));
    const name = within(form).getByLabelText("Item 4");
    expect(document.activeElement).toBe(name);
    expect(
      within(form).getByRole("button", { name: /^Reorder item 4, position 4 of 4/ }),
    ).toBeTruthy();
    expect(within(form).getByRole("button", { name: "Remove item 4" })).toBeTruthy();
    expect(form.textContent).not.toContain("needs a name");
    expect(name.getAttribute("aria-invalid")).toBeNull();

    await userEvent.click(within(form).getByLabelText("Venue"));
    const error = within(form).getByText("Item 4 needs a name.");
    expect(name.getAttribute("aria-invalid")).toBe("true");
    const described = (name.getAttribute("aria-describedby") ?? "")
      .split(" ")
      .map((id) => document.getElementById(id)?.textContent ?? "");
    expect(described.join(" ")).toContain("Item 4 needs a name.");
    expect(name.closest("li")?.contains(error)).toBe(true);
  });

  it("describes an after-midnight time with its line", async () => {
    const { form } = await openRunOfShow(width, height);
    const time = within(form).getByLabelText("Time of item 2");
    const line = within(form).getByText(
      "Earlier than the start, so guests read it as after midnight.",
    );
    expect(time.getAttribute("aria-describedby")?.split(" ")).toContain(line.id);
    expect(
      within(form).getByLabelText("Time of item 1").getAttribute("aria-describedby"),
    ).toBeNull();
  });

  it("puts focus on a neighbouring swatch, then on Add swatch, as swatches are removed", async () => {
    const form = await openTea(width, height);
    const add = within(form).getByRole("button", { name: "Add swatch" });
    await userEvent.click(add);
    await userEvent.click(add);
    await userEvent.click(within(form).getByRole("button", { name: "Remove swatch 1" }));
    expect(document.activeElement).toBe(within(form).getByLabelText("Swatch 1 name"));
    await userEvent.click(within(form).getByRole("button", { name: "Remove swatch 1" }));
    expect(document.activeElement).toBe(within(form).getByRole("button", { name: "Add swatch" }));
  });

  it("keeps the guest policy selects apart, each inside the form", async () => {
    const form = await openTea(width, height);
    const children = box(within(form).getByLabelText("Children"));
    const plusOnes = box(within(form).getByLabelText("Plus-ones"));
    expect(plusOnes.top >= children.bottom || plusOnes.left >= children.right).toBe(true);
    for (const select of [children, plusOnes]) {
      expect(select.right).toBeLessThanOrEqual(box(form).right + 0.5);
      expect(select.width).toBeGreaterThan(100);
    }
  });

  it("leaves the three sections out for an API whose events read carries none of them", async () => {
    const {
      runOfShow: _runOfShow,
      gettingThere: _gettingThere,
      childrenPolicy: _childrenPolicy,
      plusOnePolicy: _plusOnePolicy,
      guestPolicyNote: _guestPolicyNote,
      ...older
    } = KITCHEN_TEA;
    server = createEventServer([older]);
    const form = await openTea(width, height);
    expect(within(form).queryByTestId("run-of-show")).toBeNull();
    expect(within(form).queryByRole("button", { name: "Add item" })).toBeNull();
    expect(within(form).queryByLabelText(/^Getting there/)).toBeNull();
    expect(within(form).queryByLabelText("Children")).toBeNull();
    expect(within(form).getByLabelText("Venue")).toBeTruthy();
  });
});

describe.each(PLACES)("saving the event form, %s", (_name, width, height) => {
  const save = (form: HTMLElement) => within(form).getByRole("button", { name: /^Sav(e|ing…)$/ });

  it("goes to the first error, with its words under the field, and sends nothing", async () => {
    const form = await openTea(width, height);
    const name = within(form).getByLabelText<HTMLInputElement>("Name");
    await userEvent.fill(name, "");
    await userEvent.fill(within(form).getByLabelText("Address"), "12 Chapel Street");
    await userEvent.click(save(form));
    await waitFor(() => expect(document.activeElement).toBe(name));
    const words = within(form).getByText("Event name is required.");
    expect(box(words).top).toBeGreaterThanOrEqual(box(name).bottom);
    expect(box(name).top).toBeGreaterThanOrEqual(0);
    expect(box(name).bottom).toBeLessThanOrEqual(box(save(form)).top);
    expect(server.previews()).toEqual([]);
  });

  it("goes to the date when that is the first thing missing", async () => {
    server = createEventServer([]);
    await openEventsAt(server, width, height);
    await userEvent.click(screen.getByRole("button", { name: "Add event" }));
    const form = await eventForm();
    await userEvent.fill(within(form).getByLabelText("Name"), "Mehndi");
    await userEvent.click(save(form));
    await waitFor(() => expect(document.activeElement).toBe(within(form).getByLabelText(/^Date/)));
  });

  it("holds the fields while saving, and gives the cursor back when it fails", async () => {
    const { wait, release } = heldBack();
    server.on.preview = () => wait.then(() => json({}, 500));
    const form = await openTea(width, height);
    const address = within(form).getByLabelText<HTMLInputElement>("Address");
    await userEvent.fill(address, "12 Chapel Street");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(save(form).textContent).toBe("Saving…"));
    await userEvent.keyboard("lost");
    expect(address.value).toBe("12 Chapel Street");
    expect(address.closest("[inert]")).not.toBeNull();
    release();
    await waitFor(() => expect(address.closest("[inert]")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(address));
    expect(address.value).toBe("12 Chapel Street");
  });

  it("keeps the typed words, the cursor and the next field while errors come and go", async () => {
    const form = await openTea(width, height);
    const name = within(form).getByLabelText<HTMLInputElement>("Name");
    await userEvent.fill(name, "");
    await userEvent.click(save(form));
    await within(form).findByText("Event name is required.");
    await userEvent.type(name, "Tea");
    await waitFor(() => expect(within(form).queryByText("Event name is required.")).toBeNull());
    expect(name.value).toBe("Tea");
    expect(document.activeElement).toBe(name);
    expect(name.isConnected).toBe(true);

    const venue = within(form).getByLabelText<HTMLInputElement>("Venue");
    await userEvent.click(venue);
    expect(document.activeElement).toBe(venue);
    await userEvent.keyboard("!");
    expect(venue.value).toMatch(/!/);
  });

  it("keeps Save on the screen from the first field to the last", async () => {
    const form = await openTea(width, height);
    for (const label of ["Name", "Description", "Note"]) {
      within(form).getByLabelText(label).focus();
      await settle();
      const at = box(save(form));
      expect({ label, top: at.top >= 0, bottom: at.bottom <= height }).toEqual({
        label,
        top: true,
        bottom: true,
      });
      expect(box(document.activeElement!).bottom).toBeLessThanOrEqual(at.top + 0.5);
    }
  });

  it("puts focus back on the card, in view, once it is stored", async () => {
    const form = await openTea(width, height);
    await userEvent.fill(within(form).getByLabelText("Address"), "12 Chapel Street");
    await userEvent.click(save(form));
    await waitFor(() => expect(screen.queryByLabelText("Name")).toBeNull());
    expect(document.activeElement).toBe(cardButton("Kitchen Tea"));
    await settle();
    expect(box(cardButton("Kitchen Tea")).top).toBeGreaterThanOrEqual(0);
    expect(box(cardOf("Kitchen Tea")).top).toBeLessThan(height);
  });
});

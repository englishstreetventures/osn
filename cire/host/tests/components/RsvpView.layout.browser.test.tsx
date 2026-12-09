import { cleanup, render } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

/**
 * The RSVP tables are laid out `table-layout: fixed` so that a search, which
 * only ever removes rows, does not make the browser measure every remaining cell
 * to size the columns again. What that trades away is content-sized columns, and
 * only a real engine can say whether the trade holds:
 *
 * - that the layout really is fixed — `Table`'s `class` lands on its scrolling
 *   `<section>`, so the rule reaches the `<table>` through `[&>table]`, and a
 *   descendant selector that stops matching fails silently;
 * - that the columns stay put while a search narrows the list;
 * - that every heading, badge, button and word still fits its column at desktop
 *   and tablet width, for an editor (five columns) and a viewer (four) — a
 *   column no longer grows to fit a long name, so the name has to break;
 * - that the narrow layout a phone gets — stacked rows, no table — keeps every
 *   word, badge and button inside its block, and never scrolls sideways.
 *
 * The view is drawn alone, so which layout it draws is its `compact` prop: the
 * module shell decides it from the panel's width.
 *
 * One event is drawn at a time, so these measure the event on screen: the
 * first, a 900-row list. The sticky head and Guest column are measured in
 * `RsvpView.events.browser.test.tsx`.
 */

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));
// The change feed is not what this suite measures; stub its two calls so the
// only request is the RSVP read.
vi.mock("../../src/lib/rsvp-changes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/rsvp-changes")>()),
  fetchRsvpChangeRows: async () => null,
  markRsvpChangesSeen: async () => {},
}));

import RsvpView from "../../src/components/RsvpView";
import { everyDrawn, rangeTotal } from "../test-support/reveal";
import { eventPayload, guestList } from "../test-support/rsvp-guests";

// Three events. The first, the one on screen, is a 900-guest list; the other
// two, 300 guests each, sit behind their tabs and are never drawn here. The
// generator (`test-support/rsvp-guests.ts`) gives the mix a real list carries:
// short and long names, a name with no break in it, households of one to
// four, free-text dietary notes up to a sentence, preset-only replies,
// host-entered replies, plus-ones marked with their inviter's full name (the
// longest names included) and badged Household-entered, and a third of the
// list still to answer.
const PAYLOAD = {
  events: [
    eventPayload("evt_ceremony", "Ceremony", guestList(900), 0),
    eventPayload("evt_reception", "Reception", guestList(300), 1),
    eventPayload("evt_brunch", "Farewell brunch", guestList(300), 2),
  ],
};
const FIRST_EVENT = PAYLOAD.events[0]!;
const ROWS = FIRST_EVENT.guests.length + FIRST_EVENT.unresponded.length;
/** A guest row: a table row on a wide panel, a block on a narrow one. The
 *  list draws only the replies near the screen, between spacers that are no
 *  guest's, and an open editor is a table row of its own. */
const ROW =
  'tbody > tr[data-row-key]:not([data-row-key$="/editor"]), ul[aria-label^="Replies"] > li[data-row-key]';

async function renderList(canEdit = true, compact = false) {
  authFetch.mockResolvedValue(
    new Response(JSON.stringify(PAYLOAD), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  );
  const view = render(() => <RsvpView weddingId="wed_1" canEdit={canEdit} compact={compact} />);
  // The list draws only the replies near the screen: it is in once its
  // screen-reader line names every guest, the first are drawn, and the read
  // is done.
  await vi.waitFor(
    () => {
      expect(rangeTotal()).toBe(ROWS);
      expect(document.querySelectorAll(ROW).length).toBeGreaterThan(2);
      expect(document.querySelector("[aria-busy=true]")).toBeNull();
    },
    { timeout: 5_000 },
  );
  await document.fonts.ready;
  return view;
}

const searchBox = () => document.querySelector<HTMLInputElement>('input[type="search"]')!;

/** Type into the search box the way Solid hears it: one bubbling `input`,
 *  flushed so the list it narrows is drawn when this returns. */
function search(value: string) {
  const box = searchBox();
  box.value = value;
  box.dispatchEvent(new InputEvent("input", { bubbles: true }));
  flush();
}

afterEach(() => {
  cleanup();
  authFetch.mockReset();
});

const tables = () => [...document.querySelectorAll("table")];

/** Each column head's width as a share of its table — immune to the page's own
 *  width moving, so it isolates what the table decided. */
function columnShares(table: HTMLTableElement): number[] {
  const whole = table.getBoundingClientRect().width;
  return [...table.querySelectorAll("thead th")].map(
    (th) => Math.round((th.getBoundingClientRect().width / whole) * 1000) / 1000,
  );
}

/** Whether `inner` sits wholly inside `outer`'s box, to the half pixel. */
function inside(inner: Element, outer: Element): boolean {
  const a = inner.getBoundingClientRect();
  const b = outer.getBoundingClientRect();
  return a.left >= b.left - 0.5 && a.right <= b.right + 0.5;
}

/**
 * Every head, badge, button and cell of a table that spills out of its column.
 * The table draws only the rows near the screen, so this scrolls it from top
 * to end and checks each guest row as it is drawn; it leaves the page at the
 * end.
 */
async function spills(table: HTMLTableElement): Promise<string[]> {
  const out: string[] = [];
  for (const th of table.querySelectorAll("thead th")) {
    if (th.scrollWidth > th.clientWidth) out.push(`head "${th.textContent?.trim()}"`);
    // A sort head's button, label and arrow, inside its column.
    for (const button of th.querySelectorAll("button")) {
      if (!inside(button, th)) out.push(`"${button.textContent?.trim()}" in its head`);
    }
  }
  const rows = await everyDrawn((row) => {
    for (const td of row.querySelectorAll<HTMLTableCellElement>("td")) {
      if (td.scrollWidth > td.clientWidth) out.push(`cell "${td.textContent?.trim()}"`);
      for (const piece of td.querySelectorAll("[data-provenance], [data-status], button")) {
        if (!inside(piece, td)) out.push(`"${piece.textContent?.trim()}" in its cell`);
      }
    }
  }, "tbody > tr[data-row-key]");
  expect(rows).toBe(ROWS);
  return out;
}

describe("the replies table's layout", () => {
  it("carries plus-ones with the longest inviter names, so the checks below see them", async () => {
    await page.viewport(1280, 900);
    await renderList();
    // The table draws only the rows near the screen: every row is read as it
    // is drawn.
    const markers: string[] = [];
    let householdEntered = false;
    await everyDrawn((row) => {
      for (const span of row.querySelectorAll("td span")) {
        const text = span.textContent?.trim() ?? "";
        if (text.startsWith("Plus-one of")) markers.push(text);
      }
      // The icon's name: the badge also holds its hidden explanation.
      for (const badge of row.querySelectorAll("[data-provenance]")) {
        if (badge.textContent?.trim() === "Household-entered") householdEntered = true;
      }
    }, ROW);
    expect(markers.length).toBeGreaterThan(30);
    expect(markers.some((text) => text.includes("Wolfeschlegelsteinhausenbergerdorff"))).toBe(true);
    expect(householdEntered).toBe(true);
  });

  it("is laid out fixed, from its own column widths rather than its rows", async () => {
    await page.viewport(1280, 900);
    await renderList();
    // One event is drawn at a time.
    expect(tables()).toHaveLength(1);
    for (const table of tables()) expect(getComputedStyle(table).tableLayout).toBe("fixed");
  });

  it("keeps every column where it was while a search narrows the list", async () => {
    await page.viewport(1280, 900);
    await renderList();
    const ceremony = tables()[0]!;
    const before = columnShares(ceremony);
    // Leaves 34 of the 900 rows — under auto layout the columns would be
    // sized again from what is left, and every one of them would move.
    search("rao");
    expect(ceremony.isConnected).toBe(true);
    // How many the table holds, as its screen-reader line names them: it
    // draws only the rows near the screen.
    expect(rangeTotal()).toBeLessThan(40);
    expect(columnShares(ceremony)).toEqual(before);
  });

  for (const canEdit of [true, false]) {
    const who = canEdit ? "an editor" : "a viewer";
    for (const [width, height] of [
      [1280, 900],
      [768, 1024],
    ] as const) {
      it(`fits every head, badge, button and word inside its column for ${who} at ${width}px`, async () => {
        await page.viewport(width, height);
        await renderList(canEdit);
        for (const table of tables()) expect(await spills(table)).toEqual([]);
      });
    }

    it(`fits every word, badge and button inside its block on a phone for ${who}`, async () => {
      await page.viewport(414, 896);
      await renderList(canEdit, true);
      expect(tables()).toHaveLength(0);
      // The list draws only the blocks near the screen: each is checked as it
      // is drawn.
      const out: string[] = [];
      const blocks = await everyDrawn((block) => {
        if (block.scrollWidth > block.clientWidth) out.push(`block "${block.textContent?.trim()}"`);
        for (const piece of block.querySelectorAll("p, span.inline-block, button")) {
          if (!inside(piece, block)) out.push(`"${piece.textContent?.trim()}" in its block`);
        }
      }, ROW);
      expect(blocks).toBe(ROWS);
      expect(out).toEqual([]);
    });

    it(`does not scroll sideways on a phone for ${who}`, async () => {
      await page.viewport(414, 896);
      await renderList(canEdit, true);
      const list = document.querySelector<HTMLElement>('ul[aria-label^="Replies"]')!;
      expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(innerWidth);
      // The block keeps everything a row held: the button that records a
      // reply is there for an editor, and for a viewer it is not. The list
      // draws only the blocks near the screen, so each is read as it is drawn.
      let buttons = 0;
      const blocks = await everyDrawn((block) => {
        buttons += block.querySelectorAll("button[aria-label*=' reply for ']").length;
      }, ROW);
      expect(blocks).toBe(ROWS);
      expect(buttons).toBe(canEdit ? ROWS : 0);
    });
  }
});

import { cleanup, render } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));
vi.mock("../../src/lib/rsvp-changes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/rsvp-changes")>()),
  fetchRsvpChangeRows: async () => null,
  markRsvpChangesSeen: async () => {},
}));

import RsvpView from "../../src/components/RsvpView";
import { PanelShell } from "../test-support/panel-shell";
import { everyDrawn, rangeTotal } from "../test-support/reveal";
import { eventPayload, guestList } from "../test-support/rsvp-guests";

const PAYLOAD = {
  events: [
    eventPayload("evt_ceremony", "Ceremony", guestList(900), 0),
    eventPayload("evt_reception", "Reception", guestList(300), 1),
    eventPayload("evt_brunch", "Farewell brunch", guestList(300), 2),
  ],
};
const FIRST_EVENT = PAYLOAD.events[0]!;
const ROWS = FIRST_EVENT.guests.length + FIRST_EVENT.unresponded.length;
const ROW = 'tbody > tr[data-row-key], ul[aria-label^="Replies"] > li[data-row-key]';

async function renderList(canEdit = true) {
  authFetch.mockResolvedValue(
    new Response(JSON.stringify(PAYLOAD), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  );
  const view = render(() => (
    <PanelShell>
      <RsvpView weddingId="wed_1" canEdit={canEdit} />
    </PanelShell>
  ));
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

function columnShares(table: HTMLTableElement): number[] {
  const whole = table.getBoundingClientRect().width;
  return [...table.querySelectorAll("thead th")].map(
    (th) => Math.round((th.getBoundingClientRect().width / whole) * 1000) / 1000,
  );
}

function inside(inner: Element, outer: Element): boolean {
  const a = inner.getBoundingClientRect();
  const b = outer.getBoundingClientRect();
  return a.left >= b.left - 0.5 && a.right <= b.right + 0.5;
}

async function spills(table: HTMLTableElement): Promise<string[]> {
  const out: string[] = [];
  for (const th of table.querySelectorAll("thead th")) {
    if (th.scrollWidth > th.clientWidth) out.push(`head "${th.textContent?.trim()}"`);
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
    const markers: string[] = [];
    let householdEntered = false;
    await everyDrawn((row) => {
      for (const span of row.querySelectorAll("td span")) {
        const text = span.textContent?.trim() ?? "";
        if (text.startsWith("Plus-one of")) markers.push(text);
      }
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
    expect(tables()).toHaveLength(1);
    for (const table of tables()) expect(getComputedStyle(table).tableLayout).toBe("fixed");
  });

  it("keeps every column where it was while a search narrows the list", async () => {
    await page.viewport(1280, 900);
    await renderList();
    const ceremony = tables()[0]!;
    const before = columnShares(ceremony);
    search("rao");
    expect(ceremony.isConnected).toBe(true);
    expect(rangeTotal()).toBeLessThan(40);
    expect(columnShares(ceremony)).toEqual(before);
  });

  for (const canEdit of [true, false]) {
    const who = canEdit ? "an editor" : "a viewer";
    for (const [width, height] of [[1280, 900], canEdit ? [1040, 900] : [740, 1024]] as const) {
      it(`fits every head, badge, button and word inside its column for ${who} at ${width}px`, async () => {
        await page.viewport(width, height);
        await renderList(canEdit);
        expect(tables()).toHaveLength(1);
        for (const table of tables()) expect(await spills(table)).toEqual([]);
      });
    }

    it(`fits every word, badge and button inside its block on a phone for ${who}`, async () => {
      await page.viewport(414, 896);
      await renderList(canEdit);
      expect(tables()).toHaveLength(0);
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
      await renderList(canEdit);
      const list = document.querySelector<HTMLElement>('ul[aria-label^="Replies"]')!;
      expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(innerWidth);
      let buttons = 0;
      const blocks = await everyDrawn((block) => {
        buttons += block.querySelectorAll("button[aria-label*=' reply for ']").length;
      }, ROW);
      expect(blocks).toBe(ROWS);
      expect(buttons).toBe(canEdit ? ROWS : 0);
    });
  }
});

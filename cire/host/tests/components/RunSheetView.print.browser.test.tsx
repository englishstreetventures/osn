import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { cleanup, render, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import RunSheetView from "../../src/components/RunSheetView";
import { __resetRunSheetCache } from "../../src/lib/run-sheet-store";

const ARTIFACTS = "../../.vitest/attachments/run-sheet-print";
const SYDNEY = "Australia/Sydney";

const SIDE_MARGIN_MM = 12;
const printable = (paperMm: number) => Math.floor(((paperMm - 2 * SIDE_MARGIN_MM) / 25.4) * 96);

const PAPER = [
  { name: "a4", width: printable(210) },
  { name: "letter", width: printable(215.9) },
] as const;
const THEMES = ["light", "dark"] as const;

const pad = (n: number) => String(n).padStart(2, "0");
const LONG = "Featherstonehaugh-Okonkwo-Montgomery-Cholmondeley-Vandersloot-Wolfeschlegelstein";

const DAY = {
  scope: "own",
  viewerHostId: "whost_ana",
  readAt: "2099-06-20T00:05:00.000Z",
  items: [
    {
      kind: "event",
      id: "evt_ceremony",
      name: "Ceremony",
      startAt: "2099-06-20T14:00:00+10:00",
      endAt: "2099-06-20T14:45:00+10:00",
      timezone: SYDNEY,
      venueName: "The Boathouse",
      address: "1 Ocean Street, Palm Beach NSW 2108",
      runOfShow: [
        { time: "14:05", label: "Processional" },
        { time: "14:25", label: "Signing of the register" },
      ],
    },
    ...Array.from({ length: 30 }, (_, i) => ({
      kind: "task",
      id: `t${i}`,
      title: i === 3 ? `Meet ${LONG}` : `Task number ${i} of the day`,
      notes:
        i % 4 === 0 ? `Ask @[whost_ben].\nThen bring https://example.com/${LONG}/${LONG}` : null,
      status: i % 5 === 0 ? "done" : "open",
      runAt: `2099-06-20T${pad(15 + Math.floor(i / 6))}:${pad((i % 6) * 10)}:00+10:00`,
      runTimezone: SYDNEY,
      eventId: null,
      runOffsetMinutes: null,
      anchored: false,
      eventRemoved: i === 7,
      assigneeHostIds: i % 3 === 0 ? ["whost_ana", "whost_ben", "whost_long"] : [],
    })),
    {
      kind: "event",
      id: "evt_farewell",
      name: "Farewell",
      startAt: "2099-06-20T20:30:00+10:00",
      endAt: "",
      timezone: SYDNEY,
      venueName: null,
      address: null,
      runOfShow: [],
    },
  ],
  people: [
    { hostId: "whost_ana", displayName: "Ana Okafor" },
    { hostId: "whost_ben", handle: "ben" },
    { hostId: "whost_long", displayName: `Maximiliana ${LONG}` },
  ],
};

async function printed(width: number) {
  await page.viewport(width, 1000);
  authFetch.mockImplementation(
    async () =>
      new Response(JSON.stringify(DAY), { headers: { "Content-Type": "application/json" } }),
  );
  render(() => (
    <RunSheetView
      weddingId="wed_1"
      weddingName="Sam & Alex"
      weddingSlug="sam-and-alex"
      tier="gold"
      callerRole="helper"
      canEdit={false}
    />
  ));
  await waitFor(() =>
    expect(document.querySelectorAll("[data-run-sheet-item]").length).toBe(DAY.items.length),
  );
  window.dispatchEvent(new Event("beforeprint"));
  await commands.emulateMedia({ media: "print" });
  await document.fonts.ready;
  return document.querySelector<HTMLElement>("body > [data-print-sheet]")!;
}

const wordsIn = (root: Element) =>
  [...root.querySelectorAll<HTMLElement>("*")].filter((el) =>
    [...el.childNodes].some(
      (node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim() !== "",
    ),
  );

beforeEach(() => __resetRunSheetCache());

afterEach(async () => {
  window.dispatchEvent(new Event("afterprint"));
  await commands.emulateMedia({ media: null });
  delete document.documentElement.dataset.theme;
  cleanup();
});

describe("the run sheet on paper", () => {
  for (const paper of PAPER) {
    for (const theme of THEMES) {
      it(`prints the run sheet alone, dark on white and inside the page — ${paper.name}, ${theme} screen`, async () => {
        document.documentElement.dataset.theme = theme;
        const sheet = await printed(paper.width);

        expect(getComputedStyle(sheet).display).toBe("block");
        for (const child of document.body.children) {
          if (child === sheet || child.tagName === "SCRIPT" || child.tagName === "STYLE") continue;
          expect({ tag: child.tagName, display: getComputedStyle(child).display }).toEqual({
            tag: child.tagName,
            display: "none",
          });
        }

        expect(getComputedStyle(document.body).backgroundColor).toBe("rgb(255, 255, 255)");
        const root = getComputedStyle(document.documentElement);
        expect(root.backgroundColor).toBe("rgb(255, 255, 255)");
        expect(root.colorScheme).toBe("light");
        const words = wordsIn(sheet);
        expect(words.length).toBeGreaterThan(DAY.items.length);
        const faults = words.flatMap((el) => {
          const ratio = contrastRatio(getComputedStyle(el).color, "rgb(255, 255, 255)")!;
          const box = el.getBoundingClientRect();
          const inside = box.width > 0 && box.left >= -0.5 && box.right <= paper.width + 0.5;
          if (ratio >= WCAG_TEXT_MIN && inside) return [];
          return [{ words: el.textContent?.slice(0, 40), ratio, left: box.left, right: box.right }];
        });
        expect(faults).toEqual([]);
        expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(paper.width);
        await page.screenshot({ path: `${ARTIFACTS}/${paper.name}-${theme}.png` });
      });
    }
  }

  it("repeats a day's column heads on each page, and never splits a row across two", async () => {
    const sheet = await printed(PAPER[0].width);
    const head = sheet.querySelector("thead")!;
    expect(getComputedStyle(head).display).toBe("table-header-group");
    const rows = [...sheet.querySelectorAll("tbody tr")];
    expect(rows).toHaveLength(DAY.items.length);
    for (const row of rows) expect(getComputedStyle(row).breakInside).toBe("avoid");
    expect(getComputedStyle(sheet.querySelector("h2")!).breakAfter).toBe("avoid");
    expect(head.contains(sheet.querySelector("h2"))).toBe(true);
    expect(getComputedStyle(head).breakAfter).toBe("avoid");
  });

  it("prints on a page of its own that draws the foot the sheet sets, and the page's number", async () => {
    const sheet = await printed(PAPER[0].width);
    const pages = [...document.styleSheets]
      .flatMap((styles) => Array.from(styles.cssRules))
      .filter((rule): rule is CSSPageRule => rule instanceof CSSPageRule);
    const { page: named } = getComputedStyle(sheet.querySelector(".run-sheet-print")!);
    const own = pages.filter((rule) => rule.selectorText === named);
    expect(own).toHaveLength(1);
    const foot = /content: var\((--[\w-]+)\)/.exec(own[0]!.cssText)?.[1] ?? "none";
    expect(document.documentElement.style.getPropertyValue(foot)).toContain("not the whole day");
    expect(own[0]!.cssText).toContain('"Page " counter(page) " of " counter(pages)');
  });

  it("rules an event off above and below, whole at a page's foot, and a task lightly", async () => {
    const sheet = await printed(PAPER[0].width);
    expect(getComputedStyle(sheet.querySelector("table")!).borderCollapse).toBe("separate");
    const under = (el: Element) =>
      new Set(
        [...el.querySelectorAll("td, th")].map((cell) => getComputedStyle(cell).borderBottomWidth),
      );
    const rows = [...sheet.querySelectorAll("tbody tr")];
    const heavy = new Set(["2px"]);
    expect(under(sheet.querySelector("thead tr:last-child")!)).toEqual(heavy);
    for (const [i, row] of rows.entries()) {
      const event = [row, rows[i + 1]].some((el) => el?.getAttribute("data-kind") === "event");
      expect({ row: row.getAttribute("data-print-row"), rule: under(row) }).toEqual({
        row: row.getAttribute("data-print-row"),
        rule: event ? heavy : new Set(["1px"]),
      });
    }
  });
});

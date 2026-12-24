import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { cleanup, screen, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import { __resetEventsCache } from "../../../src/lib/events-store";
import type { SeatingChart } from "../../../src/lib/seating-api";
import { over } from "../../test-support/painted";
import {
  chairOf,
  chartWith,
  guest,
  renderSeating,
  table,
  tableButton,
  theme,
} from "../../test-support/seating-floor";

const ARTIFACTS = "../../../.vitest/attachments/seating";
const THEMES = ["light", "dark"] as const;

afterEach(async () => {
  cleanup();
  authFetch.mockReset();
  __resetEventsCache();
  delete document.documentElement.dataset.theme;
  await commands.emulateMedia({ media: null, colorScheme: "no-preference" });
});

const LONG_TABLE =
  "Table by the conservatory windows facing the old walled garden and the yew hedges";
const UNBROKEN = "Featherstonehaughcholmondeleymarjoribanksworthington";

const drawn = (selector: string) =>
  waitFor(() => {
    const found = document.querySelector<HTMLElement>(selector);
    expect(found).not.toBeNull();
    return found!;
  });

const solid = (colour: string) => over(colour, "rgb(255, 255, 255)");
const ink = (el: Element, ground: string) => over(getComputedStyle(el).fill, ground);
const fillOf = (el: Element) => getComputedStyle(el).fill;
const probed = (className: string, inside: Element, property: "color" | "fontSize") => {
  const probe = document.createElement("span");
  probe.className = className;
  inside.append(probe);
  const value = getComputedStyle(probe)[property];
  probe.remove();
  return value;
};

const PARTY: SeatingChart = chartWith({
  tables: [
    table("t1", { name: "Table 1", sortOrder: 0, capacity: 4, xCm: 600, yCm: 500 }),
    table("spare", { name: "Spare", sortOrder: 1, xCm: 1400, yCm: 500 }),
    table("apart", { name: "Apart", sortOrder: 2, capacity: 16, xCm: 2200, yCm: 600 }),
  ],
  guests: [
    ...["Ada", "Bo", "Cy", "Dot"].map((name, seat) =>
      guest(`g_one_${seat}`, name, { tableId: "t1", seat }),
    ),
    ...["Eve", "Fay", "Gil", "Hal", "Ian", "Jo", "Kay", "Lou"].map((name, i) =>
      guest(`g_apart_${i}`, name, { tableId: "apart", seat: i * 2 + 1 }),
    ),
    ...["Ines", "Jules", "Kit"].map((name, i) =>
      guest(`g_charlie_${i}`, name, { lastName: "Charlie", householdId: "h_charlie" }),
    ),
  ],
  households: [{ id: "h_charlie", name: "The Charlies" }],
});

describe("Seat guests: names, banner and lit tables in Chromium", () => {
  it("heads a household by its name as typed, a guest with none by their full name, and never a bare 'household'", async () => {
    await page.viewport(1280, 1000);
    renderSeating(
      authFetch,
      chartWith({
        tables: [table("t1", { name: "Table 1", capacity: 6, xCm: 600, yCm: 500 })],
        guests: [
          guest("g_cy", "Cy", { lastName: "Charlie", householdId: "h_smith" }),
          guest("g_di", "Di", { lastName: "Charlie", householdId: "h_smith" }),
          guest("g_ed", "Ed", { lastName: "Echo", householdId: "h_blank" }),
          guest("g_pim", "Pim", { lastName: "" }),
          guest("g_ada", "Ada", { tableId: "t1", seat: 0, householdId: "h_smith" }),
        ],
        households: [
          { id: "h_smith", name: "The Smiths" },
          { id: "h_blank", name: "  " },
        ],
      }),
    );
    const toggle = await screen.findByRole("button", { name: "Seat 2 together: The Smiths" });
    const headings = [...document.querySelectorAll("[data-household] h4")].map(
      (h) => h.textContent,
    );
    expect(headings).toEqual(["The Smiths", "Ed Echo", "Pim"]);
    expect(headings.some((h) => /household/i.test(h ?? ""))).toBe(false);

    await userEvent.click(toggle);
    const banner = await drawn("[data-pick-banner]");
    expect(banner.textContent).toContain("Seating The Smiths: 2 together.");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await screen.findByRole("group", { name: "Floor plan, Plan 1" });
    tableButton("Table 1").focus();
    await userEvent.keyboard("{Enter}");
    chairOf("t1", 0).focus();
    await userEvent.keyboard("{Enter}");
    const menu = await drawn("[data-chair-menu]");
    const lines = [...menu.querySelectorAll("p")].map((p) => p.textContent);
    expect(lines).toContain("Attending · The Smiths");
    expect(lines.some((l) => /household/i.test(l ?? ""))).toBe(false);
  });

  it("keeps the floor where it is when a pick starts and ends", async () => {
    await page.viewport(1280, 1000);
    renderSeating(authFetch, PARTY);
    const toggle = await screen.findByRole("button", { name: /^Seat 3 together/ });
    await screen.findByRole("group", { name: "Floor plan, Plan 1" });
    await screen.findByRole("radiogroup", { name: "Floor mode" });
    const frame = document.querySelector("[data-floor-frame]")!;
    const at = () => Math.round(frame.getBoundingClientRect().top);
    const rest = at();
    await userEvent.click(toggle);
    const banner = await drawn("[data-pick-banner]");
    expect(banner.querySelector("[data-suggested-tables]")).not.toBeNull();
    expect(at()).toBe(rest);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.querySelector("[data-pick-banner]")).toBeNull());
    expect(at()).toBe(rest);
  });

  it("draws 'N free, apart' muted in a Suggested pill, and only 'fits N' in brand ink", async () => {
    await page.viewport(1280, 1000);
    renderSeating(authFetch, PARTY);
    await userEvent.click(await screen.findByRole("button", { name: /^Seat 3 together/ }));
    const pills = await waitFor(() => {
      const found = [...document.querySelectorAll("[data-suggested-tables] button")];
      expect(found.length).toBeGreaterThan(1);
      return found;
    });
    const count = (words: RegExp) =>
      pills.find((p) => words.test(p.textContent ?? ""))!.querySelector("[data-numeric]")!;
    const banner = document.querySelector("[data-pick-banner]")!;
    expect(getComputedStyle(count(/free, apart/)).color).toBe(
      probed("text-text-muted", banner, "color"),
    );
    expect(getComputedStyle(count(/fits 3/)).color).toBe(probed("text-brand-ink", banner, "color"));
  });

  for (const [width, height] of [
    [390, 900],
    [1280, 1000],
  ] as const) {
    it(`cuts an 80-character table name inside its Suggested pill and keeps the whole name spoken, at ${width}px`, async () => {
      await page.viewport(width, height);
      const name = LONG_TABLE.slice(0, 80);
      renderSeating(authFetch, {
        ...PARTY,
        tables: PARTY.tables.map((t) => (t.id === "spare" ? { ...t, name } : t)),
      });
      await userEvent.click(await screen.findByRole("button", { name: /^Seat 3 together/ }));
      const banner = await drawn("[data-pick-banner]");
      const pill = screen.getByRole("button", { name: new RegExp(`^${name} fits 3`) });
      expect(pill.getBoundingClientRect().right).toBeLessThanOrEqual(
        banner.getBoundingClientRect().right + 0.5,
      );
      expect(
        pill.querySelector("[data-numeric]")!.getBoundingClientRect().right,
      ).toBeLessThanOrEqual(pill.getBoundingClientRect().right);
      expect(document.scrollingElement!.scrollWidth).toBeLessThanOrEqual(innerWidth);
      banner.scrollIntoView({ block: "center" });
      await page.screenshot({ path: `${ARTIFACTS}/suggested-long-name-${width}.png` });
    });
  }

  it("keeps the aside offer with two long first names inside the status row at 390px", async () => {
    await page.viewport(390, 900);
    renderSeating(
      authFetch,
      chartWith({
        tables: [table("t1", { name: "Table 1", capacity: 6, xCm: 600, yCm: 500 })],
        guests: [
          guest("g_max", "Maximiliana-Ottoline", { householdId: "h_f" }),
          guest("g_bar", "Bartholomew-Augustin", { householdId: "h_f" }),
        ],
        households: [{ id: "h_f", name: "Featherstone" }],
      }),
    );
    await screen.findByRole("group", { name: "Floor plan, Plan 1" });
    tableButton("Table 1").focus();
    await userEvent.keyboard("{Enter}");
    chairOf("t1", 0).focus();
    await userEvent.keyboard("{Enter}");
    await userEvent.click(await screen.findByRole("button", { name: /^Maximiliana-Ottoline/ }));
    const offer = await drawn("[data-aside-offer] button");
    expect(offer.textContent).toBe("Seat Bartholomew-Augustin beside Maximiliana-Ottoline");
    const row = document.querySelector('[data-seating-part="status-row"]')!;
    for (const part of document.querySelectorAll("[data-aside-offer] button")) {
      expect(part.getBoundingClientRect().right).toBeLessThanOrEqual(
        row.getBoundingClientRect().right + 0.5,
      );
    }
    expect(document.scrollingElement!.scrollWidth).toBeLessThanOrEqual(innerWidth);
    row.scrollIntoView({ block: "center" });
    await page.screenshot({ path: `${ARTIFACTS}/aside-offer-long-names-390.png` });
  });

  it("breaks an unbroken household name inside the chair menu and keeps the toggle in its column", async () => {
    await page.viewport(1280, 1000);
    renderSeating(
      authFetch,
      chartWith({
        tables: [table("t1", { name: UNBROKEN, capacity: 6, xCm: 600, yCm: 500 })],
        guests: [
          guest("g_ada", "Ada", { tableId: "t1", seat: 0, householdId: "h_long" }),
          guest("g_bo", "Bo", { householdId: "h_long" }),
          guest("g_cy", "Cy", { householdId: "h_long" }),
        ],
        households: [{ id: "h_long", name: UNBROKEN }],
      }),
    );
    const toggle = await screen.findByRole("button", { name: /^Seat 2 together/ });
    const section = toggle.closest("[data-household]")!;
    expect(toggle.getBoundingClientRect().right).toBeLessThanOrEqual(
      section.getBoundingClientRect().right + 0.5,
    );
    const heading = section.querySelector("h4")!;
    expect(heading.scrollWidth).toBeLessThanOrEqual(heading.clientWidth + 1);

    await screen.findByRole("group", { name: "Floor plan, Plan 1" });
    tableButton(UNBROKEN).focus();
    await userEvent.keyboard("{Enter}");
    chairOf("t1", 0).focus();
    await userEvent.keyboard("{Enter}");
    const menu = await drawn("[data-chair-menu]");
    const panel = menu.closest("[data-slot='popover-content']") ?? menu;
    const edge = panel.getBoundingClientRect().right;
    for (const line of menu.querySelectorAll("p")) {
      expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth + 1);
      expect(line.getBoundingClientRect().right).toBeLessThanOrEqual(edge + 0.5);
    }
    await page.screenshot({ path: `${ARTIFACTS}/chair-menu-unbroken-name.png` });
  });

  it("draws the phone sheet's rows as @shared/ui's 44px touch rows at the menu's type step, both themes", async () => {
    await page.viewport(390, 900);
    for (const name of THEMES) {
      await theme(name);
      renderSeating(
        authFetch,
        chartWith({
          tables: [table("t1", { name: "Table 1", capacity: 4, xCm: 600, yCm: 500 })],
          guests: [guest("g_ada", "Ada", { tableId: "t1", seat: 1 })],
        }),
      );
      await screen.findByRole("group", { name: "Floor plan, Plan 1" });
      tableButton("Table 1").focus();
      await userEvent.keyboard("{Enter}");
      chairOf("t1", 1).focus();
      await userEvent.keyboard("{Enter}");
      const sheet = await screen.findByRole("dialog");
      const rows = await waitFor(() => {
        const found = [...sheet.querySelectorAll<HTMLElement>("[data-menu-row]")];
        expect(found.map((r) => r.textContent)).toEqual([
          "Move",
          "Replace with…",
          "Take off seat",
          "Close",
        ]);
        return found;
      });
      await Promise.all(sheet.getAnimations({ subtree: true }).map((a) => a.finished));
      const step = probed("text-ui-sm", sheet, "fontSize");
      for (const row of rows) {
        expect(row.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
        expect(getComputedStyle(row).fontSize).toBe(step);
      }
      await userEvent.hover(rows[1]!);
      await page.screenshot({ path: `${ARTIFACTS}/chair-sheet-rows-${name}.png` });
      cleanup();
    }
  });

  it("holds a lit table's name, 'fits N' and 'N free, apart' at 4.5:1 on its brand wash, both themes", async () => {
    await page.viewport(1280, 1200);
    const measured: Record<string, Record<string, number>> = {};
    for (const name of THEMES) {
      await theme(name);
      renderSeating(authFetch, PARTY);
      await userEvent.click(await screen.findByRole("button", { name: /^Seat 3 together/ }));
      await waitFor(() => expect(document.querySelector("[data-pick-banner]")).not.toBeNull());
      const read = async (label: string) => {
        const group = tableButton(label);
        await userEvent.hover(group.querySelector("[data-table-name]")!.parentElement!);
        await waitFor(() => expect(group.hasAttribute("data-lit")).toBe(true));
        const shapes = group.querySelectorAll(":scope > rect, :scope > circle");
        const top = over(fillOf(shapes[2]!), solid(fillOf(shapes[1]!)));
        return {
          name: contrastRatio(ink(group.querySelector("[data-table-name]")!, top), top)!,
          tag: contrastRatio(ink(group.querySelector("[data-fits-tag]")!, top), top)!,
        };
      };
      const fits = await read("Spare");
      const apart = await read("Apart");
      measured[name] = {
        nameOnLitTop: Math.min(fits.name, apart.name),
        fitsOnLitTop: fits.tag,
        apartOnLitTop: apart.tag,
      };
      for (const ratio of Object.values(measured[name]!)) {
        expect(ratio).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
      }
      await page.screenshot({ path: `${ARTIFACTS}/lit-table-${name}.png` });
      cleanup();
    }
    await commands.writeFile(
      ".vitest/attachments/seating/lit-table-contrast.json",
      JSON.stringify(measured, null, 2),
    );
  });

  it("edges a lit table wider than a selected one, so colour is not all that tells them apart", async () => {
    await page.viewport(1280, 1200);
    renderSeating(authFetch, PARTY);
    await screen.findByRole("button", { name: /^Seat 3 together/ });
    const edge = (group: Element, at: number) =>
      parseFloat(
        getComputedStyle(group.querySelectorAll(":scope > rect, :scope > circle")[at]!).strokeWidth,
      );
    const spare = tableButton("Spare");
    await userEvent.click(spare.querySelector("[data-table-name]")!.parentElement!);
    await waitFor(() => expect(edge(tableButton("Spare"), 1)).toBe(2));
    await userEvent.click(screen.getByRole("button", { name: /^Seat 3 together/ }));
    await waitFor(() => expect(document.querySelector("[data-pick-banner]")).not.toBeNull());
    const group = tableButton("Spare");
    await userEvent.hover(group.querySelector("[data-table-name]")!.parentElement!);
    await waitFor(() => expect(group.hasAttribute("data-lit")).toBe(true));
    expect(edge(group, 2)).toBe(3);
  });

  it("names Undo's and Redo's keys in their tooltips, the buttons still named by the verb alone", async () => {
    await page.viewport(1280, 1000);
    renderSeating(authFetch, PARTY);
    const undo = await screen.findByRole("button", { name: "Undo" });
    const redo = screen.getByRole("button", { name: "Redo" });
    expect(undo.dataset.tip).toMatch(/^Undo \((Ctrl\+Z|⌘Z)\)$/);
    expect(redo.dataset.tip).toMatch(/^Redo \((Ctrl\+Shift\+Z|⌘⇧Z)\)$/);
  });

  it("moves a pressed toggle's wash with its edge and ink, and the household's rows with it", async () => {
    await page.viewport(1280, 1000);
    renderSeating(authFetch, PARTY);
    const toggle = await screen.findByRole("button", { name: /^Seat 3 together/ });
    await userEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute("aria-pressed")).toBe("true"));
    const moving = (el: Element) =>
      new Map(
        el
          .getAnimations()
          .filter((a): a is CSSTransition => a instanceof CSSTransition)
          .map((a) => [a.transitionProperty, a.effect?.getTiming().duration]),
      );
    const own = moving(toggle);
    expect(getComputedStyle(toggle).backgroundImage).toBe("none");
    expect(own.has("box-shadow")).toBe(true);
    expect(own.get("box-shadow")).toBe(own.get("border-top-color"));
    const row = document.querySelector("[data-picked]")!;
    expect(moving(row).get("box-shadow")).toBe(own.get("box-shadow"));
  });
});
